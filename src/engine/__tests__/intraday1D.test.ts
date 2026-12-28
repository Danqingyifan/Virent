import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  __resetTestMemoryDatabase,
  testSqliteAdapter,
} from '@/db/__tests__/mockExpoSqlite';
import {
  ensureDatabaseInitialized,
  resetDatabaseInitFlagForTests,
} from '@/db/client';
import {
  createManualAsset,
  getItemPriceHistoryCoverage,
  loadAllItemIntradayPrices,
  loadAllItemPriceHistory,
  upsertDictionaryEntryIfMissing,
  upsertItemPriceHistory,
  upsertPriceSnapshots,
} from '@/db/repositories/portfolioRepo';
import { parseSteamDtHourlyKlinePayload } from '@/adapters/market/historyProviders';
import { syncIntradayMarketPrices } from '@/adapters/market/historySyncService';
import { buildAssetPriceSeries } from '@/engine/assetPriceSeries';
import { computePortfolioSummary } from '@/engine/finance';
import { buildHoldingMovers } from '@/engine/holdingsMovers';
import {
  buildPortfolioIntradayStats,
  getLocalDayBounds,
  toLocalDateKey,
} from '@/engine/navHistory';
import { DEFAULT_FEE_CONFIG } from '@/engine/platformFees';
import {
  buildSparklineSvg,
  buildWidgetSnapshotFromState,
} from '@/widgets/widgetData';
import type {
  AssetRecord,
  ItemDictionaryRecord,
  PriceSnapshotRecord,
} from '@/types/domain';

function jsonRes(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  } as Response;
}

describe('v1.3.0 1D Intraday curve (00:00 -> now)', () => {
  beforeEach(() => {
    __resetTestMemoryDatabase();
    resetDatabaseInitFlagForTests();
    void testSqliteAdapter;
    ensureDatabaseInitialized();
  });

  it('parses SteamDT hourly (type=1) payloads, syncs incrementally with 45m TTL, and records live batch ticks', async () => {
    const nowSec = Math.floor(new Date(2026, 11, 26, 14, 30, 0).getTime() / 1000);
    const { todayStartSec } = getLocalDayBounds(nowSec);

    const parsed = parseSteamDtHourlyKlinePayload({
      success: true,
      data: [
        [String(todayStartSec), 1000, 1010, 1020, 995],
        [String(todayStartSec + 3600), 1010, 1025.5, 1030, 1005],
        [String(todayStartSec + 7200), 1025.5, 0, 1030, 1000], // non-positive ignored
      ],
    });
    expect(parsed).toEqual([
      { timestampSec: todayStartSec, sellFloorCents: 101000 },
      { timestampSec: todayStartSec + 3600, sellFloorCents: 102550 },
    ]);

    const akId = upsertDictionaryEntryIfMissing({
      canonicalId: 'ak47-bloodsport-fn',
      marketHashName: 'AK-47 | Bloodsport (Factory New)',
      cnName: 'AK-47 | 血腥运动 (崭新出厂)',
      weaponType: 'RIFLE',
      exterior: 'FN',
      iconUrl: null,
    });
    createManualAsset({
      canonicalId: akId,
      purchasePlatform: 'BUFF',
      purchaseCostCents: 95000,
      purchaseTime: nowSec - 30 * 86400,
      initialStatus: 'IN_INVENTORY',
    });

    // Live batch price snapshot automatically records a 5-min bucketed intraday point
    upsertPriceSnapshots(
      [
        {
          canonicalId: akId,
          fetchedAt: nowSec,
          quotes: {
            BUFF: {
              platform: 'BUFF',
              sellFloorCents: 104000,
              buyBidCents: 0,
              updatedAt: nowSec,
            },
          },
        },
      ],
      'BUFF',
      'STEAMDT',
    );
    const afterBatch = loadAllItemIntradayPrices();
    expect(afterBatch[akId]).toHaveLength(1);
    expect(afterBatch[akId][0].sellFloorCents).toBe(104000);

    // SteamDT hourly sync is NOT skipped by live batch ticks (different provider_source)
    let capturedType: unknown = null;
    const fetchMock = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body ?? '{}')) as { type?: number };
      capturedType = body.type;
      return jsonRes({
        success: true,
        data: [
          [String(todayStartSec), 1000, 1000, 1005, 995],
          [String(todayStartSec + 6 * 3600), 1000, 1020, 1025, 998],
          [String(todayStartSec + 12 * 3600), 1020, 1035, 1040, 1018],
        ],
      });
    });

    const sync1 = await syncIntradayMarketPrices({
      nowSec,
      fetchImpl: fetchMock as unknown as typeof fetch,
      credentials: { steamDtKey: 'sdt-test' },
    });
    expect(capturedType).toBe(1);
    expect(sync1.fetchedItems).toBe(1);
    expect(sync1.totalPointsSaved).toBe(3);

    // Subsequent sync within 45 min skips cached hourly data
    const callsAfterFirst = fetchMock.mock.calls.length;
    const sync2 = await syncIntradayMarketPrices({
      nowSec: nowSec + 15 * 60,
      fetchImpl: fetchMock as unknown as typeof fetch,
      credentials: { steamDtKey: 'sdt-test' },
    });
    expect(sync2.fetchedItems).toBe(0);
    expect(sync2.skippedCachedItems).toBe(1);
    expect(fetchMock.mock.calls.length).toBe(callsAfterFirst);

    // Gracefully no-ops when SteamDT key is absent
    const noKey = await syncIntradayMarketPrices({
      nowSec,
      credentials: { steamDtKey: '' },
    });
    expect(noKey.totalTargets).toBe(0);
    expect(noKey.fetchedItems).toBe(0);
  });

  it('maps 00:00 -> now onto proportional xFraction [0..now/24h] across portfolio, detail, movers, and widgets', () => {
    // Local 12:00 noon -> exact xFraction = 0.5
    const nowSec = Math.floor(new Date(2026, 11, 26, 12, 0, 0).getTime() / 1000);
    const { todayStartSec } = getLocalDayBounds(nowSec);
    const yesterdayKey = toLocalDateKey(todayStartSec - 3600);

    const dictionary: ItemDictionaryRecord[] = [
      {
        canonicalId: 'ak-bloodsport-fn',
        marketHashName: 'AK-47 | Bloodsport (Factory New)',
        cnName: 'AK-47 | 血腥运动 (崭新出厂)',
        weaponType: 'RIFLE',
        exterior: 'FN',
        buffGoodsId: null,
        uuypTemplateId: null,
        c5ItemId: null,
        ecoItemId: null,
        iconUrl: null,
        updatedAt: nowSec,
      },
    ];
    const assets: AssetRecord[] = [
      {
        id: 'a1',
        canonicalId: 'ak-bloodsport-fn',
        fingerprintHash: null,
        paintWearRaw: null,
        paintWear: null,
        paintSeed: null,
        phaseTag: null,
        stickersJson: null,
        currentSteamAssetId: null,
        status: 'IN_INVENTORY',
        holdingPurpose: 'APPRECIATION',
        costSource: 'MANUAL',
        purchasePlatform: 'BUFF',
        purchaseOrderId: null,
        purchaseTime: nowSec - 20 * 86400,
        purchaseCostCents: 95000,
        targetDailyRentCents: null,
        cooldownUntil: null,
        settledType: null,
        settledTime: null,
        settledNetCents: null,
        notes: null,
        createdAt: nowSec - 20 * 86400,
        updatedAt: nowSec,
      },
    ];
    const prices: Record<string, PriceSnapshotRecord> = {
      'ak-bloodsport-fn': {
        canonicalId: 'ak-bloodsport-fn',
        primaryPlatform: 'BUFF',
        sellFloorCents: 105000,
        buyBidCents: 0,
        platformPrices: {
          BUFF: {
            platform: 'BUFF',
            sellFloorCents: 105000,
            buyBidCents: 0,
            updatedAt: nowSec,
          },
        },
        providerSource: 'STEAMDT',
        fetchedAt: nowSec,
      },
    };
    const itemPriceHistory = {
      'ak-bloodsport-fn': [
        { priceDate: yesterdayKey, sellFloorCents: 100000 },
      ],
    };
    const itemIntradayPrices = {
      'ak-bloodsport-fn': [
        { timestampSec: todayStartSec, sellFloorCents: 100000 },
        { timestampSec: todayStartSec + 6 * 3600, sellFloorCents: 102000 },
      ],
    };

    const summary = computePortfolioSummary(
      assets,
      {},
      prices,
      [],
      DEFAULT_FEE_CONFIG,
      nowSec,
      'BUFF',
    );

    // 1. Portfolio 1D curve
    const intradayStats = buildPortfolioIntradayStats({
      assets,
      quotesByCanonical: prices,
      accounts: [],
      dailyNavs: [],
      itemPriceHistory,
      itemIntradayPrices,
      nowSec,
      currentNavFloorCents: summary.navFloorCents,
      currentActiveCostCents: summary.activeCostCents,
      currentCashTotalCents: summary.buckets.cashTotalCents,
      currentCumNetRentCents: summary.cumNetRentCents,
      currentOpenPnlFloorCents: summary.totalComprehensivePnlCents,
    });
    expect(intradayStats.hasCurveData).toBe(true);
    expect(intradayStats.points).toHaveLength(3);
    expect(intradayStats.points[0].date).toBe('00:00');
    expect(intradayStats.points[0].xFraction).toBeCloseTo(0, 4);
    expect(intradayStats.points[1].xFraction).toBeCloseTo(0.25, 4);
    expect(intradayStats.points[2].date).toBe('12:00');
    expect(intradayStats.points[2].xFraction).toBeCloseTo(0.5, 4);
    expect(intradayStats.deltaCents).toBe(5000);
    expect(intradayStats.deltaPct).toBeCloseTo(5.0, 2);

    // 2. Single-asset 1D series
    const detail1D = buildAssetPriceSeries({
      history: itemPriceHistory['ak-bloodsport-fn'],
      intradayHistory: itemIntradayPrices['ak-bloodsport-fn'],
      liveFloorCents: 105000,
      purchaseCostCents: 95000,
      purchaseTime: nowSec - 20 * 86400,
      status: 'IN_INVENTORY',
      settledPriceCents: null,
      settledTime: null,
      range: '1D',
      nowSec,
    });
    expect(detail1D.hasCurveData).toBe(true);
    expect(detail1D.points[0].xFraction).toBeCloseTo(0, 4);
    expect(detail1D.points[detail1D.points.length - 1].xFraction).toBeCloseTo(0.5, 4);
    expect(detail1D.deltaCents).toBe(5000);

    // 3. Holdings movers 1D sparklines
    const movers1D = buildHoldingMovers({
      assets,
      metricsByAssetId: summary.metricsByAssetId,
      itemPriceHistory,
      itemIntradayPrices,
      range: '1D',
      nowSec,
    });
    expect(movers1D).toHaveLength(1);
    expect(movers1D[0].deltaCents).toBe(5000);
    expect(movers1D[0].sparklineXFractions?.[0]).toBeCloseTo(0, 4);
    expect(movers1D[0].sparklineXFractions?.at(-1)).toBeCloseTo(0.5, 4);

    // 4. Widget 1D snapshot & proportional SVG stopping at 50% width (360.0 of 720)
    const widgetSnap = buildWidgetSnapshotFromState({
      appLanguage: 'en',
      primaryValuationPlatform: 'BUFF',
      range: '1D',
      dictionary,
      assets,
      prices,
      accounts: [],
      dailyNavs: [],
      itemPriceHistory,
      itemIntradayPrices,
      feeConfig: DEFAULT_FEE_CONFIG,
      summary,
      nowSec,
    });
    expect(widgetSnap.periodLabel).toBe('1D');
    expect(widgetSnap.hasCurveData).toBe(true);
    expect(widgetSnap.sparklineXFractions).toHaveLength(3);
    expect(widgetSnap.sparklineXFractions?.[2]).toBeCloseTo(0.5, 4);

    const svg = buildSparklineSvg(
      widgetSnap.sparklineValues,
      '#22C55E',
      720,
      128,
      widgetSnap.sparklineXFractions,
    );
    expect(svg).toContain('points="0.0,128 0.0,');
    expect(svg).toContain(' 360.0,128"');
  });

  it('records today live quote into item_price_history without masking the 24h full K-line TTL', () => {
    const nowSec = Math.floor(new Date(2026, 11, 28, 12, 0, 0).getTime() / 1000);
    const todayKey = toLocalDateKey(nowSec);
    const akId = upsertDictionaryEntryIfMissing({
      canonicalId: 'ak47-live-daily-test',
      marketHashName: 'AK-47 | Redline (Field-Tested)',
      cnName: 'AK-47 | 红线 (久经沙场)',
      weaponType: 'RIFLE',
      exterior: 'FT',
      iconUrl: null,
    });

    // Live batch quote immediately populates today's row in item_price_history
    upsertPriceSnapshots(
      [
        {
          canonicalId: akId,
          fetchedAt: nowSec,
          quotes: {
            BUFF: {
              platform: 'BUFF',
              sellFloorCents: 18500,
              buyBidCents: 0,
              updatedAt: nowSec,
            },
          },
        },
      ],
      'BUFF',
      'STEAMDT',
    );
    const histAfterLive = loadAllItemPriceHistory()[akId];
    expect(histAfterLive).toEqual([
      { priceDate: todayKey, sellFloorCents: 18500 },
    ]);
    // LIVE_QUOTE must NOT count as a full historical K-line sync timestamp
    expect(getItemPriceHistoryCoverage()[akId].lastFetchedAt).toBe(0);

    // Real K-line sync sets lastFetchedAt properly
    const klineFetchedAt = nowSec - 3600;
    upsertItemPriceHistory(
      akId,
      [
        { priceDate: toLocalDateKey(nowSec - 86400), sellFloorCents: 18000 },
        { priceDate: todayKey, sellFloorCents: 18400 },
      ],
      'STEAMDT',
      klineFetchedAt,
    );
    expect(getItemPriceHistoryCoverage()[akId].lastFetchedAt).toBe(klineFetchedAt);

    // Subsequent live batch updates today's close while preserving K-line lastFetchedAt
    upsertPriceSnapshots(
      [
        {
          canonicalId: akId,
          fetchedAt: nowSec + 600,
          quotes: {
            BUFF: {
              platform: 'BUFF',
              sellFloorCents: 19200,
              buyBidCents: 0,
              updatedAt: nowSec + 600,
            },
          },
        },
      ],
      'BUFF',
      'STEAMDT',
    );
    const histUpdated = loadAllItemPriceHistory()[akId];
    expect(histUpdated[histUpdated.length - 1]).toEqual({
      priceDate: todayKey,
      sellFloorCents: 19200,
    });
    expect(getItemPriceHistoryCoverage()[akId].lastFetchedAt).toBe(klineFetchedAt);
  });

  it('excludes pre-purchase intraday market swings for items bought mid-day in both 1D portfolio curve and 1D holdings movers', () => {
    const nowSec = Math.floor(new Date(2026, 11, 28, 14, 0, 0).getTime() / 1000);
    const { todayStartSec } = getLocalDayBounds(nowSec);
    const boughtAtSec = todayStartSec + 10 * 3600; // bought at 10:00 today for ¥1,000

    const assets: AssetRecord[] = [
      {
        id: 'bought-today',
        canonicalId: 'ak-today',
        fingerprintHash: null,
        paintWearRaw: null,
        paintWear: null,
        paintSeed: null,
        phaseTag: null,
        stickersJson: null,
        currentSteamAssetId: null,
        status: 'IN_INVENTORY',
        holdingPurpose: 'APPRECIATION',
        costSource: 'MANUAL',
        purchasePlatform: 'BUFF',
        purchaseOrderId: null,
        purchaseTime: boughtAtSec,
        purchaseCostCents: 100000, // paid ¥1,000 at 10:00
        targetDailyRentCents: null,
        cooldownUntil: null,
        settledType: null,
        settledTime: null,
        settledNetCents: null,
        notes: null,
        createdAt: boughtAtSec,
        updatedAt: nowSec,
      },
    ];
    const prices: Record<string, PriceSnapshotRecord> = {
      'ak-today': {
        canonicalId: 'ak-today',
        primaryPlatform: 'BUFF',
        sellFloorCents: 98000, // now ¥980 (-¥20 since purchase!)
        buyBidCents: 0,
        platformPrices: {
          BUFF: {
            platform: 'BUFF',
            sellFloorCents: 98000,
            buyBidCents: 0,
            updatedAt: nowSec,
          },
        },
        providerSource: 'STEAMDT',
        fetchedAt: nowSec,
      },
    };
    // Market was ¥800 at 00:00 and rallied to ¥1,000 BEFORE the user bought it at 10:00
    const itemIntradayPrices = {
      'ak-today': [
        { timestampSec: todayStartSec, sellFloorCents: 80000 },
        { timestampSec: todayStartSec + 6 * 3600, sellFloorCents: 90000 },
        { timestampSec: boughtAtSec, sellFloorCents: 100000 },
        { timestampSec: todayStartSec + 12 * 3600, sellFloorCents: 99000 },
      ],
    };

    const summary = computePortfolioSummary(
      assets,
      {},
      prices,
      [],
      DEFAULT_FEE_CONFIG,
      nowSec,
      'BUFF',
    );

    const stats = buildPortfolioIntradayStats({
      assets,
      quotesByCanonical: prices,
      accounts: [],
      dailyNavs: [],
      itemIntradayPrices,
      nowSec,
      currentNavFloorCents: summary.navFloorCents,
      currentActiveCostCents: summary.activeCostCents,
      currentCashTotalCents: summary.buckets.cashTotalCents,
      currentCumNetRentCents: summary.cumNetRentCents,
      currentOpenPnlFloorCents: summary.totalComprehensivePnlCents,
    });
    // Before 10:00 the portfolio held ¥1,000 cash-equivalent -> 1D delta is -¥20, NOT +¥180!
    expect(stats.startValueCents).toBe(100000);
    expect(stats.endValueCents).toBe(98000);
    expect(stats.deltaCents).toBe(-2000);

    const movers = buildHoldingMovers({
      assets,
      metricsByAssetId: summary.metricsByAssetId,
      itemPriceHistory: {},
      itemIntradayPrices,
      range: '1D',
      nowSec,
    });
    expect(movers[0].deltaCents).toBe(-2000);
    expect(movers[0].deltaPct).toBeCloseTo(-2.0, 2);
    expect(movers[0].sparklineXFractions?.[0]).toBeCloseTo(10 / 24, 3);
  });
});
