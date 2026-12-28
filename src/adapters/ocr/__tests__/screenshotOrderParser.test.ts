import { describe, expect, it } from 'vitest';
import {
  buildSyncBatchesFromTradeDrafts,
  extractOrdersAutoFromScreenshot,
  extractRentalsFromScreenshot,
  matchRecognizedSkinToAsset,
  parseVlmAutoJsonResponse,
  parseVlmRentalJsonResponse,
  parseVlmTradeJsonResponse,
} from '@/adapters/ocr/screenshotOrderParser';
import { testVlmEndpointConnection } from '@/infra/ai/vlmClient';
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

    const customCloudUrl = 'https://api.example-vlm.test/v1/chat/completions';
    const res = await extractRentalsFromScreenshot({
      imageBase64: 'ZmFrZS1pbWFnZQ==',
      config: {
        preset: 'OPENAI_COMPAT',
        baseUrl: customCloudUrl,
        model: 'vision-model-v1',
      },
      apiKey: 'test-key',
      defaultPlatform: 'UUYP',
      assets: mockAssets,
      dictionaryMap: mockDict,
      fetchImpl: mockFetch,
    });

    expect(capturedUrl).toBe(customCloudUrl);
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
  });

  it('auto-detects mixed BUY, SELL, and RENTAL orders across platforms in AI Vision auto mode', async () => {
    const autoPayload = JSON.stringify([
      {
        orderType: 'BUY',
        platform: 'BUFF',
        skinName: 'AK-47 | 血腥运动 (略有磨损)',
        priceYuan: 860,
        date: '2026-08-01',
        wearHint: '0.091234',
      },
      {
        orderType: 'RENTAL',
        platform: 'C5',
        skinName: 'AK-47 | 血腥运动 (略有磨损)',
        status: 'COMPLETED',
        leaseDays: 8,
        totalRentYuan: 12.8,
        dailyRentYuan: 1.6,
        date: '2026-08-10',
        wearHint: '0.091234',
      },
      {
        orderType: 'SELL',
        platform: 'ECO',
        skinName: '千瓦武器箱',
        priceYuan: 6.5,
        date: '2026-08-12',
        wearHint: null,
      },
    ]);

    const parsed = parseVlmAutoJsonResponse(autoPayload, 'UUYP', mockAssets, mockDict);
    expect(parsed.rentals).toHaveLength(1);
    expect(parsed.rentals[0].platform).toBe('C5');
    expect(parsed.rentals[0].netRentCents).toBe(1280);
    expect(parsed.trades).toHaveLength(2);
    expect(parsed.trades.find((t) => t.direction === 'BUY')?.platform).toBe('BUFF');
    expect(parsed.trades.find((t) => t.direction === 'SELL')?.platform).toBe('ECO');

    const mockFetch: typeof fetch = async () =>
      new Response(
        JSON.stringify({
          choices: [{ message: { content: autoPayload } }],
        }),
        { status: 200 },
      );

    const extracted = await extractOrdersAutoFromScreenshot({
      imageBase64: 'ZmFrZQ==',
      config: {
        preset: 'LOCAL_PC',
        baseUrl: 'http://192.168.1.50:11434/v1/chat/completions',
        model: 'my-local-vlm',
      },
      apiKey: '',
      assets: mockAssets,
      dictionaryMap: mockDict,
      fetchImpl: mockFetch,
    });
    expect(extracted.rentals).toHaveLength(1);
    expect(extracted.trades).toHaveLength(2);
  });
});
