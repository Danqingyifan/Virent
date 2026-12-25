import type { TradeOrderRecord } from '@/types/domain';

export interface TradeOrderGroup {
  id: string;
  batchOrderNo: string;
  representative: TradeOrderRecord;
  orders: TradeOrderRecord[];
  totalGrossCents: number;
  totalFeeCents: number;
  totalNetCents: number;
  unitNetCents: number;
  tradeTime: number;
}

/**
 * Extracts the parent batch order number from split marketplace sub-order IDs
 * (e.g. `202509111724115077_20250911172411507701` -> `202509111724115077`).
 */
export function extractBatchOrderNo(order: TradeOrderRecord): string {
  const id = order.externalOrderId;
  if (!id || id.startsWith('MANUAL-')) return id;
  const idx = id.indexOf('_');
  if (idx >= 6) {
    return id.slice(0, idx);
  }
  return id;
}

/**
 * Groups split trade orders belonging to the same parent marketplace batch order
 * and canonical item into a single display card while keeping single orders intact.
 */
export function groupTradeOrders(
  orders: readonly TradeOrderRecord[],
): TradeOrderGroup[] {
  const map = new Map<string, TradeOrderGroup>();

  for (const order of orders) {
    const batchOrderNo = extractBatchOrderNo(order);
    const key = `${order.platform}::${order.direction}::${batchOrderNo}::${order.canonicalId}`;
    const existing = map.get(key);
    if (existing) {
      existing.orders.push(order);
      existing.totalGrossCents += order.grossAmountCents;
      existing.totalFeeCents += order.feeCents;
      existing.totalNetCents += order.netAmountCents;
      if (order.tradeTime > existing.tradeTime) {
        existing.tradeTime = order.tradeTime;
      }
    } else {
      map.set(key, {
        id: key,
        batchOrderNo,
        representative: order,
        orders: [order],
        totalGrossCents: order.grossAmountCents,
        totalFeeCents: order.feeCents,
        totalNetCents: order.netAmountCents,
        unitNetCents: order.netAmountCents,
        tradeTime: order.tradeTime,
      });
    }
  }

  const groups = Array.from(map.values());
  for (const group of groups) {
    group.orders.sort((a, b) =>
      a.externalOrderId.localeCompare(b.externalOrderId),
    );
    group.representative = group.orders[0];
    group.unitNetCents = Math.round(group.totalNetCents / group.orders.length);
  }

  return groups.sort((a, b) => b.tradeTime - a.tradeTime);
}
