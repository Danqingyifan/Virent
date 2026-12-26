import { waitForCsqaqRequestSlot } from '@/adapters/market/csqaq';
import type { ValuationPlatform } from '@/types/domain';

export interface HistoricalPricePoint {
  priceDate: string; // 'YYYY-MM-DD'
  sellFloorCents: number;
}

export interface IntradayPricePoint {
  timestampSec: number;
  sellFloorCents: number;
}

export interface HistoricalPriceFetchResult {
  provider: 'STEAMDT' | 'CSQAQ';
  points: HistoricalPricePoint[];
}

const STEAMDT_KLINE_URL = 'https://open.steamdt.com/open/cs2/item/v1/kline';
const CSQAQ_GOOD_ID_URL = 'https://api.csqaq.com/api/v1/info/get_good_id';
const CSQAQ_BATCH_PRICE_URL =
  'https://api.csqaq.com/api/v1/goods/getPriceByMarketHashName';
const CSQAQ_CHART_URL = 'https://api.csqaq.com/api/v1/info/chart';

const STEAMDT_INTERVAL_MS = 550; // ~110 req/min (API allows ~120 req/min)
const CSQAQ_INTERVAL_MS = 1100; // strictly ~1 req/sec
const CSQAQ_GOOD_ID_BATCH_SIZE = 50;
const DEFAULT_TIMEOUT_MS = 15000;

const steamDtNextSlot = new WeakMap<typeof fetch, number>();

async function waitForSlot(
  map: WeakMap<typeof fetch, number>,
  fetchImpl: typeof fetch,
  intervalMs: number,
): Promise<void> {
  const now = Date.now();
  const scheduled = Math.max(now, map.get(fetchImpl) ?? 0);
  map.set(fetchImpl, scheduled + intervalMs);
  const waitMs = scheduled - now;
  if (waitMs > 0) {
    await new Promise<void>((resolve) => setTimeout(resolve, waitMs));
  }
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
  } finally {
    clearTimeout(timer);
  }
}

function toPositiveCents(raw: unknown): number | null {
  if (raw === null || raw === undefined || raw === '') return null;
  const num = typeof raw === 'number' ? raw : Number(raw);
  if (!Number.isFinite(num) || num <= 0) return null;
  return Math.round(num * 100);
}

const CST_OFFSET_MS = 8 * 3600_000;

function formatCstDate(ms: number): string | null {
  const d = new Date(ms + CST_OFFSET_MS);
  if (Number.isNaN(d.getTime())) return null;
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function normalizeTimestampToSec(raw: unknown): number | null {
  if (raw === null || raw === undefined || raw === '') return null;
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) {
    return raw > 1e12 ? Math.floor(raw / 1000) : Math.floor(raw);
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    const numeric = Number(trimmed);
    if (Number.isFinite(numeric) && numeric > 0) {
      return numeric > 1e12 ? Math.floor(numeric / 1000) : Math.floor(numeric);
    }
    const parsed = Date.parse(trimmed);
    if (Number.isFinite(parsed) && parsed > 0) {
      return Math.floor(parsed / 1000);
    }
  }
  return null;
}

export function normalizeTimestampToDateKey(raw: unknown): string | null {
  if (raw === null || raw === undefined || raw === '') return null;
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (/^\d{4}-\d{2}-\d{2}/.test(trimmed)) {
      return trimmed.slice(0, 10);
    }
    const numeric = Number(trimmed);
    if (Number.isFinite(numeric) && numeric > 0) {
      const ms = numeric > 1e12 ? numeric : numeric * 1000;
      return formatCstDate(ms);
    }
    const parsed = Date.parse(trimmed);
    if (Number.isFinite(parsed)) {
      return formatCstDate(parsed);
    }
    return null;
  }
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) {
    const ms = raw > 1e12 ? raw : raw * 1000;
    return formatCstDate(ms);
  }
  return null;
}

function assertCsqaqBusinessOk(json: unknown, label: string): void {
  if (!json || typeof json !== 'object' || Array.isArray(json)) return;
  const rec = json as Record<string, unknown>;
  const code = rec.code;
  if (code !== undefined && code !== 200 && code !== '200' && code !== 0) {
    const msg = String(rec.msg ?? rec.message ?? `code=${String(code)}`);
    throw new Error(`${label} (code ${String(code)}): ${msg}`);
  }
}

function finalizePoints(
  byDate: Map<string, number>,
): HistoricalPricePoint[] {
  return Array.from(byDate.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([priceDate, sellFloorCents]) => ({ priceDate, sellFloorCents }));
}

export function parseSteamDtKlinePayload(rawJson: unknown): HistoricalPricePoint[] {
  if (!rawJson || typeof rawJson !== 'object') return [];
  const root = rawJson as Record<string, unknown>;
  if (root.success === false) return [];

  const data = root.data;
  const rows = Array.isArray(data)
    ? data
    : data && typeof data === 'object'
      ? ((data as Record<string, unknown>).list ??
          (data as Record<string, unknown>).kline ??
          (data as Record<string, unknown>).items)
      : null;

  if (!Array.isArray(rows)) return [];

  const byDate = new Map<string, number>();
  for (const row of rows) {
    if (Array.isArray(row)) {
      const dateKey = normalizeTimestampToDateKey(row[0]);
      // Verified SteamDT ECharts OHLC tuple: [ts, open, close, high, low]
      const priceRaw = row.length >= 3 ? row[2] : row.length === 2 ? row[1] : null;
      const cents = toPositiveCents(priceRaw);
      if (dateKey && cents !== null) {
        byDate.set(dateKey, cents);
      }
      continue;
    }

    if (row && typeof row === 'object') {
      const obj = row as Record<string, unknown>;
      const dateKey = normalizeTimestampToDateKey(
        obj.time ?? obj.timestamp ?? obj.date ?? obj.klineTime ?? obj.dt,
      );
      const cents = toPositiveCents(
        obj.close ??
          obj.closePrice ??
          obj.price ??
          obj.sellPrice ??
          obj.avgPrice ??
          obj.c,
      );
      if (dateKey && cents !== null) {
        byDate.set(dateKey, cents);
      }
    }
  }

  return finalizePoints(byDate);
}

export function parseSteamDtHourlyKlinePayload(
  rawJson: unknown,
): IntradayPricePoint[] {
  if (!rawJson || typeof rawJson !== 'object') return [];
  const root = rawJson as Record<string, unknown>;
  if (root.success === false) return [];

  const data = root.data;
  const rows = Array.isArray(data)
    ? data
    : data && typeof data === 'object'
      ? ((data as Record<string, unknown>).list ??
          (data as Record<string, unknown>).kline ??
          (data as Record<string, unknown>).items)
      : null;

  if (!Array.isArray(rows)) return [];

  const byTs = new Map<number, number>();
  for (const row of rows) {
    if (Array.isArray(row)) {
      const tsSec = normalizeTimestampToSec(row[0]);
      // Verified SteamDT ECharts OHLC tuple: [ts, open, close, high, low]
      const priceRaw = row.length >= 3 ? row[2] : row.length === 2 ? row[1] : null;
      const cents = toPositiveCents(priceRaw);
      if (tsSec !== null && cents !== null) {
        byTs.set(tsSec, cents);
      }
      continue;
    }

    if (row && typeof row === 'object') {
      const obj = row as Record<string, unknown>;
      const tsSec = normalizeTimestampToSec(
        obj.time ?? obj.timestamp ?? obj.date ?? obj.klineTime ?? obj.dt,
      );
      const cents = toPositiveCents(
        obj.close ??
          obj.closePrice ??
          obj.price ??
          obj.sellPrice ??
          obj.avgPrice ??
          obj.c,
      );
      if (tsSec !== null && cents !== null) {
        byTs.set(tsSec, cents);
      }
    }
  }

  return Array.from(byTs.entries())
    .sort(([a], [b]) => a - b)
    .map(([timestampSec, sellFloorCents]) => ({ timestampSec, sellFloorCents }));
}

function mapSteamDtPlatformParam(primaryPlatform: ValuationPlatform): string {
  if (primaryPlatform === 'UUYP') return 'YOUPIN';
  if (primaryPlatform === 'C5') return 'C5';
  return 'BUFF';
}

async function requestSteamDtKline(params: {
  apiKey: string;
  marketHashName: string;
  platform: string;
  type: 2 | 3;
  fetchImpl: typeof fetch;
  timeoutMs: number;
}): Promise<{ points: HistoricalPricePoint[]; errorMsg?: string }> {
  let attempts = 0;
  while (attempts < 2) {
    attempts += 1;
    await waitForSlot(steamDtNextSlot, params.fetchImpl, STEAMDT_INTERVAL_MS);
    const res = await fetchWithTimeout(
      params.fetchImpl,
      STEAMDT_KLINE_URL,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${params.apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          marketHashName: params.marketHashName,
          type: params.type,
          platform: params.platform,
          specialStyle: '',
        }),
      },
      params.timeoutMs,
    );
    if (!res.ok) {
      throw new Error(`SteamDT K线请求失败 (HTTP ${res.status})`);
    }
    const json = (await res.json()) as Record<string, unknown>;
    if (json && json.success === false) {
      // Cold-start transient permission init error observed on live SteamDT API
      if (Number(json.errorCode) === 4012 && attempts < 2) {
        await new Promise<void>((resolve) => setTimeout(resolve, 1000));
        continue;
      }
      return {
        points: [],
        errorMsg: String(json.errorMsg ?? json.errorCode ?? 'API error'),
      };
    }
    return { points: parseSteamDtKlinePayload(json) };
  }
  return { points: [] };
}

function mergeWeeklyAndDailyPoints(
  weeklyPoints: readonly HistoricalPricePoint[],
  dailyPoints: readonly HistoricalPricePoint[],
): HistoricalPricePoint[] {
  if (weeklyPoints.length === 0) return [...dailyPoints];
  if (dailyPoints.length === 0) return [...weeklyPoints];

  const earliestDailyDate = dailyPoints[0].priceDate;
  const byDate = new Map<string, number>();

  // Backfill multi-year history strictly older than the daily K-line window
  for (let i = 0; i < weeklyPoints.length; i++) {
    const pt = weeklyPoints[i];
    if (pt.priceDate < earliestDailyDate) {
      byDate.set(pt.priceDate, pt.sellFloorCents);
    }
  }
  // Recent ~365d window stays 100% pure daily closes
  for (let i = 0; i < dailyPoints.length; i++) {
    const pt = dailyPoints[i];
    byDate.set(pt.priceDate, pt.sellFloorCents);
  }

  return finalizePoints(byDate);
}

async function requestSteamDtHourlyKline(params: {
  apiKey: string;
  marketHashName: string;
  platform: string;
  fetchImpl: typeof fetch;
  timeoutMs: number;
}): Promise<{ points: IntradayPricePoint[]; errorMsg?: string }> {
  let attempts = 0;
  while (attempts < 2) {
    attempts += 1;
    await waitForSlot(steamDtNextSlot, params.fetchImpl, STEAMDT_INTERVAL_MS);
    const res = await fetchWithTimeout(
      params.fetchImpl,
      STEAMDT_KLINE_URL,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${params.apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          marketHashName: params.marketHashName,
          type: 1,
          platform: params.platform,
          specialStyle: '',
        }),
      },
      params.timeoutMs,
    );
    if (!res.ok) {
      throw new Error(`SteamDT 分时K线请求失败 (HTTP ${res.status})`);
    }
    const json = (await res.json()) as Record<string, unknown>;
    if (json && json.success === false) {
      if (Number(json.errorCode) === 4012 && attempts < 2) {
        await new Promise<void>((resolve) => setTimeout(resolve, 1000));
        continue;
      }
      return {
        points: [],
        errorMsg: String(json.errorMsg ?? json.errorCode ?? 'API error'),
      };
    }
    return { points: parseSteamDtHourlyKlinePayload(json) };
  }
  return { points: [] };
}

export async function fetchSteamDtItemIntradayHistory(params: {
  apiKey: string;
  marketHashName: string;
  primaryPlatform: ValuationPlatform;
  nowSec?: number;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}): Promise<IntradayPricePoint[]> {
  const apiKey = params.apiKey.trim();
  if (!apiKey) return [];
  const fetchImpl = params.fetchImpl ?? fetch;
  const timeoutMs = params.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const nowSec = params.nowSec ?? Math.floor(Date.now() / 1000);
  const cutoffSec = nowSec - 48 * 3600;
  const primary = mapSteamDtPlatformParam(params.primaryPlatform);
  const candidates = primary === 'BUFF' ? ['BUFF', ''] : [primary, 'BUFF'];

  for (const platform of candidates) {
    const res = await requestSteamDtHourlyKline({
      apiKey,
      marketHashName: params.marketHashName,
      platform,
      fetchImpl,
      timeoutMs,
    });
    if (res.errorMsg) {
      if (platform === candidates[candidates.length - 1]) {
        throw new Error(`SteamDT 分时K线异常: ${res.errorMsg}`);
      }
      continue;
    }
    if (res.points.length > 0) {
      const recent = res.points.filter((p) => p.timestampSec >= cutoffSec);
      return recent.length > 0 ? recent : res.points.slice(-48);
    }
  }
  return [];
}

export async function fetchSteamDtItemHistory(params: {
  apiKey: string;
  marketHashName: string;
  primaryPlatform: ValuationPlatform;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}): Promise<HistoricalPricePoint[]> {
  const apiKey = params.apiKey.trim();
  if (!apiKey) return [];
  const fetchImpl = params.fetchImpl ?? fetch;
  const timeoutMs = params.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const primary = mapSteamDtPlatformParam(params.primaryPlatform);
  const candidates =
    primary === 'BUFF' ? ['BUFF', ''] : [primary, 'BUFF'];

  for (const platform of candidates) {
    const dailyRes = await requestSteamDtKline({
      apiKey,
      marketHashName: params.marketHashName,
      platform,
      type: 2,
      fetchImpl,
      timeoutMs,
    });
    if (dailyRes.errorMsg) {
      if (platform === candidates[candidates.length - 1]) {
        throw new Error(`SteamDT K线异常: ${dailyRes.errorMsg}`);
      }
      continue;
    }
    if (dailyRes.points.length > 0) {
      // Best-effort weekly K-line (type=3) to backfill 1–3+ year history before the ~365d daily window
      let weeklyPoints: HistoricalPricePoint[] = [];
      try {
        const weeklyRes = await requestSteamDtKline({
          apiKey,
          marketHashName: params.marketHashName,
          platform,
          type: 3,
          fetchImpl,
          timeoutMs,
        });
        weeklyPoints = weeklyRes.points;
      } catch {
        // Non-fatal: retain the daily ~365d series if weekly K-line fails
      }
      return mergeWeeklyAndDailyPoints(weeklyPoints, dailyRes.points);
    }
  }
  return [];
}

export function parseCsqaqChartPayload(rawJson: unknown): HistoricalPricePoint[] {
  if (!rawJson || typeof rawJson !== 'object') return [];
  const root = rawJson as Record<string, unknown>;
  const data = root.data as Record<string, unknown> | undefined;
  if (!data || typeof data !== 'object') return [];

  const byDate = new Map<string, number>();

  if (Array.isArray(data.timestamp) && Array.isArray(data.main_data)) {
    const len = Math.min(data.timestamp.length, data.main_data.length);
    for (let i = 0; i < len; i++) {
      const dateKey = normalizeTimestampToDateKey(data.timestamp[i]);
      const cents = toPositiveCents(data.main_data[i]);
      if (dateKey && cents !== null) {
        byDate.set(dateKey, cents);
      }
    }
    return finalizePoints(byDate);
  }

  if (Array.isArray(data.list)) {
    for (const row of data.list) {
      if (!row || typeof row !== 'object') continue;
      const obj = row as Record<string, unknown>;
      const dateKey = normalizeTimestampToDateKey(
        obj.timestamp ?? obj.time ?? obj.date,
      );
      const cents = toPositiveCents(
        obj.main_data ?? obj.sell_price ?? obj.price ?? obj.value,
      );
      if (dateKey && cents !== null) {
        byDate.set(dateKey, cents);
      }
    }
  }

  return finalizePoints(byDate);
}

function matchCsqaqGoodIdEntries(
  entries: unknown[],
  marketHashName: string,
): string | null {
  const target = marketHashName.trim().toLowerCase();
  let anyEntryHasHashName = false;
  let fallback: string | null = null;
  for (const entry of entries) {
    if (!entry || typeof entry !== 'object') continue;
    const obj = entry as Record<string, unknown>;
    const id = String(obj.good_id ?? obj.id ?? '').trim();
    if (!id || id === '0') continue;
    const entryHash = String(
      obj.market_hash_name ?? obj.marketHashName ?? '',
    )
      .trim()
      .toLowerCase();
    if (entryHash) {
      anyEntryHasHashName = true;
      if (entryHash === target) return id;
    } else if (!fallback) {
      fallback = id;
    }
  }
  // Avoid wrongly binding StatTrak™/Souvenir variants when market_hash_name is present
  return anyEntryHasHashName ? null : fallback;
}

function extractCsqaqGoodId(
  rawJson: unknown,
  marketHashName: string,
): string | null {
  if (!rawJson || typeof rawJson !== 'object') return null;
  const root = rawJson as Record<string, unknown>;
  const data = root.data;
  if (!data) return null;

  if (typeof data === 'string' || typeof data === 'number') {
    const s = String(data).trim();
    return s && s !== '0' ? s : null;
  }

  if (Array.isArray(data)) {
    return matchCsqaqGoodIdEntries(data, marketHashName);
  }

  if (typeof data === 'object') {
    const obj = data as Record<string, unknown>;
    const direct = obj.good_id ?? obj.id;
    if (direct !== undefined && direct !== null && String(direct).trim() !== '') {
      return matchCsqaqGoodIdEntries([obj], marketHashName);
    }
    if (Array.isArray(obj.list)) {
      return matchCsqaqGoodIdEntries(obj.list, marketHashName);
    }
    if (Array.isArray(obj.data)) {
      return matchCsqaqGoodIdEntries(obj.data, marketHashName);
    }
    if (obj.data && typeof obj.data === 'object') {
      // Verified CSQAQ shape: { data: { data: { "<id>": { id, market_hash_name } } } }
      const inner = obj.data as Record<string, unknown>;
      const innerId = inner.good_id ?? inner.id;
      if (innerId !== undefined && innerId !== null && String(innerId).trim() !== '') {
        return matchCsqaqGoodIdEntries([inner], marketHashName);
      }
      return matchCsqaqGoodIdEntries(Object.values(inner), marketHashName);
    }
  }

  return null;
}

/**
 * Batch pre-resolves CSQAQ goodIds via `/api/v1/goods/getPriceByMarketHashName`
 * (up to 50 exact marketHashNames per call) into `cache`.
 * Non-fatal: per-chunk failures fall back to `resolveCsqaqGoodId`.
 */
export async function prefetchCsqaqGoodIds(params: {
  apiToken: string;
  marketHashNames: string[];
  cache: Record<string, string>;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}): Promise<boolean> {
  const apiToken = params.apiToken.trim();
  if (!apiToken) return false;

  const missing = Array.from(
    new Set(
      params.marketHashNames
        .map((n) => n.trim())
        .filter((n) => n.length > 0 && !params.cache[n]),
    ),
  );
  if (missing.length === 0) return false;

  const fetchImpl = params.fetchImpl ?? fetch;
  const timeoutMs = params.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  let updated = false;

  for (let i = 0; i < missing.length; i += CSQAQ_GOOD_ID_BATCH_SIZE) {
    const chunk = missing.slice(i, i + CSQAQ_GOOD_ID_BATCH_SIZE);
    try {
      await waitForCsqaqRequestSlot(fetchImpl, CSQAQ_INTERVAL_MS);
      const res = await fetchWithTimeout(
        fetchImpl,
        CSQAQ_BATCH_PRICE_URL,
        {
          method: 'POST',
          headers: {
            ApiToken: apiToken,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ marketHashNameList: chunk }),
        },
        timeoutMs,
      );
      if (!res.ok) continue;
      const json = (await res.json()) as {
        code?: number;
        data?: { success?: Record<string, unknown> } | Record<string, unknown>;
      };
      if (!json || (json.code !== undefined && json.code !== 200)) continue;
      const data = json.data;
      if (!data || typeof data !== 'object' || Array.isArray(data)) continue;

      const maybeSuccess = (data as { success?: unknown }).success;
      const map =
        maybeSuccess && typeof maybeSuccess === 'object' && !Array.isArray(maybeSuccess)
          ? (maybeSuccess as Record<string, unknown>)
          : (data as Record<string, unknown>);

      for (const [key, rawRow] of Object.entries(map)) {
        if (!rawRow || typeof rawRow !== 'object' || Array.isArray(rawRow)) {
          continue;
        }
        const row = rawRow as Record<string, unknown>;
        const goodId = String(row.goodId ?? row.good_id ?? row.id ?? '').trim();
        const hash = String(
          row.marketHashName ?? row.market_hash_name ?? key,
        ).trim();
        if (goodId && goodId !== '0' && hash) {
          params.cache[hash] = goodId;
          updated = true;
        }
      }
    } catch {
      // Non-fatal prefetch; resolveCsqaqGoodId falls back to /api/v1/info/get_good_id
    }
  }

  return updated;
}

export async function resolveCsqaqGoodId(params: {
  apiToken: string;
  marketHashName: string;
  cache: Record<string, string>;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}): Promise<{ goodId: string | null; cacheUpdated: boolean }> {
  const cached = params.cache[params.marketHashName];
  if (cached) {
    return { goodId: cached, cacheUpdated: false };
  }

  const fetchImpl = params.fetchImpl ?? fetch;
  const timeoutMs = params.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  await waitForCsqaqRequestSlot(fetchImpl, CSQAQ_INTERVAL_MS);

  const res = await fetchWithTimeout(
    fetchImpl,
    CSQAQ_GOOD_ID_URL,
    {
      method: 'POST',
      headers: {
        ApiToken: params.apiToken.trim(),
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        page_index: 1,
        page_size: 10,
        search: params.marketHashName,
      }),
    },
    timeoutMs,
  );
  if (!res.ok) {
    throw new Error(`CSQAQ 商品ID查询失败 (HTTP ${res.status})`);
  }
  const json = (await res.json()) as unknown;
  assertCsqaqBusinessOk(json, 'CSQAQ 商品ID查询失败');
  const goodId = extractCsqaqGoodId(json, params.marketHashName);
  if (goodId) {
    params.cache[params.marketHashName] = goodId;
    return { goodId, cacheUpdated: true };
  }
  return { goodId: null, cacheUpdated: false };
}

export async function fetchCsqaqItemHistory(params: {
  apiToken: string;
  marketHashName: string;
  primaryPlatform: ValuationPlatform;
  goodIdCache: Record<string, string>;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}): Promise<{ points: HistoricalPricePoint[]; cacheUpdated: boolean }> {
  const apiToken = params.apiToken.trim();
  if (!apiToken) return { points: [], cacheUpdated: false };

  const { goodId, cacheUpdated } = await resolveCsqaqGoodId({
    apiToken,
    marketHashName: params.marketHashName,
    cache: params.goodIdCache,
    fetchImpl: params.fetchImpl,
    timeoutMs: params.timeoutMs,
  });
  if (!goodId) return { points: [], cacheUpdated };

  const fetchImpl = params.fetchImpl ?? fetch;
  const timeoutMs = params.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const platforms = params.primaryPlatform === 'UUYP' ? [2, 1] : [1];

  for (const platform of platforms) {
    await waitForCsqaqRequestSlot(fetchImpl, CSQAQ_INTERVAL_MS);
    const res = await fetchWithTimeout(
      fetchImpl,
      CSQAQ_CHART_URL,
      {
        method: 'POST',
        headers: {
          ApiToken: apiToken,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          good_id: String(goodId),
          key: 'sell_price',
          platform,
          period: '1095',
          style: 'all_style',
        }),
      },
      timeoutMs,
    );
    if (!res.ok) {
      throw new Error(`CSQAQ 历史图表请求失败 (HTTP ${res.status})`);
    }
    const json = (await res.json()) as unknown;
    assertCsqaqBusinessOk(json, 'CSQAQ 历史图表请求失败');
    const points = parseCsqaqChartPayload(json);
    if (points.length > 0) {
      return { points, cacheUpdated };
    }
  }

  return { points: [], cacheUpdated };
}
