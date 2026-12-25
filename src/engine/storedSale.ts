import { getPlatformSpec } from '@/adapters/platforms/registry';
import type { TradeOrderRecord } from '@/types/domain';

export interface StoredTradeDictHint {
  marketHashName: string;
  cnName?: string;
}

function wrapStoredTradePayload(
  platform: string,
  raw: Record<string, unknown>,
  dictHint?: StoredTradeDictHint,
): unknown {
  if (platform === 'BUFF') {
    const needsGoodsInfo =
      !raw.market_hash_name &&
      !(raw.goods_info && typeof raw.goods_info === 'object');
    const enriched =
      needsGoodsInfo && dictHint?.marketHashName
        ? {
            ...raw,
            goods_info: {
              market_hash_name: dictHint.marketHashName,
              name: dictHint.cnName || dictHint.marketHashName,
            },
          }
        : raw;
    return { items: [enriched] };
  }
  if (platform === 'ECO' || platform === 'UUYP') return [raw?.order ?? raw];
  return [raw];
}

export function parseStoredBuy(
  order: TradeOrderRecord,
  dictHint?: StoredTradeDictHint,
) {
  if (!order.rawPayloadJson || order.direction !== 'BUY') return undefined;
  const spec = getPlatformSpec(order.platform);
  if (!spec) return undefined;
  try {
    const raw = JSON.parse(order.rawPayloadJson) as Record<string, unknown>;
    const parsed = spec.parseBuyOrders(
      wrapStoredTradePayload(order.platform, raw, dictHint),
    );
    const buy =
      parsed.find((candidate) =>
        candidate.externalOrderId === order.externalOrderId && candidate.direction === 'BUY',
      ) ?? (parsed.length === 1 && parsed[0].direction === 'BUY' ? parsed[0] : undefined);
    return buy ? { ...buy, tradeTime: order.tradeTime } : undefined;
  } catch {
    return undefined;
  }
}

export function parseStoredSale(
  order: TradeOrderRecord,
  dictHint?: StoredTradeDictHint,
) {
  if (!order.rawPayloadJson || order.direction === 'BUY' || order.netAmountCents <= 0) return undefined;
  const spec = getPlatformSpec(order.platform);
  if (!spec) return undefined;
  try {
    const raw = JSON.parse(order.rawPayloadJson) as Record<string, unknown>;
    const parsed = spec.parseSellOrders(
      wrapStoredTradePayload(order.platform, raw, dictHint),
    );
    const sale =
      parsed.find((candidate) =>
        candidate.externalOrderId === order.externalOrderId && candidate.direction !== 'BUY',
      ) ?? (parsed.length === 1 && parsed[0].direction !== 'BUY' ? parsed[0] : undefined);
    return sale ? { ...sale, tradeTime: order.tradeTime } : undefined;
  } catch {
    return undefined;
  }
}
