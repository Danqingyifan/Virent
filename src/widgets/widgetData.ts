import { ensureDatabaseInitialized } from '@/db/client';
import { loadFullPortfolioState } from '@/db/repositories/portfolioRepo';
import type {
  ItemIntradayPricePoint,
  ItemPriceHistoryPoint,
} from '@/db/repositories/priceHistoryRepo';
import {
  computePortfolioSummary,
  DEFAULT_USD_CNY_RATE,
  formatCents,
} from '@/engine/finance';
import {
  buildHoldingMovers,
  sortHoldingMovers,
} from '@/engine/holdingsMovers';
import {
  buildPortfolioIntradayStats,
  buildPortfolioNavHistory,
  type NavRangeKey,
  selectNavHistoryRange,
} from '@/engine/navHistory';
import { loadDashboardNavRange } from '@/engine/dashboardWidgets';
import {
  type AssetRecord,
  type DisplayCurrency,
  type FeeConfig,
  type ItemDictionaryRecord,
  type PlatformAccountRecord,
  type PortfolioDailyNavRecord,
  type PortfolioSummary,
  type PriceSnapshotRecord,
  type RentalOrderRecord,
  type ValuationPlatform,
} from '@/types/domain';
import { translatorFor, type AppLanguage } from '@/i18n/language';
import { itemDisplayName } from '@/i18n/itemName';
import {
  DEFAULT_THEME_PREFERENCE,
  type ThemePreference,
} from '@/theme/themePreference';

export interface PreloadedWidgetSource {
  appLanguage: AppLanguage;
  themePreference?: ThemePreference;
  displayCurrency?: DisplayCurrency;
  usdCnyRate?: number;
  primaryValuationPlatform: ValuationPlatform;
  range?: NavRangeKey;
  dictionary: readonly ItemDictionaryRecord[];
  assets: readonly AssetRecord[];
  prices: Record<string, PriceSnapshotRecord>;
  accounts: readonly PlatformAccountRecord[];
  dailyNavs: readonly PortfolioDailyNavRecord[];
  itemPriceHistory: Record<string, readonly ItemPriceHistoryPoint[]>;
  itemIntradayPrices?: Record<string, readonly ItemIntradayPricePoint[]>;
  feeConfig: FeeConfig;
  summary: PortfolioSummary;
  nowSec: number;
}

export interface WidgetHoldingRow {
  id: string;
  title: string;
  subtitle: string;
  valueText: string;
  pnlText: string;
  isPositive: boolean;
  pnlTone: 'up' | 'down' | 'flat';
  pnlColor: '#22C55E' | '#EF4444' | '#71717A';
}

export interface WidgetPortfolioSnapshot {
  language: AppLanguage;
  themePreference: ThemePreference;
  headerLabel: string;
  periodLabel: string;
  navText: string;
  pnlLineText: string;
  isPositive: boolean;
  hasCurveData: boolean;
  updatedLabel: string;
  sparklineValues: number[];
  /** Optional normalized [0..1] X positions for 1D 00:00..24:00 proportional widget curve */
  sparklineXFractions?: number[];
  emptyHoldingsText: string;
  holdings: WidgetHoldingRow[];
}

function shortAssetTitle(name: string): string {
  // Strip parenthetical wear suffix for crisp widget display (e.g. "AK-47 | 火神 (略有磨损)" -> "AK-47 | 火神")
  return name.replace(/\s*[（(][^）)]+[）)]\s*$/, '').trim();
}

function formatWidgetRangeLabel(
  range: NavRangeKey,
  t: ReturnType<typeof translatorFor>,
): string {
  switch (range) {
    case '1D':
      return t(['今日', '1D']);
    case '1W':
      return t(['近7天', '1W']);
    case '1M':
      return t(['近30天', '1M']);
    case '3M':
      return t(['近3月', '3M']);
    case 'YTD':
      return t(['今年', 'YTD']);
    case '1Y':
      return t(['近1年', '1Y']);
    case 'MAX':
      return t(['全部', 'MAX']);
  }
}

export function buildWidgetSnapshotFromState(
  source: PreloadedWidgetSource,
): WidgetPortfolioSnapshot {
  const {
    appLanguage,
    themePreference = DEFAULT_THEME_PREFERENCE,
    displayCurrency = 'CNY',
    usdCnyRate = DEFAULT_USD_CNY_RATE,
    range = '1M',
    dictionary,
    assets,
    prices,
    accounts,
    dailyNavs,
    itemPriceHistory,
    itemIntradayPrices,
    summary,
    nowSec,
  } = source;
  const t = translatorFor(appLanguage);
  const dictMap = new Map(dictionary.map((d) => [d.canonicalId, d]));

  const navCents = summary.navFloorCents;

  // Selected period change & curve strictly from REAL intraday/daily data
  const periodStats =
    range === '1D'
      ? buildPortfolioIntradayStats({
          assets,
          quotesByCanonical: prices,
          accounts,
          dailyNavs,
          itemPriceHistory,
          itemIntradayPrices,
          nowSec,
          currentNavFloorCents: summary.navFloorCents,
          currentActiveCostCents: summary.activeCostCents,
          currentCashTotalCents: summary.buckets.cashTotalCents,
          currentCumNetRentCents: summary.cumNetRentCents,
          currentOpenPnlFloorCents: summary.totalComprehensivePnlCents,
        })
      : selectNavHistoryRange(
          buildPortfolioNavHistory({
            assets,
            quotesByCanonical: prices,
            accounts,
            dailyNavs,
            itemPriceHistory,
            nowSec,
            currentNavFloorCents: summary.navFloorCents,
            currentActiveCostCents: summary.activeCostCents,
            currentCashTotalCents: summary.buckets.cashTotalCents,
            currentCumNetRentCents: summary.cumNetRentCents,
          }),
          range,
          nowSec,
        );
  const hasCurveData = periodStats.hasCurveData;
  const openPnlCents = summary.totalComprehensivePnlCents;
  const openPnlPct =
    summary.activeCostCents > 0
      ? (openPnlCents / summary.activeCostCents) * 100
      : null;
  const displayDeltaCents = hasCurveData ? periodStats.deltaCents : openPnlCents;
  const displayDeltaPct = hasCurveData ? periodStats.deltaPct : openPnlPct;
  const isPositive = displayDeltaCents >= 0;
  const arrow = isPositive ? '↑' : '↓';
  const pctStr =
    displayDeltaPct !== null
      ? ` ${displayDeltaPct >= 0 ? '+' : ''}${displayDeltaPct.toFixed(1)}%`
      : '';

  const sparklineValues = hasCurveData
    ? periodStats.points.map((n) => n.navFloorCents)
    : [];
  const sparklineXFractions =
    hasCurveData &&
    range === '1D' &&
    periodStats.points.every((n) => typeof n.xFraction === 'number')
      ? periodStats.points.map((n) => n.xFraction as number)
      : undefined;

  // Top 60 holdings strictly using real K-line / intraday changes for the synced period
  const nameOf = (canonicalId: string) =>
    shortAssetTitle(
      itemDisplayName(appLanguage, dictMap.get(canonicalId), canonicalId),
    );
  const movers = sortHoldingMovers(
    buildHoldingMovers({
      assets,
      metricsByAssetId: summary.metricsByAssetId,
      itemPriceHistory,
      itemIntradayPrices,
      range,
      nowSec,
    }),
    'VALUE_DESC',
    nameOf,
  ).slice(0, 60);

  const fmtWidgetMoney = (
    cents: number,
    opts?: { showSign?: boolean },
  ) =>
    formatCents(cents, {
      ...opts,
      currency: displayCurrency,
      usdCnyRate,
      language: appLanguage,
    });

  const holdings: WidgetHoldingRow[] = movers.map((row) => {
    const hasDelta = row.deltaCents !== null;
    const positive = (row.deltaCents ?? 0) >= 0;
    const rowPctStr =
      row.deltaPct !== null
        ? ` ${row.deltaPct >= 0 ? '+' : ''}${row.deltaPct.toFixed(1)}%`
        : '';
    const pnlTone: WidgetHoldingRow['pnlTone'] = !hasDelta
      ? 'flat'
      : positive
        ? 'up'
        : 'down';
    return {
      id: row.canonicalId,
      title: nameOf(row.canonicalId),
      subtitle: `${row.count} · ${fmtWidgetMoney(row.unitValueCents)}`,
      valueText: fmtWidgetMoney(row.totalValueCents),
      pnlText: hasDelta
        ? `${fmtWidgetMoney(row.deltaCents ?? 0, { showSign: true })}${rowPctStr}`
        : '--',
      isPositive: positive,
      pnlTone,
      pnlColor: !hasDelta ? '#71717A' : positive ? '#22C55E' : '#EF4444',
    };
  });

  const dt = new Date(nowSec * 1000);
  const hh = String(dt.getHours()).padStart(2, '0');
  const mm = String(dt.getMinutes()).padStart(2, '0');

  return {
    language: appLanguage,
    themePreference,
    headerLabel: t(['总持仓', 'Holdings']),
    periodLabel: hasCurveData
      ? formatWidgetRangeLabel(range, t)
      : t(['综合盈亏', 'Open P/L']),
    navText: fmtWidgetMoney(navCents),
    pnlLineText: `${arrow} ${fmtWidgetMoney(Math.abs(displayDeltaCents))}${pctStr}`,
    isPositive,
    hasCurveData,
    updatedLabel: `${hh}:${mm}`,
    sparklineValues,
    sparklineXFractions,
    emptyHoldingsText: t([
      '暂无在持饰品，点击打开 Virent',
      'No holdings. Tap to open Virent.',
    ]),
    holdings,
  };
}

export function buildWidgetSnapshotFromDb(): WidgetPortfolioSnapshot {
  ensureDatabaseInitialized();
  const nowSec = Math.floor(Date.now() / 1000);
  const snap = loadFullPortfolioState();

  const rentalsByAsset: Record<string, RentalOrderRecord[]> = {};
  for (const r of snap.rentalOrders) {
    if (
      !r.assetId ||
      r.matchConfidence === 'IGNORED' ||
      r.matchConfidence === 'PENDING_CONFIRM'
    ) {
      continue;
    }
    if (!rentalsByAsset[r.assetId]) rentalsByAsset[r.assetId] = [];
    rentalsByAsset[r.assetId].push(r);
  }

  const realizedWithdrawFeeCents = snap.withdrawals.reduce(
    (sum, w) => sum + Math.max(0, w.feeCents),
    0,
  );

  const summary = computePortfolioSummary(
    snap.assets,
    rentalsByAsset,
    snap.prices,
    snap.accounts,
    snap.feeConfig,
    nowSec,
    snap.primaryValuationPlatform,
    realizedWithdrawFeeCents,
  );

  return buildWidgetSnapshotFromState({
    appLanguage: snap.appLanguage,
    themePreference: snap.themePreference,
    displayCurrency: snap.displayCurrency,
    usdCnyRate: snap.usdCnyRate,
    primaryValuationPlatform: snap.primaryValuationPlatform,
    range: loadDashboardNavRange(),
    dictionary: snap.dictionary,
    assets: snap.assets,
    prices: snap.prices,
    accounts: snap.accounts,
    dailyNavs: snap.dailyNavs,
    itemPriceHistory: snap.itemPriceHistory,
    itemIntradayPrices: snap.itemIntradayPrices,
    feeConfig: snap.feeConfig,
    summary,
    nowSec,
  });
}

export function buildSparklineSvg(
  values: number[],
  strokeColor: string,
  width = 300,
  height = 54,
  xFractions?: readonly number[],
): string {
  const safe = values.length >= 2 ? values : [1, 1];
  const min = Math.min(...safe);
  const max = Math.max(...safe);
  const range = max - min || 1;
  const scale = Math.max(1, height / 60);
  const strokeWidth = Number((2.2 * scale).toFixed(2));
  const padX = 0;
  const padTop = Math.round(6 * scale);
  const padBottom = Math.max(2, Math.round(strokeWidth * 0.6));
  const plotW = width - padX * 2;
  const plotH = Math.max(1, height - padTop - padBottom);
  const useFractions =
    Array.isArray(xFractions) && xFractions.length === safe.length;

  const coords = safe.map((v, i) => {
    const frac = useFractions
      ? Math.max(0, Math.min(1, xFractions[i]))
      : i / (safe.length - 1);
    const x = padX + frac * plotW;
    const y = padTop + plotH - ((v - min) / range) * plotH;
    return { x, y };
  });

  const points = coords.map((c) => `${c.x.toFixed(1)},${c.y.toFixed(1)}`);
  const firstX = useFractions ? coords[0].x.toFixed(1) : '0';
  const lastX = useFractions
    ? coords[coords.length - 1].x.toFixed(1)
    : String(width);
  const areaPoints = `${firstX},${height} ${points.join(' ')} ${lastX},${height}`;

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" preserveAspectRatio="none">`,
    `<defs>`,
    `<linearGradient id="sg" x1="0" y1="0" x2="0" y2="1">`,
    `<stop offset="0%" stop-color="${strokeColor}" stop-opacity="0.42" />`,
    `<stop offset="100%" stop-color="${strokeColor}" stop-opacity="0.03" />`,
    `</linearGradient>`,
    `</defs>`,
    `<polygon points="${areaPoints}" fill="url(#sg)" />`,
    `<polyline fill="none" stroke="${strokeColor}" stroke-width="${strokeWidth}" stroke-linecap="round" stroke-linejoin="round" points="${points.join(' ')}" />`,
    `</svg>`,
  ].join('');
}
