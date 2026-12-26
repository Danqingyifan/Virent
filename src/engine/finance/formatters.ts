import type { AppLanguage } from '@/i18n/language';
import type { DisplayCurrency } from '@/types/domain';

export const DEFAULT_USD_CNY_RATE = 7.25;
export const MIN_USD_CNY_RATE = 1;
export const MAX_USD_CNY_RATE = 50;

let activeDisplayCurrency: DisplayCurrency = 'CNY';
let activeUsdCnyRate: number = DEFAULT_USD_CNY_RATE;

export function sanitizeDisplayCurrency(raw: unknown): DisplayCurrency {
  return raw === 'USD' ? 'USD' : 'CNY';
}

export function sanitizeUsdCnyRate(raw: unknown): number {
  const num = typeof raw === 'number' ? raw : Number(raw);
  if (!Number.isFinite(num) || num < MIN_USD_CNY_RATE || num > MAX_USD_CNY_RATE) {
    return DEFAULT_USD_CNY_RATE;
  }
  return Math.round(num * 10000) / 10000;
}

export function setActiveDisplayCurrency(
  currency: DisplayCurrency,
  usdCnyRate?: number,
): void {
  activeDisplayCurrency = sanitizeDisplayCurrency(currency);
  if (usdCnyRate !== undefined) {
    activeUsdCnyRate = sanitizeUsdCnyRate(usdCnyRate);
  }
}

export function getActiveDisplayCurrency(): {
  currency: DisplayCurrency;
  usdCnyRate: number;
} {
  return {
    currency: activeDisplayCurrency,
    usdCnyRate: activeUsdCnyRate,
  };
}

export function resetActiveDisplayCurrency(): void {
  activeDisplayCurrency = 'CNY';
  activeUsdCnyRate = DEFAULT_USD_CNY_RATE;
}

export function formatCents(
  cents: number,
  options?: {
    showSign?: boolean;
    symbol?: string;
    compact?: boolean;
    language?: AppLanguage;
    currency?: DisplayCurrency;
    usdCnyRate?: number;
    minimumFractionDigits?: number;
    maximumFractionDigits?: number;
  },
): string {
  const currency = options?.currency ?? activeDisplayCurrency;
  const rate = sanitizeUsdCnyRate(options?.usdCnyRate ?? activeUsdCnyRate);
  const symbol = options?.symbol ?? (currency === 'USD' ? '$' : '¥');
  const absMajor =
    currency === 'USD'
      ? Math.abs(cents) / 100 / rate
      : Math.abs(cents) / 100;
  const sign =
    cents < 0 ? '-' : options?.showSign && cents > 0 ? '+' : '';

  if (options?.compact && absMajor >= 10000) {
    if (currency === 'USD' || options.language === 'en') {
      return (
        sign +
        symbol +
        absMajor.toLocaleString('en-US', {
          notation: 'compact',
          maximumFractionDigits: 2,
        })
      );
    }
    return `${sign}${symbol}${(absMajor / 10000).toFixed(2)}万`;
  }

  const minDigits = options?.minimumFractionDigits ?? 2;
  const maxDigits = Math.max(minDigits, options?.maximumFractionDigits ?? 2);
  const locale = currency === 'USD' ? 'en-US' : 'zh-CN';

  return `${sign}${symbol}${absMajor.toLocaleString(locale, {
    minimumFractionDigits: minDigits,
    maximumFractionDigits: maxDigits,
  })}`;
}

export function formatPercent(
  ratio: number | null | undefined,
  options?: { showSign?: boolean; digits?: number },
): string {
  if (ratio === null || ratio === undefined || !Number.isFinite(ratio)) {
    return '--';
  }
  const digits = options?.digits ?? 1;
  const pct = ratio * 100;
  const sign = pct > 0 && options?.showSign ? '+' : '';
  return `${sign}${pct.toFixed(digits)}%`;
}

export function yuanToCents(yuanInput: string | number): number {
  if (typeof yuanInput === 'number') {
    if (!Number.isFinite(yuanInput)) return 0;
    return Math.round(yuanInput * 100);
  }
  const cleaned = yuanInput.replace(/[¥￥,\s]/g, '');
  const parsed = Number(cleaned);
  if (!Number.isFinite(parsed)) return 0;
  return Math.round(parsed * 100);
}
