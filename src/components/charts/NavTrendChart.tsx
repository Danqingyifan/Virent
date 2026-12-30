import React, { useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Svg, {
  Defs,
  Line,
  LinearGradient,
  Path,
  Stop,
} from 'react-native-svg';
import {
  NAV_RANGE_KEYS,
  type NavHistoryPoint,
  type NavRangeKey,
  selectNavHistoryRange,
} from '@/engine/navHistory';
import { PortfolioDailyNavRecord } from '@/types/domain';
import { formatCents } from '@/engine/finance';
import { useTheme, useThemedStyles } from '@/theme/ThemeProvider';
import { RADIUS, SPACING, type ThemeColors } from '@/theme/tokens';
import { chartsMessages as copy } from '@/i18n/messages/charts';
import { useTranslation } from '@/i18n/useTranslation';

interface NavTrendChartProps {
  data: PortfolioDailyNavRecord[];
  history?: readonly NavHistoryPoint[];
  nowSec?: number;
}

const CHART_WIDTH = 310;
const CHART_HEIGHT = 148;
const PAD_TOP = 14;
const PAD_BOTTOM = 16;

const MULTI_DAY_RANGE_KEYS = NAV_RANGE_KEYS.filter((k) => k !== '1D');

export function NavTrendChart({
  data,
  history,
  nowSec,
}: NavTrendChartProps) {
  const { language, t } = useTranslation();
  const { colors: COLORS, isDark } = useTheme();
  const styles = useThemedStyles(createStyles);
  const [range, setRange] = useState<NavRangeKey>('1M');
  const [fallbackNowSec] = useState(() => Math.floor(Date.now() / 1000));

  const normalizedHistory = useMemo<NavHistoryPoint[]>(() => {
    if (history && history.length > 0) return [...history];
    return data.map((d) => ({
      date: d.snapshotDate,
      navFloorCents: d.navFloorCents,
      costBasisCents: d.totalCostCents,
      isRecordedSnapshot: true,
    }));
  }, [data, history]);

  const refNowSec = nowSec ?? fallbackNowSec;

  const periodStats = useMemo(
    () => selectNavHistoryRange(normalizedHistory, range, refNowSec),
    [normalizedHistory, range, refNowSec],
  );

  const sliced = periodStats.points;

  const { navPath, areaPath, costPath, minVal, maxVal, startLabel, endLabel } =
    useMemo(() => {
      if (sliced.length === 0) {
        return {
          navPath: '',
          areaPath: '',
          costPath: '',
          minVal: 0,
          maxVal: 0,
          startLabel: '',
          endLabel: '',
        };
      }

      const navValues = sliced.map((d) => d.navFloorCents);
      const costValues = sliced.map((d) => d.costBasisCents);
      const allValues = [...navValues, ...costValues];

      const rawMin = Math.min(...allValues);
      const rawMax = Math.max(...allValues);
      const span = Math.max(rawMax - rawMin, 50000);
      const minV = rawMin - span * 0.12;
      const maxV = rawMax + span * 0.12;

      const usableH = CHART_HEIGHT - PAD_TOP - PAD_BOTTOM;
      const toX = (idx: number) =>
        sliced.length === 1
          ? CHART_WIDTH / 2
          : (idx / (sliced.length - 1)) * CHART_WIDTH;
      const toY = (val: number) =>
        PAD_TOP + (1 - (val - minV) / (maxV - minV)) * usableH;

      const navCoords = navValues.map((v, i) => ({ x: toX(i), y: toY(v) }));
      const costCoords = costValues.map((v, i) => ({ x: toX(i), y: toY(v) }));

      const nPath = navCoords
        .map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`)
        .join(' ');
      const aPath =
        navCoords.length > 1
          ? `${nPath} L ${navCoords[navCoords.length - 1].x.toFixed(1)} ${CHART_HEIGHT - PAD_BOTTOM} L ${navCoords[0].x.toFixed(1)} ${CHART_HEIGHT - PAD_BOTTOM} Z`
          : '';
      const cPath = costCoords
        .map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`)
        .join(' ');

      return {
        navPath: nPath,
        areaPath: aPath,
        costPath: cPath,
        minVal: rawMin,
        maxVal: rawMax,
        startLabel: sliced[0].date.slice(5),
        endLabel: sliced[sliced.length - 1].date.slice(5),
      };
    }, [sliced]);

  return (
    <View style={styles.card}>
      <View style={styles.headerRow}>
        <View>
          <Text style={styles.title}>{t(copy.navHistory)}</Text>
          <View style={styles.legendRow}>
            <View style={styles.legendPill}>
              <View style={[styles.swatch, { backgroundColor: COLORS.accent }]} />
              <Text style={styles.legendText}>{t(copy.floorNav)}</Text>
            </View>
            <View style={styles.legendPill}>
              <View
                style={[styles.swatch, { backgroundColor: COLORS.textMuted }]}
              />
              <Text style={styles.legendText}>{t(copy.costBasis)}</Text>
            </View>
          </View>
        </View>
      </View>

      <View style={styles.rangeSwitch}>
        {MULTI_DAY_RANGE_KEYS.map((key) => {
          const active = range === key;
          return (
            <Pressable
              key={key}
              onPress={() => setRange(key)}
              style={[styles.rangeBtn, active && styles.rangeBtnActive]}
            >
              <Text
                style={[styles.rangeText, active && styles.rangeTextActive]}
              >
                {key}
              </Text>
            </Pressable>
          );
        })}
      </View>

      {sliced.length < 2 ? (
        <View style={styles.emptyBox}>
          <Text style={styles.emptyText}>{t(copy.insufficientHistory)}</Text>
        </View>
      ) : (
        <View>
          <View style={styles.boundRow}>
            <Text style={styles.boundText}>{t(copy.max, formatCents(maxVal, { compact: true, language }))}</Text>
            <Text style={styles.boundText}>{t(copy.min, formatCents(minVal, { compact: true, language }))}</Text>
          </View>

          <Svg
            width="100%"
            height={CHART_HEIGHT}
            viewBox={`0 0 ${CHART_WIDTH} ${CHART_HEIGHT}`}
          >
            <Defs>
              <LinearGradient id="navGrad" x1="0" y1="0" x2="0" y2="1">
                <Stop
                  offset="0%"
                  stopColor={COLORS.accent}
                  stopOpacity={isDark ? '0.28' : '0.14'}
                />
                <Stop offset="100%" stopColor={COLORS.accent} stopOpacity="0.0" />
              </LinearGradient>
            </Defs>

            <Line
              x1={0}
              y1={PAD_TOP}
              x2={CHART_WIDTH}
              y2={PAD_TOP}
              stroke={COLORS.chartGrid}
              strokeDasharray="3 4"
              strokeWidth={1}
            />
            <Line
              x1={0}
              y1={CHART_HEIGHT - PAD_BOTTOM}
              x2={CHART_WIDTH}
              y2={CHART_HEIGHT - PAD_BOTTOM}
              stroke={COLORS.chartGrid}
              strokeWidth={1}
            />

            {areaPath ? <Path d={areaPath} fill="url(#navGrad)" /> : null}
            {costPath ? (
              <Path
                d={costPath}
                stroke={COLORS.textMuted}
                strokeWidth={1.5}
                strokeDasharray="5 4"
                fill="none"
              />
            ) : null}
            {navPath ? (
              <Path
                d={navPath}
                stroke={COLORS.accent}
                strokeWidth={2.4}
                fill="none"
              />
            ) : null}
          </Svg>

          <View style={styles.axisRow}>
            <Text style={styles.axisText}>{startLabel}</Text>
            {periodStats.hasHistoricalKlinePoints ? (
              <Text style={styles.axisText}>{t(copy.klineNote)}</Text>
            ) : null}
            <Text style={styles.axisText}>{endLabel}</Text>
          </View>
        </View>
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
      alignItems: 'flex-start',
      marginBottom: SPACING.sm,
    },
    title: {
      color: COLORS.textPrimary,
      fontSize: 17,
      fontWeight: '700',
      letterSpacing: -0.2,
      marginBottom: 4,
    },
    legendRow: {
      flexDirection: 'row',
      gap: SPACING.md,
    },
    legendPill: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 5,
    },
    swatch: {
      width: 8,
      height: 3,
      borderRadius: 2,
    },
    legendText: {
      color: COLORS.textSecondary,
      fontSize: 11,
    },
    rangeSwitch: {
      flexDirection: 'row',
      backgroundColor: COLORS.surface,
      borderRadius: RADIUS.sm,
      padding: 2,
      borderWidth: 1,
      borderColor: COLORS.border,
      marginBottom: SPACING.sm,
    },
    rangeBtn: {
      flex: 1,
      alignItems: 'center',
      paddingVertical: 5,
      borderRadius: 6,
    },
    rangeBtnActive: {
      backgroundColor: COLORS.surfaceElevated,
    },
    rangeText: {
      color: COLORS.textMuted,
      fontSize: 11,
      fontWeight: '500',
    },
    rangeTextActive: {
      color: COLORS.accent,
      fontWeight: '700',
    },
    boundRow: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      marginBottom: 2,
    },
    boundText: {
      color: COLORS.textMuted,
      fontSize: 11,
      fontVariant: ['tabular-nums'],
    },
    axisRow: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      marginTop: 2,
    },
    axisText: {
      color: COLORS.textMuted,
      fontSize: 10,
      fontVariant: ['tabular-nums'],
    },
    emptyBox: {
      height: 110,
      alignItems: 'center',
      justifyContent: 'center',
    },
    emptyText: {
      color: COLORS.textMuted,
      fontSize: 13,
    },
  });
