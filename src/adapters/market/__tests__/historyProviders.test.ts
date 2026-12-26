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
  loadAllItemPriceHistory,
  upsertDictionaryEntryIfMissing,
  upsertItemPriceHistory,
} from '@/db/repositories/portfolioRepo';
import {
  fetchSteamDtItemHistory,
  parseCsqaqChartPayload,
  parseSteamDtKlinePayload,
  prefetchCsqaqGoodIds,
  resolveCsqaqGoodId,
} from '@/adapters/market/historyProviders';
import { syncHistoricalMarketPrices } from '@/adapters/market/historySyncService';

function jsonRes(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  } as Response;
}

describe('Historical K-line providers & incremental sync', () => {
  beforeEach(() => {
    __resetTestMemoryDatabase();
    resetDatabaseInitFlagForTests();
    void testSqliteAdapter;
    ensureDatabaseInitialized();
  });

  it('parses SteamDT tuple and object K-line payloads', () => {
    // Verified SteamDT ECharts order: [ts, open, close, high, low]
    const tupleParsed = parseSteamDtKlinePayload({
      success: true,
      data: [
        ['1760000000', 100, 110.5, 120, 95],
        ['1760086400', 110, 88.2, 115, 80],
        ['1760086400', 110, 89.0, 115, 80], // duplicate date -> latest wins
        ['1760172800', 0, 0, 0, 0], // non-positive ignored
      ],
    });
    expect(tupleParsed).toHaveLength(2);
    expect(tupleParsed[0].sellFloorCents).toBe(11050);
    expect(tupleParsed[1].sellFloorCents).toBe(8900);

    const objParsed = parseSteamDtKlinePayload({
      success: true,
      data: {
        list: [
          { date: '2025-10-20', closePrice: '1500.25' },
          { timestamp: 1761004800000, price: 820 },
        ],
      },
    });
    expect(objParsed).toHaveLength(2);
    expect(objParsed[0]).toEqual({ priceDate: '2025-10-20', sellFloorCents: 150025 });
  });

  it('parses CSQAQ chart timestamp/main_data arrays', () => {
    const parsed = parseCsqaqChartPayload({
      code: 200,
      data: {
        timestamp: [1760918400000, 1761004800000, 1761091200000],
        main_data: [2000.0, 1100.5, null],
      },
    });
    expect(parsed).toHaveLength(2);
    expect(parsed[0].sellFloorCents).toBe(200000);
    expect(parsed[1].sellFloorCents).toBe(110050);
  });

  it('syncs SteamDT primary, falls back to CSQAQ with good_id cache, persists, and skips fresh cache', async () => {
    const akId = upsertDictionaryEntryIfMissing({
      canonicalId: 'ak47-vulcan-ft',
      marketHashName: 'AK-47 | Vulcan (Field-Tested)',
      cnName: 'AK-47 | 火神 (久经沙场)',
      weaponType: 'RIFLE',
      exterior: 'FT',
      iconUrl: null,
    });
    const awpId = upsertDictionaryEntryIfMissing({
      canonicalId: 'awp-asiimov-ft',
      marketHashName: 'AWP | Asiimov (Field-Tested)',
      cnName: 'AWP | 二西莫夫 (久经沙场)',
      weaponType: 'RIFLE',
      exterior: 'FT',
      iconUrl: null,
    });
    createManualAsset({
      canonicalId: akId,
      purchasePlatform: 'BUFF',
      purchaseCostCents: 150000,
      purchaseTime: 1_750_000_000,
      initialStatus: 'IN_INVENTORY',
    });
    createManualAsset({
      canonicalId: awpId,
      purchasePlatform: 'BUFF',
      purchaseCostCents: 90000,
      purchaseTime: 1_750_000_000,
      initialStatus: 'IN_INVENTORY',
    });

    const sampleDays = Array.from({ length: 10 }, (_, i) => [
      String(1760000000 + i * 86400),
      1500,
      1500 - i * 20, // close (index 2 in verified [ts, open, close, high, low])
      1550,
      1400,
    ]);

    let capturedBatchBody: Record<string, unknown> | null = null;
    let capturedGoodIdFallbackCalls = 0;
    let capturedChartBody: Record<string, unknown> | null = null;

    const fetchMock = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      const u = String(url);
      const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      if (u.includes('steamdt.com')) {
        if (body.marketHashName === 'AK-47 | Vulcan (Field-Tested)') {
          return jsonRes({ success: true, data: sampleDays });
        }
        return jsonRes({ success: true, data: [] }); // force CSQAQ fallback for AWP
      }
      if (u.includes('getPriceByMarketHashName')) {
        capturedBatchBody = body;
        return jsonRes({
          code: 200,
          data: {
            success: {
              'AWP | Asiimov (Field-Tested)': {
                goodId: 7310,
                marketHashName: 'AWP | Asiimov (Field-Tested)',
                buffSellPrice: 900,
              },
            },
            error: [],
          },
        });
      }
      if (u.includes('get_good_id')) {
        capturedGoodIdFallbackCalls += 1;
        return jsonRes({ code: 200, data: { data: {} } });
      }
      if (u.includes('info/chart')) {
        capturedChartBody = body;
        return jsonRes({
          code: 200,
          data: {
            timestamp: Array.from({ length: 10 }, (_, i) => (1760000000 + i * 86400) * 1000),
            main_data: Array.from({ length: 10 }, (_, i) => 900 - i * 30),
          },
        });
      }
      return jsonRes({}, 404);
    });

    const nowSec = 1_765_000_000;
    const res1 = await syncHistoricalMarketPrices({
      nowSec,
      fetchImpl: fetchMock as unknown as typeof fetch,
      credentials: { steamDtKey: 'sdt-test', csqaqToken: 'csq-test' },
    });

    expect(res1.totalTargets).toBe(2);
    expect(res1.fetchedItems).toBe(2);
    expect(res1.failedItems).toBe(0);
    expect(res1.totalPointsSaved).toBe(20);
    expect(capturedBatchBody).toEqual({
      marketHashNameList: ['AWP | Asiimov (Field-Tested)'],
    });
    expect(capturedGoodIdFallbackCalls).toBe(0);
    expect(capturedChartBody).toMatchObject({
      good_id: '7310',
      period: '1095',
      platform: 1,
    });

    const saved = loadAllItemPriceHistory();
    expect(saved['ak47-vulcan-ft']).toHaveLength(10);
    expect(saved['ak47-vulcan-ft'][0].sellFloorCents).toBe(150000);
    expect(saved['ak47-vulcan-ft'][1].sellFloorCents).toBe(148000);
    expect(saved['awp-asiimov-ft']).toHaveLength(10);

    // Second run within 24h should skip both cached items without extra API calls
    const callCountAfterFirst = fetchMock.mock.calls.length;
    const res2 = await syncHistoricalMarketPrices({
      nowSec: nowSec + 3600,
      fetchImpl: fetchMock as unknown as typeof fetch,
      credentials: { steamDtKey: 'sdt-test', csqaqToken: 'csq-test' },
    });
    expect(res2.fetchedItems).toBe(0);
    expect(res2.skippedCachedItems).toBe(2);
    expect(fetchMock.mock.calls.length).toBe(callCountAfterFirst);

    // Stop flag cancels immediately
    const res3 = await syncHistoricalMarketPrices({
      force: true,
      nowSec: nowSec + 7200,
      shouldStop: () => true,
      fetchImpl: fetchMock as unknown as typeof fetch,
      credentials: { steamDtKey: 'sdt-test', csqaqToken: 'csq-test' },
    });
    expect(res3.cancelled).toBe(true);
    expect(res3.fetchedItems).toBe(0);
  });

  it('batch-prefetches CSQAQ goodIds and falls back to exact /info/get_good_id search when missing', async () => {
    const cache: Record<string, string> = {};
    const batchMock = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      expect(String(url)).toContain('getPriceByMarketHashName');
      const body = JSON.parse(String(init?.body ?? '{}')) as { marketHashNameList: string[] };
      expect(body.marketHashNameList).toEqual([
        '★ Bayonet',
        'AK-47 | Bloodsport (Field-Tested)',
      ]);
      return jsonRes({
        code: 200,
        data: {
          success: {
            '★ Bayonet': { goodId: 6622, marketHashName: '★ Bayonet' },
          },
          error: ['AK-47 | Bloodsport (Field-Tested)'],
        },
      });
    });

    const updated = await prefetchCsqaqGoodIds({
      apiToken: 'csq-test',
      marketHashNames: ['★ Bayonet', 'AK-47 | Bloodsport (Field-Tested)'],
      cache,
      fetchImpl: batchMock as unknown as typeof fetch,
    });
    expect(updated).toBe(true);
    expect(cache['★ Bayonet']).toBe('6622');
    expect(cache['AK-47 | Bloodsport (Field-Tested)']).toBeUndefined();

    let capturedFallbackBody: Record<string, unknown> | null = null;
    const fallbackMock = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      expect(String(url)).toContain('get_good_id');
      capturedFallbackBody = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      return jsonRes({
        code: 200,
        data: {
          data: {
            '2856': {
              id: 2856,
              market_hash_name: 'StatTrak™ AK-47 | Bloodsport (Field-Tested)',
            },
            '47': {
              id: 47,
              market_hash_name: 'AK-47 | Bloodsport (Field-Tested)',
            },
          },
        },
      });
    });

    const resolved = await resolveCsqaqGoodId({
      apiToken: 'csq-test',
      marketHashName: 'AK-47 | Bloodsport (Field-Tested)',
      cache,
      fetchImpl: fallbackMock as unknown as typeof fetch,
    });
    expect(capturedFallbackBody).toEqual({
      page_index: 1,
      page_size: 10,
      search: 'AK-47 | Bloodsport (Field-Tested)',
    });
    expect(resolved).toEqual({ goodId: '47', cacheUpdated: true });
    expect(cache['AK-47 | Bloodsport (Field-Tested)']).toBe('47');
  });

  it('merges upserted points incrementally into cached loadAllItemPriceHistory with a new reference', () => {
    const canonId = upsertDictionaryEntryIfMissing({
      canonicalId: 'ak47-redline-ft',
      marketHashName: 'AK-47 | Redline (Field-Tested)',
      cnName: 'AK-47 | 红线 (久经沙场)',
      weaponType: 'RIFLE',
      exterior: 'FT',
      iconUrl: null,
    });
    upsertItemPriceHistory(
      canonId,
      [
        { priceDate: '2026-12-01', sellFloorCents: 10000 },
        { priceDate: '2026-12-03', sellFloorCents: 11000 },
      ],
      'STEAMDT',
      1_765_000_000,
    );

    const first = loadAllItemPriceHistory();
    expect(first[canonId]).toHaveLength(2);
    expect(loadAllItemPriceHistory()).toBe(first); // same cached reference when unchanged

    upsertItemPriceHistory(
      canonId,
      [
        { priceDate: '2026-12-02', sellFloorCents: 10500 },
        { priceDate: '2026-12-03', sellFloorCents: 11200 },
      ],
      'STEAMDT',
      1_765_003_600,
    );

    const second = loadAllItemPriceHistory();
    expect(second).not.toBe(first); // new shallow ref for memoized consumers
    expect(second[canonId]).toEqual([
      { priceDate: '2026-12-01', sellFloorCents: 10000 },
      { priceDate: '2026-12-02', sellFloorCents: 10500 },
      { priceDate: '2026-12-03', sellFloorCents: 11200 },
    ]);
  });

  it('merges SteamDT weekly (type=3) long history before the daily (type=2) window and keeps weekly failures non-fatal', async () => {
    const requestedTypes: number[] = [];
    const fetchMock = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body ?? '{}')) as { type?: number };
      requestedTypes.push(Number(body.type));
      if (body.type === 2) {
        return jsonRes({
          success: true,
          data: [
            { date: '2025-12-26', close: 200 },
            { date: '2026-06-01', close: 250 },
            { date: '2026-12-25', close: 210 },
          ],
        });
      }
      if (body.type === 3) {
        return jsonRes({
          success: true,
          data: [
            { date: '2024-05-08', close: 180 },
            { date: '2025-09-19', close: 545.7 },
            // Overlapping/newer weekly points inside the daily window must not override daily closes
            { date: '2025-12-26', close: 999 },
            { date: '2026-03-01', close: 888 },
          ],
        });
      }
      return jsonRes({ success: true, data: [] });
    });

    const merged = await fetchSteamDtItemHistory({
      apiKey: 'sdt-test',
      marketHashName: '★ Nomad Knife | Slaughter (Factory New)',
      primaryPlatform: 'BUFF',
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    expect(requestedTypes).toEqual([2, 3]);
    expect(merged).toEqual([
      { priceDate: '2024-05-08', sellFloorCents: 18000 },
      { priceDate: '2025-09-19', sellFloorCents: 54570 },
      { priceDate: '2025-12-26', sellFloorCents: 20000 },
      { priceDate: '2026-06-01', sellFloorCents: 25000 },
      { priceDate: '2026-12-25', sellFloorCents: 21000 },
    ]);

    // Weekly request failure stays non-fatal and preserves the daily series
    const partialFailMock = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body ?? '{}')) as { type?: number };
      if (body.type === 2) {
        return jsonRes({
          success: true,
          data: [{ date: '2026-12-25', close: 210 }],
        });
      }
      return jsonRes({ success: false, errorMsg: 'weekly temporarily unavailable' });
    });

    const fallbackDaily = await fetchSteamDtItemHistory({
      apiKey: 'sdt-test',
      marketHashName: '★ Nomad Knife | Slaughter (Factory New)',
      primaryPlatform: 'BUFF',
      fetchImpl: partialFailMock as unknown as typeof fetch,
    });
    expect(fallbackDaily).toEqual([{ priceDate: '2026-12-25', sellFloorCents: 21000 }]);
  });
});
