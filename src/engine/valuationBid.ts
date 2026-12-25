import type {
  PlatformPriceQuote,
  PriceSnapshotRecord,
  ValuationPlatform,
} from '@/types/domain';

export interface ResolvedBuyBid {
  buyBidCents: number;
  bidPlatform: ValuationPlatform | null;
}

export function isSaneBuyBid(
  rawBid: number | null | undefined,
  rawSell: number | null | undefined,
): rawBid is number {
  if (typeof rawBid !== 'number' || !Number.isFinite(rawBid) || rawBid <= 0) {
    return false;
  }
  // Reject abnormal custom float/pattern buy orders that exceed the same platform's lowest ask
  if (
    typeof rawSell === 'number' &&
    Number.isFinite(rawSell) &&
    rawSell > 0 &&
    rawBid > rawSell
  ) {
    return false;
  }
  return true;
}

/**
 * Selects the first positive, non-abnormal buy bid across platforms, starting from primaryPlatform.
 * When valuating on RMB trading platforms (BUFF/UUYP/C5), never falls back to
 * Steam wallet bids. Skips bids exceeding the same platform's sell floor (e.g. C5/UUYP custom bids).
 * Returns 0 with null platform when no eligible bid exists.
 */
export function selectBestBuyBid(
  quotes: Partial<Record<ValuationPlatform, PlatformPriceQuote>>,
  primaryPlatform: ValuationPlatform,
): ResolvedBuyBid {
  const candidates: ValuationPlatform[] = [primaryPlatform, 'BUFF', 'UUYP', 'C5'];

  const seen = new Set<ValuationPlatform>();
  for (const platform of candidates) {
    if (platform !== 'BUFF' && platform !== 'UUYP' && platform !== 'C5') {
      continue;
    }
    if (seen.has(platform)) continue;
    seen.add(platform);

    const rawBid = quotes[platform]?.buyBidCents;
    const rawSell = quotes[platform]?.sellFloorCents;
    if (isSaneBuyBid(rawBid, rawSell)) {
      return { buyBidCents: Math.round(rawBid), bidPlatform: platform };
    }
  }

  return { buyBidCents: 0, bidPlatform: null };
}

/**
 * Resolves the effective buy bid and source platform for a price snapshot.
 * Prefers live platformPrices so cross-platform fallback always applies,
 * falling back to the top-level buyBidCents field only when platformPrices is empty.
 */
export function resolveSnapshotBid(
  quote: PriceSnapshotRecord | undefined,
): { bidCents: number; bidPlatform: ValuationPlatform | null } {
  if (!quote) {
    return { bidCents: 0, bidPlatform: null };
  }

  if (Object.keys(quote.platformPrices).length > 0) {
    const picked = selectBestBuyBid(quote.platformPrices, quote.primaryPlatform);
    return { bidCents: picked.buyBidCents, bidPlatform: picked.bidPlatform };
  }

  if (isSaneBuyBid(quote.buyBidCents, quote.sellFloorCents)) {
    return { bidCents: quote.buyBidCents, bidPlatform: quote.primaryPlatform };
  }

  return { bidCents: 0, bidPlatform: null };
}
