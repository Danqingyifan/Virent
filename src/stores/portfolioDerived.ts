import type { SteamSyncResult } from '@/adapters/steam/inventory';
import {
  getValveCatalogInfo,
  getValvePresentation,
} from '@/adapters/steam/valveCatalog';
import {
  getIgnoredRecycleBinEntries,
  getPendingConfirmationOrders,
  getSteamImportNewItemsSetting,
  loadFullPortfolioState,
  recordTodayNavSnapshot,
} from '@/db/repositories/portfolioRepo';
import { computePortfolioSummary } from '@/engine/finance';
import { primarySyncAccountId } from '@/engine/orderSyncIdentity';
import {
  loadPlatformSubAccounts,
  type PlatformSubAccount,
} from '@/engine/platformSubAccounts';
import { buildPortfolioXirrCashflows, calculateXirr } from '@/engine/xirr';
import type { Translate } from '@/i18n/language';
import { loadLanguagePreference } from '@/i18n/languagePreference';
import { syncFeedbackMessages as syncCopy } from '@/i18n/messages/syncFeedback';
import type {
  ItemDictionaryRecord,
  PortfolioDailyNavRecord,
  RentalOrderRecord,
  TradingPlatformCode,
} from '@/types/domain';

export function buildDerivedState(nowSec: number) {
  const snap = loadFullPortfolioState();
  const valveCatalogInfo = getValveCatalogInfo();
  const dictionary = valveCatalogInfo
    ? snap.dictionary.map((item) => {
        const valvePresentation = getValvePresentation(item);
        return valvePresentation ? { ...item, valvePresentation } : item;
      })
    : snap.dictionary;

  const dictionaryMap: Record<string, ItemDictionaryRecord> = {};
  for (const d of dictionary) {
    dictionaryMap[d.canonicalId] = d;
  }

  const rentalsByAsset: Record<string, RentalOrderRecord[]> = {};
  for (const r of snap.rentalOrders) {
    if (
      !r.assetId ||
      r.matchConfidence === 'IGNORED' ||
      r.matchConfidence === 'PENDING_CONFIRM'
    ) {
      continue;
    }
    if (!rentalsByAsset[r.assetId]) rentalsByAsset[r.assetId] = [];
    rentalsByAsset[r.assetId].push(r);
  }
  for (const list of Object.values(rentalsByAsset)) {
    list.sort((a, b) => b.startTime - a.startTime);
  }

  const realizedWithdrawFeeCents = snap.withdrawals.reduce(
    (sum, w) => sum + Math.max(0, w.feeCents),
    0,
  );

  const summary = computePortfolioSummary(
    snap.assets,
    rentalsByAsset,
    snap.prices,
    snap.accounts,
    snap.feeConfig,
    nowSec,
    snap.primaryValuationPlatform,
    realizedWithdrawFeeCents,
  );

  const terminalItemsValue =
    snap.valuationMode === 'FLOOR'
      ? summary.buckets.activeItemsFloorCents
      : summary.buckets.activeItemsLiquidationCents;
  const terminalValueCents =
    terminalItemsValue + summary.buckets.pendingRentCents;

  const xirrFlows = buildPortfolioXirrCashflows(
    snap.cashflows,
    terminalValueCents,
    nowSec,
  );
  const portfolioXirr = calculateXirr(xirrFlows);

  const dt = new Date(nowSec * 1000);
  const todayStr = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
  let dailyNavs = snap.dailyNavs;
  if (snap.assets.length > 0 || summary.buckets.cashTotalCents > 0) {
    const todayRecord: PortfolioDailyNavRecord = {
      snapshotDate: todayStr,
      cashTotalCents: summary.buckets.cashTotalCents,
      inInventoryValCents: summary.buckets.inInventoryCents,
      rentingValCents: summary.buckets.rentingCents,
      cooldownValCents: summary.buckets.cooldownCents,
      totalCostCents: summary.activeCostCents,
      cumNetRentCents: summary.cumNetRentCents,
      navFloorCents: summary.navFloorCents,
      navLiquidationCents: summary.navLiquidationCents,
      createdAt: nowSec,
    };
    recordTodayNavSnapshot(todayRecord);
    const existingIdx = dailyNavs.findIndex((n) => n.snapshotDate === todayStr);
    if (existingIdx >= 0) {
      dailyNavs = [...dailyNavs];
      dailyNavs[existingIdx] = todayRecord;
    } else {
      dailyNavs = [...dailyNavs, todayRecord].sort((a, b) =>
        a.snapshotDate.localeCompare(b.snapshotDate),
      );
    }
  }

  return {
    isReady: true,
    initError: null,
    lastRefreshedAt: nowSec,
    dictionary,
    dictionaryMap,
    valveCatalogInfo,
    accounts: snap.accounts,
    assets: snap.assets,
    tradeOrders: snap.tradeOrders,
    rentalOrders: snap.rentalOrders,
    rentalsByAsset,
    cashflows: snap.cashflows,
    prices: snap.prices,
    dailyNavs,
    itemPriceHistory: snap.itemPriceHistory,
    feeConfig: snap.feeConfig,
    appLanguage: loadLanguagePreference(snap.appLanguage),
    valuationMode: snap.valuationMode,
    primaryValuationPlatform: snap.primaryValuationPlatform,
    steamAccounts: snap.steamAccounts,
    steamImportNewItems: getSteamImportNewItemsSetting(),
    platformSubAccounts: loadPlatformSubAccounts(),
    withdrawals: snap.withdrawals,
    deposits: snap.deposits,
    isDemoMode: snap.isDemoMode,
    pendingConfirmOrders: getPendingConfirmationOrders(),
    ignoredEntries: getIgnoredRecycleBinEntries(),
    summary,
    portfolioXirr,
  };
}

export function primaryPlatformAccount(
  platform: TradingPlatformCode,
  accounts: PlatformSubAccount[],
): string {
  const defaultId = primarySyncAccountId(platform);
  return (
    accounts.find((account) => account.id === defaultId)?.id ??
    accounts.find((account) => account.platform === platform)?.id ??
    defaultId
  );
}

export function formatSteamResult(
  t: Translate,
  result: SteamSyncResult,
  importNew: boolean,
) {
  return t(
    importNew ? syncCopy.steamImported : syncCopy.steamSkipped,
    result.totalScanned,
    result.matchedUpdated,
    result.cooldownCount,
    importNew ? result.newUnlinkedCreated : (result.skippedNewCount ?? 0),
  );
}
