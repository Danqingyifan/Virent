import type {
  ItemIntradayPricePoint,
  ItemPriceHistoryPoint,
} from '@/db/repositories/priceHistoryRepo';
import {
  getLocalDayBounds,
  type NavRangeKey,
  toLocalDateKey,
} from '@/engine/navHistory';
import type {
  AssetComputedMetrics,
  AssetRecord,
} from '@/types/domain';

export type HoldingMoverSortKey =
  | 'VALUE_DESC'
  | 'PCT_DESC'
  | 'PCT_ASC'
  | 'DELTA_DESC'
  | 'DELTA_ASC'
  | 'NAME_ASC';

export interface HoldingMoverRow {
  canonicalId: string;
  representativeAssetId: string;
  count: number;
  unitValueCents: number;
  totalValueCents: number;
  /** Real period change across the held count; null when no real K-line history exists. */
  deltaCents: number | null;
  deltaPct: number | null;
  sparklineValues: number[];
  /** Optional normalized [0..1] X positions for 1D intraday sparklines */
  sparklineXFractions?: number[];
  baselineValue: number | null;
}

const MAX_SPARKLINE_POINTS = 24;
const LOOKBACK_DAYS = 30;
const LOOKAHEAD_DAYS = 7;

function dateKeyToEpochDay(dateKey: string): number {
  const y = Number.parseInt(dateKey.slice(0, 4), 10);
  const m = Number.parseInt(dateKey.slice(5, 7), 10);
  const d = Number.parseInt(dateKey.slice(8, 10), 10);
  return Math.floor(Date.UTC(y, (m || 1) - 1, d || 1) / 86_400_000);
}

/**
 * Looks up the daily K-line price on or immediately before `targetDateKey`
 * (within LOOKBACK_DAYS), with an optional short lookahead fallback for purchase dates.
 */
function lookupDailyPriceAtOrBefore(
  series: readonly ItemPriceHistoryPoint[] | undefined,
  targetDateKey: string,
  allowLookahead = false,
): { priceCents: number; priceDate: string; idx: number } | null {
  if (!series || series.length === 0) return null;
  const targetEpoch = dateKeyToEpochDay(targetDateKey);
  let lo = 0;
  let hi = series.length - 1;
  let beforeIdx = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (series[mid].priceDate <= targetDateKey) {
      beforeIdx = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  if (
    beforeIdx >= 0 &&
    targetEpoch - dateKeyToEpochDay(series[beforeIdx].priceDate) <= LOOKBACK_DAYS &&
    series[beforeIdx].sellFloorCents > 0
  ) {
    return {
      priceCents: series[beforeIdx].sellFloorCents,
      priceDate: series[beforeIdx].priceDate,
      idx: beforeIdx,
    };
  }
  if (allowLookahead) {
    const nextIdx = beforeIdx + 1;
    if (
      nextIdx < series.length &&
      dateKeyToEpochDay(series[nextIdx].priceDate) - targetEpoch <= LOOKAHEAD_DAYS &&
      series[nextIdx].sellFloorCents > 0
    ) {
      return {
        priceCents: series[nextIdx].sellFloorCents,
        priceDate: series[nextIdx].priceDate,
        idx: nextIdx,
      };
    }
  }
  return null;
}

function addLocalDays(dateKey: string, days: number): string {
  const y = Number.parseInt(dateKey.slice(0, 4), 10);
  const m = Number.parseInt(dateKey.slice(5, 7), 10);
  const d = Number.parseInt(dateKey.slice(8, 10), 10);
  const dt = new Date(y, (m || 1) - 1, d || 1, 0, 0, 0, 0);
  dt.setDate(dt.getDate() + days);
  const yy = dt.getFullYear();
  const mm = String(dt.getMonth() + 1).padStart(2, '0');
  const dd = String(dt.getDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

function getCutoffDateKey(range: NavRangeKey, nowSec: number): string | null {
  if (range === 'MAX' || range === '1D') return null;
  const todayKey = toLocalDateKey(nowSec);
  if (range === '1W') return addLocalDays(todayKey, -7);
  if (range === '1M') return addLocalDays(todayKey, -30);
  if (range === '3M') return addLocalDays(todayKey, -90);
  if (range === '1Y') return addLocalDays(todayKey, -365);
  const year = new Date(nowSec * 1000).getFullYear();
  return `${year}-01-01`;
}

/**
 * Downsamples a numeric series (and optional aligned x-fractions) to at most `maxPoints`
 * while strictly preserving the first, last, global min, and global max values.
 */
function downsampleSeriesWithX(
  values: readonly number[],
  maxPoints: number,
  xFractions?: readonly number[],
): { values: number[]; xFractions?: number[] } {
  if (values.length <= maxPoints) {
    return {
      values: [...values],
      xFractions: xFractions ? [...xFractions] : undefined,
    };
  }

  let minIdx = 0;
  let maxIdx = 0;
  for (let i = 1; i < values.length; i++) {
    if (values[i] < values[minIdx]) minIdx = i;
    if (values[i] > values[maxIdx]) maxIdx = i;
  }

  const chosen = new Set<number>([0, values.length - 1, minIdx, maxIdx]);
  const slots = Math.max(2, maxPoints - 2);
  for (let s = 1; s < slots; s++) {
    const idx = Math.round((s / slots) * (values.length - 1));
    chosen.add(idx);
  }

  let sorted = Array.from(chosen).sort((a, b) => a - b);
  if (sorted.length > maxPoints) {
    const mandatory = new Set([0, values.length - 1, minIdx, maxIdx]);
    const optional = sorted.filter((idx) => !mandatory.has(idx));
    const keepOptionalCount = Math.max(0, maxPoints - mandatory.size);
    const trimmed = new Set<number>(mandatory);
    for (let i = 0; i < keepOptionalCount; i++) {
      const pick = optional[Math.floor((i * optional.length) / keepOptionalCount)];
      if (pick !== undefined) trimmed.add(pick);
    }
    sorted = Array.from(trimmed).sort((a, b) => a - b);
  }

  return {
    values: sorted.map((idx) => values[idx]),
    xFractions: xFractions ? sorted.map((idx) => xFractions[idx]) : undefined,
  };
}

export interface BuildHoldingMoversParams {
  assets: readonly AssetRecord[];
  metricsByAssetId: Record<string, AssetComputedMetrics>;
  itemPriceHistory: Record<string, readonly ItemPriceHistoryPoint[]>;
  itemIntradayPrices?: Record<string, readonly ItemIntradayPricePoint[]>;
  range: NavRangeKey;
  nowSec: number;
}

export function buildHoldingMovers(
  params: BuildHoldingMoversParams,
): HoldingMoverRow[] {
  const {
    assets,
    metricsByAssetId,
    itemPriceHistory,
    itemIntradayPrices,
    range,
    nowSec,
  } = params;

  const { todayKey, todayStartSec, dayDurationSec } = getLocalDayBounds(nowSec);
  const nowFrac = Math.max(
    0.008,
    Math.min(1, (nowSec - todayStartSec) / dayDurationSec),
  );
  const cutoffKey = getCutoffDateKey(range, nowSec);

  interface OwnedLot {
    asset: AssetRecord;
    valueCents: number;
    startSec: number;
    startDateKey: string | null;
    hasRealCost: boolean;
  }

  interface Bucket {
    canonicalId: string;
    representativeAssetId: string;
    count: number;
    totalValueCents: number;
    lots: OwnedLot[];
  }

  const groups = new Map<string, Bucket>();
  for (let i = 0; i < assets.length; i++) {
    const asset = assets[i];
    if (asset.status === 'SETTLED') continue;
    const m = metricsByAssetId[asset.id];
    const valueCents = Math.max(0, m?.marketFloorValueCents ?? asset.purchaseCostCents);
    const startSec =
      asset.purchaseTime > 0
        ? asset.purchaseTime
        : asset.createdAt > 0
          ? asset.createdAt
          : 0;
    const lot: OwnedLot = {
      asset,
      valueCents,
      startSec,
      startDateKey: startSec > 0 ? toLocalDateKey(startSec) : null,
      hasRealCost:
        asset.costSource !== 'UNLINKED' && asset.purchaseCostCents > 0,
    };

    const existing = groups.get(asset.canonicalId);
    if (existing) {
      existing.count += 1;
      existing.totalValueCents += valueCents;
      existing.lots.push(lot);
    } else {
      groups.set(asset.canonicalId, {
        canonicalId: asset.canonicalId,
        representativeAssetId: asset.id,
        count: 1,
        totalValueCents: valueCents,
        lots: [lot],
      });
    }
  }

  const rows: HoldingMoverRow[] = [];
  for (const g of groups.values()) {
    const unitValueCents = Math.round(g.totalValueCents / g.count);
    const series = itemPriceHistory[g.canonicalId];

    // ------------------------------------------------------------------
    // Strictly Position-Scoped Holdings Performance (Plan A):
    // Never attribute pre-purchase market swings to the user's holding.
    // ------------------------------------------------------------------
    if (range === '1D') {
      const intraday = itemIntradayPrices?.[g.canonicalId];
      let openPriceCents: number | null = null;
      const todayPts: { ts: number; price: number }[] = [];

      if (intraday && intraday.length > 0) {
        let lastBeforeMidnight: number | null = null;
        for (let i = 0; i < intraday.length; i++) {
          const p = intraday[i];
          if (p.timestampSec <= todayStartSec) {
            if (todayStartSec - p.timestampSec <= 24 * 3600) {
              lastBeforeMidnight = p.sellFloorCents;
            }
          } else if (p.timestampSec <= nowSec) {
            todayPts.push({ ts: p.timestampSec, price: p.sellFloorCents });
          }
        }
        if (lastBeforeMidnight !== null) {
          openPriceCents = lastBeforeMidnight;
        }
      }

      if (openPriceCents === null && series && series.length > 0) {
        const todayEpoch = dateKeyToEpochDay(todayKey);
        for (let i = series.length - 1; i >= 0; i--) {
          if (series[i].priceDate < todayKey) {
            if (todayEpoch - dateKeyToEpochDay(series[i].priceDate) <= LOOKBACK_DAYS) {
              openPriceCents = series[i].sellFloorCents;
            }
            break;
          }
        }
      }

      let knownStartCents = 0;
      let knownEndCents = 0;
      let baselinedCount = 0;
      let allBoughtToday = true;
      let earliestTodayStartSec = Infinity;

      for (let i = 0; i < g.lots.length; i++) {
        const lot = g.lots[i];
        if (lot.valueCents <= 0) continue;
        const boughtToday = lot.startSec > todayStartSec;
        if (!boughtToday) {
          allBoughtToday = false;
        } else if (lot.startSec < earliestTodayStartSec) {
          earliestTodayStartSec = lot.startSec;
        }

        let lotStart: number | null = null;
        if (boughtToday) {
          if (lot.hasRealCost) {
            lotStart = lot.asset.purchaseCostCents;
          } else {
            const tickAtBuy = todayPts.find((p) => p.ts >= lot.startSec);
            lotStart = tickAtBuy ? tickAtBuy.price : openPriceCents;
          }
        } else {
          lotStart = openPriceCents;
        }

        if (lotStart !== null && lotStart > 0) {
          knownStartCents += lotStart;
          knownEndCents += lot.valueCents;
          baselinedCount += 1;
        }
      }

      const avgBaselineUnit =
        baselinedCount > 0 ? Math.round(knownStartCents / baselinedCount) : null;

      const rawVals: number[] = [];
      const rawXs: number[] = [];
      if (allBoughtToday && Number.isFinite(earliestTodayStartSec)) {
        const startFrac = Math.max(
          0,
          Math.min(nowFrac, (earliestTodayStartSec - todayStartSec) / dayDurationSec),
        );
        if (avgBaselineUnit !== null && avgBaselineUnit > 0) {
          rawVals.push(avgBaselineUnit);
          rawXs.push(startFrac);
        }
        for (let i = 0; i < todayPts.length; i++) {
          if (todayPts[i].ts < earliestTodayStartSec) continue;
          const frac = Math.max(
            startFrac,
            Math.min(nowFrac, (todayPts[i].ts - todayStartSec) / dayDurationSec),
          );
          rawVals.push(todayPts[i].price);
          rawXs.push(frac);
        }
      } else {
        if (openPriceCents !== null && openPriceCents > 0) {
          rawVals.push(openPriceCents);
          rawXs.push(0);
        }
        for (let i = 0; i < todayPts.length; i++) {
          const frac = Math.max(
            0,
            Math.min(nowFrac, (todayPts[i].ts - todayStartSec) / dayDurationSec),
          );
          rawVals.push(todayPts[i].price);
          rawXs.push(frac);
        }
      }

      if (unitValueCents > 0 && rawVals.length > 0) {
        const lastX = rawXs[rawXs.length - 1];
        if (
          rawVals.length === 1 ||
          nowFrac - lastX >= 0.002 ||
          rawVals[rawVals.length - 1] !== unitValueCents
        ) {
          rawVals.push(unitValueCents);
          rawXs.push(nowFrac);
        }
      }

      if (baselinedCount > 0 && knownStartCents > 0 && unitValueCents > 0) {
        const deltaCents = knownEndCents - knownStartCents;
        const deltaPct = (deltaCents / knownStartCents) * 100;
        const down =
          rawVals.length >= 2
            ? downsampleSeriesWithX(rawVals, MAX_SPARKLINE_POINTS, rawXs)
            : { values: [], xFractions: undefined };
        rows.push({
          canonicalId: g.canonicalId,
          representativeAssetId: g.representativeAssetId,
          count: g.count,
          unitValueCents,
          totalValueCents: g.totalValueCents,
          deltaCents,
          deltaPct,
          sparklineValues: down.values,
          sparklineXFractions: down.xFractions,
          baselineValue: down.values.length >= 2 ? avgBaselineUnit : null,
        });
      } else {
        rows.push({
          canonicalId: g.canonicalId,
          representativeAssetId: g.representativeAssetId,
          count: g.count,
          unitValueCents,
          totalValueCents: g.totalValueCents,
          deltaCents: null,
          deltaPct: null,
          sparklineValues: [],
          baselineValue: null,
        });
      }
      continue;
    }

    // Multi-day ranges: 'MAX' or '1W' | '1M' | '3M' | 'YTD' | '1Y'
    const marketAtCutoff =
      cutoffKey !== null ? lookupDailyPriceAtOrBefore(series, cutoffKey, true) : null;
    const firstInWindow =
      !marketAtCutoff && cutoffKey !== null && series && series.length > 0
        ? series.find(
            (pt) =>
              pt.priceDate >= cutoffKey &&
              pt.priceDate < todayKey &&
              pt.sellFloorCents > 0,
          ) ?? null
        : null;
    const periodMarketStartCents =
      marketAtCutoff?.priceCents ?? firstInWindow?.sellFloorCents ?? null;

    let knownStartCents = 0;
    let knownEndCents = 0;
    let baselinedCount = 0;
    let allClampedToPurchase = true;
    let earliestPurchaseDateKey: string | null = null;

    for (let i = 0; i < g.lots.length; i++) {
      const lot = g.lots[i];
      if (lot.valueCents <= 0) continue;
      if (
        lot.startDateKey &&
        (earliestPurchaseDateKey === null || lot.startDateKey < earliestPurchaseDateKey)
      ) {
        earliestPurchaseDateKey = lot.startDateKey;
      }

      const boughtAfterCutoff =
        range === 'MAX' ||
        (cutoffKey !== null &&
          lot.startDateKey !== null &&
          lot.startDateKey > cutoffKey);

      if (!boughtAfterCutoff) {
        allClampedToPurchase = false;
      }

      let lotStart: number | null = null;
      if (boughtAfterCutoff) {
        if (lot.hasRealCost) {
          lotStart = lot.asset.purchaseCostCents;
        } else if (lot.startDateKey) {
          lotStart =
            lookupDailyPriceAtOrBefore(series, lot.startDateKey, true)
              ?.priceCents ?? null;
        }
      } else {
        lotStart = periodMarketStartCents;
      }

      if (lotStart !== null && lotStart > 0) {
        knownStartCents += lotStart;
        knownEndCents += lot.valueCents;
        baselinedCount += 1;
      }
    }

    if (baselinedCount === 0 || knownStartCents <= 0 || unitValueCents <= 0) {
      rows.push({
        canonicalId: g.canonicalId,
        representativeAssetId: g.representativeAssetId,
        count: g.count,
        unitValueCents,
        totalValueCents: g.totalValueCents,
        deltaCents: null,
        deltaPct: null,
        sparklineValues: [],
        baselineValue: null,
      });
      continue;
    }

    const deltaCents = knownEndCents - knownStartCents;
    const deltaPct = (deltaCents / knownStartCents) * 100;
    const avgBaselineUnit = Math.round(knownStartCents / baselinedCount);

    // Build sparkline strictly from effective ownership start (never pre-purchase history)
    const rawWindow: number[] = [];
    let lastRawDate: string | null = null;

    if (allClampedToPurchase) {
      if (series && series.length > 0 && earliestPurchaseDateKey) {
        rawWindow.push(avgBaselineUnit);
        lastRawDate = earliestPurchaseDateKey;
        for (let idx = 0; idx < series.length; idx++) {
          const pt = series[idx];
          if (pt.priceDate > earliestPurchaseDateKey && pt.sellFloorCents > 0) {
            rawWindow.push(pt.sellFloorCents);
            lastRawDate = pt.priceDate;
          }
        }
      }
    } else if (series && series.length > 0 && cutoffKey !== null) {
      if (marketAtCutoff) {
        rawWindow.push(marketAtCutoff.priceCents);
        lastRawDate = marketAtCutoff.priceDate;
        for (let idx = marketAtCutoff.idx + 1; idx < series.length; idx++) {
          rawWindow.push(series[idx].sellFloorCents);
          lastRawDate = series[idx].priceDate;
        }
      } else {
        for (let idx = 0; idx < series.length; idx++) {
          if (series[idx].priceDate >= cutoffKey) {
            rawWindow.push(series[idx].sellFloorCents);
            lastRawDate = series[idx].priceDate;
          }
        }
      }
    }

    if (
      rawWindow.length > 0 &&
      (rawWindow[rawWindow.length - 1] !== unitValueCents ||
        (rawWindow.length === 1 && lastRawDate !== null && lastRawDate < todayKey))
    ) {
      rawWindow.push(unitValueCents);
    }

    const sparklineValues =
      rawWindow.length >= 2
        ? downsampleSeriesWithX(rawWindow, MAX_SPARKLINE_POINTS).values
        : [];

    rows.push({
      canonicalId: g.canonicalId,
      representativeAssetId: g.representativeAssetId,
      count: g.count,
      unitValueCents,
      totalValueCents: g.totalValueCents,
      deltaCents,
      deltaPct,
      sparklineValues,
      baselineValue: sparklineValues.length >= 2 ? avgBaselineUnit : null,
    });
  }

  return rows;
}

export function sortHoldingMovers(
  rows: readonly HoldingMoverRow[],
  sortKey: HoldingMoverSortKey,
  getName: (canonicalId: string) => string,
): HoldingMoverRow[] {
  const out = [...rows];
  out.sort((a, b) => {
    switch (sortKey) {
      case 'VALUE_DESC':
        return b.totalValueCents - a.totalValueCents;
      case 'PCT_DESC': {
        if (a.deltaPct === null && b.deltaPct === null) return b.totalValueCents - a.totalValueCents;
        if (a.deltaPct === null) return 1;
        if (b.deltaPct === null) return -1;
        return b.deltaPct - a.deltaPct;
      }
      case 'PCT_ASC': {
        if (a.deltaPct === null && b.deltaPct === null) return b.totalValueCents - a.totalValueCents;
        if (a.deltaPct === null) return 1;
        if (b.deltaPct === null) return -1;
        return a.deltaPct - b.deltaPct;
      }
      case 'DELTA_DESC': {
        if (a.deltaCents === null && b.deltaCents === null) return b.totalValueCents - a.totalValueCents;
        if (a.deltaCents === null) return 1;
        if (b.deltaCents === null) return -1;
        return b.deltaCents - a.deltaCents;
      }
      case 'DELTA_ASC': {
        if (a.deltaCents === null && b.deltaCents === null) return b.totalValueCents - a.totalValueCents;
        if (a.deltaCents === null) return 1;
        if (b.deltaCents === null) return -1;
        return a.deltaCents - b.deltaCents;
      }
      case 'NAME_ASC':
        return getName(a.canonicalId).localeCompare(getName(b.canonicalId));
    }
  });
  return out;
}
