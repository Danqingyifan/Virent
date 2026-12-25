import type { Message, Translate } from '@/i18n/language';
import {
  AssetHoldingPurpose,
  AssetStatus,
  PlatformCode,
  SettledType,
} from '@/types/domain';

export const COLORS = {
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
  accentSoft: 'rgba(244, 244, 245, 0.10)',

  green: '#10B981',
  greenSoft: 'rgba(16, 185, 129, 0.14)',

  amber: '#F59E0B',
  amberSoft: 'rgba(245, 158, 11, 0.14)',

  red: '#EF4444',
  redSoft: 'rgba(239, 68, 68, 0.14)',

  purple: '#A1A1AA',
  purpleSoft: 'rgba(161, 161, 170, 0.14)',
} as const;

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

export const STATUS_META: Record<
  AssetStatus,
  { label: Message; color: string; bg: string }
> = {
  RENTING: {
    label: ['租赁生息中', 'Rented'],
    color: COLORS.green,
    bg: COLORS.greenSoft,
  },
  COOLDOWN: {
    label: ['冷却保护期', 'Cooldown'],
    color: COLORS.amber,
    bg: COLORS.amberSoft,
  },
  LISTED: {
    label: ['上架待租', 'Listed'],
    color: COLORS.accent,
    bg: COLORS.accentSoft,
  },
  IN_INVENTORY: {
    label: ['在库闲置', 'In inventory'],
    color: COLORS.purple,
    bg: COLORS.purpleSoft,
  },
  SETTLED: {
    label: ['已平仓', 'Closed'],
    color: COLORS.textSecondary,
    bg: 'rgba(148, 163, 184, 0.14)',
  },
};

export const HOLDING_PURPOSE_META: Record<
  AssetHoldingPurpose,
  { label: Message; color: string; bg: string }
> = {
  RENTAL: {
    label: ['租赁', 'Rental'],
    color: '#38BDF8',
    bg: 'rgba(56, 189, 248, 0.14)',
  },
  APPRECIATION: {
    label: ['增值', 'Hold'],
    color: COLORS.amber,
    bg: COLORS.amberSoft,
  },
};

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
