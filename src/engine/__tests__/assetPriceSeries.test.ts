import { describe, expect, it } from 'vitest';
import {
  buildAssetPriceSeries,
  buildAssetRentalSeries,
} from '@/engine/assetPriceSeries';
import type { RentalOrderRecord } from '@/types/domain';

const DAY = 86_400;
const NOW_SEC = Math.floor(Date.UTC(2026, 11, 26, 12, 0, 0) / 1000);

function makeRental(
  id: string,
  dateIso: string,
  netRentCents: number,
  compensationCents = 0,
): RentalOrderRecord {
  const startTime = Math.floor(new Date(`${dateIso}T10:00:00Z`).getTime() / 1000);
  return {
    id,
    platform: 'UUYP',
    externalLeaseId: `ext-${id}`,
    assetId: 'asset-1',
    canonicalId: 'nomad-slaughter-fn',
    matchConfidence: 'EXACT',
    status: 'COMPLETED',
    leaseDays: 8,
    dailyRentCents: Math.round(netRentCents / 8),
    grossRentCents: netRentCents,
    platformFeeCents: 0,
    isSubleased: false,
    subleaseRewardCents: 0,
    netRentCents,
    depositCents: 0,
    compensationCents,
    startTime,
    expectedEndTime: startTime + 8 * DAY,
    actualReturnTime: startTime + 8 * DAY,
    cooldownEndTime: null,
    rawPayloadJson: null,
    createdAt: startTime,
    updatedAt: startTime,
  };
}

describe('assetPriceSeries', () => {
  it('slices K-line ranges cleanly, anchors live price, computes fixed 1W & 1Y bounds, and locates purchase date marker', () => {
    const history = [
      { priceDate: '2025-09-19', sellFloorCents: 545_700 }, // >1Y old (outside 1Y Range, inside MAX)
      { priceDate: '2026-06-01', sellFloorCents: 380_000 },
      { priceDate: '2026-09-19', sellFloorCents: 365_000 },
      { priceDate: '2026-11-20', sellFloorCents: 150_000 },
      { priceDate: '2026-12-01', sellFloorCents: 140_000 },
      { priceDate: '2026-12-20', sellFloorCents: 142_000 },
      { priceDate: '2026-12-25', sellFloorCents: 145_000 },
    ];
    const purchaseTime = Math.floor(Date.UTC(2026, 8, 19, 10, 0, 0) / 1000);

    const res1M = buildAssetPriceSeries({
      history,
      liveFloorCents: 145_841,
      purchaseCostCents: 365_000,
      purchaseTime,
      status: 'RENTING',
      settledPriceCents: null,
      settledTime: null,
      range: '1M',
      nowSec: NOW_SEC,
    });

    expect(res1M.hasCurveData).toBe(true);
    expect(res1M.startPriceCents).toBe(150_000);
    expect(res1M.endPriceCents).toBe(145_841);
    expect(res1M.deltaCents).toBe(-4_159);
    expect(res1M.isPositive).toBe(false);
    expect(res1M.periodLowCents).toBe(140_000);
    expect(res1M.periodHighCents).toBe(150_000);
    // Fixed 1W Range (2026-12-19 .. 2026-12-26)
    expect(res1M.weekLowCents).toBe(142_000);
    expect(res1M.weekHighCents).toBe(145_841);
    // Fixed 1Y Range (2025-12-26 .. 2026-12-26) excludes 2025-09-19 ($545.70)
    expect(res1M.yearLowCents).toBe(140_000);
    expect(res1M.yearHighCents).toBe(380_000);
    // All-time still spans 2025-09-19
    expect(res1M.allTimeLowCents).toBe(140_000);
    expect(res1M.allTimeHighCents).toBe(545_700);
    expect(res1M.purchaseCostCents).toBe(365_000);
    // Purchase date 2026-09-19 is outside the 1M window
    expect(res1M.purchasePointIndex).toBeNull();

    const resMax = buildAssetPriceSeries({
      history,
      liveFloorCents: 145_841,
      purchaseCostCents: 365_000,
      purchaseTime,
      status: 'RENTING',
      settledPriceCents: null,
      settledTime: null,
      range: 'MAX',
      nowSec: NOW_SEC,
    });

    expect(resMax.points[2].date).toBe('2026-09-19');
    expect(resMax.purchasePointIndex).toBe(2);
    // Fixed 1W and 1Y bounds stay invariant regardless of selected chart tab
    expect(resMax.weekLowCents).toBe(142_000);
    expect(resMax.weekHighCents).toBe(145_841);
    expect(resMax.yearLowCents).toBe(140_000);
    expect(resMax.yearHighCents).toBe(380_000);
  });

  it('gracefully reports hasCurveData=false when no K-line history exists', () => {
    const res = buildAssetPriceSeries({
      history: undefined,
      liveFloorCents: 145_841,
      purchaseCostCents: 365_000,
      purchaseTime: NOW_SEC - 30 * DAY,
      status: 'IN_INVENTORY',
      settledPriceCents: null,
      settledTime: null,
      range: '3M',
      nowSec: NOW_SEC,
    });

    expect(res.hasCurveData).toBe(false);
    expect(res.endPriceCents).toBe(145_841);
    expect(res.purchaseCostCents).toBe(365_000);
  });

  it('groups multi-month rentals by calendar month and falls back to per-order within one month', () => {
    const multiMonth = buildAssetRentalSeries(
      [
        makeRental('r1', '2026-09-05', 1_200),
        makeRental('r2', '2026-09-18', 1_500),
        makeRental('r3', '2026-10-08', 2_100, 300),
        makeRental('r4', '2026-11-10', 1_800),
      ],
      'en',
    );
    expect(multiMonth).toHaveLength(3);
    expect(multiMonth[0]).toMatchObject({
      key: '2026-09',
      label: 'Sep 26',
      amountCents: 2_700,
      orderCount: 2,
    });
    expect(multiMonth[1]).toMatchObject({
      key: '2026-10',
      label: 'Oct 26',
      amountCents: 2_400,
      orderCount: 1,
    });

    const singleMonth = buildAssetRentalSeries(
      [
        makeRental('r1', '2026-12-03', 900),
        makeRental('r2', '2026-12-18', 1_100),
      ],
      'zh-CN',
    );
    expect(singleMonth).toHaveLength(2);
    expect(singleMonth[0].label).toBe('12/03');
    expect(singleMonth[1].amountCents).toBe(1_100);
  });
});
