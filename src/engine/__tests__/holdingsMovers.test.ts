import { describe, expect, it } from 'vitest';
import {
  buildHoldingMovers,
  sortHoldingMovers,
} from '@/engine/holdingsMovers';
import { toLocalDateKey } from '@/engine/navHistory';
import type {
  AssetComputedMetrics,
  AssetRecord,
  FeeConfig,
} from '@/types/domain';

const FEE: FeeConfig = {
  sellFeeRate: 0.025,
  withdrawFeeRate: 0.01,
  deductWithdrawFeeInApr: false,
};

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
  liquidationNetValueCents = Math.round(marketFloorValueCents * 0.965),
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
    liquidationNetValueCents,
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
      valuationMode: 'FLOOR',
      feeConfig: FEE,
      primaryValuationPlatform: 'BUFF',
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

  it('returns null delta instead of -100% in LIQUIDATION mode when an item has zero buy bid', () => {
    const assets = [makeAsset({ id: 'unbid-1', canonicalId: 'unbid' })];
    const metricsByAssetId: Record<string, AssetComputedMetrics> = {
      'unbid-1': makeMetrics('unbid-1', 50000, 0), // floor ¥500, liquidation ¥0 (no bid)
    };
    const movers = buildHoldingMovers({
      assets,
      metricsByAssetId,
      itemPriceHistory: {
        unbid: [
          { priceDate: toLocalDateKey(nowSec - 30 * day), sellFloorCents: 48000 },
          { priceDate: toLocalDateKey(nowSec - 1 * day), sellFloorCents: 50000 },
        ],
      },
      range: '1M',
      valuationMode: 'LIQUIDATION',
      feeConfig: FEE,
      primaryValuationPlatform: 'BUFF',
      nowSec,
    });

    expect(movers).toHaveLength(1);
    expect(movers[0].unitValueCents).toBe(0);
    expect(movers[0].deltaCents).toBeNull();
    expect(movers[0].deltaPct).toBeNull();
    expect(movers[0].sparklineValues).toEqual([]);
  });
});
