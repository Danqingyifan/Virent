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

export interface ItemIntradayPricePoint {
  timestampSec: number;
  sellFloorCents: number;
}

export interface ItemIntradayCoverage {
  count: number;
  maxTimestampSec: number;
  lastFetchedAt: number;
}

const INTRADAY_RETENTION_SEC = 72 * 3600;
const LIVE_INTRADAY_BUCKET_SEC = 5 * 60;

let cachedAllHistory: Record<string, ItemPriceHistoryPoint[]> | null = null;
let cachedAllIntraday: Record<string, ItemIntradayPricePoint[]> | null = null;

export function invalidateItemPriceHistoryCache(): void {
  cachedAllHistory = null;
  cachedAllIntraday = null;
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
    `SELECT canonical_id,
            COUNT(*) AS cnt,
            MIN(price_date) AS min_date,
            MAX(price_date) AS max_date,
            MAX(CASE WHEN provider_source IN ('STEAMDT', 'CSQAQ') THEN fetched_at ELSE 0 END) AS last_fetched_at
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

function formatLocalDateFromSec(unixSec: number): string {
  const d = new Date(unixSec * 1000);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/**
 * Updates today's daily close in `item_price_history` whenever live batch quotes
 * arrive. New rows use `provider_source = 'LIVE_QUOTE'` and existing K-line rows
 * keep their original `provider_source` / `fetched_at` so live ticks never mask
 * the 24h full historical K-line refresh TTL.
 */
export function recordLiveDailyHistoryPoints(
  entries: readonly {
    canonicalId: string;
    sellFloorCents: number;
    fetchedAt: number;
  }[],
): number {
  if (entries.length === 0) return 0;
  ensureDatabaseInitialized();
  const sqlite = getSqliteDb();
  let written = 0;

  sqlite.withTransactionSync(() => {
    const stmt = sqlite.prepareSync(
      `INSERT INTO item_price_history (canonical_id, price_date, sell_floor_cents, provider_source, fetched_at)
       VALUES (?, ?, ?, 'LIVE_QUOTE', ?)
       ON CONFLICT(canonical_id, price_date) DO UPDATE SET
         sell_floor_cents = excluded.sell_floor_cents;`,
    );
    try {
      for (let i = 0; i < entries.length; i++) {
        const e = entries[i];
        if (!e.canonicalId || e.sellFloorCents <= 0 || e.fetchedAt <= 0) continue;
        stmt.executeSync([
          e.canonicalId,
          formatLocalDateFromSec(e.fetchedAt),
          Math.round(e.sellFloorCents),
          Math.floor(e.fetchedAt),
        ]);
        written += 1;
      }
    } finally {
      stmt.finalizeSync();
    }
  });

  if (written > 0) {
    cachedAllHistory = null;
  }
  return written;
}

/**
 * Loads all persisted per-item intraday price points (last ~72h),
 * grouped by canonicalId and sorted ascending by `timestampSec`.
 */
export function loadAllItemIntradayPrices(): Record<
  string,
  ItemIntradayPricePoint[]
> {
  if (cachedAllIntraday !== null) {
    return cachedAllIntraday;
  }
  ensureDatabaseInitialized();
  const rows = getSqliteDb().getAllSync<{
    canonical_id: string;
    timestamp_sec: number;
    sell_floor_cents: number;
  }>(
    `SELECT canonical_id, timestamp_sec, sell_floor_cents
     FROM item_intraday_prices
     WHERE sell_floor_cents > 0
     ORDER BY canonical_id ASC, timestamp_sec ASC;`,
  );
  const grouped: Record<string, ItemIntradayPricePoint[]> = {};
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    if (!row.canonical_id || row.timestamp_sec <= 0 || row.sell_floor_cents <= 0) {
      continue;
    }
    let bucket = grouped[row.canonical_id];
    if (!bucket) {
      bucket = [];
      grouped[row.canonical_id] = bucket;
    }
    bucket.push({
      timestampSec: Number(row.timestamp_sec),
      sellFloorCents: Number(row.sell_floor_cents),
    });
  }
  cachedAllIntraday = grouped;
  return grouped;
}

/**
 * Returns per-canonicalId hourly-sync freshness metadata (only rows fetched from
 * SteamDT hourly K-line `STEAMDT_HOURLY` count toward skipping hourly sync, so
 * live batch ticks never prevent the initial hourly backfill).
 */
export function getItemIntradayCoverage(): Record<string, ItemIntradayCoverage> {
  ensureDatabaseInitialized();
  const rows = getSqliteDb().getAllSync<{
    canonical_id: string;
    cnt: number;
    max_ts: number;
    last_fetched_at: number;
  }>(
    `SELECT canonical_id, COUNT(*) AS cnt, MAX(timestamp_sec) AS max_ts, MAX(fetched_at) AS last_fetched_at
     FROM item_intraday_prices
     WHERE provider_source = 'STEAMDT_HOURLY'
     GROUP BY canonical_id;`,
  );
  const out: Record<string, ItemIntradayCoverage> = {};
  for (const row of rows) {
    if (!row.canonical_id) continue;
    out[row.canonical_id] = {
      count: Number(row.cnt ?? 0),
      maxTimestampSec: Number(row.max_ts ?? 0),
      lastFetchedAt: Number(row.last_fetched_at ?? 0),
    };
  }
  return out;
}

/**
 * Upserts intraday price points for a single canonical item and prunes expired (>72h) rows.
 */
export function upsertItemIntradayPrices(
  canonicalId: string,
  points: readonly ItemIntradayPricePoint[],
  providerSource: 'STEAMDT_HOURLY' | 'STEAMDT' | 'CSQAQ' | 'CLOUD_GATEWAY',
  fetchedAt: number,
): number {
  if (!canonicalId || points.length === 0) return 0;
  ensureDatabaseInitialized();
  const sqlite = getSqliteDb();
  const cutoffSec = Math.max(0, Math.floor(fetchedAt) - INTRADAY_RETENTION_SEC);
  let written = 0;

  sqlite.withTransactionSync(() => {
    sqlite.runSync(
      `DELETE FROM item_intraday_prices WHERE timestamp_sec < ?;`,
      [cutoffSec],
    );
    const stmt = sqlite.prepareSync(
      `INSERT INTO item_intraday_prices (canonical_id, timestamp_sec, sell_floor_cents, provider_source, fetched_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(canonical_id, timestamp_sec) DO UPDATE SET
         sell_floor_cents = excluded.sell_floor_cents,
         provider_source = excluded.provider_source,
         fetched_at = excluded.fetched_at;`,
    );
    try {
      for (const pt of points) {
        if (
          !Number.isFinite(pt.timestampSec) ||
          pt.timestampSec < cutoffSec ||
          !Number.isFinite(pt.sellFloorCents) ||
          pt.sellFloorCents <= 0
        ) {
          continue;
        }
        stmt.executeSync([
          canonicalId,
          Math.floor(pt.timestampSec),
          Math.round(pt.sellFloorCents),
          providerSource,
          Math.floor(fetchedAt),
        ]);
        written += 1;
      }
    } finally {
      stmt.finalizeSync();
    }
  });

  if (cachedAllIntraday !== null && written > 0) {
    const mergedMap = new Map<number, number>();
    const existing = cachedAllIntraday[canonicalId];
    if (existing) {
      for (let i = 0; i < existing.length; i++) {
        if (existing[i].timestampSec >= cutoffSec) {
          mergedMap.set(existing[i].timestampSec, existing[i].sellFloorCents);
        }
      }
    }
    for (let i = 0; i < points.length; i++) {
      const pt = points[i];
      if (
        !Number.isFinite(pt.timestampSec) ||
        pt.timestampSec < cutoffSec ||
        !Number.isFinite(pt.sellFloorCents) ||
        pt.sellFloorCents <= 0
      ) {
        continue;
      }
      mergedMap.set(Math.floor(pt.timestampSec), Math.round(pt.sellFloorCents));
    }
    const merged = Array.from(mergedMap.entries())
      .sort(([a], [b]) => a - b)
      .map(([timestampSec, sellFloorCents]) => ({ timestampSec, sellFloorCents }));
    cachedAllIntraday = { ...cachedAllIntraday, [canonicalId]: merged };
  }

  return written;
}

/**
 * Records live batch quote snapshots as 5-minute bucketed intraday points so
 * both SteamDT and CSQAQ users progressively accumulate today's curve.
 */
export function recordLiveIntradayBatchPoints(
  entries: readonly {
    canonicalId: string;
    sellFloorCents: number;
    fetchedAt: number;
  }[],
  providerSource: 'STEAMDT' | 'CSQAQ' | 'CLOUD_GATEWAY',
): number {
  if (entries.length === 0) return 0;
  ensureDatabaseInitialized();
  const sqlite = getSqliteDb();
  let maxFetchedAt = 0;
  for (let i = 0; i < entries.length; i++) {
    if (entries[i].fetchedAt > maxFetchedAt) {
      maxFetchedAt = entries[i].fetchedAt;
    }
  }
  const cutoffSec = Math.max(0, Math.floor(maxFetchedAt) - INTRADAY_RETENTION_SEC);
  let written = 0;

  sqlite.withTransactionSync(() => {
    if (cutoffSec > 0) {
      sqlite.runSync(
        `DELETE FROM item_intraday_prices WHERE timestamp_sec < ?;`,
        [cutoffSec],
      );
    }
    const stmt = sqlite.prepareSync(
      `INSERT INTO item_intraday_prices (canonical_id, timestamp_sec, sell_floor_cents, provider_source, fetched_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(canonical_id, timestamp_sec) DO UPDATE SET
         sell_floor_cents = excluded.sell_floor_cents,
         fetched_at = excluded.fetched_at;`,
    );
    try {
      for (let i = 0; i < entries.length; i++) {
        const e = entries[i];
        if (!e.canonicalId || e.sellFloorCents <= 0 || e.fetchedAt <= 0) continue;
        const bucketSec =
          Math.floor(e.fetchedAt / LIVE_INTRADAY_BUCKET_SEC) *
          LIVE_INTRADAY_BUCKET_SEC;
        stmt.executeSync([
          e.canonicalId,
          bucketSec,
          Math.round(e.sellFloorCents),
          providerSource,
          Math.floor(e.fetchedAt),
        ]);
        written += 1;
      }
    } finally {
      stmt.finalizeSync();
    }
  });

  if (written > 0) {
    cachedAllIntraday = null;
  }
  return written;
}
