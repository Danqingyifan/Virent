import { createItemIdentityGroupResolver } from '@/engine/itemIdentity';
import type {
  AssetComputedMetrics,
  AssetPositionMetrics,
  AssetRecord,
  ItemDictionaryRecord,
} from '@/types/domain';

export type HoldingSortKey =
  | 'COMPREHENSIVE_APR'
  | 'APR'
  | 'PAYBACK'
  | 'ROI'
  | 'VALUE';

function pickRepresentativeAsset(
  items: AssetRecord[],
  metricsByAssetId: Record<string, AssetComputedMetrics>,
  dictionaryMap: Record<string, ItemDictionaryRecord>,
): AssetRecord {
  return [...items].sort((a, b) => {
    const dictA = dictionaryMap[a.canonicalId];
    const dictB = dictionaryMap[b.canonicalId];
    const aHasVisual = dictA?.valvePresentation || dictA?.iconUrl ? 1 : 0;
    const bHasVisual = dictB?.valvePresentation || dictB?.iconUrl ? 1 : 0;
    if (aHasVisual !== bHasVisual) return bHasVisual - aHasVisual;

    const aActive = a.status !== 'SETTLED' ? 1 : 0;
    const bActive = b.status !== 'SETTLED' ? 1 : 0;
    if (aActive !== bActive) return bActive - aActive;

    const aVal = metricsByAssetId[a.id]?.effectiveValueCents ?? 0;
    const bVal = metricsByAssetId[b.id]?.effectiveValueCents ?? 0;
    return bVal - aVal;
  })[0];
}

export function buildAssetPositionGroups(params: {
  displayedAssets: AssetRecord[];
  allAssets: AssetRecord[];
  metricsByAssetId: Record<string, AssetComputedMetrics>;
  dictionaryMap: Record<string, ItemDictionaryRecord>;
  stackByPosition: boolean;
  sortBy: HoldingSortKey;
}): AssetPositionMetrics[] {
  const {
    displayedAssets,
    allAssets,
    metricsByAssetId,
    dictionaryMap,
    stackByPosition,
    sortBy,
  } = params;

  const resolveGroup = createItemIdentityGroupResolver(dictionaryMap);
  const buckets: AssetRecord[][] = [];
  if (!stackByPosition) {
    for (const asset of displayedAssets) {
      buckets.push([asset]);
    }
  } else {
    const bucketByGroup = new Map<string, AssetRecord[]>();
    for (const asset of displayedAssets) {
      const groupId = resolveGroup(asset.canonicalId);
      let existing = bucketByGroup.get(groupId);
      if (!existing) {
        existing = [];
        bucketByGroup.set(groupId, existing);
        buckets.push(existing);
      }
      existing.push(asset);
    }
  }

  const settledByGroup = new Map<string, AssetRecord[]>();
  for (const a of allAssets) {
    if (a.status !== 'SETTLED') continue;
    const g = resolveGroup(a.canonicalId);
    let list = settledByGroup.get(g);
    if (!list) {
      list = [];
      settledByGroup.set(g, list);
    }
    list.push(a);
  }

  const usedKeys = new Set<string>();
  const positions: AssetPositionMetrics[] = buckets.map((items) => {
    const representative = pickRepresentativeAsset(
      items,
      metricsByAssetId,
      dictionaryMap,
    );
    let key = stackByPosition
      ? `pos::${representative.canonicalId}`
      : representative.id;
    if (usedKeys.has(key)) {
      key = `pos::${representative.id}`;
    }
    usedKeys.add(key);

    const quantity = items.length;
    let rentingCount = 0;
    let cooldownCount = 0;
    let availableCount = 0;
    let settledCount = 0;
    let totalCostCents = 0;
    let totalValueCents = 0;
    let totalNetRentCents = 0;
    let totalRentalCount = 0;
    let totalHoldingDays = 0;
    let totalRentingDays = 0;

    for (const asset of items) {
      if (asset.status === 'RENTING') rentingCount += 1;
      else if (asset.status === 'COOLDOWN') cooldownCount += 1;
      else if (asset.status === 'SETTLED') settledCount += 1;
      else availableCount += 1;

      totalCostCents += asset.purchaseCostCents;
      const m = metricsByAssetId[asset.id];
      totalValueCents += m?.effectiveValueCents ?? 0;
      totalNetRentCents += m?.netRentEarnedCents ?? 0;
      totalRentalCount += m?.rentalCount ?? 0;
      totalHoldingDays += m?.holdingDays ?? 0;
      totalRentingDays += m?.rentingDays ?? 0;
    }

    const costedItems = items.filter((a) => a.purchaseCostCents > 0);
    const costedCount = costedItems.length;
    const unlinkedCount = quantity - costedCount;
    const avgCostCents =
      costedCount > 0
        ? Math.round(
            costedItems.reduce((sum, a) => sum + a.purchaseCostCents, 0) /
              costedCount,
          )
        : 0;
    const avgValueCents =
      quantity > 0 ? Math.round(totalValueCents / quantity) : 0;

    const costedNetRentCents = costedItems.reduce(
      (sum, a) => sum + (metricsByAssetId[a.id]?.netRentEarnedCents ?? 0),
      0,
    );
    const totalPrincipalPnlCents =
      costedCount > 0
        ? costedItems.reduce(
            (sum, a) => sum + (metricsByAssetId[a.id]?.principalPnlCents ?? 0),
            0,
          )
        : null;
    const principalPnlRatio =
      costedCount > 0 && totalCostCents > 0 && totalPrincipalPnlCents !== null
        ? totalPrincipalPnlCents / totalCostCents
        : null;
    const totalPnlCents =
      totalPrincipalPnlCents !== null
        ? costedNetRentCents + totalPrincipalPnlCents
        : null;

    const occupancyRate =
      totalHoldingDays > 0
        ? Math.min(1, totalRentingDays / totalHoldingDays)
        : 0;
    const paybackRatio =
      costedCount > 0 && totalCostCents > 0
        ? costedNetRentCents / totalCostCents
        : null;

    let capitalYears = 0;
    let costedNetRentAfterWithdraw = 0;
    let costedTotalPnl = 0;
    for (const a of costedItems) {
      const m = metricsByAssetId[a.id];
      if (!m) continue;
      capitalYears += a.purchaseCostCents * (Math.max(m.holdingDays, 1) / 365);
      costedNetRentAfterWithdraw += m.netRentAfterWithdrawCents;
      costedTotalPnl += m.totalPnlCents ?? 0;
    }

    const realizedRentalApr =
      capitalYears > 0 ? costedNetRentAfterWithdraw / capitalYears : null;
    const comprehensiveApr =
      capitalYears > 0 ? costedTotalPnl / capitalYears : null;

    const isShortSample =
      costedCount > 0
        ? costedItems.every(
            (a) => metricsByAssetId[a.id]?.isShortSample ?? false,
          )
        : items.every((a) => metricsByAssetId[a.id]?.isShortSample ?? false);

    let historicalSettledCount = 0;
    let historicalSettledRealizedPnlCents = 0;
    let historicalSettledRentCents = 0;
    let lifetimeTotalPnlCents = totalPnlCents;

    if (items.some((a) => a.status !== 'SETTLED')) {
      const bucketItemIds = new Set(items.map((a) => a.id));
      const groupSettled =
        settledByGroup.get(resolveGroup(representative.canonicalId)) ?? [];
      const settledSiblings = groupSettled.filter(
        (a) => !bucketItemIds.has(a.id),
      );
      historicalSettledCount = settledSiblings.length;
      if (historicalSettledCount > 0) {
        for (const sibling of settledSiblings) {
          const m = metricsByAssetId[sibling.id];
          historicalSettledRealizedPnlCents += m?.totalPnlCents ?? 0;
          historicalSettledRentCents += m?.netRentEarnedCents ?? 0;
        }
        lifetimeTotalPnlCents =
          (totalPnlCents ?? 0) + historicalSettledRealizedPnlCents;
      }
    }

    return {
      key,
      canonicalId: representative.canonicalId,
      representative,
      items,
      quantity,
      costedCount,
      unlinkedCount,
      rentingCount,
      cooldownCount,
      availableCount,
      settledCount,
      totalCostCents,
      avgCostCents,
      totalValueCents,
      avgValueCents,
      totalPrincipalPnlCents,
      principalPnlRatio,
      totalNetRentCents,
      totalPnlCents,
      totalRentalCount,
      occupancyRate,
      paybackRatio,
      realizedRentalApr,
      comprehensiveApr,
      isShortSample,
      historicalSettledCount,
      historicalSettledRealizedPnlCents,
      historicalSettledRentCents,
      lifetimeTotalPnlCents,
    };
  });

  const getPositionRoi = (p: AssetPositionMetrics): number | null =>
    p.costedCount > 0 && p.totalCostCents > 0 && p.totalPnlCents !== null
      ? p.totalPnlCents / p.totalCostCents
      : null;

  return positions.sort((a, b) => {
    if (sortBy === 'COMPREHENSIVE_APR') {
      return (b.comprehensiveApr ?? -999) - (a.comprehensiveApr ?? -999);
    }
    if (sortBy === 'APR') {
      return (b.realizedRentalApr ?? -999) - (a.realizedRentalApr ?? -999);
    }
    if (sortBy === 'PAYBACK') {
      return (b.paybackRatio ?? -1) - (a.paybackRatio ?? -1);
    }
    if (sortBy === 'ROI') {
      const aRoi = getPositionRoi(a);
      const bRoi = getPositionRoi(b);
      if (aRoi === null && bRoi === null) {
        return b.totalValueCents - a.totalValueCents;
      }
      if (aRoi === null) return 1;
      if (bRoi === null) return -1;
      if (bRoi !== aRoi) return bRoi - aRoi;
      return b.totalValueCents - a.totalValueCents;
    }
    return b.totalValueCents - a.totalValueCents;
  });
}
