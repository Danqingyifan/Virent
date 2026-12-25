import { beforeEach, describe, expect, it } from 'vitest';
import { getSqliteDb, resetDatabaseInitFlagForTests } from '@/db/client';
import { __resetTestMemoryDatabase } from '@/db/__tests__/mockExpoSqlite';
import {
  addManualRentalOrder,
  addWithdrawalRecord,
  attachStickersToAsset,
  batchSettleAssetsZero,
  createManualAsset,
  loadFullPortfolioState,
  rebuildCashflowLedgerFromOrders,
  recalculateSyncedRentalFees,
  settleAsset,
  undoAssetSale,
  updateAssetCostAndNotes,
  updateAssetSettlementDetails,
  updateRentalOrderDetails,
  updateTradeOrderDetails,
  upsertDictionaryEntryIfMissing,
} from '@/db/repositories/portfolioRepo';
import {
  computePortfolioSummary,
  DEFAULT_FEE_CONFIG,
  getSellFeeRateForPlatform,
  getWithdrawFeeRateForPlatform,
} from '@/engine/finance';
import { auditLedgerIntegrity } from '@/engine/ledgerAudit';
import type { PriceSnapshotRecord } from '@/types/domain';

const NOW = 1_795_000_000;
const DAY = 86400;

function seedDict(
  canonicalId: string,
  marketHashName: string,
  cnName: string,
  weaponType: 'RIFLE' | 'KNIFE' | 'OTHER' = 'RIFLE',
  exterior: 'FN' | 'MW' | 'FT' | 'NONE' = 'MW',
) {
  upsertDictionaryEntryIfMissing({
    canonicalId,
    marketHashName,
    cnName,
    weaponType,
    exterior,
    iconUrl: null,
  });
}

describe('v1.0 inward ledger integrity & closure', () => {
  beforeEach(() => {
    __resetTestMemoryDatabase();
    resetDatabaseInitFlagForTests();
    seedDict('ak-vulcan', 'AK-47 | Vulcan (Minimal Wear)', 'AK-47 | 火神 (略有磨损)', 'RIFLE', 'MW');
    seedDict('vanilla-knife', '★ Ursus Knife', '熊刀（★）', 'KNIFE', 'NONE');
    seedDict('stk-titan', 'Sticker | Titan', '印花 | Titan', 'OTHER', 'NONE');
    seedDict('case-dreams', 'Dreams & Nightmares Case', '梦魇武器箱', 'OTHER', 'NONE');
  });

  it('P0-1: upserts cashflows when editing a ¥0 write-off settlement to ¥500 and deletes when reset to ¥0', () => {
    const assetId = createManualAsset({
      canonicalId: 'case-dreams',
      initialStatus: 'IN_INVENTORY',
      purchasePlatform: 'BUFF',
      purchaseTime: NOW - 30 * DAY,
      purchaseCostCents: 1000,
    });

    batchSettleAssetsZero({
      assetIds: [assetId],
      settledType: 'SOLD',
      platform: 'OFFLINE',
      settledTime: NOW - 5 * DAY,
    });

    // ¥0 write-off must not create a SELL_IN row
    let snap = loadFullPortfolioState();
    expect(snap.cashflows.filter((c) => c.flowType === 'SELL_IN')).toHaveLength(0);

    // Edit ¥0 write-off -> ¥500 gross / ¥5 fee / ¥495 net via updateAssetSettlementDetails
    updateAssetSettlementDetails({
      assetId,
      settledTime: NOW - 4 * DAY,
      settledType: 'SOLD',
      platform: 'BUFF',
      grossAmountCents: 50000,
      feeCents: 500,
      settledNetCents: 49500,
      nowSec: NOW,
    });

    snap = loadFullPortfolioState();
    const sellCfs = snap.cashflows.filter((c) => c.flowType === 'SELL_IN');
    expect(sellCfs).toHaveLength(1);
    expect(sellCfs[0].amountCents).toBe(49500);

    // Edit trade order back to ¥0 -> deletes SELL_IN row
    const sellOrder = snap.tradeOrders.find(
      (o) => o.assetId === assetId && o.direction === 'SELL',
    )!;
    updateTradeOrderDetails({
      tradeOrderId: sellOrder.id,
      grossAmountCents: 0,
      feeCents: 0,
      netAmountCents: 0,
      nowSec: NOW,
    });

    snap = loadFullPortfolioState();
    expect(snap.cashflows.filter((c) => c.flowType === 'SELL_IN')).toHaveLength(0);

    // Edit trade order back up to ¥200 -> re-inserts SELL_IN row
    updateTradeOrderDetails({
      tradeOrderId: sellOrder.id,
      grossAmountCents: 20000,
      feeCents: 0,
      netAmountCents: 20000,
      nowSec: NOW,
    });

    snap = loadFullPortfolioState();
    expect(snap.cashflows.filter((c) => c.flowType === 'SELL_IN')).toHaveLength(1);
    expect(snap.cashflows.find((c) => c.flowType === 'SELL_IN')?.amountCents).toBe(20000);
  });

  it('P0-1: restores missing rental cashflow rows on fee edits and global recalculation', () => {
    const assetId = createManualAsset({
      canonicalId: 'ak-vulcan',
      initialStatus: 'IN_INVENTORY',
      purchasePlatform: 'BUFF',
      purchaseTime: NOW - 40 * DAY,
      purchaseCostCents: 200000,
    });

    const r1 = addManualRentalOrder({
      assetId,
      platform: 'UUYP',
      status: 'COMPLETED',
      startTime: NOW - 30 * DAY,
      leaseDays: 10,
      dailyRentCents: 1000,
      platformFeeRate: 0,
      depositCents: 0,
    });
    const r2 = addManualRentalOrder({
      assetId,
      platform: 'UUYP',
      status: 'COMPLETED',
      startTime: NOW - 15 * DAY,
      leaseDays: 10,
      dailyRentCents: 2000,
      platformFeeRate: 0,
      depositCents: 0,
    });

    // Simulate missing historical RENT_IN rows
    getSqliteDb().runSync(
      `DELETE FROM cashflow_ledger WHERE ref_order_type = 'RENTAL'`,
    );
    expect(loadFullPortfolioState().cashflows.filter((c) => c.flowType === 'RENT_IN')).toHaveLength(0);

    updateRentalOrderDetails({
      rentalId: r1,
      platformFeeCents: 1000,
      lockFee: true,
      nowSec: NOW,
    });

    recalculateSyncedRentalFees({ UUYP: 0.2 }, NOW);

    const snap = loadFullPortfolioState();
    const rentCfs = snap.cashflows.filter((c) => c.flowType === 'RENT_IN');
    expect(rentCfs).toHaveLength(2);
    expect(rentCfs.find((c) => c.refOrderId === r1)?.amountCents).toBe(9000);
    expect(rentCfs.find((c) => c.refOrderId === r2)?.amountCents).toBe(16000);
  });

  it('P0-1: clears stale PURCHASE_OUT cashflow when manual asset cost is zeroed out', () => {
    const assetId = createManualAsset({
      canonicalId: 'vanilla-knife',
      initialStatus: 'IN_INVENTORY',
      purchasePlatform: 'BUFF',
      purchaseTime: NOW - 20 * DAY,
      purchaseCostCents: 140000,
    });

    updateAssetCostAndNotes({
      assetId,
      purchaseCostCents: 0,
      purchaseTime: NOW - 20 * DAY,
      purchasePlatform: 'BUFF',
      notes: 'reset',
    });

    const snap = loadFullPortfolioState();
    const report = auditLedgerIntegrity({
      assets: snap.assets,
      tradeOrders: snap.tradeOrders,
      rentalOrders: snap.rentalOrders,
      cashflows: snap.cashflows,
      prices: snap.prices,
      withdrawals: snap.withdrawals,
      dictionaryMap: Object.fromEntries(snap.dictionary.map((d) => [d.canonicalId, d])),
      pendingConfirmCount: 0,
      nowSec: NOW,
    });

    expect(snap.cashflows.filter((c) => c.flowType === 'PURCHASE_OUT')).toHaveLength(0);
    expect(report.cashflowDrift.isConsistent).toBe(true);
    expect(report.missingCostAssets.map((a) => a.id)).toContain(assetId);
  });

  it('P0-2 & P1-1: rebuildCashflowLedgerFromOrders recovers exact conservation incl. stickers, withdrawals, and excluded orders', () => {
    const gunId = createManualAsset({
      canonicalId: 'ak-vulcan',
      initialStatus: 'IN_INVENTORY',
      purchasePlatform: 'BUFF',
      purchaseTime: NOW - 60 * DAY,
      purchaseCostCents: 200000,
    });
    const stickerId = createManualAsset({
      canonicalId: 'stk-titan',
      initialStatus: 'IN_INVENTORY',
      purchasePlatform: 'UUYP',
      purchaseTime: NOW - 55 * DAY,
      purchaseCostCents: 5000,
    });
    attachStickersToAsset({
      targetAssetId: gunId,
      stickerAssetIds: [stickerId],
      nowSec: NOW - 50 * DAY,
    });

    addManualRentalOrder({
      assetId: gunId,
      platform: 'UUYP',
      status: 'COMPLETED',
      startTime: NOW - 45 * DAY,
      leaseDays: 10,
      dailyRentCents: 500,
      platformFeeRate: 0.2,
      depositCents: 0,
      compensationCents: 1200,
    });

    addWithdrawalRecord({
      platform: 'UUYP',
      grossAmountCents: 10000,
      feeCents: 100,
      channel: '支付宝',
      withdrawTime: NOW - 20 * DAY,
    });

    // Inject ignored & pending orders that must NEVER enter cashflow_ledger
    getSqliteDb().runSync(
      `INSERT INTO trade_orders (id, platform, external_order_id, direction, asset_id, canonical_id, match_confidence, gross_amount_cents, fee_cents, net_amount_cents, trade_time, created_at)
       VALUES ('ord-ign', 'BUFF', 'IGN-1', 'SELL', ?, 'ak-vulcan', 'IGNORED', 99999, 0, 99999, ?, ?)`,
      [gunId, NOW - 10 * DAY, NOW],
    );
    getSqliteDb().runSync(
      `INSERT INTO rental_orders (id, platform, external_lease_id, asset_id, canonical_id, match_confidence, status, lease_days, daily_rent_cents, gross_rent_cents, platform_fee_cents, net_rent_cents, deposit_cents, compensation_cents, start_time, expected_end_time, created_at, updated_at)
       VALUES ('rent-pend', 'C5', 'PEND-1', ?, 'ak-vulcan', 'PENDING_CONFIRM', 'COMPLETED', 8, 500, 4000, 0, 4000, 0, 0, ?, ?, ?, ?)`,
      [gunId, NOW - 12 * DAY, NOW - 4 * DAY, NOW, NOW],
    );

    // Corrupt cashflow_ledger directly
    getSqliteDb().runSync(`DELETE FROM cashflow_ledger`);
    getSqliteDb().runSync(
      `INSERT INTO cashflow_ledger (id, flow_time, flow_type, amount_cents, asset_id, ref_order_type, ref_order_id, notes, created_at)
       VALUES ('cf-junk', ?, 'SELL_IN', 77777, NULL, 'MANUAL', NULL, 'junk', ?)`,
      [NOW, NOW],
    );

    const before = loadFullPortfolioState();
    const beforeAudit = auditLedgerIntegrity({
      assets: before.assets,
      tradeOrders: before.tradeOrders,
      rentalOrders: before.rentalOrders,
      cashflows: before.cashflows,
      prices: before.prices,
      withdrawals: before.withdrawals,
      dictionaryMap: Object.fromEntries(before.dictionary.map((d) => [d.canonicalId, d])),
      pendingConfirmCount: 1,
      nowSec: NOW,
    });
    expect(beforeAudit.healthStatus).toBe('DRIFT');
    expect(beforeAudit.cashflowDrift.isConsistent).toBe(false);

    const rebuilt = rebuildCashflowLedgerFromOrders(NOW);
    // Expected net: -200000 (gun) -5000 (sticker) +4000 (net rent) +1200 (comp) -100 (wd fee) = -199900
    expect(rebuilt.rebuiltCount).toBe(5);
    expect(rebuilt.nextNetCents).toBe(-199900);
    expect(rebuilt.diffCents).toBe(-199900 - 77777);

    const after = loadFullPortfolioState();
    const afterAudit = auditLedgerIntegrity({
      assets: after.assets,
      tradeOrders: after.tradeOrders,
      rentalOrders: after.rentalOrders,
      cashflows: after.cashflows,
      prices: after.prices,
      withdrawals: after.withdrawals,
      dictionaryMap: Object.fromEntries(after.dictionary.map((d) => [d.canonicalId, d])),
      pendingConfirmCount: 1,
      nowSec: NOW,
    });
    expect(afterAudit.cashflowDrift.isConsistent).toBe(true);
    expect(afterAudit.cashflowDrift.driftCents).toBe(0);
  });

  it('P0-3 & P0-4: deducts realized withdrawal fees and differentiates FLOOR vs LIQUIDATION PnL', () => {
    const assetId = createManualAsset({
      canonicalId: 'ak-vulcan',
      initialStatus: 'IN_INVENTORY',
      purchasePlatform: 'BUFF',
      purchaseTime: NOW - 100 * DAY,
      purchaseCostCents: 200000,
    });
    addManualRentalOrder({
      assetId,
      platform: 'BUFF',
      status: 'COMPLETED',
      startTime: NOW - 50 * DAY,
      leaseDays: 10,
      dailyRentCents: 1000,
      platformFeeRate: 0,
      depositCents: 0,
    });

    const snap = loadFullPortfolioState();
    const rentalsByAsset = { [assetId]: snap.rentalOrders };
    const quotes: Record<string, PriceSnapshotRecord> = {
      'ak-vulcan': {
        canonicalId: 'ak-vulcan',
        primaryPlatform: 'BUFF',
        sellFloorCents: 250000,
        buyBidCents: 230000,
        platformPrices: {
          BUFF: {
            platform: 'BUFF',
            sellFloorCents: 250000,
            buyBidCents: 230000,
            updatedAt: NOW,
          },
        },
        providerSource: 'STEAMDT',
        fetchedAt: NOW,
      },
    };

    const feeConfig = {
      ...DEFAULT_FEE_CONFIG,
      sellFeeRates: { BUFF: 0.025 },
      withdrawFeeRates: { BUFF: 0.01 },
    };
    const realizedWithdrawFeeCents = 1500;
    const summary = computePortfolioSummary(
      snap.assets,
      rentalsByAsset,
      quotes,
      snap.accounts,
      feeConfig,
      NOW,
      'BUFF',
      realizedWithdrawFeeCents,
    );

    const expectedLiqValue = Math.round(
      230000 *
        (1 - getSellFeeRateForPlatform(feeConfig, 'BUFF')) *
        (1 - getWithdrawFeeRateForPlatform(feeConfig, 'BUFF')),
    );

    expect(summary.totalWithdrawFeesCents).toBe(1500);
    expect(summary.principalUnrealizedPnlCents).toBe(50000);
    expect(summary.principalLiquidationPnlCents).toBe(expectedLiqValue - 200000);
    expect(summary.totalComprehensivePnlCents).toBe(10000 + 50000 - 1500);
    expect(summary.totalComprehensiveLiquidationPnlCents).toBe(
      10000 + (expectedLiqValue - 200000) - 1500,
    );
    expect(summary.overallComprehensiveLiquidationApr).not.toBe(
      summary.overallComprehensiveApr,
    );
  });

  it('P0-5: allows undoAssetSale for BOUGHT_OUT and COMPENSATED settlements', () => {
    const boughtOutId = createManualAsset({
      canonicalId: 'ak-vulcan',
      initialStatus: 'IN_INVENTORY',
      purchasePlatform: 'UUYP',
      purchaseTime: NOW - 40 * DAY,
      purchaseCostCents: 200000,
    });
    settleAsset({
      assetId: boughtOutId,
      settledType: 'BOUGHT_OUT',
      settledNetCents: 210000,
      settledTime: NOW - 5 * DAY,
      platform: 'UUYP',
    });

    const compId = createManualAsset({
      canonicalId: 'vanilla-knife',
      initialStatus: 'IN_INVENTORY',
      purchasePlatform: 'UUYP',
      purchaseTime: NOW - 40 * DAY,
      purchaseCostCents: 140000,
    });
    addManualRentalOrder({
      assetId: compId,
      platform: 'UUYP',
      status: 'COMPENSATED',
      startTime: NOW - 20 * DAY,
      leaseDays: 8,
      dailyRentCents: 500,
      platformFeeRate: 0,
      depositCents: 0,
      compensationCents: 140000,
    });
    getSqliteDb().runSync(
      `UPDATE assets SET status = 'SETTLED', settled_type = 'COMPENSATED', settled_time = ?, settled_net_cents = 140000 WHERE id = ?`,
      [NOW - 5 * DAY, compId],
    );

    undoAssetSale(boughtOutId, NOW);
    undoAssetSale(compId, NOW);

    const snap = loadFullPortfolioState();
    const boAsset = snap.assets.find((a) => a.id === boughtOutId)!;
    const compAsset = snap.assets.find((a) => a.id === compId)!;
    expect(boAsset.status).toBe('IN_INVENTORY');
    expect(boAsset.settledType).toBeNull();
    expect(compAsset.status).toBe('IN_INVENTORY');
    expect(compAsset.settledType).toBeNull();
    expect(snap.cashflows.filter((c) => c.flowType === 'BUYOUT_IN')).toHaveLength(0);
    expect(snap.rentalOrders.find((r) => r.assetId === compId)?.status).toBe('COMPLETED');
  });

  it('P0-6 & P1-2: detects wearless missing cost, unquoted, causal anomalies, duplicates, and equal-and-opposite cashflow drift', () => {
    // Wearless zero-cost knife + duplicate unlinked knife
    const vanillaPaid = createManualAsset({
      canonicalId: 'vanilla-knife',
      initialStatus: 'IN_INVENTORY',
      purchasePlatform: 'BUFF',
      purchaseTime: NOW - 30 * DAY,
      purchaseCostCents: 140000,
    });
    const vanillaZero = createManualAsset({
      canonicalId: 'vanilla-knife',
      initialStatus: 'IN_INVENTORY',
      purchasePlatform: 'STEAM',
      purchaseTime: NOW - 10 * DAY,
      purchaseCostCents: 0,
    });

    // Sell-before-buy & rental-before-buy anomalies
    const weirdAsset = createManualAsset({
      canonicalId: 'ak-vulcan',
      initialStatus: 'IN_INVENTORY',
      purchasePlatform: 'BUFF',
      purchaseTime: NOW - 10 * DAY,
      purchaseCostCents: 200000,
    });
    addManualRentalOrder({
      assetId: weirdAsset,
      platform: 'BUFF',
      status: 'COMPLETED',
      startTime: NOW - 20 * DAY,
      leaseDays: 8,
      dailyRentCents: 500,
      platformFeeRate: 0,
      depositCents: 0,
    });
    settleAsset({
      assetId: weirdAsset,
      settledType: 'SOLD',
      settledNetCents: 210000,
      settledTime: NOW - 15 * DAY,
      platform: 'BUFF',
    });

    // Settled without sale order
    const ghostSettled = createManualAsset({
      canonicalId: 'case-dreams',
      initialStatus: 'IN_INVENTORY',
      purchasePlatform: 'BUFF',
      purchaseTime: NOW - 10 * DAY,
      purchaseCostCents: 1000,
    });
    getSqliteDb().runSync(
      `UPDATE assets SET status = 'SETTLED', settled_type = 'SOLD', settled_time = ?, settled_net_cents = 0 WHERE id = ?`,
      [NOW - 2 * DAY, ghostSettled],
    );

    const snap = loadFullPortfolioState();
    // Inject equal-and-opposite drift (+500 SELL_IN, -500 RENT_IN) so total sum stays 0!
    const mutatedCashflows = [
      ...snap.cashflows,
      {
        id: 'cf-plus',
        flowTime: NOW,
        flowType: 'SELL_IN' as const,
        amountCents: 500,
        assetId: null,
        refOrderType: null,
        refOrderId: null,
        notes: null,
        createdAt: NOW,
      },
      {
        id: 'cf-minus',
        flowTime: NOW,
        flowType: 'RENT_IN' as const,
        amountCents: -500,
        assetId: null,
        refOrderType: null,
        refOrderId: null,
        notes: null,
        createdAt: NOW,
      },
    ];

    const report = auditLedgerIntegrity({
      assets: snap.assets,
      tradeOrders: snap.tradeOrders,
      rentalOrders: snap.rentalOrders,
      cashflows: mutatedCashflows,
      prices: {},
      withdrawals: snap.withdrawals,
      dictionaryMap: Object.fromEntries(snap.dictionary.map((d) => [d.canonicalId, d])),
      pendingConfirmCount: 2,
      nowSec: NOW,
    });

    expect(report.healthStatus).toBe('DRIFT');
    expect(report.missingCostAssets.map((a) => a.id)).toEqual([vanillaZero]);
    expect(report.unquotedAssets.length).toBe(2);
    expect(report.pendingConfirmCount).toBe(2);
    expect(report.duplicateAssetPairs).toEqual([
      {
        assetAId: vanillaPaid,
        assetBId: vanillaZero,
        canonicalId: 'vanilla-knife',
      },
    ]);
    expect(report.temporalAnomalies.map((t) => t.kind).sort()).toEqual([
      'RENTAL_BEFORE_BUY',
      'SELL_BEFORE_BUY',
      'SETTLED_WITHOUT_SALE',
    ]);
    expect(report.cashflowDrift.driftCents).toBe(0);
    expect(report.cashflowDrift.perTypeMismatchCount).toBe(2);
    expect(report.cashflowDrift.isConsistent).toBe(false);
  });
});
