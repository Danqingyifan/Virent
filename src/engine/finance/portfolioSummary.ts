import { computeAssetMetrics } from '@/engine/finance/assetMetrics';
import {
  getSellFeeRateForPlatform,
  getWithdrawFeeRateForPlatform,
} from '@/engine/platformFees';
import { buildPortfolioTodoAlerts } from '@/engine/portfolioAlerts';
import { aggregatePortfolioBuckets } from '@/engine/stateMachine';
import {
  getAssetHoldingPurpose,
  type AssetComputedMetrics,
  type AssetRecord,
  type CashflowRecord,
  type FeeConfig,
  type MonthlyRentPoint,
  type PlatformAccountRecord,
  type PortfolioSummary,
  type PriceSnapshotRecord,
  type RentalOrderRecord,
  type ValuationPlatform,
} from '@/types/domain';

/**
 * Auto-estimates net out-of-pocket external capital via cash conservation:
 * Buy - SellNet - BuyoutNet - RentNet - Comp + WithdrawFees + PlatformWallets
 * = -sum(cashflow_ledger.amountCents) + walletCashTotalCents
 */
export function computeEstimatedNetExternalCapitalCents(
  cashflows: readonly Pick<CashflowRecord, 'amountCents'>[],
  walletCashTotalCents: number,
): number {
  const sumCf = cashflows.reduce((s, cf) => s + cf.amountCents, 0);
  return -sumCf + Math.max(0, walletCashTotalCents);
}

function buildMonthlyRentSeries(
  allRentals: RentalOrderRecord[],
): MonthlyRentPoint[] {
  const map = new Map<string, { netRentCents: number; leaseCount: number }>();

  for (const r of allRentals) {
    const ts = r.actualReturnTime ?? r.startTime;
    const d = new Date(ts * 1000);
    const year = d.getFullYear();
    const month = String(d.getMonth() + 1).padStart(2, '0');
    const key = `${year}-${month}`;
    const prev = map.get(key) ?? { netRentCents: 0, leaseCount: 0 };
    prev.netRentCents += r.netRentCents + r.compensationCents;
    prev.leaseCount += 1;
    map.set(key, prev);
  }

  return Array.from(map.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .slice(-6)
    .map(([monthKey, val]) => ({
      monthKey,
      label: `${Number.parseInt(monthKey.slice(5, 7), 10)}月`,
      netRentCents: val.netRentCents,
      leaseCount: val.leaseCount,
    }));
}

export function computePortfolioSummary(
  assets: AssetRecord[],
  rentalsByAsset: Record<string, RentalOrderRecord[]>,
  quotesByCanonical: Record<string, PriceSnapshotRecord>,
  accounts: PlatformAccountRecord[],
  feeConfig: FeeConfig,
  nowSec: number,
  primaryValuationPlatform?: ValuationPlatform,
  realizedWithdrawFeeCents = 0,
): PortfolioSummary {
  const buckets = aggregatePortfolioBuckets(
    assets,
    quotesByCanonical,
    accounts,
    feeConfig.sellFeeRate,
    feeConfig.withdrawFeeRate,
    (platform) => ({
      sellFeeRate: getSellFeeRateForPlatform(
        feeConfig,
        platform ?? primaryValuationPlatform,
      ),
      withdrawFeeRate: getWithdrawFeeRateForPlatform(
        feeConfig,
        platform ?? primaryValuationPlatform,
      ),
    }),
  );

  const navFloorCents = buckets.cashTotalCents + buckets.activeItemsFloorCents;
  const cashLiquidationCents = accounts.reduce((sum, acc) => {
    const accCash = acc.availableBalanceCents + acc.pendingRentCents;
    const wdRate = getWithdrawFeeRateForPlatform(feeConfig, acc.platform);
    return sum + Math.round(accCash * (1 - wdRate));
  }, 0);
  const navLiquidationCents =
    cashLiquidationCents + buckets.activeItemsLiquidationCents;

  const metricsByAssetId: Record<string, AssetComputedMetrics> = {};
  const allRentals: RentalOrderRecord[] = [];

  let activeCostCents = 0;
  let totalHistoricalCostCents = 0;
  let principalUnrealizedPnlCents = 0;
  let principalLiquidationPnlCents = 0;
  let settledRealizedPnlCents = 0;
  let cumNetRentCents = 0;
  let costedCumNetRentCents = 0;
  let costedCumNetRentAfterWithdrawCents = 0;

  let weightedHoldDaysNumerator = 0;
  let totalRentingDays = 0;
  let totalHoldingDays = 0;

  for (const asset of assets) {
    const assetRentals = rentalsByAsset[asset.id] ?? [];
    allRentals.push(...assetRentals);

    const metrics = computeAssetMetrics(
      asset,
      assetRentals,
      quotesByCanonical[asset.canonicalId],
      feeConfig,
      nowSec,
      primaryValuationPlatform,
    );
    metricsByAssetId[asset.id] = metrics;

    cumNetRentCents += metrics.netRentEarnedCents;
    totalRentingDays += metrics.rentingDays;
    totalHoldingDays += metrics.holdingDays;

    if (asset.purchaseCostCents > 0) {
      totalHistoricalCostCents += asset.purchaseCostCents;
      costedCumNetRentCents += metrics.netRentEarnedCents;
      costedCumNetRentAfterWithdrawCents += metrics.netRentAfterWithdrawCents;
      weightedHoldDaysNumerator +=
        asset.purchaseCostCents * Math.max(metrics.holdingDays, 1);
    }

    if (asset.status === 'SETTLED') {
      if (metrics.principalPnlCents !== null) {
        settledRealizedPnlCents += metrics.principalPnlCents;
      }
    } else {
      if (asset.purchaseCostCents > 0) {
        activeCostCents += asset.purchaseCostCents;
        principalLiquidationPnlCents +=
          metrics.liquidationNetValueCents - asset.purchaseCostCents;
      }
      if (metrics.principalPnlCents !== null) {
        principalUnrealizedPnlCents += metrics.principalPnlCents;
      }
    }
  }

  const totalWithdrawFeesCents = Math.max(
    0,
    Math.round(realizedWithdrawFeeCents),
  );
  const totalComprehensivePnlCents =
    cumNetRentCents +
    principalUnrealizedPnlCents +
    settledRealizedPnlCents -
    totalWithdrawFeesCents;
  const totalComprehensiveLiquidationPnlCents =
    cumNetRentCents +
    principalLiquidationPnlCents +
    settledRealizedPnlCents -
    totalWithdrawFeesCents;

  const costedComprehensivePnlCents =
    costedCumNetRentCents +
    principalUnrealizedPnlCents +
    settledRealizedPnlCents -
    totalWithdrawFeesCents;
  const costedComprehensiveLiquidationPnlCents =
    costedCumNetRentCents +
    principalLiquidationPnlCents +
    settledRealizedPnlCents -
    totalWithdrawFeesCents;

  const avgWeightedDays =
    totalHistoricalCostCents > 0
      ? Math.max(weightedHoldDaysNumerator / totalHistoricalCostCents, 1)
      : 0;

  const overallRealizedRentalApr =
    totalHistoricalCostCents > 0 && avgWeightedDays > 0
      ? (costedCumNetRentAfterWithdrawCents / totalHistoricalCostCents) *
        (365 / avgWeightedDays)
      : null;

  const overallComprehensiveApr =
    totalHistoricalCostCents > 0 && avgWeightedDays > 0
      ? (costedComprehensivePnlCents / totalHistoricalCostCents) *
        (365 / avgWeightedDays)
      : null;

  const overallComprehensiveLiquidationApr =
    totalHistoricalCostCents > 0 && avgWeightedDays > 0
      ? (costedComprehensiveLiquidationPnlCents / totalHistoricalCostCents) *
        (365 / avgWeightedDays)
      : null;

  const overallOccupancyRate =
    totalHoldingDays > 0 ? Math.min(1, totalRentingDays / totalHoldingDays) : 0;

  // Leaderboards (active assets with valid cost & >= 7 days preferred)
  const activePairs = assets
    .filter((a) => a.status !== 'SETTLED' && a.purchaseCostCents > 0)
    .map((asset) => ({ asset, metrics: metricsByAssetId[asset.id] }))
    .filter(({ metrics }) => metrics.realizedRentalApr !== null);

  const topPerformers = [...activePairs]
    .filter(({ asset }) => getAssetHoldingPurpose(asset) === 'RENTAL')
    .map(({ metrics }) => metrics)
    .sort((a, b) => (b.realizedRentalApr ?? -99) - (a.realizedRentalApr ?? -99))
    .slice(0, 3);

  const lowEfficiencyAlerts = [...activePairs]
    .filter(({ asset, metrics: m }) => {
      if (getAssetHoldingPurpose(asset) === 'APPRECIATION') {
        return m.totalPnlCents !== null && m.totalPnlCents < 0;
      }
      return (
        m.idleDays >= 10 ||
        (m.totalPnlCents !== null && m.totalPnlCents < 0) ||
        (m.realizedRentalApr !== null && m.realizedRentalApr < 0.08)
      );
    })
    .map(({ metrics }) => metrics)
    .sort((a, b) => (a.comprehensiveApr ?? 99) - (b.comprehensiveApr ?? 99))
    .slice(0, 3);

  const todoAlerts = buildPortfolioTodoAlerts(assets, metricsByAssetId, nowSec);

  return {
    buckets,
    navFloorCents,
    navLiquidationCents,
    activeCostCents,
    totalHistoricalCostCents,
    principalUnrealizedPnlCents,
    principalLiquidationPnlCents,
    settledRealizedPnlCents,
    cumNetRentCents,
    totalWithdrawFeesCents,
    totalComprehensivePnlCents,
    totalComprehensiveLiquidationPnlCents,
    overallRealizedRentalApr,
    overallComprehensiveApr,
    overallComprehensiveLiquidationApr,
    overallOccupancyRate,
    metricsByAssetId,
    topPerformers,
    lowEfficiencyAlerts,
    todoAlerts,
    monthlyRentSeries: buildMonthlyRentSeries(allRentals),
  };
}
