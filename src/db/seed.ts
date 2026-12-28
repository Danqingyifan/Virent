import { ensureDatabaseInitialized, getDb, getSqliteDb } from '@/db/client';
import { eq, inArray } from 'drizzle-orm';
import { ORDER_SYNC_PROGRESS_SETTING } from '@/db/repositories/orderSyncProgress';
import { invalidateItemPriceHistoryCache } from '@/db/repositories/priceHistoryRepo';
import {
  appSettings,
  assets,
  cashflowLedger,
  itemDictionary,
  itemIntradayPrices,
  itemPriceHistory,
  platformAccounts,
  portfolioDailyNav,
  priceSnapshots,
  rentalOrders,
  tradeOrders,
} from '@/db/schema';
import { computeFingerprintHash } from '@/engine/fingerprint';
import { getLocalDayBounds, toLocalDateKey } from '@/engine/navHistory';
import type { AttachedStickerRecord, WithdrawalRecord } from '@/types/domain';
import dictionarySeed from '../../assets/seed/marketplace-ids.json';

const DAY = 86400;

interface SeedDictItem {
  canonicalId: string;
  marketHashName: string;
  cnName: string;
  weaponType: string;
  exterior: string;
  buffGoodsId: string;
  uuypTemplateId: string;
  c5ItemId: string;
  ecoItemId: string;
}

const EXTRA_DEMO_DICT_ITEMS: SeedDictItem[] = [
  {
    canonicalId: 'case-kilowatt',
    marketHashName: 'Kilowatt Case',
    cnName: '千瓦武器箱',
    weaponType: 'OTHER',
    exterior: 'NONE',
    buffGoodsId: '956372',
    uuypTemplateId: '108390',
    c5ItemId: '553620102',
    ecoItemId: '30101',
  },
  {
    canonicalId: 'sticker-navi-stockholm21-holo',
    marketHashName: 'Sticker | Natus Vincere (Holo) | Stockholm 2021',
    cnName: '印花 | Natus Vincere (全息) | 2021年斯德哥尔摩锦标赛',
    weaponType: 'OTHER',
    exterior: 'NONE',
    buffGoodsId: '871950',
    uuypTemplateId: '74810',
    c5ItemId: '553561420',
    ecoItemId: '30201',
  },
  {
    canonicalId: 'sticker-c9-cologne14-holo',
    marketHashName: 'Sticker | Cloud9 (Holo) | Cologne 2014',
    cnName: '印花 | Cloud9 (全息) | 2014年科隆锦标赛',
    weaponType: 'OTHER',
    exterior: 'NONE',
    buffGoodsId: '40225',
    uuypTemplateId: '8912',
    c5ItemId: '553420810',
    ecoItemId: '30202',
  },
];

const DEFAULT_PRICES_CENTS: Record<
  string,
  { buffFloor: number; buffBid: number; uuypFloor: number; c5Floor: number }
> = {
  'bfk-doppler-fn': { buffFloor: 965000, buffBid: 942000, uuypFloor: 972000, c5Floor: 968000 },
  'karambit-fade-fn': { buffFloor: 1480000, buffBid: 1445000, uuypFloor: 1495000, c5Floor: 1488000 },
  'm9-tiger-tooth-fn': { buffFloor: 512000, buffBid: 498000, uuypFloor: 516000, c5Floor: 510000 },
  'talon-slaughter-mw': { buffFloor: 332000, buffBid: 320000, uuypFloor: 336000, c5Floor: 331000 },
  'bayonet-lore-ft': { buffFloor: 248000, buffBid: 239000, uuypFloor: 251000, c5Floor: 247000 },
  'sport-gloves-vice-ft': { buffFloor: 425000, buffBid: 412000, uuypFloor: 430000, c5Floor: 423000 },
  'sport-gloves-amphibious-ft': { buffFloor: 368000, buffBid: 356000, uuypFloor: 372000, c5Floor: 366000 },
  'driver-gloves-snow-leopard-ft': { buffFloor: 289000, buffBid: 279000, uuypFloor: 293000, c5Floor: 288000 },
  'ak47-vulcan-mw': { buffFloor: 228000, buffBid: 220000, uuypFloor: 231000, c5Floor: 226000 },
  'ak47-bloodsport-fn': { buffFloor: 98500, buffBid: 95000, uuypFloor: 99800, c5Floor: 98000 },
  'ak47-inheritance-mw': { buffFloor: 126000, buffBid: 121000, uuypFloor: 127500, c5Floor: 125500 },
  'ak47-fuel-injector-ft': { buffFloor: 112000, buffBid: 108000, uuypFloor: 113500, c5Floor: 111500 },
  'm4a1s-printstream-mw': { buffFloor: 131000, buffBid: 126000, uuypFloor: 133000, c5Floor: 130500 },
  'm4a1s-blue-phosphor-fn': { buffFloor: 465000, buffBid: 452000, uuypFloor: 470000, c5Floor: 463000 },
  'm4a4-emperor-fn': { buffFloor: 74500, buffBid: 71800, uuypFloor: 75500, c5Floor: 74000 },
  'awp-asiimov-ft': { buffFloor: 81500, buffBid: 79000, uuypFloor: 82500, c5Floor: 81000 },
  'awp-wildfire-mw': { buffFloor: 58500, buffBid: 56200, uuypFloor: 59200, c5Floor: 58000 },
  'usps-printstream-mw': { buffFloor: 48800, buffBid: 47000, uuypFloor: 49500, c5Floor: 48500 },
  'deagle-printstream-mw': { buffFloor: 36500, buffBid: 35000, uuypFloor: 37200, c5Floor: 36200 },
  'glock-gamma-doppler-fn': { buffFloor: 42000, buffBid: 40500, uuypFloor: 42800, c5Floor: 41800 },
  'case-kilowatt': { buffFloor: 740, buffBid: 710, uuypFloor: 750, c5Floor: 740 },
  'sticker-navi-stockholm21-holo': { buffFloor: 14600, buffBid: 13900, uuypFloor: 14800, c5Floor: 14500 },
  'sticker-c9-cologne14-holo': { buffFloor: 24500, buffBid: 23000, uuypFloor: 24800, c5Floor: 24200 },
};

const LEDGER_SCOPED_SETTING_KEYS = [
  ORDER_SYNC_PROGRESS_SETTING,
  'withdrawal_records_json',
  'deposit_records_json',
  'ignored_external_order_keys',
  'ignored_steam_asset_ids',
  'ignored_entries_meta',
  'fee_locked_rental_ids',
  'fee_locked_trade_ids',
  'deleted_asset_snapshots_json',
] as const;

export function ensureBasePlatformAccounts(
  nowSec = Math.floor(Date.now() / 1000),
): void {
  ensureDatabaseInitialized();
  const db = getDb();
  const sqliteDb = getSqliteDb();
  const baseAccounts = [
    { id: 'BUFF', platform: 'BUFF', authMode: 'WEBVIEW', secureCredKey: 'cred_buff_session_cookie' },
    { id: 'UUYP', platform: 'UUYP', authMode: 'WEBVIEW', secureCredKey: 'cred_uuyp_bearer_token' },
    { id: 'C5', platform: 'C5', authMode: 'WEBVIEW', secureCredKey: null },
    { id: 'ECO', platform: 'ECO', authMode: 'WEBVIEW', secureCredKey: null },
    { id: 'STEAM', platform: 'STEAM', authMode: 'PUBLIC_ID', secureCredKey: 'cred_steam_id64' },
  ];

  sqliteDb.withTransactionSync(() => {
    for (const acc of baseAccounts) {
      db.insert(platformAccounts)
        .values({
          id: acc.id,
          platform: acc.platform,
          authMode: acc.authMode,
          secureCredKey: acc.secureCredKey,
          displayAccountName: null,
          isConnected: 0,
          availableBalanceCents: 0,
          frozenBalanceCents: 0,
          pendingRentCents: 0,
          lastSyncOrderTime: 0,
          lastSyncedAt: null,
          updatedAt: nowSec,
        })
        .onConflictDoNothing()
        .run();
    }
  });
}

export function seedBaseReferenceData(nowSec = Math.floor(Date.now() / 1000)): void {
  ensureDatabaseInitialized();
  const db = getDb();
  const sqliteDb = getSqliteDb();
  const dictItems: SeedDictItem[] = [
    ...(dictionarySeed as SeedDictItem[]),
    ...EXTRA_DEMO_DICT_ITEMS,
  ];

  sqliteDb.withTransactionSync(() => {
    for (const item of dictItems) {
      db.insert(itemDictionary)
        .values({
          canonicalId: item.canonicalId,
          marketHashName: item.marketHashName,
          cnName: item.cnName,
          weaponType: item.weaponType,
          exterior: item.exterior,
          buffGoodsId: item.buffGoodsId,
          uuypTemplateId: item.uuypTemplateId,
          c5ItemId: item.c5ItemId,
          ecoItemId: item.ecoItemId,
          iconUrl: null,
          updatedAt: nowSec,
        })
        .onConflictDoNothing()
        .run();

      const price = DEFAULT_PRICES_CENTS[item.canonicalId];
      if (price) {
        db.insert(priceSnapshots)
          .values({
            canonicalId: item.canonicalId,
            primaryPlatform: 'BUFF',
            sellFloorCents: price.buffFloor,
            buyBidCents: price.buffBid,
            platformPricesJson: JSON.stringify({
              BUFF: {
                platform: 'BUFF',
                sellFloorCents: price.buffFloor,
                buyBidCents: price.buffBid,
                updatedAt: nowSec,
              },
              UUYP: {
                platform: 'UUYP',
                sellFloorCents: price.uuypFloor,
                buyBidCents: Math.round(price.uuypFloor * 0.96),
                updatedAt: nowSec,
              },
              C5: {
                platform: 'C5',
                sellFloorCents: price.c5Floor,
                buyBidCents: Math.round(price.c5Floor * 0.96),
                updatedAt: nowSec,
              },
            }),
            providerSource: 'SEED',
            fetchedAt: nowSec,
          })
          .onConflictDoNothing()
          .run();
      }
    }
  });

  ensureBasePlatformAccounts(nowSec);
}

export function clearAllPortfolioData(nowSec = Math.floor(Date.now() / 1000)): void {
  ensureDatabaseInitialized();
  const db = getDb();
  const sqliteDb = getSqliteDb();
  sqliteDb.withTransactionSync(() => {
    db.delete(cashflowLedger).run();
    db.delete(rentalOrders).run();
    db.delete(tradeOrders).run();
    db.delete(assets).run();
    db.delete(priceSnapshots).run();
    db.delete(itemIntradayPrices).run();
    db.delete(itemPriceHistory).run();
    invalidateItemPriceHistoryCache();
    db.delete(portfolioDailyNav).run();
    db.delete(itemDictionary).run();
    db.delete(appSettings)
      .where(inArray(appSettings.key, [...LEDGER_SCOPED_SETTING_KEYS]))
      .run();

    // Preserve configured platform web accounts (keeping native WebView Multi-Profile IDs intact)
    // while zeroing only their ledger wallet balances and last sync timestamps.
    const subAccRow = db
      .select()
      .from(appSettings)
      .where(eq(appSettings.key, 'platform_sub_accounts_v1'))
      .get();
    if (subAccRow?.value) {
      try {
        const parsed = JSON.parse(subAccRow.value) as unknown;
        if (Array.isArray(parsed)) {
          const resetSubs = parsed
            .filter((item) => item && typeof item === 'object')
            .map((raw) => {
              const item = raw as Record<string, unknown>;
              return {
                id: item.id,
                platform: item.platform,
                label: item.label,
                availableBalanceCents: 0,
                pendingRentCents: 0,
                frozenBalanceCents: 0,
                lastSyncedAt: null,
              };
            });
          db.insert(appSettings)
            .values({
              key: 'platform_sub_accounts_v1',
              value: JSON.stringify(resetSubs),
              updatedAt: nowSec,
            })
            .onConflictDoUpdate({
              target: appSettings.key,
              set: { value: JSON.stringify(resetSubs), updatedAt: nowSec },
            })
            .run();
        }
      } catch {
        // leave malformed setting untouched
      }
    }

    // Preserve bound Steam accounts while resetting only scan timestamps/counts.
    const steamRow = db
      .select()
      .from(appSettings)
      .where(eq(appSettings.key, 'steam_accounts_json'))
      .get();
    if (steamRow?.value) {
      try {
        const parsed = JSON.parse(steamRow.value) as unknown;
        if (Array.isArray(parsed)) {
          const resetSteam = parsed
            .filter((item) => item && typeof item === 'object')
            .map((raw) => {
              const item = raw as Record<string, unknown>;
              return {
                steamId64: item.steamId64,
                label: item.label,
                lastSyncedAt: null,
                lastScannedCount: 0,
              };
            });
          db.insert(appSettings)
            .values({
              key: 'steam_accounts_json',
              value: JSON.stringify(resetSteam),
              updatedAt: nowSec,
            })
            .onConflictDoUpdate({
              target: appSettings.key,
              set: { value: JSON.stringify(resetSteam), updatedAt: nowSec },
            })
            .run();
        }
      } catch {
        // leave malformed setting untouched
      }
    }

    sqliteDb.runSync(
      `UPDATE platform_accounts
       SET available_balance_cents = 0,
           frozen_balance_cents = 0,
           pending_rent_cents = 0,
           is_connected = 0,
           last_sync_order_time = 0,
           last_synced_at = NULL,
           updated_at = ?`,
      [nowSec],
    );

    db.insert(appSettings)
      .values({ key: 'demo_seeded', value: 'cleared', updatedAt: nowSec })
      .onConflictDoUpdate({
        target: appSettings.key,
        set: { value: 'cleared', updatedAt: nowSec },
      })
      .run();
  });

  ensureBasePlatformAccounts(nowSec);
}

/**
 * Deterministic 1-year daily/3-day historical K-line and today's 1D intraday
 * curve generator for demo items so Overview (1D..MAX), Holdings Movers,
 * single-asset K-line charts, and 1W/1Y Range bars work out of the box offline.
 */
interface DemoCurveProfile {
  /** Relative price 365 days ago compared to current floor (e.g. 0.86 = +16% over 1Y) */
  startRatio: number;
  /** Mid-year bulge/dip amplitude */
  midShift: number;
  /** Volatility ratio for multi-harmonic waves */
  volatility: number;
  /** Deterministic phase offset */
  phase: number;
  /** Today's intraday open ratio vs live floor (e.g. 0.985 => +1.5% today) */
  intradayOpenRatio: number;
}

const DEMO_CURVE_PROFILES: Record<string, DemoCurveProfile> = {
  'bfk-doppler-fn': { startRatio: 0.87, midShift: 0.03, volatility: 0.032, phase: 0.4, intradayOpenRatio: 0.986 },
  'm9-tiger-tooth-fn': { startRatio: 0.89, midShift: -0.02, volatility: 0.028, phase: 1.3, intradayOpenRatio: 0.991 },
  'sport-gloves-vice-ft': { startRatio: 0.85, midShift: 0.04, volatility: 0.038, phase: 2.1, intradayOpenRatio: 0.982 },
  'ak47-vulcan-mw': { startRatio: 0.84, midShift: 0.02, volatility: 0.035, phase: 2.9, intradayOpenRatio: 0.989 },
  'ak47-bloodsport-fn': { startRatio: 0.88, midShift: 0.025, volatility: 0.03, phase: 3.6, intradayOpenRatio: 0.984 },
  'm4a1s-printstream-mw': { startRatio: 1.04, midShift: 0.14, volatility: 0.04, phase: 4.4, intradayOpenRatio: 1.018 },
  'awp-asiimov-ft': { startRatio: 0.91, midShift: -0.015, volatility: 0.024, phase: 5.1, intradayOpenRatio: 0.994 },
  'usps-printstream-mw': { startRatio: 0.86, midShift: 0.03, volatility: 0.034, phase: 0.9, intradayOpenRatio: 0.988 },
  'deagle-printstream-mw': { startRatio: 0.9, midShift: 0.01, volatility: 0.03, phase: 1.8, intradayOpenRatio: 1.007 },
  'm4a1s-blue-phosphor-fn': { startRatio: 0.79, midShift: 0.03, volatility: 0.036, phase: 2.5, intradayOpenRatio: 0.978 },
  'case-kilowatt': { startRatio: 0.66, midShift: -0.04, volatility: 0.055, phase: 3.3, intradayOpenRatio: 0.968 },
  'sticker-navi-stockholm21-holo': { startRatio: 0.72, midShift: 0.05, volatility: 0.06, phase: 4.1, intradayOpenRatio: 0.975 },
  'ak47-inheritance-mw': { startRatio: 0.86, midShift: 0.02, volatility: 0.032, phase: 4.8, intradayOpenRatio: 0.995 },
  'awp-wildfire-mw': { startRatio: 0.83, midShift: 0.05, volatility: 0.035, phase: 5.6, intradayOpenRatio: 0.992 },
};

function computeDemoHistoricalPriceCents(
  liveFloorCents: number,
  profile: DemoCurveProfile,
  daysAgo: number,
): number {
  if (daysAgo <= 0) return liveFloorCents;
  const totalDays = 365;
  const progress = Math.max(0, Math.min(1, (totalDays - daysAgo) / totalDays));
  const linearBase = profile.startRatio + (1 - profile.startRatio) * progress;
  const bell = Math.sin(progress * Math.PI);
  const midCurve = profile.midShift * bell;
  const wave =
    (Math.sin(progress * Math.PI * 6 + profile.phase) * 0.55 +
      Math.sin(progress * Math.PI * 15 + profile.phase * 1.7) * 0.3 +
      Math.cos(progress * Math.PI * 29 + profile.phase * 0.6) * 0.15) *
    profile.volatility *
    Math.min(1, daysAgo / 5);
  const ratio = Math.max(0.45, linearBase + midCurve + wave);
  return Math.max(10, Math.round(liveFloorCents * ratio));
}

/**
 * Seeds a showcase CS2 rental & holding portfolio across BUFF / UUYP / C5 / ECO:
 * - Both RENTAL (income) and APPRECIATION (Hold) pools
 * - Stacked multi-lot positions (3x Bloodsport mixed status, 10x Kilowatt Case, 6x NaVi Holo)
 * - Attached 4x sticker craft cost breakdown on AK-47 Vulcan
 * - All 5 asset states, cooldown 24h alert, expiring lease alert, low-efficiency alert, orphan cost alert
 * - Both BOUGHT_OUT and SOLD closed orders, C5 sublease reward leases, and withdrawal records
 * - Full 1-year K-line history + today's 1D intraday series for every demo item
 */
export function seedDemoPortfolio(nowSec = Math.floor(Date.now() / 1000)): void {
  ensureDatabaseInitialized();
  const db = getDb();
  const sqliteDb = getSqliteDb();
  clearAllPortfolioData(nowSec);
  seedBaseReferenceData(nowSec);

  sqliteDb.withTransactionSync(() => {
    // Platform wallet balances (keep BUFF at 128000 for integration tests)
    const wallets = [
      { id: 'BUFF', name: '演示账号 (BUFF)', avail: 128000, frozen: 0, pending: 0 },
      { id: 'UUYP', name: '演示账号 (悠悠)', avail: 86500, frozen: 20000, pending: 14800 },
      { id: 'C5', name: '演示账号 (C5)', avail: 42000, frozen: 0, pending: 3200 },
      { id: 'ECO', name: '演示账号 (ECO)', avail: 31000, frozen: 0, pending: 0 },
    ];
    for (const w of wallets) {
      sqliteDb.runSync(
        `UPDATE platform_accounts
         SET display_account_name = ?, is_connected = 1,
             available_balance_cents = ?, frozen_balance_cents = ?,
             pending_rent_cents = ?, last_synced_at = ?, updated_at = ?
         WHERE id = ?`,
        [w.name, w.avail, w.frozen, w.pending, nowSec - 600, nowSec, w.id],
      );
    }

    const vulcanBuyTime = nowSec - 120 * DAY;
    const vulcanStickers: AttachedStickerRecord[] = [1, 2, 3, 4].map((slot) => ({
      id: `demo-stk-vulcan-${slot}`,
      canonicalId: 'sticker-c9-cologne14-holo',
      name: 'Sticker | Cloud9 (Holo) | Cologne 2014',
      costCents: 12000,
      purchaseTime: vulcanBuyTime,
      purchasePlatform: 'BUFF',
      attachedAt: vulcanBuyTime,
    }));

    interface DemoAssetSeed {
      id: string;
      canonicalId: string;
      wearRaw: string | null;
      seed: number | null;
      phaseTag: string | null;
      stickersJson?: string | null;
      status: string;
      holdingPurpose: 'RENTAL' | 'APPRECIATION';
      costSource: string;
      buyPlatform: string | null;
      buyTime: number;
      costCents: number;
      targetRent: number | null;
      cooldownUntil: number | null;
      settledType: string | null;
      settledTime: number | null;
      settledNet: number | null;
      settledGross?: number | null;
      settledFee?: number | null;
      settledPlatform?: string;
      notes: string;
    }

    const demoAssets: DemoAssetSeed[] = [
      // === RENTAL POOL (11 active assets, 9 stacked cards) ===
      {
        id: 'demo-asset-bfk',
        canonicalId: 'bfk-doppler-fn',
        wearRaw: '0.01142891023481',
        seed: 512,
        phaseTag: 'Phase 2',
        status: 'RENTING',
        holdingPurpose: 'RENTAL',
        costSource: 'SYNCED',
        buyPlatform: 'BUFF',
        buyTime: nowSec - 135 * DAY,
        costCents: 920000,
        targetRent: 1180,
        cooldownUntil: null,
        settledType: null,
        settledTime: null,
        settledNet: null,
        notes: '高光泽粉红 P2，悠悠长短租最稳主力刀',
      },
      {
        id: 'demo-asset-m9',
        canonicalId: 'm9-tiger-tooth-fn',
        wearRaw: '0.01891234561234',
        seed: 221,
        phaseTag: null,
        status: 'RENTING',
        holdingPurpose: 'RENTAL',
        costSource: 'SYNCED',
        buyPlatform: 'C5',
        buyTime: nowSec - 110 * DAY,
        costCents: 485000,
        targetRent: 620,
        cooldownUntil: null,
        settledType: null,
        settledTime: null,
        settledNet: null,
        notes: 'C5 捡漏低磨损虎牙',
      },
      {
        id: 'demo-asset-vice',
        canonicalId: 'sport-gloves-vice-ft',
        wearRaw: '0.26149081234567',
        seed: 784,
        phaseTag: 'Clean Knuckles',
        status: 'COOLDOWN',
        holdingPurpose: 'RENTAL',
        costSource: 'SYNCED',
        buyPlatform: 'UUYP',
        buyTime: nowSec - 98 * DAY,
        costCents: 398000,
        targetRent: 560,
        cooldownUntil: nowSec + 14 * 3600, // triggers 24h cooldown alert
        settledType: null,
        settledTime: null,
        settledNet: null,
        notes: '刚归还进入最后 14 小时冷却',
      },
      {
        id: 'demo-asset-vulcan',
        canonicalId: 'ak47-vulcan-mw',
        wearRaw: '0.08941234567891',
        seed: 412,
        phaseTag: '4x Holo',
        stickersJson: JSON.stringify(vulcanStickers),
        status: 'RENTING',
        holdingPurpose: 'RENTAL',
        costSource: 'SYNCED',
        buyPlatform: 'BUFF',
        buyTime: vulcanBuyTime,
        costCents: 215000,
        targetRent: 340,
        cooldownUntil: null,
        settledType: null,
        settledTime: null,
        settledNet: null,
        notes: '火神高息王牌，基本无缝续租',
      },
      {
        id: 'demo-asset-m4ps',
        canonicalId: 'm4a1s-printstream-mw',
        wearRaw: '0.11420091827364',
        seed: 903,
        phaseTag: null,
        status: 'LISTED',
        holdingPurpose: 'RENTAL',
        costSource: 'SYNCED',
        buyPlatform: 'ECO',
        buyTime: nowSec - 85 * DAY,
        costCents: 146000,
        targetRent: 165,
        cooldownUntil: null,
        settledType: null,
        settledTime: null,
        settledNet: null,
        notes: '近期挂单偏贵空置较久，考虑降价或换仓',
      },
      // Stacked 3x AK-47 Bloodsport (2 RENTING + 1 IN_INVENTORY => mixed status position)
      {
        id: 'demo-asset-bloodsport',
        canonicalId: 'ak47-bloodsport-fn',
        wearRaw: '0.03219876543210',
        seed: 118,
        phaseTag: null,
        status: 'RENTING',
        holdingPurpose: 'RENTAL',
        costSource: 'SYNCED',
        buyPlatform: 'C5',
        buyTime: nowSec - 95 * DAY,
        costCents: 92000,
        targetRent: 175,
        cooldownUntil: null,
        settledType: null,
        settledTime: null,
        settledNet: null,
        notes: '千元档高周转主战 AK',
      },
      {
        id: 'demo-asset-bloodsport-2',
        canonicalId: 'ak47-bloodsport-fn',
        wearRaw: '0.04182345619012',
        seed: 605,
        phaseTag: null,
        status: 'RENTING',
        holdingPurpose: 'RENTAL',
        costSource: 'SYNCED',
        buyPlatform: 'BUFF',
        buyTime: nowSec - 68 * DAY,
        costCents: 94500,
        targetRent: 175,
        cooldownUntil: null,
        settledType: null,
        settledTime: null,
        settledNet: null,
        notes: '分批加仓同款高周转主战 AK',
      },
      {
        id: 'demo-asset-bloodsport-3',
        canonicalId: 'ak47-bloodsport-fn',
        wearRaw: '0.05529018273645',
        seed: 892,
        phaseTag: null,
        status: 'IN_INVENTORY',
        holdingPurpose: 'RENTAL',
        costSource: 'SYNCED',
        buyPlatform: 'UUYP',
        buyTime: nowSec - 42 * DAY,
        costCents: 91000,
        targetRent: 175,
        cooldownUntil: null,
        settledType: null,
        settledTime: null,
        settledNet: null,
        notes: '刚结束冷却，待挂单续租',
      },
      {
        id: 'demo-asset-asiimov',
        canonicalId: 'awp-asiimov-ft',
        wearRaw: '0.24519823451234',
        seed: 337,
        phaseTag: null,
        status: 'IN_INVENTORY',
        holdingPurpose: 'RENTAL',
        costSource: 'SYNCED',
        buyPlatform: 'BUFF',
        buyTime: nowSec - 105 * DAY,
        costCents: 78000,
        targetRent: 130,
        cooldownUntil: null,
        settledType: null,
        settledTime: null,
        settledNet: null,
        notes: '经典硬通货，待重新上架',
      },
      {
        id: 'demo-asset-usps',
        canonicalId: 'usps-printstream-mw',
        wearRaw: '0.09812345678901',
        seed: 604,
        phaseTag: null,
        status: 'COOLDOWN',
        holdingPurpose: 'RENTAL',
        costSource: 'SYNCED',
        buyPlatform: 'BUFF',
        buyTime: nowSec - 72 * DAY,
        costCents: 46000,
        targetRent: 85,
        cooldownUntil: nowSec + 4 * DAY,
        settledType: null,
        settledTime: null,
        settledNet: null,
        notes: '百元档高年化手枪皮',
      },
      {
        id: 'demo-asset-orphan',
        canonicalId: 'deagle-printstream-mw',
        wearRaw: '0.1052',
        seed: null,
        phaseTag: null,
        status: 'RENTING',
        holdingPurpose: 'RENTAL',
        costSource: 'UNLINKED',
        buyPlatform: null,
        buyTime: nowSec - 45 * DAY,
        costCents: 0, // Orphan cost alert!
        targetRent: 68,
        cooldownUntil: null,
        settledType: null,
        settledTime: null,
        settledNet: null,
        notes: '早期线下交易购入，尚未补录买入成本',
      },

      // === APPRECIATION / HOLD POOL (17 active assets, 3 stacked cards) ===
      {
        id: 'demo-asset-blue-phosphor',
        canonicalId: 'm4a1s-blue-phosphor-fn',
        wearRaw: '0.00841298765432',
        seed: 194,
        phaseTag: '0.008 Low Float',
        status: 'IN_INVENTORY',
        holdingPurpose: 'APPRECIATION',
        costSource: 'SYNCED',
        buyPlatform: 'BUFF',
        buyTime: nowSec - 165 * DAY,
        costCents: 412000,
        targetRent: null,
        cooldownUntil: null,
        settledType: null,
        settledTime: null,
        settledNet: null,
        notes: '绝版收藏品低磨损蓝磷，纯长线增值持有',
      },
      // Stacked 10x Kilowatt Case (Cases & capsules category)
      ...Array.from({ length: 10 }, (_, idx): DemoAssetSeed => ({
        id: `demo-asset-case-${idx + 1}`,
        canonicalId: 'case-kilowatt',
        wearRaw: null,
        seed: null,
        phaseTag: null,
        status: 'IN_INVENTORY',
        holdingPurpose: 'APPRECIATION',
        costSource: 'SYNCED',
        buyPlatform: idx < 6 ? 'BUFF' : 'UUYP',
        buyTime: nowSec - (idx < 6 ? 150 : 90) * DAY + idx * 120,
        costCents: idx < 6 ? 520 : 580,
        targetRent: null,
        cooldownUntil: null,
        settledType: null,
        settledTime: null,
        settledNet: null,
        notes: '分批定投屯箱，长线博弈停产溢价',
      })),
      // Stacked 6x NaVi Stockholm 2021 Holo (Stickers & charms category)
      ...Array.from({ length: 6 }, (_, idx): DemoAssetSeed => ({
        id: `demo-asset-sticker-${idx + 1}`,
        canonicalId: 'sticker-navi-stockholm21-holo',
        wearRaw: null,
        seed: null,
        phaseTag: null,
        status: 'IN_INVENTORY',
        holdingPurpose: 'APPRECIATION',
        costSource: 'SYNCED',
        buyPlatform: idx < 3 ? 'BUFF' : 'C5',
        buyTime: nowSec - (idx < 3 ? 130 : 75) * DAY + idx * 180,
        costCents: idx < 3 ? 11400 : 12200,
        targetRent: null,
        cooldownUntil: null,
        settledType: null,
        settledTime: null,
        settledNet: null,
        notes: '无边框冠军全息印花，长线增值仓位',
      })),

      // === SETTLED / CLOSED POSITIONS (2 assets: BOUGHT_OUT + SOLD) ===
      {
        id: 'demo-asset-settled',
        canonicalId: 'ak47-inheritance-mw',
        wearRaw: '0.08421234561122',
        seed: 77,
        phaseTag: null,
        status: 'SETTLED',
        holdingPurpose: 'RENTAL',
        costSource: 'SYNCED',
        buyPlatform: 'BUFF',
        buyTime: nowSec - 115 * DAY,
        costCents: 118000,
        targetRent: 190,
        cooldownUntil: null,
        settledType: 'BOUGHT_OUT',
        settledTime: nowSec - 15 * DAY,
        settledNet: 124500,
        settledGross: 127600,
        settledFee: 3100,
        settledPlatform: 'UUYP',
        notes: '租客长租后直接买断过户，租金+差价双吃',
      },
      {
        id: 'demo-asset-sold',
        canonicalId: 'awp-wildfire-mw',
        wearRaw: '0.09148273645123',
        seed: 319,
        phaseTag: null,
        status: 'SETTLED',
        holdingPurpose: 'RENTAL',
        costSource: 'SYNCED',
        buyPlatform: 'BUFF',
        buyTime: nowSec - 140 * DAY,
        costCents: 51000,
        targetRent: 95,
        cooldownUntil: null,
        settledType: 'SOLD',
        settledTime: nowSec - 22 * DAY,
        settledNet: 58987,
        settledGross: 60500,
        settledFee: 1513,
        settledPlatform: 'BUFF',
        notes: '两轮收租后逢高主动卖出止盈落袋',
      },
    ];

    for (const a of demoAssets) {
      const fp =
        a.seed !== null && a.wearRaw && a.wearRaw.length >= 12
          ? computeFingerprintHash(a.canonicalId, a.seed, a.wearRaw)
          : null;

      db.insert(assets)
        .values({
          id: a.id,
          canonicalId: a.canonicalId,
          fingerprintHash: fp,
          paintWearRaw: a.wearRaw,
          paintWear: a.wearRaw !== null ? Number(a.wearRaw) : null,
          paintSeed: a.seed,
          phaseTag: a.phaseTag,
          stickersJson: a.stickersJson ?? null,
          currentSteamAssetId: null,
          status: a.status,
          holdingPurpose: a.holdingPurpose,
          costSource: a.costSource,
          purchasePlatform: a.buyPlatform,
          purchaseOrderId: a.costCents > 0 ? `ord-buy-${a.id}` : null,
          purchaseTime: a.buyTime,
          purchaseCostCents: a.costCents,
          targetDailyRentCents: a.targetRent,
          cooldownUntil: a.cooldownUntil,
          settledType: a.settledType,
          settledTime: a.settledTime,
          settledNetCents: a.settledNet,
          notes: a.notes,
          createdAt: a.buyTime,
          updatedAt: nowSec,
        })
        .run();

      if (a.costCents > 0) {
        const buyOrderId = `ord-buy-${a.id}`;
        db.insert(tradeOrders)
          .values({
            id: buyOrderId,
            platform: a.buyPlatform ?? 'BUFF',
            externalOrderId: `EXT-${buyOrderId}`,
            direction: 'BUY',
            assetId: a.id,
            canonicalId: a.canonicalId,
            matchConfidence: 'EXACT',
            grossAmountCents: a.costCents,
            feeCents: 0,
            netAmountCents: a.costCents,
            tradeTime: a.buyTime,
            rawPayloadJson: null,
            createdAt: a.buyTime,
          })
          .run();

        db.insert(cashflowLedger)
          .values({
            id: `cf-buy-${a.id}`,
            flowTime: a.buyTime,
            flowType: 'PURCHASE_OUT',
            amountCents: -a.costCents,
            assetId: a.id,
            refOrderType: 'TRADE',
            refOrderId: buyOrderId,
            notes: '购入饰品本金支出',
            createdAt: a.buyTime,
          })
          .run();
      }

      if (a.settledType && a.settledTime && a.settledNet) {
        const sellOrderId = `ord-settle-${a.id}`;
        const isSold = a.settledType === 'SOLD';
        const fee = a.settledFee ?? 3100;
        const gross = a.settledGross ?? a.settledNet + fee;
        db.insert(tradeOrders)
          .values({
            id: sellOrderId,
            platform: a.settledPlatform ?? 'UUYP',
            externalOrderId: `EXT-${sellOrderId}`,
            direction: isSold ? 'SELL' : 'BUYOUT',
            assetId: a.id,
            canonicalId: a.canonicalId,
            matchConfidence: 'EXACT',
            grossAmountCents: gross,
            feeCents: fee,
            netAmountCents: a.settledNet,
            tradeTime: a.settledTime,
            rawPayloadJson: null,
            createdAt: a.settledTime,
          })
          .run();

        db.insert(cashflowLedger)
          .values({
            id: `cf-settle-${a.id}`,
            flowTime: a.settledTime,
            flowType: isSold ? 'SELL_IN' : 'BUYOUT_IN',
            amountCents: a.settledNet,
            assetId: a.id,
            refOrderType: 'TRADE',
            refOrderId: sellOrderId,
            notes: isSold ? '主动卖出止盈回款' : '租客买断平仓回款',
            createdAt: a.settledTime,
          })
          .run();
      }
    }

    // Historical & active rental schedules across the past 4.5 months
    const demoRentals: {
      id: string;
      assetId: string;
      canonicalId: string;
      platform: string;
      status: string;
      days: number;
      daily: number;
      startOffsetDays: number;
      endOffsetDays: number | null; // null => active
      expectedEndOffsetHours?: number;
      comp?: number;
      isSubleased?: boolean;
    }[] = [
      // Butterfly Doppler (3 completed + 1 active expiring in 18h)
      { id: 'r-bfk-1', assetId: 'demo-asset-bfk', canonicalId: 'bfk-doppler-fn', platform: 'UUYP', status: 'COMPLETED', days: 30, daily: 1180, startOffsetDays: 124, endOffsetDays: 94 },
      { id: 'r-bfk-2', assetId: 'demo-asset-bfk', canonicalId: 'bfk-doppler-fn', platform: 'UUYP', status: 'COMPLETED', days: 30, daily: 1200, startOffsetDays: 84, endOffsetDays: 54 },
      { id: 'r-bfk-3', assetId: 'demo-asset-bfk', canonicalId: 'bfk-doppler-fn', platform: 'UUYP', status: 'COMPLETED', days: 24, daily: 1150, startOffsetDays: 44, endOffsetDays: 20 },
      { id: 'r-bfk-4', assetId: 'demo-asset-bfk', canonicalId: 'bfk-doppler-fn', platform: 'UUYP', status: 'ACTIVE', days: 12, daily: 1220, startOffsetDays: 11, endOffsetDays: null, expectedEndOffsetHours: 18 },

      // M9 Tiger Tooth (includes C5 sublease reward leases)
      { id: 'r-m9-1', assetId: 'demo-asset-m9', canonicalId: 'm9-tiger-tooth-fn', platform: 'UUYP', status: 'COMPLETED', days: 30, daily: 620, startOffsetDays: 100, endOffsetDays: 70 },
      { id: 'r-m9-2', assetId: 'demo-asset-m9', canonicalId: 'm9-tiger-tooth-fn', platform: 'C5', status: 'COMPLETED', days: 28, daily: 640, startOffsetDays: 58, endOffsetDays: 30, isSubleased: true },
      { id: 'r-m9-3', assetId: 'demo-asset-m9', canonicalId: 'm9-tiger-tooth-fn', platform: 'C5', status: 'ACTIVE', days: 20, daily: 630, startOffsetDays: 15, endOffsetDays: null, expectedEndOffsetHours: 120, isSubleased: true },

      // Vice Gloves
      { id: 'r-vice-1', assetId: 'demo-asset-vice', canonicalId: 'sport-gloves-vice-ft', platform: 'UUYP', status: 'COMPLETED', days: 30, daily: 560, startOffsetDays: 88, endOffsetDays: 58 },
      { id: 'r-vice-2', assetId: 'demo-asset-vice', canonicalId: 'sport-gloves-vice-ft', platform: 'UUYP', status: 'COMPLETED', days: 30, daily: 580, startOffsetDays: 38, endOffsetDays: 8 },

      // AK Vulcan (high-yield star with 4x Holo craft)
      { id: 'r-vul-1', assetId: 'demo-asset-vulcan', canonicalId: 'ak47-vulcan-mw', platform: 'UUYP', status: 'COMPLETED', days: 30, daily: 350, startOffsetDays: 110, endOffsetDays: 80 },
      { id: 'r-vul-2', assetId: 'demo-asset-vulcan', canonicalId: 'ak47-vulcan-mw', platform: 'UUYP', status: 'COMPLETED', days: 30, daily: 360, startOffsetDays: 70, endOffsetDays: 40, comp: 1500 },
      { id: 'r-vul-3', assetId: 'demo-asset-vulcan', canonicalId: 'ak47-vulcan-mw', platform: 'UUYP', status: 'ACTIVE', days: 30, daily: 355, startOffsetDays: 27, endOffsetDays: null, expectedEndOffsetHours: 72 },

      // M4A1-S Printstream (low-efficiency warning — only 1 short lease + long idle + price dip)
      { id: 'r-m4-1', assetId: 'demo-asset-m4ps', canonicalId: 'm4a1s-printstream-mw', platform: 'UUYP', status: 'COMPLETED', days: 12, daily: 150, startOffsetDays: 68, endOffsetDays: 56 },

      // AK Bloodsport #1, #2, #3 (stacked position)
      { id: 'r-bs-1', assetId: 'demo-asset-bloodsport', canonicalId: 'ak47-bloodsport-fn', platform: 'UUYP', status: 'COMPLETED', days: 30, daily: 180, startOffsetDays: 85, endOffsetDays: 55 },
      { id: 'r-bs-2', assetId: 'demo-asset-bloodsport', canonicalId: 'ak47-bloodsport-fn', platform: 'C5', status: 'COMPLETED', days: 22, daily: 185, startOffsetDays: 44, endOffsetDays: 22, isSubleased: true },
      { id: 'r-bs-3', assetId: 'demo-asset-bloodsport', canonicalId: 'ak47-bloodsport-fn', platform: 'UUYP', status: 'ACTIVE', days: 16, daily: 190, startOffsetDays: 10, endOffsetDays: null, expectedEndOffsetHours: 144 },
      { id: 'r-bs2-1', assetId: 'demo-asset-bloodsport-2', canonicalId: 'ak47-bloodsport-fn', platform: 'UUYP', status: 'COMPLETED', days: 30, daily: 182, startOffsetDays: 60, endOffsetDays: 30 },
      { id: 'r-bs2-2', assetId: 'demo-asset-bloodsport-2', canonicalId: 'ak47-bloodsport-fn', platform: 'UUYP', status: 'ACTIVE', days: 21, daily: 188, startOffsetDays: 12, endOffsetDays: null, expectedEndOffsetHours: 216 },
      { id: 'r-bs3-1', assetId: 'demo-asset-bloodsport-3', canonicalId: 'ak47-bloodsport-fn', platform: 'ECO', status: 'COMPLETED', days: 24, daily: 178, startOffsetDays: 36, endOffsetDays: 12 },

      // AWP Asiimov
      { id: 'r-awp-1', assetId: 'demo-asset-asiimov', canonicalId: 'awp-asiimov-ft', platform: 'UUYP', status: 'COMPLETED', days: 30, daily: 135, startOffsetDays: 92, endOffsetDays: 62 },
      { id: 'r-awp-2', assetId: 'demo-asset-asiimov', canonicalId: 'awp-asiimov-ft', platform: 'UUYP', status: 'COMPLETED', days: 24, daily: 130, startOffsetDays: 42, endOffsetDays: 18 },

      // USP-S Printstream
      { id: 'r-usp-1', assetId: 'demo-asset-usps', canonicalId: 'usps-printstream-mw', platform: 'UUYP', status: 'COMPLETED', days: 24, daily: 92, startOffsetDays: 60, endOffsetDays: 36 },
      { id: 'r-usp-2', assetId: 'demo-asset-usps', canonicalId: 'usps-printstream-mw', platform: 'UUYP', status: 'COMPLETED', days: 20, daily: 95, startOffsetDays: 24, endOffsetDays: 4 },

      // Orphan Deagle Printstream
      { id: 'r-deag-1', assetId: 'demo-asset-orphan', canonicalId: 'deagle-printstream-mw', platform: 'UUYP', status: 'COMPLETED', days: 16, daily: 70, startOffsetDays: 40, endOffsetDays: 24 },
      { id: 'r-deag-2', assetId: 'demo-asset-orphan', canonicalId: 'deagle-printstream-mw', platform: 'UUYP', status: 'ACTIVE', days: 14, daily: 72, startOffsetDays: 8, endOffsetDays: null, expectedEndOffsetHours: 144 },

      // Settled AK Inheritance (BOUGHT_OUT)
      { id: 'r-inh-1', assetId: 'demo-asset-settled', canonicalId: 'ak47-inheritance-mw', platform: 'UUYP', status: 'COMPLETED', days: 30, daily: 195, startOffsetDays: 102, endOffsetDays: 72 },
      { id: 'r-inh-2', assetId: 'demo-asset-settled', canonicalId: 'ak47-inheritance-mw', platform: 'UUYP', status: 'BOUGHT_OUT', days: 30, daily: 195, startOffsetDays: 45, endOffsetDays: 15 },

      // Settled AWP Wildfire (SOLD)
      { id: 'r-wf-1', assetId: 'demo-asset-sold', canonicalId: 'awp-wildfire-mw', platform: 'UUYP', status: 'COMPLETED', days: 30, daily: 96, startOffsetDays: 128, endOffsetDays: 98 },
      { id: 'r-wf-2', assetId: 'demo-asset-sold', canonicalId: 'awp-wildfire-mw', platform: 'C5', status: 'COMPLETED', days: 30, daily: 98, startOffsetDays: 78, endOffsetDays: 48 },
    ];

    for (const r of demoRentals) {
      const startTime = nowSec - r.startOffsetDays * DAY;
      const expectedEndTime =
        r.endOffsetDays !== null
          ? nowSec - r.endOffsetDays * DAY
          : nowSec + (r.expectedEndOffsetHours ?? 72) * 3600;
      const actualReturnTime =
        r.endOffsetDays !== null ? nowSec - r.endOffsetDays * DAY : null;
      const cooldownEndTime =
        actualReturnTime !== null && r.status === 'COMPLETED'
          ? actualReturnTime + 8 * DAY
          : null;

      const grossRent = r.days * r.daily;
      const platformFee = Math.round(grossRent * 0.1);
      const subleaseReward = r.isSubleased ? Math.round(grossRent * 0.05) : 0;
      const netRent = grossRent - platformFee + subleaseReward;
      const comp = r.comp ?? 0;

      db.insert(rentalOrders)
        .values({
          id: r.id,
          platform: r.platform,
          externalLeaseId: `EXT-${r.id}`,
          assetId: r.assetId,
          canonicalId: r.canonicalId,
          matchConfidence: 'EXACT',
          status: r.status,
          leaseDays: r.days,
          dailyRentCents: r.daily,
          grossRentCents: grossRent,
          platformFeeCents: platformFee,
          isSubleased: r.isSubleased ? 1 : 0,
          subleaseRewardCents: subleaseReward,
          netRentCents: netRent,
          depositCents: 0,
          compensationCents: comp,
          startTime,
          expectedEndTime,
          actualReturnTime,
          cooldownEndTime,
          rawPayloadJson: null,
          createdAt: startTime,
          updatedAt: actualReturnTime ?? nowSec,
        })
        .run();

      const flowTime = actualReturnTime ?? startTime + Math.floor(r.days / 2) * DAY;
      db.insert(cashflowLedger)
        .values({
          id: `cf-rent-${r.id}`,
          flowTime: Math.min(flowTime, nowSec),
          flowType: 'RENT_IN',
          amountCents: netRent,
          assetId: r.assetId,
          refOrderType: 'RENTAL',
          refOrderId: r.id,
          notes: `${r.platform} 租金净到账 (${r.days}天)`,
          createdAt: nowSec,
        })
        .run();

      if (comp > 0) {
        db.insert(cashflowLedger)
          .values({
            id: `cf-comp-${r.id}`,
            flowTime: Math.min(flowTime, nowSec),
            flowType: 'COMPENSATION_IN',
            amountCents: comp,
            assetId: r.assetId,
            refOrderType: 'RENTAL',
            refOrderId: r.id,
            notes: '租客轻微磨损/贴纸补偿',
            createdAt: nowSec,
          })
          .run();
      }
    }

    // Sample withdrawal records (showing real 1% withdrawal fee deduction in net profit & XIRR)
    const demoWithdrawals: WithdrawalRecord[] = [
      {
        id: 'demo-wd-1',
        platform: 'UUYP',
        grossAmountCents: 150000,
        feeCents: 1500,
        netReceivedCents: 148500,
        channel: 'Alipay',
        withdrawTime: nowSec - 48 * DAY,
        notes: '租金收益分批提现',
        createdAt: nowSec - 48 * DAY,
      },
      {
        id: 'demo-wd-2',
        platform: 'BUFF',
        grossAmountCents: 80000,
        feeCents: 800,
        netReceivedCents: 79200,
        channel: 'Bank Card',
        withdrawTime: nowSec - 14 * DAY,
        notes: '止盈回款部分提现',
        createdAt: nowSec - 14 * DAY,
      },
    ];
    db.insert(appSettings)
      .values({
        key: 'withdrawal_records_json',
        value: JSON.stringify(demoWithdrawals),
        updatedAt: nowSec,
      })
      .onConflictDoUpdate({
        target: appSettings.key,
        set: { value: JSON.stringify(demoWithdrawals), updatedAt: nowSec },
      })
      .run();

    for (const wd of demoWithdrawals) {
      db.insert(cashflowLedger)
        .values({
          id: `cf-wd-${wd.id}`,
          flowTime: wd.withdrawTime,
          flowType: 'WITHDRAW_FEE_OUT',
          amountCents: -wd.feeCents,
          assetId: null,
          refOrderType: 'MANUAL',
          refOrderId: wd.id,
          notes: `${wd.platform} 提现手续费 (${wd.channel})`,
          createdAt: wd.createdAt,
        })
        .run();
    }

    // 1-year historical K-line series (daily for last 90d + 3-day cadence for 91..365d)
    // and today's 1D intraday series for all demo canonical items
    const { todayStartSec } = getLocalDayBounds(nowSec);
    const intradayStepSec = 1800; // 30-minute intraday snapshots from 00:00 to now
    const intradayTimestamps: number[] = [];
    for (let ts = todayStartSec; ts < nowSec; ts += intradayStepSec) {
      intradayTimestamps.push(ts);
    }
    if (
      intradayTimestamps.length === 0 ||
      nowSec - intradayTimestamps[intradayTimestamps.length - 1] >= 60
    ) {
      intradayTimestamps.push(nowSec);
    } else {
      intradayTimestamps[intradayTimestamps.length - 1] = nowSec;
    }
    if (intradayTimestamps.length === 1) {
      intradayTimestamps.unshift(Math.max(todayStartSec, nowSec - 600));
    }

    const demoCanonicalIds = Object.keys(DEMO_CURVE_PROFILES);
    for (const canonicalId of demoCanonicalIds) {
      const priceRow = DEFAULT_PRICES_CENTS[canonicalId];
      const profile = DEMO_CURVE_PROFILES[canonicalId];
      if (!priceRow || !profile) continue;
      const liveFloor = priceRow.buffFloor;

      // Daily/3-day historical K-line points
      const daysList: number[] = [];
      for (let d = 365; d > 90; d -= 3) {
        daysList.push(d);
      }
      for (let d = 90; d >= 0; d--) {
        daysList.push(d);
      }
      for (const daysAgo of daysList) {
        const priceDate = toLocalDateKey(nowSec - daysAgo * DAY);
        const sellFloorCents = computeDemoHistoricalPriceCents(
          liveFloor,
          profile,
          daysAgo,
        );
        sqliteDb.runSync(
          `INSERT OR REPLACE INTO item_price_history (canonical_id, price_date, sell_floor_cents, provider_source, fetched_at)
           VALUES (?, ?, ?, 'SEED', ?)`,
          [canonicalId, priceDate, sellFloorCents, nowSec],
        );
      }

      // Today's 1D intraday series (00:00 -> nowSec)
      const count = intradayTimestamps.length;
      for (let i = 0; i < count; i++) {
        const ts = intradayTimestamps[i];
        const frac = count > 1 ? i / (count - 1) : 1;
        let sellFloorCents = liveFloor;
        if (i < count - 1) {
          const baseRatio =
            profile.intradayOpenRatio + (1 - profile.intradayOpenRatio) * frac;
          const microWave =
            Math.sin(frac * Math.PI * 3.5 + profile.phase) *
            0.006 *
            Math.sin(frac * Math.PI);
          sellFloorCents = Math.max(
            10,
            Math.round(liveFloor * (baseRatio + microWave)),
          );
        }
        sqliteDb.runSync(
          `INSERT OR REPLACE INTO item_intraday_prices (canonical_id, timestamp_sec, sell_floor_cents, provider_source, fetched_at)
           VALUES (?, ?, ?, 'SEED', ?)`,
          [canonicalId, ts, sellFloorCents, nowSec],
        );
      }
    }

    // 90 days of historical daily NAV snapshots aligned with the expanded portfolio
    const baseCost = 3077200;
    for (let d = 89; d >= 0; d--) {
      const ts = nowSec - d * DAY;
      const dateStr = toLocalDateKey(ts);
      const progress = (89 - d) / 89;
      const wave = Math.sin(progress * Math.PI * 4) * 42000;
      const rentGrowth = Math.round(progress * 210000);
      const navFloor = Math.round(3390000 + rentGrowth + wave);
      const navLiq = Math.round(navFloor * 0.945);

      db.insert(portfolioDailyNav)
        .values({
          snapshotDate: dateStr,
          cashTotalCents: 270000 + Math.round(progress * 35500),
          inInventoryValCents: 740000,
          rentingValCents: 2020000 + Math.round(wave * 0.65),
          cooldownValCents: 473800,
          totalCostCents: baseCost,
          cumNetRentCents: 185000 + rentGrowth,
          navFloorCents: navFloor,
          navLiquidationCents: navLiq,
          createdAt: ts,
        })
        .onConflictDoNothing()
        .run();
    }

    db.insert(appSettings)
      .values({ key: 'demo_seeded', value: 'true', updatedAt: nowSec })
      .onConflictDoUpdate({
        target: appSettings.key,
        set: { value: 'true', updatedAt: nowSec },
      })
      .run();
  });

  invalidateItemPriceHistoryCache();
}

export function seedIfFirstLaunch(): void {
  ensureDatabaseInitialized();
  const sqliteDb = getSqliteDb();
  ensureBasePlatformAccounts();
  const row = sqliteDb.getFirstSync<{ value: string }>(
    `SELECT value FROM app_settings WHERE key = 'demo_seeded'`,
  );
  if (!row) {
    seedDemoPortfolio();
    return;
  }

  // Cleanup leftover pre-seeded dictionary/price rows from earlier clears when
  // the user's ledger is completely empty.
  if (row.value === 'cleared') {
    const counts = sqliteDb.getFirstSync<{
      assets_count: number;
      trades_count: number;
      rentals_count: number;
    }>(`
      SELECT
        (SELECT COUNT(*) FROM assets) AS assets_count,
        (SELECT COUNT(*) FROM trade_orders) AS trades_count,
        (SELECT COUNT(*) FROM rental_orders) AS rentals_count
    `);
    if (
      counts &&
      counts.assets_count === 0 &&
      counts.trades_count === 0 &&
      counts.rentals_count === 0
    ) {
      sqliteDb.withTransactionSync(() => {
        sqliteDb.execSync(`
          DELETE FROM price_snapshots WHERE provider_source = 'SEED';
          DELETE FROM item_dictionary
          WHERE canonical_id NOT IN (SELECT canonical_id FROM assets)
            AND canonical_id NOT IN (SELECT canonical_id FROM trade_orders)
            AND canonical_id NOT IN (SELECT canonical_id FROM rental_orders)
            AND canonical_id NOT IN (SELECT canonical_id FROM price_snapshots);
        `);
      });
    }
  }
}
