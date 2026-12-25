import type { AppLanguage } from '@/i18n/language';

export function formatCents(
  cents: number,
  options?: { showSign?: boolean; symbol?: string; compact?: boolean; language?: AppLanguage },
): string {
  const symbol = options?.symbol ?? '¥';
  const absYuan = Math.abs(cents) / 100;
  const sign =
    cents < 0 ? '-' : options?.showSign && cents > 0 ? '+' : '';

  if (options?.compact && absYuan >= 10000) {
    if (options.language === 'en') {
      return sign + symbol + absYuan.toLocaleString('en', { notation: 'compact', maximumFractionDigits: 2 });
    }
    return `${sign}${symbol}${(absYuan / 10000).toFixed(2)}万`;
  }

  return `${sign}${symbol}${absYuan.toLocaleString('zh-CN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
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
