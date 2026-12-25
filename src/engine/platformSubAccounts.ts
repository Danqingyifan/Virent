import { eq } from 'drizzle-orm';
import { ensureDatabaseInitialized, getDb } from '@/db/client';
import { appSettings } from '@/db/schema';
import {
  saveAppSetting,
  updatePlatformWalletBalance,
} from '@/db/repositories/portfolioRepo';
import { TradingPlatformCode } from '@/types/domain';

export interface PlatformSubAccount {
  id: string;
  platform: TradingPlatformCode;
  label: string;
  /** Legacy field kept optional for backwards compatibility with persisted records; native Multi-Profile replaces incognito mode. */
  useIncognito?: boolean;
  availableBalanceCents: number;
  pendingRentCents: number;
  frozenBalanceCents: number;
  lastSyncedAt: number | null;
  walletFetchedAt?: number;
}

const SETTINGS_KEY = 'platform_sub_accounts_v1';
const TRADING_PLATFORMS: TradingPlatformCode[] = ['BUFF', 'UUYP', 'C5', 'ECO'];

export function loadPlatformSubAccounts(): PlatformSubAccount[] {
  ensureDatabaseInitialized();
  const db = getDb();
  const row = db
    .select()
    .from(appSettings)
    .where(eq(appSettings.key, SETTINGS_KEY))
    .get();

  let list: PlatformSubAccount[] = [];
  if (row?.value) {
    try {
      const parsed = JSON.parse(row.value) as unknown;
      if (Array.isArray(parsed)) {
        list = parsed.filter(
          (x): x is PlatformSubAccount =>
            Boolean(x) &&
            typeof x === 'object' &&
            typeof (x as PlatformSubAccount).id === 'string' &&
            TRADING_PLATFORMS.includes((x as PlatformSubAccount).platform),
        );
      }
    } catch {
      list = [];
    }
  }

  return list;
}

export function savePlatformSubAccounts(list: PlatformSubAccount[]): void {
  saveAppSetting(SETTINGS_KEY, JSON.stringify(list));
}

/**
 * Recomputes the aggregate wallet balance for a platform across all its sub-accounts
 * and writes the sum to `platform_accounts` so Dashboard, XIRR, and Widgets stay exact.
 */
export function rollupPlatformWalletFromSubAccounts(
  platform: TradingPlatformCode,
  allSubAccounts: PlatformSubAccount[],
): void {
  const subs = allSubAccounts.filter((s) => s.platform === platform);
  const availableBalanceCents = subs.reduce(
    (sum, s) => sum + Math.max(0, s.availableBalanceCents),
    0,
  );
  const pendingRentCents = subs.reduce(
    (sum, s) => sum + Math.max(0, s.pendingRentCents),
    0,
  );
  const frozenBalanceCents = subs.reduce(
    (sum, s) => sum + Math.max(0, s.frozenBalanceCents),
    0,
  );

  updatePlatformWalletBalance({
    platform,
    availableBalanceCents,
    pendingRentCents,
    frozenBalanceCents,
  });
}

export function addPlatformSubAccount(
  platform: TradingPlatformCode,
  label: string,
  _legacyIncognito = false,
): PlatformSubAccount {
  const cleanLabel = label.trim();
  if (!cleanLabel) {
    throw new Error('请输入账号备注名（如：尾号8812 / 账号 2）');
  }
  const list = loadPlatformSubAccounts();
  const entry: PlatformSubAccount = {
    id: `acct-${platform.toLowerCase()}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
    platform,
    label: cleanLabel,
    useIncognito: false,
    availableBalanceCents: 0,
    pendingRentCents: 0,
    frozenBalanceCents: 0,
    lastSyncedAt: null,
  };
  const next = [...list, entry];
  savePlatformSubAccounts(next);
  return entry;
}

export function renamePlatformSubAccount(
  subAccountId: string,
  label: string,
): PlatformSubAccount {
  const cleanLabel = label.trim();
  if (!cleanLabel) {
    throw new Error('请输入账号备注名（如：尾号8812 / 账号 2）');
  }
  const list = loadPlatformSubAccounts();
  let updated: PlatformSubAccount | null = null;
  const next = list.map((s) => {
    if (s.id !== subAccountId) return s;
    updated = { ...s, label: cleanLabel };
    return updated;
  });
  if (!updated) {
    throw new Error('未找到对应的平台账号');
  }
  savePlatformSubAccounts(next);
  return updated;
}

export function removePlatformSubAccount(
  subAccountId: string,
): PlatformSubAccount | null {
  const list = loadPlatformSubAccounts();
  const target = list.find((s) => s.id === subAccountId);
  if (!target) return null;

  const next = list.filter((s) => s.id !== subAccountId);
  savePlatformSubAccounts(next);
  rollupPlatformWalletFromSubAccounts(target.platform, next);
  return target;
}

export function updateSubAccountWalletAndRollup(params: {
  subAccountId: string;
  availableBalanceCents: number;
  pendingRentCents: number;
  frozenBalanceCents: number;
  syncedAt?: number;
  fetchedAt?: number;
}): void {
  const list = loadPlatformSubAccounts();
  let targetPlatform: TradingPlatformCode | null = null;
  const next = list.map((s) => {
    if (s.id !== params.subAccountId) return s;
    if (params.fetchedAt !== undefined && params.fetchedAt < (s.walletFetchedAt ?? 0)) return s;
    targetPlatform = s.platform;
    return {
      ...s,
      availableBalanceCents: Math.max(0, Math.round(params.availableBalanceCents)),
      pendingRentCents: Math.max(0, Math.round(params.pendingRentCents)),
      frozenBalanceCents: Math.max(0, Math.round(params.frozenBalanceCents)),
      lastSyncedAt: params.syncedAt === undefined ? s.lastSyncedAt : Math.max(s.lastSyncedAt ?? 0, params.syncedAt),
      walletFetchedAt: params.fetchedAt ?? s.walletFetchedAt,
    };
  });

  if (!targetPlatform) return;
  savePlatformSubAccounts(next);
  rollupPlatformWalletFromSubAccounts(targetPlatform, next);
}

export function touchSubAccountSynced(
  subAccountId: string,
  syncedAt = Math.floor(Date.now() / 1000),
): void {
  const list = loadPlatformSubAccounts();
  let changed = false;
  const next = list.map((s) => {
    if (s.id !== subAccountId) return s;
    if ((s.lastSyncedAt ?? 0) >= syncedAt) return s;
    changed = true;
    return { ...s, lastSyncedAt: syncedAt };
  });
  if (changed) {
    savePlatformSubAccounts(next);
  }
}

const ORPHAN_PROFILE_RE = /^virent_(acct-(buff|uuyp|c5|eco)-[a-zA-Z0-9_-]+)$/;

/**
 * Re-links native Android WebView Multi-Profile sessions into `platform_sub_accounts_v1`
 * if an earlier ledger wipe dropped their metadata while cookies survived on disk.
 */
export function recoverOrphanedWebViewProfiles(
  profileNames: readonly string[],
): PlatformSubAccount[] {
  const list = loadPlatformSubAccounts();
  const existingIds = new Set(list.map((s) => s.id));
  let changed = false;

  for (const rawName of profileNames) {
    const match = ORPHAN_PROFILE_RE.exec(rawName.trim());
    if (!match) continue;
    const accountId = match[1];
    if (existingIds.has(accountId)) continue;
    const platform = match[2].toUpperCase() as TradingPlatformCode;
    const count = list.filter((s) => s.platform === platform).length;
    list.push({
      id: accountId,
      platform,
      label: `账号 ${count + 1}`,
      useIncognito: false,
      availableBalanceCents: 0,
      pendingRentCents: 0,
      frozenBalanceCents: 0,
      lastSyncedAt: null,
    });
    existingIds.add(accountId);
    changed = true;
  }

  if (changed) {
    savePlatformSubAccounts(list);
  }
  return list;
}
