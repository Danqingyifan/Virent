import type { SQLiteDatabase } from 'expo-sqlite';
import { beforeEach, describe, expect, it } from 'vitest';
import type {
  UnifiedRentalOrderDTO,
  UnifiedTradeOrderDTO,
} from '@/adapters/platforms/types';
import { resetDatabaseInitFlagForTests } from '@/db/client';
import { runDatabaseMigrations } from '@/db/migrations';
import {
  __resetTestMemoryDatabase,
  testSqliteAdapter,
} from '@/db/__tests__/mockExpoSqlite';
import {
  batchDeleteAssetsFromLedger,
  batchDeleteOrders,
  batchDismissPendingOrders,
  batchRestoreIgnoredRecycleBinEntries,
  batchSettleAssetsZero,
  batchUpdateAssetManualStatus,
  batchUpdateRentalOrderFees,
  batchUpdateSellOrderFees,
  createManualAsset,
  addManualRentalOrder,
  getIgnoredRecycleBinEntries,
  getLockedRentalFeeIds,
  getLockedTradeFeeIds,
  getPendingConfirmationOrders,
  loadFullPortfolioState,
  recalculateSyncedRentalFees,
  recalculateSyncedSellFees,
  repairLegacySettlements,
  settleAsset,
  undoAssetSale,
  updateAssetSettlementDetails,
  updateRentalOrderDetails,
  updateTradeOrderDetails,
  upsertDictionaryEntryIfMissing,
} from '@/db/repositories/portfolioRepo';
import {
  DEFAULT_FEE_CONFIG,
  getEffectiveRentalFeeRate,
  isC5SubleasedRentalPayload,
} from '@/engine/finance';
import { mergeRentalSnapshot } from '@/engine/rentalSync';
import { ingestPlatformSyncBatch } from '@/engine/syncIngestor';
import type { RentalOrderRecord } from '@/types/domain';

const NOW = 1_795_000_000;
const DAY = 86400;

const C5_SUBLEASED_PAYLOAD = JSON.stringify({
  orderId: 'c5-sub-1',
  status: 21,
  statusName: '已转交',
  orderAssetList: [
    {
      orderAssetId: 'oa-sub',
      status: 'FORWARDED',
      subleaseStatus: 4,
    },
  ],
});

const C5_COMPLETED_PAYLOAD = JSON.stringify({
  orderId: 'c5-done-1',
  status: 17,
  statusName: '已完成',
  orderAssetList: [
    {
      orderAssetId: 'oa-done',
      status: 'COMPLETED',
      subleaseStatus: 5,
    },
  ],
});

const C5_ACTIVE_PAYLOAD = JSON.stringify({
  orderId: 'c5-act-1',
  status: 3,
  statusName: '租赁中',
  orderAssetList: [
    {
      orderAssetId: 'oa-act',
      status: 'LESSEEING',
      subleaseStatus: -1,
    },
  ],
});

const C5_MULTI_ASSET_PAYLOAD = JSON.stringify({
  orderId: 'c5-multi-1',
  status: 17,
  statusName: '已完成',
  orderAssetList: [
    { orderAssetId: '101', status: 'FORWARDED', subleaseStatus: 4 },
    { orderAssetId: '102', status: 'COMPLETED', subleaseStatus: 5 },
  ],
});

function makeBuy(
  overrides: Partial<UnifiedTradeOrderDTO>,
): UnifiedTradeOrderDTO {
  return {
    platform: 'C5',
    externalOrderId: 'buy-1',
    direction: 'BUY',
    marketHashName: 'AK-47 | Slate (Field-Tested)',
    cnName: 'AK-47 | 石板 (久经沙场)',
    paintWearRaw: '0.2012345678',
    paintSeed: 100,
    grossAmountCents: 2000,
    feeCents: 0,
    netAmountCents: 2000,
    tradeTime: NOW - 40 * DAY,
    rawPayloadJson: '{}',
    ...overrides,
  };
}

function makeRental(
  overrides: Partial<UnifiedRentalOrderDTO>,
): UnifiedRentalOrderDTO {
  return {
    platform: 'C5',
    externalLeaseId: 'lease-1',
    status: 'COMPLETED',
    marketHashName: 'AK-47 | Slate (Field-Tested)',
    cnName: 'AK-47 | 石板 (久经沙场)',
    paintWearRaw: '0.2012345678',
    paintSeed: 100,
    leaseDays: 8,
    dailyRentCents: 125,
    grossRentCents: 1000,
    platformFeeCents: 0,
    netRentCents: 1000,
    depositCents: 2000,
    compensationCents: 0,
    startTime: NOW - 30 * DAY,
    expectedEndTime: NOW - 22 * DAY,
    actualReturnTime: NOW - 22 * DAY,
    cooldownEndTime: null,
    rawPayloadJson: C5_COMPLETED_PAYLOAD,
    ...overrides,
  };
}

describe('C5 sublease reward & batch operations', () => {
  beforeEach(() => {
    __resetTestMemoryDatabase();
    resetDatabaseInitFlagForTests();
  });

  it('detects C5 subleased payloads accurately including multi-asset suffixes', () => {
    expect(isC5SubleasedRentalPayload(C5_SUBLEASED_PAYLOAD, 'c5-sub-1')).toBe(
      true,
    );
    expect(isC5SubleasedRentalPayload(C5_COMPLETED_PAYLOAD, 'c5-done-1')).toBe(
      false,
    );
    expect(isC5SubleasedRentalPayload(C5_ACTIVE_PAYLOAD, 'c5-act-1')).toBe(
      false,
    );
    expect(isC5SubleasedRentalPayload(null, 'x')).toBe(false);
    expect(isC5SubleasedRentalPayload('{bad-json', 'x')).toBe(false);

    // Multi-asset matching by orderAssetId suffix
    expect(
      isC5SubleasedRentalPayload(C5_MULTI_ASSET_PAYLOAD, 'c5-multi-1_101'),
    ).toBe(true);
    expect(
      isC5SubleasedRentalPayload(C5_MULTI_ASSET_PAYLOAD, 'c5-multi-1_102'),
    ).toBe(false);
    // Multi-asset matching by index suffix
    expect(
      isC5SubleasedRentalPayload(C5_MULTI_ASSET_PAYLOAD, 'c5-multi-1_0'),
    ).toBe(true);
    expect(
      isC5SubleasedRentalPayload(C5_MULTI_ASSET_PAYLOAD, 'c5-multi-1_1'),
    ).toBe(false);
  });

  it('computes effective rental fee rate and applies 5% reward only to C5 subleased orders', () => {
    const cfg0 = {
      ...DEFAULT_FEE_CONFIG,
      rentalFeeRates: { UUYP: 0.2, C5: 0, ECO: 0, BUFF: 0 },
      c5SubleaseRewardRate: 0.05,
    };
    expect(getEffectiveRentalFeeRate(cfg0, 'C5', C5_SUBLEASED_PAYLOAD)).toBeCloseTo(0.05);
    expect(getEffectiveRentalFeeRate(cfg0, 'C5', C5_COMPLETED_PAYLOAD)).toBeCloseTo(0);
    expect(getEffectiveRentalFeeRate(cfg0, 'UUYP', C5_SUBLEASED_PAYLOAD)).toBeCloseTo(0.2);
    expect(getEffectiveRentalFeeRate(cfg0, 'ECO', C5_SUBLEASED_PAYLOAD)).toBeCloseTo(0);
    expect(getEffectiveRentalFeeRate(cfg0, 'BUFF', C5_SUBLEASED_PAYLOAD)).toBeCloseTo(0);

    const cfg10 = {
      ...cfg0,
      rentalFeeRates: { ...cfg0.rentalFeeRates, C5: 0.1 },
    };
    expect(getEffectiveRentalFeeRate(cfg10, 'C5', C5_SUBLEASED_PAYLOAD)).toBeCloseTo(0.15);
    expect(getEffectiveRentalFeeRate(cfg10, 'C5', C5_COMPLETED_PAYLOAD)).toBeCloseTo(0.1);

    const mergedSub = mergeRentalSnapshot(
      makeRental({ rawPayloadJson: C5_SUBLEASED_PAYLOAD, grossRentCents: 1000 }),
      undefined as unknown as RentalOrderRecord | undefined,
      cfg10,
      false,
    )!;
    expect(mergedSub.isSubleased).toBe(true);
    expect(mergedSub.platformFeeCents).toBe(100);
    expect(mergedSub.subleaseRewardCents).toBe(50);
    expect(mergedSub.netRentCents).toBe(850);

    const mergedNormal = mergeRentalSnapshot(
      makeRental({ rawPayloadJson: C5_COMPLETED_PAYLOAD, grossRentCents: 1000 }),
      undefined as unknown as RentalOrderRecord | undefined,
      cfg10,
      false,
    )!;
    expect(mergedNormal.isSubleased).toBe(false);
    expect(mergedNormal.platformFeeCents).toBe(100);
    expect(mergedNormal.subleaseRewardCents).toBe(0);
    expect(mergedNormal.netRentCents).toBe(900);
  });

  it('recalculates fees with C5 sublease reward and respects locked fee overrides', () => {
    ingestPlatformSyncBatch(
      {
        platform: 'C5',
        buyOrders: [makeBuy({ externalOrderId: 'c5-buy-1' })],
        sellOrders: [],
        rentalOrders: [
          makeRental({
            externalLeaseId: 'c5-lease-sub',
            grossRentCents: 1000,
            netRentCents: 1000,
            startTime: NOW - 30 * DAY,
            expectedEndTime: NOW - 22 * DAY,
            actualReturnTime: NOW - 22 * DAY,
            rawPayloadJson: C5_SUBLEASED_PAYLOAD,
          }),
          makeRental({
            externalLeaseId: 'c5-lease-normal',
            grossRentCents: 1000,
            netRentCents: 1000,
            startTime: NOW - 20 * DAY,
            expectedEndTime: NOW - 12 * DAY,
            actualReturnTime: NOW - 12 * DAY,
            rawPayloadJson: C5_COMPLETED_PAYLOAD,
          }),
          makeRental({
            externalLeaseId: 'c5-lease-locked',
            grossRentCents: 1000,
            netRentCents: 1000,
            startTime: NOW - 10 * DAY,
            expectedEndTime: NOW - 2 * DAY,
            actualReturnTime: NOW - 2 * DAY,
            rawPayloadJson: C5_SUBLEASED_PAYLOAD,
          }),
        ],
        wallet: null,
      },
      NOW,
    );

    const initial = loadFullPortfolioState();
    const subRow = initial.rentalOrders.find(
      (r) => r.externalLeaseId === 'c5-lease-sub',
    )!;
    const normRow = initial.rentalOrders.find(
      (r) => r.externalLeaseId === 'c5-lease-normal',
    )!;
    const lockedRow = initial.rentalOrders.find(
      (r) => r.externalLeaseId === 'c5-lease-locked',
    )!;

    // Batch-lock one C5 subleased order at 0% base + 5% sublease reward = 5%
    const lockedUpdated = batchUpdateRentalOrderFees({
      rentalIds: [lockedRow.id],
      baseFeeRate: 0,
      c5SubleaseRewardRate: 0.05,
      nowSec: NOW,
    });
    expect(lockedUpdated).toBe(1);
    expect(getLockedRentalFeeIds().has(lockedRow.id)).toBe(true);

    // Now recalculate globally with 10% base + 5% sublease reward
    const recalcCount = recalculateSyncedRentalFees({ C5: 0.1 }, NOW, 0.05);
    expect(recalcCount).toBe(2);

    const after = loadFullPortfolioState();
    const afterSub = after.rentalOrders.find((r) => r.id === subRow.id)!;
    const afterNorm = after.rentalOrders.find((r) => r.id === normRow.id)!;
    const afterLocked = after.rentalOrders.find((r) => r.id === lockedRow.id)!;

    expect(afterSub.isSubleased).toBe(true);
    expect(afterSub.platformFeeCents).toBe(100);
    expect(afterSub.subleaseRewardCents).toBe(50);
    expect(afterSub.netRentCents).toBe(850);
    expect(afterNorm.isSubleased).toBe(false);
    expect(afterNorm.platformFeeCents).toBe(100);
    expect(afterNorm.subleaseRewardCents).toBe(0);
    expect(afterNorm.netRentCents).toBe(900);
    expect(afterLocked.isSubleased).toBe(true);
    expect(afterLocked.platformFeeCents).toBe(0);
    expect(afterLocked.subleaseRewardCents).toBe(50);
    expect(afterLocked.netRentCents).toBe(950);

    const subCf = after.cashflows.find((c) => c.refOrderId === subRow.id)!;
    const lockedCf = after.cashflows.find((c) => c.refOrderId === lockedRow.id)!;
    expect(subCf.amountCents).toBe(850);
    expect(lockedCf.amountCents).toBe(950);
  });

  it('batchSettleAssetsZero preserves PURCHASE_OUT cashflows, survives repairLegacySettlements, and supports undoAssetSale', () => {
    ingestPlatformSyncBatch(
      {
        platform: 'BUFF',
        buyOrders: [
          makeBuy({
            platform: 'BUFF',
            externalOrderId: 'case-1',
            marketHashName: 'Kilowatt Case',
            cnName: '千瓦武器箱',
            paintWearRaw: null,
            paintSeed: null,
            grossAmountCents: 500,
            netAmountCents: 500,
          }),
          makeBuy({
            platform: 'BUFF',
            externalOrderId: 'case-2',
            marketHashName: 'Kilowatt Case',
            cnName: '千瓦武器箱',
            paintWearRaw: null,
            paintSeed: null,
            grossAmountCents: 600,
            netAmountCents: 600,
          }),
        ],
        sellOrders: [],
        rentalOrders: [],
        wallet: null,
      },
      NOW,
    );

    const before = loadFullPortfolioState();
    expect(before.assets).toHaveLength(2);
    const ids = before.assets.map((a) => a.id);

    const settled = batchSettleAssetsZero({ assetIds: ids, nowSec: NOW });
    expect(settled).toBe(2);

    // Must survive startup repairLegacySettlements
    repairLegacySettlements(NOW + 10);

    const after = loadFullPortfolioState();
    expect(after.assets.every((a) => a.status === 'SETTLED')).toBe(true);
    expect(after.assets.every((a) => a.settledNetCents === 0)).toBe(true);
    expect(after.assets.every((a) => a.settledType === 'SOLD')).toBe(true);
    const purchaseSum = after.cashflows
      .filter((c) => c.flowType === 'PURCHASE_OUT')
      .reduce((s, c) => s + c.amountCents, 0);
    expect(purchaseSum).toBe(-1100);
    expect(after.cashflows.filter((c) => c.flowType === 'SELL_IN')).toHaveLength(0);

    // Undo one write-off settlement
    undoAssetSale(ids[0], NOW + 20);
    const afterUndo = loadFullPortfolioState();
    expect(afterUndo.assets.find((a) => a.id === ids[0])!.status).toBe('IN_INVENTORY');
    expect(afterUndo.assets.find((a) => a.id === ids[1])!.status).toBe('SETTLED');
  });

  it('batch updates asset status, deletes assets from ledger, and round-trips pending ignore + recycle restore', () => {
    ingestPlatformSyncBatch(
      {
        platform: 'BUFF',
        buyOrders: [
          makeBuy({
            platform: 'BUFF',
            externalOrderId: 'b-1',
            paintWearRaw: '0.1111111111',
            paintSeed: 1,
          }),
          makeBuy({
            platform: 'BUFF',
            externalOrderId: 'b-2',
            paintWearRaw: '0.2222222222',
            paintSeed: 2,
          }),
        ],
        sellOrders: [
          makeBuy({
            platform: 'BUFF',
            externalOrderId: 'orphan-s-1',
            direction: 'SELL',
            marketHashName: 'Revolution Case',
            cnName: '变革武器箱',
            paintWearRaw: null,
            paintSeed: null,
            grossAmountCents: 300,
            netAmountCents: 292,
            tradeTime: NOW - 5 * DAY,
          }),
          makeBuy({
            platform: 'BUFF',
            externalOrderId: 'orphan-s-2',
            direction: 'SELL',
            marketHashName: 'Dreams & Nightmares Case',
            cnName: '梦魇武器箱',
            paintWearRaw: null,
            paintSeed: null,
            grossAmountCents: 900,
            netAmountCents: 877,
            tradeTime: NOW - 4 * DAY,
          }),
        ],
        rentalOrders: [],
        wallet: null,
      },
      NOW,
    );

    const state = loadFullPortfolioState();
    const assetIds = state.assets.map((a) => a.id);
    expect(assetIds).toHaveLength(2);

    const updatedStatus = batchUpdateAssetManualStatus({
      assetIds,
      status: 'LISTED',
      cooldownUntil: null,
      nowSec: NOW,
    });
    expect(updatedStatus).toBe(2);
    expect(loadFullPortfolioState().assets.every((a) => a.status === 'LISTED')).toBe(true);

    // Pending ignore -> Recycle bin -> Batch restore
    const pending = getPendingConfirmationOrders();
    expect(pending).toHaveLength(2);
    const dismissed = batchDismissPendingOrders(
      pending.map((p) => ({ orderType: p.orderType, orderId: p.orderId })),
    );
    expect(dismissed).toBe(2);
    expect(getPendingConfirmationOrders()).toHaveLength(0);

    const bin = getIgnoredRecycleBinEntries();
    expect(bin.length).toBeGreaterThanOrEqual(2);
    const restored = batchRestoreIgnoredRecycleBinEntries(bin);
    expect(restored).toBe(bin.length);
    expect(getIgnoredRecycleBinEntries()).toHaveLength(0);

    // Batch remove assets
    const removed = batchDeleteAssetsFromLedger(assetIds);
    expect(removed).toBe(2);
    expect(loadFullPortfolioState().assets).toHaveLength(0);
    expect(getIgnoredRecycleBinEntries().length).toBeGreaterThanOrEqual(2);
  });

  it('batchDeleteOrders removes mixed trade & rental orders and recalculates linked asset status', () => {
    ingestPlatformSyncBatch(
      {
        platform: 'C5',
        buyOrders: [makeBuy({ externalOrderId: 'mix-buy-1' })],
        sellOrders: [],
        rentalOrders: [
          makeRental({
            externalLeaseId: 'mix-rent-1',
            status: 'ACTIVE',
            startTime: NOW - 2 * DAY,
            expectedEndTime: NOW + 6 * DAY,
            actualReturnTime: null,
            rawPayloadJson: C5_ACTIVE_PAYLOAD,
          }),
        ],
        wallet: null,
      },
      NOW,
    );

    const before = loadFullPortfolioState();
    const asset = before.assets[0];
    const rental = before.rentalOrders[0];
    const buy = before.tradeOrders[0];
    expect(asset.status).toBe('RENTING');

    const deleted = batchDeleteOrders({
      rentalOrderIds: [rental.id],
      tradeOrderIds: [buy.id],
      nowSec: NOW,
    });
    expect(deleted).toBe(2);

    const after = loadFullPortfolioState();
    expect(after.rentalOrders).toHaveLength(0);
    expect(after.tradeOrders).toHaveLength(0);
    expect(after.assets[0].status).toBe('IN_INVENTORY');
    expect(after.assets[0].costSource).toBe('UNLINKED');
    expect(after.assets[0].purchaseCostCents).toBe(0);
  });

  it('recalculateSyncedRentalFees updates unlocked MANUAL/OCR rentals while skipping locked ones', () => {
    upsertDictionaryEntryIfMissing({
      canonicalId: 'talon-vanilla',
      marketHashName: '★ Talon Knife',
      cnName: '锯齿爪刀 (★)',
      weaponType: 'KNIFE',
      exterior: null,
      iconUrl: null,
    });
    const assetId = createManualAsset({
      canonicalId: 'talon-vanilla',
      purchasePlatform: 'UUYP',
      purchaseCostCents: 412999,
      purchaseTime: NOW - 300 * DAY,
      initialStatus: 'IN_INVENTORY',
    });
    const ocrRentalId = addManualRentalOrder({
      assetId,
      platform: 'UUYP',
      status: 'COMPLETED',
      leaseDays: 200,
      dailyRentCents: 209,
      platformFeeRate: 0,
      depositCents: 400000,
      netRentOverrideCents: 41760,
      startTime: NOW - 210 * DAY,
    });
    const lockedRentalId = addManualRentalOrder({
      assetId,
      platform: 'UUYP',
      status: 'COMPLETED',
      leaseDays: 10,
      dailyRentCents: 100,
      platformFeeRate: 0,
      depositCents: 400000,
      netRentOverrideCents: 1000,
      startTime: NOW - 15 * DAY,
    });
    batchUpdateRentalOrderFees({
      rentalIds: [lockedRentalId],
      baseFeeRate: 0,
      nowSec: NOW,
    });

    const updated = recalculateSyncedRentalFees({ UUYP: 0.2 }, NOW);
    expect(updated).toBe(1);

    const state = loadFullPortfolioState();
    const ocrAfter = state.rentalOrders.find((r) => r.id === ocrRentalId)!;
    expect(ocrAfter.platformFeeCents).toBe(8352);
    expect(ocrAfter.netRentCents).toBe(33408);
    expect(
      state.cashflows.find((c) => c.refOrderId === ocrRentalId)?.amountCents,
    ).toBe(33408);

    const lockedAfter = state.rentalOrders.find((r) => r.id === lockedRentalId)!;
    expect(lockedAfter.platformFeeCents).toBe(0);
    expect(lockedAfter.netRentCents).toBe(1000);
  });

  it('recalculates SELL orders globally, supports batchUpdateSellOrderFees locking, and skips ¥0 write-offs', () => {
    for (const id of ['skin-sell-1', 'skin-sell-2', 'skin-zero-3']) {
      upsertDictionaryEntryIfMissing({
        canonicalId: id,
        marketHashName: `AK-47 | ${id} (Field-Tested)`,
        cnName: `AK-47 | ${id} (久经沙场)`,
        weaponType: 'RIFLE',
        exterior: 'FT',
        iconUrl: null,
      });
    }
    const a1 = createManualAsset({
      canonicalId: 'skin-sell-1',
      purchasePlatform: 'BUFF',
      purchaseCostCents: 10000,
      purchaseTime: NOW - 50 * DAY,
      initialStatus: 'IN_INVENTORY',
    });
    const a2 = createManualAsset({
      canonicalId: 'skin-sell-2',
      purchasePlatform: 'UUYP',
      purchaseCostCents: 10000,
      purchaseTime: NOW - 50 * DAY,
      initialStatus: 'IN_INVENTORY',
    });
    const a3 = createManualAsset({
      canonicalId: 'skin-zero-3',
      purchasePlatform: 'BUFF',
      purchaseCostCents: 500,
      purchaseTime: NOW - 50 * DAY,
      initialStatus: 'IN_INVENTORY',
    });
    settleAsset({
      assetId: a1,
      settledType: 'SOLD',
      grossAmountCents: 20000,
      feeCents: 0,
      settledNetCents: 20000,
      settledTime: NOW - 10 * DAY,
      platform: 'BUFF',
    });
    settleAsset({
      assetId: a2,
      settledType: 'SOLD',
      grossAmountCents: 20000,
      feeCents: 0,
      settledNetCents: 20000,
      settledTime: NOW - 9 * DAY,
      platform: 'UUYP',
    });
    batchSettleAssetsZero({ assetIds: [a3], nowSec: NOW });

    const before = loadFullPortfolioState();
    const s1 = before.tradeOrders.find((o) => o.assetId === a1 && o.direction === 'SELL')!;
    const s2 = before.tradeOrders.find((o) => o.assetId === a2 && o.direction === 'SELL')!;

    // Lock s2 at 0% via batchUpdateSellOrderFees
    expect(batchUpdateSellOrderFees({ tradeOrderIds: [s2.id], sellFeeRate: 0, nowSec: NOW })).toBe(1);
    expect(getLockedTradeFeeIds().has(s2.id)).toBe(true);

    // Recalculate globally: BUFF 2.5%, UUYP 1%
    const count = recalculateSyncedSellFees({ BUFF: 0.025, UUYP: 0.01 }, NOW);
    expect(count).toBe(1);

    const after = loadFullPortfolioState();
    const s1After = after.tradeOrders.find((o) => o.id === s1.id)!;
    expect(s1After.feeCents).toBe(500);
    expect(s1After.netAmountCents).toBe(19500);
    expect(after.assets.find((a) => a.id === a1)!.settledNetCents).toBe(19500);
    expect(after.cashflows.find((c) => c.refOrderId === s1.id)?.amountCents).toBe(19500);

    const s2After = after.tradeOrders.find((o) => o.id === s2.id)!;
    expect(s2After.feeCents).toBe(0);
    expect(s2After.netAmountCents).toBe(20000);
    expect(after.assets.find((a) => a.id === a2)!.settledNetCents).toBe(20000);
  });

  it('edits trade, settlement, and rental dates and keeps fee unlock behavior when only date changes', () => {
    upsertDictionaryEntryIfMissing({
      canonicalId: 'skin-edit-date',
      marketHashName: 'AWP | Edit Date (Field-Tested)',
      cnName: 'AWP | 测试改日期 (久经沙场)',
      weaponType: 'RIFLE',
      exterior: 'FT',
      iconUrl: null,
    });
    const assetId = createManualAsset({
      canonicalId: 'skin-edit-date',
      purchasePlatform: 'UUYP',
      purchaseCostCents: 30000,
      purchaseTime: NOW - 100 * DAY,
      initialStatus: 'IN_INVENTORY',
    });
    const rentalId = addManualRentalOrder({
      assetId,
      platform: 'UUYP',
      status: 'COMPLETED',
      leaseDays: 10,
      dailyRentCents: 100,
      platformFeeRate: 0,
      depositCents: 30000,
      netRentOverrideCents: 1000,
      startTime: NOW - 60 * DAY,
    });
    // Change ONLY date/days without changing fee -> must NOT lock fee
    const newStart = NOW - 40 * DAY;
    updateRentalOrderDetails({
      rentalId,
      platformFeeCents: 0,
      startTime: newStart,
      leaseDays: 12,
      nowSec: NOW,
    });
    expect(getLockedRentalFeeIds().has(rentalId)).toBe(false);
    const state1 = loadFullPortfolioState();
    const rAfter = state1.rentalOrders.find((r) => r.id === rentalId)!;
    expect(rAfter.startTime).toBe(newStart);
    expect(rAfter.leaseDays).toBe(12);
    expect(rAfter.expectedEndTime).toBe(newStart + 12 * DAY);
    expect(rAfter.actualReturnTime).toBe(newStart + 12 * DAY);
    expect(state1.cashflows.find((c) => c.refOrderId === rentalId)?.flowTime).toBe(
      Math.min(newStart + 12 * DAY, NOW),
    );

    // Edit settlement date & fee on asset
    settleAsset({
      assetId,
      settledType: 'BOUGHT_OUT',
      grossAmountCents: 35000,
      feeCents: 0,
      settledNetCents: 35000,
      settledTime: NOW,
      platform: 'UUYP',
    });
    const newSettleTime = NOW - 5 * DAY;
    updateAssetSettlementDetails({
      assetId,
      settledTime: newSettleTime,
      settledType: 'BOUGHT_OUT',
      platform: 'BUFF',
      grossAmountCents: 36000,
      feeCents: 900,
      settledNetCents: 35100,
      nowSec: NOW,
    });
    const state2 = loadFullPortfolioState();
    const aAfter = state2.assets.find((a) => a.id === assetId)!;
    expect(aAfter.settledTime).toBe(newSettleTime);
    expect(aAfter.settledNetCents).toBe(35100);
    const saleOrder = state2.tradeOrders.find((o) => o.assetId === assetId && o.direction === 'BUYOUT')!;
    expect(saleOrder.platform).toBe('BUFF');
    expect(saleOrder.tradeTime).toBe(newSettleTime);
    expect(saleOrder.feeCents).toBe(900);
    expect(saleOrder.netAmountCents).toBe(35100);
    expect(getLockedTradeFeeIds().has(saleOrder.id)).toBe(true);

    // Also test direct updateTradeOrderDetails on BUY order
    const buyOrder = state2.tradeOrders.find((o) => o.assetId === assetId && o.direction === 'BUY')!;
    const newBuyTime = NOW - 120 * DAY;
    updateTradeOrderDetails({
      tradeOrderId: buyOrder.id,
      tradeTime: newBuyTime,
      platform: 'C5',
      grossAmountCents: 29500,
      feeCents: 0,
      netAmountCents: 29500,
      nowSec: NOW,
    });
    const state3 = loadFullPortfolioState();
    expect(state3.assets.find((a) => a.id === assetId)!.purchaseTime).toBe(newBuyTime);
    expect(state3.assets.find((a) => a.id === assetId)!.purchasePlatform).toBe('C5');
    expect(state3.assets.find((a) => a.id === assetId)!.purchaseCostCents).toBe(29500);
  });

  it('migrates v3 rental_orders to v4 and splits lumped C5 sublease fees once', () => {
    const sqlite = testSqliteAdapter as unknown as SQLiteDatabase;
    sqlite.execSync(`
      CREATE TABLE item_dictionary (
        canonical_id TEXT PRIMARY KEY,
        market_hash_name TEXT NOT NULL UNIQUE,
        cn_name TEXT NOT NULL,
        weapon_type TEXT NOT NULL,
        exterior TEXT,
        buff_goods_id TEXT,
        uuyp_template_id TEXT,
        c5_item_id TEXT,
        eco_item_id TEXT,
        icon_url TEXT,
        updated_at INTEGER NOT NULL
      );
      CREATE TABLE assets (
        id TEXT PRIMARY KEY,
        canonical_id TEXT NOT NULL REFERENCES item_dictionary(canonical_id),
        fingerprint_hash TEXT,
        paint_wear_raw TEXT,
        paint_wear REAL,
        paint_seed INTEGER,
        phase_tag TEXT,
        stickers_json TEXT,
        current_steam_asset_id TEXT,
        status TEXT NOT NULL,
        holding_purpose TEXT NOT NULL DEFAULT 'RENTAL',
        cost_source TEXT NOT NULL,
        purchase_platform TEXT,
        purchase_order_id TEXT,
        purchase_time INTEGER NOT NULL,
        purchase_cost_cents INTEGER NOT NULL DEFAULT 0,
        target_daily_rent_cents INTEGER,
        cooldown_until INTEGER,
        settled_type TEXT,
        settled_time INTEGER,
        settled_net_cents INTEGER,
        notes TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE TABLE rental_orders (
        id TEXT PRIMARY KEY,
        platform TEXT NOT NULL,
        external_lease_id TEXT NOT NULL,
        sync_account_id TEXT,
        asset_id TEXT REFERENCES assets(id),
        canonical_id TEXT NOT NULL REFERENCES item_dictionary(canonical_id),
        match_confidence TEXT NOT NULL DEFAULT 'EXACT',
        status TEXT NOT NULL,
        lease_days INTEGER NOT NULL,
        daily_rent_cents INTEGER NOT NULL,
        gross_rent_cents INTEGER NOT NULL,
        platform_fee_cents INTEGER NOT NULL DEFAULT 0,
        net_rent_cents INTEGER NOT NULL,
        deposit_cents INTEGER NOT NULL DEFAULT 0,
        compensation_cents INTEGER NOT NULL DEFAULT 0,
        start_time INTEGER NOT NULL,
        expected_end_time INTEGER NOT NULL,
        actual_return_time INTEGER,
        cooldown_end_time INTEGER,
        source_updated_at INTEGER,
        raw_payload_json TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE TABLE app_settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      );
      INSERT INTO item_dictionary (canonical_id, market_hash_name, cn_name, weapon_type, updated_at)
      VALUES ('canon-c5', 'AK-47 | Slate (Field-Tested)', 'AK-47 | 板岩 (久经沙场)', 'RIFLE', ${NOW});
      INSERT INTO assets (id, canonical_id, status, cost_source, purchase_time, purchase_cost_cents, created_at, updated_at)
      VALUES ('asset-c5', 'canon-c5', 'IN_INVENTORY', 'MANUAL', ${NOW - 30 * DAY}, 5000, ${NOW}, ${NOW});
      INSERT INTO rental_orders (
        id, platform, external_lease_id, asset_id, canonical_id, match_confidence, status,
        lease_days, daily_rent_cents, gross_rent_cents, platform_fee_cents, net_rent_cents,
        deposit_cents, compensation_cents, start_time, expected_end_time, actual_return_time,
        raw_payload_json, created_at, updated_at
      ) VALUES (
        'lease-lumped', 'C5', 'c5-lumped-1', 'asset-c5', 'canon-c5', 'EXACT', 'COMPLETED',
        8, 70, 560, 112, 448, 5000, 0, ${NOW - 20 * DAY}, ${NOW - 12 * DAY}, ${NOW - 12 * DAY},
        '${C5_SUBLEASED_PAYLOAD.replace(/'/g, "''")}', ${NOW}, ${NOW}
      );
      PRAGMA user_version = 3;
    `);

    runDatabaseMigrations(sqlite);

    expect(sqlite.getFirstSync<{ user_version: number }>('PRAGMA user_version;')).toEqual({
      user_version: 6,
    });
    const migrated = sqlite.getFirstSync<{
      is_subleased: number;
      platform_fee_cents: number;
      sublease_reward_cents: number;
      net_rent_cents: number;
    }>(
      "SELECT is_subleased, platform_fee_cents, sublease_reward_cents, net_rent_cents FROM rental_orders WHERE id = 'lease-lumped';",
    );
    expect(migrated).toEqual({
      is_subleased: 1,
      platform_fee_cents: 84,
      sublease_reward_cents: 28,
      net_rent_cents: 448,
    });

    // Running migrations a second time must be idempotent (never double-split)
    runDatabaseMigrations(sqlite);
    const afterSecond = sqlite.getFirstSync<{
      platform_fee_cents: number;
      sublease_reward_cents: number;
    }>(
      "SELECT platform_fee_cents, sublease_reward_cents FROM rental_orders WHERE id = 'lease-lumped';",
    );
    expect(afterSecond).toEqual({
      platform_fee_cents: 84,
      sublease_reward_cents: 28,
    });
  });

  it('supports manual subleased rental creation and toggling isSubleased on/off with cooldown & cashflow updates', () => {
    const canonId = upsertDictionaryEntryIfMissing({
      canonicalId: 'canon-manual-sub',
      marketHashName: 'AWP | Redline (Minimal Wear)',
      cnName: 'AWP | 红线 (略有磨损)',
      weaponType: 'RIFLE',
      exterior: 'MW',
      iconUrl: null,
    });
    const assetId = createManualAsset({
      canonicalId: canonId,
      purchasePlatform: 'C5',
      purchaseCostCents: 30000,
      purchaseTime: NOW - 40 * DAY,
      initialStatus: 'IN_INVENTORY',
    });

    const leaseId = addManualRentalOrder({
      assetId,
      platform: 'C5',
      status: 'COMPLETED',
      leaseDays: 8,
      dailyRentCents: 125,
      grossRentOverrideCents: 1000,
      platformFeeRate: 0.15,
      isSubleased: true,
      subleaseRewardRate: 0.05,
      depositCents: 30000,
      startTime: NOW - 20 * DAY,
    });

    let state = loadFullPortfolioState();
    let rental = state.rentalOrders.find((r) => r.id === leaseId)!;
    expect(rental.isSubleased).toBe(true);
    expect(rental.platformFeeCents).toBe(150);
    expect(rental.subleaseRewardCents).toBe(50);
    expect(rental.netRentCents).toBe(800);
    expect(rental.cooldownEndTime).toBeNull();
    expect(state.cashflows.find((c) => c.refOrderId === leaseId)?.amountCents).toBe(800);

    // Toggle sublease OFF: reward becomes 0, cooldown restores to +8d, net rises to 850
    updateRentalOrderDetails({
      rentalId: leaseId,
      platformFeeCents: 150,
      isSubleased: false,
      subleaseRewardCents: 0,
      nowSec: NOW,
    });
    state = loadFullPortfolioState();
    rental = state.rentalOrders.find((r) => r.id === leaseId)!;
    expect(rental.isSubleased).toBe(false);
    expect(rental.platformFeeCents).toBe(150);
    expect(rental.subleaseRewardCents).toBe(0);
    expect(rental.netRentCents).toBe(850);
    expect(rental.cooldownEndTime).toBe(rental.actualReturnTime! + 8 * DAY);
    expect(state.cashflows.find((c) => c.refOrderId === leaseId)?.amountCents).toBe(850);

    // Toggle sublease back ON: cooldown clears, reward restores cleanly
    updateRentalOrderDetails({
      rentalId: leaseId,
      platformFeeCents: 100,
      isSubleased: true,
      subleaseRewardCents: 50,
      nowSec: NOW,
    });
    state = loadFullPortfolioState();
    rental = state.rentalOrders.find((r) => r.id === leaseId)!;
    expect(rental.isSubleased).toBe(true);
    expect(rental.platformFeeCents).toBe(100);
    expect(rental.subleaseRewardCents).toBe(50);
    expect(rental.netRentCents).toBe(850);
    expect(rental.cooldownEndTime).toBeNull();
  });
});
