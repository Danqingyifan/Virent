import {
  IMarketPriceProvider,
  ItemMarketPrice,
} from '@/adapters/market/provider';
import { PlatformPriceQuote, ValuationPlatform } from '@/types/domain';

const CSQAQ_BATCH_URL =
  'https://api.csqaq.com/api/v1/goods/getPriceByMarketHashName';
const CSQAQ_BIND_IP_URL = 'https://api.csqaq.com/api/v1/sys/bind_local_ip';
const MAX_BATCH_SIZE = 50;
const REQUEST_INTERVAL_MS = 1050;
const DEFAULT_TIMEOUT_MS = 15000;

const nextRequestByTransport = new WeakMap<typeof fetch, number>();

/**
 * Shared atomic CSQAQ request-slot reservation (used by both live prices and
 * historical K-line sync so concurrent requests respect the 1 req/sec limit).
 */
export async function waitForCsqaqRequestSlot(
  fetchImpl: typeof fetch,
  intervalMs: number = REQUEST_INTERVAL_MS,
): Promise<void> {
  const now = Date.now();
  const scheduled = Math.max(now, nextRequestByTransport.get(fetchImpl) ?? 0);
  nextRequestByTransport.set(fetchImpl, scheduled + intervalMs);
  const waitMs = scheduled - now;
  if (waitMs > 0) {
    await new Promise<void>((resolve) => setTimeout(resolve, waitMs));
  }
}

async function waitForRequestSlot(fetchImpl: typeof fetch): Promise<void> {
  await waitForCsqaqRequestSlot(fetchImpl, REQUEST_INTERVAL_MS);
}

interface CsqaqItemRow {
  marketHashName?: string;
  buffSellPrice?: number | string | null;
  buffBuyPrice?: number | string | null;
  yyypSellPrice?: number | string | null;
  yyypBuyPrice?: number | string | null;
  c5SellPrice?: number | string | null;
  c5BuyPrice?: number | string | null;
  steamSellPrice?: number | string | null;
  steamBuyPrice?: number | string | null;
  market_hash_name?: string;
  buff_sell_price?: number | string | null;
  buff_buy_price?: number | string | null;
  yyyp_sell_price?: number | string | null;
  yyyp_buy_price?: number | string | null;
  c5_sell_price?: number | string | null;
  c5_buy_price?: number | string | null;
  steam_sell_price?: number | string | null;
  steam_buy_price?: number | string | null;
}

interface CsqaqBatchResponse {
  code?: number;
  msg?: string;
  data?:
    | CsqaqItemRow[]
    | Record<string, CsqaqItemRow>
    | { success?: Record<string, CsqaqItemRow> };
}

export interface CSQAQProviderOptions {
  apiToken: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

function toPositiveCents(raw: number | string | null | undefined): number | null {
  if (raw === null || raw === undefined || raw === '') return null;
  const num = typeof raw === 'number' ? raw : Number(raw);
  if (!Number.isFinite(num) || num <= 0) return null;
  return Math.round(num * 100);
}

function extractCsqaqRows(
  data: CsqaqBatchResponse['data'],
): { marketHashName: string; row: CsqaqItemRow }[] {
  if (!data) return [];
  if (Array.isArray(data)) {
    return data.flatMap((row) => {
      const marketHashName = row?.marketHashName ?? row?.market_hash_name;
      return typeof marketHashName === 'string' && marketHashName
        ? [{ marketHashName, row }]
        : [];
    });
  }

  if (typeof data === 'object') {
    const maybeWrapped = (data as { success?: Record<string, CsqaqItemRow> })
      .success;
    const sourceMap =
      maybeWrapped && typeof maybeWrapped === 'object' && !Array.isArray(maybeWrapped)
        ? maybeWrapped
        : (data as Record<string, CsqaqItemRow>);

    return Object.entries(sourceMap)
      .filter(([, val]) => Boolean(val && typeof val === 'object' && !Array.isArray(val)))
      .map(([key, row]) => ({
        marketHashName: row.marketHashName || row.market_hash_name || key,
        row,
      }));
  }

  return [];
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
      throw new Error('CSQAQ 请求超时，请检查网络连接');
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

export type CsqaqBindIpResult =
  | { ok: true; ip: string | null }
  | { ok: false; reason: 'missingToken' | 'unauthorized' | 'rateLimited' | 'network' | 'rejected' };

function isIpv4(value: string): boolean {
  const octets = value.split('.');
  return octets.length === 4 && octets.every((octet) => /^\d{1,3}$/.test(octet) && Number(octet) <= 255);
}

function readBoundIp(data: unknown): string | null {
  if (typeof data !== 'string') return null;
  // The binding endpoint returns the address at the end of a status string.
  const ip = /(?:^|[:：]\s*)([0-9a-f.:]+)$/i.exec(data.trim())?.[1];
  if (!ip) return null;
  if (isIpv4(ip)) return ip;
  if (!ip.includes(':')) return null;

  const expandedIpv4 = ip.replace(/[\d.]+$/, (suffix) => isIpv4(suffix) ? '0:0' : suffix);
  const sides = expandedIpv4.split('::');
  const groups = sides.flatMap((side) => side ? side.split(':') : []);
  const validGroups = groups.every((group) => /^[0-9a-f]{1,4}$/i.test(group));
  const isIpv6 = validGroups && (sides.length === 1 ? groups.length === 8 : sides.length === 2 && groups.length < 8);
  return isIpv6 ? ip : null;
}

export async function bindCsqaqCurrentIp(
  apiToken: string,
  options: Pick<CSQAQProviderOptions, 'fetchImpl' | 'timeoutMs'> = {},
): Promise<CsqaqBindIpResult> {
  const token = apiToken.trim();
  if (!token) return { ok: false, reason: 'missingToken' };

  let response: Response;
  try {
    response = await fetchWithTimeout(
      options.fetchImpl ?? fetch,
      CSQAQ_BIND_IP_URL,
      { method: 'POST', headers: { ApiToken: token }, redirect: 'error' },
      options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
    );
  } catch {
    return { ok: false, reason: 'network' };
  }

  const payload = await response.json().catch(() => null) as { code?: number; data?: unknown } | null;
  if (response.status === 429 || payload?.code === 429) return { ok: false, reason: 'rateLimited' };
  const authCodes = [400, 401, 403];
  if (authCodes.includes(response.status) || authCodes.includes(payload?.code ?? 0)) {
    return { ok: false, reason: 'unauthorized' };
  }
  if (!response.ok || payload?.code !== 200) return { ok: false, reason: 'rejected' };

  const ip = readBoundIp(payload.data);
  return { ok: true, ip: ip === token ? null : ip };
}

export class CSQAQProvider implements IMarketPriceProvider {
  readonly providerName = 'CSQAQ' as const;
  private readonly apiToken: string;
  private readonly fetchImpl: typeof fetch;
  private readonly timeoutMs: number;

  constructor(options: CSQAQProviderOptions) {
    this.apiToken = options.apiToken.trim();
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  }

  async fetchBatchPrices(marketHashNames: string[]): Promise<ItemMarketPrice[]> {
    if (!this.apiToken) {
      throw new Error('尚未配置 CSQAQ ApiToken');
    }

    const uniqueNames = Array.from(
      new Set(marketHashNames.map((n) => n.trim()).filter(Boolean)),
    );
    if (uniqueNames.length === 0) return [];

    const nowSec = Math.floor(Date.now() / 1000);
    const results: ItemMarketPrice[] = [];

    for (let i = 0; i < uniqueNames.length; i += MAX_BATCH_SIZE) {
      const chunk = uniqueNames.slice(i, i + MAX_BATCH_SIZE);
      await waitForRequestSlot(this.fetchImpl);
      const res = await fetchWithTimeout(
        this.fetchImpl,
        CSQAQ_BATCH_URL,
        {
          method: 'POST',
          headers: {
            ApiToken: this.apiToken,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ marketHashNameList: chunk }),
        },
        this.timeoutMs,
      );

      if (res.status === 401 || res.status === 403) {
        throw new Error(
          'CSQAQ 接口拒绝访问，请检查 ApiToken 或在 CSQAQ 官网绑定当前公网 IP 白名单',
        );
      }
      if (res.status === 429) {
        throw new Error('CSQAQ 接口触发频率限制，请稍后再试');
      }
      if (!res.ok) {
        throw new Error(`CSQAQ 行情请求失败 (HTTP ${res.status})`);
      }

      const payload = (await res.json()) as CsqaqBatchResponse;
      if (payload.code !== undefined && payload.code !== 200) {
        const msg = payload.msg || `错误码 ${payload.code}`;
        if (/ip|白名单|whitelist/i.test(msg)) {
          throw new Error(
            `CSQAQ IP 白名单受限（${msg}），请先在 CSQAQ 官网绑定当前公网 IP`,
          );
        }
        throw new Error(`CSQAQ 返回异常: ${msg}`);
      }

      const entries = extractCsqaqRows(payload.data);
      for (const { marketHashName, row } of entries) {
        const quotes: Partial<Record<ValuationPlatform, PlatformPriceQuote>> = {};

        const buffSell = toPositiveCents(row.buffSellPrice ?? row.buff_sell_price);
        const buffBuy = toPositiveCents(row.buffBuyPrice ?? row.buff_buy_price);
        if (buffSell !== null || buffBuy !== null) {
          quotes.BUFF = {
            platform: 'BUFF',
            sellFloorCents: buffSell,
            buyBidCents: buffBuy,
            updatedAt: nowSec,
          };
        }

        const uuSell = toPositiveCents(row.yyypSellPrice ?? row.yyyp_sell_price);
        const uuBuy = toPositiveCents(row.yyypBuyPrice ?? row.yyyp_buy_price);
        if (uuSell !== null || uuBuy !== null) {
          quotes.UUYP = {
            platform: 'UUYP',
            sellFloorCents: uuSell,
            buyBidCents: uuBuy,
            updatedAt: nowSec,
          };
        }

        const c5Sell = toPositiveCents(row.c5SellPrice ?? row.c5_sell_price);
        const c5Buy = toPositiveCents(row.c5BuyPrice ?? row.c5_buy_price);
        if (c5Sell !== null || c5Buy !== null) {
          quotes.C5 = {
            platform: 'C5',
            sellFloorCents: c5Sell,
            buyBidCents: c5Buy,
            updatedAt: nowSec,
          };
        }

        if (Object.keys(quotes).length > 0) {
          results.push({
            canonicalId: marketHashName,
            marketHashName,
            quotes,
            fetchedAt: nowSec,
          });
        }
      }
    }

    return results;
  }

  async healthCheck(): Promise<boolean> {
    if (!this.apiToken) return false;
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
