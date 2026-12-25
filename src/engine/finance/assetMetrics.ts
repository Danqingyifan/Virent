import {
  getSellFeeRateForPlatform,
  getWithdrawFeeRateForPlatform,
} from '@/engine/platformFees';
import { resolveSnapshotBid } from '@/engine/valuationBid';
import type {
  AssetComputedMetrics,
  AssetRecord,
  FeeConfig,
  PlatformCode,
  PriceSnapshotRecord,
  RentalOrderRecord,
  ValuationPlatform,
} from '@/types/domain';

const SECONDS_PER_DAY = 86400;
const DEFAULT_TRADE_COOLDOWN_SEC = 8 * SECONDS_PER_DAY;
const SHORT_SAMPLE_DAYS = 7;

/**
 * Merges potentially overlapping [startSec, endSec] intervals and returns
 * total covered duration in fractional days.
 */
export function mergeTimeIntervalsToDays(
  intervals: [number, number][],
): number {
  const valid = intervals
    .filter(([s, e]) => Number.isFinite(s) && Number.isFinite(e) && e > s)
    .sort((a, b) => a[0] - b[0]);

  if (valid.length === 0) return 0;

  let totalSec = 0;
  let [curStart, curEnd] = valid[0];

  for (let i = 1; i < valid.length; i++) {
    const [nextStart, nextEnd] = valid[i];
    if (nextStart <= curEnd) {
      curEnd = Math.max(curEnd, nextEnd);
    } else {
      totalSec += curEnd - curStart;
      curStart = nextStart;
      curEnd = nextEnd;
    }
  }
  totalSec += curEnd - curStart;
  return totalSec / SECONDS_PER_DAY;
}

function clampInterval(
  start: number,
  end: number,
  minBound: number,
  maxBound: number,
): [number, number] | null {
  const s = Math.max(start, minBound);
  const e = Math.min(end, maxBound);
  return e > s ? [s, e] : null;
}

export function computeAssetMetrics(
  asset: AssetRecord,
  rentals: RentalOrderRecord[],
  quote: PriceSnapshotRecord | undefined,
  feeConfig: FeeConfig,
  nowSec: number,
  fallbackPlatform?: PlatformCode | ValuationPlatform,
): AssetComputedMetrics {
  const endBound =
    asset.status === 'SETTLED' && asset.settledTime !== null
      ? asset.settledTime
      : nowSec;
  const startBound = Math.min(asset.purchaseTime, endBound);
  const holdingDays = Math.max(0, (endBound - startBound) / SECONDS_PER_DAY);
  const isShortSample = holdingDays < SHORT_SAMPLE_DAYS;

  const rentingIntervals: [number, number][] = [];
  const cooldownIntervals: [number, number][] = [];

  // Initial post-purchase Steam trade cooldown if purchased on a platform
  if (
    asset.costSource !== 'UNLINKED' &&
    asset.purchasePlatform !== 'OFFLINE' &&
    asset.purchasePlatform !== null
  ) {
    const firstLeaseStart =
      rentals.length > 0
        ? Math.min(...rentals.map((r) => r.startTime))
        : endBound;
    const initialCdEnd = Math.min(
      startBound + DEFAULT_TRADE_COOLDOWN_SEC,
      firstLeaseStart,
    );
    const clamped = clampInterval(startBound, initialCdEnd, startBound, endBound);
    if (clamped) cooldownIntervals.push(clamped);
  }

  let netRentEarnedCents = 0;
  let netRentAfterWithdrawCents = 0;
  let activeRental: RentalOrderRecord | null = null;

  for (const r of rentals) {
    const rentalNet = r.netRentCents + r.compensationCents;
    netRentEarnedCents += rentalNet;
    netRentAfterWithdrawCents +=
      rentalNet *
      (feeConfig.deductWithdrawFeeInApr
        ? 1 - getWithdrawFeeRateForPlatform(feeConfig, r.platform)
        : 1);

    if (r.status === 'ACTIVE' || r.status === 'RETURNING') {
      activeRental = r;
    }

    const rEnd =
      r.actualReturnTime ??
      (r.status === 'ACTIVE' || r.status === 'RETURNING'
        ? endBound
        : r.expectedEndTime);
    const clampedRent = clampInterval(r.startTime, rEnd, startBound, endBound);
    if (clampedRent) rentingIntervals.push(clampedRent);

    if (
      r.actualReturnTime !== null &&
      r.cooldownEndTime !== null &&
      r.cooldownEndTime > r.actualReturnTime
    ) {
      const clampedCd = clampInterval(
        r.actualReturnTime,
        r.cooldownEndTime,
        startBound,
        endBound,
      );
      if (clampedCd) cooldownIntervals.push(clampedCd);
    }
  }

  // Also include currently recorded active cooldown window if present
  if (asset.cooldownUntil !== null && asset.status === 'COOLDOWN') {
    const estCdStart = Math.max(
      startBound,
      asset.cooldownUntil - DEFAULT_TRADE_COOLDOWN_SEC,
    );
    const clampedCd = clampInterval(
      estCdStart,
      asset.cooldownUntil,
      startBound,
      endBound,
    );
    if (clampedCd) cooldownIntervals.push(clampedCd);
  }

  const rentingDays = mergeTimeIntervalsToDays(rentingIntervals);
  const occupiedDays = mergeTimeIntervalsToDays([
    ...rentingIntervals,
    ...cooldownIntervals,
  ]);
  const cooldownDays = Math.min(
    Math.max(0, occupiedDays - rentingDays),
    Math.max(0, holdingDays - rentingDays),
  );
  const idleDays = Math.max(0, holdingDays - rentingDays - cooldownDays);
  const occupancyRate = holdingDays > 0 ? Math.min(1, rentingDays / holdingDays) : 0;

  const marketFloorValueCents =
    asset.status === 'SETTLED'
      ? asset.settledNetCents ?? 0
      : quote && quote.sellFloorCents > 0
        ? quote.sellFloorCents
        : asset.purchaseCostCents;
  const { bidCents, bidPlatform } = resolveSnapshotBid(quote);
  const effectivePlatform =
    bidPlatform ?? quote?.primaryPlatform ?? fallbackPlatform;
  const effSellFeeRate = getSellFeeRateForPlatform(feeConfig, effectivePlatform);
  const effWithdrawFeeRate = getWithdrawFeeRateForPlatform(
    feeConfig,
    effectivePlatform,
  );
  const liquidationNetValueCents =
    asset.status === 'SETTLED'
      ? asset.settledNetCents ?? 0
      : bidCents > 0
        ? Math.round(
            bidCents *
              (1 - effSellFeeRate) *
              (1 - effWithdrawFeeRate),
          )
        : 0;

  const effectiveValueCents =
    asset.status === 'SETTLED'
      ? asset.settledNetCents ?? 0
      : marketFloorValueCents;

  const hasValidCost = asset.purchaseCostCents > 0;
  const costCents = asset.purchaseCostCents;

  const paybackRatio = hasValidCost ? netRentEarnedCents / costCents : null;
  let daysToPayback: number | null = null;
  if (hasValidCost && netRentEarnedCents < costCents && netRentEarnedCents > 0) {
    const dailyNetRent = netRentEarnedCents / Math.max(holdingDays, 1);
    daysToPayback = Math.ceil((costCents - netRentEarnedCents) / dailyNetRent);
  }

  const principalPnlCents = hasValidCost ? effectiveValueCents - costCents : null;
  const totalPnlCents =
    hasValidCost && principalPnlCents !== null
      ? netRentEarnedCents + principalPnlCents
      : null;

  const realizedRentalApr = hasValidCost
    ? (netRentAfterWithdrawCents / costCents) *
      (365 / Math.max(holdingDays, 1))
    : null;

  const comprehensiveApr =
    hasValidCost && totalPnlCents !== null
      ? (totalPnlCents / costCents) * (365 / Math.max(holdingDays, 1))
      : null;

  return {
    assetId: asset.id,
    holdingDays,
    isShortSample,
    rentingDays,
    cooldownDays,
    idleDays,
    occupancyRate,
    rentalCount: rentals.length,
    activeRental,
    netRentEarnedCents,
    netRentAfterWithdrawCents,
    paybackRatio,
    daysToPayback,
    marketFloorValueCents,
    liquidationNetValueCents,
    effectiveValueCents,
    principalPnlCents,
    totalPnlCents,
    realizedRentalApr,
    comprehensiveApr,
  };
}
