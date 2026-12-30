import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Svg, { Rect, Text as SvgText } from 'react-native-svg';
import { MonthlyRentPoint } from '@/types/domain';
import { formatCents } from '@/engine/finance';
import { useTheme, useThemedStyles } from '@/theme/ThemeProvider';
import { SPACING, type ThemeColors } from '@/theme/tokens';
import { chartsMessages as copy } from '@/i18n/messages/charts';
import { useTranslation } from '@/i18n/useTranslation';

interface MonthlyRentChartProps {
  series: MonthlyRentPoint[];
}

const WIDTH = 310;
const HEIGHT = 156;
const BAR_TOP = 24;
const BAR_BOTTOM = 128;

export function MonthlyRentChart({ series }: MonthlyRentChartProps) {
  const { language, t } = useTranslation();
  const { colors: COLORS, isDark } = useTheme();
  const styles = useThemedStyles(createStyles);
  const monthFormatter = new Intl.DateTimeFormat(language, { month: 'short', timeZone: 'UTC' });
  const maxCents = Math.max(...series.map((s) => s.netRentCents), 100);
  const totalCents = series.reduce((sum, s) => sum + s.netRentCents, 0);

  return (
    <View style={styles.card}>
      <View style={styles.headerRow}>
        <Text style={styles.title}>{t(copy.monthlyRent)}</Text>
        <Text style={styles.totalLabel}>{t(copy.rentTotal, series.length, formatCents(totalCents))}</Text>
      </View>

      {series.length === 0 ? (
        <View style={styles.emptyBox}>
          <Text style={styles.emptyText}>{t(copy.noRentals)}</Text>
        </View>
      ) : (
        <Svg width="100%" height={HEIGHT} viewBox={`0 0 ${WIDTH} ${HEIGHT}`}>
          {series.map((item, idx) => {
            const slotW = WIDTH / series.length;
            const barW = Math.min(32, slotW * 0.52);
            const x = idx * slotW + (slotW - barW) / 2;
            const usableH = BAR_BOTTOM - BAR_TOP;
            const barH = Math.max(4, (item.netRentCents / maxCents) * usableH);
            const y = BAR_BOTTOM - barH;
            const barLabel = formatCents(item.netRentCents, {
              minimumFractionDigits: 0,
              maximumFractionDigits: 0,
            });

            return (
              <React.Fragment key={item.monthKey}>
                <Rect
                  x={x}
                  y={y}
                  width={barW}
                  height={barH}
                  rx={6}
                  fill={COLORS.green}
                  fillOpacity={isDark ? 0.85 : 0.9}
                />
                <SvgText
                  x={x + barW / 2}
                  y={y - 6}
                  fill={COLORS.textSecondary}
                  fontSize={10}
                  fontWeight="600"
                  textAnchor="middle"
                >
                  {barLabel}
                </SvgText>
                <SvgText
                  x={x + barW / 2}
                  y={HEIGHT - 10}
                  fill={COLORS.textMuted}
                  fontSize={11}
                  textAnchor="middle"
                >
                  {monthFormatter.format(new Date(item.monthKey + '-01T00:00:00Z'))}
                </SvgText>
              </React.Fragment>
            );
          })}
        </Svg>
      )}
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
      marginBottom: SPACING.sm,
    },
    title: {
      color: COLORS.textPrimary,
      fontSize: 17,
      fontWeight: '700',
      letterSpacing: -0.2,
    },
    totalLabel: {
      color: COLORS.green,
      fontSize: 12,
      fontWeight: '600',
      fontVariant: ['tabular-nums'],
    },
    emptyBox: {
      height: 120,
      alignItems: 'center',
      justifyContent: 'center',
    },
    emptyText: {
      color: COLORS.textMuted,
      fontSize: 13,
    },
  });
