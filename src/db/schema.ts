import {
  index,
  integer,
  real,
  sqliteTable,
  text,
  uniqueIndex,
} from 'drizzle-orm/sqlite-core';
import { sql } from 'drizzle-orm';

// 1. 饰品标准字典与跨平台 ID 映射表
export const itemDictionary = sqliteTable(
  'item_dictionary',
  {
    canonicalId: text('canonical_id').primaryKey(),
    marketHashName: text('market_hash_name').notNull().unique(),
    cnName: text('cn_name').notNull(),
    weaponType: text('weapon_type').notNull(),
    exterior: text('exterior'),
    buffGoodsId: text('buff_goods_id'),
    uuypTemplateId: text('uuyp_template_id'),
    c5ItemId: text('c5_item_id'),
    ecoItemId: text('eco_item_id'),
    iconUrl: text('icon_url'),
    updatedAt: integer('updated_at').notNull(),
  },
  (table) => [
    index('idx_dict_buff_id').on(table.buffGoodsId),
    index('idx_dict_uuyp_id').on(table.uuypTemplateId),
    index('idx_dict_c5_id').on(table.c5ItemId),
    index('idx_dict_eco_id').on(table.ecoItemId),
  ],
);

// 2. 平台账号连接元数据与钱包现金快照表
export const platformAccounts = sqliteTable('platform_accounts', {
  id: text('id').primaryKey(),
  platform: text('platform').notNull().unique(),
  authMode: text('auth_mode').notNull(),
  secureCredKey: text('secure_cred_key'),
  displayAccountName: text('display_account_name'),
  isConnected: integer('is_connected').notNull().default(0),
  availableBalanceCents: integer('available_balance_cents').notNull().default(0),
  frozenBalanceCents: integer('frozen_balance_cents').notNull().default(0),
  pendingRentCents: integer('pending_rent_cents').notNull().default(0),
  lastSyncOrderTime: integer('last_sync_order_time').notNull().default(0),
  lastSyncedAt: integer('last_synced_at'),
  updatedAt: integer('updated_at').notNull(),
});

// 3. "一物一档" 核心饰品持仓主表
export const assets = sqliteTable(
  'assets',
  {
    id: text('id').primaryKey(),
    canonicalId: text('canonical_id')
      .notNull()
      .references(() => itemDictionary.canonicalId),
    fingerprintHash: text('fingerprint_hash'),
    paintWearRaw: text('paint_wear_raw'),
    paintWear: real('paint_wear'),
    paintSeed: integer('paint_seed'),
    phaseTag: text('phase_tag'),
    stickersJson: text('stickers_json'),
    currentSteamAssetId: text('current_steam_asset_id'),
    status: text('status').notNull(),
    holdingPurpose: text('holding_purpose').notNull().default('APPRECIATION'),
    costSource: text('cost_source').notNull(),
    purchasePlatform: text('purchase_platform'),
    purchaseOrderId: text('purchase_order_id'),
    purchaseTime: integer('purchase_time').notNull(),
    purchaseCostCents: integer('purchase_cost_cents').notNull().default(0),
    targetDailyRentCents: integer('target_daily_rent_cents'),
    cooldownUntil: integer('cooldown_until'),
    settledType: text('settled_type'),
    settledTime: integer('settled_time'),
    settledNetCents: integer('settled_net_cents'),
    notes: text('notes'),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (table) => [
    index('idx_assets_canonical_status').on(table.canonicalId, table.status),
  ],
);

// 4. 原始买卖与买断平仓订单流水表
export const tradeOrders = sqliteTable(
  'trade_orders',
  {
    id: text('id').primaryKey(),
    platform: text('platform').notNull(),
    externalOrderId: text('external_order_id').notNull(),
    syncAccountId: text('sync_account_id'),
    direction: text('direction').notNull(),
    assetId: text('asset_id').references(() => assets.id),
    canonicalId: text('canonical_id')
      .notNull()
      .references(() => itemDictionary.canonicalId),
    matchConfidence: text('match_confidence').notNull().default('EXACT'),
    grossAmountCents: integer('gross_amount_cents').notNull(),
    feeCents: integer('fee_cents').notNull().default(0),
    netAmountCents: integer('net_amount_cents').notNull(),
    tradeTime: integer('trade_time').notNull(),
    rawPayloadJson: text('raw_payload_json'),
    createdAt: integer('created_at').notNull(),
  },
  (table) => [
    uniqueIndex('uq_trade_platform_ext').on(
      table.platform,
      sql`COALESCE(${table.syncAccountId}, '')`,
      sql`CASE WHEN ${table.direction} = 'BUY' THEN 'BUY' ELSE 'SELL' END`,
      table.externalOrderId,
    ),
    index('idx_trade_asset').on(table.assetId),
    index('idx_trade_time').on(table.tradeTime),
    index('idx_trade_platform_ext_lookup').on(table.platform, table.externalOrderId),
  ],
);

// 5. 租赁订单明细流水表
export const rentalOrders = sqliteTable(
  'rental_orders',
  {
    id: text('id').primaryKey(),
    platform: text('platform').notNull(),
    externalLeaseId: text('external_lease_id').notNull(),
    syncAccountId: text('sync_account_id'),
    assetId: text('asset_id').references(() => assets.id),
    canonicalId: text('canonical_id')
      .notNull()
      .references(() => itemDictionary.canonicalId),
    matchConfidence: text('match_confidence').notNull().default('EXACT'),
    status: text('status').notNull(),
    leaseDays: integer('lease_days').notNull(),
    dailyRentCents: integer('daily_rent_cents').notNull(),
    grossRentCents: integer('gross_rent_cents').notNull(),
    platformFeeCents: integer('platform_fee_cents').notNull().default(0),
    isSubleased: integer('is_subleased').notNull().default(0),
    subleaseRewardCents: integer('sublease_reward_cents').notNull().default(0),
    netRentCents: integer('net_rent_cents').notNull(),
    depositCents: integer('deposit_cents').notNull().default(0),
    compensationCents: integer('compensation_cents').notNull().default(0),
    startTime: integer('start_time').notNull(),
    expectedEndTime: integer('expected_end_time').notNull(),
    actualReturnTime: integer('actual_return_time'),
    cooldownEndTime: integer('cooldown_end_time'),
    sourceUpdatedAt: integer('source_updated_at'),
    rawPayloadJson: text('raw_payload_json'),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (table) => [
    uniqueIndex('uq_rental_platform_ext').on(
      table.platform, sql`COALESCE(${table.syncAccountId}, '')`, table.externalLeaseId,
    ),
    index('idx_rental_asset').on(table.assetId),
    index('idx_rental_status').on(table.status),
    index('idx_rental_start_time').on(table.startTime),
    index('idx_rental_platform_ext_lookup').on(table.platform, table.externalLeaseId),
  ],
);

// 6. 标准化现金流台账表
export const cashflowLedger = sqliteTable(
  'cashflow_ledger',
  {
    id: text('id').primaryKey(),
    flowTime: integer('flow_time').notNull(),
    flowType: text('flow_type').notNull(),
    amountCents: integer('amount_cents').notNull(),
    assetId: text('asset_id').references(() => assets.id),
    refOrderType: text('ref_order_type'),
    refOrderId: text('ref_order_id'),
    notes: text('notes'),
    createdAt: integer('created_at').notNull(),
  },
  (table) => [
    uniqueIndex('uq_cashflow_ref').on(
      table.refOrderType,
      table.refOrderId,
      table.flowType,
    ),
    index('idx_cashflow_time').on(table.flowTime),
    index('idx_cashflow_asset').on(table.assetId),
  ],
);

// 7. 饰品实时行情缓存表
export const priceSnapshots = sqliteTable('price_snapshots', {
  canonicalId: text('canonical_id')
    .primaryKey()
    .references(() => itemDictionary.canonicalId),
  primaryPlatform: text('primary_platform').notNull().default('BUFF'),
  sellFloorCents: integer('sell_floor_cents').notNull().default(0),
  buyBidCents: integer('buy_bid_cents').notNull().default(0),
  platformPricesJson: text('platform_prices_json').notNull(),
  providerSource: text('provider_source').notNull(),
  fetchedAt: integer('fetched_at').notNull(),
});

// 8. 每日账户总净值历史快照表
export const portfolioDailyNav = sqliteTable('portfolio_daily_nav', {
  snapshotDate: text('snapshot_date').primaryKey(),
  cashTotalCents: integer('cash_total_cents').notNull(),
  inInventoryValCents: integer('in_inventory_val_cents').notNull(),
  rentingValCents: integer('renting_val_cents').notNull(),
  cooldownValCents: integer('cooldown_val_cents').notNull(),
  totalCostCents: integer('total_cost_cents').notNull(),
  cumNetRentCents: integer('cum_net_rent_cents').notNull(),
  navFloorCents: integer('nav_floor_cents').notNull(),
  navLiquidationCents: integer('nav_liquidation_cents').notNull(),
  createdAt: integer('created_at').notNull(),
});

// 9. 单品历史日价格 (K线/历史走势本地永久缓存表)
export const itemPriceHistory = sqliteTable(
  'item_price_history',
  {
    canonicalId: text('canonical_id')
      .notNull()
      .references(() => itemDictionary.canonicalId),
    priceDate: text('price_date').notNull(),
    sellFloorCents: integer('sell_floor_cents').notNull(),
    providerSource: text('provider_source').notNull(),
    fetchedAt: integer('fetched_at').notNull(),
  },
  (table) => [
    uniqueIndex('uq_item_price_history_canon_date').on(
      table.canonicalId,
      table.priceDate,
    ),
    index('idx_item_price_history_date').on(table.priceDate),
  ],
);

// 10. 单品单日分时价格缓存表 (仅保留近 72 小时，用于 1D 单日走势曲线)
export const itemIntradayPrices = sqliteTable(
  'item_intraday_prices',
  {
    canonicalId: text('canonical_id')
      .notNull()
      .references(() => itemDictionary.canonicalId),
    timestampSec: integer('timestamp_sec').notNull(),
    sellFloorCents: integer('sell_floor_cents').notNull(),
    providerSource: text('provider_source').notNull(),
    fetchedAt: integer('fetched_at').notNull(),
  },
  (table) => [
    uniqueIndex('uq_item_intraday_canon_ts').on(
      table.canonicalId,
      table.timestampSec,
    ),
    index('idx_item_intraday_ts').on(table.timestampSec),
  ],
);

// 辅助偏好配置表 (费率、估值模式等非敏感用户设置)
export const appSettings = sqliteTable('app_settings', {
  key: text('key').primaryKey(),
  value: text('value').notNull(),
  updatedAt: integer('updated_at').notNull(),
});
