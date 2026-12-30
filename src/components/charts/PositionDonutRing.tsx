import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Svg, { Circle } from 'react-native-svg';
import { useTheme, useThemedStyles } from '@/theme/ThemeProvider';
import type { ThemeColors } from '@/theme/tokens';

interface PositionDonutRingProps {
  /** 0..1 progress fraction */
  ratio: number;
  primaryText: string;
  secondaryText: string;
  accentColor?: string;
  size?: number;
}

export function PositionDonutRing({
  ratio,
  primaryText,
  secondaryText,
  accentColor,
  size = 104,
}: PositionDonutRingProps) {
  const { colors: COLORS } = useTheme();
  const styles = useThemedStyles(createStyles);
  const resolvedAccentColor = accentColor ?? COLORS.green;
  const strokeWidth = 5;
  const radius = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;
  const clamped = Math.max(0, Math.min(1, Number.isFinite(ratio) ? ratio : 0));
  // Show a crisp minimum arc when > 0 so tiny holdings remain visibly anchored
  const visualRatio = clamped > 0 ? Math.max(0.03, clamped) : 0;
  const strokeDashoffset = circumference * (1 - visualRatio);

  return (
    <View style={[styles.wrap, { width: size, height: size }]}>
      <Svg width={size} height={size}>
        <Circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          stroke={COLORS.chartGrid}
          strokeWidth={strokeWidth}
          fill="none"
        />
        {visualRatio > 0 ? (
          <Circle
            cx={size / 2}
            cy={size / 2}
            r={radius}
            stroke={resolvedAccentColor}
            strokeWidth={strokeWidth}
            strokeDasharray={`${circumference} ${circumference}`}
            strokeDashoffset={strokeDashoffset}
            strokeLinecap="round"
            fill="none"
            transform={`rotate(-90 ${size / 2} ${size / 2})`}
          />
        ) : null}
      </Svg>
      <View style={styles.center}>
        <Text style={styles.primary} numberOfLines={1}>
          {primaryText}
        </Text>
        <Text style={styles.secondary} numberOfLines={1}>
          {secondaryText}
        </Text>
      </View>
    </View>
  );
}

const createStyles = (COLORS: ThemeColors) =>
  StyleSheet.create({
    wrap: {
      alignItems: 'center',
      justifyContent: 'center',
      flexShrink: 0,
    },
    center: {
      position: 'absolute',
      alignItems: 'center',
      justifyContent: 'center',
      paddingHorizontal: 10,
      gap: 2,
    },
    primary: {
      color: COLORS.textPrimary,
      fontSize: 12.5,
      fontWeight: '700',
      fontVariant: ['tabular-nums'],
    },
    secondary: {
      color: COLORS.textMuted,
      fontSize: 11,
      fontWeight: '600',
      fontVariant: ['tabular-nums'],
    },
  });
