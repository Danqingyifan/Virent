import React, { type ComponentRef, useMemo, useRef } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import Svg, {
  Circle,
  Defs,
  Line,
  LinearGradient,
  Path,
  Stop,
} from 'react-native-svg';
import type { AssetRentalChartPoint } from '@/engine/assetPriceSeries';
import { formatCents } from '@/engine/finance';
import { useTheme, useThemedStyles } from '@/theme/ThemeProvider';
import { SPACING, type ThemeColors } from '@/theme/tokens';

interface AssetRentalChartProps {
  points: readonly AssetRentalChartPoint[];
}

const CHART_H = 140;
const PAD_TOP = 32;
const PAD_BOTTOM = 26;
const SLOT_W = 74;
const SIDE_PAD = 28;

export function AssetRentalChart({ points }: AssetRentalChartProps) {
  const { colors: COLORS, isDark } = useTheme();
  const styles = useThemedStyles(createStyles);
  const scrollRef = useRef<ComponentRef<typeof ScrollView>>(null);

  const geom = useMemo(() => {
    if (points.length === 0) return null;
    const count = points.length;
    const width = Math.max(320, SIDE_PAD * 2 + Math.max(1, count - 1) * SLOT_W);
    const vals = points.map((p) => p.amountCents);
    const maxV = Math.max(...vals, 1);
    const minV = Math.min(...vals, 0);
    const span = Math.max(maxV - minV * 0.5, 1);
    const usableH = CHART_H - PAD_TOP - PAD_BOTTOM;

    const coords = points.map((pt, i) => {
      const x =
        count === 1
          ? width / 2
          : SIDE_PAD + (i / (count - 1)) * (width - SIDE_PAD * 2);
      const norm = (pt.amountCents - minV * 0.5) / span;
      const y = PAD_TOP + (1 - Math.max(0.08, Math.min(1, norm))) * usableH;
      return { x, y, pt };
    });

    // Smooth cubic Bezier path like Stock Events Dividends area chart
    let linePath = `M ${coords[0].x.toFixed(1)} ${coords[0].y.toFixed(1)}`;
    for (let i = 1; i < coords.length; i++) {
      const prev = coords[i - 1];
      const curr = coords[i];
      const midX = (prev.x + curr.x) / 2;
      linePath += ` C ${midX.toFixed(1)} ${prev.y.toFixed(1)}, ${midX.toFixed(1)} ${curr.y.toFixed(1)}, ${curr.x.toFixed(1)} ${curr.y.toFixed(1)}`;
    }
    const baseY = CHART_H - PAD_BOTTOM;
    const areaPath =
      coords.length === 1
        ? `M 0 ${coords[0].y.toFixed(1)} L ${width} ${coords[0].y.toFixed(1)} L ${width} ${baseY} L 0 ${baseY} Z`
        : `${linePath} L ${coords[coords.length - 1].x.toFixed(1)} ${baseY} L ${coords[0].x.toFixed(1)} ${baseY} Z`;

    return { width, coords, linePath, areaPath, baseY };
  }, [points]);

  if (!geom) return null;

  return (
    <ScrollView
      ref={scrollRef}
      horizontal
      showsHorizontalScrollIndicator={false}
      style={styles.scroll}
      onContentSizeChange={() => {
        scrollRef.current?.scrollToEnd({ animated: false });
      }}
    >
      <View style={[styles.canvas, { width: geom.width, height: CHART_H }]}>
        <Svg
          width={geom.width}
          height={CHART_H}
          viewBox={`0 0 ${geom.width} ${CHART_H}`}
        >
          <Defs>
            <LinearGradient id="rentalAmberGrad" x1="0" y1="0" x2="0" y2="1">
              <Stop
                offset="0"
                stopColor={COLORS.amber}
                stopOpacity={isDark ? '0.34' : '0.2'}
              />
              <Stop offset="1" stopColor={COLORS.amber} stopOpacity="0" />
            </LinearGradient>
          </Defs>

          {/* Area fill */}
          <Path d={geom.areaPath} fill="url(#rentalAmberGrad)" />

          {/* Subtle vertical stem lines */}
          {geom.coords.map((c) => (
            <Line
              key={`stem-${c.pt.key}`}
              x1={c.x}
              y1={c.y}
              x2={c.x}
              y2={geom.baseY}
              stroke={COLORS.amber}
              strokeOpacity={isDark ? 0.22 : 0.26}
              strokeWidth={1}
            />
          ))}

          {/* Smooth amber stroke */}
          {geom.coords.length > 1 ? (
            <Path
              d={geom.linePath}
              stroke={COLORS.amber}
              strokeWidth={2.2}
              strokeLinecap="round"
              fill="none"
            />
          ) : (
            <Line
              x1={0}
              y1={geom.coords[0].y}
              x2={geom.width}
              y2={geom.coords[0].y}
              stroke={COLORS.amber}
              strokeWidth={2.2}
            />
          )}

          {geom.coords.map((c) => (
            <Circle
              key={`dot-${c.pt.key}`}
              cx={c.x}
              cy={c.y}
              r={3}
              fill={COLORS.amber}
            />
          ))}
        </Svg>

        {/* Value labels above each point + date labels below */}
        {geom.coords.map((c) => (
          <React.Fragment key={`txt-${c.pt.key}`}>
            <Text
              style={[
                styles.valLabel,
                { left: c.x - 36, top: Math.max(2, c.y - 22) },
              ]}
              numberOfLines={1}
            >
              {formatCents(c.pt.amountCents)}
            </Text>
            <Text
              style={[styles.dateLabel, { left: c.x - 34, top: geom.baseY + 7 }]}
              numberOfLines={1}
            >
              {c.pt.label}
            </Text>
          </React.Fragment>
        ))}
      </View>
    </ScrollView>
  );
}

const createStyles = (COLORS: ThemeColors) =>
  StyleSheet.create({
    scroll: {
      marginHorizontal: -SPACING.lg,
    },
    canvas: {
      position: 'relative',
    },
    valLabel: {
      position: 'absolute',
      width: 72,
      textAlign: 'center',
      color: COLORS.textPrimary,
      fontSize: 11,
      fontWeight: '600',
      fontVariant: ['tabular-nums'],
    },
    dateLabel: {
      position: 'absolute',
      width: 68,
      textAlign: 'center',
      color: COLORS.textMuted,
      fontSize: 10.5,
      fontVariant: ['tabular-nums'],
    },
  });
