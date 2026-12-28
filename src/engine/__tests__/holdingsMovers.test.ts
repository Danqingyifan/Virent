import { describe, expect, it } from 'vitest';
import {
  buildHoldingMovers,
  sortHoldingMovers,
} from '@/engine/holdingsMovers';
import { toLocalDateKey } from '@/engine/navHistory';
import type {
  AssetComputedMetrics,
  AssetRecord,
} from '@/types/domain';

function makeAsset(overrides: Partial<AssetRecord>): AssetRecord {
  return {
    id: 'a1',
    canonicalId: 'item-a',
    fingerprintHash: null,
    paintWearRaw: null,
    paintWear: null,
    paintSeed: null,
    phaseTag: null,
    stickersJson: null,
    currentSteamAssetId: null,
    status: 'IN_INVENTORY',
    holdingPurpose: 'RENTAL',
    costSource: 'MANUAL',
    purchasePlatform: 'BUFF',
    purchaseOrderId: null,
    purchaseTime: 1_700_000_000,
    purchaseCostCents: 10000,
    targetDailyRentCents: null,
    cooldownUntil: null,
    settledType: null,
    settledTime: null,
    settledNetCents: null,
    notes: null,
    createdAt: 1_700_000_000,
    updatedAt: 1_700_000_000,
    ...overrides,
  };
}

function makeMetrics(
  assetId: string,
  marketFloorValueCents: number,
): AssetComputedMetrics {
  return {
    assetId,
    holdingDays: 30,
    isShortSample: false,
    rentingDays: 0,
    cooldownDays: 0,
    idleDays: 30,
    occupancyRate: 0,
    rentalCount: 0,
    activeRental: null,
    netRentEarnedCents: 0,
    netRentAfterWithdrawCents: 0,
    paybackRatio: 0,
    daysToPayback: null,
    marketFloorValueCents,
    effectiveValueCents: marketFloorValueCents,
    principalPnlCents: marketFloorValueCents - 10000,
    totalPnlCents: marketFloorValueCents - 10000,
    realizedRentalApr: 0,
    comprehensiveApr: 0,
  };
}

describe('holdingsMovers engine', () => {
  const day = 86_400;
  const nowSec = Math.floor(new Date(2026, 11, 25, 12, 0, 0).getTime() / 1000);

  it('computes stacked period movers, downsamples sparklines to <=24 points, and keeps missing K-lines null', () => {
    const assets = [
      makeAsset({ id: 'ak-1', canonicalId: 'ak' }),
      makeAsset({ id: 'ak-2', canonicalId: 'ak' }),
      makeAsset({ id: 'knife-1', canonicalId: 'knife' }),
      makeAsset({ id: 'no-kline-1', canonicalId: 'unknown' }),
      makeAsset({ id: 'settled-1', canonicalId: 'sold', status: 'SETTLED' }),
    ];
    const metricsByAssetId: Record<string, AssetComputedMetrics> = {
      'ak-1': makeMetrics('ak-1', 60000),
      'ak-2': makeMetrics('ak-2', 60000),
      'knife-1': makeMetrics('knife-1', 90000),
      'no-kline-1': makeMetrics('no-kline-1', 30000),
      'settled-1': makeMetrics('settled-1', 50000),
    };

    const longSeries = Array.from({ length: 60 }, (_, idx) => ({
      priceDate: toLocalDateKey(nowSec - (59 - idx) * day),
      sellFloorCents: 50000 + (idx >= 30 ? (idx - 30) * 300 : 0),
    }));

    const movers = buildHoldingMovers({
      assets,
      metricsByAssetId,
      itemPriceHistory: {
        ak: longSeries,
        knife: [
          { priceDate: toLocalDateKey(nowSec - 30 * day), sellFloorCents: 100000 },
          { priceDate: toLocalDateKey(nowSec - 1 * day), sellFloorCents: 90000 },
        ],
      },
      range: '1M',
      nowSec,
    });

    expect(movers).toHaveLength(3); // settled excluded

    const ak = movers.find((r) => r.canonicalId === 'ak')!;
    expect(ak.count).toBe(2);
    expect(ak.unitValueCents).toBe(60000);
    expect(ak.totalValueCents).toBe(120000);
    // 1M start = 50000, current = 60000 -> +10000 * 2 = +20000 (+20%)
    expect(ak.deltaCents).toBe(20000);
    expect(ak.deltaPct).toBeCloseTo(20, 1);
    expect(ak.sparklineValues.length).toBeLessThanOrEqual(24);
    expect(ak.sparklineValues.length).toBeGreaterThanOrEqual(2);

    const knife = movers.find((r) => r.canonicalId === 'knife')!;
    expect(knife.deltaCents).toBe(-10000);
    expect(knife.deltaPct).toBeCloseTo(-10, 1);

    const unk = movers.find((r) => r.canonicalId === 'unknown')!;
    expect(unk.deltaCents).toBeNull();
    expect(unk.deltaPct).toBeNull();
    expect(unk.sparklineValues).toEqual([]);

    const names: Record<string, string> = {
      ak: 'AK-47',
      knife: 'Knife',
      unknown: 'Case',
    };
    const getName = (id: string) => names[id] ?? id;

    expect(sortHoldingMovers(movers, 'VALUE_DESC', getName).map((r) => r.canonicalId)).toEqual([
      'ak',
      'knife',
      'unknown',
    ]);
    expect(sortHoldingMovers(movers, 'PCT_DESC', getName).map((r) => r.canonicalId)).toEqual([
      'ak',
      'knife',
      'unknown',
    ]);
    expect(sortHoldingMovers(movers, 'PCT_ASC', getName).map((r) => r.canonicalId)).toEqual([
      'knife',
      'ak',
      'unknown',
    ]);
    expect(sortHoldingMovers(movers, 'DELTA_DESC', getName).map((r) => r.canonicalId)).toEqual([
      'ak',
      'knife',
      'unknown',
    ]);
    expect(sortHoldingMovers(movers, 'DELTA_ASC', getName).map((r) => r.canonicalId)).toEqual([
      'knife',
      'ak',
      'unknown',
    ]);
    expect(sortHoldingMovers(movers, 'NAME_ASC', getName).map((r) => r.canonicalId)).toEqual([
      'ak',
      'unknown',
      'knife',
    ]);
  });

  it('strictly enforces position perspective (Plan A): MAX uses purchase cost, mid-period buys clamp to purchase, and stacked lots blend accurately', () => {
    // Reproduces the exact AK-47 Bloodsport scenario:
    // 2022 K-line bottom was ¥400 ($57.58), user bought 6 months ago at ¥1700 ($244.63), now ¥960 ($137.83).
    const bloodsportHistory = [
      { priceDate: '2022-05-01', sellFloorCents: 40000 },
      { priceDate: toLocalDateKey(nowSec - 180 * day), sellFloorCents: 170000 },
      { priceDate: toLocalDateKey(nowSec - 90 * day), sellFloorCents: 110000 },
      { priceDate: toLocalDateKey(nowSec - 30 * day), sellFloorCents: 90000 },
      { priceDate: toLocalDateKey(nowSec - 1 * day), sellFloorCents: 96000 },
    ];
    const bloodsport = makeAsset({
      id: 'bs-1',
      canonicalId: 'bloodsport',
      purchaseTime: nowSec - 180 * day,
      purchaseCostCents: 170000,
    });
    // Newly bought 10 days ago at ¥1000, now ¥950 (while 1Y ago market was ¥500)
    const freshBuy = makeAsset({
      id: 'fresh-1',
      canonicalId: 'fresh',
      purchaseTime: nowSec - 10 * day,
      purchaseCostCents: 100000,
    });
    const freshHistory = [
      { priceDate: toLocalDateKey(nowSec - 365 * day), sellFloorCents: 50000 },
      { priceDate: toLocalDateKey(nowSec - 10 * day), sellFloorCents: 100000 },
      { priceDate: toLocalDateKey(nowSec - 5 * day), sellFloorCents: 98000 },
      { priceDate: toLocalDateKey(nowSec - 1 * day), sellFloorCents: 95000 },
    ];
    // Stacked position: 1 old lot (owned >1M, 1M-ago price = 60000) + 1 new lot (bought 5d ago at 61000), now 62000 each
    const lotOld = makeAsset({
      id: 'stack-old',
      canonicalId: 'oligarch',
      purchaseTime: nowSec - 90 * day,
      purchaseCostCents: 50000,
    });
    const lotNew = makeAsset({
      id: 'stack-new',
      canonicalId: 'oligarch',
      purchaseTime: nowSec - 5 * day,
      purchaseCostCents: 61000,
    });
    const oligarchHistory = [
      { priceDate: toLocalDateKey(nowSec - 90 * day), sellFloorCents: 50000 },
      { priceDate: toLocalDateKey(nowSec - 30 * day), sellFloorCents: 60000 },
      { priceDate: toLocalDateKey(nowSec - 5 * day), sellFloorCents: 61000 },
      { priceDate: toLocalDateKey(nowSec - 1 * day), sellFloorCents: 62000 },
    ];

    const metricsByAssetId: Record<string, AssetComputedMetrics> = {
      'bs-1': makeMetrics('bs-1', 96000),
      'fresh-1': makeMetrics('fresh-1', 95000),
      'stack-old': makeMetrics('stack-old', 62000),
      'stack-new': makeMetrics('stack-new', 62000),
    };
    const itemPriceHistory = {
      bloodsport: bloodsportHistory,
      fresh: freshHistory,
      oligarch: oligarchHistory,
    };

    // 1. MAX: Bloodsport must show real Price P&L (-74000 / -43.5%), NEVER +56000 vs 2022 bottom!
    const moversMax = buildHoldingMovers({
      assets: [bloodsport, freshBuy, lotOld, lotNew],
      metricsByAssetId,
      itemPriceHistory,
      range: 'MAX',
      nowSec,
    });
    const bsMax = moversMax.find((r) => r.canonicalId === 'bloodsport')!;
    expect(bsMax.deltaCents).toBe(-74000);
    expect(bsMax.deltaPct).toBeCloseTo(-43.53, 1);
    expect(bsMax.baselineValue).toBe(170000);
    expect(bsMax.sparklineValues[0]).toBe(170000); // starts at purchase cost, NOT 2022's 40000!

    const stackMax = moversMax.find((r) => r.canonicalId === 'oligarch')!;
    // Total value 124000 - total cost (50000 + 61000 = 111000) = +13000
    expect(stackMax.deltaCents).toBe(13000);

    // 2. 1Y: freshBuy (bought 10d ago) clamps to purchase cost (-5000 / -5%), NOT +45000 vs 1Y-ago 50000!
    const movers1Y = buildHoldingMovers({
      assets: [freshBuy],
      metricsByAssetId,
      itemPriceHistory,
      range: '1Y',
      nowSec,
    });
    expect(movers1Y[0].deltaCents).toBe(-5000);
    expect(movers1Y[0].deltaPct).toBeCloseTo(-5.0, 1);
    expect(movers1Y[0].sparklineValues[0]).toBe(100000);

    // 3. 1M: stacked oligarch blends 1M-ago market price (60000) for old lot + purchase cost (61000) for new lot
    const movers1M = buildHoldingMovers({
      assets: [lotOld, lotNew],
      metricsByAssetId,
      itemPriceHistory,
      range: '1M',
      nowSec,
    });
    // Start = 60000 + 61000 = 121000, End = 124000 -> +3000
    expect(movers1M[0].deltaCents).toBe(3000);
    expect(movers1M[0].deltaPct).toBeCloseTo((3000 / 121000) * 100, 2);
  });
});
