import { isC5SubleasedRentalPayload } from '@/adapters/platforms/c5Sublease';
import type { UnifiedRentalOrderDTO } from '@/adapters/platforms/types';
import {
  getC5SubleaseRewardRate,
  getRentalFeeRateForPlatform,
} from '@/engine/platformFees';
import type { FeeConfig, RentalOrderRecord, RentalStatus } from '@/types/domain';

const statusRank: Record<RentalStatus, number> = {
  ACTIVE: 0,
  RETURNING: 1,
  COMPLETED: 2,
  BOUGHT_OUT: 3,
  COMPENSATED: 3,
};

type RentalRevision = Pick<UnifiedRentalOrderDTO, 'status' | 'sourceUpdatedAt' | 'expectedEndTime' | 'actualReturnTime' | 'grossRentCents'>;

export function isStaleRentalSnapshot(incoming: RentalRevision, existing: RentalRevision): boolean {
  const oldVersion = existing.sourceUpdatedAt ?? 0;
  const newVersion = incoming.sourceUpdatedAt ?? 0;
  const oldRank = statusRank[existing.status];
  const newRank = statusRank[incoming.status];
  if (newRank < oldRank || (oldRank === 3 && existing.status !== incoming.status)) return true;
  if (newVersion && oldVersion && newVersion < oldVersion) return true;
  if (oldVersion && !newVersion && existing.status === incoming.status) return true;
  return newVersion <= oldVersion && existing.status === incoming.status && (
    incoming.expectedEndTime < existing.expectedEndTime
    || (incoming.actualReturnTime != null && existing.actualReturnTime != null
      && incoming.actualReturnTime < existing.actualReturnTime)
    || incoming.grossRentCents < existing.grossRentCents
  );
}

export function mergeRentalSnapshot(
  incoming: UnifiedRentalOrderDTO,
  existing: RentalOrderRecord | undefined,
  feeConfig: FeeConfig,
  feeLocked: boolean,
): UnifiedRentalOrderDTO | null {
  const oldVersion = existing?.sourceUpdatedAt ?? 0;
  const newVersion = incoming.sourceUpdatedAt ?? 0;
  const newer = newVersion > oldVersion;
  const samePayload = existing && incoming.status === existing.status
    && incoming.rawPayloadJson.length > 2 && incoming.rawPayloadJson === existing.rawPayloadJson;

  // Some feeds omit dates or amounts from partial snapshots. Keep the existing
  // values when replaying derived dates or receiving a status-only revision.
  const order = { ...incoming };
  if (existing) {
    order.startTime = existing.startTime;
    order.expectedEndTime = samePayload ? existing.expectedEndTime : incoming.expectedEndTime;
    order.actualReturnTime = samePayload ? existing.actualReturnTime : incoming.actualReturnTime ?? existing.actualReturnTime;
    order.cooldownEndTime = samePayload ? existing.cooldownEndTime : incoming.cooldownEndTime ?? existing.cooldownEndTime;
    if (incoming.grossRentCents <= 0 && existing.grossRentCents > 0) {
      order.dailyRentCents = existing.dailyRentCents;
      order.grossRentCents = existing.grossRentCents;
      order.platformFeeCents = existing.platformFeeCents;
      order.isSubleased = Boolean(existing.isSubleased);
      order.subleaseRewardCents = existing.subleaseRewardCents ?? 0;
      order.netRentCents = existing.netRentCents;
    }
    if (isStaleRentalSnapshot(order, existing)) return null;
  }

  const detectedSubleased =
    Boolean(order.isSubleased) ||
    (order.platform === 'C5' &&
      isC5SubleasedRentalPayload(order.rawPayloadJson, order.externalLeaseId));

  order.sourceUpdatedAt = Math.max(oldVersion, newVersion) || null;
  if (!newer) order.compensationCents = Math.max(order.compensationCents, existing?.compensationCents ?? 0);
  if (feeLocked && existing) {
    order.isSubleased = Boolean(existing.isSubleased);
    order.platformFeeCents = existing.platformFeeCents;
    order.subleaseRewardCents = existing.subleaseRewardCents ?? 0;
    order.netRentCents = Math.max(
      0,
      order.grossRentCents - order.platformFeeCents - order.subleaseRewardCents,
    );
  } else if (
    order.platformFeeCents === 0 &&
    (order.subleaseRewardCents ?? 0) === 0 &&
    order.grossRentCents > 0
  ) {
    order.isSubleased = detectedSubleased;
    const baseRate = getRentalFeeRateForPlatform(feeConfig, order.platform);
    const rewardRate =
      detectedSubleased && order.platform === 'C5'
        ? getC5SubleaseRewardRate(feeConfig)
        : 0;
    order.platformFeeCents = Math.round(order.grossRentCents * baseRate);
    order.subleaseRewardCents = detectedSubleased
      ? Math.min(
          Math.max(0, order.grossRentCents - order.platformFeeCents),
          Math.round(order.grossRentCents * rewardRate),
        )
      : 0;
    order.netRentCents = Math.max(
      0,
      order.grossRentCents - order.platformFeeCents - order.subleaseRewardCents,
    );
  } else {
    order.isSubleased = detectedSubleased;
    order.subleaseRewardCents = order.subleaseRewardCents ?? 0;
    if (
      detectedSubleased &&
      order.platform === 'C5' &&
      order.subleaseRewardCents === 0 &&
      order.grossRentCents > 0
    ) {
      const rewardRate = getC5SubleaseRewardRate(feeConfig);
      order.subleaseRewardCents = Math.min(
        Math.max(0, order.grossRentCents - order.platformFeeCents),
        Math.round(order.grossRentCents * rewardRate),
      );
      order.netRentCents = Math.max(
        0,
        order.grossRentCents - order.platformFeeCents - order.subleaseRewardCents,
      );
    }
  }
  return order;
}
