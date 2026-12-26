import type { SQLiteDatabase } from 'expo-sqlite';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  __resetTestMemoryDatabase,
  testSqliteAdapter,
} from '@/db/__tests__/mockExpoSqlite';
import { resetDatabaseInitFlagForTests } from '@/db/client';
import { runDatabaseMigrations } from '@/db/migrations';
import {
  batchDeleteAssetsFromLedger,
  batchUpdateAssetHoldingPurpose,
  createManualAsset,
  getIgnoredRecycleBinEntries,
  loadFullPortfolioState,
  updateAssetHoldingPurpose,
  upsertDictionaryEntryIfMissing,
} from '@/db/repositories/portfolioRepo';
import {
  buildSanitizedBackupPayload,
  exportEncryptedBackupJson,
  restoreEncryptedBackupJson,
} from '@/engine/backupService';
import { encryptBackupPayload } from '@/engine/backupCrypto';
import {
  computePortfolioSummary,
  DEFAULT_FEE_CONFIG,
} from '@/engine/finance';
import { getAssetHoldingPurpose } from '@/types/domain';

const DAY = 86400;
const NOW = 1_750_000_000;

describe('Asset Holding Purpose classification (RENTAL / APPRECIATION / PERSONAL)', () => {
  beforeEach(() => {
    __resetTestMemoryDatabase();
    resetDatabaseInitFlagForTests();
  });

  it('defaults newly created assets to APPRECIATION (Holding) and persists single & batch updates', () => {
    const canonId = upsertDictionaryEntryIfMissing({
      canonicalId: 'ak47-test-mw',
      marketHashName: 'AK-47 | Test (Minimal Wear)',
      cnName: 'AK-47 | 测试 (略有磨损)',
      weaponType: 'RIFLE',
      exterior: 'MW',
      iconUrl: null,
    });

    const a1 = createManualAsset({
      canonicalId: canonId,
      purchasePlatform: 'BUFF',
      purchaseCostCents: 100000,
      purchaseTime: NOW - 30 * DAY,
      initialStatus: 'IN_INVENTORY',
    });
    const a2 = createManualAsset({
      canonicalId: canonId,
      purchasePlatform: 'UUYP',
      purchaseCostCents: 120000,
      purchaseTime: NOW - 25 * DAY,
      initialStatus: 'IN_INVENTORY',
      holdingPurpose: 'RENTAL',
    });
    const a3 = createManualAsset({
      canonicalId: canonId,
      purchasePlatform: 'C5',
      purchaseCostCents: 90000,
      purchaseTime: NOW - 20 * DAY,
      initialStatus: 'IN_INVENTORY',
    });

    let state = loadFullPortfolioState();
    const byId = new Map(state.assets.map((a) => [a.id, a]));
    expect(getAssetHoldingPurpose(byId.get(a1)!)).toBe('APPRECIATION');
    expect(getAssetHoldingPurpose(byId.get(a2)!)).toBe('RENTAL');
    expect(getAssetHoldingPurpose(byId.get(a3)!)).toBe('APPRECIATION');

    updateAssetHoldingPurpose(a1, 'RENTAL');
    const updatedCount = batchUpdateAssetHoldingPurpose([a2, a3], 'RENTAL');
    expect(updatedCount).toBe(2);

    state = loadFullPortfolioState();
    for (const id of [a1, a2, a3]) {
      const hit = state.assets.find((a) => a.id === id);
      expect(hit?.holdingPurpose).toBe('RENTAL');
    }

    batchUpdateAssetHoldingPurpose([a1, a3], 'APPRECIATION');
    state = loadFullPortfolioState();
    expect(state.assets.find((a) => a.id === a1)?.holdingPurpose).toBe('APPRECIATION');
    expect(state.assets.find((a) => a.id === a2)?.holdingPurpose).toBe('RENTAL');
    expect(state.assets.find((a) => a.id === a3)?.holdingPurpose).toBe('APPRECIATION');
  });

  it('migrates a simulated v2 assets table without holding_purpose cleanly and preserves rows', () => {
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
      INSERT INTO item_dictionary (canonical_id, market_hash_name, cn_name, weapon_type, updated_at)
      VALUES ('canon-v2', 'AK-47 | Slate (Field-Tested)', 'AK-47 | 板岩 (久经沙场)', 'RIFLE', ${NOW});
      INSERT INTO assets (id, canonical_id, status, cost_source, purchase_time, purchase_cost_cents, created_at, updated_at)
      VALUES ('asset-v2-1', 'canon-v2', 'IN_INVENTORY', 'MANUAL', ${NOW - 10 * DAY}, 5000, ${NOW}, ${NOW});
      PRAGMA user_version = 2;
    `);

    runDatabaseMigrations(sqlite);

    const ver = sqlite.getFirstSync<{ user_version: number }>('PRAGMA user_version;');
    expect(ver?.user_version).toBe(7);

    const row = sqlite.getFirstSync<{ id: string; holding_purpose: string }>(
      "SELECT id, holding_purpose FROM assets WHERE id = 'asset-v2-1';",
    );
    expect(row).toEqual({ id: 'asset-v2-1', holding_purpose: 'APPRECIATION' });
  });

  it('records personal-use removal reason in Recycle Bin and deletes the asset', () => {
    const canonId = upsertDictionaryEntryIfMissing({
      canonicalId: 'knife-personal',
      marketHashName: '★ Karambit | Doppler (Factory New)',
      cnName: '★ 爪子刀 | 多普勒 (崭新出厂)',
      weaponType: 'KNIFE',
      exterior: 'FN',
      iconUrl: null,
    });
    const assetId = createManualAsset({
      canonicalId: canonId,
      purchasePlatform: 'BUFF',
      purchaseCostCents: 900000,
      purchaseTime: NOW - 15 * DAY,
      initialStatus: 'IN_INVENTORY',
    });

    const removed = batchDeleteAssetsFromLedger([assetId], '自用移出账本');
    expect(removed).toBe(1);

    const state = loadFullPortfolioState();
    expect(state.assets.find((a) => a.id === assetId)).toBeUndefined();

    const entries = getIgnoredRecycleBinEntries();
    expect(entries.length).toBeGreaterThanOrEqual(1);
    expect(entries.some((e) => e.reason === '自用移出账本')).toBe(true);
  });

  it('excludes APPRECIATION items from rental topPerformers and idle/low-APR alerts unless total PnL is negative', () => {
    const base = {
      canonicalId: 'ak47-test',
      fingerprintHash: null,
      paintWearRaw: null,
      paintWear: null,
      paintSeed: null,
      phaseTag: null,
      stickersJson: null,
      currentSteamAssetId: null,
      status: 'IN_INVENTORY' as const,
      costSource: 'MANUAL' as const,
      purchasePlatform: 'BUFF' as const,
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
      updatedAt: NOW - 30 * DAY,
    };

    const rentalAsset = {
      ...base,
      id: 'rental-1',
      holdingPurpose: 'RENTAL' as const,
    };
    const holdProfitAsset = {
      ...base,
      id: 'hold-profit',
      canonicalId: 'ak47-hold-profit',
      holdingPurpose: 'APPRECIATION' as const,
    };
    const holdLossAsset = {
      ...base,
      id: 'hold-loss',
      canonicalId: 'ak47-hold-loss',
      holdingPurpose: 'APPRECIATION' as const,
    };

    const quotes = {
      'ak47-test': {
        canonicalId: 'ak47-test',
        primaryPlatform: 'BUFF' as const,
        sellFloorCents: 105000,
        buyBidCents: 100000,
        platformPrices: {},
        providerSource: 'STEAMDT' as const,
        fetchedAt: NOW,
      },
      'ak47-hold-profit': {
        canonicalId: 'ak47-hold-profit',
        primaryPlatform: 'BUFF' as const,
        sellFloorCents: 130000,
        buyBidCents: 120000,
        platformPrices: {},
        providerSource: 'STEAMDT' as const,
        fetchedAt: NOW,
      },
      'ak47-hold-loss': {
        canonicalId: 'ak47-hold-loss',
        primaryPlatform: 'BUFF' as const,
        sellFloorCents: 80000,
        buyBidCents: 75000,
        platformPrices: {},
        providerSource: 'STEAMDT' as const,
        fetchedAt: NOW,
      },
    };

    const summary = computePortfolioSummary(
      [rentalAsset, holdProfitAsset, holdLossAsset],
      {},
      quotes,
      [],
      DEFAULT_FEE_CONFIG,
      NOW,
    );

    expect(summary.topPerformers.map((m) => m.assetId)).toEqual(['rental-1']);
    expect(summary.lowEfficiencyAlerts.map((m) => m.assetId)).toContain('rental-1');
    expect(summary.lowEfficiencyAlerts.map((m) => m.assetId)).toContain('hold-loss');
    expect(summary.lowEfficiencyAlerts.map((m) => m.assetId)).not.toContain('hold-profit');
  });

  it('restores legacy pre-v3 backup payloads without holdingPurpose defaulting to APPRECIATION', () => {
    const canonId = upsertDictionaryEntryIfMissing({
      canonicalId: 'm4-legacy',
      marketHashName: 'M4A4 | Asiimov (Field-Tested)',
      cnName: 'M4A4 | 二西莫夫 (久经沙场)',
      weaponType: 'RIFLE',
      exterior: 'FT',
      iconUrl: null,
    });
    const assetId = createManualAsset({
      canonicalId: canonId,
      purchasePlatform: 'BUFF',
      purchaseCostCents: 150000,
      purchaseTime: NOW - 10 * DAY,
      initialStatus: 'IN_INVENTORY',
    });

    const payload = buildSanitizedBackupPayload();
    // Simulate a pre-v3 backup payload lacking holdingPurpose
    const legacyPayload = {
      ...payload,
      tables: {
        ...payload.tables,
        assets: payload.tables.assets.map((row) => {
          const copy = { ...row } as Partial<typeof row>;
          delete copy.holdingPurpose;
          return copy;
        }),
      },
    };
    const passphrase = 'test-passphrase-123';
    const rawJson = JSON.stringify(
      encryptBackupPayload(JSON.stringify(legacyPayload), passphrase),
    );
    // Also verify standard export still works roundtrip
    expect(exportEncryptedBackupJson(passphrase).length).toBeGreaterThan(20);

    const report = restoreEncryptedBackupJson(rawJson, passphrase);
    expect(report.assetsRestored).toBe(1);

    const restored = loadFullPortfolioState().assets.find((a) => a.id === assetId);
    expect(restored?.holdingPurpose).toBe('APPRECIATION');
  });
});
