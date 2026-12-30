import { eq } from 'drizzle-orm';
import type { WalletBalanceDTO } from '@/adapters/platforms/types';
import {
  loadAllItemIntradayPrices,
  loadAllItemPriceHistory,
  recordLiveDailyHistoryPoints,
  recordLiveIntradayBatchPoints,
  type ItemIntradayPricePoint,
  type ItemPriceHistoryPoint,
} from '@/db/repositories/priceHistoryRepo';
import { ensureDatabaseInitialized, getDb, getSqliteDb } from '@/db/client';
import {
  appSettings,
  assets,
  cashflowLedger,
  itemDictionary,
  platformAccounts,
  portfolioDailyNav,
  priceSnapshots,
  rentalOrders,
  tradeOrders,
} from '@/db/schema';
import { DEFAULT_FEE_CONFIG } from '@/engine/platformFees';
import {
  sanitizeDisplayCurrency,
  sanitizeUsdCnyRate,
} from '@/engine/finance/formatters';
import { sanitizePaintSeed, sanitizePaintWear } from '@/engine/fingerprint';
import { compatibleItemNames } from '@/engine/itemIdentity';
import { sha256Hex } from '@/infra/crypto/sha256';
import {
  LANGUAGE_SETTING_KEY,
  readAppLanguage,
  type AppLanguage,
} from '@/i18n/language';
import {
  readThemePreference,
  THEME_SETTING_KEY,
  type ThemePreference,
} from '@/theme/themePreference';
import type {
  AssetRecord,
  AssetStatus,
  CashflowRecord,
  DisplayCurrency,
  FeeConfig,
  ItemDictionaryRecord,
  PlatformAccountRecord,
  PlatformCode,
  PlatformPriceQuote,
  PortfolioDailyNavRecord,
  PriceSnapshotRecord,
  RentalOrderRecord,
  RentalStatus,
  SettledType,
  SteamAccountEntry,
  TradeOrderRecord,
  TradingPlatformCode,
  ValuationPlatform,
  WithdrawalRecord,
} from '@/types/domain';
import { isValveIconUrl } from '@/adapters/steam/valveCatalogNames';
import {
  genId,
  parseSettingJson,
  saveAppSetting,
} from '@/db/repositories/repoShared';

export interface FullPortfolioSnapshot {
  dictionary: ItemDictionaryRecord[];
  accounts: PlatformAccountRecord[];
  assets: AssetRecord[];
  tradeOrders: TradeOrderRecord[];
  rentalOrders: RentalOrderRecord[];
  cashflows: CashflowRecord[];
  prices: Record<string, PriceSnapshotRecord>;
  dailyNavs: PortfolioDailyNavRecord[];
  itemPriceHistory: Record<string, ItemPriceHistoryPoint[]>;
  itemIntradayPrices: Record<string, ItemIntradayPricePoint[]>;
  feeConfig: FeeConfig;
  appLanguage: AppLanguage;
  themePreference: ThemePreference;
  displayCurrency: DisplayCurrency;
  usdCnyRate: number;
  usdCnyRateUpdatedAt: number | null;
  primaryValuationPlatform: ValuationPlatform;
  steamAccounts: SteamAccountEntry[];
  withdrawals: WithdrawalRecord[];
  isDemoMode: boolean;
  settingsMap: Map<string, string>;
}

export function loadFullPortfolioState(): FullPortfolioSnapshot {
  ensureDatabaseInitialized();
  const db = getDb();

  const dictRows = db.select().from(itemDictionary).all();
  const accRows = db.select().from(platformAccounts).all();
  const assetRows = db.select().from(assets).all();
  const tradeRows = db.select().from(tradeOrders).all();
  const rentalRows = db.select().from(rentalOrders).all();
  const cashflowRows = db.select().from(cashflowLedger).all();
  const priceRows = db.select().from(priceSnapshots).all();
  const navRows = db.select().from(portfolioDailyNav).all();
  const settingRows = db.select().from(appSettings).all();

  const settingsMap = new Map(settingRows.map((s) => [s.key, s.value]));
  const appLanguage = readAppLanguage(settingsMap.get(LANGUAGE_SETTING_KEY));
  const themePreference = readThemePreference(
    settingsMap.get(THEME_SETTING_KEY),
  );
  const displayCurrency = sanitizeDisplayCurrency(
    settingsMap.get('display_currency'),
  );
  const usdCnyRate = sanitizeUsdCnyRate(settingsMap.get('usd_cny_rate'));
  const rawFxUpdatedAt = Number(settingsMap.get('usd_cny_rate_updated_at'));
  const usdCnyRateUpdatedAt =
    Number.isFinite(rawFxUpdatedAt) && rawFxUpdatedAt > 0
      ? Math.floor(rawFxUpdatedAt)
      : null;
  const feeConfig = parseSettingJson<FeeConfig>(
    settingsMap.get('fee_config'),
    DEFAULT_FEE_CONFIG,
  );
  const primaryValuationPlatform = sanitizeValuationPlatform(
    settingsMap.get('primary_valuation_platform'),
  );
  const steamAccounts = parseSettingJson<SteamAccountEntry[]>(
    settingsMap.get('steam_accounts_json'),
    [],
  );
  const withdrawals = parseSettingJson<WithdrawalRecord[]>(
    settingsMap.get('withdrawal_records_json'),
    [],
  ).sort((a, b) => b.withdrawTime - a.withdrawTime);
  const isDemoMode = settingsMap.get('demo_seeded') === 'true';

  const prices: Record<string, PriceSnapshotRecord> = {};
  for (const p of priceRows) {
    const rawPlatformPrices = parseSettingJson<
      Record<string, PlatformPriceQuote | undefined>
    >(p.platformPricesJson, {});
    const platformPrices = stripNonValuationQuotes(rawPlatformPrices);
    if (Object.keys(rawPlatformPrices).length > 0) {
      const picked = selectBestPlatformQuote(
        platformPrices,
        primaryValuationPlatform,
      );
      if (!picked) continue;
      prices[p.canonicalId] = {
        canonicalId: p.canonicalId,
        primaryPlatform: picked.platform,
        sellFloorCents: picked.sellFloorCents,
        buyBidCents: picked.buyBidCents,
        platformPrices,
        providerSource: p.providerSource as PriceSnapshotRecord['providerSource'],
        fetchedAt: p.fetchedAt,
      };
      continue;
    }

    if (
      p.primaryPlatform !== 'BUFF' &&
      p.primaryPlatform !== 'UUYP' &&
      p.primaryPlatform !== 'C5'
    ) {
      continue;
    }

    prices[p.canonicalId] = {
      canonicalId: p.canonicalId,
      primaryPlatform: p.primaryPlatform as ValuationPlatform,
      sellFloorCents: p.sellFloorCents,
      buyBidCents: p.buyBidCents > 0 ? p.buyBidCents : 0,
      platformPrices: {},
      providerSource: p.providerSource as PriceSnapshotRecord['providerSource'],
      fetchedAt: p.fetchedAt,
    };
  }

  return {
    dictionary: dictRows.map((d) => ({
      canonicalId: d.canonicalId,
      marketHashName: d.marketHashName,
      cnName: d.cnName,
      weaponType: d.weaponType as ItemDictionaryRecord['weaponType'],
      exterior: (d.exterior as ItemDictionaryRecord['exterior']) ?? null,
      buffGoodsId: d.buffGoodsId,
      uuypTemplateId: d.uuypTemplateId,
      c5ItemId: d.c5ItemId,
      ecoItemId: d.ecoItemId,
      iconUrl: d.iconUrl,
      updatedAt: d.updatedAt,
    })),
    accounts: accRows.map((a) => ({
      id: a.id,
      platform: a.platform as PlatformCode,
      authMode: a.authMode as PlatformAccountRecord['authMode'],
      secureCredKey: a.secureCredKey,
      displayAccountName: a.displayAccountName,
      isConnected: a.isConnected === 1,
      availableBalanceCents: a.availableBalanceCents,
      frozenBalanceCents: a.frozenBalanceCents,
      pendingRentCents: a.pendingRentCents,
      lastSyncOrderTime: a.lastSyncOrderTime,
      lastSyncedAt: a.lastSyncedAt,
      updatedAt: a.updatedAt,
    })),
    assets: assetRows.map((a) => ({
      id: a.id,
      canonicalId: a.canonicalId,
      fingerprintHash: a.fingerprintHash,
      ...(() => {
        const cleanWear = sanitizePaintWear(a.paintWearRaw ?? a.paintWear);
        const cleanSeed = sanitizePaintSeed(a.paintSeed, cleanWear.num);
        return {
          paintWearRaw: cleanWear.raw,
          paintWear: cleanWear.num,
          paintSeed: cleanSeed,
        };
      })(),
      phaseTag: a.phaseTag,
      stickersJson: a.stickersJson,
      currentSteamAssetId: a.currentSteamAssetId,
      status: a.status as AssetStatus,
      holdingPurpose:
        a.holdingPurpose === 'RENTAL' ? 'RENTAL' : 'APPRECIATION',
      costSource: a.costSource as AssetRecord['costSource'],
      purchasePlatform: (a.purchasePlatform as PlatformCode | null) ?? null,
      purchaseOrderId: a.purchaseOrderId,
      purchaseTime: a.purchaseTime,
      purchaseCostCents: a.purchaseCostCents,
      targetDailyRentCents: a.targetDailyRentCents,
      cooldownUntil: a.cooldownUntil,
      settledType: (a.settledType as SettledType | null) ?? null,
      settledTime: a.settledTime,
      settledNetCents: a.settledNetCents,
      notes: a.notes,
      createdAt: a.createdAt,
      updatedAt: a.updatedAt,
    })),
    tradeOrders: tradeRows.map((t) => ({
      id: t.id,
      platform: t.platform as PlatformCode,
      externalOrderId: t.externalOrderId,
      syncAccountId: t.syncAccountId,
      direction: t.direction as TradeOrderRecord['direction'],
      assetId: t.assetId,
      canonicalId: t.canonicalId,
      matchConfidence: t.matchConfidence as TradeOrderRecord['matchConfidence'],
      grossAmountCents: t.grossAmountCents,
      feeCents: t.feeCents,
      netAmountCents: t.netAmountCents,
      tradeTime: t.tradeTime,
      rawPayloadJson: t.rawPayloadJson,
      createdAt: t.createdAt,
    })),
    rentalOrders: rentalRows.map((r) => ({
      id: r.id,
      platform: r.platform as PlatformCode,
      externalLeaseId: r.externalLeaseId,
      syncAccountId: r.syncAccountId,
      assetId: r.assetId,
      canonicalId: r.canonicalId,
      matchConfidence: r.matchConfidence as RentalOrderRecord['matchConfidence'],
      status: r.status as RentalStatus,
      leaseDays: r.leaseDays,
      dailyRentCents: r.dailyRentCents,
      grossRentCents: r.grossRentCents,
      platformFeeCents: r.platformFeeCents,
      isSubleased: r.isSubleased === 1,
      subleaseRewardCents: r.subleaseRewardCents ?? 0,
      netRentCents: r.netRentCents,
      depositCents: r.depositCents,
      compensationCents: r.compensationCents,
      startTime: r.startTime,
      expectedEndTime: r.expectedEndTime,
      actualReturnTime: r.actualReturnTime,
      cooldownEndTime: r.cooldownEndTime,
      sourceUpdatedAt: r.sourceUpdatedAt,
      rawPayloadJson: r.rawPayloadJson,
      createdAt: r.createdAt,
      updatedAt: r.updatedAt,
    })),
    cashflows: cashflowRows.map((c) => ({
      id: c.id,
      flowTime: c.flowTime,
      flowType: c.flowType as CashflowRecord['flowType'],
      amountCents: c.amountCents,
      assetId: c.assetId,
      refOrderType: c.refOrderType as CashflowRecord['refOrderType'],
      refOrderId: c.refOrderId,
      notes: c.notes,
      createdAt: c.createdAt,
    })),
    prices,
    dailyNavs: navRows.sort((a, b) => a.snapshotDate.localeCompare(b.snapshotDate)),
    itemPriceHistory: loadAllItemPriceHistory(),
    itemIntradayPrices: loadAllItemIntradayPrices(),
    feeConfig,
    appLanguage,
    themePreference,
    displayCurrency,
    usdCnyRate,
    usdCnyRateUpdatedAt,
    primaryValuationPlatform,
    steamAccounts,
    withdrawals,
    isDemoMode,
    settingsMap,
  };
}

export function updatePlatformWalletBalance(params: {
  platform: TradingPlatformCode;
  availableBalanceCents: number;
  pendingRentCents: number;
  frozenBalanceCents: number;
}): void {
  ensureDatabaseInitialized();
  const sqliteDb = getSqliteDb();
  const nowSec = Math.floor(Date.now() / 1000);
  sqliteDb.runSync(
    `UPDATE platform_accounts
     SET available_balance_cents = ?,
         pending_rent_cents = ?,
         frozen_balance_cents = ?,
         is_connected = 1,
         last_synced_at = ?,
         updated_at = ?
     WHERE id = ?`,
    [
      Math.max(0, params.availableBalanceCents),
      Math.max(0, params.pendingRentCents),
      Math.max(0, params.frozenBalanceCents),
      nowSec,
      nowSec,
      params.platform,
    ],
  );
}

export function recordTodayNavSnapshot(snapshot: Omit<PortfolioDailyNavRecord, 'createdAt'>): void {
  ensureDatabaseInitialized();
  const db = getDb();
  const nowSec = Math.floor(Date.now() / 1000);
  db.insert(portfolioDailyNav)
    .values({ ...snapshot, createdAt: nowSec })
    .onConflictDoUpdate({
      target: portfolioDailyNav.snapshotDate,
      set: {
        cashTotalCents: snapshot.cashTotalCents,
        inInventoryValCents: snapshot.inInventoryValCents,
        rentingValCents: snapshot.rentingValCents,
        cooldownValCents: snapshot.cooldownValCents,
        totalCostCents: snapshot.totalCostCents,
        cumNetRentCents: snapshot.cumNetRentCents,
        navFloorCents: snapshot.navFloorCents,
        navLiquidationCents: snapshot.navLiquidationCents,
        createdAt: nowSec,
      },
    })
    .run();
}

function isValuationPlatform(raw: string | undefined): raw is ValuationPlatform {
  return raw === 'BUFF' || raw === 'UUYP' || raw === 'C5';
}

function sanitizeValuationPlatform(raw: string | undefined): ValuationPlatform {
  return raw === 'UUYP' || raw === 'C5' ? raw : 'BUFF';
}

function stripNonValuationQuotes(
  raw: Record<string, PlatformPriceQuote | undefined>,
): Partial<Record<ValuationPlatform, PlatformPriceQuote>> {
  const cleaned: Partial<Record<ValuationPlatform, PlatformPriceQuote>> = {};
  for (const key of ['BUFF', 'UUYP', 'C5'] as const) {
    const q = raw[key];
    if (q) {
      cleaned[key] = q;
    }
  }
  return cleaned;
}

export function selectBestPlatformQuote(
  quotes: Partial<Record<ValuationPlatform, PlatformPriceQuote>>,
  primaryPlatform: ValuationPlatform,
): { platform: ValuationPlatform; sellFloorCents: number; buyBidCents: number } | null {
  const order: ValuationPlatform[] = [
    primaryPlatform,
    'BUFF',
    'UUYP',
    'C5',
  ];
  const seen = new Set<ValuationPlatform>();
  for (const p of order) {
    if (!isValuationPlatform(p) || seen.has(p)) continue;
    seen.add(p);
    const q = quotes[p];
    if (!q) continue;
    const floor = q.sellFloorCents;
    if (floor && floor > 0) {
      return { platform: p, sellFloorCents: floor, buyBidCents: 0 };
    }
  }
  return null;
}

export function upsertPriceSnapshots(
  entries: {
    canonicalId: string;
    quotes: Partial<Record<ValuationPlatform, PlatformPriceQuote>>;
    fetchedAt: number;
  }[],
  primaryPlatform: ValuationPlatform,
  providerSource: 'STEAMDT' | 'CSQAQ' | 'CLOUD_GATEWAY' | 'MANUAL',
): number {
  ensureDatabaseInitialized();
  const db = getDb();
  const sqliteDb = getSqliteDb();
  let updated = 0;
  const intradayBatch: {
    canonicalId: string;
    sellFloorCents: number;
    fetchedAt: number;
  }[] = [];

  sqliteDb.withTransactionSync(() => {
    for (const entry of entries) {
      const cleanedQuotes = stripNonValuationQuotes(
        entry.quotes as Record<string, PlatformPriceQuote | undefined>,
      );
      const picked = selectBestPlatformQuote(cleanedQuotes, primaryPlatform);
      if (!picked) {
        sqliteDb.runSync(
          `DELETE FROM price_snapshots WHERE canonical_id = ? AND primary_platform = 'STEAM'`,
          [entry.canonicalId],
        );
        continue;
      }

      const serializedQuotes = JSON.stringify(cleanedQuotes);
      db.insert(priceSnapshots)
        .values({
          canonicalId: entry.canonicalId,
          primaryPlatform: picked.platform,
          sellFloorCents: picked.sellFloorCents,
          buyBidCents: picked.buyBidCents,
          platformPricesJson: serializedQuotes,
          providerSource,
          fetchedAt: entry.fetchedAt,
        })
        .onConflictDoUpdate({
          target: priceSnapshots.canonicalId,
          set: {
            primaryPlatform: picked.platform,
            sellFloorCents: picked.sellFloorCents,
            buyBidCents: picked.buyBidCents,
            platformPricesJson: serializedQuotes,
            providerSource,
            fetchedAt: entry.fetchedAt,
          },
        })
        .run();
      updated += 1;
      if (providerSource !== 'MANUAL' && picked.sellFloorCents > 0) {
        intradayBatch.push({
          canonicalId: entry.canonicalId,
          sellFloorCents: picked.sellFloorCents,
          fetchedAt: entry.fetchedAt,
        });
      }
    }
  });

  if (intradayBatch.length > 0 && providerSource !== 'MANUAL') {
    try {
      recordLiveIntradayBatchPoints(intradayBatch, providerSource);
    } catch {
      // Non-fatal: live snapshot persistence already succeeded
    }
    try {
      recordLiveDailyHistoryPoints(intradayBatch);
    } catch {
      // Non-fatal: live snapshot persistence already succeeded
    }
  }

  return updated;
}

export function recalculatePrimarySnapshotPlatform(
  primaryPlatform: ValuationPlatform,
): void {
  ensureDatabaseInitialized();
  const db = getDb();
  const sqliteDb = getSqliteDb();
  const rows = db.select().from(priceSnapshots).all();

  sqliteDb.withTransactionSync(() => {
    for (const row of rows) {
      const rawQuotes = parseSettingJson<
        Record<string, PlatformPriceQuote | undefined>
      >(row.platformPricesJson, {});
      const quotes = stripNonValuationQuotes(rawQuotes);
      const picked = selectBestPlatformQuote(quotes, primaryPlatform);
      if (!picked) {
        db.delete(priceSnapshots)
          .where(eq(priceSnapshots.canonicalId, row.canonicalId))
          .run();
        continue;
      }

      db.update(priceSnapshots)
        .set({
          primaryPlatform: picked.platform,
          sellFloorCents: picked.sellFloorCents,
          buyBidCents: picked.buyBidCents,
          platformPricesJson: JSON.stringify(quotes),
        })
        .where(eq(priceSnapshots.canonicalId, row.canonicalId))
        .run();
    }
  });
}

export function upsertDictionaryEntryIfMissing(entry: {
  canonicalId: string;
  marketHashName: string;
  cnName: string;
  weaponType: ItemDictionaryRecord['weaponType'];
  exterior: ItemDictionaryRecord['exterior'];
  iconUrl: string | null;
}): string {
  ensureDatabaseInitialized();
  const db = getDb();
  const nowSec = Math.floor(Date.now() / 1000);

  const existing = db
    .select()
    .from(itemDictionary)
    .where(eq(itemDictionary.marketHashName, entry.marketHashName))
    .get();
  if (existing) {
    if (!isValveIconUrl(existing.iconUrl) && isValveIconUrl(entry.iconUrl)) {
      db.update(itemDictionary)
        .set({ iconUrl: entry.iconUrl, updatedAt: nowSec })
        .where(eq(itemDictionary.canonicalId, existing.canonicalId))
        .run();
    }
    return existing.canonicalId;
  }

  let canonicalId = entry.canonicalId;
  const slugCollision = db
    .select({
      canonicalId: itemDictionary.canonicalId,
      marketHashName: itemDictionary.marketHashName,
    })
    .from(itemDictionary)
    .where(eq(itemDictionary.canonicalId, canonicalId))
    .get();
  if (slugCollision && slugCollision.marketHashName !== entry.marketHashName) {
    canonicalId = `${canonicalId}-${sha256Hex(entry.marketHashName).slice(0, 8)}`;
  }

  db.insert(itemDictionary)
    .values({
      canonicalId,
      marketHashName: entry.marketHashName,
      cnName: entry.cnName,
      weaponType: entry.weaponType,
      exterior: entry.exterior,
      buffGoodsId: null,
      uuypTemplateId: null,
      c5ItemId: null,
      ecoItemId: null,
      iconUrl: entry.iconUrl,
      updatedAt: nowSec,
    })
    .onConflictDoNothing()
    .run();

  return canonicalId;
}

export function saveSteamAccounts(accounts: SteamAccountEntry[]): void {
  saveAppSetting('steam_accounts_json', JSON.stringify(accounts));
  const sqliteDb = getSqliteDb();
  const nowSec = Math.floor(Date.now() / 1000);
  const summaryName =
    accounts.length === 0
      ? null
      : accounts.length === 1
        ? `${accounts[0].label} (${accounts[0].steamId64})`
        : `已绑定 ${accounts.length} 个 Steam 账号`;
  sqliteDb.runSync(
    `UPDATE platform_accounts
     SET display_account_name = ?,
         is_connected = ?,
         updated_at = ?
     WHERE id = 'STEAM'`,
    [summaryName, accounts.length > 0 ? 1 : 0, nowSec],
  );
}

export function markSteamAccountSynced(
  steamId64: string,
  syncedAt: number,
): void {
  ensureDatabaseInitialized();
  const sqliteDb = getSqliteDb();
  sqliteDb.runSync(
    `UPDATE platform_accounts
     SET display_account_name = ?,
         is_connected = 1,
         last_synced_at = ?,
         updated_at = ?
     WHERE id = 'STEAM'`,
    [steamId64, syncedAt, syncedAt],
  );
}

// ---------------------------------------------------------------------------
// Milestone 3: Cross-Platform Sync Ingestion & Pending Match Resolution
// ---------------------------------------------------------------------------

function sanitizePlatformGoodsId(raw?: string): string | undefined {
  if (raw === undefined || raw === null) return undefined;
  const s = String(raw).trim();
  if (
    !s ||
    s === '0' ||
    s === '-1' ||
    s.toLowerCase() === 'null' ||
    s.toLowerCase() === 'undefined'
  ) {
    return undefined;
  }
  return s;
}

export function findOrCreateDictionaryForSync(params: {
  marketHashName: string;
  cnName?: string;
  buffGoodsId?: string;
  uuypTemplateId?: string;
  c5ItemId?: string;
  ecoItemId?: string;
  weaponType: ItemDictionaryRecord['weaponType'];
  exterior: ItemDictionaryRecord['exterior'];
  canonicalIdFallback: string;
}): string {
  ensureDatabaseInitialized();
  const db = getDb();
  const nowSec = Math.floor(Date.now() / 1000);

  const buffGoodsId = sanitizePlatformGoodsId(params.buffGoodsId);
  const uuypTemplateId = sanitizePlatformGoodsId(params.uuypTemplateId);
  const c5ItemId = sanitizePlatformGoodsId(params.c5ItemId);
  const ecoItemId = sanitizePlatformGoodsId(params.ecoItemId);

  const incomingNames = {
    marketHashName: params.marketHashName,
    cnName: params.cnName?.trim() || params.marketHashName,
  };
  const isCompatibleExisting = (
    row: Pick<ItemDictionaryRecord, 'marketHashName' | 'cnName'> | undefined,
  ) => {
    if (!row) return false;
    if (!params.marketHashName) return true;
    return compatibleItemNames(row, incomingNames);
  };

  let existing = buffGoodsId
    ? db
        .select()
        .from(itemDictionary)
        .where(eq(itemDictionary.buffGoodsId, buffGoodsId))
        .get()
    : undefined;
  if (!isCompatibleExisting(existing)) existing = undefined;

  if (!existing && uuypTemplateId) {
    const candidate = db
      .select()
      .from(itemDictionary)
      .where(eq(itemDictionary.uuypTemplateId, uuypTemplateId))
      .get();
    if (isCompatibleExisting(candidate)) existing = candidate;
  }

  if (!existing && c5ItemId) {
    const candidate = db
      .select()
      .from(itemDictionary)
      .where(eq(itemDictionary.c5ItemId, c5ItemId))
      .get();
    if (isCompatibleExisting(candidate)) existing = candidate;
  }

  if (!existing && ecoItemId) {
    const candidate = db
      .select()
      .from(itemDictionary)
      .where(eq(itemDictionary.ecoItemId, ecoItemId))
      .get();
    if (isCompatibleExisting(candidate)) existing = candidate;
  }

  if (!existing && params.marketHashName) {
    existing = db
      .select()
      .from(itemDictionary)
      .where(eq(itemDictionary.marketHashName, params.marketHashName))
      .get();
  }

  if (existing) {
    const patch: Partial<typeof itemDictionary.$inferInsert> = {};
    if (!sanitizePlatformGoodsId(existing.buffGoodsId ?? undefined) && buffGoodsId) {
      patch.buffGoodsId = buffGoodsId;
    }
    if (!sanitizePlatformGoodsId(existing.uuypTemplateId ?? undefined) && uuypTemplateId) {
      patch.uuypTemplateId = uuypTemplateId;
    }
    if (!sanitizePlatformGoodsId(existing.c5ItemId ?? undefined) && c5ItemId) {
      patch.c5ItemId = c5ItemId;
    }
    if (!sanitizePlatformGoodsId(existing.ecoItemId ?? undefined) && ecoItemId) {
      patch.ecoItemId = ecoItemId;
    }
    if (Object.keys(patch).length > 0) {
      patch.updatedAt = nowSec;
      db.update(itemDictionary)
        .set(patch)
        .where(eq(itemDictionary.canonicalId, existing.canonicalId))
        .run();
    }
    return existing.canonicalId;
  }

  let canonicalId = params.canonicalIdFallback;
  const slugCollision = db
    .select({
      canonicalId: itemDictionary.canonicalId,
      marketHashName: itemDictionary.marketHashName,
    })
    .from(itemDictionary)
    .where(eq(itemDictionary.canonicalId, canonicalId))
    .get();
  if (slugCollision && slugCollision.marketHashName !== params.marketHashName) {
    canonicalId = `${canonicalId}-${sha256Hex(params.marketHashName).slice(0, 8)}`;
  }

  db.insert(itemDictionary)
    .values({
      canonicalId,
      marketHashName: params.marketHashName,
      cnName: params.cnName?.trim() || params.marketHashName,
      weaponType: params.weaponType,
      exterior: params.exterior,
      buffGoodsId: buffGoodsId ?? null,
      uuypTemplateId: uuypTemplateId ?? null,
      c5ItemId: c5ItemId ?? null,
      ecoItemId: ecoItemId ?? null,
      iconUrl: null,
      updatedAt: nowSec,
    })
    .onConflictDoNothing()
    .run();

  return canonicalId;
}

export function setManualMarketFloorPrice(params: {
  canonicalId: string;
  sellFloorCents: number;
  nowSec?: number;
}): void {
  ensureDatabaseInitialized();
  const db = getDb();
  const nowSec = params.nowSec ?? Math.floor(Date.now() / 1000);
  const floor = Math.max(1, Math.round(params.sellFloorCents));

  const primarySetting = db
    .select({ value: appSettings.value })
    .from(appSettings)
    .where(eq(appSettings.key, 'primary_valuation_platform'))
    .get();
  const primaryPlatform: ValuationPlatform =
    primarySetting?.value === 'UUYP' || primarySetting?.value === 'C5'
      ? primarySetting.value
      : 'BUFF';

  const existingSnap = db
    .select()
    .from(priceSnapshots)
    .where(eq(priceSnapshots.canonicalId, params.canonicalId))
    .get();
  const existingQuotes = existingSnap
    ? parseSettingJson<Partial<Record<ValuationPlatform, PlatformPriceQuote>>>(
        existingSnap.platformPricesJson,
        {},
      )
    : {};
  const prevPrimary = existingQuotes[primaryPlatform];

  upsertPriceSnapshots(
    [
      {
        canonicalId: params.canonicalId,
        fetchedAt: nowSec,
        quotes: {
          ...existingQuotes,
          [primaryPlatform]: {
            platform: primaryPlatform,
            sellFloorCents: floor,
            buyBidCents: prevPrimary?.buyBidCents ?? null,
            updatedAt: nowSec,
          },
        },
      },
    ],
    primaryPlatform,
    'MANUAL',
  );
}

export interface AddWithdrawalInput {
  platform: TradingPlatformCode;
  grossAmountCents: number;
  feeCents: number;
  channel: string;
  withdrawTime: number;
  notes?: string | null;
}

export function addWithdrawalRecord(input: AddWithdrawalInput): WithdrawalRecord {
  ensureDatabaseInitialized();
  const db = getDb();
  const sqliteDb = getSqliteDb();
  const nowSec = Math.floor(Date.now() / 1000);
  const gross = Math.max(1, Math.round(input.grossAmountCents));
  const fee = Math.max(0, Math.min(gross, Math.round(input.feeCents)));
  const record: WithdrawalRecord = {
    id: genId('wd'),
    platform: input.platform,
    grossAmountCents: gross,
    feeCents: fee,
    netReceivedCents: Math.max(0, gross - fee),
    channel: input.channel.trim() || '银行卡/支付宝',
    withdrawTime: input.withdrawTime,
    notes: input.notes?.trim() || null,
    createdAt: nowSec,
  };

  sqliteDb.withTransactionSync(() => {
    const existingRow = db
      .select()
      .from(appSettings)
      .where(eq(appSettings.key, 'withdrawal_records_json'))
      .get();
    const list = parseSettingJson<WithdrawalRecord[]>(existingRow?.value, []);
    list.push(record);
    saveAppSetting('withdrawal_records_json', JSON.stringify(list));

    if (record.feeCents > 0) {
      db.insert(cashflowLedger)
        .values({
          id: genId('cf'),
          flowTime: record.withdrawTime,
          flowType: 'WITHDRAW_FEE_OUT',
          amountCents: -record.feeCents,
          assetId: null,
          refOrderType: 'MANUAL',
          refOrderId: record.id,
          notes: `${record.platform} 提现手续费 (${record.channel})`,
          createdAt: nowSec,
        })
        .run();
    }
  });

  return record;
}

export function deleteWithdrawalRecord(withdrawalId: string): void {
  ensureDatabaseInitialized();
  const db = getDb();
  const sqliteDb = getSqliteDb();

  sqliteDb.withTransactionSync(() => {
    const existingRow = db
      .select()
      .from(appSettings)
      .where(eq(appSettings.key, 'withdrawal_records_json'))
      .get();
    const list = parseSettingJson<WithdrawalRecord[]>(existingRow?.value, []);
    const next = list.filter((w) => w.id !== withdrawalId);
    saveAppSetting('withdrawal_records_json', JSON.stringify(next));

    sqliteDb.runSync(
      `DELETE FROM cashflow_ledger WHERE ref_order_type = 'MANUAL' AND ref_order_id = ? AND flow_type = 'WITHDRAW_FEE_OUT'`,
      [withdrawalId],
    );
  });
}

export function updatePlatformSyncCursor(params: {
  platform: TradingPlatformCode;
  wallet: WalletBalanceDTO | null;
  latestOrderTime: number | null;
  syncedAt: number;
}): void {
  ensureDatabaseInitialized();
  const sqliteDb = getSqliteDb();

  if (params.wallet) {
    sqliteDb.runSync(
      `UPDATE platform_accounts
       SET available_balance_cents = ?,
           frozen_balance_cents = ?,
           pending_rent_cents = ?,
           is_connected = 1,
           last_sync_order_time = CASE
             WHEN ? IS NOT NULL THEN MAX(COALESCE(last_sync_order_time, 0), ?)
             ELSE last_sync_order_time
           END,
           last_synced_at = ?,
           updated_at = ?
       WHERE id = ?`,
      [
        Math.max(0, params.wallet.availableBalanceCents),
        Math.max(0, params.wallet.frozenBalanceCents),
        Math.max(0, params.wallet.pendingRentCents),
        params.latestOrderTime,
        params.latestOrderTime,
        params.syncedAt,
        params.syncedAt,
        params.platform,
      ],
    );
  } else {
    sqliteDb.runSync(
      `UPDATE platform_accounts
       SET is_connected = 1,
           last_sync_order_time = CASE
             WHEN ? IS NOT NULL THEN MAX(COALESCE(last_sync_order_time, 0), ?)
             ELSE last_sync_order_time
           END,
           last_synced_at = ?,
           updated_at = ?
       WHERE id = ?`,
      [
        params.latestOrderTime,
        params.latestOrderTime,
        params.syncedAt,
        params.syncedAt,
        params.platform,
      ],
    );
  }
}
