import { IMarketPriceProvider } from '@/adapters/market/provider';
import { SteamDTProvider } from '@/adapters/market/steamdt';
import { CSQAQProvider } from '@/adapters/market/csqaq';
import { getVaultSecret } from '@/infra/security/vault';
import {
  loadFullPortfolioState,
  selectBestPlatformQuote,
  upsertPriceSnapshots,
} from '@/db/repositories/portfolioRepo';
import { ValuationPlatform } from '@/types/domain';

export const MARKET_CACHE_TTL_SEC = 15 * 60; // 15 minutes

export interface MarketSyncOptions {
  force?: boolean;
  primaryPlatform?: ValuationPlatform;
  nowSec?: number;
  /** Optional injected providers for deterministic testing or Phase 2 cloud gateway */
  providers?: IMarketPriceProvider[];
}

export interface MarketSyncResult {
  updatedCount: number;
  skippedCachedCount: number;
  providerUsed: 'STEAMDT' | 'CSQAQ' | 'CLOUD_GATEWAY' | 'CACHE';
  fallbackUsed: boolean;
  warningMessage?: string;
  syncedAt: number;
}

async function resolveConfiguredProviders(): Promise<IMarketPriceProvider[]> {
  const [steamDtKey, csqaqToken] = await Promise.all([
    getVaultSecret('cred_steamdt_api_key'),
    getVaultSecret('cred_csqaq_api_token'),
  ]);

  const providers: IMarketPriceProvider[] = [];
  if (steamDtKey && steamDtKey.trim()) {
    providers.push(new SteamDTProvider({ apiKey: steamDtKey }));
  }
  if (csqaqToken && csqaqToken.trim()) {
    providers.push(new CSQAQProvider({ apiToken: csqaqToken }));
  }
  return providers;
}

/**
 * Orchestrates live market price refresh with:
 * - 15-minute SQLite snapshot cache (unless `force: true`)
 * - SteamDT first, with CSQAQ filling missing quotes when configured
 * - Primary valuation platform (BUFF / UUYP / C5) alignment
 */
export async function syncMarketPrices(
  options: MarketSyncOptions = {},
): Promise<MarketSyncResult> {
  const nowSec = options.nowSec ?? Math.floor(Date.now() / 1000);
  const state = loadFullPortfolioState();
  const primaryPlatform =
    options.primaryPlatform ?? state.primaryValuationPlatform;

  const dictByCanonical = new Map(
    state.dictionary.map((d) => [d.canonicalId, d]),
  );

  // Collect all unique canonicalIds currently held in active assets
  const activeCanonicalIds = Array.from(
    new Set(
      state.assets
        .filter((a) => a.status !== 'SETTLED')
        .map((a) => a.canonicalId),
    ),
  );

  if (activeCanonicalIds.length === 0) {
    return {
      updatedCount: 0,
      skippedCachedCount: 0,
      providerUsed: 'CACHE',
      fallbackUsed: false,
      syncedAt: nowSec,
    };
  }

  const canonicalIdsByMarketHashName = new Map<string, string[]>();
  const missingNames: string[] = [];
  const staleNames: { name: string; fetchedAt: number }[] = [];
  let skippedCachedCount = 0;

  for (const canonicalId of activeCanonicalIds) {
    const dict = dictByCanonical.get(canonicalId);
    if (!dict) continue;
    const marketHashName = dict.marketHashName.trim();
    if (!marketHashName) continue;

    const existing = state.prices[canonicalId];
    const isFreshLiveQuote =
      !options.force &&
      existing !== undefined &&
      existing.providerSource !== 'SEED' &&
      nowSec - existing.fetchedAt < MARKET_CACHE_TTL_SEC;

    if (isFreshLiveQuote) {
      skippedCachedCount += 1;
      continue;
    }
    const canonicalIds = canonicalIdsByMarketHashName.get(marketHashName) ?? [];
    canonicalIds.push(canonicalId);
    canonicalIdsByMarketHashName.set(marketHashName, canonicalIds);

    if (!existing || existing.providerSource === 'SEED') {
      missingNames.push(marketHashName);
    } else {
      staleNames.push({ name: marketHashName, fetchedAt: existing.fetchedAt });
    }
  }

  // Prioritize skins that have NO quote yet, then oldest stale quotes
  staleNames.sort((a, b) => a.fetchedAt - b.fetchedAt);
  const namesToFetch = new Set([...missingNames, ...staleNames.map((s) => s.name)]);

  if (namesToFetch.size === 0) {
    return {
      updatedCount: 0,
      skippedCachedCount,
      providerUsed: 'CACHE',
      fallbackUsed: false,
      syncedAt: nowSec,
    };
  }

  const providers = options.providers ?? (await resolveConfiguredProviders());
  if (providers.length === 0) {
    throw new Error(
      '尚未配置行情 API Key，请在设置页填入 SteamDT 或 CSQAQ 的个人密钥',
    );
  }

  const errors: string[] = [];
  const providersWithQuotes: IMarketPriceProvider['providerName'][] = [];
  let respondedProvider = providers[0].providerName;
  let updatedCount = 0;
  for (const provider of providers) {
    if (namesToFetch.size === 0) break;

    let fetched: Awaited<ReturnType<IMarketPriceProvider['fetchBatchPrices']>>;
    try {
      fetched = await provider.fetchBatchPrices([...namesToFetch]);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      errors.push(`${provider.providerName}: ${msg}`);
      continue;
    }
    respondedProvider = provider.providerName;

    const mapped = fetched.flatMap((item) => {
      const name = item.marketHashName.trim();
      if (!namesToFetch.has(name) || !selectBestPlatformQuote(item.quotes, primaryPlatform)) {
        return [];
      }
      namesToFetch.delete(name);
      return (canonicalIdsByMarketHashName.get(name) ?? []).map((canonicalId) => ({
        canonicalId,
        quotes: item.quotes,
        fetchedAt: nowSec,
      }));
    });
    if (mapped.length === 0) continue;

    updatedCount += upsertPriceSnapshots(mapped, primaryPlatform, provider.providerName);
    providersWithQuotes.push(provider.providerName);
  }

  if (errors.length === providers.length) throw new Error(errors.join(' · '));

  const providerUsed = providersWithQuotes[0] ?? respondedProvider;
  const fallbackUsed = providersWithQuotes.some((name) => name !== providers[0].providerName);
  const notices = [...errors];
  if (providersWithQuotes.length > 1) {
    notices.push(`部分行情由 ${providersWithQuotes.slice(1).join(' / ')} 补充`);
  } else if (fallbackUsed) {
    notices.push(`已切换到 ${providerUsed} 获取行情`);
  }
  if (namesToFetch.size > 0) {
    notices.push(`还有 ${namesToFetch.size} 种饰品未取得新报价，可稍后再次刷新`);
  }
  return {
    updatedCount,
    skippedCachedCount,
    providerUsed,
    fallbackUsed,
    warningMessage: notices.length > 0 ? notices.join(' · ') : undefined,
    syncedAt: nowSec,
  };
}
