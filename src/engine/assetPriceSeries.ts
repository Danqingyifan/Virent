import type {
  ItemIntradayPricePoint,
  ItemPriceHistoryPoint,
} from '@/db/repositories/priceHistoryRepo';
import {
  formatLocalTimeHHMM,
  getLocalDayBounds,
  type NavRangeKey,
  toLocalDateKey,
} from '@/engine/navHistory';
import type { AssetStatus, RentalOrderRecord } from '@/types/domain';

export interface AssetPriceChartPoint {
  date: string; // 'YYYY-MM-DD' for daily ranges, or 'HH:mm' for 1D intraday
  priceCents: number;
  /** Normalized [0..1] horizontal plot position across 00:00..24:00 for 1D intraday */
  xFraction?: number;
}

export interface AssetPriceSeriesResult {
  points: AssetPriceChartPoint[];
  hasCurveData: boolean;
  startPriceCents: number;
  endPriceCents: number;
  deltaCents: number;
  deltaPct: number | null;
  isPositive: boolean;
  periodLowCents: number | null;
  periodHighCents: number | null;
  weekLowCents: number | null;
  weekHighCents: number | null;
  yearLowCents: number | null;
  yearHighCents: number | null;
  allTimeLowCents: number | null;
  allTimeHighCents: number | null;
  purchaseCostCents: number | null;
  purchaseDateKey: string | null;
  /** Index of the chart point closest to purchase date when it falls within the visible range */
  purchasePointIndex: number | null;
}

export interface BuildAssetPriceSeriesParams {
  history: readonly ItemPriceHistoryPoint[] | undefined;
  intradayHistory?: readonly ItemIntradayPricePoint[] | undefined;
  liveFloorCents: number;
  purchaseCostCents: number;
  purchaseTime: number;
  status: AssetStatus;
  settledPriceCents: number | null;
  settledTime: number | null;
  range: NavRangeKey;
  nowSec: number;
}

export interface AssetRentalChartPoint {
  key: string;
  label: string;
  amountCents: number;
  orderCount: number;
}

const MONTH_SHORT_EN = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
] as const;

function parseDateParts(dateKey: string): { y: number; m: number; d: number } {
  return {
    y: Number.parseInt(dateKey.slice(0, 4), 10) || 1970,
    m: Number.parseInt(dateKey.slice(5, 7), 10) || 1,
    d: Number.parseInt(dateKey.slice(8, 10), 10) || 1,
  };
}

function addLocalDays(dateKey: string, deltaDays: number): string {
  const { y, m, d } = parseDateParts(dateKey);
  const dt = new Date(y, m - 1, d);
  dt.setDate(dt.getDate() + deltaDays);
  const yy = dt.getFullYear();
  const mm = dt.getMonth() + 1;
  const dd = dt.getDate();
  return `${yy}-${mm < 10 ? '0' : ''}${mm}-${dd < 10 ? '0' : ''}${dd}`;
}

function rangeCutoffDate(endDateKey: string, range: NavRangeKey): string | null {
  switch (range) {
    case '1D':
      return endDateKey;
    case '1W':
      return addLocalDays(endDateKey, -7);
    case '1M':
      return addLocalDays(endDateKey, -30);
    case '3M':
      return addLocalDays(endDateKey, -90);
    case 'YTD':
      return `${endDateKey.slice(0, 4)}-01-01`;
    case '1Y':
      return addLocalDays(endDateKey, -365);
    case 'MAX':
      return null;
  }
}

function computeWindowMinMax(
  allPoints: readonly AssetPriceChartPoint[],
  endDateKey: string,
  days: number,
): { lowCents: number | null; highCents: number | null } {
  if (allPoints.length === 0) {
    return { lowCents: null, highCents: null };
  }
  const cutoff = addLocalDays(endDateKey, -days);
  let lowCents: number | null = null;
  let highCents: number | null = null;
  for (let i = 0; i < allPoints.length; i++) {
    const pt = allPoints[i];
    if (pt.date < cutoff) continue;
    if (lowCents === null || pt.priceCents < lowCents) lowCents = pt.priceCents;
    if (highCents === null || pt.priceCents > highCents) highCents = pt.priceCents;
  }
  if (lowCents === null || highCents === null) {
    const last = allPoints[allPoints.length - 1].priceCents;
    return { lowCents: last, highCents: last };
  }
  return { lowCents, highCents };
}

/**
 * Builds the single-item historical K-line price series, period stats,
 * range bounds, and buy-cost reference marker for the Stock Events detail chart.
 */
export function buildAssetPriceSeries({
  history,
  intradayHistory,
  liveFloorCents,
  purchaseCostCents,
  purchaseTime,
  status,
  settledPriceCents,
  settledTime,
  range,
  nowSec,
}: BuildAssetPriceSeriesParams): AssetPriceSeriesResult {
  const validCostCents =
    Number.isFinite(purchaseCostCents) && purchaseCostCents > 0
      ? Math.round(purchaseCostCents)
      : null;
  const purchaseDateKey =
    purchaseTime > 0 ? toLocalDateKey(purchaseTime) : null;

  // Deduplicate & sort valid daily history points
  const byDate = new Map<string, number>();
  if (history && history.length > 0) {
    for (let i = 0; i < history.length; i++) {
      const pt = history[i];
      if (!pt.priceDate || !Number.isFinite(pt.sellFloorCents) || pt.sellFloorCents <= 0) {
        continue;
      }
      byDate.set(pt.priceDate, Math.round(pt.sellFloorCents));
    }
  }

  // Anchor rightmost point to current live market price (or settled sale price if closed)
  const todayKey = toLocalDateKey(nowSec);
  if (status === 'SETTLED' && settledPriceCents && settledPriceCents > 0) {
    const endKey = settledTime && settledTime > 0 ? toLocalDateKey(settledTime) : todayKey;
    if (byDate.size > 0) {
      byDate.set(endKey, Math.round(settledPriceCents));
    }
  } else if (liveFloorCents > 0 && byDate.size > 0) {
    byDate.set(todayKey, Math.round(liveFloorCents));
  }

  const allPoints: AssetPriceChartPoint[] = Array.from(byDate.entries())
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([date, priceCents]) => ({ date, priceCents }));

  let allTimeLowCents: number | null = null;
  let allTimeHighCents: number | null = null;
  for (let i = 0; i < allPoints.length; i++) {
    const v = allPoints[i].priceCents;
    if (allTimeLowCents === null || v < allTimeLowCents) allTimeLowCents = v;
    if (allTimeHighCents === null || v > allTimeHighCents) allTimeHighCents = v;
  }

  if (range === '1D') {
    const { todayKey: localTodayKey, todayStartSec, dayDurationSec } =
      getLocalDayBounds(nowSec);
    const nowFrac = Math.max(
      0.008,
      Math.min(1, (nowSec - todayStartSec) / dayDurationSec),
    );
    const liveEndCents =
      status === 'SETTLED' && settledPriceCents && settledPriceCents > 0
        ? Math.round(settledPriceCents)
        : Math.max(0, Math.round(liveFloorCents));

    let openPriceCents: number | null = null;
    const todayTicks: { ts: number; priceCents: number }[] = [];

    if (intradayHistory && intradayHistory.length > 0) {
      for (let i = 0; i < intradayHistory.length; i++) {
        const pt = intradayHistory[i];
        if (!Number.isFinite(pt.sellFloorCents) || pt.sellFloorCents <= 0) continue;
        const cents = Math.round(pt.sellFloorCents);
        if (pt.timestampSec <= todayStartSec) {
          if (todayStartSec - pt.timestampSec <= 24 * 3600) {
            openPriceCents = cents;
          }
        } else if (pt.timestampSec <= nowSec) {
          todayTicks.push({ ts: pt.timestampSec, priceCents: cents });
        }
      }
    }

    // Fallback to latest daily close strictly prior to today as 00:00 open baseline
    if (openPriceCents === null && allPoints.length > 0) {
      for (let i = allPoints.length - 1; i >= 0; i--) {
        if (allPoints[i].date < localTodayKey) {
          openPriceCents = allPoints[i].priceCents;
          break;
        }
      }
    }

    const intradayPoints: AssetPriceChartPoint[] = [];
    if (openPriceCents !== null && openPriceCents > 0) {
      intradayPoints.push({
        date: '00:00',
        priceCents: openPriceCents,
        xFraction: 0,
      });
    }
    for (let i = 0; i < todayTicks.length; i++) {
      const tk = todayTicks[i];
      const frac = Math.max(
        0,
        Math.min(nowFrac, (tk.ts - todayStartSec) / dayDurationSec),
      );
      intradayPoints.push({
        date: formatLocalTimeHHMM(tk.ts),
        priceCents: tk.priceCents,
        xFraction: frac,
      });
    }
    if (liveEndCents > 0 && intradayPoints.length > 0) {
      const last = intradayPoints[intradayPoints.length - 1];
      if (
        intradayPoints.length === 1 ||
        nowFrac - (last.xFraction ?? 0) >= 0.002 ||
        last.priceCents !== liveEndCents
      ) {
        intradayPoints.push({
          date: formatLocalTimeHHMM(nowSec),
          priceCents: liveEndCents,
          xFraction: nowFrac,
        });
      }
    }

    const endDateKey =
      allPoints.length > 0 ? allPoints[allPoints.length - 1].date : localTodayKey;
    const weekBounds = computeWindowMinMax(allPoints, endDateKey, 7);
    const yearBounds = computeWindowMinMax(allPoints, endDateKey, 365);

    if (intradayPoints.length < 2) {
      return {
        points: intradayPoints,
        hasCurveData: false,
        startPriceCents: liveEndCents,
        endPriceCents: liveEndCents,
        deltaCents: 0,
        deltaPct: null,
        isPositive: true,
        periodLowCents: null,
        periodHighCents: null,
        weekLowCents: weekBounds.lowCents,
        weekHighCents: weekBounds.highCents,
        yearLowCents: yearBounds.lowCents,
        yearHighCents: yearBounds.highCents,
        allTimeLowCents,
        allTimeHighCents,
        purchaseCostCents: validCostCents,
        purchaseDateKey,
        purchasePointIndex: null,
      };
    }

    const startPriceCents = intradayPoints[0].priceCents;
    const endPriceCents = intradayPoints[intradayPoints.length - 1].priceCents;
    const deltaCents = endPriceCents - startPriceCents;
    const deltaPct =
      startPriceCents > 0 ? (deltaCents / startPriceCents) * 100 : null;
    let periodLowCents = intradayPoints[0].priceCents;
    let periodHighCents = intradayPoints[0].priceCents;
    for (let i = 1; i < intradayPoints.length; i++) {
      const v = intradayPoints[i].priceCents;
      if (v < periodLowCents) periodLowCents = v;
      if (v > periodHighCents) periodHighCents = v;
    }

    let purchasePointIndex: number | null = null;
    if (purchaseTime >= todayStartSec && purchaseTime <= nowSec) {
      const targetFrac = (purchaseTime - todayStartSec) / dayDurationSec;
      let bestIdx = 0;
      let bestDist = Infinity;
      for (let i = 0; i < intradayPoints.length; i++) {
        const dist = Math.abs((intradayPoints[i].xFraction ?? 0) - targetFrac);
        if (dist < bestDist) {
          bestDist = dist;
          bestIdx = i;
        }
      }
      purchasePointIndex = bestIdx;
    }

    return {
      points: intradayPoints,
      hasCurveData: true,
      startPriceCents,
      endPriceCents,
      deltaCents,
      deltaPct,
      isPositive: deltaCents >= 0,
      periodLowCents,
      periodHighCents,
      weekLowCents: weekBounds.lowCents,
      weekHighCents: weekBounds.highCents,
      yearLowCents: yearBounds.lowCents,
      yearHighCents: yearBounds.highCents,
      allTimeLowCents,
      allTimeHighCents,
      purchaseCostCents: validCostCents,
      purchaseDateKey,
      purchasePointIndex,
    };
  }

  if (allPoints.length < 2) {
    const singleVal =
      allPoints[0]?.priceCents ??
      (status === 'SETTLED' && settledPriceCents && settledPriceCents > 0
        ? Math.round(settledPriceCents)
        : Math.max(0, Math.round(liveFloorCents)));
    return {
      points: allPoints,
      hasCurveData: false,
      startPriceCents: singleVal,
      endPriceCents: singleVal,
      deltaCents: 0,
      deltaPct: null,
      isPositive: true,
      periodLowCents: allTimeLowCents,
      periodHighCents: allTimeHighCents,
      weekLowCents: allTimeLowCents,
      weekHighCents: allTimeHighCents,
      yearLowCents: allTimeLowCents,
      yearHighCents: allTimeHighCents,
      allTimeLowCents,
      allTimeHighCents,
      purchaseCostCents: validCostCents,
      purchaseDateKey,
      purchasePointIndex: null,
    };
  }

  const endDateKey = allPoints[allPoints.length - 1].date;
  const cutoff = rangeCutoffDate(endDateKey, range);

  let sliced = allPoints;
  if (cutoff) {
    const firstInWindowIdx = allPoints.findIndex((p) => p.date >= cutoff);
    if (firstInWindowIdx === -1) {
      // All points are older than cutoff; keep last 2 points so chart stays valid
      sliced = allPoints.slice(-2);
    } else if (firstInWindowIdx > 0 && allPoints[firstInWindowIdx].date > cutoff) {
      // Include one anchor point immediately prior to cutoff for accurate baseline
      sliced = allPoints.slice(firstInWindowIdx - 1);
    } else {
      sliced = allPoints.slice(firstInWindowIdx);
    }
    if (sliced.length < 2) {
      sliced = allPoints.slice(-2);
    }
  }

  const startPriceCents = sliced[0].priceCents;
  const endPriceCents = sliced[sliced.length - 1].priceCents;
  const deltaCents = endPriceCents - startPriceCents;
  const deltaPct =
    startPriceCents > 0 ? (deltaCents / startPriceCents) * 100 : null;

  let periodLowCents = sliced[0].priceCents;
  let periodHighCents = sliced[0].priceCents;
  for (let i = 1; i < sliced.length; i++) {
    const v = sliced[i].priceCents;
    if (v < periodLowCents) periodLowCents = v;
    if (v > periodHighCents) periodHighCents = v;
  }

  // Locate purchase date inside the visible window (if any)
  let purchasePointIndex: number | null = null;
  if (
    purchaseDateKey &&
    purchaseDateKey >= sliced[0].date &&
    purchaseDateKey <= sliced[sliced.length - 1].date
  ) {
    let bestIdx = 0;
    for (let i = 0; i < sliced.length; i++) {
      if (sliced[i].date <= purchaseDateKey) {
        bestIdx = i;
      } else {
        break;
      }
    }
    purchasePointIndex = bestIdx;
  }

  const weekBounds = computeWindowMinMax(allPoints, endDateKey, 7);
  const yearBounds = computeWindowMinMax(allPoints, endDateKey, 365);

  return {
    points: sliced,
    hasCurveData: sliced.length >= 2,
    startPriceCents,
    endPriceCents,
    deltaCents,
    deltaPct,
    isPositive: deltaCents >= 0,
    periodLowCents,
    periodHighCents,
    weekLowCents: weekBounds.lowCents,
    weekHighCents: weekBounds.highCents,
    yearLowCents: yearBounds.lowCents,
    yearHighCents: yearBounds.highCents,
    allTimeLowCents,
    allTimeHighCents,
    purchaseCostCents: validCostCents,
    purchaseDateKey,
    purchasePointIndex,
  };
}

function formatMonthLabel(monthKey: string, language: 'zh-CN' | 'en'): string {
  const yy = monthKey.slice(2, 4);
  const mm = Number.parseInt(monthKey.slice(5, 7), 10) || 1;
  if (language === 'en') {
    return `${MONTH_SHORT_EN[Math.max(0, Math.min(11, mm - 1))]} ${yy}`;
  }
  return `${yy}/${mm}月`;
}

/**
 * Builds chronological rental payout points for the Stock Events-style
 * amber yield area chart. Groups by calendar month when rentals span
 * multiple months; falls back to per-order points if all rentals occur
 * within a single month.
 */
export function buildAssetRentalSeries(
  rentals: readonly RentalOrderRecord[],
  language: 'zh-CN' | 'en' = 'zh-CN',
): AssetRentalChartPoint[] {
  const sorted = [...rentals]
    .filter((r) => r.netRentCents + r.compensationCents > 0)
    .sort((a, b) => a.startTime - b.startTime);

  if (sorted.length === 0) return [];

  const byMonth = new Map<string, { amountCents: number; orderCount: number }>();
  for (let i = 0; i < sorted.length; i++) {
    const r = sorted[i];
    const dateKey = toLocalDateKey(r.startTime);
    const monthKey = dateKey.slice(0, 7);
    const amt = r.netRentCents + r.compensationCents;
    const prev = byMonth.get(monthKey);
    if (prev) {
      prev.amountCents += amt;
      prev.orderCount += 1;
    } else {
      byMonth.set(monthKey, { amountCents: amt, orderCount: 1 });
    }
  }

  // If rentals span >= 2 distinct months, return monthly payout points (like Stock Events Dividends)
  if (byMonth.size >= 2) {
    return Array.from(byMonth.entries())
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .slice(-12)
      .map(([monthKey, val]) => ({
        key: monthKey,
        label: formatMonthLabel(monthKey, language),
        amountCents: val.amountCents,
        orderCount: val.orderCount,
      }));
  }

  // Otherwise show each rental order individually
  return sorted.slice(-12).map((r) => {
    const dateKey = toLocalDateKey(r.startTime);
    const label = `${dateKey.slice(5, 7)}/${dateKey.slice(8, 10)}`;
    return {
      key: r.id,
      label,
      amountCents: r.netRentCents + r.compensationCents,
      orderCount: 1,
    };
  });
}
