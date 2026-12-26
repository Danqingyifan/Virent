import { eq } from 'drizzle-orm';
import { isRejectedPlatformTradePayload } from '@/adapters/platforms/rejectedTradePayload';
import { itemDisplayName } from '@/i18n/itemName';
import type { Message } from '@/i18n/language';
import { ensureDatabaseInitialized, getDb, getSqliteDb } from '@/db/client';
import {
  assets,
  cashflowLedger,
  rentalOrders,
  tradeOrders,
} from '@/db/schema';
import {
  sanitizePaintSeed,
  sanitizePaintWear,
} from '@/engine/fingerprint';
import { compatibleItemNames } from '@/engine/itemIdentity';
import { matchIncomingItemToAsset } from '@/engine/matcher';
import { syncOrderKey } from '@/engine/orderSyncIdentity';
import { parseStoredRentalTraits } from '@/engine/storedRental';
import { parseStoredBuy, parseStoredSale } from '@/engine/storedSale';
import type {
  AssetRecord,
  AssetStatus,
  PlatformCode,
  RentalOrderRecord,
  SettledType,
  TradeOrderRecord,
} from '@/types/domain';
import {
  recalculateAssetStatusFromDb,
} from '@/db/repositories/assetRepo';
import {
  addIgnoredExternalOrderKeys,
  type IgnoredEntryRecord,
} from '@/db/repositories/recycleBinRepo';
import { syncTradeCashflowInTx } from '@/db/repositories/cashflowRepo';
import {
  closeActiveRentalsOnSettlementInTx,
  genId,
  isTradingPlatform,
  lookupDictDisplayName,
  runInSyncTransaction,
} from '@/db/repositories/repoShared';
import {
  loadFullPortfolioState,
  type FullPortfolioSnapshot,
} from '@/db/repositories/settingsAndWalletRepo';

export interface PendingConfirmOrderItem {
  orderType: 'RENTAL' | 'TRADE';
  tradeDirection?: TradeOrderRecord['direction'];
  orderId: string;
  platform: PlatformCode;
  externalId: string;
  canonicalId: string;
  summaryText: Message;
  amountCents: number;
  eventTime: number;
  paintWearRaw?: string | null;
  paintSeed?: number | null;
  candidateAssets: AssetRecord[];
}

export function getPendingConfirmationOrders(
  preloadedSnapshot?: FullPortfolioSnapshot,
): PendingConfirmOrderItem[] {
  const snapshot = preloadedSnapshot ?? loadFullPortfolioState();
  const dictMap = new Map(snapshot.dictionary.map((d) => [d.canonicalId, d]));
  const matchingNames = (assetId: string, orderId: string) => {
    const asset = dictMap.get(assetId);
    const order = dictMap.get(orderId);
    return assetId === orderId || Boolean(asset && order && compatibleItemNames(asset, order));
  };
  const rentalCountByAsset = new Map<string, number>();
  for (const r of snapshot.rentalOrders) {
    if (r.assetId) {
      rentalCountByAsset.set(r.assetId, (rentalCountByAsset.get(r.assetId) ?? 0) + 1);
    }
  }
  const sortCandidates = (list: AssetRecord[]) =>
    [...list].sort((a, b) => {
      // 1. Real paid assets first (vs ¥0.00 unlinked orphans)
      const aPaid = a.purchaseCostCents > 0 ? 1 : 0;
      const bPaid = b.purchaseCostCents > 0 ? 1 : 0;
      if (aPaid !== bPaid) return bPaid - aPaid;
      // 2. Assets with more linked rental orders first
      const aRent = rentalCountByAsset.get(a.id) ?? 0;
      const bRent = rentalCountByAsset.get(b.id) ?? 0;
      if (aRent !== bRent) return bRent - aRent;
      // 3. Active before SETTLED
      if (a.status === 'SETTLED' && b.status !== 'SETTLED') return 1;
      if (a.status !== 'SETTLED' && b.status === 'SETTLED') return -1;
      return b.purchaseTime - a.purchaseTime;
    });

  const items: PendingConfirmOrderItem[] = [];

  for (const r of snapshot.rentalOrders) {
    if (r.matchConfidence !== 'PENDING_CONFIRM') continue;
    const dict = dictMap.get(r.canonicalId);
    const traits = parseStoredRentalTraits(r);
    const incomingWear = traits?.paintWear ?? null;
    const incomingSeed = traits?.paintSeed ?? null;
    // Include BOTH active and already-SETTLED assets so historical leases of sold items can still be linked,
    // while excluding holdings whose wear/seed contradicts the rental payload.
    const candidates = sortCandidates(
      snapshot.assets.filter((a) => {
        if (!matchingNames(a.canonicalId, r.canonicalId)) return false;
        if (a.settledTime !== null && r.startTime > a.settledTime) return false;
        const assetWear = sanitizePaintWear(a.paintWearRaw ?? a.paintWear).num;
        if (
          incomingWear !== null &&
          assetWear !== null &&
          Math.abs(assetWear - incomingWear) > 0.0001
        ) {
          return false;
        }
        const assetSeed = sanitizePaintSeed(a.paintSeed, assetWear);
        if (incomingSeed !== null && assetSeed !== null && assetSeed !== incomingSeed) {
          return false;
        }
        return true;
      }),
    );
    items.push({
      orderType: 'RENTAL',
      orderId: r.id,
      platform: r.platform,
      externalId: r.externalLeaseId,
      canonicalId: r.canonicalId,
      summaryText: [
        `${itemDisplayName('zh-CN', dict, r.canonicalId)} · ${r.leaseDays}天租单`,
        `${itemDisplayName('en', dict, r.canonicalId)} · ${r.leaseDays}d rental`,
      ],
      amountCents: r.netRentCents,
      eventTime: r.startTime,
      paintWearRaw: traits?.paintWearRaw ?? null,
      paintSeed: traits?.paintSeed ?? null,
      candidateAssets: candidates,
    });
  }

  for (const t of snapshot.tradeOrders) {
    if (t.matchConfidence !== 'PENDING_CONFIRM') continue;
    const dict = dictMap.get(t.canonicalId);
    const parsedTrade = t.direction === 'BUY' ? parseStoredBuy(t) : parseStoredSale(t);
    const tradeWear = parsedTrade ? sanitizePaintWear(parsedTrade.paintWearRaw) : { raw: null, num: null };
    const tradeSeed = parsedTrade ? sanitizePaintSeed(parsedTrade.paintSeed, tradeWear.num) : null;
    const candidates = sortCandidates(
      snapshot.assets.filter((a) => {
        if (!matchingNames(a.canonicalId, t.canonicalId)) return false;
        if (t.direction === 'BUY') {
          if (a.costSource !== 'UNLINKED' && a.purchaseCostCents > 0) return false;
          const assetWear = sanitizePaintWear(a.paintWearRaw ?? a.paintWear).num;
          if (
            tradeWear.num !== null &&
            assetWear !== null &&
            Math.abs(assetWear - tradeWear.num) > 0.0001
          ) {
            return false;
          }
          const assetSeed = sanitizePaintSeed(a.paintSeed, assetWear);
          if (tradeSeed !== null && assetSeed !== null && assetSeed !== tradeSeed) {
            return false;
          }
          return true;
        }
        return a.status !== 'SETTLED'
          && (a.costSource === 'UNLINKED' || a.purchaseTime - 43200 <= t.tradeTime);
      }),
    );
    const dirLabel = {
      BUY: ['买单', 'Purchase'],
      BUYOUT: ['买断单', 'Buyout'],
      SELL: ['卖单', 'Sale'],
    }[t.direction];
    items.push({
      orderType: 'TRADE',
      tradeDirection: t.direction,
      orderId: t.id,
      platform: t.platform,
      externalId: t.externalOrderId,
      canonicalId: t.canonicalId,
      summaryText: [
        `${itemDisplayName('zh-CN', dict, t.canonicalId)} · ${dirLabel[0]}`,
        `${itemDisplayName('en', dict, t.canonicalId)} · ${dirLabel[1]}`,
      ],
      amountCents: t.netAmountCents,
      eventTime: t.tradeTime,
      paintWearRaw: tradeWear.raw,
      paintSeed: tradeSeed,
      candidateAssets: candidates,
    });
  }

  return items.sort((a, b) => b.eventTime - a.eventTime);
}

export function confirmPendingOrderMatch(params: {
  orderType: 'RENTAL' | 'TRADE';
  orderId: string;
  targetAssetId: string;
  nowSec?: number;
  skipTransaction?: boolean;
  skipRecalc?: boolean;
}): void {
  ensureDatabaseInitialized();
  const db = getDb();
  const sqliteDb = getSqliteDb();
  const nowSec = params.nowSec ?? Math.floor(Date.now() / 1000);

  const work = () => {
    const targetAsset = db
      .select()
      .from(assets)
      .where(eq(assets.id, params.targetAssetId))
      .get();
    if (!targetAsset) {
      throw new Error('目标资产不存在');
    }

    if (params.orderType === 'RENTAL') {
      const order = db
        .select()
        .from(rentalOrders)
        .where(eq(rentalOrders.id, params.orderId))
        .get();
      if (!order) return;

      db.update(rentalOrders)
        .set({
          assetId: params.targetAssetId,
          matchConfidence: 'MANUAL',
          updatedAt: nowSec,
        })
        .where(eq(rentalOrders.id, order.id))
        .run();

      sqliteDb.runSync(
        `DELETE FROM cashflow_ledger WHERE ref_order_type = 'RENTAL' AND ref_order_id = ?`,
        [order.id],
      );

      const cfTime = Math.min(order.actualReturnTime ?? order.startTime, nowSec);
      if (order.netRentCents > 0) {
        db.insert(cashflowLedger)
          .values({
            id: genId('cf'),
            flowTime: cfTime,
            flowType: 'RENT_IN',
            amountCents: order.netRentCents,
            assetId: params.targetAssetId,
            refOrderType: 'RENTAL',
            refOrderId: order.id,
            notes: `${order.platform} 人工确认绑定租金`,
            createdAt: nowSec,
          })
          .run();
      }
      if (order.compensationCents > 0) {
        db.insert(cashflowLedger)
          .values({
            id: genId('cf'),
            flowTime: cfTime,
            flowType: 'COMPENSATION_IN',
            amountCents: order.compensationCents,
            assetId: params.targetAssetId,
            refOrderType: 'RENTAL',
            refOrderId: order.id,
            notes: `${order.platform} 人工确认赔偿收入`,
            createdAt: nowSec,
          })
          .run();
      }
    } else {
      const order = db
        .select()
        .from(tradeOrders)
        .where(eq(tradeOrders.id, params.orderId))
        .get();
      if (!order) return;

      if (order.matchConfidence === 'IGNORED' || isRejectedPlatformTradePayload(order.platform, order.rawPayloadJson)) {
        throw new Error('该订单已经取消或排除');
      }
      if (order.direction === 'BUY' && targetAsset.purchaseCostCents > 0 && targetAsset.purchaseOrderId !== order.id) {
        throw new Error('目标饰品已有购入记录');
      }
      if (order.direction !== 'BUY' && (
        targetAsset.status === 'SETTLED' || order.netAmountCents <= 0
        || (targetAsset.costSource !== 'UNLINKED' && targetAsset.purchaseTime - 43200 > order.tradeTime)
      )) throw new Error('该订单无法用于平仓，请核对成交状态、回款和日期');

      db.update(tradeOrders)
        .set({
          assetId: params.targetAssetId,
          matchConfidence: 'MANUAL',
        })
        .where(eq(tradeOrders.id, order.id))
        .run();

      sqliteDb.runSync(
        `DELETE FROM cashflow_ledger WHERE ref_order_type = 'TRADE' AND ref_order_id = ?`,
        [order.id],
      );

      if (order.direction === 'BUY') {
        if (
          targetAsset.costSource === 'UNLINKED' ||
          targetAsset.purchaseCostCents === 0
        ) {
          db.update(assets)
            .set({
              costSource: 'SYNCED',
              purchasePlatform: order.platform,
              purchaseOrderId: order.id,
              purchaseTime: order.tradeTime,
              purchaseCostCents: order.netAmountCents,
              updatedAt: nowSec,
            })
            .where(eq(assets.id, params.targetAssetId))
            .run();
        }
        syncTradeCashflowInTx({
          orderId: order.id,
          assetId: params.targetAssetId,
          direction: 'BUY',
          matchConfidence: 'MANUAL',
          netAmountCents: order.netAmountCents,
          flowTime: order.tradeTime,
          notes: `${order.platform} 人工确认绑定买入`,
          nowSec,
        });
      } else {
        const settledType: SettledType =
          order.direction === 'BUYOUT' ? 'BOUGHT_OUT' : 'SOLD';
        closeActiveRentalsOnSettlementInTx(
          params.targetAssetId,
          order.tradeTime,
          nowSec,
        );
        db.update(assets)
          .set({
            status: 'SETTLED',
            cooldownUntil: null,
            settledType,
            settledTime: order.tradeTime,
            settledNetCents: order.netAmountCents,
            updatedAt: nowSec,
          })
          .where(eq(assets.id, params.targetAssetId))
          .run();

        syncTradeCashflowInTx({
          orderId: order.id,
          assetId: params.targetAssetId,
          direction: settledType === 'SOLD' ? 'SELL' : 'BUYOUT',
          matchConfidence: 'MANUAL',
          netAmountCents: order.netAmountCents,
          flowTime: order.tradeTime,
          notes: `${order.platform} 人工确认绑定平仓`,
          nowSec,
        });
      }
    }
    if (params.orderType === 'RENTAL' && !params.skipRecalc) {
      recalculateAssetStatusFromDb(params.targetAssetId, nowSec);
    }
  };
  if (params.skipTransaction) work();
  else sqliteDb.withTransactionSync(work);
}

/**
 * Creates a new historical asset archive (default SETTLED for already-sold items no longer
 * in Steam inventory) and immediately binds the pending order to it.
 */
export function createAssetAndConfirmPendingOrder(params: {
  orderType: 'RENTAL' | 'TRADE';
  orderId: string;
  nowSec?: number;
  skipTransaction?: boolean;
}): string {
  ensureDatabaseInitialized();
  const db = getDb();
  const nowSec = params.nowSec ?? Math.floor(Date.now() / 1000);
  const assetId = genId('asset-hist');

  let canonicalId = '';
  let eventTime = nowSec;
  let initialStatus: AssetStatus = 'IN_INVENTORY';

  if (params.orderType === 'RENTAL') {
    const order = db
      .select()
      .from(rentalOrders)
      .where(eq(rentalOrders.id, params.orderId))
      .get();
    if (!order) throw new Error('待确认租单不存在');
    canonicalId = order.canonicalId;
    eventTime = order.startTime;
    if (order.status === 'ACTIVE' || order.status === 'RETURNING') {
      initialStatus = 'RENTING';
    }
  } else {
    const order = db
      .select()
      .from(tradeOrders)
      .where(eq(tradeOrders.id, params.orderId))
      .get();
    if (!order) throw new Error('待确认买卖单不存在');
    canonicalId = order.canonicalId;
    eventTime = order.tradeTime;
  }

  const work = () => {
    db.insert(assets)
    .values({
      id: assetId,
      canonicalId,
      fingerprintHash: null,
      paintWearRaw: null,
      paintWear: null,
      paintSeed: null,
      phaseTag: null,
      stickersJson: null,
      currentSteamAssetId: null,
      status: initialStatus,
      holdingPurpose: 'APPRECIATION',
      costSource: 'UNLINKED',
      purchasePlatform: null,
      purchaseOrderId: null,
      purchaseTime: eventTime,
      purchaseCostCents: 0,
      targetDailyRentCents: null,
      cooldownUntil: null,
      settledType: null,
      settledTime: null,
      settledNetCents: null,
      notes: '手动新建归档',
      createdAt: nowSec,
      updatedAt: nowSec,
    })
    .run();

    confirmPendingOrderMatch({
      orderType: params.orderType,
      orderId: params.orderId,
      targetAssetId: assetId,
      nowSec,
      skipTransaction: true,
    });
  };

  if (params.skipTransaction) work();
  else runInSyncTransaction(work);

  return assetId;
}

/**
 * Dismisses / removes an irrelevant pending order (e.g. non-investment sticker/case)
 * from the confirmation queue and remembers its external ID so future syncs skip it.
 */
function dismissPendingOrderInTx(
  params: { orderType: 'RENTAL' | 'TRADE'; orderId: string },
  nowSec: number,
  ignoredKeysOut: string[],
  metaEntriesOut: IgnoredEntryRecord[],
): boolean {
  const db = getDb();
  const sqliteDb = getSqliteDb();

  if (params.orderType === 'RENTAL') {
    const existing = db
      .select({
        id: rentalOrders.id,
        platform: rentalOrders.platform,
        externalLeaseId: rentalOrders.externalLeaseId,
        syncAccountId: rentalOrders.syncAccountId,
        canonicalId: rentalOrders.canonicalId,
        netRentCents: rentalOrders.netRentCents,
      })
      .from(rentalOrders)
      .where(eq(rentalOrders.id, params.orderId))
      .get();
    if (!existing) return false;

    if (existing.externalLeaseId) {
      const ignoredKey = existing.syncAccountId
        ? syncOrderKey(existing.platform, existing.syncAccountId, 'RENTAL', existing.externalLeaseId)
        : `${existing.platform}:${existing.externalLeaseId}`;
      ignoredKeysOut.push(ignoredKey);
      metaEntriesOut.push({
        key: ignoredKey,
        kind: 'ORDER',
        platform: isTradingPlatform(existing.platform) ? existing.platform : null,
        category: 'RENTAL',
        externalId: existing.externalLeaseId,
        itemName: lookupDictDisplayName(existing.canonicalId),
        amountCents: existing.netRentCents,
        reason: '手动忽略',
        ignoredAt: nowSec,
      });
    }
    sqliteDb.runSync(
      `DELETE FROM cashflow_ledger WHERE ref_order_type = 'RENTAL' AND ref_order_id = ?`,
      [params.orderId],
    );
    sqliteDb.runSync(`DELETE FROM rental_orders WHERE id = ?`, [params.orderId]);
    return true;
  }

  const existing = db
    .select({
      id: tradeOrders.id,
      platform: tradeOrders.platform,
      externalOrderId: tradeOrders.externalOrderId,
      direction: tradeOrders.direction,
      syncAccountId: tradeOrders.syncAccountId,
      canonicalId: tradeOrders.canonicalId,
      netAmountCents: tradeOrders.netAmountCents,
    })
    .from(tradeOrders)
    .where(eq(tradeOrders.id, params.orderId))
    .get();
  if (!existing) return false;

  if (existing.externalOrderId) {
    const cat = existing.direction === 'BUY' ? 'BUY' : 'SELL';
    const ignoredKey = existing.syncAccountId
      ? syncOrderKey(existing.platform, existing.syncAccountId, cat, existing.externalOrderId)
      : `${existing.platform}:${existing.externalOrderId}`;
    ignoredKeysOut.push(ignoredKey);
    metaEntriesOut.push({
      key: ignoredKey,
      kind: 'ORDER',
      platform: isTradingPlatform(existing.platform) ? existing.platform : null,
      category: cat,
      externalId: existing.externalOrderId,
      itemName: lookupDictDisplayName(existing.canonicalId),
      amountCents: existing.netAmountCents,
      reason: '手动忽略',
      ignoredAt: nowSec,
    });
  }
  sqliteDb.runSync(
    `DELETE FROM cashflow_ledger WHERE ref_order_type = 'TRADE' AND ref_order_id = ?`,
    [params.orderId],
  );
  sqliteDb.runSync(`DELETE FROM trade_orders WHERE id = ?`, [params.orderId]);
  return true;
}

export function dismissPendingOrder(params: {
  orderType: 'RENTAL' | 'TRADE';
  orderId: string;
}): void {
  batchDismissPendingOrders([params]);
}

export function batchDismissPendingOrders(
  items: { orderType: 'RENTAL' | 'TRADE'; orderId: string }[],
): number {
  if (items.length === 0) return 0;
  ensureDatabaseInitialized();
  const sqliteDb = getSqliteDb();
  const nowSec = Math.floor(Date.now() / 1000);
  const seen = new Set<string>();
  const ignoredKeys: string[] = [];
  const metaEntries: IgnoredEntryRecord[] = [];
  let dismissed = 0;

  sqliteDb.withTransactionSync(() => {
    for (const item of items) {
      const k = `${item.orderType}:${item.orderId}`;
      if (seen.has(k)) continue;
      seen.add(k);
      if (dismissPendingOrderInTx(item, nowSec, ignoredKeys, metaEntries)) {
        dismissed += 1;
      }
    }
    if (ignoredKeys.length > 0 || metaEntries.length > 0) {
      addIgnoredExternalOrderKeys(ignoredKeys, metaEntries);
    }
  });

  return dismissed;
}

/**
 * Batch-dismisses all pending SELL / BUYOUT orders that have 0 matching holdings
 * (e.g. weekly drop cases / graffiti / non-investment items) and records their
 * external order IDs so they will not reappear on future syncs.
 */
export function batchDismissOrphanSellOrders(): number {
  ensureDatabaseInitialized();
  const db = getDb();
  const sqliteDb = getSqliteDb();
  const pending = getPendingConfirmationOrders().filter(
    (item) => item.orderType === 'TRADE' && item.tradeDirection !== 'BUY' && item.candidateAssets.length === 0,
  );
  if (pending.length === 0) return 0;

  const ignoredKeys: string[] = [];
  const metaEntries: IgnoredEntryRecord[] = [];
  const nowSec = Math.floor(Date.now() / 1000);
  let dismissed = 0;

  sqliteDb.withTransactionSync(() => {
    for (const item of pending) {
      const row = db
        .select({
          id: tradeOrders.id,
          direction: tradeOrders.direction,
          platform: tradeOrders.platform,
          externalOrderId: tradeOrders.externalOrderId,
          syncAccountId: tradeOrders.syncAccountId,
          canonicalId: tradeOrders.canonicalId,
          netAmountCents: tradeOrders.netAmountCents,
        })
        .from(tradeOrders)
        .where(eq(tradeOrders.id, item.orderId))
        .get();
      if (!row || row.direction === 'BUY') continue;

      if (row.externalOrderId) {
        const key = row.syncAccountId
          ? syncOrderKey(row.platform, row.syncAccountId, 'SELL', row.externalOrderId)
          : `${row.platform}:${row.externalOrderId}`;
        ignoredKeys.push(key);
        metaEntries.push({
          key,
          kind: 'ORDER',
          platform: isTradingPlatform(row.platform) ? row.platform : null,
          category: 'SELL',
          externalId: row.externalOrderId,
          itemName: lookupDictDisplayName(row.canonicalId),
          amountCents: row.netAmountCents,
          reason: '批量忽略无主卖单',
          ignoredAt: nowSec,
        });
      }
      sqliteDb.runSync(
        `DELETE FROM cashflow_ledger WHERE ref_order_type = 'TRADE' AND ref_order_id = ?`,
        [row.id],
      );
      sqliteDb.runSync(`DELETE FROM trade_orders WHERE id = ?`, [row.id]);
      dismissed++;
    }
    addIgnoredExternalOrderKeys(ignoredKeys, metaEntries);
  });
  return dismissed;
}

/**
 * Batch-archives all pending orders that have 0 existing candidate assets into
 * grouped historical SETTLED archives (1 per canonicalId) so historical rental
 * and sell records are preserved cleanly without manual tapping.
 */
export function batchArchiveOrphanPendingOrders(
  nowSec = Math.floor(Date.now() / 1000),
): number {
  const snapshot = loadFullPortfolioState();
  const archivable = new Set(snapshot.tradeOrders.filter((order) =>
    order.direction !== 'BUY' && order.netAmountCents > 0 && order.matchConfidence === 'PENDING_CONFIRM',
  ).map((order) => order.id));
  const pending = getPendingConfirmationOrders().filter((item) =>
    item.orderType === 'TRADE' && item.candidateAssets.length === 0 && archivable.has(item.orderId),
  );
  if (pending.length === 0) return 0;
  runInSyncTransaction(() => {
    for (const item of pending) {
      createAssetAndConfirmPendingOrder({
        orderType: item.orderType,
        orderId: item.orderId,
        nowSec,
        skipTransaction: true,
      });
    }
  });
  return pending.length;
}

export function autoBindUniquePendingOrders(
  nowSec = Math.floor(Date.now() / 1000),
): number {
  const snapshot = loadFullPortfolioState();
  const trades = new Map(snapshot.tradeOrders.map((order) => [order.id, order]));
  const rentalsById = new Map(snapshot.rentalOrders.map((order) => [order.id, order]));
  const rentalsByAsset = new Map<string, RentalOrderRecord[]>();
  const rentalsByAssetRecord: Record<string, RentalOrderRecord[]> = {};
  for (const r of snapshot.rentalOrders) {
    if (!r.assetId) continue;
    const list = rentalsByAsset.get(r.assetId) ?? [];
    list.push(r);
    rentalsByAsset.set(r.assetId, list);
    rentalsByAssetRecord[r.assetId] = list;
  }
  const hasOverlap = (assetId: string, startTime: number, endTime: number): boolean => {
    const existing = rentalsByAsset.get(assetId) ?? [];
    return existing.some((r) => {
      const existingEnd = r.actualReturnTime ?? r.expectedEndTime;
      return startTime < existingEnd - 60 && endTime > r.startTime + 60;
    });
  };
  const dictionary = new Map(snapshot.dictionary.map((item) => [item.canonicalId, item]));
  const pending = getPendingConfirmationOrders().sort((a, b) => a.eventTime - b.eventTime);
  const settledInBatch = new Set<string>();
  const backfilledInBatch = new Set<string>();
  const touchedRentalAssetIds = new Set<string>();
  let count = 0;

  getSqliteDb().withTransactionSync(() => {
    for (const item of pending) {
      const candidates = item.candidateAssets.filter((asset) => !settledInBatch.has(asset.id));
      const trade = trades.get(item.orderId);
      if (trade && trade.direction !== 'BUY') {
        if (trade.netAmountCents <= 0 || isRejectedPlatformTradePayload(trade.platform, trade.rawPayloadJson)) continue;
        const parsed = parseStoredSale(trade);
        const decision = matchIncomingItemToAsset({
          sourceType: 'SELL',
          canonicalId: item.canonicalId,
          marketHashName: parsed?.marketHashName ?? dictionary.get(item.canonicalId)?.marketHashName,
          eventTime: trade.tradeTime,
          paintWearRaw: parsed?.paintWearRaw,
          paintSeed: parsed?.paintSeed,
          steamAssetIds: [parsed?.steamAssetId, parsed?.originalSteamAssetId],
          compatibleCanonicalId: (id) => candidates.some((asset) => asset.canonicalId === id),
        }, candidates);
        if (decision.kind !== 'MATCHED') continue;
        confirmPendingOrderMatch({
          orderType: 'TRADE',
          orderId: item.orderId,
          targetAssetId: decision.assetId,
          nowSec,
          skipTransaction: true,
        });
        settledInBatch.add(decision.assetId);
        count++;
        continue;
      }

      if (item.orderType === 'RENTAL') {
        const rental = rentalsById.get(item.orderId);
        if (!rental) continue;
        const traits = parseStoredRentalTraits(rental);
        const rentalEnd = rental.actualReturnTime ?? rental.expectedEndTime;
        const decision = matchIncomingItemToAsset(
          {
            sourceType: 'RENTAL',
            canonicalId: item.canonicalId,
            marketHashName:
              traits?.marketHashName ??
              dictionary.get(item.canonicalId)?.marketHashName,
            compatibleCanonicalId: (id) =>
              candidates.some((asset) => asset.canonicalId === id),
            paintWearRaw: traits?.paintWearRaw,
            paintSeed: traits?.paintSeed,
            steamAssetIds: [traits?.steamAssetId, traits?.originalSteamAssetId],
            eventTime: rental.startTime,
            leaseStartTime: rental.startTime,
            leaseEndTime: rentalEnd,
          },
          candidates,
          rentalsByAssetRecord,
        );
        let targetAssetId: string | undefined =
          decision.kind === 'MATCHED' ? decision.assetId : undefined;

        // Only fall back to causal singleton / schedule disambiguation for wearless rentals (e.g. vanilla knives).
        if (!targetAssetId && (traits?.paintWear ?? null) === null) {
          const causalCandidates = candidates.filter(
            (asset) =>
              asset.costSource === 'UNLINKED' ||
              asset.purchaseTime - 43200 <= item.eventTime,
          );
          if (causalCandidates.length === 1) {
            targetAssetId = causalCandidates[0].id;
          } else if (causalCandidates.length > 1) {
            const nonOverlapping = causalCandidates.filter(
              (asset) => !hasOverlap(asset.id, rental.startTime, rentalEnd),
            );
            if (nonOverlapping.length === 1) {
              targetAssetId = nonOverlapping[0].id;
            }
          }
        }
        if (!targetAssetId) continue;
        confirmPendingOrderMatch({
          orderType: 'RENTAL',
          orderId: item.orderId,
          targetAssetId,
          nowSec,
          skipTransaction: true,
          skipRecalc: true,
        });
        touchedRentalAssetIds.add(targetAssetId);
        const assetRentals = rentalsByAsset.get(targetAssetId) ?? [];
        assetRentals.push(rental);
        rentalsByAsset.set(targetAssetId, assetRentals);
        rentalsByAssetRecord[targetAssetId] = assetRentals;
        count++;
        continue;
      }

      if (trade && trade.direction === 'BUY') {
        const orphanCandidates = candidates.filter(
          (asset) =>
            !backfilledInBatch.has(asset.id) &&
            (asset.costSource === 'UNLINKED' || asset.purchaseCostCents <= 0),
        );
        const parsed = parseStoredBuy(trade);
        const decision = matchIncomingItemToAsset(
          {
            sourceType: 'BUY',
            canonicalId: item.canonicalId,
            marketHashName:
              parsed?.marketHashName ??
              dictionary.get(item.canonicalId)?.marketHashName,
            eventTime: trade.tradeTime,
            paintWearRaw: parsed?.paintWearRaw,
            paintSeed: parsed?.paintSeed,
            steamAssetIds: [parsed?.steamAssetId, parsed?.originalSteamAssetId],
            compatibleCanonicalId: (id) =>
              orphanCandidates.some((asset) => asset.canonicalId === id),
          },
          orphanCandidates,
        );
        if (decision.kind !== 'MATCHED') continue;
        confirmPendingOrderMatch({
          orderType: 'TRADE',
          orderId: item.orderId,
          targetAssetId: decision.assetId,
          nowSec,
          skipTransaction: true,
        });
        backfilledInBatch.add(decision.assetId);
        count++;
        continue;
      }

      if (candidates.length === 1 && candidates[0].purchaseCostCents <= 0) {
        confirmPendingOrderMatch({
          orderType: item.orderType,
          orderId: item.orderId,
          targetAssetId: candidates[0].id,
          nowSec,
          skipTransaction: true,
        });
        count++;
      }
    }
  });

  for (const aid of touchedRentalAssetIds) {
    recalculateAssetStatusFromDb(aid, nowSec);
  }
  return count;
}
