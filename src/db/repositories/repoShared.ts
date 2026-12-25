import { eq } from 'drizzle-orm';
import { ensureDatabaseInitialized, getDb, getSqliteDb } from '@/db/client';
import { appSettings, itemDictionary } from '@/db/schema';
import type { TradingPlatformCode } from '@/types/domain';

export const DAY = 86400;

export function genId(prefix: string): string {
  const randomUuid = globalThis.crypto?.randomUUID?.();
  if (randomUuid) {
    return `${prefix}-${randomUuid}`;
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export function parseSettingJson<T>(raw: string | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function loadAppSetting(key: string): string | null {
  ensureDatabaseInitialized();
  const row = getDb()
    .select({ value: appSettings.value })
    .from(appSettings)
    .where(eq(appSettings.key, key))
    .get();
  return row?.value ?? null;
}

export function saveAppSetting(key: string, value: string): void {
  ensureDatabaseInitialized();
  const db = getDb();
  const nowSec = Math.floor(Date.now() / 1000);
  db.insert(appSettings)
    .values({ key, value, updatedAt: nowSec })
    .onConflictDoUpdate({
      target: appSettings.key,
      set: { value, updatedAt: nowSec },
    })
    .run();
}

export function runInSyncTransaction<T>(fn: () => T): T {
  ensureDatabaseInitialized();
  const sqliteDb = getSqliteDb();
  let result!: T;
  sqliteDb.withTransactionSync(() => {
    result = fn();
  });
  return result;
}

export function isTradingPlatform(platform: string): platform is TradingPlatformCode {
  return platform === 'BUFF' || platform === 'UUYP' || platform === 'C5' || platform === 'ECO';
}

export function getSteamImportNewItemsSetting(): boolean {
  ensureDatabaseInitialized();
  const db = getDb();
  const row = db
    .select()
    .from(appSettings)
    .where(eq(appSettings.key, 'steam_import_new_items'))
    .get();
  return row?.value === 'true';
}

export function lookupDictDisplayName(canonicalId: string | null | undefined): string | null {
  if (!canonicalId) return null;
  const row = getDb()
    .select({ cnName: itemDictionary.cnName, marketHashName: itemDictionary.marketHashName })
    .from(itemDictionary)
    .where(eq(itemDictionary.canonicalId, canonicalId))
    .get();
  return row ? (row.cnName || row.marketHashName || canonicalId) : canonicalId;
}

export function getLockedRentalFeeIds(): Set<string> {
  ensureDatabaseInitialized();
  const row = getDb().select().from(appSettings)
    .where(eq(appSettings.key, 'fee_locked_rental_ids')).get();
  return new Set(parseSettingJson<string[]>(row?.value, []));
}

export function getLockedTradeFeeIds(): Set<string> {
  ensureDatabaseInitialized();
  const row = getDb().select().from(appSettings)
    .where(eq(appSettings.key, 'fee_locked_trade_ids')).get();
  return new Set(parseSettingJson<string[]>(row?.value, []));
}

/**
 * Resolves a fingerprint hash that will not violate the partial UNIQUE index
 * `idx_assets_fingerprint` (active non-SETTLED assets).
 */
export function resolveSafeFingerprintHash(
  candidateHash: string | null | undefined,
  excludeAssetId?: string,
): string | null {
  if (!candidateHash) return null;
  const sqliteDb = getSqliteDb();
  const clash = excludeAssetId
    ? sqliteDb.getFirstSync<{ id: string }>(
        `SELECT id FROM assets
         WHERE fingerprint_hash = ? AND status != 'SETTLED' AND id != ?
         LIMIT 1`,
        [candidateHash, excludeAssetId],
      )
    : sqliteDb.getFirstSync<{ id: string }>(
        `SELECT id FROM assets
         WHERE fingerprint_hash = ? AND status != 'SETTLED'
         LIMIT 1`,
        [candidateHash],
      );
  return clash ? null : candidateHash;
}

/**
 * Closes any still-ACTIVE / RETURNING rentals on an asset when it settles,
 * keeping rental lifecycle state consistent with SETTLED holdings.
 */
export function closeActiveRentalsOnSettlementInTx(
  assetId: string,
  settledTime: number,
  nowSec: number,
): void {
  const sqliteDb = getSqliteDb();
  sqliteDb.runSync(
    `UPDATE rental_orders
     SET status = 'COMPLETED',
         actual_return_time = COALESCE(actual_return_time, ?),
         cooldown_end_time = NULL,
         updated_at = ?
     WHERE asset_id = ? AND status IN ('ACTIVE', 'RETURNING')`,
    [settledTime, nowSec, assetId],
  );
}

/**
 * Unbinds IGNORED trade/rental order foreign keys before deleting an asset row
 * so `PRAGMA foreign_keys = ON` never fails with SQLITE_CONSTRAINT_FOREIGNKEY.
 */
export function unbindIgnoredOrdersFromAssetInTx(assetId: string): void {
  const sqliteDb = getSqliteDb();
  sqliteDb.runSync(
    `UPDATE trade_orders SET asset_id = NULL WHERE asset_id = ? AND match_confidence = 'IGNORED'`,
    [assetId],
  );
  sqliteDb.runSync(
    `UPDATE rental_orders SET asset_id = NULL WHERE asset_id = ? AND match_confidence = 'IGNORED'`,
    [assetId],
  );
}
