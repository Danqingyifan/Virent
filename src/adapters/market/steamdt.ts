import {
  IMarketPriceProvider,
  ItemMarketPrice,
} from '@/adapters/market/provider';
import { PlatformPriceQuote, ValuationPlatform } from '@/types/domain';

const STEAMDT_BATCH_URL = 'https://open.steamdt.com/open/cs2/v1/price/batch';
const MAX_BATCH_SIZE = 100;
const BATCH_INTERVAL_MS = 60_000;
const DEFAULT_TIMEOUT_MS = 15000;

// The service creates providers per refresh. Share the request window across them.
const nextBatchByTransport = new WeakMap<typeof fetch, number>();

interface SteamDtPlatformEntry {
  platform?: string;
  platformItemId?: string;
  sellPrice?: number | string | null;
  biddingPrice?: number | string | null;
  updateTime?: number | string | null;
}

interface SteamDtItemEntry {
  marketHashName?: string;
  dataList?: SteamDtPlatformEntry[];
}

interface SteamDtBatchResponse {
  success?: boolean;
  errorCode?: number;
  errorMsg?: string;
  data?: SteamDtItemEntry[];
}

export interface SteamDTProviderOptions {
  apiKey: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

function mapSteamDtPlatform(raw?: string): ValuationPlatform | null {
  if (!raw) return null;
  const norm = raw.trim().toLowerCase();
  if (norm === 'buff' || norm === 'buff163') return 'BUFF';
  if (norm === 'youpin' || norm === 'uuyp' || norm === 'youpin898') return 'UUYP';
  if (norm === 'c5' || norm === 'c5game') return 'C5';
  return null;
}

function toPositiveCents(raw: number | string | null | undefined): number | null {
  if (raw === null || raw === undefined || raw === '') return null;
  const num = typeof raw === 'number' ? raw : Number(raw);
  if (!Number.isFinite(num) || num <= 0) return null;
  return Math.round(num * 100);
}

function normalizeTimestampSec(
  raw: number | string | null | undefined,
  fallbackSec: number,
): number {
  if (raw === null || raw === undefined || raw === '') return fallbackSec;
  const num = typeof raw === 'number' ? raw : Number(raw);
  if (!Number.isFinite(num) || num <= 0) return fallbackSec;
  return num > 1e12 ? Math.floor(num / 1000) : Math.floor(num);
}

async function fetchWithTimeout(
  fetchImpl: typeof fetch,
  url: string,
  init: RequestInit,
  timeoutMs: number,
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetchImpl(url, { ...init, signal: controller.signal });
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      throw new Error('SteamDT 请求超时，请检查网络连接');
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

export class SteamDTProvider implements IMarketPriceProvider {
  readonly providerName = 'STEAMDT' as const;
  private readonly apiKey: string;
  private readonly fetchImpl: typeof fetch;
  private readonly timeoutMs: number;

  constructor(options: SteamDTProviderOptions) {
    this.apiKey = options.apiKey.trim();
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  }

  async fetchBatchPrices(marketHashNames: string[]): Promise<ItemMarketPrice[]> {
    if (!this.apiKey) {
      throw new Error('尚未配置 SteamDT API Key');
    }

    const uniqueNames = Array.from(
      new Set(marketHashNames.map((n) => n.trim()).filter(Boolean)),
    );
    if (uniqueNames.length === 0) return [];

    const nowMs = Date.now();
    const nextBatch = nextBatchByTransport.get(this.fetchImpl) ?? 0;
    if (nowMs < nextBatch) {
      throw new Error(`SteamDT 批量行情频控，请 ${Math.ceil((nextBatch - nowMs) / 1000)} 秒后重试`);
    }

    const nowSec = Math.floor(nowMs / 1000);
    const results: ItemMarketPrice[] = [];
    const res = await fetchWithTimeout(
      this.fetchImpl,
      STEAMDT_BATCH_URL,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ marketHashNames: uniqueNames.slice(0, MAX_BATCH_SIZE) }),
      },
      this.timeoutMs,
    );

    if (res.status === 401 || res.status === 403) {
      throw new Error('SteamDT API Key 无效或已过期，请在设置页重新核对');
    }
    if (res.status === 429) {
      nextBatchByTransport.set(this.fetchImpl, Date.now() + BATCH_INTERVAL_MS);
      const retryAfter = res.headers?.get('Retry-After');
      const limitedAt = Date.now();
      const retryAt = retryAfter && /^\d+$/.test(retryAfter)
        ? limitedAt + Number(retryAfter) * 1000
        : Date.parse(retryAfter ?? '');
      nextBatchByTransport.set(this.fetchImpl, Math.max(
        limitedAt + BATCH_INTERVAL_MS,
        Number.isFinite(retryAt) ? retryAt : 0,
      ));
      throw new Error('SteamDT 接口触发频控（1次/分钟），请稍后再试');
    }
    if (!res.ok) {
      throw new Error(`SteamDT 行情请求失败 (HTTP ${res.status})`);
    }

    const payload = (await res.json()) as SteamDtBatchResponse;
    if (payload.success === false) {
      throw new Error(
        `SteamDT 返回异常: ${payload.errorMsg || `错误码 ${payload.errorCode ?? '未知'}`}`,
      );
    }

    const items = Array.isArray(payload.data) ? payload.data : [];
    for (const entry of items) {
      if (!entry.marketHashName) continue;
      const quotes: Partial<Record<ValuationPlatform, PlatformPriceQuote>> = {};

      for (const pEntry of entry.dataList ?? []) {
        const platform = mapSteamDtPlatform(pEntry.platform);
        if (!platform) continue;
        const sellFloorCents = toPositiveCents(pEntry.sellPrice);
        const buyBidCents = toPositiveCents(pEntry.biddingPrice);
        if (sellFloorCents === null && buyBidCents === null) continue;

        quotes[platform] = {
          platform,
          sellFloorCents,
          buyBidCents,
          updatedAt: normalizeTimestampSec(pEntry.updateTime, nowSec),
        };
      }

      if (Object.keys(quotes).length > 0) {
        results.push({
          canonicalId: entry.marketHashName,
          marketHashName: entry.marketHashName,
          quotes,
          fetchedAt: nowSec,
        });
      }
    }

    nextBatchByTransport.set(this.fetchImpl, Date.now() + BATCH_INTERVAL_MS);
    return results;
  }

  async healthCheck(): Promise<boolean> {
    if (!this.apiKey) return false;
    try {
      const items = await this.fetchBatchPrices([
        'AK-47 | Redline (Field-Tested)',
      ]);
      return items.length > 0;
    } catch {
      return false;
    }
  }
}
