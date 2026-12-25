import { PlatformPriceQuote } from '@/types/domain';

export interface ItemMarketPrice {
  canonicalId: string;
  marketHashName: string;
  quotes: Partial<Record<PlatformPriceQuote['platform'], PlatformPriceQuote>>;
  fetchedAt: number;
}

/**
 * Unified Market Price Abstraction (Section 5.3 of TECHNICAL_DESIGN.md).
 * Phase 1: direct SteamDT / CSQAQ provider with user's personal API Key.
 * Phase 2: swap seamlessly to CloudCachedPriceProvider with zero client ledger changes.
 */
export interface IMarketPriceProvider {
  readonly providerName: 'STEAMDT' | 'CSQAQ' | 'CLOUD_GATEWAY';
  /** A provider may return a subset when some quotes are unavailable or the batch is capped. */
  fetchBatchPrices(marketHashNames: string[]): Promise<ItemMarketPrice[]>;
  healthCheck(): Promise<boolean>;
}
