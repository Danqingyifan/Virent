import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { parseBuffBuyHistory, parseBuffSellHistory } from '@/adapters/platforms/buff';
import { parseC5BuyOrders } from '@/adapters/platforms/c5';
import { isRejectedEcoTradePayload, parseEcoBuyOrders } from '@/adapters/platforms/eco';
import { orderPageHasMore } from '@/adapters/platforms/orderPagination';
import { toUnixSec } from '@/adapters/platforms/shared/parsePrimitives';
import { parseUuypLeaseOrders, parseUuypTradeOrders } from '@/adapters/platforms/uuyp';
import { ensureDatabaseInitialized, getDb, getSqliteDb, resetDatabaseInitFlagForTests } from '@/db/client';
import {
  addManualHistoricalSellOrder,
  addManualRentalOrder,
  attachStickersToAsset,
  batchRestoreIgnoredRecycleBinEntries,
  createManualAsset,
  deleteAssetFromLedger,
  detachStickerFromAsset,
  loadFullPortfolioState,
  rebuildCashflowLedgerFromOrders,
  reconcileLedger,
  repairLegacySettlements,
  saveAppSetting,
  settleAsset,
  updateAssetCostAndNotes,
  updateTradeOrderDetails,
} from '@/db/repositories/portfolioRepo';
import { assets, cashflowLedger, itemDictionary, rentalOrders, tradeOrders } from '@/db/schema';
import { __resetTestMemoryDatabase } from '@/db/__tests__/mockExpoSqlite';
import { decryptBackupPayload, encryptBackupPayload } from '@/engine/backupCrypto';
import { buildSanitizedBackupPayload, restoreEncryptedBackupJson } from '@/engine/backupService';
import { computeAssetMetrics } from '@/engine/finance/assetMetrics';
import { yuanToCents } from '@/engine/finance/formatters';
import { computePortfolioSummary } from '@/engine/finance/portfolioSummary';
import { buildAssetPositionGroups } from '@/engine/finance/positionGrouping';
import { computeFingerprintHash, normalizeWear } from '@/engine/fingerprint';
import { buildHoldingMovers } from '@/engine/holdingsMovers';
import { auditLedgerIntegrity } from '@/engine/ledgerAudit';
import { matchIncomingItemToAsset } from '@/engine/matcher';
import { buildPortfolioNavHistory } from '@/engine/navHistory';
import { DEFAULT_FEE_CONFIG, getWithdrawFeeRateForPlatform } from '@/engine/platformFees';
import { mergeRentalSnapshot } from '@/engine/rentalSync';
import { parseStoredBuy, parseStoredSale } from '@/engine/storedSale';
import { ingestPlatformSyncBatch } from '@/engine/syncIngestor';
import { calculateXirr } from '@/engine/xirr';
import type {
  AssetRecord,
  ItemDictionaryRecord,
  PriceSnapshotRecord,
  RentalOrderRecord,
} from '@/types/domain';
import { parseDateBoundarySec, parseDateInputToCstSec } from '@/utils/dateInput';

const DAY = 86400;
const NOW = 1_760_000_000;

function insertDict(canonicalId: string, marketHashName: string, cnName: string) {
  getDb()
    .insert(itemDictionary)
    .values({
      canonicalId,
      marketHashName,
      cnName,
      weaponType: 'RIFLE',
      exterior: 'MW',
      buffGoodsId: null,
      uuypTemplateId: null,
      c5ItemId: null,
      ecoItemId: null,
      iconUrl: null,
      updatedAt: NOW,
    })
    .onConflictDoNothing()
    .run();
}

describe('v1.0.1 Data Correctness & Flow Stability Suite', () => {
  beforeEach(() => {
    __resetTestMemoryDatabase();
    resetDatabaseInitFlagForTests();
    ensureDatabaseInitialized();
  });

  it('supports re-buying a previously settled skin via partial unique index and same-batch buy->sell->rebuy', () => {
    const wear = '0.081234567891';
    const seed = 421;
    const report = ingestPlatformSyncBatch(
      {
        platform: 'BUFF',
        buyOrders: [
          {
            platform: 'BUFF',
            externalOrderId: 'B-BUY-1',
            direction: 'BUY',
            marketHashName: 'AK-47 | Redline (Minimal Wear)',
            cnName: 'AK-47 | 红线 (略有磨损)',
            paintWearRaw: wear,
            paintSeed: seed,
            grossAmountCents: 100000,
            feeCents: 0,
            netAmountCents: 100000,
            tradeTime: NOW - 20 * DAY,
            rawPayloadJson: '{}',
          },
          {
            platform: 'BUFF',
            externalOrderId: 'B-BUY-2',
            direction: 'BUY',
            marketHashName: 'AK-47 | Redline (Minimal Wear)',
            cnName: 'AK-47 | 红线 (略有磨损)',
            paintWearRaw: wear,
            paintSeed: seed,
            grossAmountCents: 110000,
            feeCents: 0,
            netAmountCents: 110000,
            tradeTime: NOW - 5 * DAY,
            rawPayloadJson: '{}',
          },
        ],
        sellOrders: [
          {
            platform: 'BUFF',
            externalOrderId: 'B-SELL-1',
            direction: 'SELL',
            marketHashName: 'AK-47 | Redline (Minimal Wear)',
            cnName: 'AK-47 | 红线 (略有磨损)',
            paintWearRaw: wear,
            paintSeed: seed,
            grossAmountCents: 120000,
            feeCents: 3000,
            netAmountCents: 117000,
            tradeTime: NOW - 10 * DAY,
            rawPayloadJson: '{}',
          },
        ],
        rentalOrders: [],
        wallet: null,
      },
      NOW,
    );

    expect(report.buysImported).toBe(2);
    expect(report.positionsClosed).toBe(1);
    expect(report.pendingConfirmCount).toBe(0);

    const state = loadFullPortfolioState();
    const settled = state.assets.filter((a) => a.status === 'SETTLED');
    const active = state.assets.filter((a) => a.status !== 'SETTLED');
    expect(settled).toHaveLength(1);
    expect(active).toHaveLength(1);
    expect(active[0].purchaseCostCents).toBe(110000);
    expect(active[0].fingerprintHash).toBeTruthy();

    // Within 12h of settlement when active copy was re-bought shortly after sale,
    // Tier 1 exact match prefers the active copy over the settled copy
    const activeReboughtSoon = { ...active[0], purchaseTime: NOW - 10 * DAY + 1800 };
    const decision = matchIncomingItemToAsset(
      {
        sourceType: 'RENTAL',
        canonicalId: activeReboughtSoon.canonicalId,
        paintSeed: seed,
        paintWearRaw: wear,
        eventTime: NOW - 10 * DAY + 3600,
      },
      [settled[0], activeReboughtSoon],
    );
    expect(decision.kind).toBe('MATCHED');
    if (decision.kind === 'MATCHED') {
      expect(decision.assetId).toBe(active[0].id);
    }
  });

  it('detaches sticker cleanly after cashflow rebuild and preserves sticker cashflows on cost edits', () => {
    insertDict('ak-redline', 'AK-47 | Redline (Minimal Wear)', 'AK-47 | 红线');
    insertDict('stk-crown', 'Sticker | Crown (Foil)', '印花 | 皇冠（闪亮）');

    const weaponId = createManualAsset({
      canonicalId: 'ak-redline',
      purchasePlatform: 'BUFF',
      purchaseCostCents: 100000,
      purchaseTime: NOW - 10 * DAY,
      initialStatus: 'IN_INVENTORY',
    });
    const stickerId = createManualAsset({
      canonicalId: 'stk-crown',
      purchasePlatform: 'BUFF',
      purchaseCostCents: 30000,
      purchaseTime: NOW - 9 * DAY,
      initialStatus: 'IN_INVENTORY',
    });

    attachStickersToAsset({ targetAssetId: weaponId, stickerAssetIds: [stickerId], nowSec: NOW });

    // Edit weapon total cost (weapon + sticker = 150000 -> weapon buy order should become 120000)
    updateAssetCostAndNotes({
      assetId: weaponId,
      purchaseCostCents: 150000,
      purchaseTime: NOW - 10 * DAY,
      purchasePlatform: 'UUYP',
      notes: 'updated',
    });

    // Rebuild cashflow ledger (regenerates all cashflow_ledger.id values)
    rebuildCashflowLedgerFromOrders(NOW);

    const beforeDetach = loadFullPortfolioState();
    const weaponRow = beforeDetach.assets.find((a) => a.id === weaponId)!;
    const stickers = JSON.parse(weaponRow.stickersJson!) as { id: string }[];
    expect(stickers).toHaveLength(1);

    // Detach after rebuild must NOT crash on uq_cashflow_ref
    const detached = detachStickerFromAsset({
      targetAssetId: weaponId,
      stickerRecordId: stickers[0].id,
      nowSec: NOW,
    });
    expect(detached.deductedCostCents).toBe(30000);

    const after = loadFullPortfolioState();
    const audit = auditLedgerIntegrity({
      assets: after.assets,
      tradeOrders: after.tradeOrders,
      rentalOrders: after.rentalOrders,
      cashflows: after.cashflows,
      prices: after.prices,
      withdrawals: after.withdrawals,
      dictionaryMap: Object.fromEntries(after.dictionary.map((d) => [d.canonicalId, d])),
      pendingConfirmCount: 0,
      nowSec: NOW,
    });
    expect(audit.cashflowDrift.isConsistent).toBe(true);
  });

  it('closes active rentals on settlement and settles target asset on SELL rebind', () => {
    insertDict('awp-asiimov', 'AWP | Asiimov (Field-Tested)', 'AWP | 二西莫夫');
    const a1 = createManualAsset({
      canonicalId: 'awp-asiimov',
      purchasePlatform: 'BUFF',
      purchaseCostCents: 80000,
      purchaseTime: NOW - 20 * DAY,
      initialStatus: 'RENTING',
    });
    const a2 = createManualAsset({
      canonicalId: 'awp-asiimov',
      purchasePlatform: 'BUFF',
      purchaseCostCents: 82000,
      purchaseTime: NOW - 15 * DAY,
      initialStatus: 'RENTING',
    });

    const db = getDb();
    const r1Id = addManualRentalOrder({
      assetId: a1,
      platform: 'UUYP',
      status: 'ACTIVE',
      leaseDays: 8,
      dailyRentCents: 200,
      platformFeeRate: 0.2,
      depositCents: 80000,
      startTime: NOW - 5 * DAY,
    });
    const r2Id = addManualRentalOrder({
      assetId: a2,
      platform: 'UUYP',
      status: 'ACTIVE',
      leaseDays: 8,
      dailyRentCents: 200,
      platformFeeRate: 0.2,
      depositCents: 82000,
      startTime: NOW - 4 * DAY,
    });

    // Settling a1 closes r1
    settleAsset({
      assetId: a1,
      settledType: 'SOLD',
      settledNetCents: 90000,
      settledTime: NOW - DAY,
      platform: 'BUFF',
    });
    const r1 = db.select().from(rentalOrders).where(eq(rentalOrders.id, r1Id)).get();
    expect(r1?.status).toBe('COMPLETED');

    // Rebinding the sell order from a1 to unsettled a2 settles a2 and closes r2
    const sellOrder = db
      .select()
      .from(tradeOrders)
      .where(eq(tradeOrders.assetId, a1))
      .all()
      .find((o) => o.direction === 'SELL')!;
    updateTradeOrderDetails({
      tradeOrderId: sellOrder.id,
      assetId: a2,
      nowSec: NOW,
    });
    const a2Row = db.select().from(assets).where(eq(assets.id, a2)).get();
    const r2 = db.select().from(rentalOrders).where(eq(rentalOrders.id, r2Id)).get();
    expect(a2Row?.status).toBe('SETTLED');
    expect(r2?.status).toBe('COMPLETED');

    // Manual historical COMPENSATED & ¥0 sells cause zero cashflow drift
    addManualHistoricalSellOrder({
      canonicalId: 'awp-asiimov',
      platform: 'UUYP',
      settledType: 'COMPENSATED',
      grossAmountCents: 85000,
      feeCents: 0,
      settledNetCents: 85000,
      settledTime: NOW - 2 * DAY,
    });
    addManualHistoricalSellOrder({
      canonicalId: 'awp-asiimov',
      platform: 'BUFF',
      settledType: 'SOLD',
      grossAmountCents: 0,
      feeCents: 0,
      settledNetCents: 0,
      settledTime: NOW - 3 * DAY,
    });
    const state = loadFullPortfolioState();
    const audit = auditLedgerIntegrity({
      assets: state.assets,
      tradeOrders: state.tradeOrders,
      rentalOrders: state.rentalOrders,
      cashflows: state.cashflows,
      prices: state.prices,
      withdrawals: state.withdrawals,
      dictionaryMap: Object.fromEntries(state.dictionary.map((d) => [d.canonicalId, d])),
      pendingConfirmCount: 0,
      nowSec: NOW,
    });
    expect(audit.cashflowDrift.isConsistent).toBe(true);
  });

  it('merges >= 4 orphans in reconcileLedger without starving Step D pending sells', () => {
    const db = getDb();
    for (let i = 1; i <= 4; i++) {
      const cid = `skin-m-${i}`;
      insertDict(cid, `Skin M ${i} (Field-Tested)`, `饰品M${i}`);
      const paidId = createManualAsset({
        canonicalId: cid,
        paintWearRaw: `0.210000000${i}`,
        paintSeed: 100 + i,
        purchasePlatform: 'BUFF',
        purchaseCostCents: 50000,
        purchaseTime: NOW - 20 * DAY,
        initialStatus: 'IN_INVENTORY',
      });
      expect(paidId).toBeTruthy();
      db.insert(assets)
        .values({
          id: `orphan-${i}`,
          canonicalId: cid,
          fingerprintHash: null,
          paintWearRaw: `0.210000000${i}`,
          paintWear: Number(`0.210000000${i}`),
          paintSeed: 100 + i,
          phaseTag: null,
          stickersJson: null,
          currentSteamAssetId: null,
          status: 'IN_INVENTORY',
          costSource: 'UNLINKED',
          purchasePlatform: null,
          purchaseOrderId: null,
          purchaseTime: NOW - 18 * DAY,
          purchaseCostCents: 0,
          createdAt: NOW,
          updatedAt: NOW,
        })
        .run();
    }

    // Add a pending sell for skin-m-4 that must still be reconciled after 4 orphan merges
    db.insert(tradeOrders)
      .values({
        id: 'pending-sell-4',
        platform: 'BUFF',
        externalOrderId: 'S-4',
        direction: 'SELL',
        assetId: null,
        canonicalId: 'skin-m-4',
        matchConfidence: 'PENDING_CONFIRM',
        grossAmountCents: 60000,
        feeCents: 1500,
        netAmountCents: 58500,
        tradeTime: NOW - 2 * DAY,
        rawPayloadJson: JSON.stringify({
          id: 'S-4',
          price: '600',
          income: '585',
          transact_time: NOW - 2 * DAY,
          asset_info: { paintwear: '0.2100000004', info: { paintseed: 104 } },
        }),
        createdAt: NOW,
      })
      .run();

    const res = reconcileLedger(NOW);
    expect(res.mergedOrphans).toBe(4);
    expect(res.sellsSettled).toBe(1);
  });

  it('restores deleted assets across remapped dictionary IDs without FK crash', () => {
    insertDict('old-canon-id', 'M4A1-S | Printstream (Field-Tested)', 'M4A1 消音型 | 印花集');
    const aid = createManualAsset({
      canonicalId: 'old-canon-id',
      purchasePlatform: 'BUFF',
      purchaseCostCents: 90000,
      purchaseTime: NOW - 10 * DAY,
      initialStatus: 'IN_INVENTORY',
    });
    deleteAssetFromLedger(aid, '误删测试');

    // Simulate old dictionary row being pruned and recreated with a new canonicalId for same marketHashName
    const sqlite = getSqliteDb();
    sqlite.runSync(`DELETE FROM item_dictionary WHERE canonical_id = 'old-canon-id'`);
    insertDict('new-canon-id', 'M4A1-S | Printstream (Field-Tested)', 'M4A1 消音型 | 印花集');

    const restored = batchRestoreIgnoredRecycleBinEntries([
      { kind: 'ASSET', key: `asset:${aid}`, platform: 'BUFF', externalId: aid },
    ]);
    expect(restored).toBe(1);
    const row = getDb().select().from(assets).where(eq(assets.id, aid)).get();
    expect(row?.canonicalId).toBe('new-canon-id');
  });

  it('fixes UUYP 10% hardcoded fee, null pagination truncation, ECO multi-asset rejection, batch expansion, and BUFF stored payload', () => {
    // 1. UUYP lease without explicit fee delegates to feeConfig (default 20%)
    const leases = parseUuypLeaseOrders([
      {
        orderNo: 'UU-LEASE-20',
        commodityHashName: 'AWP | Redline (Minimal Wear)',
        commodityName: 'AWP | 红线',
        leaseDays: 10,
        leasePriceYuan: '10',
        totalRent: '100',
        status: 2,
        startTime: NOW - 10 * DAY,
        endTime: NOW,
      },
    ]);
    expect(leases).toHaveLength(1);
    expect(leases[0].platformFeeCents).toBe(0);
    const mergedLease = mergeRentalSnapshot(leases[0], undefined, DEFAULT_FEE_CONFIG, false);
    expect(mergedLease?.platformFeeCents).toBe(2000);
    expect(mergedLease?.netRentCents).toBe(8000);

    // 2. COMPLETED -> BOUGHT_OUT upgrade allowed; C5 sublease reward applied even with base fee > 0
    const completedExisting: RentalOrderRecord = {
      id: 'r-upgrade',
      platform: 'C5',
      externalLeaseId: 'C5-L-1',
      assetId: 'a1',
      canonicalId: 'awp-redline',
      matchConfidence: 'EXACT',
      status: 'COMPLETED',
      leaseDays: 8,
      dailyRentCents: 1000,
      grossRentCents: 8000,
      platformFeeCents: 400,
      isSubleased: false,
      subleaseRewardCents: 0,
      netRentCents: 7600,
      depositCents: 0,
      compensationCents: 0,
      startTime: NOW - 10 * DAY,
      expectedEndTime: NOW - 2 * DAY,
      actualReturnTime: NOW - 2 * DAY,
      cooldownEndTime: null,
      sourceUpdatedAt: NOW - 2 * DAY,
      rawPayloadJson: '{}',
      createdAt: NOW - 10 * DAY,
      updatedAt: NOW - 2 * DAY,
    };
    const upgraded = mergeRentalSnapshot(
      {
        platform: 'C5',
        externalLeaseId: 'C5-L-1',
        marketHashName: 'AWP | Redline (Minimal Wear)',
        cnName: 'AWP | 红线',
        status: 'BOUGHT_OUT',
        isSubleased: true,
        leaseDays: 8,
        dailyRentCents: 1000,
        grossRentCents: 8000,
        platformFeeCents: 400,
        netRentCents: 7600,
        depositCents: 0,
        compensationCents: 500,
        startTime: NOW - 10 * DAY,
        expectedEndTime: NOW - 2 * DAY,
        actualReturnTime: NOW - 2 * DAY,
        cooldownEndTime: null,
        sourceUpdatedAt: NOW - DAY,
        rawPayloadJson: '{"status":"买断","sublease":1}',
      },
      completedExisting,
      DEFAULT_FEE_CONFIG,
      false,
    );
    expect(upgraded?.status).toBe('BOUGHT_OUT');
    expect(upgraded?.subleaseRewardCents).toBe(400);
    expect(upgraded?.netRentCents).toBe(7200);

    // 3. orderPageHasMore ignores null/empty totalPages and recurses into data
    expect(
      orderPageHasMore({ totalPages: null, total: '', data: { totalCount: 120, pageSize: 50 } }, 1),
    ).toBe(true);
    expect(orderPageHasMore({ totalPages: '', data: { hasNextPage: true } }, 1)).toBe(true);

    // 4. isRejectedEcoTradePayload unwraps { order, asset }
    expect(
      isRejectedEcoTradePayload(
        JSON.stringify({ order: { State: 6 }, asset: { StateName: '已取消' } }),
      ),
    ).toBe(true);

    // 5. Batch expansion does NOT resurrect rejected child items in C5/UUYP/ECO
    const c5Buys = parseC5BuyOrders([
      {
        orderId: 'C5-BATCH-1',
        orderAssetNum: 2,
        orderAmount: 20,
        orderCreateTime: NOW,
        orderAssetList: [
          { itemName: 'Fracture Case', marketHashName: 'Fracture Case', price: 10, status: 3 },
          { itemName: 'Fracture Case', marketHashName: 'Fracture Case', price: 10, statusName: '已取消' },
        ],
      },
    ]);
    expect(c5Buys).toHaveLength(1);

    const uuypBuys = parseUuypTradeOrders(
      [
        {
          orderNo: 'UU-BATCH-1',
          productCount: 2,
          totalAmount: '20',
          createTime: NOW,
          productDetailList: [
            { commodityHashName: 'Fracture Case', priceYuan: '10', statusName: '已完成' },
            { commodityHashName: 'Fracture Case', priceYuan: '10', statusName: '已取消' },
          ],
        },
      ],
      'BUY',
    );
    expect(uuypBuys).toHaveLength(1);

    const ecoBuys = parseEcoBuyOrders([
      {
        OrderNo: 'ECO-BATCH-1',
        State: 6,
        GoodsCount: 2,
        TotalMoney: 20,
        FinishTime: NOW,
        Assets: [
          { HashName: 'Fracture Case', Price: 10, State: 6 },
          { HashName: 'Fracture Case', Price: 10, StateName: '已取消' },
        ],
      },
    ]);
    expect(ecoBuys).toHaveLength(1);

    // 6. BUFF stored rawPayloadJson preserves goods_info for parseStoredBuy / parseStoredSale
    const buffParsed = parseBuffBuyHistory({
      data: {
        items: [
          {
            id: 'BUFF-1',
            goods_id: 777,
            price: '123.45',
            state: 3,
            transact_time: NOW,
            asset_info: { paintwear: '0.1512345678', info: { paintseed: 88 } },
          },
        ],
        goods_infos: {
          '777': { market_hash_name: 'AK-47 | Asiimov (Field-Tested)', name: 'AK-47 | 二西莫夫' },
        },
      },
    });
    expect(buffParsed).toHaveLength(1);
    const reParsedBuy = parseStoredBuy({
      id: 'ord-1',
      platform: 'BUFF',
      externalOrderId: 'BUFF-1',
      direction: 'BUY',
      assetId: null,
      canonicalId: 'ak-47-asiimov-ft',
      matchConfidence: 'PENDING_CONFIRM',
      grossAmountCents: 12345,
      feeCents: 0,
      netAmountCents: 12345,
      tradeTime: NOW,
      rawPayloadJson: buffParsed[0].rawPayloadJson,
      createdAt: NOW,
    });
    expect(reParsedBuy?.marketHashName).toBe('AK-47 | Asiimov (Field-Tested)');

    // Also legacy BUFF sell without goods_info works when dictHint is passed
    const buffSellLegacy = parseStoredSale(
      {
        id: 'ord-2',
        platform: 'BUFF',
        externalOrderId: 'BUFF-2',
        direction: 'SELL',
        assetId: null,
        canonicalId: 'ak-47-asiimov-ft',
        matchConfidence: 'PENDING_CONFIRM',
        grossAmountCents: 13000,
        feeCents: 325,
        netAmountCents: 12675,
        tradeTime: NOW,
        rawPayloadJson: JSON.stringify({ id: 'BUFF-2', price: '130', income: '126.75', state: 3 }),
        createdAt: NOW,
      },
      { marketHashName: 'AK-47 | Asiimov (Field-Tested)', cnName: 'AK-47 | 二西莫夫' },
    );
    expect(buffSellLegacy?.marketHashName).toBe('AK-47 | Asiimov (Field-Tested)');
    expect(parseBuffSellHistory({ data: { items: [] } })).toEqual([]);
  });

  it('hardens backup crypto against MAC boundary shift, non-integer iterations, and validates restore payload', () => {
    const env = encryptBackupPayload('{"hello":"virent"}', 'secret123', 1000);
    // Tamper cipher / iterations
    expect(() =>
      decryptBackupPayload({ ...env, cipher: 'NONE' as typeof env.cipher }, 'secret123'),
    ).toThrow();
    expect(() =>
      decryptBackupPayload({ ...env, iterations: 'abc' as unknown as number }, 'secret123'),
    ).toThrow();

    // Boundary shift: move 1 byte from nonce to front of ciphertext (same concatenated bytes!)
    const nonceBin = atob(env.nonceB64);
    const ctBin = atob(env.ciphertextB64);
    const shiftedNonce = btoa(nonceBin.slice(0, 15));
    const shiftedCt = btoa(nonceBin.slice(15) + ctBin);
    expect(() =>
      decryptBackupPayload(
        { ...env, nonceB64: shiftedNonce, ciphertextB64: shiftedCt },
        'secret123',
      ),
    ).toThrow();

    // Sanitized payload resets isConnected to 0
    getSqliteDb().runSync(
      `INSERT OR REPLACE INTO platform_accounts
       (id, platform, auth_mode, secure_cred_key, is_connected, available_balance_cents, frozen_balance_cents, pending_rent_cents, last_sync_order_time, updated_at)
       VALUES ('BUFF', 'BUFF', 'WEBVIEW', 'cred_secret', 1, 1000, 0, 0, 0, ?)`,
      [NOW],
    );
    const sanitized = buildSanitizedBackupPayload();
    expect(sanitized.tables.platformAccounts[0].secureCredKey).toBeNull();
    expect(sanitized.tables.platformAccounts[0].isConnected).toBe(0);

    // Malformed backup missing required table array fails cleanly
    const badEnv = encryptBackupPayload(
      JSON.stringify({ schemaVersion: 1, exportedAt: NOW, tables: { assets: [], itemDictionary: [] } }),
      'secret123',
      1000,
    );
    expect(() => restoreEncryptedBackupJson(JSON.stringify(badEnv), 'secret123')).toThrow(
      '不支持的备份结构版本',
    );
  });

  it('validates calendar dates, timezone timestamps, full-width yen, and extreme wear exponents', () => {
    expect(Number.isNaN(parseDateBoundarySec('2026-02-31', false))).toBe(true);
    expect(parseDateInputToCstSec('2026-02-31')).toBeNull();
    expect(parseDateInputToCstSec('2026-02-28')).not.toBeNull();
    expect(toUnixSec('2026-05-01 12:00:00Z', 0)).toBe(Date.parse('2026-05-01T12:00:00Z') / 1000);
    expect(yuanToCents('￥12.80')).toBe(1280);
    expect(normalizeWear('.1523456789', 10)).toBe('0.1523456789');
    expect(normalizeWear('1e-999999999', 10)).toBeNull();
  });

  it('aligns LIQUIDATION movers, NAV history, unlinked APR/payback, PERSONAL alerts, zero-quote fallback, and XIRR', () => {
    const asset: AssetRecord = {
      id: 'a-costed',
      canonicalId: 'ak-redline',
      fingerprintHash: null,
      paintWearRaw: null,
      paintWear: null,
      paintSeed: null,
      phaseTag: null,
      stickersJson: null,
      currentSteamAssetId: null,
      status: 'IN_INVENTORY',
      holdingPurpose: 'RENTAL',
      costSource: 'SYNCED',
      purchasePlatform: 'BUFF',
      purchaseOrderId: null,
      purchaseTime: NOW - 30 * DAY,
      purchaseCostCents: 100000,
      targetDailyRentCents: null,
      cooldownUntil: null,
      settledType: null,
      settledTime: null,
      settledNetCents: null,
      notes: null,
      createdAt: NOW - 30 * DAY,
      updatedAt: NOW,
    };
    const appreciationAsset: AssetRecord = {
      ...asset,
      id: 'a-appreciation',
      holdingPurpose: 'APPRECIATION',
    };
    const unlinkedAsset: AssetRecord = {
      ...asset,
      id: 'a-unlinked',
      costSource: 'UNLINKED',
      purchaseCostCents: 0,
    };
    const settledCopy: AssetRecord = {
      ...asset,
      id: 'a-settled',
      status: 'SETTLED',
      settledType: 'SOLD',
      settledTime: NOW - 5 * DAY,
      settledNetCents: 120000,
    };

    const quote: PriceSnapshotRecord = {
      canonicalId: 'ak-redline',
      primaryPlatform: 'BUFF',
      sellFloorCents: 100000,
      buyBidCents: 90000,
      platformPrices: {
        BUFF: { platform: 'BUFF', sellFloorCents: 100000, buyBidCents: 90000, updatedAt: NOW },
      },
      providerSource: 'STEAMDT',
      fetchedAt: NOW,
    };

    const unlinkedRental: RentalOrderRecord = {
      id: 'r-unlinked',
      platform: 'UUYP',
      externalLeaseId: 'U-1',
      assetId: 'a-unlinked',
      canonicalId: 'ak-redline',
      matchConfidence: 'EXACT',
      status: 'COMPLETED',
      leaseDays: 10,
      dailyRentCents: 500,
      grossRentCents: 5000,
      platformFeeCents: 1000,
      netRentCents: 4000,
      depositCents: 0,
      compensationCents: 0,
      startTime: NOW - 20 * DAY,
      expectedEndTime: NOW - 10 * DAY,
      actualReturnTime: NOW - 10 * DAY,
      cooldownEndTime: null,
      rawPayloadJson: null,
      createdAt: NOW - 20 * DAY,
      updatedAt: NOW - 10 * DAY,
    };

    // 1. Flat market in LIQUIDATION mode should report 0% delta (no fake bid-ask cliff)
    const mCosted = computeAssetMetrics(asset, [], quote, DEFAULT_FEE_CONFIG, NOW, 'BUFF');
    const movers = buildHoldingMovers({
      assets: [asset],
      metricsByAssetId: { [asset.id]: mCosted },
      itemPriceHistory: {
        'ak-redline': [{ priceDate: '2025-09-20', sellFloorCents: 100000 }],
      },
      range: '1M',
      valuationMode: 'LIQUIDATION',
      feeConfig: DEFAULT_FEE_CONFIG,
      primaryValuationPlatform: 'BUFF',
      nowSec: NOW,
    });
    expect(movers).toHaveLength(1);
    expect(movers[0].deltaCents).toBe(0);
    expect(movers[0].deltaPct).toBe(0);

    // 2. Zero-price snapshot falls back to purchaseCostCents; OFFLINE/MANUAL withdraw fee is 0
    const zeroQuote: PriceSnapshotRecord = { ...quote, sellFloorCents: 0 };
    const mZero = computeAssetMetrics(asset, [], zeroQuote, DEFAULT_FEE_CONFIG, NOW, 'BUFF');
    expect(mZero.marketFloorValueCents).toBe(100000);
    expect(getWithdrawFeeRateForPlatform(DEFAULT_FEE_CONFIG, 'OFFLINE')).toBe(0);
    expect(getWithdrawFeeRateForPlatform(DEFAULT_FEE_CONFIG, 'MANUAL')).toBe(0);

    // 3. Portfolio summary excludes unlinked rent from APR & respects APPRECIATION alert rules
    const summary = computePortfolioSummary(
      [asset, appreciationAsset, unlinkedAsset],
      { [unlinkedAsset.id]: [unlinkedRental] },
      { 'ak-redline': quote },
      [],
      DEFAULT_FEE_CONFIG,
      NOW,
      'BUFF',
    );
    expect(summary.cumNetRentCents).toBe(4000);
    expect(summary.overallRealizedRentalApr).toBe(0);
    expect(summary.lowEfficiencyAlerts.some((m) => m.assetId === appreciationAsset.id)).toBe(false);

    // 4. Stacked ALL view does not double-count settled sibling in lifetimeTotalPnlCents
    const dictMap: Record<string, ItemDictionaryRecord> = {
      'ak-redline': {
        canonicalId: 'ak-redline',
        marketHashName: 'AK-47 | Redline (Minimal Wear)',
        cnName: 'AK-47 | 红线',
        weaponType: 'RIFLE',
        exterior: 'MW',
        buffGoodsId: null,
        uuypTemplateId: null,
        c5ItemId: null,
        ecoItemId: null,
        iconUrl: null,
        updatedAt: NOW,
      },
    };
    const mSettled = computeAssetMetrics(settledCopy, [], quote, DEFAULT_FEE_CONFIG, NOW, 'BUFF');
    const groups = buildAssetPositionGroups({
      displayedAssets: [asset, settledCopy],
      allAssets: [asset, settledCopy],
      metricsByAssetId: { [asset.id]: mCosted, [settledCopy.id]: mSettled },
      dictionaryMap: dictMap,
      stackByPosition: true,
      sortBy: 'VALUE',
    });
    expect(groups).toHaveLength(1);
    expect(groups[0].lifetimeTotalPnlCents).toBe(20000);

    // 5. Historical K-line openPnlFloorCents excludes 0-cost unlinked asset (no cliff)
    const navPts = buildPortfolioNavHistory({
      assets: [asset, unlinkedAsset],
      quotesByCanonical: { 'ak-redline': quote },
      accounts: [
        {
          id: 'BUFF',
          platform: 'BUFF',
          authMode: 'WEBVIEW',
          secureCredKey: null,
          displayAccountName: null,
          isConnected: true,
          availableBalanceCents: 100000,
          frozenBalanceCents: 0,
          pendingRentCents: 0,
          lastSyncOrderTime: 0,
          lastSyncedAt: null,
          updatedAt: NOW,
        },
      ],
      dailyNavs: [
        {
          snapshotDate: '2025-10-08',
          cashTotalCents: 100000,
          inInventoryValCents: 100000,
          rentingValCents: 0,
          cooldownValCents: 0,
          totalCostCents: 100000,
          cumNetRentCents: 0,
          navFloorCents: 200000,
          navLiquidationCents: 99000 + 86872,
          createdAt: NOW - 2 * DAY,
        },
      ],
      itemPriceHistory: {
        'ak-redline': [{ priceDate: '2025-10-07', sellFloorCents: 100000 }],
      },
      feeConfig: DEFAULT_FEE_CONFIG,
      primaryValuationPlatform: 'BUFF',
      nowSec: NOW,
      currentNavFloorCents: 300000,
      currentNavLiquidationCents: 250000,
      currentActiveCostCents: 100000,
      currentOpenPnlFloorCents: 0,
      currentOpenPnlLiquidationCents: -13128,
    });
    const klinePt = navPts.find((p) => p.date === '2025-10-07');
    const snapPt = navPts.find((p) => p.date === '2025-10-08');
    expect(klinePt?.openPnlFloorCents).toBe(0);
    // Recorded snapshot must subtract discounted cash (99000), not gross 100000
    expect(snapPt?.openPnlLiquidationCents).toBe(86872 - 100000);

    // 6. Large-portfolio XIRR converges cleanly
    const largeXirr = calculateXirr([
      { amountCents: -100_000_000, timestampSec: NOW - 365 * DAY },
      { amountCents: 120_000_000, timestampSec: NOW },
    ]);
    expect(largeXirr).not.toBeNull();
    expect(largeXirr!).toBeCloseTo(0.2, 4);
  });

  it('simulates v1.0.0 -> v1.0.1 dirty database upgrade and runs idempotent self-healing', () => {
    insertDict('awp-dragon', 'AWP | Dragon Lore (Factory New)', 'AWP | 巨龙传说');
    const db = getDb();
    const sqlite = getSqliteDb();

    // (a) Settled asset with a lingering ACTIVE rental
    const settledId = createManualAsset({
      canonicalId: 'awp-dragon',
      purchasePlatform: 'BUFF',
      purchaseCostCents: 500000,
      purchaseTime: NOW - 40 * DAY,
      initialStatus: 'RENTING',
    });
    settleAsset({
      assetId: settledId,
      settledType: 'SOLD',
      settledNetCents: 550000,
      settledTime: NOW - 10 * DAY,
      platform: 'BUFF',
    });
    db.insert(rentalOrders)
      .values({
        id: 'legacy-lingering-active',
        platform: 'UUYP',
        externalLeaseId: 'LEGACY-ACT-1',
        assetId: settledId,
        canonicalId: 'awp-dragon',
        matchConfidence: 'EXACT',
        status: 'ACTIVE',
        leaseDays: 8,
        dailyRentCents: 500,
        grossRentCents: 4000,
        platformFeeCents: 800,
        isSubleased: 0,
        subleaseRewardCents: 0,
        netRentCents: 3200,
        depositCents: 0,
        compensationCents: 0,
        startTime: NOW - 20 * DAY,
        expectedEndTime: NOW - 12 * DAY,
        createdAt: NOW - 20 * DAY,
        updatedAt: NOW - 20 * DAY,
      })
      .run();

    // (b) Active re-bought asset with fingerprint_hash = NULL despite valid high-precision wear & seed
    const wear = '0.012345678912';
    const seed = 777;
    const activeId = createManualAsset({
      canonicalId: 'awp-dragon',
      paintWearRaw: wear,
      paintSeed: seed,
      purchasePlatform: 'BUFF',
      purchaseCostCents: 520000,
      purchaseTime: NOW - 5 * DAY,
      initialStatus: 'IN_INVENTORY',
    });
    sqlite.runSync(`UPDATE assets SET fingerprint_hash = NULL WHERE id = ?`, [activeId]);

    // (c) Unlocked vs locked legacy UUYP synced rentals stamped with hardcoded 10% fee
    db.insert(rentalOrders)
      .values([
        {
          id: 'uuyp-legacy-unlocked',
          platform: 'UUYP',
          externalLeaseId: 'UU-OLD-1',
          assetId: activeId,
          canonicalId: 'awp-dragon',
          matchConfidence: 'EXACT',
          status: 'COMPLETED',
          leaseDays: 10,
          dailyRentCents: 1000,
          grossRentCents: 10000,
          platformFeeCents: 1000, // legacy 10% bug
          isSubleased: 0,
          subleaseRewardCents: 0,
          netRentCents: 9000,
          depositCents: 0,
          compensationCents: 0,
          startTime: NOW - 4 * DAY,
          expectedEndTime: NOW - DAY,
          actualReturnTime: NOW - DAY,
          rawPayloadJson: JSON.stringify({ orderNo: 'UU-OLD-1', totalRent: '100' }),
          createdAt: NOW - 4 * DAY,
          updatedAt: NOW - DAY,
        },
        {
          id: 'uuyp-legacy-locked',
          platform: 'UUYP',
          externalLeaseId: 'UU-OLD-2',
          assetId: activeId,
          canonicalId: 'awp-dragon',
          matchConfidence: 'EXACT',
          status: 'COMPLETED',
          leaseDays: 10,
          dailyRentCents: 1000,
          grossRentCents: 10000,
          platformFeeCents: 1000, // intentionally locked at 10%
          isSubleased: 0,
          subleaseRewardCents: 0,
          netRentCents: 9000,
          depositCents: 0,
          compensationCents: 0,
          startTime: NOW - 3 * DAY,
          expectedEndTime: NOW - DAY,
          actualReturnTime: NOW - DAY,
          rawPayloadJson: JSON.stringify({ orderNo: 'UU-OLD-2', totalRent: '100' }),
          createdAt: NOW - 3 * DAY,
          updatedAt: NOW - DAY,
        },
      ])
      .run();
    saveAppSetting('fee_locked_rental_ids', JSON.stringify(['uuyp-legacy-locked']));
    // Seed initial cashflows for rentals so rebuild/sync can verify alignment
    db.insert(cashflowLedger)
      .values([
        {
          id: 'cf-old-1',
          flowTime: NOW - DAY,
          flowType: 'RENT_IN',
          amountCents: 9000,
          assetId: activeId,
          refOrderType: 'RENTAL',
          refOrderId: 'uuyp-legacy-unlocked',
          notes: 'old',
          createdAt: NOW - DAY,
        },
        {
          id: 'cf-old-2',
          flowTime: NOW - DAY,
          flowType: 'RENT_IN',
          amountCents: 9000,
          assetId: activeId,
          refOrderType: 'RENTAL',
          refOrderId: 'uuyp-legacy-locked',
          notes: 'old',
          createdAt: NOW - DAY,
        },
        {
          id: 'cf-old-3',
          flowTime: NOW - 20 * DAY,
          flowType: 'RENT_IN',
          amountCents: 3200,
          assetId: settledId,
          refOrderType: 'RENTAL',
          refOrderId: 'legacy-lingering-active',
          notes: 'old',
          createdAt: NOW - 20 * DAY,
        },
      ])
      .run();

    // (d) Stale UUYP completedAt sync progress
    saveAppSetting(
      'order_sync_progress_v1',
      JSON.stringify({
        'UUYP:sub-uuyp-main:BUY': { completedAt: NOW - 100, newestOrderTime: NOW - 100 },
        'BUFF:sub-buff-main:BUY': { completedAt: NOW - 100, newestOrderTime: NOW - 100 },
      }),
    );

    // Run repair twice to assert idempotency
    repairLegacySettlements(NOW);
    repairLegacySettlements(NOW);

    const rLingering = db.select().from(rentalOrders).where(eq(rentalOrders.id, 'legacy-lingering-active')).get();
    expect(rLingering?.status).toBe('COMPLETED');

    const aActive = db.select().from(assets).where(eq(assets.id, activeId)).get();
    expect(aActive?.fingerprintHash).toBe(computeFingerprintHash('awp-dragon', seed, wear));

    const rUnlocked = db.select().from(rentalOrders).where(eq(rentalOrders.id, 'uuyp-legacy-unlocked')).get();
    expect(rUnlocked?.platformFeeCents).toBe(2000);
    expect(rUnlocked?.netRentCents).toBe(8000);

    const rLocked = db.select().from(rentalOrders).where(eq(rentalOrders.id, 'uuyp-legacy-locked')).get();
    expect(rLocked?.platformFeeCents).toBe(1000);
    expect(rLocked?.netRentCents).toBe(9000);

    const progress = JSON.parse(
      sqlite.getFirstSync<{ value: string }>(
        `SELECT value FROM app_settings WHERE key = 'order_sync_progress_v1'`,
      )!.value,
    ) as Record<string, { completedAt?: number }>;
    expect(progress['UUYP:sub-uuyp-main:BUY'].completedAt).toBeUndefined();
    expect(progress['BUFF:sub-buff-main:BUY'].completedAt).toBe(NOW - 100);

    const finalState = loadFullPortfolioState();
    const audit = auditLedgerIntegrity({
      assets: finalState.assets,
      tradeOrders: finalState.tradeOrders,
      rentalOrders: finalState.rentalOrders,
      cashflows: finalState.cashflows,
      prices: finalState.prices,
      withdrawals: finalState.withdrawals,
      dictionaryMap: Object.fromEntries(finalState.dictionary.map((d) => [d.canonicalId, d])),
      pendingConfirmCount: 0,
      nowSec: NOW,
    });
    expect(audit.cashflowDrift.isConsistent).toBe(true);
  });
});
