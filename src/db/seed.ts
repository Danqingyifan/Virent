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
  const dictItems = dictionarySeed as SeedDictItem[];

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
 * Seeds a realistic 10-item mid-to-high-tier CS2 rental portfolio across
 * BUFF / 悠悠有品 / C5 / ECO demonstrating all 5 states, cooldown alerts,
 * an unlinked orphan rental, and a settled buyout.
 */
export function seedDemoPortfolio(nowSec = Math.floor(Date.now() / 1000)): void {
  ensureDatabaseInitialized();
  const db = getDb();
  const sqliteDb = getSqliteDb();
  clearAllPortfolioData(nowSec);
  seedBaseReferenceData(nowSec);

  sqliteDb.withTransactionSync(() => {
    // Platform wallet balances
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

    const demoAssets = [
      {
        id: 'demo-asset-bfk',
        canonicalId: 'bfk-doppler-fn',
        wearRaw: '0.01142891023481',
        seed: 512,
        phaseTag: 'Phase 2',
        status: 'RENTING',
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
        phaseTag: '干净指节',
        status: 'COOLDOWN',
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
        phaseTag: '4连全息贴纸',
        status: 'RENTING',
        costSource: 'SYNCED',
        buyPlatform: 'BUFF',
        buyTime: nowSec - 120 * DAY,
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
      {
        id: 'demo-asset-bloodsport',
        canonicalId: 'ak47-bloodsport-fn',
        wearRaw: '0.03219876543210',
        seed: 118,
        phaseTag: null,
        status: 'RENTING',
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
        id: 'demo-asset-asiimov',
        canonicalId: 'awp-asiimov-ft',
        wearRaw: '0.24519823451234',
        seed: 337,
        phaseTag: null,
        status: 'IN_INVENTORY',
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
      {
        id: 'demo-asset-settled',
        canonicalId: 'ak47-inheritance-mw',
        wearRaw: '0.08421234561122',
        seed: 77,
        phaseTag: null,
        status: 'SETTLED',
        costSource: 'SYNCED',
        buyPlatform: 'BUFF',
        buyTime: nowSec - 115 * DAY,
        costCents: 118000,
        targetRent: 190,
        cooldownUntil: null,
        settledType: 'BOUGHT_OUT',
        settledTime: nowSec - 15 * DAY,
        settledNet: 124500,
        notes: '租客长租后直接买断过户，租金+差价双吃',
      },
    ];

    for (const a of demoAssets) {
      const fp =
        a.seed !== null && a.wearRaw.length >= 12
          ? computeFingerprintHash(a.canonicalId, a.seed, a.wearRaw)
          : null;

      db.insert(assets)
        .values({
          id: a.id,
          canonicalId: a.canonicalId,
          fingerprintHash: fp,
          paintWearRaw: a.wearRaw,
          paintWear: Number(a.wearRaw),
          paintSeed: a.seed,
          phaseTag: a.phaseTag,
          stickersJson: null,
          currentSteamAssetId: null,
          status: a.status,
          holdingPurpose: a.targetRent !== null ? 'RENTAL' : 'APPRECIATION',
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
        db.insert(tradeOrders)
          .values({
            id: sellOrderId,
            platform: 'UUYP',
            externalOrderId: `EXT-${sellOrderId}`,
            direction: 'BUYOUT',
            assetId: a.id,
            canonicalId: a.canonicalId,
            matchConfidence: 'EXACT',
            grossAmountCents: a.settledNet + 3100,
            feeCents: 3100,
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
            flowType: 'BUYOUT_IN',
            amountCents: a.settledNet,
            assetId: a.id,
            refOrderType: 'TRADE',
            refOrderId: sellOrderId,
            notes: '租客买断平仓回款',
            createdAt: a.settledTime,
          })
          .run();
      }
    }

    // Historical & active rental schedules across the past 4 months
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
    }[] = [
      // Butterfly Doppler (3 completed + 1 active expiring in 18h)
      { id: 'r-bfk-1', assetId: 'demo-asset-bfk', canonicalId: 'bfk-doppler-fn', platform: 'UUYP', status: 'COMPLETED', days: 30, daily: 1180, startOffsetDays: 124, endOffsetDays: 94 },
      { id: 'r-bfk-2', assetId: 'demo-asset-bfk', canonicalId: 'bfk-doppler-fn', platform: 'UUYP', status: 'COMPLETED', days: 30, daily: 1200, startOffsetDays: 84, endOffsetDays: 54 },
      { id: 'r-bfk-3', assetId: 'demo-asset-bfk', canonicalId: 'bfk-doppler-fn', platform: 'UUYP', status: 'COMPLETED', days: 24, daily: 1150, startOffsetDays: 44, endOffsetDays: 20 },
      { id: 'r-bfk-4', assetId: 'demo-asset-bfk', canonicalId: 'bfk-doppler-fn', platform: 'UUYP', status: 'ACTIVE', days: 12, daily: 1220, startOffsetDays: 11, endOffsetDays: null, expectedEndOffsetHours: 18 },

      // M9 Tiger Tooth
      { id: 'r-m9-1', assetId: 'demo-asset-m9', canonicalId: 'm9-tiger-tooth-fn', platform: 'UUYP', status: 'COMPLETED', days: 30, daily: 620, startOffsetDays: 100, endOffsetDays: 70 },
      { id: 'r-m9-2', assetId: 'demo-asset-m9', canonicalId: 'm9-tiger-tooth-fn', platform: 'C5', status: 'COMPLETED', days: 28, daily: 640, startOffsetDays: 58, endOffsetDays: 30 },
      { id: 'r-m9-3', assetId: 'demo-asset-m9', canonicalId: 'm9-tiger-tooth-fn', platform: 'UUYP', status: 'ACTIVE', days: 20, daily: 630, startOffsetDays: 15, endOffsetDays: null, expectedEndOffsetHours: 120 },

      // Vice Gloves
      { id: 'r-vice-1', assetId: 'demo-asset-vice', canonicalId: 'sport-gloves-vice-ft', platform: 'UUYP', status: 'COMPLETED', days: 30, daily: 560, startOffsetDays: 88, endOffsetDays: 58 },
      { id: 'r-vice-2', assetId: 'demo-asset-vice', canonicalId: 'sport-gloves-vice-ft', platform: 'UUYP', status: 'COMPLETED', days: 30, daily: 580, startOffsetDays: 38, endOffsetDays: 8 },

      // AK Vulcan (high-yield star)
      { id: 'r-vul-1', assetId: 'demo-asset-vulcan', canonicalId: 'ak47-vulcan-mw', platform: 'UUYP', status: 'COMPLETED', days: 30, daily: 350, startOffsetDays: 110, endOffsetDays: 80 },
      { id: 'r-vul-2', assetId: 'demo-asset-vulcan', canonicalId: 'ak47-vulcan-mw', platform: 'UUYP', status: 'COMPLETED', days: 30, daily: 360, startOffsetDays: 70, endOffsetDays: 40, comp: 1500 },
      { id: 'r-vul-3', assetId: 'demo-asset-vulcan', canonicalId: 'ak47-vulcan-mw', platform: 'UUYP', status: 'ACTIVE', days: 30, daily: 355, startOffsetDays: 27, endOffsetDays: null, expectedEndOffsetHours: 72 },

      // M4A1-S Printstream (low-efficiency warning — only 1 short lease + long idle + price dip)
      { id: 'r-m4-1', assetId: 'demo-asset-m4ps', canonicalId: 'm4a1s-printstream-mw', platform: 'UUYP', status: 'COMPLETED', days: 12, daily: 150, startOffsetDays: 68, endOffsetDays: 56 },

      // AK Bloodsport (high-yield mid-tier)
      { id: 'r-bs-1', assetId: 'demo-asset-bloodsport', canonicalId: 'ak47-bloodsport-fn', platform: 'UUYP', status: 'COMPLETED', days: 30, daily: 180, startOffsetDays: 85, endOffsetDays: 55 },
      { id: 'r-bs-2', assetId: 'demo-asset-bloodsport', canonicalId: 'ak47-bloodsport-fn', platform: 'C5', status: 'COMPLETED', days: 22, daily: 185, startOffsetDays: 44, endOffsetDays: 22 },
      { id: 'r-bs-3', assetId: 'demo-asset-bloodsport', canonicalId: 'ak47-bloodsport-fn', platform: 'UUYP', status: 'ACTIVE', days: 16, daily: 190, startOffsetDays: 10, endOffsetDays: null, expectedEndOffsetHours: 144 },

      // AWP Asiimov
      { id: 'r-awp-1', assetId: 'demo-asset-asiimov', canonicalId: 'awp-asiimov-ft', platform: 'UUYP', status: 'COMPLETED', days: 30, daily: 135, startOffsetDays: 92, endOffsetDays: 62 },
      { id: 'r-awp-2', assetId: 'demo-asset-asiimov', canonicalId: 'awp-asiimov-ft', platform: 'UUYP', status: 'COMPLETED', days: 24, daily: 130, startOffsetDays: 42, endOffsetDays: 18 },

      // USP-S Printstream
      { id: 'r-usp-1', assetId: 'demo-asset-usps', canonicalId: 'usps-printstream-mw', platform: 'UUYP', status: 'COMPLETED', days: 24, daily: 92, startOffsetDays: 60, endOffsetDays: 36 },
      { id: 'r-usp-2', assetId: 'demo-asset-usps', canonicalId: 'usps-printstream-mw', platform: 'UUYP', status: 'COMPLETED', days: 20, daily: 95, startOffsetDays: 24, endOffsetDays: 4 },

      // Orphan Deagle Printstream
      { id: 'r-deag-1', assetId: 'demo-asset-orphan', canonicalId: 'deagle-printstream-mw', platform: 'UUYP', status: 'COMPLETED', days: 16, daily: 70, startOffsetDays: 40, endOffsetDays: 24 },
      { id: 'r-deag-2', assetId: 'demo-asset-orphan', canonicalId: 'deagle-printstream-mw', platform: 'UUYP', status: 'ACTIVE', days: 14, daily: 72, startOffsetDays: 8, endOffsetDays: null, expectedEndOffsetHours: 144 },

      // Settled AK Inheritance
      { id: 'r-inh-1', assetId: 'demo-asset-settled', canonicalId: 'ak47-inheritance-mw', platform: 'UUYP', status: 'COMPLETED', days: 30, daily: 195, startOffsetDays: 102, endOffsetDays: 72 },
      { id: 'r-inh-2', assetId: 'demo-asset-settled', canonicalId: 'ak47-inheritance-mw', platform: 'UUYP', status: 'BOUGHT_OUT', days: 30, daily: 195, startOffsetDays: 45, endOffsetDays: 15 },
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
      const netRent = grossRent - platformFee;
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

    // 30 days of historical daily NAV curve
    const baseCost = 2380000;
    for (let d = 29; d >= 0; d--) {
      const ts = nowSec - d * DAY;
      const dt = new Date(ts * 1000);
      const dateStr = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
      const progress = (29 - d) / 29;
      const wave = Math.sin(progress * Math.PI * 3) * 32000;
      const rentGrowth = Math.round(progress * 145000);
      const navFloor = Math.round(2680000 + rentGrowth + wave);
      const navLiq = Math.round(navFloor * 0.942);

      db.insert(portfolioDailyNav)
        .values({
          snapshotDate: dateStr,
          cashTotalCents: 280000 + Math.round(progress * 25500),
          inInventoryValCents: 212500,
          rentingValCents: 1840000 + Math.round(wave * 0.7),
          cooldownValCents: 473800,
          totalCostCents: baseCost,
          cumNetRentCents: 215000 + rentGrowth,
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
