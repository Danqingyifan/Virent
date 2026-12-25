import { isRejectedPlatformTradePayload } from '@/adapters/platforms/rejectedTradePayload';
import { UnifiedTradeOrderDTO } from '@/adapters/platforms/types';
import { upsertSyncedSellOrBuyoutOrder } from '@/db/repositories/portfolioRepo';
import { matchIncomingItemToAsset } from '@/engine/matcher';
import { syncOrderKey } from '@/engine/orderSyncIdentity';
import { parseStoredSale } from '@/engine/storedSale';
import {
  resolveDictionaryId,
  storedTradeKey,
  type SyncIngestionContext,
} from '@/engine/sync/syncContext';
import type { MatchConfidence, TradeOrderRecord } from '@/types/domain';

export function ingestSellOrders(
  ctx: SyncIngestionContext,
  sellOrders: UnifiedTradeOrderDTO[],
  initialTradeOrders: TradeOrderRecord[],
): void {
  const sales = new Map<string, { order: UnifiedTradeOrderDTO; accountId: string | null }>();

  for (const order of sellOrders) {
    if (
      order.direction === 'BUY' ||
      order.netAmountCents <= 0 ||
      isRejectedPlatformTradePayload(order.platform, order.rawPayloadJson)
    ) {
      continue;
    }
    ctx.trackTime(order.platform, 'SELL', order.tradeTime);
    const accountId = ctx.accountOf(order.platform);
    const key = syncOrderKey(order.platform, accountId, 'SELL', order.externalOrderId);
    if (ctx.isIgnored(key, order.platform, order.externalOrderId)) continue;
    ctx.findIncomingOrder(ctx.trades, key, accountId, 'SELL', order.externalOrderId, order);
    sales.set(key, { order, accountId });
  }

  const pendingSales = new Set(
    initialTradeOrders
      .filter(
        (order) =>
          order.assetId === null &&
          order.direction !== 'BUY' &&
          order.matchConfidence === 'PENDING_CONFIRM',
      )
      .map(storedTradeKey),
  );

  if (ctx.counters.buysImported > 0) {
    for (const order of initialTradeOrders) {
      const key = storedTradeKey(order);
      if (!pendingSales.has(key) || sales.has(key)) continue;
      const dict = ctx.itemNames.get(order.canonicalId);
      const parsed = parseStoredSale(order, dict);
      if (parsed) sales.set(key, { order: parsed, accountId: order.syncAccountId ?? null });
    }
  }

  const sortedSells = [...sales.entries()].sort(
    (a, b) => a[1].order.tradeTime - b[1].order.tradeTime,
  );

  for (const [tradeKey, { order, accountId }] of sortedSells) {
    if (
      (ctx.trades.has(tradeKey) && !pendingSales.has(tradeKey)) ||
      ctx.isIgnored(tradeKey, order.platform, order.externalOrderId)
    ) {
      continue;
    }
    if (
      order.direction === 'BUY' ||
      order.netAmountCents <= 0 ||
      isRejectedPlatformTradePayload(order.platform, order.rawPayloadJson)
    ) {
      continue;
    }

    const canonicalId = resolveDictionaryId(
      order.platform,
      order.marketHashName,
      order.cnName,
      order.platformGoodsId,
    );

    const unsettledAssets = ctx.assetsList.filter((a) => a.status !== 'SETTLED');
    const decision = matchIncomingItemToAsset(
      {
        sourceType: 'SELL',
        ...ctx.buildMatchBase(order, canonicalId),
        paintSeed: order.paintSeed,
        paintWearRaw: order.paintWearRaw,
        eventTime: order.tradeTime,
      },
      unsettledAssets,
      ctx.rentalsByAsset,
    );

    let targetAssetId: string | null = null;
    let matchConfidence: MatchConfidence = 'EXACT';

    if (decision.kind === 'MATCHED') {
      targetAssetId = decision.assetId;
      matchConfidence = decision.confidence;
    } else {
      targetAssetId = null;
      matchConfidence = 'PENDING_CONFIRM';
      if (!pendingSales.has(tradeKey)) ctx.counters.pendingConfirmCount += 1;
    }

    const res = upsertSyncedSellOrBuyoutOrder({
      order,
      syncAccountId: accountId ?? undefined,
      canonicalId,
      targetAssetId,
      matchConfidence,
      nowSec: ctx.nowSec,
      skipTransaction: true,
    });
    if (res.isNewOrder) {
      ctx.counters.sellsImported += 1;
    }
    if (res.settledAsset && targetAssetId) {
      ctx.counters.positionsClosed += 1;
      const found = ctx.assetsList.find((a) => a.id === targetAssetId);
      if (found) {
        found.status = 'SETTLED';
        found.settledTime = order.tradeTime;
        found.settledNetCents = order.netAmountCents;
      }
    }
    pendingSales.delete(tradeKey);
  }
}
