import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useTheme, useThemedStyles } from '@/theme/ThemeProvider';
import { RADIUS, SPACING, type ThemeColors } from '@/theme/tokens';
import type { TradingPlatformCode, ValuationPlatform } from '@/types/domain';

export const VALUATION_PLATFORMS: ValuationPlatform[] = ['BUFF', 'UUYP', 'C5'];
export const TRADING_PLATFORMS: TradingPlatformCode[] = ['BUFF', 'UUYP', 'C5', 'ECO'];

export function IconBadge({
  name,
}: {
  name: React.ComponentProps<typeof Ionicons>['name'];
}) {
  const { colors } = useTheme();
  const styles = useSettingsStyles();
  return (
    <View style={styles.iconBadge}>
      <Ionicons name={name} size={16} color={colors.textSecondary} />
    </View>
  );
}

export function SettingsNavRow({
  icon,
  title,
  summary,
  summaryColor,
  onPress,
}: {
  icon: React.ComponentProps<typeof Ionicons>['name'];
  title: string;
  summary?: string;
  summaryColor?: string;
  onPress: () => void;
}) {
  const { colors } = useTheme();
  const styles = useSettingsStyles();
  return (
    <Pressable
      style={({ pressed }) => [
        styles.navRow,
        pressed && styles.pressedRow,
      ]}
      onPress={onPress}
    >
      <IconBadge name={icon} />
      <Text style={styles.rowTitle} numberOfLines={2}>
        {title}
      </Text>
      {summary ? (
        <Text
          style={[
            styles.rowRight,
            summaryColor ? { color: summaryColor } : null,
          ]}
          numberOfLines={2}
        >
          {summary}
        </Text>
      ) : null}
      <Ionicons name="chevron-forward" size={16} color={colors.textMuted} />
    </Pressable>
  );
}

export const createSettingsStyles = (COLORS: ThemeColors, isDark: boolean) =>
  StyleSheet.create({
  container: { flex: 1, backgroundColor: COLORS.bg },
  scroll: { flex: 1 },
  content: { padding: SPACING.lg, gap: SPACING.md, paddingBottom: 40 },
  headerBackBtn: {
    paddingRight: 10,
    paddingVertical: 4,
    justifyContent: 'center',
  },
  groupLabel: {
    color: COLORS.textMuted,
    fontSize: 12,
    fontWeight: '600',
    marginTop: 4,
    marginLeft: 4,
    letterSpacing: 0.2,
  },
  groupCard: {
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    borderColor: COLORS.border,
    overflow: 'hidden',
  },
  sectionCard: {
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    borderColor: COLORS.border,
    padding: SPACING.lg,
    gap: 10,
  },
  dangerCard: {
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    borderColor: isDark
      ? 'rgba(239, 68, 68, 0.35)'
      : 'rgba(220, 38, 38, 0.30)',
    padding: SPACING.lg,
    gap: 10,
  },
  navRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: SPACING.lg,
    paddingVertical: 14,
  },
  inlineControlRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    columnGap: 12,
    rowGap: 8,
    paddingHorizontal: SPACING.lg,
    paddingVertical: 12,
  },
  fxRateBlock: {
    paddingHorizontal: SPACING.lg,
    paddingVertical: 12,
    gap: 8,
  },
  fxRateHeaderRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    columnGap: 8,
    rowGap: 2,
  },
  fxRateLabel: {
    color: COLORS.textPrimary,
    fontSize: 13,
    fontWeight: '500',
    flexShrink: 1,
  },
  fxRateUpdatedText: {
    color: COLORS.textMuted,
    fontSize: 11,
    fontVariant: ['tabular-nums'],
  },
  fxRateControlRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  fxRateInputWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexShrink: 1,
  },
  fxRateInput: {
    width: 92,
    backgroundColor: COLORS.bg,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: RADIUS.sm,
    paddingHorizontal: 9,
    paddingVertical: 6,
    color: COLORS.textPrimary,
    fontSize: 13.5,
    fontWeight: '600',
    textAlign: 'right',
    fontVariant: ['tabular-nums'],
  },
  fxRateUnit: {
    color: COLORS.textSecondary,
    fontSize: 12,
    fontWeight: '600',
  },
  fxRateActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flexShrink: 0,
  },
  versionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: SPACING.lg,
    paddingVertical: 13,
  },
  iconBadge: {
    width: 30,
    height: 30,
    borderRadius: 8,
    backgroundColor: isDark
      ? 'rgba(161, 161, 170, 0.12)'
      : 'rgba(9, 9, 11, 0.06)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  rowTitle: {
    flex: 1,
    minWidth: 0,
    color: COLORS.textPrimary,
    fontSize: 14,
    fontWeight: '500',
  },
  versionTitle: {
    color: COLORS.textPrimary,
    fontSize: 13.5,
    fontWeight: '600',
  },
  pressedRow: { backgroundColor: COLORS.surfaceElevated },
  rowRight: {
    color: COLORS.textMuted,
    fontSize: 12,
    maxWidth: '46%',
    flexShrink: 1,
    textAlign: 'right',
  },
  versionRightText: {
    color: COLORS.textMuted,
    fontSize: 12,
    fontWeight: '500',
    fontVariant: ['tabular-nums'],
    flexShrink: 0,
  },
  divider: {
    height: 1,
    backgroundColor: COLORS.border,
    marginLeft: 58,
  },
  subRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.border,
  },
  subTitle: { color: COLORS.textPrimary, fontSize: 13, fontWeight: '500' },
  subMeta: { color: COLORS.textMuted, fontSize: 11, marginTop: 2, lineHeight: 15 },
  fieldLabel: { color: COLORS.textSecondary, fontSize: 12, marginTop: 2 },
  inlineRow: { flexDirection: 'row', gap: 8, alignItems: 'center' },
  input: {
    backgroundColor: COLORS.bg,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: RADIUS.sm,
    paddingHorizontal: 11,
    paddingVertical: 9,
    color: COLORS.textPrimary,
    fontSize: 13,
  },
  primaryBtn: {
    backgroundColor: COLORS.accent,
    borderRadius: RADIUS.sm,
    paddingHorizontal: 10,
    paddingVertical: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryBtnText: {
    color: COLORS.accentText,
    fontSize: 13,
    fontWeight: '700',
    textAlign: 'center',
  },
  ghostBtn: {
    backgroundColor: COLORS.surfaceElevated,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: RADIUS.sm,
    paddingHorizontal: 10,
    paddingVertical: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dangerBtn: {
    backgroundColor: isDark
      ? 'rgba(239, 68, 68, 0.08)'
      : 'rgba(220, 38, 38, 0.08)',
    borderWidth: 1,
    borderColor: isDark
      ? 'rgba(239, 68, 68, 0.45)'
      : 'rgba(220, 38, 38, 0.38)',
    borderRadius: RADIUS.sm,
    paddingHorizontal: 10,
    paddingVertical: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  ghostBtnText: {
    color: COLORS.textPrimary,
    fontSize: 13,
    fontWeight: '600',
    textAlign: 'center',
  },
  bindIpBtn: { flexDirection: 'row', minHeight: 44, gap: SPACING.sm },
  bindIpBtnDimmed: { opacity: 0.6 },
  miniAction: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: RADIUS.sm,
    backgroundColor: COLORS.surfaceElevated,
    borderWidth: 1,
    borderColor: COLORS.border,
    flexShrink: 0,
  },
  miniActionText: {
    color: COLORS.textPrimary,
    fontSize: 11.5,
    fontWeight: '600',
  },
  segRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, flexShrink: 0 },
  segPill: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: RADIUS.sm,
    backgroundColor: COLORS.surfaceElevated,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  segPillActive: {
    backgroundColor: COLORS.accent,
    borderColor: COLORS.accent,
  },
  segText: { color: COLORS.textSecondary, fontSize: 11.5, fontWeight: '600' },
  segTextActive: { color: COLORS.accentText, fontWeight: '700' },
  feeGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  feeCell: {
    width: '23%',
    gap: 4,
  },
  switchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 4,
    gap: 10,
  },
  switchLabel: {
    flex: 1,
    minWidth: 0,
    flexShrink: 1,
  },
  c5RewardRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingTop: 2,
  },
});

export function useSettingsStyles() {
  return useThemedStyles(createSettingsStyles);
}
