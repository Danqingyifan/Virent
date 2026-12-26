import {
  MAX_USD_CNY_RATE,
  MIN_USD_CNY_RATE,
} from '@/engine/finance/formatters';
import { logDiag } from '@/utils/diagLogger';

export interface LiveUsdCnyRateResult {
  rate: number;
  source: 'ER_API' | 'FRANKFURTER';
  fetchedAt: number;
}

const FX_TIMEOUT_MS = 8000;

interface FxProviderDef {
  source: 'ER_API' | 'FRANKFURTER';
  url: string;
  extractCny: (json: unknown) => number | null;
}

const FX_PROVIDERS: readonly FxProviderDef[] = [
  {
    source: 'ER_API',
    url: 'https://open.er-api.com/v6/latest/USD',
    extractCny: (json) => {
      if (!json || typeof json !== 'object') return null;
      const obj = json as { rates?: Record<string, unknown> };
      const val = Number(obj.rates?.CNY);
      return Number.isFinite(val) ? val : null;
    },
  },
  {
    source: 'FRANKFURTER',
    url: 'https://api.frankfurter.dev/v1/latest?base=USD&symbols=CNY',
    extractCny: (json) => {
      if (!json || typeof json !== 'object') return null;
      const obj = json as { rates?: Record<string, unknown> };
      const val = Number(obj.rates?.CNY);
      return Number.isFinite(val) ? val : null;
    },
  },
];

/**
 * Fetches the latest USD -> CNY reference exchange rate on explicit user request.
 * Uses free keyless public endpoints with automatic fallback and strict bounds validation.
 */
export async function fetchLiveUsdCnyRate(
  fetchImpl: typeof fetch = fetch,
): Promise<LiveUsdCnyRateResult> {
  const errors: string[] = [];

  for (const provider of FX_PROVIDERS) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FX_TIMEOUT_MS);
    try {
      const res = await fetchImpl(provider.url, {
        method: 'GET',
        headers: { Accept: 'application/json' },
        signal: controller.signal,
      });
      if (!res.ok) {
        errors.push(`${provider.source}: HTTP ${res.status}`);
        continue;
      }
      const json = (await res.json()) as unknown;
      const rawRate = provider.extractCny(json);
      if (
        rawRate === null ||
        !Number.isFinite(rawRate) ||
        rawRate < MIN_USD_CNY_RATE ||
        rawRate > MAX_USD_CNY_RATE
      ) {
        errors.push(`${provider.source}: invalid CNY rate`);
        continue;
      }
      const rate = Math.round(rawRate * 10000) / 10000;
      const fetchedAt = Math.floor(Date.now() / 1000);
      logDiag(
        'INFO',
        'MARKET',
        `已获取最新 USD/CNY 参考汇率: 1 USD = ${rate.toFixed(4)} CNY (${provider.source})`,
      );
      return { rate, source: provider.source, fetchedAt };
    } catch (err) {
      const msg = controller.signal.aborted
        ? 'timeout'
        : err instanceof Error
          ? err.message
          : String(err);
      errors.push(`${provider.source}: ${msg}`);
    } finally {
      clearTimeout(timer);
    }
  }

  const summary = errors.join(' · ') || 'unknown error';
  logDiag('WARN', 'MARKET', `刷新 USD/CNY 汇率失败: ${summary}`);
  throw new Error('刷新汇率失败，请检查网络连接或手动输入参考汇率');
}
