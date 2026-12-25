import { getPlatformSpec } from '@/adapters/platforms/registry';
import type { TradeOrderRecord } from '@/types/domain';

function wrapStoredTradePayload(platform: string, raw: Record<string, unknown>): unknown {
  if (platform === 'BUFF') return { items: [raw] };
  if (platform === 'ECO' || platform === 'UUYP') return [raw?.order ?? raw];
  return [raw];
}

export function parseStoredBuy(order: TradeOrderRecord) {
  if (!order.rawPayloadJson || order.direction !== 'BUY') return undefined;
  const spec = getPlatformSpec(order.platform);
  if (!spec) return undefined;
  try {
    const raw = JSON.parse(order.rawPayloadJson) as Record<string, unknown>;
    const parsed = spec.parseBuyOrders(wrapStoredTradePayload(order.platform, raw));
    const buy =
      parsed.find((candidate) =>
        candidate.externalOrderId === order.externalOrderId && candidate.direction === 'BUY',
      ) ?? (parsed.length === 1 && parsed[0].direction === 'BUY' ? parsed[0] : undefined);
    return buy ? { ...buy, tradeTime: order.tradeTime } : undefined;
  } catch {
    return undefined;
  }
}

export function parseStoredSale(order: TradeOrderRecord) {
  if (!order.rawPayloadJson || order.direction === 'BUY' || order.netAmountCents <= 0) return undefined;
  const spec = getPlatformSpec(order.platform);
  if (!spec) return undefined;
  try {
    const raw = JSON.parse(order.rawPayloadJson) as Record<string, unknown>;
    const parsed = spec.parseSellOrders(wrapStoredTradePayload(order.platform, raw));
    const sale = parsed.find((candidate) =>
      candidate.externalOrderId === order.externalOrderId && candidate.direction !== 'BUY',
    );
    return sale ? { ...sale, tradeTime: order.tradeTime } : undefined;
  } catch {
    return undefined;
  }
}
