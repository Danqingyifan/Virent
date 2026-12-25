import { beforeEach, describe, expect, it } from 'vitest';
import { parseC5SellOrders } from '@/adapters/platforms/c5';
import type { UnifiedRentalOrderDTO, UnifiedTradeOrderDTO } from '@/adapters/platforms/types';
import { getDb, resetDatabaseInitFlagForTests } from '@/db/client';
import { __resetTestMemoryDatabase } from '@/db/__tests__/mockExpoSqlite';
import { assets, cashflowLedger, itemDictionary, rentalOrders, tradeOrders } from '@/db/schema';
import { eq } from 'drizzle-orm';
import {
  autoBindUniquePendingOrders,
  clearAllIgnoredRecycleBinEntries,
  createAssetAndConfirmPendingOrder,
  createUnlinkedSteamAsset,
  deleteAssetFromLedger,
  findOrCreateDictionaryForSync,
  getIgnoredRecycleBinEntries,
  getPendingConfirmationOrders,
  loadFullPortfolioState,
  mergeDuplicateAsset,
  reconcileLedger,
  repairLegacySettlements,
  restoreIgnoredRecycleBinEntry,
  undoAssetSale,
  upsertSyncedSellOrBuyoutOrder,
} from '@/db/repositories/portfolioRepo';
import { reconcileSteamInventory } from '@/adapters/steam/inventory';
import { ingestPlatformSyncBatch, type PlatformSyncBatch } from '@/engine/syncIngestor';

const NOW = 1_790_000_000;
const BUY_TIME = NOW - 20 * 86400;
const SALE_TIME = NOW - 86400;
const CLASSIC = '★ Classic Knife | Blue Steel (Minimal Wear)';
const CLASSIC_CN = '海豹短刀（★） | 蓝钢 (略有磨损)';
const VANILLA = '★ Classic Knife';
const VANILLA_CN = '海豹短刀（★）';
const VANILLA_ST = '★ StatTrak™ Classic Knife';
const VANILLA_ST_CN = '海豹短刀（★ StatTrak™）';

function buy(overrides: Partial<UnifiedTradeOrderDTO> = {}): UnifiedTradeOrderDTO {
  return {
    platform: 'C5', externalOrderId: 'buy', direction: 'BUY',
    marketHashName: CLASSIC, cnName: CLASSIC_CN,
    paintWearRaw: '0.140712345678', paintSeed: 28,
    grossAmountCents: 152400, netAmountCents: 152400, feeCents: 0,
    tradeTime: BUY_TIME, rawPayloadJson: '{}', ...overrides,
  };
}

function rental(overrides: Partial<UnifiedRentalOrderDTO> = {}): UnifiedRentalOrderDTO {
  return {
    platform: 'C5', externalLeaseId: 'lease', status: 'COMPLETED',
    marketHashName: '★ Classic Knife', cnName: '海豹短刀',
    leaseDays: 8, dailyRentCents: 70, grossRentCents: 560,
    platformFeeCents: 0, netRentCents: 560, depositCents: 0, compensationCents: 0,
    startTime: NOW - 9 * 86400, expectedEndTime: NOW - 86400,
    rawPayloadJson: '{}', ...overrides,
  };
}

function sync(batch: Partial<PlatformSyncBatch>) {
  return ingestPlatformSyncBatch({ platform: 'C5', buyOrders: [], sellOrders: [], rentalOrders: [], wallet: null, ...batch }, NOW);
}

describe('ledger order reconciliation', () => {
  beforeEach(() => {
    __resetTestMemoryDatabase();
    resetDatabaseInitFlagForTests();
  });

  it('settles a previously imported sale when the matching earlier purchase arrives', () => {
    const [sale] = parseC5SellOrders([{
      orderId: 'sale', statusName: '出售成功', marketHashName: CLASSIC,
      price: 1600, paintWear: '0.140712345678', paintSeed: 28, createTime: SALE_TIME,
    }]);
    expect(sale?.paintWearRaw).toBe('0.140712345678');
    sync({ sellOrders: [sale] });
    expect(loadFullPortfolioState().tradeOrders[0].matchConfidence).toBe('PENDING_CONFIRM');

    sync({ buyOrders: [buy()] });
    sync({ sellOrders: [sale] });
    const result = loadFullPortfolioState();
    expect(result.assets).toHaveLength(1);
    expect(result.assets[0]).toMatchObject({ status: 'SETTLED', settledType: 'SOLD', settledNetCents: 160000 });
    expect(result.tradeOrders.every((order) => order.assetId === result.assets[0].id)).toBe(true);
    expect(result.cashflows.filter((row) => row.flowType === 'SELL_IN')).toHaveLength(1);
  });

  it('strictly separates vanilla Classic Knife from Blue Steel and auto-binds vanilla rentals', () => {
    const blueSteelBuy = buy({ externalOrderId: 'buy-blue-steel', tradeTime: BUY_TIME - 30 * 86400 });
    const vanillaBuy = buy({
      externalOrderId: 'buy-vanilla',
      marketHashName: VANILLA,
      cnName: VANILLA_CN,
      paintWearRaw: null,
      paintSeed: null,
      grossAmountCents: 140748,
      netAmountCents: 140748,
      tradeTime: BUY_TIME,
    });
    sync({ buyOrders: [blueSteelBuy, vanillaBuy] });
    const stateAfterBuy = loadFullPortfolioState();
    const vanillaHolding = stateAfterBuy.assets.find((a) => a.purchaseCostCents === 140748)!;
    const blueSteelHolding = stateAfterBuy.assets.find((a) => a.purchaseCostCents === 152400)!;

    const res = sync({ rentalOrders: [rental({ marketHashName: VANILLA, cnName: VANILLA_CN })] });
    expect(res.pendingConfirmCount).toBe(0);
    expect(getPendingConfirmationOrders()).toHaveLength(0);
    const result = loadFullPortfolioState();
    expect(result.rentalOrders[0]).toMatchObject({
      assetId: vanillaHolding.id,
      matchConfidence: 'FUZZY_AUTO',
    });
    expect(result.rentalOrders[0].assetId).not.toBe(blueSteelHolding.id);
  });

  it('auto-matches Chinese-only vanilla knife rental to English+Chinese vanilla holding', () => {
    sync({
      buyOrders: [
        buy({
          externalOrderId: 'buy-vanilla-en',
          marketHashName: VANILLA,
          cnName: VANILLA_CN,
          paintWearRaw: null,
          paintSeed: null,
          grossAmountCents: 140748,
          netAmountCents: 140748,
        }),
      ],
    });
    const [vanillaHolding] = loadFullPortfolioState().assets;

    const res = sync({
      platform: 'ECO',
      rentalOrders: [
        rental({
          platform: 'ECO',
          externalLeaseId: 'eco-vanilla-lease',
          marketHashName: VANILLA_CN,
          cnName: VANILLA_CN,
        }),
      ],
    });
    expect(res.pendingConfirmCount).toBe(0);
    expect(loadFullPortfolioState().rentalOrders[0]).toMatchObject({
      assetId: vanillaHolding.id,
      matchConfidence: 'FUZZY_AUTO',
    });
  });

  it('keeps StatTrak vanilla knife distinct from regular vanilla knife', () => {
    sync({
      buyOrders: [
        buy({
          externalOrderId: 'buy-vanilla',
          marketHashName: VANILLA,
          cnName: VANILLA_CN,
          paintWearRaw: null,
          paintSeed: null,
          grossAmountCents: 140748,
          netAmountCents: 140748,
        }),
      ],
    });
    const [vanillaHolding] = loadFullPortfolioState().assets;

    sync({
      rentalOrders: [
        rental({
          externalLeaseId: 'st-vanilla-lease',
          marketHashName: VANILLA_ST,
          cnName: VANILLA_ST_CN,
        }),
      ],
    });
    const state = loadFullPortfolioState();
    expect(state.assets).toHaveLength(1);
    const stRental = state.rentalOrders.find((r) => r.externalLeaseId === 'st-vanilla-lease')!;
    expect(stRental.assetId).toBeNull();
    expect(stRental.matchConfidence).toBe('PENDING_CONFIRM');
    expect(stRental.assetId).not.toBe(vanillaHolding.id);
  });

  it('clears legacy PENDING_CONFIRM vanilla rentals via autoBindUniquePendingOrders and disambiguates by non-overlapping windows', () => {
    const blueSteelBuy = buy({ externalOrderId: 'buy-blue-steel', tradeTime: BUY_TIME - 30 * 86400 });
    const vanillaBuy = buy({
      externalOrderId: 'buy-vanilla',
      marketHashName: VANILLA,
      cnName: VANILLA_CN,
      paintWearRaw: null,
      paintSeed: null,
      grossAmountCents: 140748,
      netAmountCents: 140748,
      tradeTime: BUY_TIME,
    });
    sync({ buyOrders: [blueSteelBuy, vanillaBuy] });
    const vanilla1 = loadFullPortfolioState().assets.find((a) => a.purchaseCostCents === 140748)!;
    const blueSteel = loadFullPortfolioState().assets.find((a) => a.purchaseCostCents === 152400)!;

    // Simulate legacy PENDING_CONFIRM vanilla rental when Blue Steel was erroneously mixed into candidates
    sync({ rentalOrders: [rental({ externalLeaseId: 'legacy-vanilla-1', marketHashName: VANILLA, cnName: VANILLA_CN })] });
    const db = getDb();
    db.update(rentalOrders)
      .set({ assetId: null, matchConfidence: 'PENDING_CONFIRM' })
      .where(eq(rentalOrders.externalLeaseId, 'legacy-vanilla-1'))
      .run();

    const pendingBefore = getPendingConfirmationOrders();
    expect(pendingBefore).toHaveLength(1);
    expect(pendingBefore[0].candidateAssets.map((a) => a.id)).toEqual([vanilla1.id]);
    expect(pendingBefore[0].candidateAssets.some((a) => a.id === blueSteel.id)).toBe(false);

    expect(autoBindUniquePendingOrders(NOW)).toBe(1);
    expect(getPendingConfirmationOrders()).toHaveLength(0);
    expect(loadFullPortfolioState().rentalOrders[0].assetId).toBe(vanilla1.id);

    // Add a second vanilla holding and an overlapping rental on vanilla1 -> autoBind picks vanilla2
    const vanillaBuy2 = buy({
      externalOrderId: 'buy-vanilla-2',
      marketHashName: VANILLA,
      cnName: VANILLA_CN,
      paintWearRaw: null,
      paintSeed: null,
      grossAmountCents: 141000,
      netAmountCents: 141000,
      tradeTime: BUY_TIME + 60,
    });
    sync({ buyOrders: [vanillaBuy2] });
    const vanilla2 = loadFullPortfolioState().assets.find((a) => a.purchaseCostCents === 141000)!;
    const overlapStart = NOW - 8 * 86400;
    const overlapEnd = NOW - 2 * 86400;
    sync({
      rentalOrders: [
        rental({
          externalLeaseId: 'legacy-vanilla-2',
          marketHashName: VANILLA,
          cnName: VANILLA_CN,
          startTime: overlapStart,
          expectedEndTime: overlapEnd,
        }),
      ],
    });
    db.update(rentalOrders)
      .set({ assetId: null, matchConfidence: 'PENDING_CONFIRM' })
      .where(eq(rentalOrders.externalLeaseId, 'legacy-vanilla-2'))
      .run();

    expect(autoBindUniquePendingOrders(NOW)).toBe(1);
    expect(getPendingConfirmationOrders()).toHaveLength(0);
    const bound = loadFullPortfolioState().rentalOrders.find((r) => r.externalLeaseId === 'legacy-vanilla-2')!;
    expect(bound.assetId).toBe(vanilla2.id);
  });

  it('keeps ambiguous same-skin rental in review and links it on re-sync when C5 can prove the Steam ID', () => {
    sync({
      buyOrders: [
        buy({ externalOrderId: 'buy-1', paintWearRaw: '0.140712345678', paintSeed: 28 }),
        buy({ externalOrderId: 'buy-2', paintWearRaw: '0.140712345699', paintSeed: 29, tradeTime: BUY_TIME + 60 }),
      ],
    });
    const holdings = loadFullPortfolioState().assets;
    const holding1 = holdings.find((a) => a.paintSeed === 28)!;
    sync({ rentalOrders: [rental({ marketHashName: CLASSIC, cnName: CLASSIC_CN })] });
    expect(loadFullPortfolioState().assets).toHaveLength(2);
    expect(getPendingConfirmationOrders()[0].candidateAssets.map((asset) => asset.id).sort()).toEqual(
      holdings.map((asset) => asset.id).sort(),
    );

    getDb().update(assets).set({ currentSteamAssetId: '9007199254740993' }).where(eq(assets.id, holding1.id)).run();
    sync({ rentalOrders: [rental({ marketHashName: CLASSIC, cnName: CLASSIC_CN, steamAssetId: '9007199254740993' })] });
    const result = loadFullPortfolioState();
    expect(result.assets).toHaveLength(2);
    expect(result.rentalOrders).toHaveLength(1);
    expect(result.rentalOrders[0]).toMatchObject({ assetId: holding1.id, matchConfidence: 'EXACT' });
    expect(getPendingConfirmationOrders()).toHaveLength(0);
  });

  it('backfills the cost on a previously confirmed sold archive with matching sale traits', () => {
    const [sale] = parseC5SellOrders([{
      orderId: 'sale', statusName: '出售成功', marketHashName: CLASSIC,
      price: 1600, paintWear: '0.140712345678', paintSeed: 28, createTime: SALE_TIME,
    }]);
    sync({ sellOrders: [sale] });
    const [pending] = getPendingConfirmationOrders();
    const closedId = createAssetAndConfirmPendingOrder({ orderType: 'TRADE', orderId: pending.orderId, nowSec: NOW });
    sync({ buyOrders: [buy()] });
    const result = loadFullPortfolioState();
    expect(result.assets).toHaveLength(1);
    expect(result.assets[0]).toMatchObject({ id: closedId, status: 'SETTLED', purchaseCostCents: 152400 });
  });

  it('moves an old rental off a zero-cost placeholder only with confirmed identity', () => {
    sync({
      buyOrders: [
        buy({ externalOrderId: 'buy-1', paintWearRaw: '0.140712345678', paintSeed: 28 }),
        buy({ externalOrderId: 'buy-2', paintWearRaw: '0.140712345699', paintSeed: 29, tradeTime: BUY_TIME + 60 }),
      ],
      rentalOrders: [rental({ marketHashName: CLASSIC, cnName: CLASSIC_CN })],
    });
    const holdings = loadFullPortfolioState().assets;
    const holding = holdings.find((a) => a.paintSeed === 28)!;
    const [pending] = getPendingConfirmationOrders();
    const placeholder = createAssetAndConfirmPendingOrder({ orderType: 'RENTAL', orderId: pending.orderId, nowSec: NOW });
    const old = loadFullPortfolioState().rentalOrders[0];
    const db = getDb();
    db.update(assets).set({ notes: '由 C5 租单自动创建，待同步买单或补录成本' }).where(eq(assets.id, placeholder)).run();
    // Simulate the old ingestion engine which created this placeholder by inference.
    db.update(rentalOrders).set({ matchConfidence: 'FUZZY_AUTO' }).where(eq(rentalOrders.id, old.id)).run();
    sync({ rentalOrders: [rental({ marketHashName: CLASSIC, cnName: CLASSIC_CN })] });
    expect(loadFullPortfolioState().assets).toHaveLength(3);

    db.update(assets).set({ currentSteamAssetId: '9007199254740993' }).where(eq(assets.id, holding.id)).run();
    sync({ rentalOrders: [rental({ marketHashName: CLASSIC, cnName: CLASSIC_CN, steamAssetId: '9007199254740993' })] });
    const result = loadFullPortfolioState();
    expect(result.assets.map((asset) => asset.id).sort()).toEqual(holdings.map((asset) => asset.id).sort());
    expect(result.rentalOrders.map((row) => row.assetId)).toEqual([holding.id]);
    expect(result.cashflows.filter((flow) => flow.flowType === 'RENT_IN').map((flow) => flow.assetId)).toEqual([holding.id]);
  });

  it('requires evidence for a Case Hardened knife and keeps both orders for review', () => {
    const marketHashName = '★ Nomad Knife | Case Hardened (Factory New)';
    const purchase = buy({ marketHashName, cnName: '流浪者匕首 | 表面淬火' });
    sync({ buyOrders: [purchase], sellOrders: [{
      ...purchase, externalOrderId: 'sale-no-traits', direction: 'SELL',
      paintWearRaw: null, paintSeed: null, tradeTime: SALE_TIME,
    }] });
    const result = loadFullPortfolioState();
    expect(result.assets[0].status).toBe('IN_INVENTORY');
    expect(result.tradeOrders).toHaveLength(2);
    expect(getPendingConfirmationOrders()).toHaveLength(1);
  });

  it('undoes imported cancellations without deleting the order or purchase', () => {
    sync({ buyOrders: [buy()] });
    const [holding] = loadFullPortfolioState().assets;
    upsertSyncedSellOrBuyoutOrder({
      order: buy({ direction: 'SELL', externalOrderId: 'cancelled', tradeTime: SALE_TIME,
        rawPayloadJson: JSON.stringify({ status: 3, statusName: '已取消' }) }),
      canonicalId: holding.canonicalId, targetAssetId: holding.id,
      matchConfidence: 'FUZZY_AUTO', nowSec: NOW,
    });
    expect(loadFullPortfolioState().assets[0].status).toBe('SETTLED');
    repairLegacySettlements(NOW);
    repairLegacySettlements(NOW);

    const result = loadFullPortfolioState();
    expect(result.assets[0]).toMatchObject({ status: 'IN_INVENTORY', settledType: null, purchaseCostCents: 152400 });
    expect(result.tradeOrders.find((order) => order.externalOrderId === 'cancelled')).toMatchObject({ matchConfidence: 'IGNORED', assetId: null });
    expect(result.cashflows.map((row) => row.flowType)).toEqual(['PURCHASE_OUT']);
  });

  it('creates a holding rather than a sale for an archived completed rental', () => {
    sync({
      buyOrders: [
        buy({ externalOrderId: 'buy-1', paintWearRaw: '0.140712345678', paintSeed: 28 }),
        buy({ externalOrderId: 'buy-2', paintWearRaw: '0.140712345699', paintSeed: 29, tradeTime: BUY_TIME + 60 }),
      ],
      rentalOrders: [rental({ marketHashName: CLASSIC, cnName: CLASSIC_CN })],
    });
    const [pending] = getPendingConfirmationOrders();
    const assetId = createAssetAndConfirmPendingOrder({ orderType: 'RENTAL', orderId: pending.orderId, nowSec: NOW });
    expect(loadFullPortfolioState().assets.find((asset) => asset.id === assetId)).toMatchObject({
      id: assetId,
      status: 'IN_INVENTORY',
      settledType: null,
    });
  });

  it('reopens old rental-only archives and allows an incorrect sale to be excluded on demand', () => {
    sync({
      buyOrders: [
        buy({ externalOrderId: 'buy-1', paintWearRaw: '0.140712345678', paintSeed: 28 }),
        buy({ externalOrderId: 'buy-2', paintWearRaw: '0.140712345699', paintSeed: 29, tradeTime: BUY_TIME + 60 }),
      ],
      rentalOrders: [rental({ marketHashName: CLASSIC, cnName: CLASSIC_CN })],
    });
    const [pending] = getPendingConfirmationOrders();
    const archived = createAssetAndConfirmPendingOrder({ orderType: 'RENTAL', orderId: pending.orderId, nowSec: NOW });
    // Reproduce a database written before the archive fix.
    const raw = getDb();
    const legacyId = 'asset-hist-legacy-zero';
    const original = raw.select().from(assets).where(eq(assets.id, archived)).get()!;
    raw.insert(assets).values({ ...original, id: legacyId, status: 'SETTLED', settledType: 'SOLD', settledTime: NOW, settledNetCents: 0, notes: '历史已售出自动归档' }).run();
    repairLegacySettlements(NOW);
    expect(loadFullPortfolioState().assets.find((asset) => asset.id === legacyId)).toMatchObject({ status: 'IN_INVENTORY', settledType: null });

    sync({ sellOrders: [buy({ direction: 'SELL', externalOrderId: 'wrong-sale', tradeTime: SALE_TIME, paintWearRaw: '0.140712345678', paintSeed: 28 })] });
    const paid = loadFullPortfolioState().assets.find((asset) => asset.purchaseCostCents > 0 && asset.paintSeed === 28)!;
    expect(paid.status).toBe('SETTLED');
    undoAssetSale(paid.id, NOW);
    expect(loadFullPortfolioState().assets.find((asset) => asset.id === paid.id)?.status).toBe('IN_INVENTORY');
  });

  it('merges a verified same-skin duplicate orphan and rejects merging vanilla into Blue Steel', () => {
    const vanillaBuy = buy({
      externalOrderId: 'buy-vanilla',
      marketHashName: VANILLA,
      cnName: VANILLA_CN,
      paintWearRaw: null,
      paintSeed: null,
      grossAmountCents: 140748,
      netAmountCents: 140748,
    });
    const blueSteelBuy = buy({ externalOrderId: 'buy-blue-steel', tradeTime: BUY_TIME - 30 * 86400 });
    sync({ buyOrders: [blueSteelBuy, vanillaBuy] });
    const initialAssets = loadFullPortfolioState().assets;
    const paidVanilla = initialAssets.find((a) => a.purchaseCostCents === 140748)!;
    const paidBlueSteel = initialAssets.find((a) => a.purchaseCostCents === 152400)!;

    const cnCanonicalId = findOrCreateDictionaryForSync({
      marketHashName: VANILLA_CN,
      cnName: VANILLA_CN,
      weaponType: 'KNIFE',
      exterior: 'NONE',
      canonicalIdFallback: 'classic-knife-cn',
    });
    const duplicateVanilla = createUnlinkedSteamAsset({
      canonicalId: cnCanonicalId,
      steamAssetId: 'dup-vanilla-id',
      status: 'IN_INVENTORY',
      cooldownUntil: null,
      discoveredAt: NOW,
    });
    // Attach a rental to the Chinese-only vanilla orphan before merging
    sync({
      platform: 'ECO',
      rentalOrders: [
        rental({
          platform: 'ECO',
          externalLeaseId: 'eco-dup-rental',
          marketHashName: VANILLA_CN,
          cnName: VANILLA_CN,
          steamAssetId: 'dup-vanilla-id',
        }),
      ],
    });
    expect(() => mergeDuplicateAsset({ sourceAssetId: duplicateVanilla, targetAssetId: paidBlueSteel.id, nowSec: NOW })).toThrow();

    mergeDuplicateAsset({ sourceAssetId: duplicateVanilla, targetAssetId: paidVanilla.id, nowSec: NOW });
    const result = loadFullPortfolioState();
    expect(result.assets).toHaveLength(2);
    expect(result.assets.find((a) => a.id === paidVanilla.id)?.purchaseCostCents).toBe(140748);
    expect(result.rentalOrders[0]).toMatchObject({ assetId: paidVanilla.id, canonicalId: paidVanilla.canonicalId });
    expect(result.cashflows.find((row) => row.flowType === 'RENT_IN')?.assetId).toBe(paidVanilla.id);

    const different = createUnlinkedSteamAsset({ canonicalId: paidBlueSteel.canonicalId, steamAssetId: 'another-id', status: 'IN_INVENTORY', cooldownUntil: null, discoveredAt: NOW });
    getDb().update(assets).set({ paintWear: 0.6 }).where(eq(assets.id, different)).run();
    expect(() => mergeDuplicateAsset({ sourceAssetId: different, targetAssetId: paidBlueSteel.id, nowSec: NOW })).toThrow();
  });

  it('ignores placeholder ecoItemId "0" and refuses reusing a goodsId for an incompatible item', () => {
    const inhId = findOrCreateDictionaryForSync({
      marketHashName: 'AK-47 | Inheritance (Minimal Wear)',
      cnName: 'AK-47 | 传承 (略有磨损)',
      ecoItemId: '0',
      weaponType: 'RIFLE',
      exterior: 'MW',
      canonicalIdFallback: 'ak-47-inheritance-mw',
    });
    const dictInh = getDb().select().from(itemDictionary).where(eq(itemDictionary.canonicalId, inhId)).get()!;
    expect(dictInh.ecoItemId).toBeNull();

    // Even if an old DB row already has a real ID attached, incompatible names must not hijack it
    getDb().update(itemDictionary).set({ ecoItemId: '121861' }).where(eq(itemDictionary.canonicalId, inhId)).run();
    const oligarchId = findOrCreateDictionaryForSync({
      marketHashName: 'AK-47 | The Oligarch (Minimal Wear)',
      cnName: 'AK-47 | 流金王朝 (略有磨损)',
      ecoItemId: '121861',
      weaponType: 'RIFLE',
      exterior: 'MW',
      canonicalIdFallback: 'ak-47-the-oligarch-mw',
    });
    expect(oligarchId).not.toBe(inhId);
  });

  it('repairs polluted ECO eco_item_id="0" assets and pending buys in-place idempotently', () => {
    const inhId = findOrCreateDictionaryForSync({
      marketHashName: 'AK-47 | Inheritance (Minimal Wear)',
      cnName: 'AK-47 | 传承 (略有磨损)',
      weaponType: 'RIFLE',
      exterior: 'MW',
      canonicalIdFallback: 'ak-47-inheritance-mw',
    });
    const db = getDb();
    // Simulate legacy bug where Inheritance got polluted with eco_item_id = '0'
    db.update(itemDictionary).set({ ecoItemId: '0' }).where(eq(itemDictionary.canonicalId, inhId)).run();

    // 1. Polluted ¥1.24 ECO buy asset wrongly filed under Inheritance
    const cheapBuyPayload = JSON.stringify({
      OrderNo: 'ECO-CHEAP-1',
      GoodsName: 'P250 | 沙丘之砂 (略有磨损)',
      ClassID: '9988',
      State: 6,
      TotalMoney: 1.24,
      FinishTotal: 1.24,
      CreateTime: '2025-12-16 10:00:00',
      Assets: [
        {
          ClassId: 0,
          HashName: 'P250 | Sand Dune (Minimal Wear)',
          Name: 'P250 | 沙丘之砂 (略有磨损)',
          Price: 1.24,
          PaintWear: '0.091234567890',
          PaintSeed: 12,
        },
      ],
    });
    db.insert(assets).values({
      id: 'asset-eco-cheap',
      canonicalId: inhId,
      fingerprintHash: 'stale-fp',
      paintWearRaw: '0.091234567890',
      paintWear: 0.09123456789,
      paintSeed: 12,
      phaseTag: null,
      stickersJson: null,
      currentSteamAssetId: null,
      status: 'IN_INVENTORY',
      costSource: 'SYNCED',
      purchasePlatform: 'ECO',
      purchaseOrderId: 'ord-eco-cheap',
      purchaseTime: BUY_TIME,
      purchaseCostCents: 124,
      targetDailyRentCents: null,
      cooldownUntil: null,
      settledType: null,
      settledTime: null,
      settledNetCents: null,
      notes: null,
      createdAt: NOW,
      updatedAt: NOW,
    }).run();
    db.insert(tradeOrders).values({
      id: 'ord-eco-cheap',
      platform: 'ECO',
      externalOrderId: 'ECO-CHEAP-1',
      syncAccountId: 'sub-eco-main',
      direction: 'BUY',
      assetId: 'asset-eco-cheap',
      canonicalId: inhId,
      matchConfidence: 'EXACT',
      grossAmountCents: 124,
      feeCents: 0,
      netAmountCents: 124,
      tradeTime: BUY_TIME,
      rawPayloadJson: cheapBuyPayload,
      createdAt: NOW,
    }).run();

    // 2. Polluted pending ¥872 ECO buy order (really AK-47 | The Oligarch MW)
    const oligarchPayload = JSON.stringify({
      OrderNo: 'ECO-OLIGARCH-1',
      GoodsName: 'AK-47 | 流金王朝 (略有磨损)',
      ClassID: '121861',
      State: 6,
      TotalMoney: 872,
      FinishTotal: 872,
      CreateTime: '2026-05-04 16:44:49',
      Assets: [
        {
          ClassId: 0,
          HashName: 'AK-47 | The Oligarch (Minimal Wear)',
          Name: 'AK-47 | 流金王朝 (略有磨损)',
          Price: 872,
          PaintWear: '0.12082393278019919',
          PaintSeed: -1,
        },
      ],
    });
    db.insert(tradeOrders).values({
      id: 'ord-eco-oligarch',
      platform: 'ECO',
      externalOrderId: 'ECO-OLIGARCH-1',
      syncAccountId: 'sub-eco-main',
      direction: 'BUY',
      assetId: null,
      canonicalId: inhId,
      matchConfidence: 'PENDING_CONFIRM',
      grossAmountCents: 87200,
      feeCents: 0,
      netAmountCents: 87200,
      tradeTime: BUY_TIME,
      rawPayloadJson: oligarchPayload,
      createdAt: NOW,
    }).run();

    repairLegacySettlements(NOW);
    // Run a second time to verify strict idempotency
    repairLegacySettlements(NOW);

    const state = loadFullPortfolioState();
    const fixedInhDict = state.dictionary.find((d) => d.canonicalId === inhId)!;
    expect(fixedInhDict.ecoItemId).toBeNull();

    const cheapAsset = state.assets.find((a) => a.id === 'asset-eco-cheap')!;
    const cheapDict = state.dictionary.find((d) => d.canonicalId === cheapAsset.canonicalId)!;
    expect(cheapDict.marketHashName).toBe('P250 | Sand Dune (Minimal Wear)');
    expect(cheapDict.ecoItemId).toBe('9988');
    expect(cheapAsset.fingerprintHash).not.toBe('stale-fp');

    const oligarchOrder = state.tradeOrders.find((o) => o.id === 'ord-eco-oligarch')!;
    expect(oligarchOrder.assetId).not.toBeNull();
    expect(oligarchOrder.matchConfidence).toBe('FUZZY_AUTO');
    const oligarchAsset = state.assets.find((a) => a.id === oligarchOrder.assetId)!;
    const oligarchDict = state.dictionary.find((d) => d.canonicalId === oligarchAsset.canonicalId)!;
    expect(oligarchDict.marketHashName).toBe('AK-47 | The Oligarch (Minimal Wear)');
    expect(oligarchDict.ecoItemId).toBe('121861');
    expect(oligarchAsset.purchaseCostCents).toBe(87200);
    expect(state.cashflows.filter((cf) => cf.refOrderId === 'ord-eco-oligarch')).toHaveLength(1);
    expect(state.assets.filter((a) => a.canonicalId === inhId)).toHaveLength(0);
  });

  it('extracts wear/seed from C5 rental rawPayloadJson, hides wrong-wear candidates, and auto-binds overlapping rentals', () => {
    const inhFt = 'AK-47 | Inheritance (Field-Tested)';
    const inhFtCn = 'AK-47 | 传承 (久经沙场)';
    sync({
      buyOrders: [
        buy({
          externalOrderId: 'inh-buy-337',
          marketHashName: inhFt,
          cnName: inhFtCn,
          paintWearRaw: '0.3375452458858489',
          paintSeed: 367,
          grossAmountCents: 43728,
          netAmountCents: 43728,
          tradeTime: BUY_TIME - 30 * 86400,
        }),
        buy({
          externalOrderId: 'inh-buy-293',
          marketHashName: inhFt,
          cnName: inhFtCn,
          paintWearRaw: '0.2937958836555480',
          paintSeed: 102,
          grossAmountCents: 31219,
          netAmountCents: 31219,
          tradeTime: BUY_TIME - 20 * 86400,
        }),
      ],
    });
    const holdings = loadFullPortfolioState().assets;
    const gun337 = holdings.find((a) => a.paintSeed === 367)!;

    // Prior rental on gun337 whose estimated 8d end overlaps the next rental start
    sync({
      rentalOrders: [
        rental({
          externalLeaseId: 'inh-prior',
          marketHashName: inhFt,
          cnName: inhFtCn,
          paintWearRaw: '0.3375452458858489',
          paintSeed: 367,
          startTime: NOW - 10 * 86400,
          expectedEndTime: NOW - 2 * 86400,
          actualReturnTime: NOW - 2 * 86400,
        }),
      ],
    });
    const c5PendingPayload = JSON.stringify({
      orderId: 'inh-overlap',
      orderCreateTime: NOW - 6 * 86400,
      status: 17,
      statusName: '已完成',
      orderAssetList: [
        {
          appId: 730,
          orderId: 'inh-overlap',
          orderAssetId: 'inh-overlap-asset',
          days: 8,
          price: 0.15,
          actualPay: 1.2,
          deposit: 300,
          status: 'COMPLETED',
          marketHashName: inhFt,
          name: inhFtCn,
          assetInfo: {
            wear: '0.3375452458858489',
            paintSeed: 367,
          },
        },
      ],
    });
    sync({
      rentalOrders: [
        rental({
          externalLeaseId: 'inh-overlap',
          marketHashName: inhFt,
          cnName: inhFtCn,
          paintWearRaw: '0.3375452458858489',
          paintSeed: 367,
          startTime: NOW - 6 * 86400,
          expectedEndTime: NOW + 2 * 86400,
          actualReturnTime: NOW + 2 * 86400,
          rawPayloadJson: c5PendingPayload,
        }),
      ],
    });

    // Simulate a legacy row stuck in PENDING_CONFIRM before the matcher fix
    getDb()
      .update(rentalOrders)
      .set({ assetId: null, matchConfidence: 'PENDING_CONFIRM' })
      .where(eq(rentalOrders.externalLeaseId, 'inh-overlap'))
      .run();

    const pending = getPendingConfirmationOrders();
    expect(pending).toHaveLength(1);
    expect(pending[0].paintWearRaw).toBe('0.3375452458858489');
    expect(pending[0].paintSeed).toBe(367);
    expect(pending[0].candidateAssets.map((a) => a.id)).toEqual([gun337.id]);

    expect(autoBindUniquePendingOrders(NOW)).toBe(1);
    expect(getPendingConfirmationOrders()).toHaveLength(0);
    const fixed = loadFullPortfolioState().rentalOrders.find((r) => r.externalLeaseId === 'inh-overlap')!;
    expect(fixed.assetId).toBe(gun337.id);
  });

  it('excludes paid holdings from pending BUY candidates and auto-backfills the matching 0-cost orphan', () => {
    const oligarch = 'AK-47 | The Oligarch (Minimal Wear)';
    const oligarchCn = 'AK-47 | 流金王朝 (略有磨损)';
    const oligarchId = findOrCreateDictionaryForSync({
      marketHashName: oligarch,
      cnName: oligarchCn,
      ecoItemId: '121861',
      weaponType: 'RIFLE',
      exterior: 'MW',
      canonicalIdFallback: 'ak-47-the-oligarch-mw',
    });

    // Paid holding #1 (¥1,379, wear 0.111231)
    sync({
      buyOrders: [
        buy({
          externalOrderId: 'oligarch-paid-1',
          marketHashName: oligarch,
          cnName: oligarchCn,
          paintWearRaw: '0.111231000000',
          paintSeed: 55,
          grossAmountCents: 137900,
          netAmountCents: 137900,
          tradeTime: BUY_TIME - 30 * 86400,
        }),
      ],
    });
    const paid1 = loadFullPortfolioState().assets.find((a) => a.purchaseCostCents === 137900)!;

    // Unlinked 0-cost orphan #2 (wear 0.120823) from Steam scan before BUY backfill
    const orphan2Id = createUnlinkedSteamAsset({
      canonicalId: oligarchId,
      steamAssetId: 'steam-oligarch-orphan-2',
      status: 'IN_INVENTORY',
      cooldownUntil: null,
      discoveredAt: NOW - 10 * 86400,
    });
    getDb()
      .update(assets)
      .set({ paintWearRaw: '0.120823000000', paintWear: 0.120823 })
      .where(eq(assets.id, orphan2Id))
      .run();
    const orphan2 = loadFullPortfolioState().assets.find((a) => a.id === orphan2Id)!;

    // Pending ECO BUY order (¥872, wear 0.12082393278019919, PaintSeed: -1)
    const ecoBuyPayload = JSON.stringify({
      OrderNo: 'ECO-OLIGARCH-PENDING',
      GoodsName: oligarchCn,
      ClassID: '121861',
      State: 6,
      TotalMoney: 872,
      FinishTotal: 872,
      CreateTime: '2026-05-04 16:44:49',
      Assets: [
        {
          ClassId: 0,
          HashName: oligarch,
          Name: oligarchCn,
          Price: 872,
          PaintWear: '0.12082393278019919',
          PaintSeed: -1,
        },
      ],
    });
    getDb().insert(tradeOrders).values({
      id: 'ord-oligarch-pending',
      platform: 'ECO',
      externalOrderId: 'ECO-OLIGARCH-PENDING',
      syncAccountId: 'sub-eco-main',
      direction: 'BUY',
      assetId: null,
      canonicalId: oligarchId,
      matchConfidence: 'PENDING_CONFIRM',
      grossAmountCents: 87200,
      feeCents: 0,
      netAmountCents: 87200,
      tradeTime: BUY_TIME,
      rawPayloadJson: ecoBuyPayload,
      createdAt: NOW,
    }).run();

    // Pending UI must expose wear and ONLY show orphan #2 (never paid #1)
    const pendingBefore = getPendingConfirmationOrders();
    expect(pendingBefore).toHaveLength(1);
    expect(pendingBefore[0].paintWearRaw).toBe('0.12082393278019919');
    expect(pendingBefore[0].candidateAssets.map((a) => a.id)).toEqual([orphan2.id]);
    expect(pendingBefore[0].candidateAssets.some((a) => a.id === paid1.id)).toBe(false);

    // Startup repair reconciles and backfills orphan #2 automatically and idempotently
    repairLegacySettlements(NOW);
    repairLegacySettlements(NOW);

    expect(getPendingConfirmationOrders()).toHaveLength(0);
    const state = loadFullPortfolioState();
    expect(state.assets.find((a) => a.id === paid1.id)?.purchaseCostCents).toBe(137900);
    expect(state.assets.find((a) => a.id === orphan2.id)).toMatchObject({
      costSource: 'SYNCED',
      purchaseCostCents: 87200,
    });
    expect(state.tradeOrders.find((o) => o.id === 'ord-oligarch-pending')).toMatchObject({
      assetId: orphan2.id,
      matchConfidence: 'FUZZY_AUTO',
    });

    // Wearless pending BUY auto-binds strictly to the single 0-cost orphan and ignores paid #1
    const secondOrphan = createUnlinkedSteamAsset({
      canonicalId: oligarchId,
      steamAssetId: 'steam-wearless-orphan',
      status: 'IN_INVENTORY',
      cooldownUntil: null,
      discoveredAt: NOW,
    });
    getDb().insert(tradeOrders).values({
      id: 'ord-oligarch-wearless',
      platform: 'C5',
      externalOrderId: 'C5-BUY-WEARLESS',
      syncAccountId: 'sub-c5-main',
      direction: 'BUY',
      assetId: null,
      canonicalId: oligarchId,
      matchConfidence: 'PENDING_CONFIRM',
      grossAmountCents: 90000,
      feeCents: 0,
      netAmountCents: 90000,
      tradeTime: BUY_TIME + 100,
      rawPayloadJson: JSON.stringify({
        orderId: 'C5-BUY-WEARLESS',
        statusName: '交易完成',
        marketHashName: oligarch,
        name: oligarchCn,
        price: 900,
      }),
      createdAt: NOW,
    }).run();
    expect(autoBindUniquePendingOrders(NOW)).toBe(1);
    expect(getPendingConfirmationOrders()).toHaveLength(0);
    expect(loadFullPortfolioState().assets.find((a) => a.id === secondOrphan)?.purchaseCostCents).toBe(90000);
    expect(loadFullPortfolioState().assets.find((a) => a.id === paid1.id)?.purchaseCostCents).toBe(137900);
  });

  it('converges identically across all 6 arrival permutations of BUY, RENTAL, and SELL', () => {
    const oligarch = 'AK-47 | The Oligarch (Minimal Wear)';
    const oligarchCn = 'AK-47 | 流金王朝 (略有磨损)';
    const wear = '0.12082393278019919';
    const seed = 412;

    const buyBatch: PlatformSyncBatch = {
      platform: 'BUFF',
      buyOrders: [
        buy({
          platform: 'BUFF',
          externalOrderId: 'comm-buy-1',
          marketHashName: oligarch,
          cnName: oligarchCn,
          paintWearRaw: wear,
          paintSeed: seed,
          grossAmountCents: 87200,
          netAmountCents: 87200,
          tradeTime: BUY_TIME,
        }),
      ],
      sellOrders: [],
      rentalOrders: [],
      wallet: null,
    };
    const rentalBatch: PlatformSyncBatch = {
      platform: 'C5',
      buyOrders: [],
      sellOrders: [],
      rentalOrders: [
        rental({
          platform: 'C5',
          externalLeaseId: 'comm-lease-1',
          marketHashName: oligarch,
          cnName: oligarchCn,
          paintWearRaw: wear,
          paintSeed: seed,
          leaseDays: 8,
          dailyRentCents: 100,
          grossRentCents: 800,
          netRentCents: 800,
          startTime: NOW - 10 * 86400,
          expectedEndTime: NOW - 2 * 86400,
          actualReturnTime: NOW - 2 * 86400,
        }),
      ],
      wallet: null,
    };
    const sellBatch: PlatformSyncBatch = {
      platform: 'UUYP',
      buyOrders: [],
      sellOrders: [
        buy({
          platform: 'UUYP',
          externalOrderId: 'comm-sell-1',
          direction: 'SELL',
          marketHashName: oligarch,
          cnName: oligarchCn,
          paintWearRaw: wear,
          paintSeed: seed,
          grossAmountCents: 95000,
          netAmountCents: 95000,
          tradeTime: SALE_TIME,
          rawPayloadJson: JSON.stringify({
            order: {
              orderNo: 'comm-sell-1',
              orderStatus: 340,
              price: 950,
              commodityName: oligarchCn,
              marketHashName: oligarch,
              abrade: wear,
              paintSeed: seed,
            },
          }),
        }),
      ],
      rentalOrders: [],
      wallet: null,
    };

    const batches = [buyBatch, rentalBatch, sellBatch];
    const perms = [
      [0, 1, 2],
      [0, 2, 1],
      [1, 0, 2],
      [1, 2, 0],
      [2, 0, 1],
      [2, 1, 0],
    ];
    const summarize = () => {
      const s = loadFullPortfolioState();
      return {
        assets: s.assets.map((a) => ({
          status: a.status,
          costSource: a.costSource,
          purchaseCostCents: a.purchaseCostCents,
          settledNetCents: a.settledNetCents,
          paintSeed: a.paintSeed,
        })),
        trades: s.tradeOrders
          .map((t) => `${t.platform}:${t.direction}:${t.netAmountCents}:${Boolean(t.assetId)}`)
          .sort(),
        rentals: s.rentalOrders.map(
          (r) => `${r.platform}:${r.netRentCents}:${Boolean(r.assetId)}`,
        ),
        cashflows: s.cashflows
          .map((c) => `${c.flowType}:${c.amountCents}`)
          .sort(),
        pending: getPendingConfirmationOrders().length,
      };
    };

    let baseline: ReturnType<typeof summarize> | null = null;
    for (const perm of perms) {
      __resetTestMemoryDatabase();
      resetDatabaseInitFlagForTests();
      for (const idx of perm) {
        ingestPlatformSyncBatch(batches[idx], NOW);
      }
      const current = summarize();
      expect(current).toEqual({
        assets: [
          {
            status: 'SETTLED',
            costSource: 'SYNCED',
            purchaseCostCents: 87200,
            settledNetCents: 95000,
            paintSeed: seed,
          },
        ],
        trades: [
          'BUFF:BUY:87200:true',
          'UUYP:SELL:95000:true',
        ],
        rentals: ['C5:800:true'],
        cashflows: [
          'PURCHASE_OUT:-87200',
          'RENT_IN:800',
          'SELL_IN:95000',
        ],
        pending: 0,
      });
      if (!baseline) baseline = current;
      else expect(current).toEqual(baseline);

      // Replaying every batch again must be a strict no-op
      for (const idx of perm) {
        ingestPlatformSyncBatch(batches[idx], NOW + 60);
      }
      expect(summarize()).toEqual(baseline);
    }
  });

  it('converges reverse-order multi-platform + Steam scan identically to forward order', () => {
    const oligarch = 'AK-47 | The Oligarch (Minimal Wear)';
    const oligarchCn = 'AK-47 | 流金王朝 (略有磨损)';
    const buffBuy: PlatformSyncBatch = {
      platform: 'BUFF',
      buyOrders: [
        buy({
          platform: 'BUFF',
          externalOrderId: 'rev-buy',
          marketHashName: oligarch,
          cnName: oligarchCn,
          paintWearRaw: '0.12082393278019919',
          paintSeed: 412,
          grossAmountCents: 87200,
          netAmountCents: 87200,
          tradeTime: BUY_TIME,
        }),
      ],
      sellOrders: [],
      rentalOrders: [],
      wallet: null,
    };
    const ecoRental: PlatformSyncBatch = {
      platform: 'ECO',
      buyOrders: [],
      sellOrders: [],
      rentalOrders: [
        rental({
          platform: 'ECO',
          externalLeaseId: 'rev-eco-lease',
          marketHashName: oligarch,
          cnName: oligarchCn,
          paintWearRaw: '0.120823',
          paintSeed: null,
          startTime: NOW - 15 * 86400,
          expectedEndTime: NOW - 7 * 86400,
          actualReturnTime: NOW - 7 * 86400,
        }),
      ],
      wallet: null,
    };
    const c5Rental: PlatformSyncBatch = {
      platform: 'C5',
      buyOrders: [],
      sellOrders: [],
      rentalOrders: [
        rental({
          platform: 'C5',
          externalLeaseId: 'rev-c5-lease',
          marketHashName: oligarch,
          cnName: oligarchCn,
          steamAssetId: '54411644332',
          paintWearRaw: '0.12082393278019919',
          paintSeed: 412,
          startTime: NOW - 6 * 86400,
          expectedEndTime: NOW - 1 * 86400,
          actualReturnTime: NOW - 1 * 86400,
          rawPayloadJson: JSON.stringify({
            orderId: 'rev-c5-lease',
            orderCreateTime: NOW - 6 * 86400,
            status: 17,
            statusName: '已完成',
            orderAssetList: [
              {
                appId: 730,
                orderId: 'rev-c5-lease',
                orderAssetId: 'rev-c5-oa',
                days: 5,
                price: 1,
                actualPay: 5,
                status: 'COMPLETED',
                marketHashName: oligarch,
                name: oligarchCn,
                assetInfo: {
                  assetId: '54411644332',
                  wear: '0.12082393278019919',
                  paintSeed: 412,
                },
              },
            ],
          }),
        }),
      ],
      wallet: null,
    };
    const runSteamScan = () =>
      reconcileSteamInventory(
        '76561198000000001',
        [
          {
            steamAssetId: '54411644332',
            marketHashName: oligarch,
            cnName: oligarchCn,
            weaponType: 'RIFLE',
            exterior: 'MW',
            iconUrl: null,
            tradable: true,
            cooldownUntil: null,
          },
        ],
        NOW,
        { importNewUnlinked: true },
      );

    const summarize = () => {
      const s = loadFullPortfolioState();
      return {
        assetCount: s.assets.length,
        cost: s.assets[0]?.purchaseCostCents,
        costSource: s.assets[0]?.costSource,
        steamId: s.assets[0]?.currentSteamAssetId,
        rentalCount: s.rentalOrders.filter((r) => r.assetId === s.assets[0]?.id).length,
        pending: getPendingConfirmationOrders().length,
      };
    };

    // Forward order
    ingestPlatformSyncBatch(buffBuy, NOW);
    ingestPlatformSyncBatch(ecoRental, NOW);
    ingestPlatformSyncBatch(c5Rental, NOW);
    runSteamScan();
    const forward = summarize();
    expect(forward).toEqual({
      assetCount: 1,
      cost: 87200,
      costSource: 'SYNCED',
      steamId: '54411644332',
      rentalCount: 2,
      pending: 0,
    });

    // Reverse order
    __resetTestMemoryDatabase();
    resetDatabaseInitFlagForTests();
    ingestPlatformSyncBatch(ecoRental, NOW);
    ingestPlatformSyncBatch(c5Rental, NOW);
    runSteamScan();
    ingestPlatformSyncBatch(buffBuy, NOW);
    expect(summarize()).toEqual(forward);
  });

  it('auto-merges identical auto-created orphan into paid holding while respecting MANUAL locks', () => {
    const oligarch = 'AK-47 | The Oligarch (Minimal Wear)';
    const oligarchCn = 'AK-47 | 流金王朝 (略有磨损)';
    sync({
      buyOrders: [
        buy({
          externalOrderId: 'merge-paid',
          marketHashName: oligarch,
          cnName: oligarchCn,
          paintWearRaw: '0.12082393278019919',
          paintSeed: 412,
          grossAmountCents: 87200,
          netAmountCents: 87200,
        }),
      ],
    });
    const paid = loadFullPortfolioState().assets[0];
    const orphanId = createUnlinkedSteamAsset({
      canonicalId: paid.canonicalId,
      steamAssetId: 'dup-orphan-steam',
      status: 'IN_INVENTORY',
      cooldownUntil: null,
      discoveredAt: NOW,
    });
    getDb()
      .update(assets)
      .set({ paintWearRaw: '0.120823000000', paintWear: 0.120823 })
      .where(eq(assets.id, orphanId))
      .run();
    getDb()
      .insert(rentalOrders)
      .values({
        id: 'rent-on-dup-orphan',
        platform: 'C5',
        externalLeaseId: 'dup-orphan-lease',
        syncAccountId: 'sub-c5-main',
        assetId: orphanId,
        canonicalId: paid.canonicalId,
        matchConfidence: 'FUZZY_AUTO',
        status: 'COMPLETED',
        leaseDays: 8,
        dailyRentCents: 100,
        grossRentCents: 800,
        platformFeeCents: 0,
        netRentCents: 800,
        depositCents: 0,
        compensationCents: 0,
        startTime: NOW - 10 * 86400,
        expectedEndTime: NOW - 2 * 86400,
        actualReturnTime: NOW - 2 * 86400,
        cooldownEndTime: null,
        sourceUpdatedAt: null,
        rawPayloadJson: null,
        createdAt: NOW,
        updatedAt: NOW,
      })
      .run();

    // Respect MANUAL lock first
    getDb()
      .update(rentalOrders)
      .set({ matchConfidence: 'MANUAL' })
      .where(eq(rentalOrders.id, 'rent-on-dup-orphan'))
      .run();
    expect(reconcileLedger(NOW).mergedOrphans).toBe(0);
    expect(loadFullPortfolioState().assets).toHaveLength(2);

    // Once not manually locked, reconcileLedger merges it seamlessly
    getDb()
      .update(rentalOrders)
      .set({ matchConfidence: 'FUZZY_AUTO' })
      .where(eq(rentalOrders.id, 'rent-on-dup-orphan'))
      .run();
    expect(reconcileLedger(NOW).mergedOrphans).toBe(1);
    const state = loadFullPortfolioState();
    expect(state.assets).toHaveLength(1);
    expect(state.assets[0].id).toBe(paid.id);
    expect(state.rentalOrders[0].assetId).toBe(paid.id);

    // Ambiguous wearless placeholder must NOT be auto-merged
    createUnlinkedSteamAsset({
      canonicalId: paid.canonicalId,
      steamAssetId: 'ambiguous-wearless-id',
      status: 'IN_INVENTORY',
      cooldownUntil: null,
      discoveredAt: NOW,
    });
    expect(reconcileLedger(NOW).mergedOrphans).toBe(0);
    expect(loadFullPortfolioState().assets).toHaveLength(2);
  });

  it('blacklists deleted BUY and RENTAL order keys so removed reversed/borrowed items never resurrect', () => {
    const butterfly = '★ Butterfly Knife | Damascus Steel (Factory New)';
    const butterflyCn = '蝴蝶刀（★） | 大马士革钢 (崭新出厂)';
    const daggers = '★ Shadow Daggers | Tiger Tooth (Factory New)';
    const daggersCn = '暗影双匕（★） | 虎牙 (崭新出厂)';

    const buyBatch: PlatformSyncBatch = {
      platform: 'UUYP',
      buyOrders: [
        buy({
          platform: 'UUYP',
          externalOrderId: 'rev-bfk-buy',
          marketHashName: butterfly,
          cnName: butterflyCn,
          paintWearRaw: '0.0672000000',
          paintSeed: 242,
          grossAmountCents: 389900,
          netAmountCents: 389900,
        }),
      ],
      sellOrders: [],
      rentalOrders: [
        rental({
          platform: 'C5',
          externalLeaseId: 'borrowed-dagger-lease',
          marketHashName: daggers,
          cnName: daggersCn,
          paintWearRaw: '0.0151000000',
          paintSeed: 309,
        }),
      ],
      wallet: null,
    };

    const daggersCanon = findOrCreateDictionaryForSync({
      marketHashName: daggers,
      cnName: daggersCn,
      weaponType: 'KNIFE',
      exterior: 'FN',
      canonicalIdFallback: 'shadow-daggers-tiger-tooth-fn',
    });
    const daggersId = createUnlinkedSteamAsset({
      canonicalId: daggersCanon,
      steamAssetId: 'steam-borrowed-daggers',
      status: 'IN_INVENTORY',
      cooldownUntil: null,
      discoveredAt: NOW - 15 * 86400,
    });
    getDb()
      .update(assets)
      .set({ paintWearRaw: '0.0151000000', paintWear: 0.0151, paintSeed: 309 })
      .where(eq(assets.id, daggersId))
      .run();

    ingestPlatformSyncBatch(buyBatch, NOW);
    const initial = loadFullPortfolioState();
    expect(initial.assets).toHaveLength(2);

    for (const a of initial.assets) {
      deleteAssetFromLedger(a.id);
    }
    expect(loadFullPortfolioState().assets).toHaveLength(0);

    // Re-syncing the exact same batch must NOT re-import either item
    ingestPlatformSyncBatch(buyBatch, NOW + 60);
    expect(loadFullPortfolioState().assets).toHaveLength(0);
    expect(loadFullPortfolioState().tradeOrders).toHaveLength(0);
    expect(loadFullPortfolioState().rentalOrders).toHaveLength(0);
  });

  it('auto-cleans previously imported rejected UUYP BUY holdings and prevents re-import', () => {
    const butterfly = '★ Butterfly Knife | Damascus Steel (Factory New)';
    const butterflyCn = '蝴蝶刀（★） | 大马士革钢 (崭新出厂)';
    const bfkId = findOrCreateDictionaryForSync({
      marketHashName: butterfly,
      cnName: butterflyCn,
      weaponType: 'KNIFE',
      exterior: 'FN',
      canonicalIdFallback: 'butterfly-knife-damascus-steel-fn',
    });
    const db = getDb();
    db.insert(assets).values({
      id: 'asset-rev-bfk',
      canonicalId: bfkId,
      fingerprintHash: null,
      paintWearRaw: '0.0672000000',
      paintWear: 0.0672,
      paintSeed: 242,
      phaseTag: null,
      stickersJson: null,
      currentSteamAssetId: null,
      status: 'IN_INVENTORY',
      costSource: 'SYNCED',
      purchasePlatform: 'UUYP',
      purchaseOrderId: 'ord-rev-bfk',
      purchaseTime: BUY_TIME,
      purchaseCostCents: 389900,
      targetDailyRentCents: null,
      cooldownUntil: null,
      settledType: null,
      settledTime: null,
      settledNetCents: null,
      notes: null,
      createdAt: NOW,
      updatedAt: NOW,
    }).run();
    db.insert(tradeOrders).values({
      id: 'ord-rev-bfk',
      platform: 'UUYP',
      externalOrderId: 'UU-REV-BFK-1',
      syncAccountId: 'sub-uuyp-main',
      direction: 'BUY',
      assetId: 'asset-rev-bfk',
      canonicalId: bfkId,
      matchConfidence: 'EXACT',
      grossAmountCents: 389900,
      feeCents: 0,
      netAmountCents: 389900,
      tradeTime: BUY_TIME,
      rawPayloadJson: JSON.stringify({
        order: { orderNo: 'UU-REV-BFK-1', orderStatusDesc: '卖家已撤回' },
        item: {},
      }),
      createdAt: NOW,
    }).run();

    repairLegacySettlements(NOW);
    const cleaned = loadFullPortfolioState();
    expect(cleaned.assets).toHaveLength(0);
    expect(cleaned.cashflows).toHaveLength(0);
    expect(cleaned.tradeOrders[0]).toMatchObject({ matchConfidence: 'IGNORED', assetId: null });

    // Re-syncing the same order ID must remain ignored
    ingestPlatformSyncBatch(
      {
        platform: 'UUYP',
        buyOrders: [
          buy({
            platform: 'UUYP',
            externalOrderId: 'UU-REV-BFK-1',
            marketHashName: butterfly,
            cnName: butterflyCn,
            grossAmountCents: 389900,
            netAmountCents: 389900,
          }),
        ],
        sellOrders: [],
        rentalOrders: [],
        wallet: null,
      },
      NOW + 60,
    );
    expect(loadFullPortfolioState().assets).toHaveLength(0);
  });

  it('lists deduplicated recycle bin entries, restores single orders for re-import, and clears blacklist safely', () => {
    const butterfly = '★ Butterfly Knife | Damascus Steel (Factory New)';
    const butterflyCn = '蝴蝶刀（★） | 大马士革钢 (崭新出厂)';
    const daggers = '★ Shadow Daggers | Tiger Tooth (Factory New)';
    const daggersCn = '暗影双匕（★） | 虎牙 (崭新出厂)';

    const batch: PlatformSyncBatch = {
      platform: 'UUYP',
      buyOrders: [
        buy({
          platform: 'UUYP',
          externalOrderId: 'bin-bfk-1',
          marketHashName: butterfly,
          cnName: butterflyCn,
          paintWearRaw: '0.0672000000',
          paintSeed: 242,
          grossAmountCents: 389900,
          netAmountCents: 389900,
        }),
      ],
      sellOrders: [],
      rentalOrders: [
        rental({
          platform: 'C5',
          externalLeaseId: 'bin-dagger-lease-1',
          marketHashName: daggers,
          cnName: daggersCn,
          paintWearRaw: '0.0151000000',
          paintSeed: 309,
        }),
      ],
      wallet: null,
    };

    const daggersCanon = findOrCreateDictionaryForSync({
      marketHashName: daggers,
      cnName: daggersCn,
      weaponType: 'KNIFE',
      exterior: 'FN',
      canonicalIdFallback: 'shadow-daggers-tiger-tooth-fn',
    });
    const daggersId = createUnlinkedSteamAsset({
      canonicalId: daggersCanon,
      steamAssetId: 'steam-bin-daggers',
      status: 'IN_INVENTORY',
      cooldownUntil: null,
      discoveredAt: NOW - 15 * 86400,
    });
    getDb()
      .update(assets)
      .set({ paintWearRaw: '0.0151000000', paintWear: 0.0151, paintSeed: 309 })
      .where(eq(assets.id, daggersId))
      .run();

    ingestPlatformSyncBatch(batch, NOW);
    for (const a of loadFullPortfolioState().assets) {
      deleteAssetFromLedger(a.id);
    }

    // Each removed holding appears as 1 consolidated instant-restore ASSET snapshot
    const entries = getIgnoredRecycleBinEntries();
    expect(entries).toHaveLength(2);
    const bfkEntry = entries.find((e) => e.itemName === butterflyCn)!;
    const daggerEntry = entries.find((e) => e.itemName === daggersCn)!;
    expect(bfkEntry).toMatchObject({
      kind: 'ASSET',
      platform: 'UUYP',
      category: 'ASSET',
      itemName: butterflyCn,
      amountCents: 389900,
      reason: '移出账本',
      hasSnapshot: true,
      linkedTradeCount: 1,
      linkedRentalCount: 0,
    });
    expect(daggerEntry).toMatchObject({
      kind: 'ASSET',
      category: 'ASSET',
      hasSnapshot: true,
      linkedTradeCount: 0,
      linkedRentalCount: 1,
    });

    // Restoring only the Butterfly Knife puts it straight back BEFORE any resync
    restoreIgnoredRecycleBinEntry(bfkEntry);
    expect(getIgnoredRecycleBinEntries().map((e) => e.itemName)).toEqual([daggersCn]);
    expect(loadFullPortfolioState().assets).toHaveLength(1);
    expect(loadFullPortfolioState().tradeOrders.map((t) => t.externalOrderId)).toEqual(['bin-bfk-1']);
    expect(loadFullPortfolioState().rentalOrders).toHaveLength(0);

    // Re-syncing stays idempotent while keeping daggers ignored
    ingestPlatformSyncBatch(batch, NOW + 60);
    expect(loadFullPortfolioState().assets).toHaveLength(1);
    expect(loadFullPortfolioState().tradeOrders.map((t) => t.externalOrderId)).toEqual(['bin-bfk-1']);
    expect(loadFullPortfolioState().rentalOrders).toHaveLength(0);

    // Clear all ignores without touching the active Butterfly Knife holding
    clearAllIgnoredRecycleBinEntries();
    expect(getIgnoredRecycleBinEntries()).toHaveLength(0);
    expect(loadFullPortfolioState().assets).toHaveLength(1);

    // After clearing ignores, re-syncing queues the unmatched rental as PENDING_CONFIRM without auto-creating a holding
    ingestPlatformSyncBatch(batch, NOW + 120);
    expect(loadFullPortfolioState().assets).toHaveLength(1);
    expect(loadFullPortfolioState().rentalOrders).toHaveLength(1);
    expect(loadFullPortfolioState().rentalOrders[0]).toMatchObject({
      assetId: null,
      matchConfidence: 'PENDING_CONFIRM',
    });
  });

  it('rescues falsely SETTLED assets with null settledType and misclassified overdue rentals while keeping genuine sales settled', () => {
    const nomad = '★ Nomad Knife | Slaughter (Factory New)';
    const nomadCn = '流浪者匕首（★） | 屠夫 (崭新出厂)';
    const soldKnife = '★ Talon Knife | Urban Masked (Minimal Wear)';
    const soldKnifeCn = '锯齿爪刀（★） | 都市伪装 (略有磨损)';

    ingestPlatformSyncBatch(
      {
        platform: 'UUYP',
        buyOrders: [
          buy({
            platform: 'UUYP',
            externalOrderId: 'nomad-buy-1',
            marketHashName: nomad,
            cnName: nomadCn,
            paintWearRaw: '0.0378188975155353',
            paintSeed: 45,
            grossAmountCents: 365000,
            netAmountCents: 365000,
            tradeTime: BUY_TIME - 60 * 86400,
          }),
          buy({
            platform: 'UUYP',
            externalOrderId: 'talon-buy-1',
            marketHashName: soldKnife,
            cnName: soldKnifeCn,
            paintWearRaw: '0.1268000000',
            paintSeed: 251,
            grossAmountCents: 412999,
            netAmountCents: 412999,
            tradeTime: BUY_TIME - 60 * 86400,
          }),
        ],
        sellOrders: [
          buy({
            platform: 'UUYP',
            externalOrderId: 'talon-sell-1',
            direction: 'SELL',
            marketHashName: soldKnife,
            cnName: soldKnifeCn,
            paintWearRaw: '0.1268000000',
            paintSeed: 251,
            grossAmountCents: 395000,
            netAmountCents: 395000,
            tradeTime: SALE_TIME,
          }),
        ],
        rentalOrders: [
          rental({
            platform: 'ECO',
            externalLeaseId: 'nomad-eco-overdue',
            marketHashName: nomad,
            cnName: nomadCn,
            paintWearRaw: '0.0378188975155353',
            paintSeed: 45,
            status: 'COMPLETED',
            startTime: NOW - 40 * 86400,
            expectedEndTime: NOW - 32 * 86400,
            actualReturnTime: NOW - 31 * 86400,
            rawPayloadJson: JSON.stringify({
              IsCompensation: true,
              RevertTime: '2026-04-20 12:00:00',
              Tips: '饰品已归还, 订单交易成功',
            }),
          }),
          rental({
            platform: 'C5',
            externalLeaseId: 'nomad-c5-active',
            marketHashName: nomad,
            cnName: nomadCn,
            paintWearRaw: '0.0378188975155353',
            paintSeed: 45,
            status: 'ACTIVE',
            startTime: NOW - 2 * 86400,
            expectedEndTime: NOW + 6 * 86400,
          }),
        ],
        wallet: null,
      },
      NOW,
    );

    const nomadAssetId = loadFullPortfolioState().assets.find((a) => a.paintSeed === 45)!.id;
    const talonAssetId = loadFullPortfolioState().assets.find((a) => a.paintSeed === 251)!.id;

    // Simulate the legacy false-settled DB state produced before this fix
    getDb()
      .update(rentalOrders)
      .set({ status: 'COMPENSATED' })
      .where(eq(rentalOrders.externalLeaseId, 'nomad-eco-overdue'))
      .run();
    getDb()
      .update(assets)
      .set({
        status: 'SETTLED',
        settledType: null,
        settledTime: null,
        settledNetCents: null,
      })
      .where(eq(assets.id, nomadAssetId))
      .run();

    repairLegacySettlements(NOW);

    const after = loadFullPortfolioState();
    expect(after.assets.find((a) => a.id === nomadAssetId)).toMatchObject({
      status: 'RENTING',
      settledType: null,
      settledNetCents: null,
      purchaseCostCents: 365000,
    });
    expect(
      after.rentalOrders.find((r) => r.externalLeaseId === 'nomad-eco-overdue')?.status,
    ).toBe('COMPLETED');
    expect(after.assets.find((a) => a.id === talonAssetId)).toMatchObject({
      status: 'SETTLED',
      settledType: 'SOLD',
      settledNetCents: 395000,
    });
  });

  it('prevents duplicate/phantom vanilla knife holdings and auto-heals legacy rental orphans idempotently', () => {
    const PARACORD = '★ Paracord Knife';
    const PARACORD_CN = '系绳匕首（★）';

    // 1. Single C5 vanilla Classic Knife buy + 2 rentals with 12h handoff overlap -> 1 holding, 0 orphans
    const report1 = sync({
      buyOrders: [
        buy({
          externalOrderId: 'c5-classic-buy',
          marketHashName: VANILLA,
          cnName: VANILLA_CN,
          paintWearRaw: null,
          paintSeed: null,
          grossAmountCents: 140748,
          netAmountCents: 140748,
          tradeTime: BUY_TIME,
        }),
      ],
      rentalOrders: [
        rental({
          externalLeaseId: 'classic-r1',
          marketHashName: VANILLA,
          cnName: VANILLA_CN,
          status: 'COMPLETED',
          startTime: NOW - 16 * 86400,
          expectedEndTime: NOW - 8 * 86400 + 12 * 3600,
          actualReturnTime: NOW - 8 * 86400 + 12 * 3600,
          netRentCents: 8707,
          grossRentCents: 8707,
        }),
        rental({
          externalLeaseId: 'classic-r2',
          marketHashName: VANILLA,
          cnName: VANILLA_CN,
          status: 'COMPLETED',
          startTime: NOW - 8 * 86400,
          expectedEndTime: NOW - 3600,
          actualReturnTime: NOW - 3600,
          netRentCents: 448,
          grossRentCents: 448,
        }),
      ],
    });
    expect(report1.orphansCreated).toBe(0);
    expect(loadFullPortfolioState().assets).toHaveLength(1);
    expect(loadFullPortfolioState().rentalOrders).toHaveLength(2);
    expect(
      loadFullPortfolioState().rentalOrders.every(
        (r) => r.assetId === loadFullPortfolioState().assets[0].id,
      ),
    ).toBe(true);

    // 2. Unmatched vanilla Paracord Knife rentals with 0 buys -> 0 holdings, queued as PENDING_CONFIRM
    const report2 = sync({
      rentalOrders: [
        rental({
          externalLeaseId: 'paracord-r1',
          marketHashName: PARACORD,
          cnName: PARACORD_CN,
          status: 'COMPLETED',
          startTime: NOW - 14 * 86400,
          expectedEndTime: NOW - 6 * 86400,
          netRentCents: 735,
          grossRentCents: 735,
        }),
        rental({
          externalLeaseId: 'paracord-r2',
          marketHashName: PARACORD,
          cnName: PARACORD_CN,
          status: 'COMPLETED',
          startTime: NOW - 5 * 86400,
          expectedEndTime: NOW - 86400,
          netRentCents: 192,
          grossRentCents: 192,
        }),
      ],
    });
    expect(report2.orphansCreated).toBe(0);
    expect(loadFullPortfolioState().assets).toHaveLength(1);
    expect(
      loadFullPortfolioState().rentalOrders.filter((r) =>
        r.externalLeaseId.startsWith('paracord-'),
      ),
    ).toHaveLength(2);
    expect(
      loadFullPortfolioState()
        .rentalOrders.filter((r) => r.externalLeaseId.startsWith('paracord-'))
        .every((r) => r.assetId === null && r.matchConfidence === 'PENDING_CONFIRM'),
    ).toBe(true);

    // 3. Simulate legacy polluted DB:
    //    (a) 1 legacy ¥0 rental-created duplicate Classic Knife holding with classic-r2 moved onto it
    //    (b) 2 legacy ¥0 rental-created phantom Paracord Knife holdings with no buys
    const db = getDb();
    const paidClassic = loadFullPortfolioState().assets[0];
    const paracordCanon = findOrCreateDictionaryForSync({
      marketHashName: PARACORD,
      cnName: PARACORD_CN,
      weaponType: 'KNIFE',
      exterior: 'NONE',
      canonicalIdFallback: 'paracord-knife',
    });
    const classicR2 = loadFullPortfolioState().rentalOrders.find(
      (r) => r.externalLeaseId === 'classic-r2',
    )!;
    const paracordR1 = loadFullPortfolioState().rentalOrders.find(
      (r) => r.externalLeaseId === 'paracord-r1',
    )!;
    const paracordR2 = loadFullPortfolioState().rentalOrders.find(
      (r) => r.externalLeaseId === 'paracord-r2',
    )!;

    db.insert(assets).values([
      {
        id: 'asset-orphan-classic-dup',
        canonicalId: paidClassic.canonicalId,
        fingerprintHash: null,
        paintWearRaw: null,
        paintWear: null,
        paintSeed: null,
        phaseTag: null,
        stickersJson: null,
        currentSteamAssetId: null,
        status: 'IN_INVENTORY',
        costSource: 'UNLINKED',
        purchasePlatform: null,
        purchaseOrderId: null,
        purchaseTime: classicR2.startTime,
        purchaseCostCents: 0,
        targetDailyRentCents: null,
        cooldownUntil: null,
        settledType: null,
        settledTime: null,
        settledNetCents: null,
        notes: '由 C5 租单自动创建，待同步买单或补录成本',
        createdAt: NOW,
        updatedAt: NOW,
      },
      {
        id: 'asset-orphan-paracord-1',
        canonicalId: paracordCanon,
        fingerprintHash: null,
        paintWearRaw: null,
        paintWear: null,
        paintSeed: null,
        phaseTag: null,
        stickersJson: null,
        currentSteamAssetId: null,
        status: 'IN_INVENTORY',
        costSource: 'UNLINKED',
        purchasePlatform: null,
        purchaseOrderId: null,
        purchaseTime: paracordR1.startTime,
        purchaseCostCents: 0,
        targetDailyRentCents: null,
        cooldownUntil: null,
        settledType: null,
        settledTime: null,
        settledNetCents: null,
        notes: '由 C5 租单自动创建，待同步买单或补录成本',
        createdAt: NOW,
        updatedAt: NOW,
      },
      {
        id: 'asset-orphan-paracord-2',
        canonicalId: paracordCanon,
        fingerprintHash: null,
        paintWearRaw: null,
        paintWear: null,
        paintSeed: null,
        phaseTag: null,
        stickersJson: null,
        currentSteamAssetId: null,
        status: 'IN_INVENTORY',
        costSource: 'UNLINKED',
        purchasePlatform: null,
        purchaseOrderId: null,
        purchaseTime: paracordR2.startTime,
        purchaseCostCents: 0,
        targetDailyRentCents: null,
        cooldownUntil: null,
        settledType: null,
        settledTime: null,
        settledNetCents: null,
        notes: '由 UUYP 租单自动创建，待同步买单或补录成本',
        createdAt: NOW,
        updatedAt: NOW,
      },
    ]).run();

    db.update(rentalOrders)
      .set({ assetId: 'asset-orphan-classic-dup', matchConfidence: 'FUZZY_AUTO' })
      .where(eq(rentalOrders.id, classicR2.id))
      .run();
    db.update(rentalOrders)
      .set({ assetId: 'asset-orphan-paracord-1', matchConfidence: 'FUZZY_AUTO' })
      .where(eq(rentalOrders.id, paracordR1.id))
      .run();
    db.update(rentalOrders)
      .set({ assetId: 'asset-orphan-paracord-2', matchConfidence: 'FUZZY_AUTO' })
      .where(eq(rentalOrders.id, paracordR2.id))
      .run();
    db.insert(cashflowLedger).values([
      {
        id: 'cf-legacy-paracord-1',
        flowTime: paracordR1.startTime,
        flowType: 'RENT_IN',
        amountCents: 735,
        assetId: 'asset-orphan-paracord-1',
        refOrderType: 'RENTAL',
        refOrderId: paracordR1.id,
        notes: 'C5 同步租金 (8天)',
        createdAt: NOW,
      },
      {
        id: 'cf-legacy-paracord-2',
        flowTime: paracordR2.startTime,
        flowType: 'RENT_IN',
        amountCents: 192,
        assetId: 'asset-orphan-paracord-2',
        refOrderType: 'RENTAL',
        refOrderId: paracordR2.id,
        notes: 'UUYP 同步租金 (8天)',
        createdAt: NOW,
      },
    ]).run();

    repairLegacySettlements(NOW);
    repairLegacySettlements(NOW);

    const healed = loadFullPortfolioState();
    // Only the single paid Classic Knife survives
    expect(healed.assets).toHaveLength(1);
    expect(healed.assets[0].id).toBe(paidClassic.id);
    // Both Classic Knife rentals remain bound to the paid holding
    expect(
      healed.rentalOrders
        .filter((r) => r.externalLeaseId.startsWith('classic-'))
        .every((r) => r.assetId === paidClassic.id),
    ).toBe(true);
    // Paracord Knife rentals are demoted to PENDING_CONFIRM with no dangling RENT_IN cashflows
    const healedParacord = healed.rentalOrders.filter((r) =>
      r.externalLeaseId.startsWith('paracord-'),
    );
    expect(healedParacord).toHaveLength(2);
    expect(
      healedParacord.every(
        (r) => r.assetId === null && r.matchConfidence === 'PENDING_CONFIRM',
      ),
    ).toBe(true);
    const paracordIds = new Set(healedParacord.map((r) => r.id));
    expect(
      healed.cashflows.filter((c) => c.refOrderId && paracordIds.has(c.refOrderId)),
    ).toHaveLength(0);
    expect(
      healed.cashflows.filter(
        (c) => c.assetId === paidClassic.id && c.flowType === 'RENT_IN',
      ),
    ).toHaveLength(2);
  });
});
