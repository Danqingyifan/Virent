import React, { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { HeroNavCurve } from '@/components/charts/HeroNavCurve';
import { formatCents, formatPercent } from '@/engine/finance';
import {
  NAV_RANGE_KEYS,
  type NavPeriodStats,
  type NavRangeKey,
} from '@/engine/navHistory';
import type { HistorySyncProgress } from '@/adapters/market/historySyncService';
import type { PortfolioSummary, ValuationMode } from '@/types/domain';
import { COLORS, RADIUS, SPACING } from '@/theme/tokens';
import { dashboardMessages as copy } from '@/i18n/messages/dashboard';
import { useTranslation } from '@/i18n/useTranslation';

interface HeroNavSectionProps {
  summary: PortfolioSummary;
  portfolioXirr: number | null;
  valuationMode: ValuationMode;
  onChangeValuationMode: (mode: ValuationMode) => void;
  navRange: NavRangeKey;
  onChangeNavRange: (range: NavRangeKey) => void;
  periodStats: NavPeriodStats;
  priceSourceBanner: { isLive: boolean; text: string };
  isEditingLayout: boolean;
  hasMarketApi: boolean;
  isSyncingHistory: boolean;
  historySyncProgress: HistorySyncProgress | null;
  onStartHistorySync: () => void;
  onStopHistorySync: () => void;
  onScrubActiveChange?: (active: boolean) => void;
}

export const HeroNavSection = React.memo(function HeroNavSection({
  summary,
  portfolioXirr,
  valuationMode,
  onChangeValuationMode,
  navRange,
  onChangeNavRange,
  periodStats,
  priceSourceBanner,
  isEditingLayout,
  hasMarketApi,
  isSyncingHistory,
  historySyncProgress,
  onStartHistorySync,
  onStopHistorySync,
  onScrubActiveChange,
}: HeroNavSectionProps) {
  const { t } = useTranslation();
  const [scrubIndex, setScrubIndex] = useState<number | null>(null);

  const scrubPoint =
    !isEditingLayout &&
    scrubIndex !== null &&
    scrubIndex >= 0 &&
    scrubIndex < periodStats.points.length
      ? periodStats.points[scrubIndex]
      : null;

  const baseNavCents =
    valuationMode === 'FLOOR'
      ? summary.navFloorCents
      : summary.navLiquidationCents;
  const displayNavCents = scrubPoint
    ? valuationMode === 'LIQUIDATION'
      ? scrubPoint.navLiquidationCents
      : scrubPoint.navFloorCents
    : baseNavCents;

  const formattedNav = formatCents(displayNavCents);
  const navDotIdx = formattedNav.lastIndexOf('.');
  const navIntPart = navDotIdx >= 0 ? formattedNav.slice(0, navDotIdx) : formattedNav;
  const navFracPart = navDotIdx >= 0 ? formattedNav.slice(navDotIdx) : '';

  const periodDeltaCents = scrubPoint
    ? displayNavCents - periodStats.startValueCents
    : periodStats.deltaCents;
  const periodDeltaPct = scrubPoint
    ? periodStats.startValueCents > 0
      ? (periodDeltaCents / periodStats.startValueCents) * 100
      : null
    : periodStats.deltaPct;
  const periodIsPositive = scrubPoint
    ? periodDeltaCents >= 0
    : periodStats.isPositive;
  const periodColor = periodIsPositive ? COLORS.green : COLORS.red;
  const periodSoftBg = periodIsPositive ? COLORS.greenSoft : COLORS.redSoft;
  const periodArrow = periodIsPositive ? '↑' : '↓';
  const periodPctStr =
    periodDeltaPct !== null
      ? ` ${periodDeltaPct >= 0 ? '+' : ''}${periodDeltaPct.toFixed(1)}%`
      : '';
  const periodRightLabel = scrubPoint ? scrubPoint.date : navRange;

  const baseOpenPnlCents =
    valuationMode === 'FLOOR'
      ? summary.totalComprehensivePnlCents
      : summary.totalComprehensiveLiquidationPnlCents;
  const scrubOpenPnlCents = scrubPoint
    ? valuationMode === 'LIQUIDATION'
      ? scrubPoint.openPnlLiquidationCents
      : scrubPoint.openPnlFloorCents
    : undefined;
  const displayOpenPnlCents = scrubPoint
    ? (scrubOpenPnlCents ??
        displayNavCents -
          scrubPoint.costBasisCents +
          (scrubPoint.cumNetRentCents ?? 0))
    : baseOpenPnlCents;
  const openPnlCost = scrubPoint ? scrubPoint.costBasisCents : summary.activeCostCents;
  const openPnlPct =
    openPnlCost > 0 ? (displayOpenPnlCents / openPnlCost) * 100 : null;
  const openPnlColor = displayOpenPnlCents >= 0 ? COLORS.green : COLORS.red;
  const openPnlArrow = displayOpenPnlCents >= 0 ? '↑' : '↓';
  const openPnlPctStr =
    openPnlPct !== null
      ? ` ${openPnlPct >= 0 ? '+' : ''}${openPnlPct.toFixed(1)}%`
      : '';

  const xirrColor = (portfolioXirr ?? 0) >= 0 ? COLORS.green : COLORS.red;

  const metricTiles = [
    {
      key: 'activeCost',
      label: t(copy.activeCost),
      value: formatCents(summary.activeCostCents),
      color: COLORS.textPrimary,
    },
    {
      key: 'cash',
      label: t(copy.platformCashShort),
      value: formatCents(summary.buckets.cashTotalCents),
      color: COLORS.textPrimary,
    },
    {
      key: 'netRent',
      label: t(copy.totalNetRent),
      value: formatCents(summary.cumNetRentCents, { showSign: true }),
      color: COLORS.green,
    },
    {
      key: 'xirr',
      label: 'XIRR',
      value: formatPercent(portfolioXirr, { showSign: true }),
      color: xirrColor,
    },
  ];

  return (
    <View style={styles.heroCard}>
      {/* Subtle top bar: price source + valuation mode */}
      <View style={styles.heroHeader}>
        <View style={styles.sourceWrap}>
          <View
            style={[
              styles.sourceDot,
              {
                backgroundColor: priceSourceBanner.isLive
                  ? COLORS.green
                  : COLORS.amber,
              },
            ]}
          />
          <Text style={styles.priceSourceText} numberOfLines={1}>
            {priceSourceBanner.text}
          </Text>
        </View>

        <View style={styles.modeToggle}>
          <Pressable
            onPress={() => {
              setScrubIndex(null);
              onChangeValuationMode('FLOOR');
            }}
            style={[
              styles.modeBtn,
              valuationMode === 'FLOOR' && styles.modeBtnActive,
            ]}
          >
            <Text
              style={[
                styles.modeText,
                valuationMode === 'FLOOR' && styles.modeTextActive,
              ]}
            >
              {t(copy.floor)}
            </Text>
          </Pressable>
          <Pressable
            onPress={() => {
              setScrubIndex(null);
              onChangeValuationMode('LIQUIDATION');
            }}
            style={[
              styles.modeBtn,
              valuationMode === 'LIQUIDATION' && styles.modeBtnActive,
            ]}
          >
            <Text
              style={[
                styles.modeText,
                valuationMode === 'LIQUIDATION' && styles.modeTextActive,
              ]}
            >
              {t(copy.liquidation)}
            </Text>
          </Pressable>
        </View>
      </View>

      {/* Centered Stock Events Market Value hero */}
      <View style={styles.heroCenter}>
        <Text style={styles.heroCaption}>{t(copy.marketValueLabel)}</Text>
        <Text style={styles.heroValue} numberOfLines={1}>
          {navIntPart}
          {navFracPart ? (
            <Text style={styles.heroValueFrac}>{navFracPart}</Text>
          ) : null}
        </Text>
        {periodStats.hasCurveData ? (
          <Text style={[styles.heroDelta, { color: periodColor }]}>
            {`${periodArrow} ${formatCents(Math.abs(periodDeltaCents))}${periodPctStr} · ${periodRightLabel}`}
          </Text>
        ) : null}
        <Text style={styles.heroOpenPnl}>
          {`${t(copy.openPnlLabel)} `}
          <Text style={{ color: openPnlColor, fontWeight: '600' }}>
            {`${openPnlArrow} ${formatCents(displayOpenPnlCents, {
              showSign: true,
            })}${openPnlPctStr}`}
          </Text>
        </Text>
      </View>

      {/* Real historical curve — hidden cleanly when no real K-line or multi-day snapshot exists */}
      {periodStats.hasCurveData ? (
        <>
          <HeroNavCurve
            points={periodStats.points}
            valuationMode={valuationMode}
            startValueCents={periodStats.startValueCents}
            accentColor={periodColor}
            fullBleed={!isEditingLayout}
            interactive={!isEditingLayout}
            scrubIndex={scrubPoint ? scrubIndex : null}
            onScrubIndexChange={setScrubIndex}
            onScrubActiveChange={onScrubActiveChange}
          />

          <View style={styles.rangeRow}>
            {NAV_RANGE_KEYS.map((key) => {
              const active = navRange === key;
              return (
                <Pressable
                  key={key}
                  onPress={() => {
                    setScrubIndex(null);
                    onChangeNavRange(key);
                  }}
                  style={[
                    styles.rangePill,
                    active && { backgroundColor: periodSoftBg },
                  ]}
                >
                  <Text
                    style={[
                      styles.rangePillText,
                      active && { color: periodColor, fontWeight: '700' },
                    ]}
                  >
                    {key}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </>
      ) : null}

      {isSyncingHistory ? (
        <View style={styles.historySyncBox}>
          <View style={styles.historySyncRow}>
            <Text style={styles.historySyncText} numberOfLines={1}>
              {t(
                copy.syncingHistoryLabel,
                historySyncProgress?.completed ?? 0,
                historySyncProgress?.total ?? 0,
              )}
              {historySyncProgress?.currentItemName
                ? ` · ${historySyncProgress.currentItemName}`
                : ''}
            </Text>
            <Pressable onPress={onStopHistorySync} hitSlop={8}>
              <Text style={styles.historyStopText}>
                {t(copy.stopHistorySyncBtn)}
              </Text>
            </Pressable>
          </View>
          <View style={styles.historyTrack}>
            <View
              style={[
                styles.historyFill,
                {
                  width: `${Math.min(
                    100,
                    Math.round(
                      ((historySyncProgress?.completed ?? 0) /
                        Math.max(1, historySyncProgress?.total ?? 1)) *
                        100,
                    ),
                  )}%`,
                },
              ]}
            />
          </View>
        </View>
      ) : !periodStats.hasCurveData && hasMarketApi ? (
        <Pressable
          style={styles.historySyncBtn}
          onPress={onStartHistorySync}
        >
          <Ionicons
            name="trending-up-outline"
            size={14}
            color={COLORS.textSecondary}
          />
          <Text style={styles.historySyncBtnText}>
            {t(copy.syncHistoryCurveBtn)}
          </Text>
        </Pressable>
      ) : null}

      {/* Horizontal scrollable bento metric strip anchored to current ledger totals */}
      <ScrollView
        horizontal
        nestedScrollEnabled
        scrollEnabled={!isEditingLayout}
        showsHorizontalScrollIndicator={false}
        style={!isEditingLayout ? styles.metricStripFullBleed : styles.metricStrip}
        contentContainerStyle={
          !isEditingLayout
            ? styles.metricStripContentFullBleed
            : styles.metricStripContentEditing
        }
      >
        {metricTiles.map((tile) => (
          <View key={tile.key} style={styles.metricTile}>
            <Text style={styles.tileLabel} numberOfLines={1}>
              {tile.label}
            </Text>
            <Text
              style={[styles.tileVal, { color: tile.color }]}
              numberOfLines={1}
            >
              {tile.value}
            </Text>
          </View>
        ))}
      </ScrollView>
    </View>
  );
});

const styles = StyleSheet.create({
  heroCard: {
    backgroundColor: 'transparent',
    paddingTop: 2,
    paddingBottom: 4,
    gap: 12,
  },
  heroHeader: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    alignItems: 'center',
    columnGap: 8,
    rowGap: 6,
  },
  sourceWrap: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 6 },
  sourceDot: { width: 6, height: 6, borderRadius: 3 },
  priceSourceText: { color: COLORS.textMuted, fontSize: 11, flexShrink: 1 },
  modeToggle: {
    flexDirection: 'row',
    flexShrink: 0,
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.sm,
    padding: 2,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  modeBtn: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: 6 },
  modeBtnActive: { backgroundColor: COLORS.accent },
  modeText: { color: COLORS.textMuted, fontSize: 11, fontWeight: '600' },
  modeTextActive: { color: '#09090B' },
  heroCenter: {
    alignItems: 'center',
    gap: 5,
    paddingTop: 6,
  },
  heroCaption: {
    color: COLORS.textMuted,
    fontSize: 10.5,
    fontWeight: '600',
    letterSpacing: 0.6,
  },
  heroValue: {
    color: COLORS.textPrimary,
    fontSize: 38,
    fontWeight: '800',
    letterSpacing: -1.0,
    fontVariant: ['tabular-nums'],
  },
  heroValueFrac: {
    color: COLORS.textSecondary,
    fontSize: 23,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  heroDelta: {
    fontSize: 13,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  heroOpenPnl: {
    color: COLORS.textSecondary,
    fontSize: 12,
    fontVariant: ['tabular-nums'],
  },
  rangeRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 4,
    marginTop: 2,
  },
  rangePill: {
    flex: 1,
    alignItems: 'center',
    paddingVertical: 6,
    borderRadius: RADIUS.sm,
  },
  rangePillText: {
    color: COLORS.textSecondary,
    fontSize: 11.5,
    fontWeight: '600',
  },
  historySyncBox: {
    gap: 6,
    paddingTop: 2,
  },
  historySyncRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  historySyncText: {
    flex: 1,
    color: COLORS.textSecondary,
    fontSize: 11,
    fontVariant: ['tabular-nums'],
  },
  historyStopText: {
    color: COLORS.amber,
    fontSize: 11,
    fontWeight: '600',
  },
  historyTrack: {
    height: 4,
    borderRadius: 2,
    backgroundColor: COLORS.surface,
    overflow: 'hidden',
  },
  historyFill: {
    height: '100%',
    borderRadius: 2,
    backgroundColor: COLORS.accent,
  },
  historySyncBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 8,
    borderRadius: RADIUS.sm,
    borderWidth: 1,
    borderColor: COLORS.border,
    backgroundColor: COLORS.surfaceSoft,
  },
  historySyncBtnText: {
    color: COLORS.textSecondary,
    fontSize: 12,
    fontWeight: '600',
  },
  metricStrip: {
    flexGrow: 0,
    marginTop: 4,
  },
  metricStripFullBleed: {
    flexGrow: 0,
    marginTop: 4,
    marginHorizontal: -SPACING.lg,
  },
  metricStripContentFullBleed: {
    paddingHorizontal: SPACING.lg,
    gap: 10,
  },
  metricStripContentEditing: {
    gap: 8,
  },
  metricTile: {
    minWidth: 126,
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: COLORS.border,
    paddingHorizontal: 14,
    paddingVertical: 12,
    justifyContent: 'space-between',
    gap: 6,
  },
  tileLabel: {
    color: COLORS.textMuted,
    fontSize: 11.5,
    fontWeight: '500',
  },
  tileVal: {
    color: COLORS.textPrimary,
    fontSize: 15,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
});
