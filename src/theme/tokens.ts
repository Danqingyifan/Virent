import type { Message, Translate } from '@/i18n/language';
import type { ResolvedTheme } from '@/theme/themePreference';
import {
  AssetHoldingPurpose,
  AssetStatus,
  PlatformCode,
  SettledType,
} from '@/types/domain';

export interface ThemeColors {
  bg: string;
  surface: string;
  surfaceElevated: string;
  surfaceSoft: string;
  border: string;
  borderActive: string;

  textPrimary: string;
  textSecondary: string;
  textMuted: string;

  accent: string;
  accentText: string;
  accentSoft: string;

  green: string;
  greenSoft: string;

  amber: string;
  amberSoft: string;

  red: string;
  redSoft: string;

  sky: string;
  skySoft: string;

  purple: string;
  purpleSoft: string;

  overlay: string;
  imageStage: string;
  chartGrid: string;
  onColorText: string;
}

export const DARK_COLORS: ThemeColors = {
  bg: '#09090B',
  surface: '#111114',
  surfaceElevated: '#18181B',
  surfaceSoft: '#0D0D10',
  border: '#222226',
  borderActive: '#3F3F46',

  textPrimary: '#FAFAFA',
  textSecondary: '#A1A1AA',
  textMuted: '#71717A',

  accent: '#F4F4F5',
  accentText: '#09090B',
  accentSoft: 'rgba(244, 244, 245, 0.10)',

  green: '#10B981',
  greenSoft: 'rgba(16, 185, 129, 0.14)',

  amber: '#F59E0B',
  amberSoft: 'rgba(245, 158, 11, 0.14)',

  red: '#EF4444',
  redSoft: 'rgba(239, 68, 68, 0.14)',

  sky: '#38BDF8',
  skySoft: 'rgba(56, 189, 248, 0.14)',

  purple: '#A1A1AA',
  purpleSoft: 'rgba(161, 161, 170, 0.14)',

  overlay: 'rgba(0, 0, 0, 0.72)',
  imageStage: '#0D0D10',
  chartGrid: 'rgba(161, 161, 170, 0.18)',
  onColorText: '#FFFFFF',
};

export const LIGHT_COLORS: ThemeColors = {
  bg: '#F4F4F5',
  surface: '#FFFFFF',
  surfaceElevated: '#F4F4F5',
  surfaceSoft: '#FAFAFA',
  border: '#E4E4E7',
  borderActive: '#A1A1AA',

  textPrimary: '#09090B',
  textSecondary: '#52525B',
  textMuted: '#71717A',

  accent: '#18181B',
  accentText: '#FAFAFA',
  accentSoft: 'rgba(24, 24, 27, 0.08)',

  green: '#059669',
  greenSoft: 'rgba(5, 150, 105, 0.12)',

  amber: '#D97706',
  amberSoft: 'rgba(217, 119, 6, 0.12)',

  red: '#DC2626',
  redSoft: 'rgba(220, 38, 38, 0.12)',

  sky: '#0284C7',
  skySoft: 'rgba(2, 132, 199, 0.12)',

  purple: '#52525B',
  purpleSoft: 'rgba(82, 82, 91, 0.10)',

  overlay: 'rgba(9, 9, 11, 0.45)',
  imageStage: '#F4F4F5',
  chartGrid: 'rgba(9, 9, 11, 0.08)',
  onColorText: '#FFFFFF',
};

/** Default static fallback palette (dark). Prefer `useTheme().colors` inside React components. */
export const COLORS = DARK_COLORS;

export function getColorsForTheme(theme: ResolvedTheme): ThemeColors {
  return theme === 'light' ? LIGHT_COLORS : DARK_COLORS;
}

export const SPACING = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 20,
  xxl: 24,
} as const;

export const RADIUS = {
  sm: 8,
  md: 12,
  lg: 16,
  pill: 999,
} as const;

export type StatusMetaMap = Record<
  AssetStatus,
  { label: Message; color: string; bg: string }
>;

export type HoldingPurposeMetaMap = Record<
  AssetHoldingPurpose,
  { label: Message; color: string; bg: string }
>;

export function buildStatusMeta(colors: ThemeColors): StatusMetaMap {
  return {
    RENTING: {
      label: ['租赁生息中', 'Rented'],
      color: colors.green,
      bg: colors.greenSoft,
    },
    COOLDOWN: {
      label: ['冷却保护期', 'Cooldown'],
      color: colors.amber,
      bg: colors.amberSoft,
    },
    LISTED: {
      label: ['上架待租', 'Listed'],
      color: colors.accent,
      bg: colors.accentSoft,
    },
    IN_INVENTORY: {
      label: ['在库闲置', 'In Stock'],
      color: colors.purple,
      bg: colors.purpleSoft,
    },
    SETTLED: {
      label: ['已平仓', 'Closed'],
      color: colors.textSecondary,
      bg: colors.purpleSoft,
    },
  };
}

export function buildHoldingPurposeMeta(
  colors: ThemeColors,
): HoldingPurposeMetaMap {
  return {
    RENTAL: {
      label: ['租赁', 'Rental'],
      color: colors.sky,
      bg: colors.skySoft,
    },
    APPRECIATION: {
      label: ['增值', 'Hold'],
      color: colors.amber,
      bg: colors.amberSoft,
    },
  };
}

export const STATUS_META: StatusMetaMap = buildStatusMeta(DARK_COLORS);
export const HOLDING_PURPOSE_META: HoldingPurposeMetaMap =
  buildHoldingPurposeMeta(DARK_COLORS);

export const SETTLED_META: Record<SettledType, Message> = {
  SOLD: ['主动出售', 'Sold'],
  BOUGHT_OUT: ['租客买断', 'Bought out'],
  COMPENSATED: ['违约全赔', 'Compensated'],
};

export const PLATFORM_META: Record<
  PlatformCode,
  { name: Message; short: Message; color: string }
> = {
  BUFF: { name: ['网易 BUFF', 'NetEase BUFF'], short: ['BUFF', 'BUFF'], color: '#F59E0B' },
  UUYP: { name: ['悠悠有品', 'YouYouPin'], short: ['悠悠', 'UUYP'], color: '#38BDF8' },
  C5: { name: ['C5GAME', 'C5GAME'], short: ['C5', 'C5'], color: '#10B981' },
  ECO: { name: ['ECOSteam', 'ECOSteam'], short: ['ECO', 'ECO'], color: '#A78BFA' },
  STEAM: { name: ['Steam 库存', 'Steam inventory'], short: ['Steam', 'Steam'], color: '#60A5FA' },
  OFFLINE: { name: ['线下交易', 'Offline trade'], short: ['线下', 'Offline'], color: '#94A3B8' },
  MANUAL: { name: ['手动录入', 'Manual entry'], short: ['手动', 'Manual'], color: '#94A3B8' },
};

export function formatCountdown(targetSec: number | null, nowSec: number, t: Translate): string {
  if (targetSec === null) return '';
  const diff = targetSec - nowSec;
  if (diff <= 0) return t(['已到期', 'Due']);
  const hours = Math.ceil(diff / 3600);
  if (hours < 24) return t(['剩 {0}h', '{0}h left'], hours);
  const days = Math.ceil(diff / 86400);
  return t(['剩 {0}天', '{0}d left'], days);
}

export function formatShortDate(unixSec: number): string {
  const d = new Date(unixSec * 1000);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}
