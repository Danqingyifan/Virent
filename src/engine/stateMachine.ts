import { resolveSnapshotBid } from '@/engine/valuationBid';
import {
  AssetRecord,
  AssetStatus,
  PlatformAccountRecord,
  PlatformCode,
  PortfolioBucketBreakdown,
  PriceSnapshotRecord,
  RentalOrderRecord,
  SettledType,
  ValuationPlatform,
} from '@/types/domain';

export interface StatusResolutionInput {
  currentStatus: AssetStatus;
  settledType: SettledType | null;
  existingCooldownUntil: number | null;
  isListed: boolean;
  rentals: RentalOrderRecord[];
  steamScan?: {
    inOwnerInventory: boolean;
    steamCooldownUntil: number | null;
  };
}

export interface StatusResolutionResult {
  status: AssetStatus;
  cooldownUntil: number | null;
}

/**
 * 5-State Lifecycle Arbitration Engine (Section 4 of TECHNICAL_DESIGN.md).
 * Priority: SETTLED > Steam Return Cooldown Override > RENTING > COOLDOWN > LISTED > IN_INVENTORY.
 */
export function resolveAssetStatus(
  input: StatusResolutionInput,
  nowSec: number,
): StatusResolutionResult {
  // 1. Terminal settled state always wins (only when explicitly settled with a settledType/status,
  // never forced purely from a synced rental status string with null proceeds)
  if (input.settledType !== null || input.currentStatus === 'SETTLED') {
    return { status: 'SETTLED', cooldownUntil: null };
  }

  const activeRental = input.rentals.find(
    (r) => r.status === 'ACTIVE' || r.status === 'RETURNING',
  );

  // 2. Anti-double-counting return override:
  // If Steam confirms the skin has returned to the owner's inventory with a fresh
  // trade cooldown newer than the active rental start, override stale platform status.
  if (
    activeRental &&
    input.steamScan?.inOwnerInventory &&
    input.steamScan.steamCooldownUntil !== null &&
    input.steamScan.steamCooldownUntil > activeRental.startTime &&
    input.steamScan.steamCooldownUntil > nowSec
  ) {
    return {
      status: 'COOLDOWN',
      cooldownUntil: input.steamScan.steamCooldownUntil,
    };
  }

  // 3. Active rental
  if (activeRental) {
    return { status: 'RENTING', cooldownUntil: null };
  }

  // 4. Active Steam trade cooldown (either from Steam scan, recent return, or purchase)
  const latestRentalCooldown = input.rentals.reduce<number | null>((maxCd, r) => {
    if (r.cooldownEndTime === null) return maxCd;
    return maxCd === null ? r.cooldownEndTime : Math.max(maxCd, r.cooldownEndTime);
  }, null);

  const effectiveCooldown = [
    input.existingCooldownUntil,
    input.steamScan?.steamCooldownUntil ?? null,
    latestRentalCooldown,
  ].reduce<number | null>((acc, val) => {
    if (val === null) return acc;
    return acc === null ? val : Math.max(acc, val);
  }, null);

  if (effectiveCooldown !== null && effectiveCooldown > nowSec) {
    return { status: 'COOLDOWN', cooldownUntil: effectiveCooldown };
  }

  // 5. Listed vs In Inventory (expired cooldown auto-unlocks to IN_INVENTORY)
  if (input.isListed) {
    return { status: 'LISTED', cooldownUntil: null };
  }

  return { status: 'IN_INVENTORY', cooldownUntil: null };
}

/**
 * Anti-double-counting portfolio bucket aggregator.
 * Strictly iterates unsettled `assets` cards once per physical item.
 */
export function aggregatePortfolioBuckets(
  assets: AssetRecord[],
  priceMap: Record<string, PriceSnapshotRecord>,
  accounts: PlatformAccountRecord[],
  sellFeeRate = 0.025,
  withdrawFeeRate = 0.01,
  resolveRates?: (platform?: PlatformCode | ValuationPlatform) => {
    sellFeeRate: number;
    withdrawFeeRate: number;
  },
): PortfolioBucketBreakdown {
  let inInventoryCents = 0;
  let rentingCents = 0;
  let cooldownCents = 0;
  let activeItemsFloorCents = 0;
  let activeItemsLiquidationCents = 0;
  let activeCount = 0;
  let settledCount = 0;

  const seenAssetIds = new Set<string>();

  for (const asset of assets) {
    if (seenAssetIds.has(asset.id)) continue;
    seenAssetIds.add(asset.id);

    if (asset.status === 'SETTLED') {
      settledCount++;
      continue;
    }

    activeCount++;
    const snapshot = priceMap[asset.canonicalId];
    const floorCents =
      snapshot && snapshot.sellFloorCents > 0
        ? snapshot.sellFloorCents
        : asset.purchaseCostCents;
    const { bidCents, bidPlatform } = resolveSnapshotBid(snapshot);
    const { sellFeeRate: effSell, withdrawFeeRate: effWithdraw } = resolveRates
      ? resolveRates(bidPlatform ?? snapshot?.primaryPlatform)
      : { sellFeeRate, withdrawFeeRate };
    const liqCents =
      bidCents > 0
        ? Math.round(bidCents * (1 - effSell) * (1 - effWithdraw))
        : 0;

    activeItemsFloorCents += floorCents;
    activeItemsLiquidationCents += liqCents;

    if (asset.status === 'RENTING') {
      rentingCents += floorCents;
    } else if (asset.status === 'COOLDOWN') {
      cooldownCents += floorCents;
    } else {
      // IN_INVENTORY or LISTED
      inInventoryCents += floorCents;
    }
  }

  let cashAvailableCents = 0;
  let pendingRentCents = 0;
  let frozenBalanceCents = 0;

  for (const acc of accounts) {
    cashAvailableCents += acc.availableBalanceCents;
    pendingRentCents += acc.pendingRentCents;
    frozenBalanceCents += acc.frozenBalanceCents;
  }

  return {
    cashAvailableCents,
    pendingRentCents,
    frozenBalanceCents,
    cashTotalCents: cashAvailableCents + pendingRentCents,
    inInventoryCents,
    rentingCents,
    cooldownCents,
    activeItemsFloorCents,
    activeItemsLiquidationCents,
    activeCount,
    settledCount,
  };
}
