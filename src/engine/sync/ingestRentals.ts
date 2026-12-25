import { UnifiedRentalOrderDTO } from '@/adapters/platforms/types';
import {
  recalculateAssetStatusFromDb,
  upsertSyncedRentalOrder,
} from '@/db/repositories/portfolioRepo';
import { matchIncomingItemToAsset } from '@/engine/matcher';
import { syncOrderKey } from '@/engine/orderSyncIdentity';
import { mergeRentalSnapshot } from '@/engine/rentalSync';
import {
  resolveDictionaryId,
  type SyncIngestionContext,
} from '@/engine/sync/syncContext';
import type { MatchConfidence, RentalOrderRecord } from '@/types/domain';

export function ingestRentalOrders(
  ctx: SyncIngestionContext,
  rentalOrders: UnifiedRentalOrderDTO[],
): void {
  const sortedRentals = [...rentalOrders].sort((a, b) => a.startTime - b.startTime);

  for (const snapshot of sortedRentals) {
    ctx.trackTime(
      snapshot.platform,
      'RENTAL',
      snapshot.startTime,
      snapshot.actualReturnTime,
      snapshot.sourceUpdatedAt,
    );
    const accountId = ctx.accountOf(snapshot.platform);
    const rentalKey = syncOrderKey(snapshot.platform, accountId, 'RENTAL', snapshot.externalLeaseId);
    if (ctx.isIgnored(rentalKey, snapshot.platform, snapshot.externalLeaseId)) continue;

    const existingRental = ctx.findIncomingOrder(
      ctx.existingRentalByKey,
      rentalKey,
      accountId,
      'RENTAL',
      snapshot.externalLeaseId,
      snapshot,
    );
    const order = mergeRentalSnapshot(
      snapshot,
      existingRental,
      ctx.feeConfig,
      Boolean(existingRental && ctx.lockedRentalFees.has(existingRental.id)),
    );
    if (!order) continue;

    const canonicalId = resolveDictionaryId(
      order.platform,
      order.marketHashName,
      order.cnName,
      order.platformGoodsId,
    );

    const incoming = {
      sourceType: 'RENTAL' as const,
      ...ctx.buildMatchBase(order, canonicalId),
      paintSeed: order.paintSeed,
      paintWearRaw: order.paintWearRaw,
      eventTime: order.startTime,
      leaseStartTime: order.startTime,
      leaseEndTime: order.actualReturnTime ?? order.expectedEndTime,
    };

    const previousAsset =
      existingRental?.assetId && ctx.assetsList.find((asset) => asset.id === existingRental.assetId);
    const canCorrectOrphan =
      previousAsset &&
      previousAsset.costSource === 'UNLINKED' &&
      previousAsset.purchaseCostCents === 0 &&
      !previousAsset.currentSteamAssetId &&
      existingRental?.matchConfidence !== 'MANUAL';
    const confirmedReplacement =
      canCorrectOrphan &&
      matchIncomingItemToAsset(
        incoming,
        ctx.assetsList.filter((asset) => asset.purchaseCostCents > 0),
        ctx.rentalsByAsset,
      );
    const replacement =
      confirmedReplacement &&
      confirmedReplacement.kind === 'MATCHED' &&
      confirmedReplacement.confidence === 'EXACT'
        ? confirmedReplacement
        : null;

    const targetAssetIdInitial: string | null = null;
    const createOrphanAsset = false;
    let targetAssetId: string | null = targetAssetIdInitial;
    let matchConfidence: MatchConfidence = 'EXACT';
    let fingerprintHash: string | null = null;

    if (
      !replacement &&
      existingRental &&
      (existingRental.assetId || existingRental.matchConfidence !== 'PENDING_CONFIRM')
    ) {
      targetAssetId = existingRental.assetId;
      matchConfidence = existingRental.matchConfidence;
    } else {
      const decision =
        replacement ?? matchIncomingItemToAsset(incoming, ctx.assetsList, ctx.rentalsByAsset);
      fingerprintHash = decision.fingerprintHash;
      if (decision.kind === 'MATCHED') {
        targetAssetId = decision.assetId;
        matchConfidence = decision.confidence;
      } else {
        targetAssetId = null;
        matchConfidence = 'PENDING_CONFIRM';
        if (!existingRental) ctx.counters.pendingConfirmCount += 1;
      }
    }

    const res = upsertSyncedRentalOrder({
      order,
      syncAccountId: accountId,
      canonicalId,
      targetAssetId,
      createOrphanAsset,
      fingerprintHash,
      matchConfidence,
      nowSec: ctx.nowSec,
      skipTransaction: true,
      skipRecalc: true,
      replaceExistingAsset: replacement !== null,
    });
    if (!res.changed) continue;

    if (existingRental?.assetId) {
      const oldId = existingRental.assetId;
      ctx.rentalsByAsset[oldId] = (ctx.rentalsByAsset[oldId] ?? []).filter(
        (rental) => rental.id !== existingRental.id,
      );
    }
    if (res.removedOrphanId) {
      const removedIndex = ctx.assetsList.findIndex((asset) => asset.id === res.removedOrphanId);
      if (removedIndex !== -1) ctx.assetsList.splice(removedIndex, 1);
      ctx.touchedRentalAssetIds.delete(res.removedOrphanId);
    }

    if (res.isNewOrder) ctx.counters.rentalsImported += 1;
    else ctx.counters.rentalsUpdated += 1;

    const newRec: RentalOrderRecord = {
      id: res.rentalId,
      platform: order.platform,
      externalLeaseId: order.externalLeaseId,
      syncAccountId: accountId,
      assetId: res.assetId,
      canonicalId: existingRental?.canonicalId ?? canonicalId,
      matchConfidence:
        existingRental && existingRental.assetId === res.assetId
          ? existingRental.matchConfidence
          : matchConfidence,
      status: order.status,
      leaseDays: order.leaseDays,
      dailyRentCents: order.dailyRentCents,
      grossRentCents: order.grossRentCents,
      platformFeeCents: order.platformFeeCents,
      isSubleased: Boolean(order.isSubleased),
      subleaseRewardCents: order.subleaseRewardCents ?? 0,
      netRentCents: order.netRentCents,
      depositCents: order.depositCents,
      compensationCents: order.compensationCents,
      startTime: order.startTime,
      expectedEndTime: order.expectedEndTime,
      actualReturnTime: order.actualReturnTime ?? null,
      cooldownEndTime: order.cooldownEndTime ?? null,
      sourceUpdatedAt: order.sourceUpdatedAt,
      rawPayloadJson: order.rawPayloadJson,
      createdAt: existingRental?.createdAt ?? ctx.nowSec,
      updatedAt: ctx.nowSec,
    };
    ctx.existingRentalByKey.set(rentalKey, newRec);

    if (res.assetId) {
      ctx.recordLinkedIds(res.assetId, order);
      ctx.touchedRentalAssetIds.add(res.assetId);
      (ctx.rentalsByAsset[res.assetId] ??= []).push(newRec);
    }
  }

  // Recalculate lifecycle status once per unique touched asset.
  for (const aid of ctx.touchedRentalAssetIds) {
    recalculateAssetStatusFromDb(aid, ctx.nowSec);
  }
}
