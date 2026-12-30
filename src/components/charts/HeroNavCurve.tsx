import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  type GestureResponderEvent,
  Platform,
  StyleSheet,
  Vibration,
  View,
} from 'react-native';
import Svg, { Circle, Line, Path } from 'react-native-svg';
import type { NavHistoryPoint } from '@/engine/navHistory';
import { useTheme, useThemedStyles } from '@/theme/ThemeProvider';
import { SPACING } from '@/theme/tokens';

interface HeroNavCurveProps {
  points: readonly NavHistoryPoint[];
  startValueCents: number;
  accentColor: string;
  fullBleed?: boolean;
  interactive?: boolean;
  scrubIndex?: number | null;
  onScrubIndexChange?: (index: number | null) => void;
  onScrubActiveChange?: (active: boolean) => void;
}

const DEFAULT_CHART_WIDTH = 360;
const CHART_HEIGHT = 232;
const PAD_TOP = 14;
const PAD_BOTTOM = 16;
const HOLD_TO_SCRUB_MS = 120;
const MOVE_CANCEL_PX = 10;

export function HeroNavCurve({
  points,
  startValueCents,
  accentColor,
  fullBleed = false,
  interactive = true,
  scrubIndex = null,
  onScrubIndexChange,
  onScrubActiveChange,
}: HeroNavCurveProps) {
  const { colors: COLORS, isDark } = useTheme();
  const styles = useThemedStyles(createStyles);
  const [chartWidth, setChartWidth] = useState(DEFAULT_CHART_WIDTH);
  const containerWidthRef = useRef(0);
  const pointsRef = useRef(points);
  const interactiveRef = useRef(interactive);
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
    interactiveRef.current = interactive;
    onScrubIndexChangeRef.current = onScrubIndexChange;
    onScrubActiveChangeRef.current = onScrubActiveChange;
    if (!interactive) {
      finishScrub();
    }
  }, [finishScrub, interactive, onScrubActiveChange, onScrubIndexChange, points]);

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
      if (!interactiveRef.current || pointsRef.current.length < 2) return;
      const { locationX, pageX, pageY } = event.nativeEvent;
      startLocationXRef.current = locationX;
      startPageXRef.current = pageX;
      startPageYRef.current = pageY;
      clearHoldTimer();
      holdTimerRef.current = setTimeout(() => {
        holdTimerRef.current = null;
        if (!interactiveRef.current || pointsRef.current.length < 2) return;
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
    if (points.length < 2) {
      return null;
    }

    const values = points.map((p) => p.navFloorCents);
    const allVals = [...values, startValueCents];
    const rawMin = Math.min(...allVals);
    const rawMax = Math.max(...allVals);
    const span = Math.max(rawMax - rawMin, 100);
    const minV = rawMin - span * 0.08;
    const maxV = rawMax + span * 0.08;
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
    const baselineY = toY(startValueCents);

    return {
      coords,
      linePath,
      baselineY,
      hasXFractions,
    };
  }, [chartWidth, points, startValueCents]);

  if (!geometry) {
    return null;
  }

  const activeCoord =
    scrubIndex !== null && scrubIndex >= 0 && scrubIndex < geometry.coords.length
      ? geometry.coords[scrubIndex]
      : null;

  return (
    <View style={[styles.wrap, fullBleed && styles.wrapFullBleed]}>
      <View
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
            <Line
              x1={0}
              y1={geometry.baselineY}
              x2={chartWidth}
              y2={geometry.baselineY}
              stroke={COLORS.textMuted}
              strokeOpacity={isDark ? 0.55 : 0.42}
              strokeDasharray="3 4"
              strokeWidth={1}
            />

            <Path
              d={geometry.linePath}
              stroke={accentColor}
              strokeWidth={2.2}
              strokeLinecap="round"
              strokeLinejoin="round"
              fill="none"
            />

            {geometry.hasXFractions && !activeCoord ? (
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

            {activeCoord ? (
              <>
                <Line
                  x1={activeCoord.x}
                  y1={0}
                  x2={activeCoord.x}
                  y2={CHART_HEIGHT - 2}
                  stroke={COLORS.textPrimary}
                  strokeWidth={1.5}
                  strokeOpacity={isDark ? 0.92 : 0.65}
                />
                <Circle
                  cx={activeCoord.x}
                  cy={activeCoord.y}
                  r={4}
                  fill={accentColor}
                  stroke={isDark ? COLORS.textPrimary : COLORS.surface}
                  strokeWidth={1.5}
                />
              </>
            ) : null}
          </Svg>
        </View>
      </View>
    </View>
  );
}

const createStyles = () =>
  StyleSheet.create({
    wrap: {
      alignSelf: 'stretch',
      marginTop: 10,
    },
    wrapFullBleed: {
      marginHorizontal: -SPACING.lg,
    },
  });
