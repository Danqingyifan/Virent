import {
  ensureDatabaseInitialized,
  getSqliteDb,
  registerDatabaseResetListener,
} from '@/db/client';

export interface ItemPriceHistoryPoint {
  priceDate: string; // 'YYYY-MM-DD'
  sellFloorCents: number;
}

export interface ItemPriceHistoryCoverage {
  count: number;
  minDate: string;
  maxDate: string;
  lastFetchedAt: number;
}

let cachedAllHistory: Record<string, ItemPriceHistoryPoint[]> | null = null;

export function invalidateItemPriceHistoryCache(): void {
  cachedAllHistory = null;
}

registerDatabaseResetListener(invalidateItemPriceHistoryCache);

/**
 * Loads all persisted per-item daily historical price points grouped by canonicalId
 * and sorted ascending by `priceDate`. Uses raw SQL ordered by the unique index
 * `(canonical_id, price_date)` and caches in memory until mutated.
 */
export function loadAllItemPriceHistory(): Record<string, ItemPriceHistoryPoint[]> {
  if (cachedAllHistory !== null) {
    return cachedAllHistory;
  }
  ensureDatabaseInitialized();
  const rows = getSqliteDb().getAllSync<{
    canonical_id: string;
    price_date: string;
    sell_floor_cents: number;
  }>(
    `SELECT canonical_id, price_date, sell_floor_cents
     FROM item_price_history
     WHERE sell_floor_cents > 0
     ORDER BY canonical_id ASC, price_date ASC;`,
  );
  const grouped: Record<string, ItemPriceHistoryPoint[]> = {};

  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    if (!row.canonical_id || !row.price_date || row.sell_floor_cents <= 0) continue;
    let bucket = grouped[row.canonical_id];
    if (!bucket) {
      bucket = [];
      grouped[row.canonical_id] = bucket;
    }
    bucket.push({
      priceDate: row.price_date,
      sellFloorCents: row.sell_floor_cents,
    });
  }

  cachedAllHistory = grouped;
  return grouped;
}

/**
 * Returns per-canonicalId coverage stats for deciding incremental historical refreshes.
 */
export function getItemPriceHistoryCoverage(): Record<
  string,
  ItemPriceHistoryCoverage
> {
  ensureDatabaseInitialized();
  const rows = getSqliteDb().getAllSync<{
    canonical_id: string;
    cnt: number;
    min_date: string;
    max_date: string;
    last_fetched_at: number;
  }>(
    `SELECT canonical_id, COUNT(*) AS cnt, MIN(price_date) AS min_date, MAX(price_date) AS max_date, MAX(fetched_at) AS last_fetched_at
     FROM item_price_history
     GROUP BY canonical_id;`,
  );

  const out: Record<string, ItemPriceHistoryCoverage> = {};
  for (const row of rows) {
    if (!row.canonical_id) continue;
    out[row.canonical_id] = {
      count: Number(row.cnt ?? 0),
      minDate: row.min_date,
      maxDate: row.max_date,
      lastFetchedAt: Number(row.last_fetched_at ?? 0),
    };
  }
  return out;
}

/**
 * Upserts daily historical prices for a single canonical item atomically.
 */
export function upsertItemPriceHistory(
  canonicalId: string,
  points: readonly ItemPriceHistoryPoint[],
  providerSource: 'STEAMDT' | 'CSQAQ',
  fetchedAt: number,
): number {
  if (!canonicalId || points.length === 0) return 0;
  ensureDatabaseInitialized();
  const sqlite = getSqliteDb();
  let written = 0;

  sqlite.withTransactionSync(() => {
    const stmt = sqlite.prepareSync(
      `INSERT INTO item_price_history (canonical_id, price_date, sell_floor_cents, provider_source, fetched_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(canonical_id, price_date) DO UPDATE SET
         sell_floor_cents = excluded.sell_floor_cents,
         provider_source = excluded.provider_source,
         fetched_at = excluded.fetched_at;`,
    );
    try {
      for (const point of points) {
        if (!point.priceDate || !Number.isFinite(point.sellFloorCents) || point.sellFloorCents <= 0) {
          continue;
        }
        stmt.executeSync([
          canonicalId,
          point.priceDate,
          Math.round(point.sellFloorCents),
          providerSource,
          fetchedAt,
        ]);
        written += 1;
      }
    } finally {
      stmt.finalizeSync();
    }
  });

  if (cachedAllHistory !== null && written > 0) {
    // Incremental in-place merge avoids wiping & re-reading 50k+ rows during sync
    const mergedMap = new Map<string, number>();
    const existing = cachedAllHistory[canonicalId];
    if (existing) {
      for (let i = 0; i < existing.length; i++) {
        mergedMap.set(existing[i].priceDate, existing[i].sellFloorCents);
      }
    }
    for (let i = 0; i < points.length; i++) {
      const point = points[i];
      if (!point.priceDate || !Number.isFinite(point.sellFloorCents) || point.sellFloorCents <= 0) {
        continue;
      }
      mergedMap.set(point.priceDate, Math.round(point.sellFloorCents));
    }
    const merged = Array.from(mergedMap.entries())
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([priceDate, sellFloorCents]) => ({ priceDate, sellFloorCents }));
    cachedAllHistory = { ...cachedAllHistory, [canonicalId]: merged };
  }
  return written;
}
