import type { ItemPriceHistoryPoint } from '@/db/repositories/priceHistoryRepo';
import {
  getSellFeeRateForPlatform,
  getWithdrawFeeRateForPlatform,
} from '@/engine/platformFees';
import type {
  AssetRecord,
  FeeConfig,
  PlatformAccountRecord,
  PortfolioDailyNavRecord,
  PriceSnapshotRecord,
  RentalOrderRecord,
  ValuationMode,
  ValuationPlatform,
  WithdrawalRecord,
} from '@/types/domain';

export type NavRangeKey = '1W' | '1M' | '3M' | 'YTD' | '1Y' | 'MAX';
export const NAV_RANGE_KEYS: NavRangeKey[] = ['1W', '1M', '3M', 'YTD', '1Y', 'MAX'];

export interface NavHistoryPoint {
  date: string; // 'YYYY-MM-DD'
  navFloorCents: number;
  navLiquidationCents: number;
  costBasisCents: number;
  cumNetRentCents?: number;
  openPnlFloorCents?: number;
  openPnlLiquidationCents?: number;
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
  feeConfig: FeeConfig;
  primaryValuationPlatform?: ValuationPlatform;
  nowSec: number;
  currentNavFloorCents?: number;
  currentNavLiquidationCents?: number;
  currentActiveCostCents?: number;
  currentCashTotalCents?: number;
  currentCumNetRentCents?: number;
  currentOpenPnlFloorCents?: number;
  currentOpenPnlLiquidationCents?: number;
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
    feeConfig,
    primaryValuationPlatform,
    nowSec,
    currentNavFloorCents,
    currentNavLiquidationCents,
    currentActiveCostCents,
    currentCashTotalCents,
    currentCumNetRentCents,
    currentOpenPnlFloorCents,
    currentOpenPnlLiquidationCents,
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

  const withdrawFeeRate = getWithdrawFeeRateForPlatform(
    feeConfig,
    primaryValuationPlatform,
  );
  let accountsCashFloorCents = 0;
  let accountsCashLiqCents = 0;
  for (const acc of accounts) {
    const raw = acc.availableBalanceCents + acc.pendingRentCents;
    accountsCashFloorCents += raw;
    const wdRate = getWithdrawFeeRateForPlatform(feeConfig, acc.platform);
    accountsCashLiqCents += Math.round(raw * (1 - wdRate));
  }
  const cashLiqRatio =
    accountsCashFloorCents > 0
      ? accountsCashLiqCents / accountsCashFloorCents
      : 1 - withdrawFeeRate;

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
      const estCashLiq = Math.round(row.cashTotalCents * cashLiqRatio);
      const activeLiq = Math.max(0, row.navLiquidationCents - estCashLiq);
      map.set(row.snapshotDate, {
        date: row.snapshotDate,
        navFloorCents: row.navFloorCents,
        navLiquidationCents: row.navLiquidationCents,
        costBasisCents: row.totalCostCents,
        cumNetRentCents: row.cumNetRentCents,
        openPnlFloorCents: activeFloor - row.totalCostCents + row.cumNetRentCents + sPnl - wFee,
        openPnlLiquidationCents: activeLiq - row.totalCostCents + row.cumNetRentCents + sPnl - wFee,
        isRecordedSnapshot: true,
      });
    }
    if (currentNavFloorCents !== undefined) {
      map.set(todayKey, {
        date: todayKey,
        navFloorCents: currentNavFloorCents,
        navLiquidationCents: currentNavLiquidationCents ?? currentNavFloorCents,
        costBasisCents: currentActiveCostCents ?? 0,
        cumNetRentCents: currentCumNetRentCents,
        openPnlFloorCents: currentOpenPnlFloorCents,
        openPnlLiquidationCents: currentOpenPnlLiquidationCents,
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
            navLiquidationCents:
              currentNavLiquidationCents ?? currentNavFloorCents,
            costBasisCents: currentActiveCostCents ?? 0,
            cumNetRentCents: currentCumNetRentCents,
            openPnlFloorCents: currentOpenPnlFloorCents,
            openPnlLiquidationCents: currentOpenPnlLiquidationCents,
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
  const cashLiqBaselineCents = Math.round(cashFloorBaselineCents * cashLiqRatio);

  const sellFeeRate = getSellFeeRateForPlatform(
    feeConfig,
    primaryValuationPlatform,
  );
  const liqFactor = (1 - sellFeeRate) * (1 - withdrawFeeRate);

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
        navLiquidationCents: currentNavLiquidationCents ?? currentNavFloorCents,
        costBasisCents: currentActiveCostCents ?? 0,
        cumNetRentCents:
          currentCumNetRentCents ??
          (sortedRentals.length > 0 ? runningCumNetRentCents : undefined),
        openPnlFloorCents: currentOpenPnlFloorCents,
        openPnlLiquidationCents: currentOpenPnlLiquidationCents,
        isRecordedSnapshot: true,
      });
    } else {
      const recorded = dailyNavMap.get(cursorKey);
      if (recorded) {
        const activeFloor =
          recorded.inInventoryValCents +
          recorded.rentingValCents +
          recorded.cooldownValCents;
        const estCashLiq = Math.round(recorded.cashTotalCents * cashLiqRatio);
        const activeLiq = Math.max(
          0,
          recorded.navLiquidationCents - estCashLiq,
        );
        points.push({
          date: cursorKey,
          navFloorCents: recorded.navFloorCents,
          navLiquidationCents: recorded.navLiquidationCents,
          costBasisCents: recorded.totalCostCents,
          cumNetRentCents: recorded.cumNetRentCents,
          openPnlFloorCents:
            activeFloor -
            recorded.totalCostCents +
            recorded.cumNetRentCents +
            runningSettledPnlCents -
            runningWithdrawFeeCents,
          openPnlLiquidationCents:
            activeLiq -
            recorded.totalCostCents +
            recorded.cumNetRentCents +
            runningSettledPnlCents -
            runningWithdrawFeeCents,
          isRecordedSnapshot: true,
        });
      } else {
        let activeItemsFloorCents = 0;
        let activeItemsLiqCents = 0;
        let costedItemsFloorCents = 0;
        let costedItemsLiqCents = 0;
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
          let itemLiq = 0;
          if (klinePrice !== null) {
            pricedCount += 1;
            pricedCostCents += cost;
            itemFloor = klinePrice;
            itemLiq = Math.round(klinePrice * liqFactor);
          } else {
            // Minor unpriced leftovers retain cost basis (or live quote if zero-cost)
            const fallback = cost > 0 ? cost : asset.fallbackQuote;
            itemFloor = fallback;
            itemLiq = Math.round(fallback * liqFactor);
          }
          activeItemsFloorCents += itemFloor;
          activeItemsLiqCents += itemLiq;
          if (cost > 0) {
            costedItemsFloorCents += itemFloor;
            costedItemsLiqCents += itemLiq;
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
          const liqCents =
            activeItemsLiqCents + Math.max(0, cashLiqBaselineCents);
          const hasRentInfo = sortedRentals.length > 0;
          points.push({
            date: cursorKey,
            navFloorCents: floorCents,
            navLiquidationCents: liqCents,
            costBasisCents: costCents,
            cumNetRentCents: hasRentInfo ? runningCumNetRentCents : undefined,
            openPnlFloorCents:
              costedItemsFloorCents -
              costCents +
              runningCumNetRentCents +
              runningSettledPnlCents -
              runningWithdrawFeeCents,
            openPnlLiquidationCents:
              costedItemsLiqCents -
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
  valuationMode: ValuationMode,
  nowSec: number,
): NavPeriodStats {
  const valueOf = (p: NavHistoryPoint) =>
    valuationMode === 'LIQUIDATION' ? p.navLiquidationCents : p.navFloorCents;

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
