import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  type GestureResponderEvent,
  Platform,
  StyleSheet,
  Text,
  Vibration,
  View,
} from 'react-native';
import Svg, {
  Circle,
  Defs,
  Line,
  LinearGradient,
  Path,
  Stop,
} from 'react-native-svg';
import type { AssetPriceChartPoint } from '@/engine/assetPriceSeries';
import { formatCents } from '@/engine/finance';
import { useTheme, useThemedStyles } from '@/theme/ThemeProvider';
import { SPACING, type ThemeColors } from '@/theme/tokens';

interface AssetPriceChartProps {
  points: readonly AssetPriceChartPoint[];
  accentColor: string;
  purchaseCostCents: number | null;
  purchasePointIndex: number | null;
  costLineLabel: string;
  scrubIndex?: number | null;
  onScrubIndexChange?: (index: number | null) => void;
  onScrubActiveChange?: (active: boolean) => void;
}

const DEFAULT_WIDTH = 360;
const CHART_HEIGHT = 218;
const PAD_TOP = 24;
const PAD_BOTTOM = 16;
const HOLD_TO_SCRUB_MS = 120;
const MOVE_CANCEL_PX = 10;

function formatAxisDate(dateKey: string): string {
  // 'YYYY-MM-DD' -> 'MM-DD'
  return dateKey.length >= 10 ? dateKey.slice(5, 10) : dateKey;
}

export function AssetPriceChart({
  points,
  accentColor,
  purchaseCostCents,
  purchasePointIndex,
  costLineLabel,
  scrubIndex = null,
  onScrubIndexChange,
  onScrubActiveChange,
}: AssetPriceChartProps) {
  const { colors: COLORS, isDark } = useTheme();
  const styles = useThemedStyles(createStyles);
  const [chartWidth, setChartWidth] = useState(DEFAULT_WIDTH);
  const containerWidthRef = useRef(0);
  const pointsRef = useRef(points);
  const onScrubIndexChangeRef = useRef(onScrubIndexChange);
  const onScrubActiveChangeRef = useRef(onScrubActiveChange);

  const holdTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const armedRef = useRef(false);
  const lastIdxRef = useRef<number | null>(null);
  const startLocationXRef = useRef(0);
  const startPageXRef = useRef(0);
  const startPageYRef = useRef(0);

  const clearHoldTimer = useCallback(() => {
    if (holdTimerRef.current !== null) {
      clearTimeout(holdTimerRef.current);
      holdTimerRef.current = null;
    }
  }, []);

  const finishScrub = useCallback(() => {
    clearHoldTimer();
    if (armedRef.current) {
      armedRef.current = false;
      lastIdxRef.current = null;
      onScrubIndexChangeRef.current?.(null);
      onScrubActiveChangeRef.current?.(false);
    }
  }, [clearHoldTimer]);

  const emitIndexAtX = useCallback((localX: number) => {
    const width = containerWidthRef.current;
    const pts = pointsRef.current;
    const len = pts.length;
    if (width <= 0 || len < 2) return;
    const ratio = Math.max(0, Math.min(1, localX / width));
    let idx: number;
    if (pts.every((p) => typeof p.xFraction === 'number')) {
      let bestIdx = 0;
      let bestDist = Infinity;
      for (let i = 0; i < len; i++) {
        const dist = Math.abs((pts[i].xFraction ?? 0) - ratio);
        if (dist < bestDist) {
          bestDist = dist;
          bestIdx = i;
        }
      }
      idx = bestIdx;
    } else {
      idx = Math.round(ratio * (len - 1));
    }
    if (idx !== lastIdxRef.current) {
      lastIdxRef.current = idx;
      onScrubIndexChangeRef.current?.(idx);
    }
  }, []);

  useEffect(() => {
    pointsRef.current = points;
    onScrubIndexChangeRef.current = onScrubIndexChange;
    onScrubActiveChangeRef.current = onScrubActiveChange;
  }, [onScrubActiveChange, onScrubIndexChange, points]);

  useEffect(() => () => finishScrub(), [finishScrub]);

  const handleMoveShouldSetResponder = useCallback(() => armedRef.current, []);
  const handleResponderTerminationRequest = useCallback(() => false, []);

  const handleResponderMove = useCallback(
    (event: GestureResponderEvent) => {
      if (!armedRef.current) return;
      emitIndexAtX(
        startLocationXRef.current + (event.nativeEvent.pageX - startPageXRef.current),
      );
    },
    [emitIndexAtX],
  );

  const handleTouchStart = useCallback(
    (event: GestureResponderEvent) => {
      if (pointsRef.current.length < 2) return;
      const { locationX, pageX, pageY } = event.nativeEvent;
      startLocationXRef.current = locationX;
      startPageXRef.current = pageX;
      startPageYRef.current = pageY;
      clearHoldTimer();
      holdTimerRef.current = setTimeout(() => {
        holdTimerRef.current = null;
        if (pointsRef.current.length < 2) return;
        armedRef.current = true;
        onScrubActiveChangeRef.current?.(true);
        if (Platform.OS !== 'web') {
          try {
            Vibration.vibrate(10);
          } catch {
            // ignore unavailable vibrator
          }
        }
        emitIndexAtX(startLocationXRef.current);
      }, HOLD_TO_SCRUB_MS);
    },
    [clearHoldTimer, emitIndexAtX],
  );

  const handleTouchMove = useCallback(
    (event: GestureResponderEvent) => {
      const { pageX, pageY } = event.nativeEvent;
      if (armedRef.current) {
        emitIndexAtX(startLocationXRef.current + (pageX - startPageXRef.current));
        return;
      }
      if (holdTimerRef.current !== null) {
        const dx = Math.abs(pageX - startPageXRef.current);
        const dy = Math.abs(pageY - startPageYRef.current);
        if (dx > MOVE_CANCEL_PX || dy > MOVE_CANCEL_PX) {
          clearHoldTimer();
        }
      }
    },
    [clearHoldTimer, emitIndexAtX],
  );

  const geometry = useMemo(() => {
    if (points.length < 2) return null;

    const values = points.map((p) => p.priceCents);
    const curveMin = Math.min(...values);
    const curveMax = Math.max(...values);

    // Smart Y-axis scaling: include buy cost inside the chart band when reasonably close,
    // otherwise pin a directional reference bar at top/bottom edge so short-term price action stays legible.
    let costPin: 'IN_RANGE' | 'ABOVE' | 'BELOW' | null = null;
    let domainMin = curveMin;
    let domainMax = curveMax;

    if (purchaseCostCents !== null && purchaseCostCents > 0) {
      const upperLimit = Math.max(curveMax * 1.45, curveMax + (curveMax - curveMin) * 0.9);
      const lowerLimit = Math.min(curveMin * 0.65, curveMin - (curveMax - curveMin) * 0.9);
      if (purchaseCostCents > upperLimit) {
        costPin = 'ABOVE';
      } else if (purchaseCostCents < lowerLimit) {
        costPin = 'BELOW';
      } else {
        costPin = 'IN_RANGE';
        domainMin = Math.min(domainMin, purchaseCostCents);
        domainMax = Math.max(domainMax, purchaseCostCents);
      }
    }

    const span = Math.max(domainMax - domainMin, 100);
    const minV = domainMin - span * 0.08;
    const maxV = domainMax + span * 0.08;
    const usableH = CHART_HEIGHT - PAD_TOP - PAD_BOTTOM;

    const hasXFractions = points.every((p) => typeof p.xFraction === 'number');
    const toX = (idx: number) =>
      hasXFractions
        ? Math.max(0, Math.min(1, points[idx].xFraction ?? 0)) * chartWidth
        : (idx / (values.length - 1)) * chartWidth;
    const toY = (val: number) =>
      PAD_TOP + (1 - (val - minV) / (maxV - minV)) * usableH;

    const coords = values.map((v, i) => ({ x: toX(i), y: toY(v) }));
    const linePath = coords
      .map((c, i) => `${i === 0 ? 'M' : 'L'} ${c.x.toFixed(1)} ${c.y.toFixed(1)}`)
      .join(' ');
    const firstCoord = coords[0];
    const lastCoord = coords[coords.length - 1];
    const areaPath = `${linePath} L ${lastCoord.x.toFixed(1)} ${CHART_HEIGHT} L ${firstCoord.x.toFixed(1)} ${CHART_HEIGHT} Z`;

    const costLineY =
      costPin === 'IN_RANGE' && purchaseCostCents !== null
        ? toY(purchaseCostCents)
        : costPin === 'ABOVE'
          ? 12
          : costPin === 'BELOW'
            ? CHART_HEIGHT - 12
            : null;

    const midV = Math.round((curveMin + curveMax) / 2);
    const yTicks = [
      { value: curveMax, y: toY(curveMax) },
      { value: midV, y: toY(midV) },
      { value: curveMin, y: toY(curveMin) },
    ];

    const purchaseCoord =
      purchasePointIndex !== null &&
      purchasePointIndex >= 0 &&
      purchasePointIndex < coords.length
        ? coords[purchasePointIndex]
        : null;

    const xLabels = hasXFractions
      ? ['00:00', '12:00', '24:00']
      : [
          formatAxisDate(points[0].date),
          formatAxisDate(points[Math.floor((points.length - 1) / 2)].date),
          formatAxisDate(points[points.length - 1].date),
        ];

    return {
      coords,
      linePath,
      areaPath,
      costPin,
      costLineY,
      yTicks,
      purchaseCoord,
      xLabels,
    };
  }, [chartWidth, points, purchaseCostCents, purchasePointIndex]);

  if (!geometry) return null;

  const activeCoord =
    scrubIndex !== null && scrubIndex >= 0 && scrubIndex < geometry.coords.length
      ? geometry.coords[scrubIndex]
      : null;

  const costBadgePrefix =
    geometry.costPin === 'ABOVE'
      ? '↑ '
      : geometry.costPin === 'BELOW'
        ? '↓ '
        : '';

  // Keep the floating cost badge neatly inside the chart vertical bounds
  const costBadgeTop =
    geometry.costLineY !== null
      ? Math.max(4, Math.min(CHART_HEIGHT - 24, geometry.costLineY - 19))
      : 4;

  return (
    <View style={styles.wrap}>
      <View
        style={styles.canvasWrap}
        onLayout={(e) => {
          const w = Math.round(e.nativeEvent.layout.width);
          if (w > 0) {
            containerWidthRef.current = w;
            setChartWidth((prev) => (prev === w ? prev : w));
          }
        }}
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        onTouchEnd={finishScrub}
        onTouchCancel={finishScrub}
        onMoveShouldSetResponder={handleMoveShouldSetResponder}
        onResponderTerminationRequest={handleResponderTerminationRequest}
        onResponderMove={handleResponderMove}
        onResponderRelease={finishScrub}
        onResponderTerminate={finishScrub}
      >
        <View pointerEvents="none">
          <Svg
            width={chartWidth}
            height={CHART_HEIGHT}
            viewBox={`0 0 ${chartWidth} ${CHART_HEIGHT}`}
          >
            <Defs>
              <LinearGradient id="assetPriceGrad" x1="0" y1="0" x2="0" y2="1">
                <Stop
                  offset="0"
                  stopColor={accentColor}
                  stopOpacity={isDark ? '0.18' : '0.12'}
                />
                <Stop offset="1" stopColor={accentColor} stopOpacity="0" />
              </LinearGradient>
            </Defs>

            {/* Subtle horizontal guide lines */}
            {geometry.yTicks.map((tick, idx) => (
              <Line
                key={idx}
                x1={0}
                y1={tick.y}
                x2={chartWidth}
                y2={tick.y}
                stroke={COLORS.chartGrid}
                strokeWidth={1}
              />
            ))}

            {/* Soft area fill under price line */}
            <Path d={geometry.areaPath} fill="url(#assetPriceGrad)" />

            {/* Dashed Buy Cost Reference Line */}
            {geometry.costLineY !== null ? (
              <Line
                x1={0}
                y1={geometry.costLineY}
                x2={chartWidth}
                y2={geometry.costLineY}
                stroke={COLORS.amber}
                strokeOpacity={0.85}
                strokeDasharray="4 4"
                strokeWidth={1.3}
              />
            ) : null}

            {/* Primary price curve */}
            <Path
              d={geometry.linePath}
              stroke={accentColor}
              strokeWidth={2.2}
              strokeLinecap="round"
              strokeLinejoin="round"
              fill="none"
            />

            {/* Optional purchase entry date dot */}
            {geometry.purchaseCoord && !activeCoord ? (
              <Circle
                cx={geometry.purchaseCoord.x}
                cy={geometry.purchaseCoord.y}
                r={3.5}
                fill={COLORS.amber}
                stroke={COLORS.bg}
                strokeWidth={1.5}
              />
            ) : null}

            {/* Latest point dot when not scrubbing */}
            {!activeCoord ? (
              <Circle
                cx={Math.max(
                  3.5,
                  Math.min(
                    chartWidth - 3.5,
                    geometry.coords[geometry.coords.length - 1].x,
                  ),
                )}
                cy={geometry.coords[geometry.coords.length - 1].y}
                r={3.5}
                fill={accentColor}
              />
            ) : null}

            {/* Scrubbing crosshair */}
            {activeCoord ? (
              <>
                <Line
                  x1={activeCoord.x}
                  y1={0}
                  x2={activeCoord.x}
                  y2={CHART_HEIGHT - 2}
                  stroke={COLORS.textPrimary}
                  strokeWidth={1.4}
                  strokeOpacity={isDark ? 0.85 : 0.6}
                />
                <Circle
                  cx={activeCoord.x}
                  cy={activeCoord.y}
                  r={4.5}
                  fill={accentColor}
                  stroke={isDark ? COLORS.textPrimary : COLORS.surface}
                  strokeWidth={1.8}
                />
              </>
            ) : null}
          </Svg>

          {/* Right-aligned Y-axis price labels (Stock Events style) */}
          {geometry.yTicks.map((tick, idx) => (
            <Text
              key={`lbl-${idx}`}
              style={[
                styles.yTickLabel,
                { top: Math.max(2, Math.min(CHART_HEIGHT - 16, tick.y - 14)) },
              ]}
            >
              {formatCents(tick.value)}
            </Text>
          ))}

          {/* Floating Buy Cost Reference Pill */}
          {geometry.costLineY !== null && purchaseCostCents !== null ? (
            <View style={[styles.costBadge, { top: costBadgeTop }]}>
              <View style={styles.costDot} />
              <Text style={styles.costBadgeText}>
                {`${costBadgePrefix}${costLineLabel} ${formatCents(purchaseCostCents)}`}
              </Text>
            </View>
          ) : null}
        </View>
      </View>

      {/* Bottom X-axis date ticks */}
      <View style={styles.xAxisRow}>
        <Text style={styles.xAxisLabel}>{geometry.xLabels[0]}</Text>
        <Text style={styles.xAxisLabel}>{geometry.xLabels[1]}</Text>
        <Text style={styles.xAxisLabel}>{geometry.xLabels[2]}</Text>
      </View>
    </View>
  );
}

const createStyles = (COLORS: ThemeColors, isDark: boolean) =>
  StyleSheet.create({
    wrap: {
      marginHorizontal: -SPACING.lg,
      marginTop: 4,
    },
    canvasWrap: {
      position: 'relative',
      height: CHART_HEIGHT,
    },
    yTickLabel: {
      position: 'absolute',
      right: SPACING.md,
      color: COLORS.textMuted,
      fontSize: 10,
      fontVariant: ['tabular-nums'],
    },
    costBadge: {
      position: 'absolute',
      left: SPACING.md,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 5,
      paddingHorizontal: 7,
      paddingVertical: 2.5,
      borderRadius: 6,
      backgroundColor: isDark
        ? 'rgba(24, 24, 27, 0.88)'
        : 'rgba(255, 255, 255, 0.94)',
      borderWidth: 1,
      borderColor: isDark
        ? 'rgba(245, 158, 11, 0.45)'
        : 'rgba(217, 119, 6, 0.35)',
    },
    costDot: {
      width: 5,
      height: 5,
      borderRadius: 3,
      backgroundColor: COLORS.amber,
    },
    costBadgeText: {
      color: COLORS.amber,
      fontSize: 10.5,
      fontWeight: '700',
      fontVariant: ['tabular-nums'],
    },
    xAxisRow: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      paddingHorizontal: SPACING.lg,
      paddingTop: 6,
    },
    xAxisLabel: {
      color: COLORS.textMuted,
      fontSize: 10.5,
      fontVariant: ['tabular-nums'],
    },
  });
