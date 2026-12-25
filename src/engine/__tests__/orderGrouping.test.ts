import { describe, expect, it } from 'vitest';
import { extractBatchOrderNo, groupTradeOrders } from '@/engine/orderGrouping';
import type { TradeOrderRecord } from '@/types/domain';

function makeOrder(
  externalOrderId: string,
  tradeTime: number,
  netAmountCents = 997,
  canonicalId = 'dreams-nightmares-case',
): TradeOrderRecord {
  return {
    id: `ord-${externalOrderId}`,
    platform: 'UUYP',
    externalOrderId,
    direction: 'SELL',
    assetId: `asset-${externalOrderId}`,
    canonicalId,
    matchConfidence: 'EXACT',
    grossAmountCents: netAmountCents,
    feeCents: 0,
    netAmountCents,
    tradeTime,
    rawPayloadJson: null,
    createdAt: tradeTime,
  };
}

describe('orderGrouping', () => {
  it('extracts parent batch order numbers from split IDs while preserving manual IDs', () => {
    expect(
      extractBatchOrderNo(
        makeOrder('202509111724115077_20250911172411507701', 1757561044),
      ),
    ).toBe('202509111724115077');
    expect(
      extractBatchOrderNo(makeOrder('MANUAL-ord-123456_extra', 1757561044)),
    ).toBe('MANUAL-ord-123456_extra');
    expect(extractBatchOrderNo(makeOrder('SINGLE12345', 1757561044))).toBe(
      'SINGLE12345',
    );
  });

  it('merges 4 UUYP batch sales (23 + 2 + 1 + 5 cases) into exactly 4 cards with exact sums', () => {
    const orders: TradeOrderRecord[] = [
      ...Array.from({ length: 23 }, (_, i) =>
        makeOrder(`202509111724115077_sub_${i + 1}`, 1757561044, 997),
      ),
      ...Array.from({ length: 2 }, (_, i) =>
        makeOrder(`202509111724214878_sub_${i + 1}`, 1757561019, 997),
      ),
      makeOrder('202509111724215816_sub_1', 1757561017, 997),
      ...Array.from({ length: 5 }, (_, i) =>
        makeOrder(`202509111724067702_sub_${i + 1}`, 1757560998, 997),
      ),
    ];

    const groups = groupTradeOrders(orders);
    expect(groups).toHaveLength(4);
    expect(groups.map((g) => g.orders.length)).toEqual([23, 2, 1, 5]);
    expect(groups.map((g) => g.totalNetCents)).toEqual([22931, 1994, 997, 4985]);
    expect(groups.map((g) => g.unitNetCents)).toEqual([997, 997, 997, 997]);
  });
});
