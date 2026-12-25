import { describe, expect, it } from 'vitest';
import {
  buildSyncBatchesFromTradeDrafts,
  extractRentalsFromScreenshot,
  matchRecognizedSkinToAsset,
  parseVlmRentalJsonResponse,
  parseVlmTradeJsonResponse,
} from '@/adapters/ocr/screenshotOrderParser';
import { testVlmEndpointConnection, VLM_PRESETS } from '@/infra/ai/vlmClient';
import { buildDateWindowRequest } from '@/adapters/platforms/autoPagination';
import { AssetRecord, ItemDictionaryRecord } from '@/types/domain';

const mockDict: Record<string, ItemDictionaryRecord> = {
  'ak47-bloodsport-mw': {
    canonicalId: 'ak47-bloodsport-mw',
    marketHashName: 'AK-47 | Bloodsport (Minimal Wear)',
    cnName: 'AK-47 | 血腥运动 (略有磨损)',
    weaponType: 'RIFLE',
    exterior: 'MW',
    buffGoodsId: null,
    uuypTemplateId: null,
    c5ItemId: null,
    ecoItemId: null,
    iconUrl: null,
    updatedAt: 1700000000,
  },
};

const mockAssets: AssetRecord[] = [
  {
    id: 'asset-1',
    canonicalId: 'ak47-bloodsport-mw',
    fingerprintHash: null,
    paintWearRaw: '0.091234',
    paintWear: 0.091234,
    paintSeed: 512,
    phaseTag: null,
    stickersJson: null,
    currentSteamAssetId: null,
    status: 'IN_INVENTORY',
    costSource: 'SYNCED',
    purchasePlatform: 'UUYP',
    purchaseOrderId: null,
    purchaseTime: 1700000000,
    purchaseCostCents: 85000,
    targetDailyRentCents: null,
    cooldownUntil: null,
    settledType: null,
    settledTime: null,
    settledNetCents: null,
    notes: null,
    createdAt: 1700000000,
    updatedAt: 1700000000,
  },
];

describe('Vision LLM Screenshot Order Importer', () => {
  it('parses fenced JSON responses, normalizes dates, and auto-matches existing assets', () => {
    const rawResponse = `\`\`\`json
[
  {
    "skinName": "AK-47 | 血腥运动 (略有磨损)",
    "platform": "UUYP",
    "status": "已归还",
    "leaseDays": 15,
    "totalRentYuan": 36.5,
    "dailyRentYuan": 2.43,
    "startDate": "2026年5月8日",
    "wearHint": "0.0912"
  }
]
\`\`\``;

    const drafts = parseVlmRentalJsonResponse(
      rawResponse,
      'UUYP',
      mockAssets,
      mockDict,
    );
    expect(drafts).toHaveLength(1);
    expect(drafts[0].platform).toBe('UUYP');
    expect(drafts[0].status).toBe('COMPLETED');
    expect(drafts[0].leaseDays).toBe(15);
    expect(drafts[0].netRentCents).toBe(3650);
    expect(drafts[0].startDateStr).toBe('2026-05-08');
    expect(drafts[0].matchedAssetId).toBe('asset-1');
  });

  it('fuzzy-matches partial Chinese skin names and sends properly structured OpenAI-compatible vision request', async () => {
    expect(
      matchRecognizedSkinToAsset('血腥运动 略有磨损', null, mockAssets, mockDict),
    ).toBe('asset-1');

    let capturedUrl = '';
    const mockFetch: typeof fetch = async (url) => {
      capturedUrl = String(url);
      return new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify([
                  {
                    skinName: 'AK-47 | 血腥运动 (略有磨损)',
                    platform: 'UUYP',
                    status: 'COMPLETED',
                    leaseDays: 8,
                    totalRentYuan: 16.0,
                    startDate: '2026-06-01',
                  },
                ]),
              },
            },
          ],
        }),
        { status: 200 },
      );
    };

    const res = await extractRentalsFromScreenshot({
      imageBase64: 'ZmFrZS1pbWFnZQ==',
      config: {
        preset: 'GEMINI',
        baseUrl: VLM_PRESETS.GEMINI.baseUrl,
        model: VLM_PRESETS.GEMINI.model,
      },
      apiKey: 'test-key',
      defaultPlatform: 'UUYP',
      assets: mockAssets,
      dictionaryMap: mockDict,
      fetchImpl: mockFetch,
    });

    expect(capturedUrl).toBe(VLM_PRESETS.GEMINI.baseUrl);
    expect(res).toHaveLength(1);
    expect(res[0].netRentCents).toBe(1600);
    expect(res[0].matchedAssetId).toBe('asset-1');
  });

  it('supports LOCAL_PC without API Key and parses direct { orders: [...] } responses from self-hosted PC OCR', async () => {
    let capturedHeaders: Record<string, string> = {};
    const mockFetch: typeof fetch = async (_url, init) => {
      capturedHeaders = (init?.headers as Record<string, string>) ?? {};
      return new Response(
        JSON.stringify({
          orders: [
            {
              skinName: 'AK-47 | 血腥运动 (略有磨损)',
              platform: 'UUYP',
              status: 'COMPLETED',
              leaseDays: 15,
              totalRentYuan: 28.5,
              startDate: '2026-07-02',
            },
          ],
        }),
        { status: 200 },
      );
    };

    const res = await extractRentalsFromScreenshot({
      imageBase64: 'ZmFrZS1pbWFnZQ==',
      config: {
        preset: 'LOCAL_PC',
        baseUrl: 'http://192.168.1.100:11434/v1/chat/completions',
        model: 'qwen2.5vl:7b',
      },
      apiKey: '',
      defaultPlatform: 'UUYP',
      assets: mockAssets,
      dictionaryMap: mockDict,
      fetchImpl: mockFetch,
    });

    expect(capturedHeaders.Authorization).toBeUndefined();
    expect(res).toHaveLength(1);
    expect(res[0].netRentCents).toBe(2850);
    expect(res[0].matchedAssetId).toBe('asset-1');

    const pingOk = await testVlmEndpointConnection({
      config: {
        preset: 'LOCAL_PC',
        baseUrl: 'http://192.168.1.100:11434/v1/chat/completions',
        model: 'qwen2.5vl:7b',
      },
      apiKey: '',
      fetchImpl: mockFetch,
    });
    expect(pingOk.ok).toBe(true);
  });

  it('parses BUY/SELL screenshot JSON and converts into PlatformSyncBatch cleanly', () => {
    const buyRaw = JSON.stringify([
      {
        skinName: '千瓦武器箱',
        platform: 'ECO',
        priceYuan: 6.8,
        tradeDate: '2026-04-12',
        wearHint: null,
      },
    ]);
    const buyDrafts = parseVlmTradeJsonResponse(
      buyRaw,
      'BUY',
      'UUYP',
      mockAssets,
      mockDict,
    );
    expect(buyDrafts).toHaveLength(1);
    expect(buyDrafts[0].direction).toBe('BUY');
    expect(buyDrafts[0].platform).toBe('ECO');
    expect(buyDrafts[0].priceCents).toBe(680);

    const batches = buildSyncBatchesFromTradeDrafts(buyDrafts, mockAssets, mockDict);
    expect(batches).toHaveLength(1);
    expect(batches[0].platform).toBe('ECO');
    expect(batches[0].buyOrders).toHaveLength(1);
    expect(batches[0].buyOrders[0].netAmountCents).toBe(680);

    const shifted = buildDateWindowRequest({
      url: 'https://www.ecosteam.cn/Api/Order/QuerySelfOrderGoods',
      reqBody: JSON.stringify({
        PageIndex: 1,
        PageSize: 10,
        StartTime: '2026-11-17 00:00:00',
        EndTime: '2026-12-17 23:59:59',
      }),
      startMs: new Date(2026, 9, 18).getTime(),
      endMs: new Date(2026, 10, 16).getTime(),
    });
    expect(shifted.mutated).toBe(true);
    const parsedBody = JSON.parse(shifted.body ?? '{}') as Record<string, string>;
    expect(parsedBody.StartTime).toBe('2026-10-18 00:00:00');
    expect(parsedBody.EndTime).toBe('2026-11-16 23:59:59');
  });
});
