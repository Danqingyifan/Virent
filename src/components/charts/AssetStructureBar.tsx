import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { PortfolioBucketBreakdown } from '@/types/domain';
import { formatCents } from '@/engine/finance';
import { useTheme, useThemedStyles } from '@/theme/ThemeProvider';
import { RADIUS, SPACING, type ThemeColors } from '@/theme/tokens';
import { chartsMessages as copy } from '@/i18n/messages/charts';
import { useTranslation } from '@/i18n/useTranslation';

interface AssetStructureBarProps {
  buckets: PortfolioBucketBreakdown;
}

export function AssetStructureBar({ buckets }: AssetStructureBarProps) {
  const { t } = useTranslation();
  const { colors: COLORS } = useTheme();
  const styles = useThemedStyles(createStyles);
  const total =
    buckets.cashTotalCents +
    buckets.inInventoryCents +
    buckets.rentingCents +
    buckets.cooldownCents;

  const segments = [
    {
      key: 'renting',
      label: t(copy.rented),
      cents: buckets.rentingCents,
      color: COLORS.green,
    },
    {
      key: 'cooldown',
      label: t(copy.cooldown),
      cents: buckets.cooldownCents,
      color: COLORS.amber,
    },
    {
      key: 'inventory',
      label: t(copy.available),
      cents: buckets.inInventoryCents,
      color: COLORS.purple,
    },
    {
      key: 'cash',
      label: t(copy.cash),
      cents: buckets.cashTotalCents,
      color: COLORS.accent,
    },
  ];

  return (
    <View style={styles.card}>
      <View style={styles.headerRow}>
        <Text style={styles.title}>{t(copy.allocation)}</Text>
        <Text style={styles.subText}>{t(copy.activeCount, buckets.activeCount)}</Text>
      </View>

      <View style={styles.barTrack}>
        {total > 0 ? (
          segments.map((seg) => {
            if (seg.cents <= 0) return null;
            const pct = (seg.cents / total) * 100;
            return (
              <View
                key={seg.key}
                style={[
                  styles.barSegment,
                  { flex: Math.max(pct, 2), backgroundColor: seg.color },
                ]}
              />
            );
          })
        ) : (
          <View style={[styles.barSegment, { flex: 1, backgroundColor: COLORS.border }]} />
        )}
      </View>

      <View style={styles.legendGrid}>
        {segments.map((seg) => {
          const pct = total > 0 ? (seg.cents / total) * 100 : 0;
          return (
            <View key={seg.key} style={styles.legendItem}>
              <View style={styles.legendTop}>
                <View style={[styles.dot, { backgroundColor: seg.color }]} />
                <Text style={styles.legendLabel}>{seg.label}</Text>
                <Text style={styles.legendPct}>{pct.toFixed(1)}%</Text>
              </View>
              <Text style={styles.legendAmount}>
                {formatCents(seg.cents, { compact: false })}
              </Text>
            </View>
          );
        })}
      </View>
    </View>
  );
}

const createStyles = (COLORS: ThemeColors) =>
  StyleSheet.create({
    card: {
      backgroundColor: 'transparent',
    },
    headerRow: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      marginBottom: SPACING.md,
    },
    title: {
      color: COLORS.textPrimary,
      fontSize: 17,
      fontWeight: '700',
      letterSpacing: -0.2,
    },
    subText: {
      color: COLORS.textSecondary,
      fontSize: 12,
    },
    barTrack: {
      height: 10,
      borderRadius: RADIUS.pill,
      overflow: 'hidden',
      flexDirection: 'row',
      backgroundColor: COLORS.surface,
      marginBottom: SPACING.lg,
      gap: 2,
    },
    barSegment: {
      height: '100%',
    },
    legendGrid: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: SPACING.md,
    },
    legendItem: {
      width: '46%',
    },
    legendTop: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      marginBottom: 2,
    },
    dot: {
      width: 8,
      height: 8,
      borderRadius: 4,
    },
    legendLabel: {
      color: COLORS.textSecondary,
      fontSize: 12,
    },
    legendPct: {
      color: COLORS.textMuted,
      fontSize: 11,
      marginLeft: 'auto',
    },
    legendAmount: {
      color: COLORS.textPrimary,
      fontSize: 14,
      fontWeight: '600',
      fontVariant: ['tabular-nums'],
      paddingLeft: 14,
    },
  });
