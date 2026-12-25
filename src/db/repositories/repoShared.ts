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
