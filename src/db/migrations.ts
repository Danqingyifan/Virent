import type { SQLiteDatabase } from 'expo-sqlite';
import { isC5SubleasedRentalPayload } from '@/adapters/platforms/c5Sublease';
import { DEFAULT_C5_SUBLEASE_REWARD_RATE } from '@/engine/platformFees';

export const CURRENT_SCHEMA_VERSION = 7;

const MIGRATION_V1_SQL = `
CREATE TABLE IF NOT EXISTS item_dictionary (
    canonical_id      TEXT PRIMARY KEY,
    market_hash_name  TEXT NOT NULL UNIQUE,
    cn_name           TEXT NOT NULL,
    weapon_type       TEXT NOT NULL,
    exterior          TEXT,
    buff_goods_id     TEXT,
    uuyp_template_id  TEXT,
    c5_item_id        TEXT,
    eco_item_id       TEXT,
    icon_url          TEXT,
    updated_at        INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_dict_buff_id ON item_dictionary(buff_goods_id);
CREATE INDEX IF NOT EXISTS idx_dict_uuyp_id ON item_dictionary(uuyp_template_id);

CREATE TABLE IF NOT EXISTS platform_accounts (
    id                      TEXT PRIMARY KEY,
    platform                TEXT NOT NULL UNIQUE,
    auth_mode               TEXT NOT NULL,
    secure_cred_key         TEXT,
    display_account_name    TEXT,
    is_connected            INTEGER NOT NULL DEFAULT 0,
    available_balance_cents INTEGER NOT NULL DEFAULT 0,
    frozen_balance_cents    INTEGER NOT NULL DEFAULT 0,
    pending_rent_cents      INTEGER NOT NULL DEFAULT 0,
    last_sync_order_time    INTEGER NOT NULL DEFAULT 0,
    last_synced_at          INTEGER,
    updated_at              INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS assets (
    id                      TEXT PRIMARY KEY,
    canonical_id            TEXT NOT NULL REFERENCES item_dictionary(canonical_id),
    fingerprint_hash        TEXT,
    paint_wear_raw          TEXT,
    paint_wear              REAL,
    paint_seed              INTEGER,
    phase_tag               TEXT,
    stickers_json           TEXT,
    current_steam_asset_id  TEXT,
    status                  TEXT NOT NULL,
    holding_purpose         TEXT NOT NULL DEFAULT 'APPRECIATION',
    cost_source             TEXT NOT NULL,
    purchase_platform       TEXT,
    purchase_order_id       TEXT,
    purchase_time           INTEGER NOT NULL,
    purchase_cost_cents     INTEGER NOT NULL DEFAULT 0,
    target_daily_rent_cents INTEGER,
    cooldown_until          INTEGER,
    settled_type            TEXT,
    settled_time            INTEGER,
    settled_net_cents       INTEGER,
    notes                   TEXT,
    created_at              INTEGER NOT NULL,
    updated_at              INTEGER NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_assets_fingerprint ON assets(fingerprint_hash) WHERE fingerprint_hash IS NOT NULL AND status != 'SETTLED';
CREATE INDEX IF NOT EXISTS idx_assets_canonical_status ON assets(canonical_id, status);

CREATE TABLE IF NOT EXISTS trade_orders (
    id                  TEXT PRIMARY KEY,
    platform            TEXT NOT NULL,
    external_order_id   TEXT NOT NULL,
    direction           TEXT NOT NULL,
    asset_id            TEXT REFERENCES assets(id),
    canonical_id        TEXT NOT NULL REFERENCES item_dictionary(canonical_id),
    match_confidence    TEXT NOT NULL DEFAULT 'EXACT',
    gross_amount_cents  INTEGER NOT NULL,
    fee_cents           INTEGER NOT NULL DEFAULT 0,
    net_amount_cents    INTEGER NOT NULL,
    trade_time          INTEGER NOT NULL,
    raw_payload_json    TEXT,
    created_at          INTEGER NOT NULL,
    UNIQUE(platform, external_order_id)
);

CREATE INDEX IF NOT EXISTS idx_trade_asset ON trade_orders(asset_id);
CREATE INDEX IF NOT EXISTS idx_trade_time ON trade_orders(trade_time);

CREATE TABLE IF NOT EXISTS rental_orders (
    id                  TEXT PRIMARY KEY,
    platform            TEXT NOT NULL,
    external_lease_id   TEXT NOT NULL,
    asset_id            TEXT REFERENCES assets(id),
    canonical_id        TEXT NOT NULL REFERENCES item_dictionary(canonical_id),
    match_confidence    TEXT NOT NULL DEFAULT 'EXACT',
    status              TEXT NOT NULL,
    lease_days          INTEGER NOT NULL,
    daily_rent_cents    INTEGER NOT NULL,
    gross_rent_cents    INTEGER NOT NULL,
    platform_fee_cents  INTEGER NOT NULL DEFAULT 0,
    is_subleased        INTEGER NOT NULL DEFAULT 0,
    sublease_reward_cents INTEGER NOT NULL DEFAULT 0,
    net_rent_cents      INTEGER NOT NULL,
    deposit_cents       INTEGER NOT NULL DEFAULT 0,
    compensation_cents  INTEGER NOT NULL DEFAULT 0,
    start_time          INTEGER NOT NULL,
    expected_end_time   INTEGER NOT NULL,
    actual_return_time  INTEGER,
    cooldown_end_time   INTEGER,
    raw_payload_json    TEXT,
    created_at          INTEGER NOT NULL,
    updated_at          INTEGER NOT NULL,
    UNIQUE(platform, external_lease_id)
);

CREATE INDEX IF NOT EXISTS idx_rental_asset ON rental_orders(asset_id);
CREATE INDEX IF NOT EXISTS idx_rental_status ON rental_orders(status);
CREATE INDEX IF NOT EXISTS idx_rental_start_time ON rental_orders(start_time);

CREATE TABLE IF NOT EXISTS cashflow_ledger (
    id              TEXT PRIMARY KEY,
    flow_time       INTEGER NOT NULL,
    flow_type       TEXT NOT NULL,
    amount_cents    INTEGER NOT NULL,
    asset_id        TEXT REFERENCES assets(id),
    ref_order_type  TEXT,
    ref_order_id    TEXT,
    notes           TEXT,
    created_at      INTEGER NOT NULL,
    UNIQUE(ref_order_type, ref_order_id, flow_type)
);

CREATE INDEX IF NOT EXISTS idx_cashflow_time ON cashflow_ledger(flow_time);
CREATE INDEX IF NOT EXISTS idx_cashflow_asset ON cashflow_ledger(asset_id);

CREATE TABLE IF NOT EXISTS price_snapshots (
    canonical_id          TEXT PRIMARY KEY REFERENCES item_dictionary(canonical_id),
    primary_platform      TEXT NOT NULL DEFAULT 'BUFF',
    sell_floor_cents      INTEGER NOT NULL DEFAULT 0,
    buy_bid_cents         INTEGER NOT NULL DEFAULT 0,
    platform_prices_json  TEXT NOT NULL,
    provider_source       TEXT NOT NULL,
    fetched_at            INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS portfolio_daily_nav (
    snapshot_date           TEXT PRIMARY KEY,
    cash_total_cents        INTEGER NOT NULL,
    in_inventory_val_cents  INTEGER NOT NULL,
    renting_val_cents       INTEGER NOT NULL,
    cooldown_val_cents      INTEGER NOT NULL,
    total_cost_cents        INTEGER NOT NULL,
    cum_net_rent_cents      INTEGER NOT NULL,
    nav_floor_cents         INTEGER NOT NULL,
    nav_liquidation_cents   INTEGER NOT NULL,
    created_at              INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS app_settings (
    key         TEXT PRIMARY KEY,
    value       TEXT NOT NULL,
    updated_at  INTEGER NOT NULL
);
`;

const MIGRATION_V5_SQL = `
CREATE TABLE IF NOT EXISTS item_price_history (
    canonical_id      TEXT NOT NULL REFERENCES item_dictionary(canonical_id),
    price_date        TEXT NOT NULL,
    sell_floor_cents  INTEGER NOT NULL,
    provider_source   TEXT NOT NULL,
    fetched_at        INTEGER NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_item_price_history_canon_date
    ON item_price_history(canonical_id, price_date);
CREATE INDEX IF NOT EXISTS idx_item_price_history_date
    ON item_price_history(price_date);
`;

const MIGRATION_V7_SQL = `
CREATE TABLE IF NOT EXISTS item_intraday_prices (
    canonical_id      TEXT NOT NULL REFERENCES item_dictionary(canonical_id),
    timestamp_sec     INTEGER NOT NULL,
    sell_floor_cents  INTEGER NOT NULL,
    provider_source   TEXT NOT NULL,
    fetched_at        INTEGER NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_item_intraday_canon_ts
    ON item_intraday_prices(canonical_id, timestamp_sec);
CREATE INDEX IF NOT EXISTS idx_item_intraday_ts
    ON item_intraday_prices(timestamp_sec);
`;

// Keep order IDs and asset bindings intact while replacing the platform-wide
// unique constraints. Historical orders have no recorded account until replayed.
const MIGRATION_V2_SQL = `
CREATE TABLE trade_orders_v2 (
    id TEXT PRIMARY KEY,
    platform TEXT NOT NULL,
    external_order_id TEXT NOT NULL,
    direction TEXT NOT NULL,
    asset_id TEXT REFERENCES assets(id),
    canonical_id TEXT NOT NULL REFERENCES item_dictionary(canonical_id),
    match_confidence TEXT NOT NULL DEFAULT 'EXACT',
    gross_amount_cents INTEGER NOT NULL,
    fee_cents INTEGER NOT NULL DEFAULT 0,
    net_amount_cents INTEGER NOT NULL,
    trade_time INTEGER NOT NULL,
    raw_payload_json TEXT,
    created_at INTEGER NOT NULL,
    sync_account_id TEXT
);
INSERT INTO trade_orders_v2 (
    id, platform, external_order_id, direction, asset_id, canonical_id, match_confidence,
    gross_amount_cents, fee_cents, net_amount_cents, trade_time, raw_payload_json, created_at
) SELECT id, platform, external_order_id, direction, asset_id, canonical_id, match_confidence,
    gross_amount_cents, fee_cents, net_amount_cents, trade_time, raw_payload_json, created_at FROM trade_orders;
DROP TABLE trade_orders;
ALTER TABLE trade_orders_v2 RENAME TO trade_orders;
CREATE UNIQUE INDEX uq_trade_platform_ext ON trade_orders (
    platform, COALESCE(sync_account_id, ''), CASE WHEN direction = 'BUY' THEN 'BUY' ELSE 'SELL' END, external_order_id
);
CREATE INDEX idx_trade_asset ON trade_orders(asset_id);
CREATE INDEX idx_trade_time ON trade_orders(trade_time);

CREATE TABLE rental_orders_v2 (
    id TEXT PRIMARY KEY,
    platform TEXT NOT NULL,
    external_lease_id TEXT NOT NULL,
    asset_id TEXT REFERENCES assets(id),
    canonical_id TEXT NOT NULL REFERENCES item_dictionary(canonical_id),
    match_confidence TEXT NOT NULL DEFAULT 'EXACT',
    status TEXT NOT NULL,
    lease_days INTEGER NOT NULL,
    daily_rent_cents INTEGER NOT NULL,
    gross_rent_cents INTEGER NOT NULL,
    platform_fee_cents INTEGER NOT NULL DEFAULT 0,
    is_subleased INTEGER NOT NULL DEFAULT 0,
    sublease_reward_cents INTEGER NOT NULL DEFAULT 0,
    net_rent_cents INTEGER NOT NULL,
    deposit_cents INTEGER NOT NULL DEFAULT 0,
    compensation_cents INTEGER NOT NULL DEFAULT 0,
    start_time INTEGER NOT NULL,
    expected_end_time INTEGER NOT NULL,
    actual_return_time INTEGER,
    cooldown_end_time INTEGER,
    raw_payload_json TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    sync_account_id TEXT,
    source_updated_at INTEGER
);
INSERT INTO rental_orders_v2 (
    id, platform, external_lease_id, asset_id, canonical_id, match_confidence, status,
    lease_days, daily_rent_cents, gross_rent_cents, platform_fee_cents, net_rent_cents, deposit_cents,
    compensation_cents, start_time, expected_end_time, actual_return_time, cooldown_end_time,
    raw_payload_json, created_at, updated_at
) SELECT id, platform, external_lease_id, asset_id, canonical_id, match_confidence, status,
    lease_days, daily_rent_cents, gross_rent_cents, platform_fee_cents, net_rent_cents, deposit_cents,
    compensation_cents, start_time, expected_end_time, actual_return_time, cooldown_end_time,
    raw_payload_json, created_at, updated_at FROM rental_orders;
DROP TABLE rental_orders;
ALTER TABLE rental_orders_v2 RENAME TO rental_orders;
CREATE UNIQUE INDEX uq_rental_platform_ext ON rental_orders (
    platform, COALESCE(sync_account_id, ''), external_lease_id
);
CREATE INDEX idx_rental_asset ON rental_orders(asset_id);
CREATE INDEX idx_rental_status ON rental_orders(status);
CREATE INDEX idx_rental_start_time ON rental_orders(start_time);
`;

export function backfillSubleaseFeeSplitIfNeeded(sqlite: SQLiteDatabase): void {
  const hasSettings = sqlite.getFirstSync<{ name: string }>(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'app_settings';",
  );
  const hasRentals = sqlite.getFirstSync<{ name: string }>(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'rental_orders';",
  );
  if (!hasSettings || !hasRentals) return;

  const done = sqlite.getFirstSync<{ value: string }>(
    "SELECT value FROM app_settings WHERE key = 'rental_sublease_split_v1';",
  );
  if (done?.value === 'true') return;

  const rentalCols = sqlite.getAllSync<{ name: string }>('PRAGMA table_info(rental_orders);');
  if (
    !rentalCols.some((c) => c.name === 'is_subleased') ||
    !rentalCols.some((c) => c.name === 'sublease_reward_cents')
  ) {
    return;
  }

  let rewardRate = DEFAULT_C5_SUBLEASE_REWARD_RATE;
  const feeRow = sqlite.getFirstSync<{ value: string }>(
    "SELECT value FROM app_settings WHERE key = 'fee_config';",
  );
  if (feeRow?.value) {
    try {
      const parsed = JSON.parse(feeRow.value) as { c5SubleaseRewardRate?: unknown };
      if (
        typeof parsed.c5SubleaseRewardRate === 'number' &&
        Number.isFinite(parsed.c5SubleaseRewardRate)
      ) {
        rewardRate = Math.max(0, Math.min(0.5, parsed.c5SubleaseRewardRate));
      }
    } catch {
      // keep default rate
    }
  }

  const rows = sqlite.getAllSync<{
    id: string;
    platform: string;
    external_lease_id: string | null;
    gross_rent_cents: number;
    platform_fee_cents: number;
    raw_payload_json: string | null;
  }>(
    `SELECT id, platform, external_lease_id, gross_rent_cents, platform_fee_cents, raw_payload_json
     FROM rental_orders
     WHERE is_subleased = 0 AND sublease_reward_cents = 0;`,
  );

  for (const row of rows) {
    if (
      row.platform !== 'C5' ||
      !isC5SubleasedRentalPayload(row.raw_payload_json, row.external_lease_id)
    ) {
      continue;
    }
    if (row.gross_rent_cents > 0 && row.platform_fee_cents > 0) {
      const expectedReward = Math.round(row.gross_rent_cents * rewardRate);
      const nextReward = Math.min(row.platform_fee_cents, expectedReward);
      const nextPlatformFee = row.platform_fee_cents - nextReward;
      sqlite.runSync(
        `UPDATE rental_orders
         SET is_subleased = 1, platform_fee_cents = ?, sublease_reward_cents = ?
         WHERE id = ?;`,
        [nextPlatformFee, nextReward, row.id],
      );
    } else {
      sqlite.runSync(
        `UPDATE rental_orders SET is_subleased = 1 WHERE id = ?;`,
        [row.id],
      );
    }
  }

  const nowSec = Math.floor(Date.now() / 1000);
  sqlite.runSync(
    `INSERT INTO app_settings (key, value, updated_at)
     VALUES ('rental_sublease_split_v1', 'true', ?)
     ON CONFLICT(key) DO UPDATE SET value = 'true', updated_at = excluded.updated_at;`,
    [nowSec],
  );
}

export function runDatabaseMigrations(sqlite: SQLiteDatabase): void {
  try {
    sqlite.execSync('PRAGMA journal_mode = WAL;');
  } catch {
    // Web WASM VFS may not support WAL mode; default journal mode works safely.
  }
  try {
    sqlite.execSync('PRAGMA busy_timeout = 5000;');
  } catch {
    // Ignore on runtimes that do not support busy_timeout
  }
  sqlite.execSync('PRAGMA foreign_keys = ON;');

  const row = sqlite.getFirstSync<{ user_version: number }>(
    'PRAGMA user_version;',
  );
  const currentVersion = row?.user_version ?? 0;

  const tableCheck = sqlite.getFirstSync<{ name: string }>(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'item_dictionary';",
  );
  const hasHoldingPurpose = (() => {
    if (!tableCheck) return false;
    const cols = sqlite.getAllSync<{ name: string }>('PRAGMA table_info(assets);');
    return cols.some((col) => col.name === 'holding_purpose');
  })();
  const hasRentalTable = Boolean(
    sqlite.getFirstSync<{ name: string }>(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'rental_orders';",
    ),
  );
  const hasRentalSubleaseCols = (() => {
    if (!tableCheck || !hasRentalTable) return true;
    const cols = sqlite.getAllSync<{ name: string }>('PRAGMA table_info(rental_orders);');
    return (
      cols.some((col) => col.name === 'is_subleased') &&
      cols.some((col) => col.name === 'sublease_reward_cents')
    );
  })();
  const hasPriceHistoryTable = Boolean(
    sqlite.getFirstSync<{ name: string }>(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'item_price_history';",
    ),
  );
  const hasIntradayPriceTable = Boolean(
    sqlite.getFirstSync<{ name: string }>(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'item_intraday_prices';",
    ),
  );

  if (
    currentVersion < CURRENT_SCHEMA_VERSION ||
    !tableCheck ||
    !hasHoldingPurpose ||
    !hasRentalSubleaseCols ||
    !hasPriceHistoryTable ||
    !hasIntradayPriceTable
  ) {
    sqlite.withTransactionSync(() => {
      if (currentVersion < 1 || !tableCheck) sqlite.execSync(MIGRATION_V1_SQL);
      if (currentVersion < 2 || !tableCheck) sqlite.execSync(MIGRATION_V2_SQL);
      sqlite.execSync(MIGRATION_V5_SQL);
      sqlite.execSync(MIGRATION_V7_SQL);
      const assetCols = sqlite.getAllSync<{ name: string }>('PRAGMA table_info(assets);');
      if (!assetCols.some((col) => col.name === 'holding_purpose')) {
        sqlite.execSync(
          "ALTER TABLE assets ADD COLUMN holding_purpose TEXT NOT NULL DEFAULT 'APPRECIATION';",
        );
      }
      const hasRentalsNow = Boolean(
        sqlite.getFirstSync<{ name: string }>(
          "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'rental_orders';",
        ),
      );
      if (hasRentalsNow) {
        const rentalCols = sqlite.getAllSync<{ name: string }>(
          'PRAGMA table_info(rental_orders);',
        );
        if (!rentalCols.some((col) => col.name === 'is_subleased')) {
          sqlite.execSync(
            'ALTER TABLE rental_orders ADD COLUMN is_subleased INTEGER NOT NULL DEFAULT 0;',
          );
        }
        if (!rentalCols.some((col) => col.name === 'sublease_reward_cents')) {
          sqlite.execSync(
            'ALTER TABLE rental_orders ADD COLUMN sublease_reward_cents INTEGER NOT NULL DEFAULT 0;',
          );
        }
      }
      if (currentVersion < 6 || !tableCheck) {
        const hasTable = (name: string) =>
          Boolean(
            sqlite.getFirstSync<{ name: string }>(
              "SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?;",
              [name],
            ),
          );
        if (hasTable('assets')) {
          sqlite.execSync(`
            DROP INDEX IF EXISTS idx_assets_fingerprint;
            CREATE UNIQUE INDEX IF NOT EXISTS idx_assets_fingerprint
              ON assets(fingerprint_hash)
              WHERE fingerprint_hash IS NOT NULL AND status != 'SETTLED';
          `);
        }
        if (hasTable('item_dictionary')) {
          sqlite.execSync(`
            CREATE INDEX IF NOT EXISTS idx_dict_c5_id ON item_dictionary(c5_item_id);
            CREATE INDEX IF NOT EXISTS idx_dict_eco_id ON item_dictionary(eco_item_id);
          `);
        }
        if (hasTable('trade_orders')) {
          sqlite.execSync(`
            CREATE INDEX IF NOT EXISTS idx_trade_platform_ext_lookup ON trade_orders(platform, external_order_id);
            CREATE INDEX IF NOT EXISTS idx_trade_match_conf ON trade_orders(match_confidence)
              WHERE match_confidence IN ('PENDING_CONFIRM', 'IGNORED');
          `);
        }
        if (hasTable('rental_orders')) {
          sqlite.execSync(`
            CREATE INDEX IF NOT EXISTS idx_rental_platform_ext_lookup ON rental_orders(platform, external_lease_id);
            CREATE INDEX IF NOT EXISTS idx_rental_match_conf ON rental_orders(match_confidence)
              WHERE match_confidence IN ('PENDING_CONFIRM', 'IGNORED');
          `);
        }
      }
      sqlite.execSync(`PRAGMA user_version = ${CURRENT_SCHEMA_VERSION};`);
      backfillSubleaseFeeSplitIfNeeded(sqlite);
    });
  } else {
    sqlite.withTransactionSync(() => {
      backfillSubleaseFeeSplitIfNeeded(sqlite);
    });
  }
}
