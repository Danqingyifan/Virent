import React, { useCallback, useEffect, useState } from 'react';
import { Image, Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import {
  AssetComputedMetrics,
  AssetPositionMetrics,
  AssetRecord,
  getAssetHoldingPurpose,
  ItemDictionaryRecord,
} from '@/types/domain';
import { formatCents, formatPercent } from '@/engine/finance';
import { useTheme, useThemedStyles } from '@/theme/ThemeProvider';
import {
  formatCountdown,
  PLATFORM_META,
  RADIUS,
  SETTLED_META,
  SPACING,
  type StatusMetaMap,
  type ThemeColors,
} from '@/theme/tokens';
import { assetCardMessages as copy } from '@/i18n/messages/assetCard';
import { useTranslation } from '@/i18n/useTranslation';
import { itemDisplayName } from '@/i18n/itemName';
import { getValveThumbnail, peekValveThumbnail } from '@/adapters/steam/valveCatalog';
import { isValveIconUrl } from '@/adapters/steam/valveCatalogNames';

export type AssetCardMetricMode = 'ROI' | 'COMPREHENSIVE' | 'RENTAL';

interface AssetCardProps {
  asset: AssetRecord;
  dict?: ItemDictionaryRecord;
  metrics: AssetComputedMetrics;
  hasLiveQuote?: boolean;
  /** Optional stock-style merged position summary across identical items */
  position?: AssetPositionMetrics;
  /** When > 1, renders as a stacked identical-item card (e.g. Cases × 48) */
  stackCount?: number;
  stackTotalValueCents?: number;
  stackTotalCostCents?: number;
  stackTotalPnlCents?: number;
  nowSec: number;
  onPress?: () => void;
  onLongPress?: () => void;
  itemIndex?: number;
  onPressIndex?: (index: number) => void;
  onLongPressIndex?: (index: number) => void;
  selectionMode?: boolean;
  selected?: boolean;
  aprMode?: AssetCardMetricMode;
}

function resolvePurposeBadge(
  items: AssetRecord[],
  t: ReturnType<typeof useTranslation>['t'],
): { label: string; variant: 'RENTAL' | 'APPRECIATION' | 'MIXED' } {
  const appreciationCount = items.filter(
    (it) => getAssetHoldingPurpose(it) === 'APPRECIATION',
  ).length;
  if (appreciationCount === 0) {
    return { label: t(copy.purposeRental), variant: 'RENTAL' };
  }
  if (appreciationCount === items.length) {
    return { label: t(copy.purposeAppreciation), variant: 'APPRECIATION' };
  }
  return { label: t(copy.purposeMixedAppreciation), variant: 'MIXED' };
}

function formatPositionStatus(
  position: AssetPositionMetrics,
  t: ReturnType<typeof useTranslation>['t'],
  statusMeta: StatusMetaMap,
  colors: ThemeColors,
  options?: { omitSingleBucketCount?: boolean },
): { label: string; bg: string; color: string } {
  const buckets: {
    status: 'RENTING' | 'COOLDOWN' | 'IN_INVENTORY' | 'SETTLED';
    count: number;
    short: string;
  }[] = (
    [
      {
        status: 'RENTING',
        count: position.rentingCount,
        short: t(copy.statusMixRenting, position.rentingCount),
      },
      {
        status: 'COOLDOWN',
        count: position.cooldownCount,
        short: t(copy.statusMixCooldown, position.cooldownCount),
      },
      {
        status: 'IN_INVENTORY',
        count: position.availableCount,
        short: t(copy.statusMixAvailable, position.availableCount),
      },
      {
        status: 'SETTLED',
        count: position.settledCount,
        short: t(copy.statusMixSettled, position.settledCount),
      },
    ] as const
  ).filter((b) => b.count > 0);

  if (buckets.length === 1) {
    const meta = statusMeta[buckets[0].status];
    return {
      label: options?.omitSingleBucketCount
        ? t(meta.label)
        : t(copy.statusAllLabel, t(meta.label), position.quantity),
      bg: meta.bg,
      color: meta.color,
    };
  }

  return {
    label: buckets.map((b) => b.short).join(' · '),
    bg: colors.accentSoft,
    color: colors.accent,
  };
}

export const AssetCard = React.memo(function AssetCard({
  asset,
  dict,
  metrics,
  hasLiveQuote = true,
  position,
  stackCount = 1,
  stackTotalValueCents,
  stackTotalCostCents,
  stackTotalPnlCents,
  nowSec,
  onPress,
  onLongPress,
  itemIndex,
  onPressIndex,
  onLongPressIndex,
  selectionMode = false,
  selected = false,
  aprMode = 'ROI',
}: AssetCardProps) {
  const { colors: COLORS, statusMeta } = useTheme();
  const styles = useThemedStyles(createStyles);
  const { language, t } = useTranslation();
  const handlePress = useCallback(() => {
    if (onPressIndex && itemIndex !== undefined) {
      onPressIndex(itemIndex);
      return;
    }
    onPress?.();
  }, [itemIndex, onPress, onPressIndex]);
  const handleLongPress = useCallback(() => {
    if (onLongPressIndex && itemIndex !== undefined) {
      onLongPressIndex(itemIndex);
      return;
    }
    onLongPress?.();
  }, [itemIndex, onLongPress, onLongPressIndex]);
  const statusInfo = statusMeta[asset.status];
  const platformInfo = asset.purchasePlatform
    ? PLATFORM_META[asset.purchasePlatform]
    : null;

  const effectiveCount = position?.quantity ?? stackCount;
  const isStacked = effectiveCount > 1;
  const posStatus =
    position && isStacked
      ? formatPositionStatus(position, t, statusMeta, COLORS, {
          omitSingleBucketCount: true,
        })
      : null;
  const purposeBadge = resolvePurposeBadge(position?.items ?? [asset], t);

  let statusRightText = '';
  if (!isStacked) {
    if (asset.status === 'RENTING' && metrics.activeRental) {
      statusRightText = formatCountdown(metrics.activeRental.expectedEndTime, nowSec, t);
    } else if (asset.status === 'COOLDOWN' && asset.cooldownUntil) {
      statusRightText = formatCountdown(asset.cooldownUntil, nowSec, t);
    } else if (asset.status === 'SETTLED' && asset.settledType) {
      statusRightText = t(SETTLED_META[asset.settledType]);
    }
  }

  const displayCostCents = position
    ? position.totalCostCents
    : isStacked
      ? (stackTotalCostCents ?? asset.purchaseCostCents * effectiveCount)
      : asset.purchaseCostCents;
  const displayValueCents = position
    ? position.totalValueCents
    : isStacked
      ? (stackTotalValueCents ?? metrics.effectiveValueCents * effectiveCount)
      : metrics.effectiveValueCents;
  const isUnlinked = position
    ? isStacked
      ? position.costedCount === 0
      : asset.costSource === 'UNLINKED' || asset.purchaseCostCents <= 0
    : !isStacked &&
      (asset.costSource === 'UNLINKED' || asset.purchaseCostCents <= 0);
  const principalPnl = position
    ? (position.totalPrincipalPnlCents ?? 0)
    : isStacked
      ? (stackTotalPnlCents ?? 0)
      : (metrics.principalPnlCents ?? 0);
  const principalPnlRatio = position?.principalPnlRatio ?? null;
  const principalColor =
    principalPnl > 0
      ? COLORS.green
      : principalPnl < 0
        ? COLORS.red
        : COLORS.textSecondary;

  const displayTotalPnlCents = position
    ? position.totalPnlCents
    : isStacked
      ? (stackTotalPnlCents ?? null)
      : metrics.totalPnlCents;
  const displayTotalRoi =
    !isUnlinked && displayCostCents > 0 && displayTotalPnlCents !== null
      ? displayTotalPnlCents / displayCostCents
      : null;
  const displayRentalApr = position ? position.realizedRentalApr : metrics.realizedRentalApr;
  const displayComprehensiveApr = position
    ? position.comprehensiveApr
    : metrics.comprehensiveApr;
  const displayPrimaryMetric =
    aprMode === 'ROI'
      ? displayTotalRoi
      : aprMode === 'COMPREHENSIVE'
        ? displayComprehensiveApr
        : displayRentalApr;
  const displayNetRentCents = position
    ? position.totalNetRentCents
    : metrics.netRentEarnedCents;
  const displayIsShortSample = position
    ? position.isShortSample
    : metrics.isShortSample;
  const displayPaybackRatio = position ? position.paybackRatio : metrics.paybackRatio;
  const displayOccupancyRate = position
    ? position.occupancyRate
    : metrics.occupancyRate;
  const paybackPct = Math.min(100, Math.max(0, (displayPaybackRatio ?? 0) * 100));

  return (
    <Pressable
      onPress={handlePress}
      onLongPress={onLongPressIndex || onLongPress ? handleLongPress : undefined}
      delayLongPress={260}
      style={({ pressed }) => [
        styles.card,
        selectionMode && selected && styles.cardSelected,
        pressed && styles.cardPressed,
      ]}
    >
      {/* Top Row: Name + Status Badge */}
      <View style={styles.topRow}>
        {selectionMode ? (
          <View style={styles.listCheckWrap}>
            <Ionicons
              name={selected ? 'checkmark-circle' : 'ellipse-outline'}
              size={20}
              color={selected ? COLORS.accent : COLORS.textMuted}
            />
          </View>
        ) : null}
        <View style={styles.titleBlock}>
          <Text style={styles.name} numberOfLines={1}>
            {itemDisplayName(language, dict, asset.canonicalId)}
            {isStacked ? `  ×${effectiveCount}` : ''}
          </Text>
          <View style={styles.traitRow}>
            <Text
              style={[
                styles.traitChip,
                purposeBadge.variant === 'APPRECIATION'
                  ? styles.purposeAppreciationChip
                  : purposeBadge.variant === 'MIXED'
                    ? styles.purposeMixedChip
                    : styles.purposeRentalChip,
              ]}
            >
              {purposeBadge.label}
            </Text>
            {isStacked && position ? (
              <>
                {position.costedCount > 0 ? (
                  <Text style={styles.traitChip}>
                    {t(copy.avgCostChip, formatCents(position.avgCostCents))}
                  </Text>
                ) : null}
                <Text style={styles.traitChip}>
                  {t(copy.unitFloorChip, formatCents(position.avgValueCents))}
                </Text>
                {position.unlinkedCount > 0 ? (
                  <Text style={[styles.traitChip, { color: COLORS.amber }]}>
                    {t(copy.unlinkedCountChip, position.unlinkedCount)}
                  </Text>
                ) : null}
              </>
            ) : (
              <>
                {asset.paintWear !== null ? (
                  <Text style={styles.traitChip}>{t(copy.float, asset.paintWear.toFixed(4))}</Text>
                ) : null}
                {asset.paintSeed !== null ? (
                  <Text style={styles.traitChip}>#{asset.paintSeed}</Text>
                ) : null}
                {asset.phaseTag ? (
                  <Text style={[styles.traitChip, styles.phaseChip]}>
                    {asset.phaseTag}
                  </Text>
                ) : null}
                {platformInfo ? (
                  <Text style={[styles.traitChip, { color: platformInfo.color }]}>{t(copy.boughtOn, t(platformInfo.short))}</Text>
                ) : null}
              </>
            )}
          </View>
        </View>

        <View
          style={[
            styles.statusBadge,
            { backgroundColor: posStatus ? posStatus.bg : statusInfo.bg },
          ]}
        >
          <Text
            style={[
              styles.statusText,
              { color: posStatus ? posStatus.color : statusInfo.color },
            ]}
            numberOfLines={1}
          >
            {posStatus ? posStatus.label : t(statusInfo.label)}
            {!posStatus && statusRightText ? ` · ${statusRightText}` : ''}
          </Text>
        </View>
      </View>

      {/* Middle Row: Valuation & APR */}
      <View style={styles.metricsRow}>
        <View style={styles.metricCol}>
          <Text style={styles.metricLabel}>
            {asset.status === 'SETTLED' && !isStacked
              ? t(copy.closedValue)
              : isStacked && position && position.settledCount === position.quantity
                ? t(copy.closedValue)
                : hasLiveQuote
                  ? t(copy.liveValue)
                  : t(copy.noQuoteValue)}
          </Text>
          {isUnlinked ? (
            <View style={styles.unlinkedPill}>
              <Text style={styles.unlinkedText}>{t(copy.missingCost)}</Text>
            </View>
          ) : (
            <View style={styles.priceLine}>
              <Text style={styles.costText}>
                {formatCents(displayCostCents)}
              </Text>
              <Text style={styles.arrow}>→</Text>
              <Text style={styles.valText}>
                {formatCents(displayValueCents)}
              </Text>
            </View>
          )}
          {!isUnlinked ? (
            <Text style={[styles.pnlSub, { color: principalColor }]}>
              {t(copy.principalPnl, formatCents(principalPnl, { showSign: true }))}
              {isStacked && principalPnlRatio !== null
                ? ` (${formatPercent(principalPnlRatio, { showSign: true })})`
                : ''}
            </Text>
          ) : null}
        </View>

        <View style={styles.metricColRight}>
          <Text style={styles.metricLabel}>
            {aprMode === 'ROI'
              ? t(copy.totalRoi)
              : aprMode === 'COMPREHENSIVE'
                ? t(copy.comprehensiveApr)
                : t(copy.rentalApr)}
          </Text>
          <Text
            style={[
              styles.aprText,
              {
                color:
                  displayPrimaryMetric === null
                    ? COLORS.textMuted
                    : aprMode !== 'RENTAL'
                      ? displayPrimaryMetric >= 0
                        ? COLORS.green
                        : COLORS.red
                      : displayPrimaryMetric >= 0.15
                        ? COLORS.green
                        : displayPrimaryMetric >= 0.08
                          ? COLORS.accent
                          : COLORS.amber,
              },
            ]}
          >
            {aprMode !== 'RENTAL'
              ? formatPercent(displayPrimaryMetric, { showSign: true })
              : formatPercent(displayPrimaryMetric)}
          </Text>
          <Text style={styles.rentSub}>
            {aprMode === 'RENTAL'
              ? `${t(copy.roiShort, formatPercent(displayTotalRoi, { showSign: true }))} · `
              : `${t(copy.rentalAprShort, formatPercent(displayRentalApr))} · `}
            {t(copy.netRent)}
            {formatCents(displayNetRentCents)}
            {aprMode !== 'ROI' && displayIsShortSample ? t(copy.shortHolding) : ''}
          </Text>
        </View>
      </View>

      {/* Bottom Row: Payback progress bar */}
      <View style={styles.paybackRow}>
        <View style={styles.paybackHeader}>
          <Text style={styles.paybackLabel}>{t(copy.paybackStats, (displayOccupancyRate * 100).toFixed(0))}</Text>
          <Text style={styles.paybackPct}>
            {isUnlinked ? '--' : `${paybackPct.toFixed(1)}%`}
          </Text>
        </View>
        <View style={styles.progressTrack}>
          <View
            style={[
              styles.progressFill,
              {
                width: `${paybackPct}%`,
                backgroundColor:
                  paybackPct >= 100 ? COLORS.green : COLORS.accent,
              },
            ]}
          />
        </View>
      </View>
    </Pressable>
  );
});

const createStyles = (COLORS: ThemeColors, isDark: boolean) =>
  StyleSheet.create({
    card: {
      backgroundColor: COLORS.surface,
      borderRadius: RADIUS.lg,
      borderWidth: 1,
      borderColor: COLORS.border,
      padding: SPACING.lg,
      marginBottom: SPACING.md,
    },
    cardPressed: {
      borderColor: COLORS.borderActive,
      backgroundColor: COLORS.surfaceElevated,
    },
    cardSelected: {
      borderColor: COLORS.accent,
      backgroundColor: COLORS.accentSoft,
    },
    listCheckWrap: {
      paddingTop: 1,
      marginRight: 2,
    },
    gridCheckBadge: {
      position: 'absolute',
      top: 6,
      left: 6,
      width: 24,
      height: 24,
      borderRadius: 12,
      backgroundColor: isDark
        ? 'rgba(9, 9, 11, 0.76)'
        : 'rgba(255, 255, 255, 0.90)',
      borderWidth: isDark ? 0 : 1,
      borderColor: COLORS.border,
      alignItems: 'center',
      justifyContent: 'center',
      zIndex: 2,
    },
    topRow: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'flex-start',
      gap: SPACING.sm,
      marginBottom: SPACING.md,
    },
    titleBlock: {
      flex: 1,
    },
    name: {
      color: COLORS.textPrimary,
      fontSize: 15,
      fontWeight: '700',
      marginBottom: 4,
    },
    traitRow: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 6,
    },
    traitChip: {
      color: COLORS.textSecondary,
      fontSize: 11,
      backgroundColor: isDark ? COLORS.surfaceSoft : COLORS.surfaceElevated,
      paddingHorizontal: 6,
      paddingVertical: 2,
      borderRadius: 5,
      fontVariant: ['tabular-nums'],
    },
    phaseChip: {
      color: COLORS.purple,
    },
    purposeRentalChip: {
      color: COLORS.sky,
      backgroundColor: COLORS.skySoft,
      fontWeight: '700',
    },
    purposeAppreciationChip: {
      color: COLORS.amber,
      backgroundColor: COLORS.amberSoft,
      fontWeight: '700',
    },
    purposeMixedChip: {
      color: COLORS.purple,
      backgroundColor: COLORS.purpleSoft,
      fontWeight: '700',
    },
    statusBadge: {
      paddingHorizontal: 8,
      paddingVertical: 4,
      borderRadius: RADIUS.pill,
    },
    statusText: {
      fontSize: 11,
      fontWeight: '600',
    },
    metricsRow: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'flex-start',
      gap: SPACING.sm,
      marginBottom: SPACING.md,
    },
    metricCol: {
      flex: 1,
      minWidth: 0,
    },
    metricColRight: {
      alignItems: 'flex-end',
      flexShrink: 0,
    },
    metricLabel: {
      color: COLORS.textMuted,
      fontSize: 11,
      marginBottom: 3,
    },
    priceLine: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
    },
    costText: {
      color: COLORS.textSecondary,
      fontSize: 13,
      fontVariant: ['tabular-nums'],
    },
    arrow: {
      color: COLORS.textMuted,
      fontSize: 12,
    },
    valText: {
      color: COLORS.textPrimary,
      fontSize: 14,
      fontWeight: '700',
      fontVariant: ['tabular-nums'],
    },
    pnlSub: {
      fontSize: 11,
      marginTop: 2,
      fontVariant: ['tabular-nums'],
    },
    unlinkedPill: {
      alignSelf: 'flex-start',
      backgroundColor: COLORS.redSoft,
      paddingHorizontal: 8,
      paddingVertical: 3,
      borderRadius: 6,
      marginTop: 2,
    },
    unlinkedText: {
      color: COLORS.red,
      fontSize: 11,
      fontWeight: '600',
    },
    aprText: {
      fontSize: 18,
      fontWeight: '800',
      fontVariant: ['tabular-nums'],
    },
    rentSub: {
      color: COLORS.textSecondary,
      fontSize: 11,
      marginTop: 2,
      fontVariant: ['tabular-nums'],
    },
    paybackRow: {
      borderTopWidth: 1,
      borderTopColor: COLORS.border,
      paddingTop: SPACING.sm,
    },
    paybackHeader: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      marginBottom: 5,
    },
    paybackLabel: {
      color: COLORS.textMuted,
      fontSize: 11,
    },
    paybackPct: {
      color: COLORS.textSecondary,
      fontSize: 11,
      fontWeight: '600',
      fontVariant: ['tabular-nums'],
    },
    progressTrack: {
      height: 5,
      borderRadius: RADIUS.pill,
      backgroundColor: isDark ? COLORS.surfaceSoft : COLORS.surfaceElevated,
      overflow: 'hidden',
    },
    progressFill: {
      height: '100%',
      borderRadius: RADIUS.pill,
    },
    // 2-Column Trading-Platform Grid Card
    gridCard: {
      flex: 1,
      backgroundColor: COLORS.surface,
      borderRadius: RADIUS.md,
      borderWidth: 1,
      borderColor: COLORS.border,
      overflow: 'hidden',
    },
    gridStage: {
      height: 112,
      backgroundColor: COLORS.imageStage,
      alignItems: 'center',
      justifyContent: 'center',
      position: 'relative',
      paddingHorizontal: 8,
      paddingVertical: 10,
    },
    gridImg: {
      width: '92%',
      height: '88%',
    },
    gridImgPlaceholder: {
      alignItems: 'center',
      justifyContent: 'center',
      gap: 4,
    },
    gridPlaceholderText: {
      color: COLORS.textMuted,
      fontSize: 10,
    },
    gridStatusBadge: {
      position: 'absolute',
      top: 6,
      right: 6,
      maxWidth: '62%',
      paddingHorizontal: 6,
      paddingVertical: 2,
      borderRadius: 6,
    },
    gridStatusBadgeCompact: {
      maxWidth: '50%',
    },
    gridStatusText: {
      fontSize: 10,
      fontWeight: '700',
    },
    gridWearBadge: {
      position: 'absolute',
      bottom: 6,
      left: 6,
      maxWidth: '64%',
      paddingHorizontal: 6,
      paddingVertical: 2,
      borderRadius: 5,
      backgroundColor: isDark
        ? 'rgba(9, 9, 11, 0.78)'
        : 'rgba(255, 255, 255, 0.90)',
      borderWidth: isDark ? 0 : 0.5,
      borderColor: COLORS.border,
    },
    gridPurposeBadge: {
      position: 'absolute',
      bottom: 6,
      right: 6,
      paddingHorizontal: 5,
      paddingVertical: 2,
      borderRadius: 5,
      backgroundColor: COLORS.amberSoft,
      borderWidth: 1,
      borderColor: isDark
        ? 'rgba(245, 158, 11, 0.35)'
        : 'rgba(217, 119, 6, 0.32)',
    },
    gridPurposeRentalBadge: {
      backgroundColor: COLORS.skySoft,
      borderColor: isDark
        ? 'rgba(56, 189, 248, 0.35)'
        : 'rgba(2, 132, 199, 0.30)',
    },
    gridPurposeMixedBadge: {
      backgroundColor: COLORS.purpleSoft,
      borderColor: isDark
        ? 'rgba(161, 161, 170, 0.35)'
        : 'rgba(82, 82, 91, 0.25)',
    },
    gridPurposeText: {
      color: COLORS.amber,
      fontSize: 9.5,
      fontWeight: '700',
    },
    gridPurposeRentalText: {
      color: COLORS.sky,
    },
    gridPurposeMixedText: {
      color: COLORS.purple,
    },
    gridWearText: {
      color: COLORS.textSecondary,
      fontSize: 10,
      fontVariant: ['tabular-nums'],
    },
    gridBody: {
      flex: 1,
      justifyContent: 'space-between',
      padding: 10,
      gap: 6,
    },
    gridFooter: {
      gap: 4,
    },
    gridName: {
      color: COLORS.textPrimary,
      fontSize: 12,
      fontWeight: '600',
      lineHeight: 16,
      minHeight: 32,
    },
    gridPriceRow: {
      flexDirection: 'row',
      alignItems: 'baseline',
      justifyContent: 'space-between',
      gap: 6,
    },
    gridPriceMain: {
      color: COLORS.textPrimary,
      fontSize: 15,
      fontWeight: '700',
      fontVariant: ['tabular-nums'],
      flexShrink: 1,
    },
    gridNoQuoteTag: {
      color: COLORS.amber,
      fontSize: 10,
      fontWeight: '600',
      flexShrink: 0,
    },
    gridMetaRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 6,
    },
    gridMetaText: {
      color: COLORS.textMuted,
      fontSize: 10,
      fontVariant: ['tabular-nums'],
      flexShrink: 1,
    },
    gridPnlText: {
      color: COLORS.textMuted,
      fontSize: 10,
      fontVariant: ['tabular-nums'],
      flexShrink: 0,
    },
    gridAprText: {
      fontSize: 10.5,
      fontWeight: '700',
      fontVariant: ['tabular-nums'],
      flexShrink: 0,
    },
    gridStackBadge: {
      position: 'absolute',
      top: 6,
      left: 6,
      paddingHorizontal: 7,
      paddingVertical: 2,
      borderRadius: 6,
      backgroundColor: COLORS.accent,
    },
    gridStackBadgeText: {
      color: COLORS.accentText,
      fontSize: 11,
      fontWeight: '800',
      fontVariant: ['tabular-nums'],
    },
  });

export const AssetGridCard = React.memo(function AssetGridCard({
  asset,
  dict,
  metrics,
  hasLiveQuote = true,
  position,
  stackCount = 1,
  stackTotalValueCents,
  stackTotalCostCents,
  stackTotalPnlCents,
  nowSec,
  onPress,
  onLongPress,
  itemIndex,
  onPressIndex,
  onLongPressIndex,
  selectionMode = false,
  selected = false,
  aprMode = 'ROI',
}: AssetCardProps) {
  const { colors: COLORS, statusMeta } = useTheme();
  const styles = useThemedStyles(createStyles);
  const { language, t } = useTranslation();
  const handlePress = useCallback(() => {
    if (onPressIndex && itemIndex !== undefined) {
      onPressIndex(itemIndex);
      return;
    }
    onPress?.();
  }, [itemIndex, onPress, onPressIndex]);
  const handleLongPress = useCallback(() => {
    if (onLongPressIndex && itemIndex !== undefined) {
      onLongPressIndex(itemIndex);
      return;
    }
    onLongPress?.();
  }, [itemIndex, onLongPress, onLongPressIndex]);
  const catalogId = dict?.valvePresentation?.catalogId;
  const catalogImageId = dict?.valvePresentation?.imageId;
  const cachedUri =
    catalogId !== undefined && catalogImageId !== undefined
      ? peekValveThumbnail({ catalogId, imageId: catalogImageId })
      : undefined;
  const [catalogImage, setCatalogImage] = useState<
    { catalogId: string; imageId: number; uri: string } | undefined
  >(() =>
    cachedUri && catalogId !== undefined && catalogImageId !== undefined
      ? { catalogId, imageId: catalogImageId, uri: cachedUri }
      : undefined,
  );
  const [failedImage, setFailedImage] = useState<string>();
  useEffect(() => {
    if (catalogId === undefined || catalogImageId === undefined || cachedUri) return;
    let ignore = false;
    void getValveThumbnail({ catalogId, imageId: catalogImageId }).then((uri) => {
      if (uri && !ignore) setCatalogImage({ catalogId, imageId: catalogImageId, uri });
    }).catch(() => {});
    return () => { ignore = true; };
  }, [cachedUri, catalogId, catalogImageId]);

  const localImage =
    cachedUri ??
    (catalogImage?.catalogId === catalogId && catalogImage?.imageId === catalogImageId
      ? catalogImage?.uri
      : undefined);
  const imageUri = catalogId ? localImage : isValveIconUrl(dict?.iconUrl) ? dict.iconUrl : undefined;
  const statusInfo = statusMeta[asset.status];
  const effectiveCount = position?.quantity ?? stackCount;
  const isStacked = effectiveCount > 1;
  const posStatus =
    position && isStacked
      ? formatPositionStatus(position, t, statusMeta, COLORS, {
          omitSingleBucketCount: true,
        })
      : null;
  const gridPurposeBadge = resolvePurposeBadge(position?.items ?? [asset], t);
  const displayValueCents = position
    ? position.totalValueCents
    : isStacked
      ? (stackTotalValueCents ?? metrics.effectiveValueCents * effectiveCount)
      : metrics.effectiveValueCents;
  const displayCostCents = position
    ? position.totalCostCents
    : isStacked
      ? (stackTotalCostCents ?? asset.purchaseCostCents * effectiveCount)
      : asset.purchaseCostCents;
  const isUnlinked = position
    ? isStacked
      ? position.costedCount === 0
      : asset.costSource === 'UNLINKED' || asset.purchaseCostCents <= 0
    : !isStacked &&
      (asset.costSource === 'UNLINKED' || asset.purchaseCostCents <= 0);
  const principalPnl = position
    ? (position.totalPrincipalPnlCents ?? 0)
    : isStacked
      ? (stackTotalPnlCents ?? 0)
      : (metrics.principalPnlCents ?? 0);
  const displayTotalPnlCents = position
    ? position.totalPnlCents
    : isStacked
      ? (stackTotalPnlCents ?? null)
      : metrics.totalPnlCents;
  const displayTotalRoi =
    !isUnlinked && displayCostCents > 0 && displayTotalPnlCents !== null
      ? displayTotalPnlCents / displayCostCents
      : null;
  const displayRentalApr = position ? position.realizedRentalApr : metrics.realizedRentalApr;
  const displayComprehensiveApr = position
    ? position.comprehensiveApr
    : metrics.comprehensiveApr;
  const displayGridMetric =
    aprMode === 'ROI'
      ? displayTotalRoi
      : aprMode === 'COMPREHENSIVE'
        ? displayComprehensiveApr
        : displayRentalApr;
  const pnlColor =
    principalPnl > 0
      ? COLORS.green
      : principalPnl < 0
        ? COLORS.red
        : COLORS.textMuted;

  let shortStatus = t(statusInfo.label);
  if (!isStacked) {
    if (asset.status === 'RENTING' && metrics.activeRental) {
      shortStatus = formatCountdown(metrics.activeRental.expectedEndTime, nowSec, t);
    } else if (asset.status === 'COOLDOWN' && asset.cooldownUntil) {
      shortStatus = formatCountdown(asset.cooldownUntil, nowSec, t);
    }
  }

  return (
    <Pressable
      onPress={handlePress}
      onLongPress={onLongPressIndex || onLongPress ? handleLongPress : undefined}
      delayLongPress={260}
      style={({ pressed }) => [
        styles.gridCard,
        selectionMode && selected && styles.cardSelected,
        pressed && styles.cardPressed,
      ]}
    >
      <View style={styles.gridStage}>
        {imageUri && imageUri !== failedImage ? (
          <Image
            source={{ uri: imageUri }}
            style={styles.gridImg}
            resizeMode="contain"
            fadeDuration={0}
            onError={() => setFailedImage(imageUri)}
          />
        ) : (
          <View style={styles.gridImgPlaceholder}>
            <Ionicons name="cube-outline" size={28} color={COLORS.textMuted} />
            <Text style={styles.gridPlaceholderText}>{t(copy.missingImage)}</Text>
          </View>
        )}

        {selectionMode ? (
          <View style={styles.gridCheckBadge}>
            <Ionicons
              name={selected ? 'checkmark-circle' : 'ellipse-outline'}
              size={19}
              color={selected ? COLORS.accent : COLORS.textMuted}
            />
          </View>
        ) : null}

        {isStacked ? (
          <View
            style={[
              styles.gridStackBadge,
              selectionMode && { left: 34 },
            ]}
          >
            <Text style={styles.gridStackBadgeText}>×{effectiveCount}</Text>
          </View>
        ) : null}

        <View
          style={[
            styles.gridStatusBadge,
            selectionMode && isStacked && styles.gridStatusBadgeCompact,
            { backgroundColor: posStatus ? posStatus.bg : statusInfo.bg },
          ]}
        >
          <Text
            style={[
              styles.gridStatusText,
              { color: posStatus ? posStatus.color : statusInfo.color },
            ]}
            numberOfLines={1}
          >
            {posStatus ? posStatus.label : shortStatus}
          </Text>
        </View>

        <View style={styles.gridWearBadge}>
          <Text style={styles.gridWearText} numberOfLines={1}>
            {isStacked
              ? position && position.costedCount > 0
                ? t(copy.avgCost, formatCents(position.avgCostCents))
                : t(copy.unitPrice, formatCents(position?.avgValueCents ?? metrics.effectiveValueCents))
              : asset.paintWear !== null
                ? `${asset.paintWear.toFixed(4)}${asset.paintSeed !== null ? ` #${asset.paintSeed}` : ''}`
                : t(copy.noFloat)}
          </Text>
        </View>
        <View
          style={[
            styles.gridPurposeBadge,
            gridPurposeBadge.variant === 'RENTAL'
              ? styles.gridPurposeRentalBadge
              : gridPurposeBadge.variant === 'MIXED'
                ? styles.gridPurposeMixedBadge
                : null,
          ]}
        >
          <Text
            style={[
              styles.gridPurposeText,
              gridPurposeBadge.variant === 'RENTAL'
                ? styles.gridPurposeRentalText
                : gridPurposeBadge.variant === 'MIXED'
                  ? styles.gridPurposeMixedText
                  : null,
            ]}
          >
            {gridPurposeBadge.label}
          </Text>
        </View>
      </View>

      <View style={styles.gridBody}>
        <Text style={styles.gridName} numberOfLines={2}>
          {itemDisplayName(language, dict, asset.canonicalId)}
        </Text>

        <View style={styles.gridFooter}>
          <View style={styles.gridPriceRow}>
            <Text style={styles.gridPriceMain} numberOfLines={1}>
              {formatCents(displayValueCents)}
            </Text>
            {asset.status !== 'SETTLED' && !hasLiveQuote ? (
              <Text style={styles.gridNoQuoteTag} numberOfLines={1}>
                {t(copy.noQuote)}
              </Text>
            ) : !isUnlinked ? (
              <Text
                style={[styles.gridPnlText, { color: pnlColor }]}
                numberOfLines={1}
              >
                {formatCents(principalPnl, { showSign: true })}
              </Text>
            ) : null}
          </View>

          <View style={styles.gridMetaRow}>
            <Text style={styles.gridMetaText} numberOfLines={1}>
              {isUnlinked
                ? t(copy.missingPurchaseCost)
                : `${isStacked ? t(copy.totalCost) : t(copy.purchaseCost)} ${formatCents(displayCostCents)}`}
            </Text>
            <Text
              numberOfLines={1}
              style={[
                styles.gridAprText,
                {
                  color:
                    displayGridMetric === null
                      ? COLORS.textMuted
                      : aprMode !== 'RENTAL'
                        ? displayGridMetric >= 0
                          ? COLORS.green
                          : COLORS.red
                        : displayGridMetric >= 0.15
                          ? COLORS.green
                          : displayGridMetric >= 0.08
                            ? COLORS.accent
                            : COLORS.amber,
                },
              ]}
            >
              {aprMode === 'ROI'
                ? t(
                    copy.roiShort,
                    formatPercent(displayGridMetric, { showSign: true }),
                  )
                : aprMode === 'COMPREHENSIVE'
                  ? t(
                      copy.comprehensiveAprShort,
                      formatPercent(displayGridMetric, { showSign: true }),
                    )
                  : t(copy.rentalAprShort, formatPercent(displayGridMetric))}
            </Text>
          </View>
        </View>
      </View>
    </Pressable>
  );
});
