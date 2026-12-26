import { beforeEach, expect, it } from 'vitest';
import type { UnifiedRentalOrderDTO, UnifiedTradeOrderDTO } from '@/adapters/platforms/types';
import { getSqliteDb, resetDatabaseInitFlagForTests } from '@/db/client';
import { getOrderSyncCursors } from '@/db/repositories/orderSyncProgress';
import {
  addManualRentalOrder,
  confirmPendingOrderMatch,
  loadFullPortfolioState,
  updateRentalOrderFee,
} from '@/db/repositories/portfolioRepo';
import { __execRawTestSql, __resetTestMemoryDatabase } from '@/db/__tests__/mockExpoSqlite';
import { ingestPlatformSyncBatch, type PlatformSyncBatch } from '@/engine/syncIngestor';

const NOW = 1_790_000_000;
const DAY = 86400;
const NAME = '★ Classic Knife | Blue Steel (Minimal Wear)';
const purchase: UnifiedTradeOrderDTO = {
  platform: 'C5', externalOrderId: 'probe-buy', direction: 'BUY',
  marketHashName: NAME, paintWearRaw: '0.140712345678', paintSeed: 28,
  grossAmountCents: 152400, netAmountCents: 152400, feeCents: 0,
  tradeTime: NOW - 20 * DAY, rawPayloadJson: '{}',
};
const rental: UnifiedRentalOrderDTO = {
  platform: 'UUYP', externalLeaseId: 'probe-rental', marketHashName: NAME,
  paintWearRaw: purchase.paintWearRaw, paintSeed: purchase.paintSeed,
  status: 'ACTIVE', leaseDays: 8, dailyRentCents: 125, grossRentCents: 1000,
  platformFeeCents: 0, netRentCents: 1000, depositCents: 0, compensationCents: 0,
  startTime: NOW - 2 * DAY, expectedEndTime: NOW + 6 * DAY,
  rawPayloadJson: '{}',
};

function ingest(partial: Partial<PlatformSyncBatch>, time = NOW) {
  return ingestPlatformSyncBatch({
    platform: 'C5', buyOrders: [], sellOrders: [], rentalOrders: [], wallet: null, ...partial,
  }, time);
}

beforeEach(() => {
  __resetTestMemoryDatabase();
  resetDatabaseInitFlagForTests();
});

it('keeps one purchase, one sale, one holding and two cashflow records on exact C5 replay', () => {
  const sale: UnifiedTradeOrderDTO = {
    ...purchase, direction: 'SELL', externalOrderId: 'probe-sale', tradeTime: NOW - DAY,
    grossAmountCents: 160000, netAmountCents: 160000,
  };
  const batch = { buyOrders: [purchase], sellOrders: [sale] };
  expect(ingest(batch)).toMatchObject({ buysImported: 1, sellsImported: 1, positionsClosed: 1 });
  const initial = loadFullPortfolioState();
  expect(ingest(batch, NOW + 60)).toMatchObject({ buysImported: 0, sellsImported: 0, positionsClosed: 0 });
  const state = loadFullPortfolioState();
  expect(state.tradeOrders).toEqual(initial.tradeOrders);
  expect(state.assets).toEqual(initial.assets);
  expect(state.cashflows).toEqual(initial.cashflows);
});

it('keeps the fee, rental and cashflow unchanged on exact UUYP replay', () => {
  ingest({ buyOrders: [purchase] });
  const batch = { platform: 'UUYP' as const, rentalOrders: [rental] };
  ingest(batch);
  const initial = loadFullPortfolioState();
  expect(ingest(batch, NOW + 60)).toMatchObject({ rentalsImported: 0, rentalsUpdated: 0 });
  const replay = loadFullPortfolioState();
  expect(initial.rentalOrders[0]).toMatchObject({ netRentCents: 800, platformFeeCents: 200 });
  expect(initial.cashflows.find((flow) => flow.flowType === 'RENT_IN')?.amountCents).toBe(800);
  expect(replay.rentalOrders).toEqual(initial.rentalOrders);
  expect(replay.cashflows).toEqual(initial.cashflows);
});

it('repairs an unlocked fee overwritten by earlier sync code while keeping the cashflow ID', () => {
  ingest({ buyOrders: [purchase] });
  const batch = { platform: 'UUYP' as const, rentalOrders: [rental] };
  ingest(batch);
  const before = loadFullPortfolioState().cashflows.find((flow) => flow.flowType === 'RENT_IN')!;
  __execRawTestSql(`
    UPDATE rental_orders SET platform_fee_cents = 0, net_rent_cents = 1000;
    UPDATE cashflow_ledger SET amount_cents = 1000 WHERE flow_type = 'RENT_IN';
  `);
  expect(ingest(batch, NOW + 60)).toMatchObject({ rentalsImported: 0, rentalsUpdated: 1 });
  const repaired = loadFullPortfolioState();
  expect(repaired.rentalOrders[0]).toMatchObject({ netRentCents: 800, platformFeeCents: 200 });
  expect(repaired.cashflows.find((flow) => flow.flowType === 'RENT_IN')).toEqual(before);
  expect(ingest(batch, NOW + 120)).toMatchObject({ rentalsImported: 0, rentalsUpdated: 0 });
});

it('accepts a newer return and rejects stale active, returning, and completed snapshots', () => {
  ingest({ buyOrders: [purchase] });
  const active: UnifiedRentalOrderDTO = { ...rental, platform: 'C5', sourceUpdatedAt: NOW - 120 };
  ingest({ rentalOrders: [active] });
  const initialFlow = loadFullPortfolioState().cashflows.find((flow) => flow.flowType === 'RENT_IN');
  const completed: UnifiedRentalOrderDTO = {
    ...active, status: 'COMPLETED', actualReturnTime: NOW - 60, cooldownEndTime: NOW + DAY,
    sourceUpdatedAt: NOW - 60, grossRentCents: 1200, netRentCents: 1200,
  };
  expect(ingest({ rentalOrders: [completed] })).toMatchObject({ rentalsImported: 0, rentalsUpdated: 1 });
  const first = loadFullPortfolioState();
  expect(first.assets[0].status).toBe('COOLDOWN');
  expect(first.cashflows.find((flow) => flow.flowType === 'RENT_IN')?.id).toBe(initialFlow?.id);
  expect(ingest({ rentalOrders: [active, { ...active, status: 'RETURNING' }, {
    ...completed, grossRentCents: 1300, netRentCents: 1300, sourceUpdatedAt: NOW - 100,
  }, {
    ...completed, grossRentCents: 1400, netRentCents: 1400, sourceUpdatedAt: null,
  }] }, NOW + 60)).toMatchObject({ rentalsImported: 0, rentalsUpdated: 0 });
  const second = loadFullPortfolioState();
  expect(second.assets).toEqual(first.assets);
  expect(second.rentalOrders).toEqual(first.rentalOrders);
  expect(second.cashflows).toEqual(first.cashflows);
});

it('replays payloads with inferred dates without moving the rental or cashflow', () => {
  ingest({ buyOrders: [purchase] });
  const order = { ...rental, rawPayloadJson: '{"leaseOrderId":"probe-rental","totalRent":10}' };
  ingest({ platform: 'UUYP', rentalOrders: [order] });
  const initial = loadFullPortfolioState();
  const replay = { ...order, startTime: order.startTime + 60, expectedEndTime: order.expectedEndTime + 60 };
  expect(ingest({ platform: 'UUYP', rentalOrders: [replay] }, NOW + 60).rentalsUpdated).toBe(0);
  expect(loadFullPortfolioState().rentalOrders).toEqual(initial.rentalOrders);
  expect(loadFullPortfolioState().cashflows).toEqual(initial.cashflows);
});

it('migrates a v1 ledger and preserves manually entered rentals, confirmed bindings and a locked fee on replay', () => {
  const secondPurchase: UnifiedTradeOrderDTO = {
    ...purchase,
    externalOrderId: 'probe-buy-2',
    paintWearRaw: '0.140712345699',
    paintSeed: 29,
    tradeTime: NOW - 19 * DAY,
  };
  ingest({ buyOrders: [purchase, secondPurchase] });
  const assetId = loadFullPortfolioState().assets.find((asset) => asset.paintSeed === 28)!.id;
  const manualId = addManualRentalOrder({
    assetId, platform: 'UUYP', status: 'COMPLETED', startTime: NOW - 15 * DAY,
    leaseDays: 8, dailyRentCents: 200, platformFeeRate: 0.1, depositCents: 0,
  });
  const syncedRental = { ...rental, paintWearRaw: null, paintSeed: null };
  const uuypBatch = { platform: 'UUYP' as const, rentalOrders: [syncedRental] };
  expect(ingest(uuypBatch).pendingConfirmCount).toBe(1);
  const syncedId = loadFullPortfolioState().rentalOrders.find((r) => r.externalLeaseId === rental.externalLeaseId)!.id;
  confirmPendingOrderMatch({ orderType: 'RENTAL', orderId: syncedId, targetAssetId: assetId, nowSec: NOW });
  updateRentalOrderFee({ rentalId: syncedId, platformFeeCents: 0, nowSec: NOW });

  // Simulate the schema and order constraints on an existing installation.
  __execRawTestSql(`
    DROP INDEX uq_trade_platform_ext;
    DROP INDEX uq_rental_platform_ext;
    ALTER TABLE trade_orders DROP COLUMN sync_account_id;
    ALTER TABLE rental_orders DROP COLUMN sync_account_id;
    ALTER TABLE rental_orders DROP COLUMN source_updated_at;
    CREATE UNIQUE INDEX uq_trade_platform_ext ON trade_orders(platform, external_order_id);
    CREATE UNIQUE INDEX uq_rental_platform_ext ON rental_orders(platform, external_lease_id);
    PRAGMA user_version = 1;
  `);
  resetDatabaseInitFlagForTests();
  const migrated = loadFullPortfolioState();
  expect(getSqliteDb().getFirstSync('PRAGMA user_version')).toEqual({ user_version: 7 });
  expect(getSqliteDb().getFirstSync('PRAGMA foreign_key_check')).toBeNull();
  expect(migrated.tradeOrders.find((o) => o.externalOrderId === purchase.externalOrderId)?.assetId).toBe(assetId);
  expect(migrated.rentalOrders.find((r) => r.id === manualId)?.netRentCents).toBe(1440);
  expect(migrated.rentalOrders.find((r) => r.id === syncedId)).toMatchObject({
    syncAccountId: null, assetId, matchConfidence: 'MANUAL', platformFeeCents: 0, netRentCents: 1000,
  });

  expect(ingest({ buyOrders: [purchase] }, NOW + 60).buysImported).toBe(0);
  expect(ingest(uuypBatch, NOW + 60)).toMatchObject({ rentalsImported: 0, rentalsUpdated: 0 });
  const replay = loadFullPortfolioState();
  expect(replay.tradeOrders).toEqual(migrated.tradeOrders.map((o) =>
    o.externalOrderId === purchase.externalOrderId ? { ...o, syncAccountId: 'sub-c5-main' } : o));
  expect(replay.rentalOrders).toEqual(migrated.rentalOrders.map((r) =>
    r.id === syncedId ? { ...r, syncAccountId: 'sub-uuyp-main' } : r));
  expect(replay.assets).toEqual(migrated.assets);
  expect(replay.cashflows).toEqual(migrated.cashflows);
  expect(getSqliteDb().getFirstSync('PRAGMA foreign_key_check')).toBeNull();
});

it('scopes order identity and successful progress by account, category and capture source', () => {
  const sale: UnifiedTradeOrderDTO = { ...purchase, direction: 'SELL', tradeTime: NOW - DAY };
  const c5Rental: UnifiedRentalOrderDTO = { ...rental, platform: 'C5' };
  const mainBatch: PlatformSyncBatch = {
    platform: 'C5', buyOrders: [purchase], sellOrders: [sale], rentalOrders: [c5Rental], wallet: null,
    progress: { source: 'OPENAPI', completed: ['BUY', 'SELL'] },
  };
  const subBatch: PlatformSyncBatch = {
    ...mainBatch,
    buyOrders: [{ ...purchase, tradeTime: NOW - 10 * DAY, paintSeed: 29 }],
    sellOrders: [], rentalOrders: [],
    progress: { source: 'OPENAPI', completed: ['BUY'] },
  };
  const main = { subAccountId: 'sub-c5-main' };
  const sub = { subAccountId: 'sub-c5-other' };
  ingestPlatformSyncBatch(mainBatch, NOW, main);
  ingestPlatformSyncBatch(subBatch, NOW, sub);
  const initial = loadFullPortfolioState();
  expect(initial.tradeOrders.map((o) => [o.syncAccountId, o.direction]).sort()).toEqual([
    [main.subAccountId, 'BUY'], [main.subAccountId, 'SELL'], [sub.subAccountId, 'BUY'],
  ]);
  expect(getOrderSyncCursors('C5', main.subAccountId, 'OPENAPI')).toEqual({ BUY: purchase.tradeTime, SELL: sale.tradeTime });
  expect(getOrderSyncCursors('C5', sub.subAccountId, 'OPENAPI')).toEqual({ BUY: NOW - 10 * DAY });
  expect(getOrderSyncCursors('C5', main.subAccountId, 'WEBVIEW')).toEqual({});
  expect(getOrderSyncCursors('ECO', main.subAccountId, 'OPENAPI')).toEqual({});

  ingestPlatformSyncBatch({ ...mainBatch, progress: { source: 'WEBVIEW', completed: ['RENTAL'] } }, NOW + 60, main);
  ingestPlatformSyncBatch(subBatch, NOW + 60, sub);
  const replay = loadFullPortfolioState();
  expect(getOrderSyncCursors('C5', main.subAccountId, 'WEBVIEW')).toEqual({ RENTAL: c5Rental.startTime });
  expect(getOrderSyncCursors('C5', main.subAccountId, 'OPENAPI')).toEqual({ BUY: purchase.tradeTime, SELL: sale.tradeTime });
  expect(replay.tradeOrders).toEqual(initial.tradeOrders);
  expect(replay.rentalOrders).toEqual(initial.rentalOrders);
  expect(replay.cashflows).toEqual(initial.cashflows);
});

it('rolls back orders and progress together when committing a sync fails', () => {
  expect(() => ingestPlatformSyncBatch({
    platform: 'C5', buyOrders: [purchase], sellOrders: [], rentalOrders: [], wallet: null,
    progress: { source: 'OPENAPI', completed: ['BUY'] },
  }, NOW, { updateSubAccount: () => { throw new Error('failed commit'); } })).toThrow('failed commit');
  expect(loadFullPortfolioState().tradeOrders).toEqual([]);
  expect(loadFullPortfolioState().cashflows).toEqual([]);
  expect(getOrderSyncCursors('C5', 'sub-c5-main', 'OPENAPI')).toEqual({});
});
