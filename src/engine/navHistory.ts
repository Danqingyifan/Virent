import type {
  ItemIntradayPricePoint,
  ItemPriceHistoryPoint,
} from '@/db/repositories/priceHistoryRepo';
import type {
  AssetRecord,
  PlatformAccountRecord,
  PortfolioDailyNavRecord,
  PriceSnapshotRecord,
  RentalOrderRecord,
  WithdrawalRecord,
} from '@/types/domain';

export type NavRangeKey = '1D' | '1W' | '1M' | '3M' | 'YTD' | '1Y' | 'MAX';
export const NAV_RANGE_KEYS: NavRangeKey[] = ['1D', '1W', '1M', '3M', 'YTD', '1Y', 'MAX'];

export interface NavHistoryPoint {
  date: string; // 'YYYY-MM-DD' for daily ranges, or 'HH:mm' for 1D intraday
  timestampSec?: number;
  /** Normalized [0..1] horizontal plot position across 00:00..24:00 for 1D intraday */
  xFraction?: number;
  navFloorCents: number;
  costBasisCents: number;
  cumNetRentCents?: number;
  openPnlFloorCents?: number;
  isRecordedSnapshot: boolean;
}

export interface NavPeriodStats {
  points: NavHistoryPoint[];
  startValueCents: number;
  endValueCents: number;
  deltaCents: number;
  deltaPct: number | null;
  isPositive: boolean;
  /** True only when at least 2 real data points exist (snapshots or real K-line history). */
  hasCurveData: boolean;
  /** True when the range includes days evaluated from fetched item K-line history. */
  hasHistoricalKlinePoints: boolean;
}

const SECONDS_PER_DAY = 86_400;
const MAX_LOOKBACK_SEC = 5 * 365 * SECONDS_PER_DAY;
const MAX_PRICE_LOOKBACK_DAYS = 30;
const MAX_PRICE_LOOKAHEAD_DAYS = 7;

function formatDateParts(d: Date): string {
  const y = d.getFullYear();
  const m = d.getMonth() + 1;
  const day = d.getDate();
  return `${y}-${m < 10 ? '0' : ''}${m}-${day < 10 ? '0' : ''}${day}`;
}

export function toLocalDateKey(unixSec: number): string {
  return formatDateParts(new Date(unixSec * 1000));
}

export function getLocalDayBounds(nowSec: number): {
  todayKey: string;
  todayStartSec: number;
  dayDurationSec: number;
} {
  const dt = new Date(nowSec * 1000);
  const start = new Date(
    dt.getFullYear(),
    dt.getMonth(),
    dt.getDate(),
    0,
    0,
    0,
    0,
  );
  const nextStart = new Date(
    dt.getFullYear(),
    dt.getMonth(),
    dt.getDate() + 1,
    0,
    0,
    0,
    0,
  );
  const todayStartSec = Math.floor(start.getTime() / 1000);
  const dayDurationSec = Math.max(
    3600,
    Math.floor(nextStart.getTime() / 1000) - todayStartSec,
  );
  return {
    todayKey: formatDateParts(start),
    todayStartSec,
    dayDurationSec,
  };
}

export function formatLocalTimeHHMM(unixSec: number): string {
  const d = new Date(unixSec * 1000);
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

function parseLocalDateStart(dateKey: string): Date {
  const y = Number.parseInt(dateKey.slice(0, 4), 10);
  const m = Number.parseInt(dateKey.slice(5, 7), 10);
  const d = Number.parseInt(dateKey.slice(8, 10), 10);
  return new Date(y, (m || 1) - 1, d || 1, 0, 0, 0, 0);
}

function addLocalDays(dateKey: string, days: number): string {
  const d = parseLocalDateStart(dateKey);
  d.setDate(d.getDate() + days);
  return formatDateParts(d);
}

function dateKeyToEpochDay(dateKey: string): number {
  const y = Number.parseInt(dateKey.slice(0, 4), 10);
  const m = Number.parseInt(dateKey.slice(5, 7), 10);
  const d = Number.parseInt(dateKey.slice(8, 10), 10);
  return Math.floor(Date.UTC(y, (m || 1) - 1, d || 1) / 86_400_000);
}

function parseDateKeySec(dateKey: string): number {
  return Math.floor(parseLocalDateStart(dateKey).getTime() / 1000);
}

/**
 * Looks up the real historical daily price for `dateKey` using binary search.
 * Prefers the latest real point on or before `dateKey` (within 30 days),
 * falling back briefly to the earliest point within 7 days ahead.
 */
function lookupHistoricalFloorCents(
  series: readonly ItemPriceHistoryPoint[] | undefined,
  dateKey: string,
  targetEpochDay: number,
): number | null {
  if (!series || series.length === 0) return null;

  let lo = 0;
  let hi = series.length - 1;
  let foundIdx = -1;

  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (series[mid].priceDate <= dateKey) {
      foundIdx = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }

  if (foundIdx >= 0) {
    const candidate = series[foundIdx];
    if (targetEpochDay - dateKeyToEpochDay(candidate.priceDate) <= MAX_PRICE_LOOKBACK_DAYS) {
      return candidate.sellFloorCents;
    }
  }

  const nextIdx = foundIdx + 1;
  if (nextIdx < series.length) {
    const ahead = series[nextIdx];
    if (dateKeyToEpochDay(ahead.priceDate) - targetEpochDay <= MAX_PRICE_LOOKAHEAD_DAYS) {
      return ahead.sellFloorCents;
    }
  }

  return null;
}

export interface BuildNavHistoryParams {
  assets: readonly AssetRecord[];
  quotesByCanonical: Record<string, PriceSnapshotRecord>;
  accounts: readonly PlatformAccountRecord[];
  dailyNavs: readonly PortfolioDailyNavRecord[];
  itemPriceHistory?: Record<string, readonly ItemPriceHistoryPoint[]>;
  rentalOrders?: readonly RentalOrderRecord[];
  withdrawals?: readonly WithdrawalRecord[];
  nowSec: number;
  currentNavFloorCents?: number;
  currentActiveCostCents?: number;
  currentCashTotalCents?: number;
  currentCumNetRentCents?: number;
  currentOpenPnlFloorCents?: number;
}

/**
 * Builds a strictly REAL daily portfolio NAV series (NO synthetic linear interpolation):
 * 1. Real recorded `portfolio_daily_nav` snapshots take top priority.
 * 2. Earlier dates are included ONLY when real fetched `item_price_history` K-line data
 *    covers at least 50% of held items (or 60% of held cost basis) on that day.
 */
export function buildPortfolioNavHistory(
  params: BuildNavHistoryParams,
): NavHistoryPoint[] {
  const {
    assets,
    quotesByCanonical,
    accounts,
    dailyNavs,
    itemPriceHistory,
    rentalOrders,
    withdrawals,
    nowSec,
    currentNavFloorCents,
    currentActiveCostCents,
    currentCashTotalCents,
    currentCumNetRentCents,
    currentOpenPnlFloorCents,
  } = params;

  const todayKey = toLocalDateKey(nowSec);
  const dailyNavMap = new Map<string, PortfolioDailyNavRecord>();
  let earliestRecordedKey: string | null = null;
  let earliestRecordedCashCents: number | null = null;

  for (const row of dailyNavs) {
    if (!row.snapshotDate) continue;
    dailyNavMap.set(row.snapshotDate, row);
    if (!earliestRecordedKey || row.snapshotDate < earliestRecordedKey) {
      earliestRecordedKey = row.snapshotDate;
      earliestRecordedCashCents = row.cashTotalCents;
    }
  }

  const sortedSettled = assets
    .filter(
      (a) =>
        a.status === 'SETTLED' &&
        a.settledTime !== null &&
        a.settledNetCents !== null &&
        a.purchaseCostCents > 0,
    )
    .map((a) => ({
      settledTime: a.settledTime as number,
      realizedPnlCents: (a.settledNetCents as number) - a.purchaseCostCents,
    }))
    .sort((a, b) => a.settledTime - b.settledTime);

  const sortedWithdrawals = withdrawals
    ? withdrawals
        .filter((w) => w.withdrawTime > 0 && w.feeCents > 0)
        .map((w) => ({
          withdrawTime: w.withdrawTime,
          feeCents: Math.max(0, w.feeCents),
        }))
        .sort((a, b) => a.withdrawTime - b.withdrawTime)
    : [];

  let accountsCashFloorCents = 0;
  for (const acc of accounts) {
    accountsCashFloorCents += acc.availableBalanceCents + acc.pendingRentCents;
  }

  const hasAnyKlineData = Boolean(
    itemPriceHistory &&
      Object.values(itemPriceHistory).some((list) => list.length > 0),
  );

  // If no K-line history has been fetched yet, emit ONLY real daily snapshots (+ today).
  if (!hasAnyKlineData) {
    const map = new Map<string, NavHistoryPoint>();
    const snapshotDates = dailyNavs
      .filter((row) => Boolean(row.snapshotDate))
      .sort((a, b) => a.snapshotDate.localeCompare(b.snapshotDate));
    let sCursor = 0;
    let wCursor = 0;
    let sPnl = 0;
    let wFee = 0;
    for (const row of snapshotDates) {
      const d = parseLocalDateStart(row.snapshotDate);
      d.setHours(23, 59, 59, 0);
      const dayEnd = Math.floor(d.getTime() / 1000);
      while (sCursor < sortedSettled.length && sortedSettled[sCursor].settledTime <= dayEnd) {
        sPnl += sortedSettled[sCursor].realizedPnlCents;
        sCursor += 1;
      }
      while (wCursor < sortedWithdrawals.length && sortedWithdrawals[wCursor].withdrawTime <= dayEnd) {
        wFee += sortedWithdrawals[wCursor].feeCents;
        wCursor += 1;
      }
      const activeFloor = row.inInventoryValCents + row.rentingValCents + row.cooldownValCents;
      map.set(row.snapshotDate, {
        date: row.snapshotDate,
        navFloorCents: row.navFloorCents,
        costBasisCents: row.totalCostCents,
        cumNetRentCents: row.cumNetRentCents,
        openPnlFloorCents: activeFloor - row.totalCostCents + row.cumNetRentCents + sPnl - wFee,
        isRecordedSnapshot: true,
      });
    }
    if (currentNavFloorCents !== undefined) {
      map.set(todayKey, {
        date: todayKey,
        navFloorCents: currentNavFloorCents,
        costBasisCents: currentActiveCostCents ?? 0,
        cumNetRentCents: currentCumNetRentCents,
        openPnlFloorCents: currentOpenPnlFloorCents,
        isRecordedSnapshot: true,
      });
    }
    return Array.from(map.values()).sort((a, b) => a.date.localeCompare(b.date));
  }

  const normalizedAssets = assets.map((asset) => {
    const startSec =
      asset.purchaseTime > 0
        ? asset.purchaseTime
        : asset.createdAt > 0
          ? asset.createdAt
          : 0;
    return {
      canonicalId: asset.canonicalId,
      startSec,
      settledTime: asset.settledTime,
      cost: Math.max(0, asset.purchaseCostCents),
      fallbackQuote: quotesByCanonical[asset.canonicalId]?.sellFloorCents ?? 0,
      series: itemPriceHistory?.[asset.canonicalId],
    };
  });

  const sortedRentals = rentalOrders
    ? rentalOrders
        .filter(
          (r) =>
            Boolean(r.assetId) &&
            r.matchConfidence !== 'IGNORED' &&
            r.matchConfidence !== 'PENDING_CONFIRM' &&
            r.netRentCents + r.compensationCents > 0 &&
            r.startTime > 0,
        )
        .map((r) => ({
          startTime: r.startTime,
          netRentCents: r.netRentCents + r.compensationCents,
        }))
        .sort((a, b) => a.startTime - b.startTime)
    : [];

  let earliestSec = Infinity;
  for (let i = 0; i < normalizedAssets.length; i++) {
    const startSec = normalizedAssets[i].startSec;
    if (startSec > 0 && startSec < earliestSec) {
      earliestSec = startSec;
    }
  }
  if (earliestRecordedKey) {
    const recSec = parseDateKeySec(earliestRecordedKey);
    if (recSec < earliestSec) {
      earliestSec = recSec;
    }
  }

  if (!Number.isFinite(earliestSec)) {
    return currentNavFloorCents !== undefined
      ? [
          {
            date: todayKey,
            navFloorCents: currentNavFloorCents,
            costBasisCents: currentActiveCostCents ?? 0,
            cumNetRentCents: currentCumNetRentCents,
            openPnlFloorCents: currentOpenPnlFloorCents,
            isRecordedSnapshot: true,
          },
        ]
      : [];
  }

  const minAllowedSec = nowSec - MAX_LOOKBACK_SEC;
  if (earliestSec < minAllowedSec) {
    earliestSec = minAllowedSec;
  }
  const startDateKey =
    toLocalDateKey(earliestSec) <= todayKey
      ? toLocalDateKey(earliestSec)
      : todayKey;

  // Baseline wallet cash for unrecorded historical days.
  const cashFloorBaselineCents =
    earliestRecordedCashCents ?? currentCashTotalCents ?? accountsCashFloorCents;

  const points: NavHistoryPoint[] = [];
  const cursorDate = parseLocalDateStart(startDateKey);
  let cursorKey = startDateKey;
  let cursorEpochDay = dateKeyToEpochDay(startDateKey);
  let rentalCursor = 0;
  let runningCumNetRentCents = 0;
  let settledCursor = 0;
  let runningSettledPnlCents = 0;
  let withdrawCursor = 0;
  let runningWithdrawFeeCents = 0;
  let guard = 0;
  const MAX_DAYS = 5 * 366 + 10;

  while (cursorKey <= todayKey && guard < MAX_DAYS) {
    guard += 1;
    cursorDate.setHours(23, 59, 59, 0);
    const dayEnd = Math.floor(cursorDate.getTime() / 1000);

    while (
      rentalCursor < sortedRentals.length &&
      sortedRentals[rentalCursor].startTime <= dayEnd
    ) {
      runningCumNetRentCents += sortedRentals[rentalCursor].netRentCents;
      rentalCursor += 1;
    }
    while (
      settledCursor < sortedSettled.length &&
      sortedSettled[settledCursor].settledTime <= dayEnd
    ) {
      runningSettledPnlCents += sortedSettled[settledCursor].realizedPnlCents;
      settledCursor += 1;
    }
    while (
      withdrawCursor < sortedWithdrawals.length &&
      sortedWithdrawals[withdrawCursor].withdrawTime <= dayEnd
    ) {
      runningWithdrawFeeCents += sortedWithdrawals[withdrawCursor].feeCents;
      withdrawCursor += 1;
    }

    if (cursorKey === todayKey && currentNavFloorCents !== undefined) {
      points.push({
        date: cursorKey,
        navFloorCents: currentNavFloorCents,
        costBasisCents: currentActiveCostCents ?? 0,
        cumNetRentCents:
          currentCumNetRentCents ??
          (sortedRentals.length > 0 ? runningCumNetRentCents : undefined),
        openPnlFloorCents: currentOpenPnlFloorCents,
        isRecordedSnapshot: true,
      });
    } else {
      const recorded = dailyNavMap.get(cursorKey);
      if (recorded) {
        const activeFloor =
          recorded.inInventoryValCents +
          recorded.rentingValCents +
          recorded.cooldownValCents;
        points.push({
          date: cursorKey,
          navFloorCents: recorded.navFloorCents,
          costBasisCents: recorded.totalCostCents,
          cumNetRentCents: recorded.cumNetRentCents,
          openPnlFloorCents:
            activeFloor -
            recorded.totalCostCents +
            recorded.cumNetRentCents +
            runningSettledPnlCents -
            runningWithdrawFeeCents,
          isRecordedSnapshot: true,
        });
      } else {
        let activeItemsFloorCents = 0;
        let costedItemsFloorCents = 0;
        let costCents = 0;
        let ownedCount = 0;
        let pricedCount = 0;
        let pricedCostCents = 0;

        for (let i = 0; i < normalizedAssets.length; i++) {
          const asset = normalizedAssets[i];
          if (asset.startSec <= 0 || asset.startSec > dayEnd) continue;
          if (asset.settledTime !== null && asset.settledTime <= dayEnd) continue;

          ownedCount += 1;
          const cost = asset.cost;
          costCents += cost;

          const klinePrice = lookupHistoricalFloorCents(
            asset.series,
            cursorKey,
            cursorEpochDay,
          );
          let itemFloor = 0;
          if (klinePrice !== null) {
            pricedCount += 1;
            pricedCostCents += cost;
            itemFloor = klinePrice;
          } else {
            // Minor unpriced leftovers retain cost basis (or live quote if zero-cost)
            itemFloor = cost > 0 ? cost : asset.fallbackQuote;
          }
          activeItemsFloorCents += itemFloor;
          if (cost > 0) {
            costedItemsFloorCents += itemFloor;
          }
        }

        const hasSufficientCoverage =
          ownedCount > 0 &&
          pricedCount > 0 &&
          (pricedCount / ownedCount >= 0.5 ||
            (costCents > 0 && pricedCostCents / costCents >= 0.6));

        if (hasSufficientCoverage) {
          const floorCents =
            activeItemsFloorCents + Math.max(0, cashFloorBaselineCents);
          const hasRentInfo = sortedRentals.length > 0;
          points.push({
            date: cursorKey,
            navFloorCents: floorCents,
            costBasisCents: costCents,
            cumNetRentCents: hasRentInfo ? runningCumNetRentCents : undefined,
            openPnlFloorCents:
              costedItemsFloorCents -
              costCents +
              runningCumNetRentCents +
              runningSettledPnlCents -
              runningWithdrawFeeCents,
            isRecordedSnapshot: false,
          });
        }
      }
    }

    cursorDate.setHours(0, 0, 0, 0);
    cursorDate.setDate(cursorDate.getDate() + 1);
    cursorKey = formatDateParts(cursorDate);
    cursorEpochDay += 1;
  }

  return points;
}

export function selectNavHistoryRange(
  history: readonly NavHistoryPoint[],
  range: NavRangeKey,
  nowSec: number,
): NavPeriodStats {
  const valueOf = (p: NavHistoryPoint) => p.navFloorCents;

  if (history.length === 0) {
    return {
      points: [],
      startValueCents: 0,
      endValueCents: 0,
      deltaCents: 0,
      deltaPct: null,
      isPositive: true,
      hasCurveData: false,
      hasHistoricalKlinePoints: false,
    };
  }

  const todayKey = toLocalDateKey(nowSec);
  let cutoffKey: string | null = null;
  if (range === '1W') cutoffKey = addLocalDays(todayKey, -7);
  else if (range === '1M') cutoffKey = addLocalDays(todayKey, -30);
  else if (range === '3M') cutoffKey = addLocalDays(todayKey, -90);
  else if (range === '1Y') cutoffKey = addLocalDays(todayKey, -365);
  else if (range === 'YTD') {
    const year = new Date(nowSec * 1000).getFullYear();
    cutoffKey = `${year}-01-01`;
  }

  const sliced =
    cutoffKey === null ? [...history] : history.filter((p) => p.date >= cutoffKey);

  // Never fabricate a flat 2-point curve when real history has fewer than 2 days.
  if (sliced.length < 2) {
    const endValueCents =
      sliced.length === 1
        ? valueOf(sliced[0])
        : valueOf(history[history.length - 1]);
    return {
      points: sliced,
      startValueCents: endValueCents,
      endValueCents,
      deltaCents: 0,
      deltaPct: null,
      isPositive: true,
      hasCurveData: false,
      hasHistoricalKlinePoints: sliced.some((p) => !p.isRecordedSnapshot),
    };
  }

  const startValueCents = valueOf(sliced[0]);
  const endValueCents = valueOf(sliced[sliced.length - 1]);
  const deltaCents = endValueCents - startValueCents;
  const deltaPct =
    startValueCents > 0 ? (deltaCents / startValueCents) * 100 : null;

  return {
    points: sliced,
    startValueCents,
    endValueCents,
    deltaCents,
    deltaPct,
    isPositive: deltaCents >= 0,
    hasCurveData: true,
    hasHistoricalKlinePoints: sliced.some((p) => !p.isRecordedSnapshot),
  };
}

export interface BuildPortfolioIntradayParams {
  assets: readonly AssetRecord[];
  quotesByCanonical: Record<string, PriceSnapshotRecord>;
  accounts: readonly PlatformAccountRecord[];
  dailyNavs: readonly PortfolioDailyNavRecord[];
  itemPriceHistory?: Record<string, readonly ItemPriceHistoryPoint[]>;
  itemIntradayPrices?: Record<string, readonly ItemIntradayPricePoint[]>;
  nowSec: number;
  currentNavFloorCents: number;
  currentActiveCostCents: number;
  currentCashTotalCents: number;
  currentCumNetRentCents: number;
  currentOpenPnlFloorCents?: number;
}

const MAX_INTRADAY_LOOKBACK_SEC = 24 * 3600;
const MAX_DAILY_SNAP_FALLBACK_DAYS = 3;

function lookupIntradayFloorAt(
  series: readonly ItemIntradayPricePoint[] | undefined,
  tsSec: number,
): number | null {
  if (!series || series.length === 0) return null;
  let lo = 0;
  let hi = series.length - 1;
  let foundIdx = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (series[mid].timestampSec <= tsSec) {
      foundIdx = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  if (foundIdx >= 0 && tsSec - series[foundIdx].timestampSec <= MAX_INTRADAY_LOOKBACK_SEC) {
    return series[foundIdx].sellFloorCents;
  }
  return null;
}

function lookupPriorDailyCloseCents(
  series: readonly ItemPriceHistoryPoint[] | undefined,
  todayKey: string,
): number | null {
  if (!series || series.length === 0) return null;
  const todayEpoch = dateKeyToEpochDay(todayKey);
  let lo = 0;
  let hi = series.length - 1;
  let foundIdx = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (series[mid].priceDate < todayKey) {
      foundIdx = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  if (
    foundIdx >= 0 &&
    todayEpoch - dateKeyToEpochDay(series[foundIdx].priceDate) <= MAX_PRICE_LOOKBACK_DAYS
  ) {
    return series[foundIdx].sellFloorCents;
  }
  return null;
}

/**
 * Builds today's `00:00 -> now` 1D intraday portfolio curve mapped onto
 * `xFraction ∈ [0, 1]` across local `00:00..24:00` (Stock Events style).
 */
export function buildPortfolioIntradayStats(
  params: BuildPortfolioIntradayParams,
): NavPeriodStats {
  const {
    assets,
    quotesByCanonical,
    dailyNavs,
    itemPriceHistory,
    itemIntradayPrices,
    nowSec,
    currentNavFloorCents,
    currentActiveCostCents,
    currentCumNetRentCents,
    currentOpenPnlFloorCents,
  } = params;

  const { todayKey, todayStartSec, dayDurationSec } = getLocalDayBounds(nowSec);
  const nowFrac = Math.max(
    0.008,
    Math.min(1, (nowSec - todayStartSec) / dayDurationSec),
  );
  const activeAssets = assets.filter((a) => a.status !== 'SETTLED');
  const activeLots = activeAssets.map((asset) => {
    const liveQuote = quotesByCanonical[asset.canonicalId]?.sellFloorCents ?? 0;
    const liveUnitCents =
      liveQuote > 0 ? liveQuote : Math.max(0, asset.purchaseCostCents);
    const startSec =
      asset.purchaseTime > 0
        ? asset.purchaseTime
        : asset.createdAt > 0
          ? asset.createdAt
          : 0;
    const hasRealCost =
      asset.costSource !== 'UNLINKED' && asset.purchaseCostCents > 0;
    return {
      canonicalId: asset.canonicalId,
      liveUnitCents,
      startSec,
      prePurchaseValueCents: hasRealCost ? asset.purchaseCostCents : liveUnitCents,
    };
  });

  // Collect all distinct intraday timestamps within (todayStartSec, nowSec]
  const tsSet = new Set<number>();
  const uniqueCanonicalIds = new Set(activeLots.map((l) => l.canonicalId));
  let hasAnyMidnightBaseline = false;
  let hasAnyTodayIntradayTick = false;

  for (const canonicalId of uniqueCanonicalIds) {
    const intraday = itemIntradayPrices?.[canonicalId];
    if (intraday && intraday.length > 0) {
      for (let i = 0; i < intraday.length; i++) {
        const ts = intraday[i].timestampSec;
        if (ts >= todayStartSec && ts <= nowSec) {
          tsSet.add(ts);
          if (ts > todayStartSec && ts < nowSec) {
            hasAnyTodayIntradayTick = true;
          }
          if (ts === todayStartSec) {
            hasAnyMidnightBaseline = true;
          }
        }
      }
      if (!hasAnyMidnightBaseline && lookupIntradayFloorAt(intraday, todayStartSec) !== null) {
        hasAnyMidnightBaseline = true;
      }
    }
    if (
      !hasAnyMidnightBaseline &&
      lookupPriorDailyCloseCents(itemPriceHistory?.[canonicalId], todayKey) !== null
    ) {
      hasAnyMidnightBaseline = true;
    }
  }

  // Also include purchase timestamps of assets bought today so the curve transitions cleanly
  for (let i = 0; i < activeLots.length; i++) {
    const lot = activeLots[i];
    if (lot.startSec > todayStartSec && lot.startSec < nowSec) {
      tsSet.add(lot.startSec);
      hasAnyMidnightBaseline = true;
    }
  }

  // Compute exact baseline offset so cash + any minor valuation rounding stays continuous with live NAV
  let liveItemsTotal = 0;
  for (let i = 0; i < activeLots.length; i++) {
    liveItemsTotal += activeLots[i].liveUnitCents;
  }
  const cashResidualCents = currentNavFloorCents - liveItemsTotal;

  const evalPortfolioNavAt = (tsSec: number): number => {
    let itemsSum = 0;
    for (let i = 0; i < activeLots.length; i++) {
      const lot = activeLots[i];
      // Strictly position-scoped: before today's purchase time, hold its cash-equivalent cost basis
      if (lot.startSec > todayStartSec && tsSec < lot.startSec) {
        itemsSum += lot.prePurchaseValueCents;
        continue;
      }
      const intraday = itemIntradayPrices?.[lot.canonicalId];
      const intradayPrice = lookupIntradayFloorAt(intraday, tsSec);
      let unitPrice: number;
      if (intradayPrice !== null) {
        unitPrice = intradayPrice;
      } else {
        const priorDaily = lookupPriorDailyCloseCents(
          itemPriceHistory?.[lot.canonicalId],
          todayKey,
        );
        unitPrice = priorDaily ?? lot.liveUnitCents;
      }
      itemsSum += unitPrice;
    }
    return itemsSum + cashResidualCents;
  };

  // Fallback to recent recorded portfolio_daily_nav snapshot when no item K-line/intraday exists
  if (!hasAnyMidnightBaseline && !hasAnyTodayIntradayTick) {
    const todayEpoch = dateKeyToEpochDay(todayKey);
    let prevSnap: PortfolioDailyNavRecord | null = null;
    for (let i = dailyNavs.length - 1; i >= 0; i--) {
      const row = dailyNavs[i];
      if (!row.snapshotDate || row.snapshotDate >= todayKey) continue;
      if (todayEpoch - dateKeyToEpochDay(row.snapshotDate) <= MAX_DAILY_SNAP_FALLBACK_DAYS) {
        prevSnap = row;
        break;
      }
    }
    if (prevSnap) {
      const startVal = prevSnap.navFloorCents;
      const endVal = currentNavFloorCents;
      const deltaCents = endVal - startVal;
      const deltaPct = startVal > 0 ? (deltaCents / startVal) * 100 : null;
      const points: NavHistoryPoint[] = [
        {
          date: '00:00',
          timestampSec: todayStartSec,
          xFraction: 0,
          navFloorCents: startVal,
          costBasisCents: currentActiveCostCents,
          cumNetRentCents: currentCumNetRentCents,
          openPnlFloorCents:
            currentOpenPnlFloorCents !== undefined
              ? currentOpenPnlFloorCents + (startVal - endVal)
              : undefined,
          isRecordedSnapshot: true,
        },
        {
          date: formatLocalTimeHHMM(nowSec),
          timestampSec: nowSec,
          xFraction: nowFrac,
          navFloorCents: endVal,
          costBasisCents: currentActiveCostCents,
          cumNetRentCents: currentCumNetRentCents,
          openPnlFloorCents: currentOpenPnlFloorCents,
          isRecordedSnapshot: true,
        },
      ];
      return {
        points,
        startValueCents: startVal,
        endValueCents: endVal,
        deltaCents,
        deltaPct,
        isPositive: deltaCents >= 0,
        hasCurveData: true,
        hasHistoricalKlinePoints: false,
      };
    }

    return {
      points: [],
      startValueCents: currentNavFloorCents,
      endValueCents: currentNavFloorCents,
      deltaCents: 0,
      deltaPct: null,
      isPositive: true,
      hasCurveData: false,
      hasHistoricalKlinePoints: false,
    };
  }

  if (hasAnyMidnightBaseline) {
    tsSet.add(todayStartSec);
  }
  const sortedTs = Array.from(tsSet).sort((a, b) => a - b);

  // Append live `nowSec` if not already at the exact rightmost timestamp
  if (sortedTs.length === 0 || nowSec - sortedTs[sortedTs.length - 1] >= 60) {
    sortedTs.push(nowSec);
  }

  if (sortedTs.length < 2) {
    return {
      points: [],
      startValueCents: currentNavFloorCents,
      endValueCents: currentNavFloorCents,
      deltaCents: 0,
      deltaPct: null,
      isPositive: true,
      hasCurveData: false,
      hasHistoricalKlinePoints: false,
    };
  }

  const points: NavHistoryPoint[] = sortedTs.map((ts, idx) => {
    const isLast = idx === sortedTs.length - 1;
    const navCents = isLast ? currentNavFloorCents : evalPortfolioNavAt(ts);
    const rawFrac = (ts - todayStartSec) / dayDurationSec;
    const xFraction = isLast
      ? nowFrac
      : Math.max(0, Math.min(nowFrac, rawFrac));
    return {
      date: ts === todayStartSec ? '00:00' : formatLocalTimeHHMM(ts),
      timestampSec: ts,
      xFraction,
      navFloorCents: navCents,
      costBasisCents: currentActiveCostCents,
      cumNetRentCents: currentCumNetRentCents,
      openPnlFloorCents:
        currentOpenPnlFloorCents !== undefined
          ? currentOpenPnlFloorCents + (navCents - currentNavFloorCents)
          : undefined,
      isRecordedSnapshot: false,
    };
  });

  const startValueCents = points[0].navFloorCents;
  const endValueCents = points[points.length - 1].navFloorCents;
  const deltaCents = endValueCents - startValueCents;
  const deltaPct =
    startValueCents > 0 ? (deltaCents / startValueCents) * 100 : null;

  return {
    points,
    startValueCents,
    endValueCents,
    deltaCents,
    deltaPct,
    isPositive: deltaCents >= 0,
    hasCurveData: points.length >= 2,
    hasHistoricalKlinePoints: true,
  };
}
