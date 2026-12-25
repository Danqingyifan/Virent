import { eq } from 'drizzle-orm';
import { ensureDatabaseInitialized, getDb } from '@/db/client';
import { appSettings } from '@/db/schema';
import {
  ORDER_SYNC_CATEGORIES,
  type OrderSyncCursors,
  type OrderSyncCategory,
  type OrderSyncSource,
} from '@/engine/orderSyncIdentity';
import type { TradingPlatformCode } from '@/types/domain';

export const ORDER_SYNC_PROGRESS_SETTING = 'platform_order_sync_progress_v2';
type Checkpoints = Record<string, { through: number; syncedAt: number }>;

function readCheckpoints(): Checkpoints {
  ensureDatabaseInitialized();
  const row = getDb().select().from(appSettings)
    .where(eq(appSettings.key, ORDER_SYNC_PROGRESS_SETTING)).get();
  try {
    const parsed: unknown = row ? JSON.parse(row.value) : {};
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed as Checkpoints;
  } catch {
    // A damaged checkpoint can be safely rebuilt by replay.
  }
  return {};
}

export function getOrderSyncCursors(platform: TradingPlatformCode, accountId: string, source: OrderSyncSource): OrderSyncCursors {
  const checkpoints = readCheckpoints();
  const cursors: OrderSyncCursors = {};
  for (const category of ORDER_SYNC_CATEGORIES) {
    const through = checkpoints[JSON.stringify([platform, accountId, source, category])]?.through;
    if (Number.isSafeInteger(through) && through > 0) cursors[category] = through;
  }
  return cursors;
}

export function recordOrderSyncProgress(params: {
  platform: TradingPlatformCode;
  accountId: string;
  source: OrderSyncSource;
  completed: readonly OrderSyncCategory[];
  seen: OrderSyncCursors;
  nowSec: number;
}): void {
  if (params.completed.length === 0) return;
  const checkpoints = readCheckpoints();
  for (const category of params.completed) {
    const key = JSON.stringify([params.platform, params.accountId, params.source, category]);
    const prior = checkpoints[key];
    checkpoints[key] = {
      through: Math.max(prior?.through || 0, params.seen[category] ?? 0),
      syncedAt: Math.max(prior?.syncedAt || 0, params.nowSec),
    };
  }
  const value = JSON.stringify(checkpoints);
  getDb().insert(appSettings)
    .values({ key: ORDER_SYNC_PROGRESS_SETTING, value, updatedAt: params.nowSec })
    .onConflictDoUpdate({ target: appSettings.key, set: { value, updatedAt: params.nowSec } }).run();
}
