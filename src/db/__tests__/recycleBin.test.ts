import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { __resetTestMemoryDatabase } from '@/db/__tests__/mockExpoSqlite';
import { getDb, resetDatabaseInitFlagForTests } from '@/db/client';
import { appSettings, assets, rentalOrders, tradeOrders } from '@/db/schema';
import { seedDemoPortfolio } from '@/db/seed';
import {
  addIgnoredExternalOrderKeys,
  addManualRentalOrder,
  clearAllIgnoredRecycleBinEntries,
  createManualAsset,
  deleteAssetFromLedger,
  getIgnoredExternalOrderKeys,
  getIgnoredRecycleBinEntries,
  getIgnoredSteamAssetIds,
  getLockedRentalFeeIds,
  loadFullPortfolioState,
  restoreIgnoredRecycleBinEntry,
  updateRentalOrderFee,
} from '@/db/repositories/portfolioRepo';
import { syncOrderKey } from '@/engine/orderSyncIdentity';

describe('Recycle Bin ignored key parsing, dedup, enrichment, and restore', () => {
  const nowSec = 1766000000;

  beforeEach(() => {
    __resetTestMemoryDatabase();
    resetDatabaseInitFlagForTests();
    seedDemoPortfolio();
    clearAllIgnoredRecycleBinEntries();
  });

  it('deduplicates paired legacy and JSON syncOrderKey entries into one readable row', () => {
    const jsonKey = syncOrderKey('C5', 'sub-c5-main', 'SELL', '14801796281962');
    addIgnoredExternalOrderKeys(['C5:14801796281962', jsonKey]);

    const entries = getIgnoredRecycleBinEntries();
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      kind: 'ORDER',
      platform: 'C5',
      category: 'SELL',
      externalId: '14801796281962',
    });
    expect(entries[0].externalId.startsWith('[')).toBe(false);
  });

  it('preserves BUY and RENTAL categories from JSON syncOrderKey entries', () => {
    const buyKey = syncOrderKey('BUFF', 'sub-buff-main', 'BUY', 'B-9001');
    const rentalKey = syncOrderKey('UUYP', 'sub-uuyp-main', 'RENTAL', 'R-7002');
    addIgnoredExternalOrderKeys(['BUFF:B-9001', buyKey, rentalKey]);

    const entries = getIgnoredRecycleBinEntries();
    expect(entries).toHaveLength(2);
    const byId = new Map(entries.map((e) => [e.externalId, e]));
    expect(byId.get('B-9001')).toMatchObject({
      platform: 'BUFF',
      category: 'BUY',
    });
    expect(byId.get('R-7002')).toMatchObject({
      platform: 'UUYP',
      category: 'RENTAL',
    });
  });

  it('backfills itemName and amountCents from IGNORED trade_orders and item_dictionary when metadata is missing', () => {
    const dictItem = loadFullPortfolioState().dictionary[0];
    const db = getDb();
    db.insert(tradeOrders)
      .values({
        id: 'ord-ignored-legacy-1',
        platform: 'C5',
        externalOrderId: '14801796289999',
        syncAccountId: 'sub-c5-main',
        direction: 'SELL',
        assetId: null,
        canonicalId: dictItem.canonicalId,
        matchConfidence: 'IGNORED',
        grossAmountCents: 1200,
        feeCents: 12,
        netAmountCents: 1188,
        tradeTime: nowSec - 86400,
        createdAt: nowSec - 86400,
      })
      .run();

    addIgnoredExternalOrderKeys([
      syncOrderKey('C5', 'sub-c5-main', 'SELL', '14801796289999'),
    ]);

    const entries = getIgnoredRecycleBinEntries();
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      platform: 'C5',
      category: 'SELL',
      externalId: '14801796289999',
      itemName: dictItem.cnName || dictItem.marketHashName,
      amountCents: 1188,
    });
  });

  it('restoring a deduplicated entry removes both legacy and JSON keys, metadata, and IGNORED DB rows', () => {
    const dictItem = loadFullPortfolioState().dictionary[0];
    const db = getDb();
    const extId = '20250911112233';
    const legacyKey = `UUYP:${extId}`;
    const jsonKey = syncOrderKey('UUYP', 'sub-uuyp-main', 'SELL', extId);

    db.insert(tradeOrders)
      .values({
        id: 'ord-ignored-restore-1',
        platform: 'UUYP',
        externalOrderId: extId,
        syncAccountId: 'sub-uuyp-main',
        direction: 'SELL',
        assetId: null,
        canonicalId: dictItem.canonicalId,
        matchConfidence: 'IGNORED',
        grossAmountCents: 5000,
        feeCents: 50,
        netAmountCents: 4950,
        tradeTime: nowSec - 3600,
        createdAt: nowSec - 3600,
      })
      .run();

    addIgnoredExternalOrderKeys(
      [legacyKey, jsonKey],
      [
        {
          key: jsonKey,
          kind: 'ORDER',
          platform: 'UUYP',
          category: 'SELL',
          externalId: extId,
          itemName: 'Test Skin',
          amountCents: 4950,
          reason: 'manual dismiss',
          ignoredAt: nowSec,
        },
      ],
    );

    const [entry] = getIgnoredRecycleBinEntries();
    expect(entry).toBeDefined();

    restoreIgnoredRecycleBinEntry(entry);

    expect(getIgnoredRecycleBinEntries()).toHaveLength(0);
    expect(getIgnoredExternalOrderKeys().size).toBe(0);
    const metaRow = db
      .select()
      .from(appSettings)
      .where(eq(appSettings.key, 'ignored_entries_meta'))
      .get();
    expect(JSON.parse(metaRow?.value ?? '{}')).toEqual({});
    const remainingTrades = db
      .select()
      .from(tradeOrders)
      .where(eq(tradeOrders.id, 'ord-ignored-restore-1'))
      .all();
    expect(remainingTrades).toHaveLength(0);

    // Also confirm clearAllIgnoredRecycleBinEntries cleans unlinked IGNORED rentals
    db.insert(rentalOrders)
      .values({
        id: 'rent-ignored-clear-1',
        platform: 'UUYP',
        externalLeaseId: 'LEASE-IGNORED-1',
        syncAccountId: 'sub-uuyp-main',
        assetId: null,
        canonicalId: dictItem.canonicalId,
        matchConfidence: 'IGNORED',
        status: 'COMPLETED',
        leaseDays: 8,
        dailyRentCents: 100,
        grossRentCents: 800,
        platformFeeCents: 0,
        netRentCents: 800,
        depositCents: 5000,
        compensationCents: 0,
        startTime: nowSec - 86400 * 10,
        expectedEndTime: nowSec - 86400 * 2,
        actualReturnTime: nowSec - 86400 * 2,
        createdAt: nowSec - 86400 * 10,
        updatedAt: nowSec - 86400 * 2,
      })
      .run();
    clearAllIgnoredRecycleBinEntries();
    const remainingRentals = db
      .select()
      .from(rentalOrders)
      .where(eq(rentalOrders.id, 'rent-ignored-clear-1'))
      .all();
    expect(remainingRentals).toHaveLength(0);
  });

  it('snapshots and losslessly restores a removed asset with orders, cashflows, purpose, sublease, locked fee, and Steam ID', () => {
    const dictItem = loadFullPortfolioState().dictionary[0];
    const assetId = createManualAsset({
      canonicalId: dictItem.canonicalId,
      purchasePlatform: 'C5',
      purchaseCostCents: 250000,
      purchaseTime: nowSec - 86400 * 30,
      initialStatus: 'IN_INVENTORY',
      holdingPurpose: 'APPRECIATION',
      paintWearRaw: '0.12345678',
      paintSeed: 661,
      notes: '珍藏底仓',
    });
    const db = getDb();
    db.update(assets)
      .set({ currentSteamAssetId: 'steam-99887766' })
      .where(eq(assets.id, assetId))
      .run();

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
      depositCents: 250000,
      startTime: nowSec - 86400 * 15,
    });
    updateRentalOrderFee({ rentalId: leaseId, platformFeeCents: 100, nowSec });

    const beforeCount = loadFullPortfolioState().assets.length;
    deleteAssetFromLedger(assetId, '自用移出账本');

    expect(loadFullPortfolioState().assets.length).toBe(beforeCount - 1);
    expect(getIgnoredSteamAssetIds().has('steam-99887766')).toBe(true);

    const bin = getIgnoredRecycleBinEntries();
    // Single consolidated ASSET row (child orders and Steam ID suppressed)
    expect(bin).toHaveLength(1);
    expect(bin[0]).toMatchObject({
      kind: 'ASSET',
      category: 'ASSET',
      hasSnapshot: true,
      reason: '自用移出账本',
      linkedTradeCount: 1,
      linkedRentalCount: 1,
      amountCents: 250000,
    });

    restoreIgnoredRecycleBinEntry(bin[0]);

    expect(getIgnoredRecycleBinEntries()).toHaveLength(0);
    expect(getIgnoredSteamAssetIds().has('steam-99887766')).toBe(false);
    expect(getIgnoredExternalOrderKeys().size).toBe(0);

    const after = loadFullPortfolioState();
    const restoredAsset = after.assets.find((a) => a.id === assetId);
    expect(restoredAsset).toBeDefined();
    expect(restoredAsset).toMatchObject({
      holdingPurpose: 'APPRECIATION',
      purchaseCostCents: 250000,
      currentSteamAssetId: 'steam-99887766',
      paintSeed: 661,
      notes: '珍藏底仓',
    });
    const restoredRental = after.rentalOrders.find((r) => r.id === leaseId);
    expect(restoredRental).toMatchObject({
      isSubleased: true,
      platformFeeCents: 100,
      subleaseRewardCents: 50,
      netRentCents: 850,
    });
    expect(getLockedRentalFeeIds().has(leaseId)).toBe(true);
    expect(after.cashflows.filter((c) => c.assetId === assetId)).toHaveLength(2);
  });

  it('restores a removed asset safely even if another holding now uses the same fingerprintHash', () => {
    const dictItem = loadFullPortfolioState().dictionary[0];
    const assetA = createManualAsset({
      canonicalId: dictItem.canonicalId,
      purchasePlatform: 'BUFF',
      purchaseCostCents: 100000,
      purchaseTime: nowSec - 86400 * 20,
      initialStatus: 'IN_INVENTORY',
      paintWearRaw: '0.09123456789',
      paintSeed: 321,
    });
    deleteAssetFromLedger(assetA);

    // Re-create another holding with the exact same high-precision fingerprint
    const assetB = createManualAsset({
      canonicalId: dictItem.canonicalId,
      purchasePlatform: 'BUFF',
      purchaseCostCents: 105000,
      purchaseTime: nowSec - 86400 * 2,
      initialStatus: 'IN_INVENTORY',
      paintWearRaw: '0.09123456789',
      paintSeed: 321,
    });

    const [entry] = getIgnoredRecycleBinEntries();
    expect(entry?.kind).toBe('ASSET');
    restoreIgnoredRecycleBinEntry(entry);

    const state = loadFullPortfolioState();
    const restoredA = state.assets.find((a) => a.id === assetA);
    const existingB = state.assets.find((a) => a.id === assetB);
    expect(restoredA).toBeDefined();
    expect(restoredA?.fingerprintHash).toBeNull();
    expect(existingB).toBeDefined();
    expect(existingB?.fingerprintHash).not.toBeNull();
  });

  it('clears saved asset snapshots without touching active holdings', () => {
    const dictItem = loadFullPortfolioState().dictionary[0];
    const assetId = createManualAsset({
      canonicalId: dictItem.canonicalId,
      purchasePlatform: 'UUYP',
      purchaseCostCents: 80000,
      purchaseTime: nowSec - 86400 * 5,
      initialStatus: 'IN_INVENTORY',
    });
    const activeCountBeforeClear = loadFullPortfolioState().assets.length - 1;
    deleteAssetFromLedger(assetId);
    expect(getIgnoredRecycleBinEntries()).toHaveLength(1);

    clearAllIgnoredRecycleBinEntries();
    expect(getIgnoredRecycleBinEntries()).toHaveLength(0);
    expect(loadFullPortfolioState().assets.length).toBe(activeCountBeforeClear);
  });
});
