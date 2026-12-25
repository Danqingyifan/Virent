import type { TradingPlatformCode } from '@/types/domain';

export const ORDER_SYNC_CATEGORIES = ['BUY', 'SELL', 'RENTAL'] as const;
export type OrderSyncCategory = typeof ORDER_SYNC_CATEGORIES[number];
export type OrderSyncCursors = Partial<Record<OrderSyncCategory, number>>;
export type OrderSyncSource = 'OPENAPI' | 'WEBVIEW';

export function primarySyncAccountId(platform: TradingPlatformCode): string {
  return `sub-${platform.toLowerCase()}-main`;
}

export function syncOrderKey(platform: string, accountId: string | null, category: OrderSyncCategory, externalId: string): string {
  return JSON.stringify([platform, accountId, category, externalId]);
}
