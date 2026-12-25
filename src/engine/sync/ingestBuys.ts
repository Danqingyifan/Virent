import { isRejectedPlatformTradePayload } from '@/adapters/platforms/rejectedTradePayload';
import { UnifiedTradeOrderDTO } from '@/adapters/platforms/types';
import { upsertSyncedBuyOrderAndAsset } from '@/db/repositories/portfolioRepo';
import {
  normalizeWear,
  sanitizePaintSeed,
  sanitizePaintWear,
} from '@/engine/fingerprint';
import { matchIncomingItemToAsset } from '@/engine/matcher';
import { syncOrderKey } from '@/engine/orderSyncIdentity';
import {
  resolveDictionaryId,
  type SyncIngestionContext,
} from '@/engine/sync/syncContext';
import type { MatchConfidence } from '@/types/domain';

function hasInterveningBatchSell(
  sellOrders: readonly UnifiedTradeOrderDTO[],
  heldPurchaseTime: number,
  rebuyTime: number,
  buyOrder: UnifiedTradeOrderDTO,
): boolean {
  const buyWear = sanitizePaintWear(buyOrder.paintWearRaw);
  const buyNormWear = buyWear.raw ? normalizeWear(buyWear.raw, 10) : null;
  const buySeed = sanitizePaintSeed(buyOrder.paintSeed, buyWear.num);

  return sellOrders.some((sell) => {
    if (
      sell.direction === 'BUY' ||
      sell.netAmountCents <= 0 ||
      isRejectedPlatformTradePayload(sell.platform, sell.rawPayloadJson)
    ) {
      return false;
    }
    if (
      sell.tradeTime < heldPurchaseTime - 43200 ||
      sell.tradeTime > rebuyTime + 43200
    ) {
      return false;
    }
    const sellWear = sanitizePaintWear(sell.paintWearRaw);
    const sellNormWear = sellWear.raw ? normalizeWear(sellWear.raw, 10) : null;
    const sellSeed = sanitizePaintSeed(sell.paintSeed, sellWear.num);
    if (buyNormWear && sellNormWear && buySeed !== null && sellSeed !== null) {
      return buyNormWear === sellNormWear && buySeed === sellSeed;
    }
    return false;
  });
}

export function ingestBuyOrders(
  ctx: SyncIngestionContext,
  buyOrders: UnifiedTradeOrderDTO[],
  batchSellOrders: readonly UnifiedTradeOrderDTO[] = [],
): void {
  const sortedBuys = [...buyOrders].sort((a, b) => a.tradeTime - b.tradeTime);

  for (const order of sortedBuys) {
    if (
      order.netAmountCents <= 0 ||
      isRejectedPlatformTradePayload(order.platform, order.rawPayloadJson)
    ) {
      continue;
    }
    ctx.trackTime(order.platform, 'BUY', order.tradeTime);
    const accountId = ctx.accountOf(order.platform);
    const tradeKey = syncOrderKey(order.platform, accountId, 'BUY', order.externalOrderId);
    if (
      ctx.newTradeKeys.has(tradeKey) ||
      ctx.isIgnored(tradeKey, order.platform, order.externalOrderId) ||
      ctx.findIncomingOrder(ctx.trades, tradeKey, accountId, 'BUY', order.externalOrderId, order)
    ) {
      continue;
    }

    const canonicalId = resolveDictionaryId(
      order.platform,
      order.marketHashName,
      order.cnName,
      order.platformGoodsId,
    );

    // Match only UNLINKED/0-cost orphans so buying a 2nd copy creates a distinct holding.
    const orphanCandidates = ctx.assetsList.filter(
      (a) => a.costSource === 'UNLINKED' || a.purchaseCostCents === 0,
    );

    const decision = matchIncomingItemToAsset(
      {
        sourceType: 'BUY',
        ...ctx.buildMatchBase(order, canonicalId),
        paintSeed: order.paintSeed,
        paintWearRaw: order.paintWearRaw,
        eventTime: order.tradeTime,
      },
      orphanCandidates,
      ctx.rentalsByAsset,
    );

    let targetAssetId: string | null = null;
    let createNewAsset = false;
    let matchConfidence: MatchConfidence = 'EXACT';
    const matchingActiveHeld =
      decision.fingerprintHash !== null
        ? ctx.assetsList.find(
            (asset) =>
              asset.status !== 'SETTLED' &&
              asset.purchaseCostCents > 0 &&
              asset.fingerprintHash === decision.fingerprintHash,
          )
        : undefined;
    const alreadyHeld =
      matchingActiveHeld !== undefined &&
      !hasInterveningBatchSell(
        batchSellOrders,
        matchingActiveHeld.purchaseTime,
        order.tradeTime,
        order,
      );

    if (decision.kind === 'MATCHED') {
      targetAssetId = decision.assetId;
      matchConfidence = decision.confidence;
    } else if (decision.kind === 'NEEDS_CONFIRMATION' || alreadyHeld) {
      targetAssetId = null;
      createNewAsset = false;
      matchConfidence = 'PENDING_CONFIRM';
      ctx.counters.pendingConfirmCount += 1;
    } else {
      createNewAsset = true;
      matchConfidence = decision.fingerprintHash ? 'EXACT' : 'FUZZY_AUTO';
    }

    const res = upsertSyncedBuyOrderAndAsset({
      order,
      syncAccountId: accountId,
      canonicalId,
      targetAssetId,
      createNewAsset,
      fingerprintHash: decision.fingerprintHash,
      matchConfidence,
      nowSec: ctx.nowSec,
      skipTransaction: true,
    });

    if (res.isNewOrder) {
      ctx.counters.buysImported += 1;
      ctx.newTradeKeys.add(tradeKey);
    }
    if (res.assetId) {
      ctx.recordLinkedIds(res.assetId, order);
    }

    if (res.backfilledOrphan && res.assetId) {
      ctx.counters.orphansBackfilled += 1;
      const found = ctx.assetsList.find((a) => a.id === res.assetId);
      if (found) {
        found.costSource = 'SYNCED';
        found.purchaseCostCents = order.netAmountCents;
        found.purchaseTime = order.tradeTime;
        found.purchasePlatform = order.platform;
        const wear = sanitizePaintWear(order.paintWearRaw);
        found.paintWearRaw ??= wear.raw;
        found.paintWear ??= wear.num;
        found.paintSeed ??= sanitizePaintSeed(order.paintSeed, wear.num);
        if (found.canonicalId === canonicalId) {
          found.fingerprintHash ??= decision.fingerprintHash;
        }
      }
    } else if (res.createdAsset && res.assetId) {
      const cleanWear = sanitizePaintWear(order.paintWearRaw);
      const cleanSeed = sanitizePaintSeed(order.paintSeed, cleanWear.num);
      const purchaseCooldownUntil = order.tradeTime + 8 * 86400;
      const isInCooldown = purchaseCooldownUntil > ctx.nowSec;
      ctx.assetsList.push({
        id: res.assetId,
        canonicalId,
        fingerprintHash: decision.fingerprintHash,
        paintWearRaw: cleanWear.raw,
        paintWear: cleanWear.num,
        paintSeed: cleanSeed,
        phaseTag: order.phaseTag ?? null,
        stickersJson: null,
        currentSteamAssetId: null,
        status: isInCooldown ? 'COOLDOWN' : 'IN_INVENTORY',
        costSource: 'SYNCED',
        purchasePlatform: order.platform,
        purchaseOrderId: res.orderId,
        purchaseTime: order.tradeTime,
        purchaseCostCents: order.netAmountCents,
        targetDailyRentCents: null,
        cooldownUntil: isInCooldown ? purchaseCooldownUntil : null,
        settledType: null,
        settledTime: null,
        settledNetCents: null,
        notes: null,
        createdAt: ctx.nowSec,
        updatedAt: ctx.nowSec,
      });
    }
  }
}
