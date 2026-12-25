import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SteamDTProvider } from '@/adapters/market/steamdt';
import { CSQAQProvider } from '@/adapters/market/csqaq';
import {
  MARKET_CACHE_TTL_SEC,
  syncMarketPrices,
} from '@/adapters/market/marketService';
import {
  __execRawTestSql,
  __resetTestMemoryDatabase,
} from '@/db/__tests__/mockExpoSqlite';
import { loadFullPortfolioState } from '@/db/repositories/settingsAndWalletRepo';
import { resetDatabaseInitFlagForTests } from '@/db/client';
import { usePortfolioStore } from '@/stores/usePortfolioStore';

function mockJsonResponse(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  } as unknown as Response;
}

describe('Milestone 2: SteamDT & CSQAQ Market Price Adapters', () => {
  beforeEach(() => {
    __resetTestMemoryDatabase();
    resetDatabaseInitFlagForTests();
    usePortfolioStore.setState({
      isReady: false,
      initError: null,
      assets: [],
      summary: null,
      portfolioXirr: null,
    });
  });

  it('SteamDTProvider parses batch prices into integer cents and handles rate limits', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(
      mockJsonResponse({
        success: true,
        errorCode: 0,
        data: [
          {
            marketHashName: 'AK-47 | Vulcan (Minimal Wear)',
            dataList: [
              {
                platform: 'buff',
                sellPrice: 2350.5,
                biddingPrice: 2290.0,
                updateTime: 1765700000000, // ms timestamp
              },
              {
                platform: 'youpin',
                sellPrice: 2380.0,
                biddingPrice: 2300.0,
                updateTime: 1765700000, // sec timestamp
              },
            ],
          },
        ],
      }),
    );

    const provider = new SteamDTProvider({
      apiKey: 'test-sdt-key',
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    const items = await provider.fetchBatchPrices([
      'AK-47 | Vulcan (Minimal Wear)',
    ]);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect((init.headers as Record<string, string>).Authorization).toBe(
      'Bearer test-sdt-key',
    );
    expect(items).toHaveLength(1);
    expect(items[0].quotes.BUFF?.sellFloorCents).toBe(235050);
    expect(items[0].quotes.BUFF?.buyBidCents).toBe(229000);
    expect(items[0].quotes.BUFF?.updatedAt).toBe(1765700000);
    expect(items[0].quotes.UUYP?.sellFloorCents).toBe(238000);

    // 429 rate-limit check
    const rateLimitedFetch = vi
      .fn()
      .mockResolvedValueOnce(mockJsonResponse({}, 429));
    const limitedProvider = new SteamDTProvider({
      apiKey: 'test-sdt-key',
      fetchImpl: rateLimitedFetch as unknown as typeof fetch,
    });
    await expect(
      limitedProvider.fetchBatchPrices(['AK-47 | Vulcan (Minimal Wear)']),
    ).rejects.toThrow(/频控/);
  });

  it('limits SteamDT to one batch of up to 100 names and honors Retry-After across refreshes', async () => {
    vi.useFakeTimers();
    try {
      const fetchMock = vi.fn()
        .mockResolvedValueOnce(mockJsonResponse({ success: true, data: [] }))
        .mockResolvedValueOnce(new Response(null, { status: 429, headers: { 'Retry-After': '120' } }))
        .mockResolvedValueOnce(mockJsonResponse({ success: true, data: [] }));
      const options = { apiKey: 'test-sdt-key', fetchImpl: fetchMock };
      const names = Array.from({ length: 101 }, (_, index) => `Item ${index}`);

      await new SteamDTProvider(options).fetchBatchPrices(names);
      expect(fetchMock).toHaveBeenCalledTimes(1);
      const firstBatch = JSON.parse(fetchMock.mock.calls[0][1].body);
      expect(firstBatch.marketHashNames).toEqual(names.slice(0, 100));
      await expect(new SteamDTProvider(options).fetchBatchPrices(names)).rejects.toThrow(/60 秒/);
      expect(fetchMock).toHaveBeenCalledTimes(1);

      await vi.advanceTimersByTimeAsync(60_000);
      await expect(new SteamDTProvider(options).fetchBatchPrices(names)).rejects.toThrow(/频控/);
      await vi.advanceTimersByTimeAsync(60_000);
      await expect(new SteamDTProvider(options).fetchBatchPrices(names)).rejects.toThrow(/60 秒/);
      expect(fetchMock).toHaveBeenCalledTimes(2);

      await vi.advanceTimersByTimeAsync(60_000);
      await new SteamDTProvider(options).fetchBatchPrices(names.slice(100));
      expect(fetchMock).toHaveBeenCalledTimes(3);
    } finally {
      vi.useRealTimers();
    }
  });

  it('CSQAQProvider parses both array and object-map responses and surfaces IP whitelist errors', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(
      mockJsonResponse({
        code: 200,
        msg: 'Success',
        data: {
          success: {
            'AK-47 | Vulcan (Minimal Wear)': {
              marketHashName: 'AK-47 | Vulcan (Minimal Wear)',
              buffSellPrice: 2400.0,
              yyypSellPrice: 2430.5,
            },
          },
        },
      }),
    );

    const provider = new CSQAQProvider({
      apiToken: 'test-csqaq-token',
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    const items = await provider.fetchBatchPrices([
      'AK-47 | Vulcan (Minimal Wear)',
    ]);
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({
      marketHashNameList: ['AK-47 | Vulcan (Minimal Wear)'],
    });
    expect(items).toHaveLength(1);
    expect(items[0].quotes.BUFF?.sellFloorCents).toBe(240000);
    expect(items[0].quotes.UUYP?.sellFloorCents).toBe(243050);

    const ipBlockedFetch = vi.fn().mockResolvedValueOnce(
      mockJsonResponse({
        code: 403,
        msg: 'IP not in whitelist',
      }),
    );
    const blockedProvider = new CSQAQProvider({
      apiToken: 'test-csqaq-token',
      fetchImpl: ipBlockedFetch as unknown as typeof fetch,
    });
    await expect(
      blockedProvider.fetchBatchPrices(['AK-47 | Vulcan (Minimal Wear)']),
    ).rejects.toThrow(/白名单/);
  });

  it('paces CSQAQ request chunks of 50 names at least one second apart', async () => {
    vi.useFakeTimers();
    try {
      const fetchMock = vi.fn().mockResolvedValue(mockJsonResponse({ code: 200, data: [] }));
      const provider = new CSQAQProvider({ apiToken: 'test-csqaq-token', fetchImpl: fetchMock });
      const names = Array.from({ length: 51 }, (_, index) => `Item ${index}`);
      const fetchPrices = provider.fetchBatchPrices(names);
      await vi.advanceTimersByTimeAsync(0);
      expect(fetchMock).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(999);
      expect(fetchMock).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(51);
      await fetchPrices;
      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(JSON.parse(fetchMock.mock.calls[0][1].body).marketHashNameList).toEqual(names.slice(0, 50));
      expect(JSON.parse(fetchMock.mock.calls[1][1].body).marketHashNameList).toEqual(names.slice(50));
    } finally {
      vi.useRealTimers();
    }
  });

  it('syncMarketPrices honors 15-min cache, fails over from SteamDT to CSQAQ, and updates store NAV', async () => {
    await usePortfolioStore.getState().initialize();
    const initialVulcanFloor =
      usePortfolioStore.getState().prices['ak47-vulcan-mw'].sellFloorCents;
    const initialNav = usePortfolioStore.getState().summary!.navFloorCents;

    const failingPrimary = new SteamDTProvider({
      apiKey: 'bad-key',
      fetchImpl: vi
        .fn()
        .mockResolvedValue(mockJsonResponse({}, 429)) as unknown as typeof fetch,
    });

    const workingFallback = new CSQAQProvider({
      apiToken: 'good-token',
      fetchImpl: vi.fn().mockResolvedValue(
        mockJsonResponse({
          code: 200,
          msg: 'Success',
          data: [
            {
              market_hash_name: 'AK-47 | Vulcan (Minimal Wear)',
              buff_sell_price: (initialVulcanFloor + 50000) / 100, // +¥500 increase
              buff_buy_price: (initialVulcanFloor + 40000) / 100,
              yyyp_sell_price: (initialVulcanFloor + 60000) / 100,
              yyyp_buy_price: (initialVulcanFloor + 45000) / 100,
            },
          ],
        }),
      ) as unknown as typeof fetch,
    });

    const nowSec = 1_800_000_000;
    const res1 = await syncMarketPrices({
      force: false,
      nowSec,
      providers: [failingPrimary, workingFallback],
    });

    expect(res1.providerUsed).toBe('CSQAQ');
    expect(res1.fallbackUsed).toBe(true);
    expect(res1.updatedCount).toBe(1);
    expect(res1.warningMessage).toContain('CSQAQ');

    usePortfolioStore.getState().refresh();
    expect(usePortfolioStore.getState().summary!.navFloorCents).toBe(
      initialNav + 50000,
    );

    // Switching primary valuation platform to UUYP should immediately reflect +¥100 higher UUYP quote
    usePortfolioStore.getState().setPrimaryValuationPlatform('UUYP');
    expect(usePortfolioStore.getState().prices['ak47-vulcan-mw'].primaryPlatform).toBe(
      'UUYP',
    );
    expect(usePortfolioStore.getState().prices['ak47-vulcan-mw'].sellFloorCents).toBe(
      initialVulcanFloor + 60000,
    );

    // Within 15 minutes (force=false), ak47-vulcan-mw should be skipped by cache
    const spyProvider = {
      providerName: 'STEAMDT' as const,
      fetchBatchPrices: vi.fn().mockResolvedValue([]),
      healthCheck: vi.fn().mockResolvedValue(true),
    };
    const res2 = await syncMarketPrices({
      force: false,
      nowSec: nowSec + MARKET_CACHE_TTL_SEC - 60,
      providers: [spyProvider],
    });
    expect(res2.skippedCachedCount).toBe(1);
    const requestedNames = spyProvider.fetchBatchPrices.mock
      .calls[0][0] as string[];
    expect(requestedNames).not.toContain('AK-47 | Vulcan (Minimal Wear)');
  });

  it('keeps primary quotes and asks the fallback only for missing names', async () => {
    await usePortfolioStore.getState().initialize();
    const butterfly = '★ Butterfly Knife | Doppler (Factory New)';
    const vulcan = 'AK-47 | Vulcan (Minimal Wear)';
    const nowSec = 1_800_000_000;
    const quoteFor = (marketHashName: string, cents: number) => ({
      canonicalId: marketHashName,
      marketHashName,
      quotes: {
        BUFF: { platform: 'BUFF', sellFloorCents: cents, buyBidCents: null, updatedAt: nowSec },
      },
      fetchedAt: nowSec,
    });
    const primary = {
      providerName: 'STEAMDT' as const,
      fetchBatchPrices: vi.fn().mockResolvedValue([quoteFor(butterfly, 1000)]),
      healthCheck: vi.fn(),
    };
    const fallback = {
      providerName: 'CSQAQ' as const,
      fetchBatchPrices: vi.fn().mockResolvedValue([
        quoteFor(vulcan, 2000),
        quoteFor(butterfly, 999),
      ]),
      healthCheck: vi.fn(),
    };

    const result = await syncMarketPrices({ nowSec, providers: [primary, fallback] });
    expect(result.updatedCount).toBe(2);
    expect(result.fallbackUsed).toBe(true);
    expect(fallback.fetchBatchPrices.mock.calls[0][0]).toContain(vulcan);
    expect(fallback.fetchBatchPrices.mock.calls[0][0]).not.toContain(butterfly);

    usePortfolioStore.getState().refresh();
    expect(usePortfolioStore.getState().prices['bfk-doppler-fn'].sellFloorCents).toBe(1000);
    expect(usePortfolioStore.getState().prices['ak47-vulcan-mw'].providerSource).toBe('CSQAQ');
  });

  it('ignores SteamDT Steam community market prices even when no RMB platform price exists', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(
      mockJsonResponse({
        success: true,
        errorCode: 0,
        data: [
          {
            marketHashName: 'AK-47 | Vulcan (Minimal Wear)',
            dataList: [
              {
                platform: 'steam',
                sellPrice: 3999,
                biddingPrice: 3500,
                updateTime: 1765700000,
              },
            ],
          },
        ],
      }),
    );
    const provider = new SteamDTProvider({
      apiKey: 'test-sdt-key',
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    const items = await provider.fetchBatchPrices([
      'AK-47 | Vulcan (Minimal Wear)',
    ]);
    expect(items).toEqual([]);
  });

  it('ignores CSQAQ Steam community market prices even when no RMB platform price exists', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(
      mockJsonResponse({
        code: 200,
        msg: 'Success',
        data: {
          success: {
            'AK-47 | Vulcan (Minimal Wear)': {
              marketHashName: 'AK-47 | Vulcan (Minimal Wear)',
              steamSellPrice: 3999,
              steamBuyPrice: 3500,
            },
          },
        },
      }),
    );
    const provider = new CSQAQProvider({
      apiToken: 'test-csqaq-token',
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    const items = await provider.fetchBatchPrices([
      'AK-47 | Vulcan (Minimal Wear)',
    ]);
    expect(items).toEqual([]);
  });

  it('drops legacy SQLite price_snapshots rows whose only quote is STEAM', async () => {
    await usePortfolioStore.getState().initialize();
    __execRawTestSql(`
      INSERT OR REPLACE INTO price_snapshots (
        canonical_id, primary_platform, sell_floor_cents, buy_bid_cents,
        platform_prices_json, provider_source, fetched_at
      ) VALUES (
        'ak47-vulcan-mw',
        'STEAM',
        399900,
        350000,
        '{"STEAM":{"platform":"STEAM","sellFloorCents":399900,"buyBidCents":350000,"updatedAt":1765700000}}',
        'STEAMDT',
        1765700000
      );
    `);

    const state = loadFullPortfolioState();
    expect(state.prices['ak47-vulcan-mw']).toBeUndefined();
  });
});
