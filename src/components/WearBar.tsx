import React from 'react';
import { StyleSheet, View } from 'react-native';
import { useThemedStyles } from '@/theme/ThemeProvider';
import type { ThemeColors } from '@/theme/tokens';

interface WearBarProps {
  wear: number;
  height?: number;
}

export function WearBar({ wear, height = 3 }: WearBarProps) {
  const styles = useThemedStyles(createStyles);
  const clamped = Math.min(1, Math.max(0, Number.isFinite(wear) ? wear : 0));
  const markerSize = Math.max(5, height + 3);

  return (
    <View style={[styles.wrap, { height: markerSize }]}>
      <View style={[styles.track, { height, borderRadius: height / 2 }]}>
        <View style={styles.zoneFn} />
        <View style={styles.zoneMw} />
        <View style={styles.zoneFt} />
        <View style={styles.zoneWw} />
        <View style={styles.zoneBs} />
      </View>
      <View
        style={[
          styles.marker,
          {
            width: 2,
            height: markerSize,
            left: `${clamped * 100}%`,
            marginLeft: -1,
          },
        ]}
      />
    </View>
  );
}

const createStyles = (_COLORS: ThemeColors, isDark: boolean) =>
  StyleSheet.create({
    wrap: {
      width: '100%',
      justifyContent: 'center',
      position: 'relative',
    },
    track: {
      width: '100%',
      flexDirection: 'row',
      overflow: 'hidden',
    },
    zoneFn: { flex: 7, backgroundColor: '#10B981' },
    zoneMw: { flex: 8, backgroundColor: '#34D399' },
    zoneFt: { flex: 23, backgroundColor: '#F59E0B' },
    zoneWw: { flex: 7, backgroundColor: '#F97316' },
    zoneBs: { flex: 55, backgroundColor: '#EF4444' },
    marker: {
      position: 'absolute',
      backgroundColor: isDark ? '#FAFAFA' : '#18181B',
      borderRadius: 1,
      borderWidth: 0.5,
      borderColor: isDark
        ? 'rgba(9, 9, 11, 0.75)'
        : 'rgba(255, 255, 255, 0.85)',
    },
  });
