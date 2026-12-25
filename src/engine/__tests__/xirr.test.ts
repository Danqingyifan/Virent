import { describe, expect, it } from 'vitest';
import { buildPortfolioXirrCashflows, calculateXirr } from '@/engine/xirr';

const DAY = 86400;
const T0 = 1_700_000_000;

describe('XIRR financial solver', () => {
  it('solves exact 1-year return accurately (-10000 -> +11500 in 365d = 15.0%)', () => {
    const rate = calculateXirr([
      { amountCents: -1000000, timestampSec: T0 },
      { amountCents: 1150000, timestampSec: T0 + 365 * DAY },
    ]);
    expect(rate).not.toBeNull();
    expect(rate!).toBeCloseTo(0.15, 6);
  });

  it('solves negative return accurately (-10000 -> +8000 in 365d = -20.0%)', () => {
    const rate = calculateXirr([
      { amountCents: -1000000, timestampSec: T0 },
      { amountCents: 800000, timestampSec: T0 + 365 * DAY },
    ]);
    expect(rate).not.toBeNull();
    expect(rate!).toBeCloseTo(-0.2, 6);
  });

  it('solves realistic staggered multi-purchase + monthly rentals + terminal value', () => {
    const flows = [
      { amountCents: -500000, timestampSec: T0 },
      { amountCents: -300000, timestampSec: T0 + 30 * DAY },
      { amountCents: 12000, timestampSec: T0 + 45 * DAY },
      { amountCents: 18000, timestampSec: T0 + 75 * DAY },
      { amountCents: 19000, timestampSec: T0 + 105 * DAY },
      { amountCents: 21000, timestampSec: T0 + 135 * DAY },
      { amountCents: 825000, timestampSec: T0 + 180 * DAY },
    ];
    const rate = calculateXirr(flows);
    expect(rate).not.toBeNull();
    expect(rate!).toBeGreaterThan(0.15);
    expect(rate!).toBeLessThan(0.45);
  });

  it('handles extreme high return gracefully via bisection fallback without NaN', () => {
    const rate = calculateXirr([
      { amountCents: -100000, timestampSec: T0 },
      { amountCents: 300000, timestampSec: T0 + 180 * DAY },
    ]);
    expect(rate).not.toBeNull();
    expect(Number.isFinite(rate!)).toBe(true);
    expect(rate!).toBeCloseTo(Math.pow(3, 365 / 180) - 1, 3);
  });

  it('returns null when cashflows are all same sign or span < 1 day', () => {
    expect(
      calculateXirr([
        { amountCents: -10000, timestampSec: T0 },
        { amountCents: -20000, timestampSec: T0 + 100 * DAY },
      ]),
    ).toBeNull();

    expect(
      calculateXirr([
        { amountCents: -10000, timestampSec: T0 },
        { amountCents: 11000, timestampSec: T0 + 3600 },
      ]),
    ).toBeNull();
  });

  it('builds portfolio cashflows appending terminal value at nowSec', () => {
    const points = buildPortfolioXirrCashflows(
      [
        {
          id: 'cf-1',
          flowTime: T0,
          flowType: 'PURCHASE_OUT',
          amountCents: -100000,
          assetId: 'a-1',
          refOrderType: 'TRADE',
          refOrderId: 't-1',
          notes: null,
          createdAt: T0,
        },
      ],
      110000,
      T0 + 365 * DAY,
    );
    expect(points).toHaveLength(2);
    expect(calculateXirr(points)!).toBeCloseTo(0.1, 5);
  });
});
