import { StyleSheet } from 'react-native';
import type { Message } from '@/i18n/language';
import { rentalMessages as copy } from '@/i18n/messages/rental';
import { useThemedStyles } from '@/theme/ThemeProvider';
import { RADIUS, SPACING, type ThemeColors } from '@/theme/tokens';

export type ManualOrderKind = 'RENTAL' | 'BUY' | 'SELL';

export interface PickedSkin {
  canonicalId?: string;
  marketHashName: string;
  cnName: string;
  needsExteriorPicker: boolean;
}

export interface SkinCandidateOption {
  key: string;
  label: string;
  sub: string;
  source: 'VALVE' | 'LOCAL';
  skin: PickedSkin;
}

export const LEASE_PLATFORMS = ['BUFF', 'UUYP', 'C5', 'ECO'] as const;
export const TRADE_PLATFORMS = ['BUFF', 'UUYP', 'C5', 'ECO', 'OFFLINE'] as const;
export const SETTLE_TYPES = ['SOLD', 'BOUGHT_OUT', 'COMPENSATED'] as const;
export const INIT_STATUSES = [
  'IN_INVENTORY',
  'LISTED',
  'RENTING',
  'COOLDOWN',
] as const;
export const LEASE_STATUSES: { key: 'COMPLETED' | 'ACTIVE'; label: Message }[] = [
  { key: 'COMPLETED', label: copy.completed },
  { key: 'ACTIVE', label: copy.active },
];
export const EXTERIOR_OPTIONS: {
  code: 'NONE' | 'FN' | 'MW' | 'FT' | 'WW' | 'BS';
  label: Message;
}[] = [
  { code: 'NONE', label: copy.exteriorNone },
  { code: 'FN', label: ['崭新 FN', 'FN'] },
  { code: 'MW', label: ['略磨 MW', 'MW'] },
  { code: 'FT', label: ['久经 FT', 'FT'] },
  { code: 'WW', label: ['破损 WW', 'WW'] },
  { code: 'BS', label: ['战痕 BS', 'BS'] },
];
export const QUICK_DAYS = ['8', '10', '30'] as const;
export const FEE_RATE_PRESETS = ['0', '5', '10', '15', '20'] as const;
export const SUBLEASE_REWARD_PRESETS = ['0', '5', '10'] as const;

export const createManualOrderStyles = (COLORS: ThemeColors, isDark: boolean) =>
  StyleSheet.create({
    backdrop: {
      flex: 1,
      backgroundColor: COLORS.overlay,
      justifyContent: 'flex-end',
    },
  card: {
    backgroundColor: COLORS.surface,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    paddingHorizontal: SPACING.lg,
    paddingTop: 10,
    paddingBottom: SPACING.lg,
    maxHeight: '90%',
    borderTopWidth: 1,
    borderColor: COLORS.border,
  },
  grabber: {
    alignSelf: 'center',
    width: 36,
    height: 4,
    borderRadius: 2,
    backgroundColor: COLORS.borderActive,
    marginBottom: 12,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: SPACING.md,
  },
  title: {
    fontSize: 17,
    fontWeight: '700',
    color: COLORS.textPrimary,
    letterSpacing: -0.2,
  },
  closeBtn: {
    width: 32,
    height: 32,
    borderRadius: RADIUS.pill,
    backgroundColor: COLORS.surfaceElevated,
    borderWidth: 1,
    borderColor: COLORS.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  kindSwitcher: {
    flexDirection: 'row',
    backgroundColor: COLORS.bg,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: COLORS.border,
    padding: 3,
    gap: 3,
    marginBottom: SPACING.md,
  },
  kindTab: {
    flex: 1,
    paddingVertical: 8,
    borderRadius: RADIUS.sm,
    alignItems: 'center',
    justifyContent: 'center',
  },
  kindTabActive: {
    backgroundColor: COLORS.accent,
  },
  kindTabText: {
    fontSize: 13,
    fontWeight: '600',
    color: COLORS.textMuted,
  },
  kindTabTextActive: {
    color: COLORS.accentText,
    fontWeight: '700',
  },
  scrollArea: {
    maxHeight: 520,
  },
  scrollContent: {
    paddingBottom: SPACING.sm,
  },
  section: {
    marginBottom: SPACING.xs,
  },
  label: {
    fontSize: 11.5,
    fontWeight: '600',
    color: COLORS.textSecondary,
    marginTop: SPACING.md,
    marginBottom: 6,
  },
  emptyHint: {
    fontSize: 12,
    color: COLORS.amber,
    paddingVertical: 6,
  },
  input: {
    backgroundColor: COLORS.bg,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: RADIUS.md,
    paddingHorizontal: 12,
    paddingVertical: 10,
    color: COLORS.textPrimary,
    fontSize: 14,
    fontVariant: ['tabular-nums'],
  },
  selectedBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    marginTop: 8,
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: COLORS.borderActive,
    backgroundColor: COLORS.surfaceElevated,
  },
  selectedBannerText: {
    flex: 1,
    fontSize: 12.5,
    fontWeight: '600',
    color: COLORS.textPrimary,
  },
  assetScroll: {
    flexGrow: 0,
    marginTop: 8,
  },
  assetChip: {
    backgroundColor: COLORS.bg,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: RADIUS.md,
    paddingHorizontal: 11,
    paddingVertical: 8,
    marginRight: 8,
    maxWidth: 210,
  },
  assetChipName: {
    fontSize: 12,
    fontWeight: '600',
    color: COLORS.textPrimary,
  },
  assetChipMeta: {
    fontSize: 10,
    color: COLORS.textMuted,
    marginTop: 2,
  },
  chipRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  chip: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: RADIUS.sm,
    backgroundColor: COLORS.bg,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  chipActive: {
    backgroundColor: COLORS.accent,
    borderColor: COLORS.accent,
  },
  chipText: {
    fontSize: 12,
    color: COLORS.textSecondary,
    fontWeight: '600',
  },
  chipTextActive: {
    color: COLORS.accentText,
    fontWeight: '700',
  },
  twoCol: {
    flexDirection: 'row',
    gap: 8,
  },
  miniChip: {
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 6,
    backgroundColor: COLORS.bg,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  miniChipActive: {
    backgroundColor: COLORS.accent,
    borderColor: COLORS.accent,
  },
  miniChipText: {
    fontSize: 11,
    fontWeight: '600',
    color: COLORS.textSecondary,
    fontVariant: ['tabular-nums'],
  },
  miniChipTextActive: {
    color: COLORS.accentText,
    fontWeight: '700',
  },
  helperText: {
    fontSize: 11,
    color: COLORS.textMuted,
    marginTop: 6,
    lineHeight: 16,
  },
  previewBox: {
    marginTop: SPACING.md,
    backgroundColor: COLORS.bg,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: RADIUS.md,
    paddingHorizontal: 12,
    paddingVertical: 11,
    gap: 4,
  },
  previewRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  previewLabel: {
    fontSize: 12,
    color: COLORS.textSecondary,
    fontWeight: '500',
  },
  previewAmount: {
    fontSize: 16,
    fontWeight: '800',
    color: COLORS.green,
    fontVariant: ['tabular-nums'],
  },
  previewSub: {
    fontSize: 11,
    color: COLORS.textMuted,
    fontVariant: ['tabular-nums'],
  },
  actions: {
    flexDirection: 'row',
    gap: 8,
    marginTop: SPACING.md,
  },
  cancelBtn: {
    flex: 1,
    paddingVertical: 13,
    borderRadius: RADIUS.md,
    backgroundColor: COLORS.surfaceElevated,
    borderWidth: 1,
    borderColor: COLORS.border,
    alignItems: 'center',
  },
  cancelText: {
    color: COLORS.textSecondary,
    fontWeight: '600',
    fontSize: 14,
  },
  saveBtn: {
    flex: 2,
    paddingVertical: 13,
    borderRadius: RADIUS.md,
    backgroundColor: COLORS.accent,
    alignItems: 'center',
  },
  saveText: {
    color: COLORS.accentText,
    fontWeight: '700',
    fontSize: 14,
  },
  deleteBtn: {
    marginTop: 8,
    paddingVertical: 11,
    borderRadius: RADIUS.md,
    backgroundColor: COLORS.redSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  deleteText: {
    color: COLORS.red,
    fontSize: 13,
    fontWeight: '700',
  },
  pickerInputOverride: {
    backgroundColor: COLORS.bg,
    borderRadius: RADIUS.md,
    minHeight: 42,
  },
  subleaseBox: {
    marginTop: 12,
    padding: 12,
    borderRadius: RADIUS.md,
    backgroundColor: isDark ? COLORS.bg : COLORS.surfaceSoft,
    borderWidth: 1,
    borderColor: COLORS.border,
    gap: 10,
  },
  subleaseHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  subleaseTitle: {
    color: COLORS.textPrimary,
    fontSize: 13,
    fontWeight: '600',
  },
  subleaseHint: {
    color: COLORS.textMuted,
    fontSize: 11,
    lineHeight: 15,
    marginTop: 2,
  },
  subleaseRewardRow: {
    gap: 6,
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: COLORS.border,
  },
  });

export function useManualOrderStyles() {
  return useThemedStyles(createManualOrderStyles);
}
