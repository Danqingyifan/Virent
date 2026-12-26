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

function dateKeyToEpochDay(dateKey: string): number {
  const y = Number.parseInt(dateKey.slice(0, 4), 10);
  const m = Number.parseInt(dateKey.slice(5, 7), 10);
  const d = Number.parseInt(dateKey.slice(8, 10), 10);
  return Math.floor(Date.UTC(y, (m || 1) - 1, d || 1) / 86_400_000);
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
  const cutoffEpochDay = cutoffKey ? dateKeyToEpochDay(cutoffKey) : null;

  interface Bucket {
    canonicalId: string;
    representativeAssetId: string;
    count: number;
    totalValueCents: number;
  }

  const groups = new Map<string, Bucket>();
  for (let i = 0; i < assets.length; i++) {
    const asset = assets[i];
    if (asset.status === 'SETTLED') continue;
    const m = metricsByAssetId[asset.id];
    const valueCents = Math.max(0, m?.marketFloorValueCents ?? asset.purchaseCostCents);

    const existing = groups.get(asset.canonicalId);
    if (existing) {
      existing.count += 1;
      existing.totalValueCents += valueCents;
    } else {
      groups.set(asset.canonicalId, {
        canonicalId: asset.canonicalId,
        representativeAssetId: asset.id,
        count: 1,
        totalValueCents: valueCents,
      });
    }
  }

  const rows: HoldingMoverRow[] = [];
  for (const g of groups.values()) {
    const unitValueCents = Math.round(g.totalValueCents / g.count);
    const series = itemPriceHistory[g.canonicalId];

    if (range === '1D') {
      const intraday = itemIntradayPrices?.[g.canonicalId];
      let openPriceCents: number | null = null;
      const pts: { ts: number; price: number }[] = [];

      if (intraday && intraday.length > 0) {
        let lastBeforeMidnight: number | null = null;
        for (let i = 0; i < intraday.length; i++) {
          const p = intraday[i];
          if (p.timestampSec <= todayStartSec) {
            if (todayStartSec - p.timestampSec <= 24 * 3600) {
              lastBeforeMidnight = p.sellFloorCents;
            }
          } else if (p.timestampSec <= nowSec) {
            pts.push({ ts: p.timestampSec, price: p.sellFloorCents });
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

      const rawVals: number[] = [];
      const rawXs: number[] = [];
      if (openPriceCents !== null && openPriceCents > 0) {
        rawVals.push(openPriceCents);
        rawXs.push(0);
      }
      for (let i = 0; i < pts.length; i++) {
        const frac = Math.max(
          0,
          Math.min(nowFrac, (pts[i].ts - todayStartSec) / dayDurationSec),
        );
        rawVals.push(pts[i].price);
        rawXs.push(frac);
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

      if (unitValueCents > 0 && rawVals.length >= 2 && rawVals[0] > 0) {
        const startUnitCents = rawVals[0];
        const unitDeltaCents = unitValueCents - startUnitCents;
        const deltaCents = unitDeltaCents * g.count;
        const deltaPct = (unitDeltaCents / startUnitCents) * 100;
        const down = downsampleSeriesWithX(rawVals, MAX_SPARKLINE_POINTS, rawXs);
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
          baselineValue: startUnitCents,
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

    let startRawCents: number | null = null;
    let rawWindow: number[] = [];
    let lastRawDate: string | null = null;

    if (series && series.length > 0) {
      if (cutoffKey === null) {
        startRawCents = series[0].sellFloorCents;
        rawWindow = series.map((p) => p.sellFloorCents);
        lastRawDate = series[series.length - 1].priceDate;
      } else {
        // Find latest point on or before cutoffKey (binary search)
        let lo = 0;
        let hi = series.length - 1;
        let beforeIdx = -1;
        while (lo <= hi) {
          const mid = (lo + hi) >> 1;
          if (series[mid].priceDate <= cutoffKey) {
            beforeIdx = mid;
            lo = mid + 1;
          } else {
            hi = mid - 1;
          }
        }

        const sliceStart = beforeIdx + 1;
        if (
          beforeIdx >= 0 &&
          cutoffEpochDay !== null &&
          cutoffEpochDay - dateKeyToEpochDay(series[beforeIdx].priceDate) <= LOOKBACK_DAYS
        ) {
          startRawCents = series[beforeIdx].sellFloorCents;
          rawWindow.push(startRawCents);
          lastRawDate = series[beforeIdx].priceDate;
        }

        for (let idx = sliceStart; idx < series.length; idx++) {
          rawWindow.push(series[idx].sellFloorCents);
          lastRawDate = series[idx].priceDate;
        }

        if (startRawCents === null && rawWindow.length > 0) {
          startRawCents = rawWindow[0];
        }
      }
    }

    if (unitValueCents > 0 && startRawCents !== null && startRawCents > 0 && rawWindow.length > 0) {
      const startUnitCents = startRawCents;
      const unitDeltaCents = unitValueCents - startUnitCents;
      const deltaCents = unitDeltaCents * g.count;
      const deltaPct =
        startUnitCents > 0 ? (unitDeltaCents / startUnitCents) * 100 : null;

      // Append current live unit value when it differs from the last historical close
      // OR when the single historical point is from an earlier day (flat 0% change).
      const scaledSeries = [...rawWindow];
      if (
        unitValueCents > 0 &&
        (scaledSeries[scaledSeries.length - 1] !== unitValueCents ||
          (scaledSeries.length === 1 && lastRawDate !== null && lastRawDate < todayKey))
      ) {
        scaledSeries.push(unitValueCents);
      }

      const sparklineValues =
        scaledSeries.length >= 2
          ? downsampleSeriesWithX(scaledSeries, MAX_SPARKLINE_POINTS).values
          : [];

      rows.push({
        canonicalId: g.canonicalId,
        representativeAssetId: g.representativeAssetId,
        count: g.count,
        unitValueCents,
        totalValueCents: g.totalValueCents,
        deltaCents: scaledSeries.length >= 2 ? deltaCents : null,
        deltaPct: scaledSeries.length >= 2 ? deltaPct : null,
        sparklineValues,
        baselineValue: scaledSeries.length >= 2 ? startUnitCents : null,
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
