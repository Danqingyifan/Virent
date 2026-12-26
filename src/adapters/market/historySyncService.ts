import {
  fetchCsqaqItemHistory,
  fetchSteamDtItemHistory,
  fetchSteamDtItemIntradayHistory,
  prefetchCsqaqGoodIds,
} from '@/adapters/market/historyProviders';
import {
  getItemIntradayCoverage,
  getItemPriceHistoryCoverage,
  loadAppSetting,
  loadFullPortfolioState,
  saveAppSetting,
  upsertItemIntradayPrices,
  upsertItemPriceHistory,
} from '@/db/repositories/portfolioRepo';
import { getVaultSecret } from '@/infra/security/vault';
import { itemDisplayName } from '@/i18n/itemName';
import type { AppLanguage } from '@/i18n/language';
import { logDiag } from '@/utils/diagLogger';

const CSQAQ_GOOD_ID_CACHE_KEY = 'csqaq_good_id_cache_v1';
const KLINE_WEEKLY_BACKFILL_EPOCH_KEY = 'kline_weekly_backfill_epoch_v1';
const HISTORY_FRESH_TTL_SEC = 24 * 60 * 60;
const INTRADAY_FRESH_TTL_SEC = 45 * 60;
const MIN_CACHED_POINTS = 7;

export interface HistorySyncProgress {
  completed: number;
  total: number;
  fetchedItems: number;
  skippedItems: number;
  failedItems: number;
  currentItemName: string;
  provider: 'STEAMDT' | 'CSQAQ' | null;
}

export interface HistorySyncResult {
  totalTargets: number;
  fetchedItems: number;
  skippedCachedItems: number;
  failedItems: number;
  totalPointsSaved: number;
  cancelled: boolean;
  warningMessage?: string;
}

export interface HistorySyncOptions {
  force?: boolean;
  /** Optional single canonicalId to sync only one item instead of the whole portfolio */
  targetCanonicalId?: string;
  nowSec?: number;
  language?: AppLanguage;
  onProgress?: (progress: HistorySyncProgress) => void;
  onBatchSaved?: () => void;
  shouldStop?: () => boolean;
  /** Optional injected transport for deterministic unit testing */
  fetchImpl?: typeof fetch;
  /** Optional injected credentials for testing */
  credentials?: {
    steamDtKey?: string | null;
    csqaqToken?: string | null;
  };
}

export async function hasConfiguredMarketApi(): Promise<boolean> {
  const [steamDtKey, csqaqToken] = await Promise.all([
    getVaultSecret('cred_steamdt_api_key'),
    getVaultSecret('cred_csqaq_api_token'),
  ]);
  return Boolean(steamDtKey?.trim() || csqaqToken?.trim());
}

function loadCsqaqGoodIdCache(): Record<string, string> {
  const raw = loadAppSetting(CSQAQ_GOOD_ID_CACHE_KEY);
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return {};
    }
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof v === 'string' && v.trim()) {
        out[k] = v.trim();
      }
    }
    return out;
  } catch {
    return {};
  }
}

/**
 * Incrementally fetches immutable historical daily K-line prices from SteamDT
 * (primary, ~120 req/min) with automatic CSQAQ fallback (~1 req/sec),
 * persisted permanently in SQLite `item_price_history`.
 */
export async function syncHistoricalMarketPrices(
  options: HistorySyncOptions = {},
): Promise<HistorySyncResult> {
  const nowSec = options.nowSec ?? Math.floor(Date.now() / 1000);
  const state = loadFullPortfolioState();
  const language = options.language ?? state.appLanguage;
  const primaryPlatform = state.primaryValuationPlatform;
  const dictMap = new Map(state.dictionary.map((d) => [d.canonicalId, d]));

  const steamDtKey =
    options.credentials !== undefined
      ? (options.credentials.steamDtKey?.trim() ?? '')
      : ((await getVaultSecret('cred_steamdt_api_key'))?.trim() ?? '');
  const csqaqToken =
    options.credentials !== undefined
      ? (options.credentials.csqaqToken?.trim() ?? '')
      : ((await getVaultSecret('cred_csqaq_api_token'))?.trim() ?? '');

  if (!steamDtKey && !csqaqToken) {
    throw new Error(
      '尚未配置行情 API Key，请在设置页填入 SteamDT 或 CSQAQ 的个人密钥',
    );
  }

  // Group assets by canonicalId and rank by total portfolio weight descending
  const weightByCanonical = new Map<string, number>();
  for (const asset of state.assets) {
    const quote = state.prices[asset.canonicalId]?.sellFloorCents ?? 0;
    const est = quote > 0 ? quote : Math.max(0, asset.purchaseCostCents);
    weightByCanonical.set(
      asset.canonicalId,
      (weightByCanonical.get(asset.canonicalId) ?? 0) + est,
    );
  }

  const targets = Array.from(weightByCanonical.entries())
    .filter(([canonicalId]) =>
      options.targetCanonicalId ? canonicalId === options.targetCanonicalId : true,
    )
    .map(([canonicalId, weight]) => {
      const dict = dictMap.get(canonicalId);
      const marketHashName = dict?.marketHashName?.trim() ?? '';
      return {
        canonicalId,
        marketHashName,
        displayName: itemDisplayName(language, dict, canonicalId),
        weight,
      };
    })
    .filter((t) => t.marketHashName.length > 0)
    .sort((a, b) => b.weight - a.weight);

  const coverage = getItemPriceHistoryCoverage();
  const goodIdCache = loadCsqaqGoodIdCache();
  let cacheDirty = false;
  let csqaqGoodIdsPrefetched = false;

  // One-time backfill watermark so existing SteamDT daily-only caches automatically
  // pull multi-year weekly (type=3) history on their first sync after upgrade.
  let weeklyBackfillEpoch = 0;
  if (steamDtKey) {
    const rawEpoch = loadAppSetting(KLINE_WEEKLY_BACKFILL_EPOCH_KEY);
    const parsedEpoch = rawEpoch ? Number.parseInt(rawEpoch, 10) : NaN;
    if (Number.isFinite(parsedEpoch) && parsedEpoch > 0) {
      weeklyBackfillEpoch = parsedEpoch;
    } else {
      weeklyBackfillEpoch = nowSec;
      saveAppSetting(KLINE_WEEKLY_BACKFILL_EPOCH_KEY, String(nowSec));
    }
  }

  let fetchedItems = 0;
  let skippedCachedItems = 0;
  let failedItems = 0;
  let totalPointsSaved = 0;
  let cancelled = false;
  let unsavedBatchCount = 0;
  let lastError: string | null = null;
  let steamDtDisabled = false;
  let csqaqDisabled = false;

  const isFatalProviderAuthError = (msg: string): boolean =>
    /\b(?:401|403)\b|鉴权|白名单|whitelist|unauthorized|forbidden|invalid.*(?:key|token)|密钥无效|令牌无效/i.test(
      msg,
    );

  try {
    for (let i = 0; i < targets.length; i++) {
      if (options.shouldStop?.()) {
        cancelled = true;
        break;
      }

      const target = targets[i];
      const cov = coverage[target.canonicalId];
      const hasWeeklyBackfill =
        !steamDtKey || (cov !== undefined && cov.lastFetchedAt >= weeklyBackfillEpoch);
      const isFresh =
        !options.force &&
        hasWeeklyBackfill &&
        cov !== undefined &&
        cov.count >= MIN_CACHED_POINTS &&
        nowSec - cov.lastFetchedAt < HISTORY_FRESH_TTL_SEC;

      if (isFresh) {
        skippedCachedItems += 1;
        options.onProgress?.({
          completed: i + 1,
          total: targets.length,
          fetchedItems,
          skippedItems: skippedCachedItems,
          failedItems,
          currentItemName: target.displayName,
          provider: null,
        });
        continue;
      }

      let usedProvider: 'STEAMDT' | 'CSQAQ' | null = null;
      let points: { priceDate: string; sellFloorCents: number }[] = [];

      if (steamDtKey && !steamDtDisabled) {
        try {
          points = await fetchSteamDtItemHistory({
            apiKey: steamDtKey,
            marketHashName: target.marketHashName,
            primaryPlatform,
            fetchImpl: options.fetchImpl,
          });
          if (points.length > 0) {
            usedProvider = 'STEAMDT';
          }
        } catch (err) {
          lastError = err instanceof Error ? err.message : String(err);
          if (isFatalProviderAuthError(lastError)) {
            steamDtDisabled = true;
          }
        }
      }

      if (points.length === 0 && csqaqToken && !csqaqDisabled) {
        if (!csqaqGoodIdsPrefetched) {
          csqaqGoodIdsPrefetched = true;
          const remainingNames = targets
            .slice(i)
            .filter((t) => {
              const tCov = coverage[t.canonicalId];
              const tHasWeekly =
                !steamDtKey ||
                (tCov !== undefined && tCov.lastFetchedAt >= weeklyBackfillEpoch);
              const tFresh =
                !options.force &&
                tHasWeekly &&
                tCov !== undefined &&
                tCov.count >= MIN_CACHED_POINTS &&
                nowSec - tCov.lastFetchedAt < HISTORY_FRESH_TTL_SEC;
              return !tFresh && !goodIdCache[t.marketHashName];
            })
            .map((t) => t.marketHashName);
          if (remainingNames.length > 0) {
            try {
              const prefetched = await prefetchCsqaqGoodIds({
                apiToken: csqaqToken,
                marketHashNames: remainingNames,
                cache: goodIdCache,
                fetchImpl: options.fetchImpl,
              });
              if (prefetched) cacheDirty = true;
            } catch (err) {
              const msg = err instanceof Error ? err.message : String(err);
              lastError = msg;
              if (isFatalProviderAuthError(msg)) {
                csqaqDisabled = true;
              }
            }
          }
        }
        if (!csqaqDisabled) {
          try {
            const res = await fetchCsqaqItemHistory({
              apiToken: csqaqToken,
              marketHashName: target.marketHashName,
              primaryPlatform,
              goodIdCache,
              fetchImpl: options.fetchImpl,
            });
            if (res.cacheUpdated) cacheDirty = true;
            if (res.points.length > 0) {
              points = res.points;
              usedProvider = 'CSQAQ';
            }
          } catch (err) {
            lastError = err instanceof Error ? err.message : String(err);
            if (isFatalProviderAuthError(lastError)) {
              csqaqDisabled = true;
            }
          }
        }
      }

      if (points.length > 0 && usedProvider) {
        totalPointsSaved += upsertItemPriceHistory(
          target.canonicalId,
          points,
          usedProvider,
          nowSec,
        );
        // On single-item detail refresh, also best-effort pull SteamDT hourly K-line for 1D chart
        if (options.targetCanonicalId && steamDtKey && !steamDtDisabled) {
          try {
            const intradayPoints = await fetchSteamDtItemIntradayHistory({
              apiKey: steamDtKey,
              marketHashName: target.marketHashName,
              primaryPlatform,
              nowSec,
              fetchImpl: options.fetchImpl,
            });
            if (intradayPoints.length > 0) {
              upsertItemIntradayPrices(
                target.canonicalId,
                intradayPoints,
                'STEAMDT_HOURLY',
                nowSec,
              );
            }
          } catch {
            // Non-fatal: daily K-line already saved
          }
        }
        fetchedItems += 1;
        unsavedBatchCount += 1;
        if (unsavedBatchCount >= 10) {
          unsavedBatchCount = 0;
          if (cacheDirty) {
            saveAppSetting(CSQAQ_GOOD_ID_CACHE_KEY, JSON.stringify(goodIdCache));
            cacheDirty = false;
          }
          options.onBatchSaved?.();
        }
      } else {
        failedItems += 1;
        if (
          (!steamDtKey || steamDtDisabled) &&
          (!csqaqToken || csqaqDisabled)
        ) {
          failedItems += targets.length - 1 - i;
          options.onProgress?.({
            completed: targets.length,
            total: targets.length,
            fetchedItems,
            skippedItems: skippedCachedItems,
            failedItems,
            currentItemName: target.displayName,
            provider: null,
          });
          break;
        }
      }

      options.onProgress?.({
        completed: i + 1,
        total: targets.length,
        fetchedItems,
        skippedItems: skippedCachedItems,
        failedItems,
        currentItemName: target.displayName,
        provider: usedProvider,
      });
    }
  } finally {
    if (cacheDirty) {
      saveAppSetting(CSQAQ_GOOD_ID_CACHE_KEY, JSON.stringify(goodIdCache));
      cacheDirty = false;
    }
    if (unsavedBatchCount > 0) {
      unsavedBatchCount = 0;
      options.onBatchSaved?.();
    }
  }

  logDiag(
    failedItems > 0 && fetchedItems === 0 ? 'WARN' : 'INFO',
    'MARKET',
    `历史K线同步完成: total=${targets.length}, fetched=${fetchedItems}, skipped=${skippedCachedItems}, failed=${failedItems}, points=${totalPointsSaved}, cancelled=${cancelled}`,
  );

  const warningMessage =
    failedItems > 0
      ? lastError ?? `${failedItems} item(s) returned no historical data`
      : undefined;

  return {
    totalTargets: targets.length,
    fetchedItems,
    skippedCachedItems,
    failedItems,
    totalPointsSaved,
    cancelled,
    warningMessage,
  };
}

export interface IntradaySyncOptions {
  force?: boolean;
  targetCanonicalId?: string;
  nowSec?: number;
  onBatchSaved?: () => void;
  shouldStop?: () => boolean;
  fetchImpl?: typeof fetch;
  credentials?: {
    steamDtKey?: string | null;
  };
}

export interface IntradaySyncResult {
  totalTargets: number;
  fetchedItems: number;
  skippedCachedItems: number;
  failedItems: number;
  totalPointsSaved: number;
  cancelled: boolean;
}

/**
 * Incrementally fetches SteamDT hourly K-line (`type: 1`) points for active
 * holdings to populate today's `00:00 -> now` 1D intraday curve.
 * Gracefully no-ops when SteamDT API key is not configured (CSQAQ-only users
 * still accumulate intraday curves via live batch quote snapshots).
 */
export async function syncIntradayMarketPrices(
  options: IntradaySyncOptions = {},
): Promise<IntradaySyncResult> {
  const nowSec = options.nowSec ?? Math.floor(Date.now() / 1000);
  const steamDtKey =
    options.credentials !== undefined
      ? (options.credentials.steamDtKey?.trim() ?? '')
      : ((await getVaultSecret('cred_steamdt_api_key'))?.trim() ?? '');

  if (!steamDtKey) {
    return {
      totalTargets: 0,
      fetchedItems: 0,
      skippedCachedItems: 0,
      failedItems: 0,
      totalPointsSaved: 0,
      cancelled: false,
    };
  }

  const state = loadFullPortfolioState();
  const primaryPlatform = state.primaryValuationPlatform;
  const dictMap = new Map(state.dictionary.map((d) => [d.canonicalId, d]));

  const weightByCanonical = new Map<string, number>();
  for (const asset of state.assets) {
    if (asset.status === 'SETTLED' && !options.targetCanonicalId) continue;
    const quote = state.prices[asset.canonicalId]?.sellFloorCents ?? 0;
    const est = quote > 0 ? quote : Math.max(0, asset.purchaseCostCents);
    weightByCanonical.set(
      asset.canonicalId,
      (weightByCanonical.get(asset.canonicalId) ?? 0) + est,
    );
  }

  const targets = Array.from(weightByCanonical.entries())
    .filter(([canonicalId]) =>
      options.targetCanonicalId ? canonicalId === options.targetCanonicalId : true,
    )
    .map(([canonicalId, weight]) => ({
      canonicalId,
      marketHashName: dictMap.get(canonicalId)?.marketHashName?.trim() ?? '',
      weight,
    }))
    .filter((t) => t.marketHashName.length > 0)
    .sort((a, b) => b.weight - a.weight);

  const coverage = getItemIntradayCoverage();
  let fetchedItems = 0;
  let skippedCachedItems = 0;
  let failedItems = 0;
  let totalPointsSaved = 0;
  let cancelled = false;
  let unsavedBatchCount = 0;

  const isFatalAuthError = (msg: string): boolean =>
    /\b(?:401|403)\b|鉴权|白名单|whitelist|unauthorized|forbidden|invalid.*(?:key|token)|密钥无效|令牌无效/i.test(
      msg,
    );

  try {
    for (let i = 0; i < targets.length; i++) {
      if (options.shouldStop?.()) {
        cancelled = true;
        break;
      }
      const target = targets[i];
      const cov = coverage[target.canonicalId];
      const isFresh =
        !options.force &&
        cov !== undefined &&
        cov.count >= 2 &&
        nowSec - cov.lastFetchedAt < INTRADAY_FRESH_TTL_SEC;
      if (isFresh) {
        skippedCachedItems += 1;
        continue;
      }

      try {
        const points = await fetchSteamDtItemIntradayHistory({
          apiKey: steamDtKey,
          marketHashName: target.marketHashName,
          primaryPlatform,
          nowSec,
          fetchImpl: options.fetchImpl,
        });
        if (points.length > 0) {
          totalPointsSaved += upsertItemIntradayPrices(
            target.canonicalId,
            points,
            'STEAMDT_HOURLY',
            nowSec,
          );
          fetchedItems += 1;
          unsavedBatchCount += 1;
          if (unsavedBatchCount >= 5) {
            unsavedBatchCount = 0;
            options.onBatchSaved?.();
          }
        } else {
          failedItems += 1;
        }
      } catch (err) {
        failedItems += 1;
        const msg = err instanceof Error ? err.message : String(err);
        if (isFatalAuthError(msg)) {
          failedItems += targets.length - 1 - i;
          break;
        }
      }
    }
  } finally {
    if (unsavedBatchCount > 0) {
      unsavedBatchCount = 0;
      options.onBatchSaved?.();
    }
  }

  if (fetchedItems > 0 || failedItems > 0) {
    logDiag(
      failedItems > 0 && fetchedItems === 0 ? 'WARN' : 'INFO',
      'MARKET',
      `单日分时K线同步完成: total=${targets.length}, fetched=${fetchedItems}, skipped=${skippedCachedItems}, failed=${failedItems}, points=${totalPointsSaved}`,
    );
  }

  return {
    totalTargets: targets.length,
    fetchedItems,
    skippedCachedItems,
    failedItems,
    totalPointsSaved,
    cancelled,
  };
}
