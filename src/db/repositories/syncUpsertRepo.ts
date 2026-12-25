import { and, eq, isNull, ne } from 'drizzle-orm';
import type {
  UnifiedRentalOrderDTO,
  UnifiedTradeOrderDTO,
} from '@/adapters/platforms/types';
import { ensureDatabaseInitialized, getDb, getSqliteDb } from '@/db/client';
import {
  assets,
  cashflowLedger,
  rentalOrders,
  tradeOrders,
} from '@/db/schema';
import { sanitizePaintSeed, sanitizePaintWear } from '@/engine/fingerprint';
import type { AssetStatus, MatchConfidence, SettledType } from '@/types/domain';
import { recalculateAssetStatusFromDb } from '@/db/repositories/assetRepo';
import { DAY, genId } from '@/db/repositories/repoShared';

export function claimLegacySyncOrder(orderType: 'TRADE' | 'RENTAL', orderId: string, accountId: string): void {
  const table = orderType === 'TRADE' ? tradeOrders : rentalOrders;
  getDb().update(table).set({ syncAccountId: accountId })
    .where(and(eq(table.id, orderId), isNull(table.syncAccountId))).run();
}

export function upsertSyncedBuyOrderAndAsset(params: {
  order: UnifiedTradeOrderDTO;
  syncAccountId?: string;
  canonicalId: string;
  targetAssetId: string | null;
  createNewAsset: boolean;
  fingerprintHash: string | null;
  matchConfidence: MatchConfidence;
  nowSec: number;
  skipTransaction?: boolean;
}): {
  orderId: string;
  assetId: string | null;
  isNewOrder: boolean;
  createdAsset: boolean;
  backfilledOrphan: boolean;
} {
  ensureDatabaseInitialized();
  const db = getDb();
  const sqliteDb = getSqliteDb();

  const existingOrder = db
    .select()
    .from(tradeOrders)
    .where(
      and(
        eq(tradeOrders.platform, params.order.platform),
        eq(tradeOrders.externalOrderId, params.order.externalOrderId),
        eq(tradeOrders.direction, 'BUY'),
        params.syncAccountId ? eq(tradeOrders.syncAccountId, params.syncAccountId) : isNull(tradeOrders.syncAccountId),
      ),
    )
    .get();

  if (existingOrder) {
    return {
      orderId: existingOrder.id,
      assetId: existingOrder.assetId,
      isNewOrder: false,
      createdAsset: false,
      backfilledOrphan: false,
    };
  }

  const orderId = genId('ord-sync');
  const { raw: wearRaw, num: wearNum } = sanitizePaintWear(
    params.order.paintWearRaw,
  );
  const cleanSeed = sanitizePaintSeed(params.order.paintSeed, wearNum);

  let effectiveAssetId = params.targetAssetId;
  let createdAsset = false;
  let backfilledOrphan = false;

  const runWork = () => {
    if (effectiveAssetId) {
      const existingAsset = db
        .select()
        .from(assets)
        .where(eq(assets.id, effectiveAssetId))
        .get();

      if (
        existingAsset &&
        (existingAsset.costSource === 'UNLINKED' ||
          existingAsset.purchaseCostCents === 0)
      ) {
        db.update(assets)
          .set({
            costSource: 'SYNCED',
            purchasePlatform: params.order.platform,
            purchaseOrderId: orderId,
            purchaseTime: params.order.tradeTime,
            purchaseCostCents: params.order.netAmountCents,
            fingerprintHash:
              existingAsset.fingerprintHash ?? (existingAsset.canonicalId === params.canonicalId ? params.fingerprintHash : null),
            paintWearRaw: existingAsset.paintWearRaw ?? wearRaw,
            paintWear: existingAsset.paintWear ?? wearNum,
            paintSeed: existingAsset.paintSeed ?? cleanSeed,
            phaseTag: existingAsset.phaseTag ?? params.order.phaseTag ?? null,
            updatedAt: params.nowSec,
          })
          .where(eq(assets.id, effectiveAssetId))
          .run();
        backfilledOrphan = true;
      }
    } else if (params.createNewAsset) {
      // Guard against UNIQUE constraint on assets.fingerprint_hash (e.g. re-buying a previously sold skin)
      let safeFp = params.fingerprintHash;
      if (safeFp) {
        const fpClash = db
          .select({ id: assets.id })
          .from(assets)
          .where(eq(assets.fingerprintHash, safeFp))
          .get();
        if (fpClash) {
          safeFp = null;
        }
      }

      effectiveAssetId = genId('asset-sync');
      const purchaseCooldownUntil = params.order.tradeTime + 8 * DAY;
      const isInCooldown = purchaseCooldownUntil > params.nowSec;

      db.insert(assets)
        .values({
          id: effectiveAssetId,
          canonicalId: params.canonicalId,
          fingerprintHash: safeFp,
          paintWearRaw: wearRaw,
          paintWear: wearNum,
          paintSeed: cleanSeed,
          phaseTag: params.order.phaseTag ?? null,
          stickersJson: null,
          currentSteamAssetId: null,
          status: isInCooldown ? 'COOLDOWN' : 'IN_INVENTORY',
          costSource: 'SYNCED',
          purchasePlatform: params.order.platform,
          purchaseOrderId: orderId,
          purchaseTime: params.order.tradeTime,
          purchaseCostCents: params.order.netAmountCents,
          targetDailyRentCents: null,
          cooldownUntil: isInCooldown ? purchaseCooldownUntil : null,
          settledType: null,
          settledTime: null,
          settledNetCents: null,
          notes: `由 ${params.order.platform} 买单自动建档`,
          createdAt: params.nowSec,
          updatedAt: params.nowSec,
        })
        .run();
      createdAsset = true;
    }

    db.insert(tradeOrders)
      .values({
        id: orderId,
        platform: params.order.platform,
        externalOrderId: params.order.externalOrderId,
        syncAccountId: params.syncAccountId ?? null,
        direction: 'BUY',
        assetId: effectiveAssetId,
        canonicalId: params.canonicalId,
        matchConfidence: params.matchConfidence,
        grossAmountCents: params.order.grossAmountCents,
        feeCents: params.order.feeCents,
        netAmountCents: params.order.netAmountCents,
        tradeTime: params.order.tradeTime,
        rawPayloadJson: params.order.rawPayloadJson,
        createdAt: params.nowSec,
      })
      .run();

    if (effectiveAssetId && params.order.netAmountCents > 0) {
      if (backfilledOrphan) {
        sqliteDb.runSync(
          `DELETE FROM cashflow_ledger WHERE asset_id = ? AND flow_type = 'PURCHASE_OUT'`,
          [effectiveAssetId],
        );
      }
      db.insert(cashflowLedger)
        .values({
          id: genId('cf'),
          flowTime: params.order.tradeTime,
          flowType: 'PURCHASE_OUT',
          amountCents: -params.order.netAmountCents,
          assetId: effectiveAssetId,
          refOrderType: 'TRADE',
          refOrderId: orderId,
          notes: `${params.order.platform} 同步买入 (${params.order.externalOrderId})`,
          createdAt: params.nowSec,
        })
        .run();
    }
  };

  if (params.skipTransaction) {
    runWork();
  } else {
    sqliteDb.withTransactionSync(runWork);
  }

  return {
    orderId,
    assetId: effectiveAssetId,
    isNewOrder: true,
    createdAsset,
    backfilledOrphan,
  };
}

export function upsertSyncedSellOrBuyoutOrder(params: {
  order: UnifiedTradeOrderDTO;
  syncAccountId?: string;
  canonicalId: string;
  targetAssetId: string | null;
  matchConfidence: MatchConfidence;
  nowSec: number;
  skipTransaction?: boolean;
}): { orderId: string; isNewOrder: boolean; settledAsset: boolean } {
  ensureDatabaseInitialized();
  const db = getDb();
  const sqliteDb = getSqliteDb();

  const existingOrder = db
    .select()
    .from(tradeOrders)
    .where(
      and(
        eq(tradeOrders.platform, params.order.platform),
        eq(tradeOrders.externalOrderId, params.order.externalOrderId),
        ne(tradeOrders.direction, 'BUY'),
        params.syncAccountId ? eq(tradeOrders.syncAccountId, params.syncAccountId) : isNull(tradeOrders.syncAccountId),
      ),
    )
    .get();

  if (existingOrder && (
    existingOrder.assetId !== null || existingOrder.matchConfidence !== 'PENDING_CONFIRM'
    || existingOrder.direction === 'BUY' || params.targetAssetId === null
  )) {
    return { orderId: existingOrder.id, isNewOrder: false, settledAsset: false };
  }

  const orderId = existingOrder?.id ?? genId('ord-sell');
  const settledType: SettledType =
    params.order.direction === 'BUYOUT' ? 'BOUGHT_OUT' : 'SOLD';
  let settledAsset = false;

  const runWork = () => {
    const orderValues = {
        id: orderId,
        platform: params.order.platform,
        externalOrderId: params.order.externalOrderId,
        syncAccountId: params.syncAccountId ?? null,
        direction: params.order.direction,
        assetId: params.targetAssetId,
        canonicalId: params.canonicalId,
        matchConfidence: params.matchConfidence,
        grossAmountCents: params.order.grossAmountCents,
        feeCents: params.order.feeCents,
        netAmountCents: params.order.netAmountCents,
        tradeTime: params.order.tradeTime,
        rawPayloadJson: params.order.rawPayloadJson,
        createdAt: params.nowSec,
    };
    if (existingOrder) {
      db.update(tradeOrders).set({ ...orderValues, createdAt: existingOrder.createdAt })
        .where(eq(tradeOrders.id, orderId)).run();
    } else {
      db.insert(tradeOrders).values(orderValues).run();
    }

    if (params.targetAssetId) {
      db.update(assets)
        .set({
          status: 'SETTLED',
          cooldownUntil: null,
          settledType,
          settledTime: params.order.tradeTime,
          settledNetCents: params.order.netAmountCents,
          updatedAt: params.nowSec,
        })
        .where(eq(assets.id, params.targetAssetId))
        .run();
      settledAsset = true;

      if (params.order.netAmountCents > 0) {
        db.insert(cashflowLedger)
          .values({
            id: genId('cf'),
            flowTime: params.order.tradeTime,
            flowType: settledType === 'SOLD' ? 'SELL_IN' : 'BUYOUT_IN',
            amountCents: params.order.netAmountCents,
            assetId: params.targetAssetId,
            refOrderType: 'TRADE',
            refOrderId: orderId,
            notes: `${params.order.platform} 同步平仓 (${params.order.externalOrderId})`,
            createdAt: params.nowSec,
          })
          .run();
      }
    }
  };

  if (params.skipTransaction) {
    runWork();
  } else {
    sqliteDb.withTransactionSync(runWork);
  }

  return { orderId, isNewOrder: !existingOrder, settledAsset };
}

export function upsertSyncedRentalOrder(params: {
  order: UnifiedRentalOrderDTO;
  syncAccountId: string;
  canonicalId: string;
  targetAssetId: string | null;
  createOrphanAsset: boolean;
  fingerprintHash: string | null;
  matchConfidence: MatchConfidence;
  nowSec: number;
  skipTransaction?: boolean;
  skipRecalc?: boolean;
  replaceExistingAsset?: boolean;
}): {
  rentalId: string;
  assetId: string | null;
  isNewOrder: boolean;
  changed: boolean;
  createdOrphan: boolean;
  removedOrphanId: string | null;
} {
  ensureDatabaseInitialized();
  const db = getDb();
  const sqliteDb = getSqliteDb();

  const existing = db
    .select()
    .from(rentalOrders)
    .where(
      and(
        eq(rentalOrders.platform, params.order.platform),
        eq(rentalOrders.externalLeaseId, params.order.externalLeaseId),
        eq(rentalOrders.syncAccountId, params.syncAccountId),
      ),
    )
    .get();

  const { raw: wearRaw, num: wearNum } = sanitizePaintWear(
    params.order.paintWearRaw,
  );
  const cleanSeed = sanitizePaintSeed(params.order.paintSeed, wearNum);

  const rentalId = existing?.id ?? genId('lease-sync');
  const previousAssetId = existing?.assetId ?? null;
  let effectiveAssetId = params.replaceExistingAsset ? params.targetAssetId : previousAssetId ?? params.targetAssetId;
  let createdOrphan = false;
  let removedOrphanId: string | null = null;
  let changed = false;

  const runWork = () => {
    if (!existing && !effectiveAssetId && params.createOrphanAsset) {
      // If an asset with this exact physical fingerprint already exists (e.g. settled), link to it instead of crashing UNIQUE index
      const existingByFp = params.fingerprintHash
        ? db
            .select({ id: assets.id })
            .from(assets)
            .where(eq(assets.fingerprintHash, params.fingerprintHash))
            .get()
        : undefined;

      if (existingByFp) {
        effectiveAssetId = existingByFp.id;
      } else {
        effectiveAssetId = genId('asset-orphan');
        const initialStatus: AssetStatus =
          params.order.status === 'ACTIVE' || params.order.status === 'RETURNING'
            ? 'RENTING'
            : 'IN_INVENTORY';

        db.insert(assets)
          .values({
            id: effectiveAssetId,
            canonicalId: params.canonicalId,
            fingerprintHash: params.fingerprintHash,
            paintWearRaw: wearRaw,
            paintWear: wearNum,
            paintSeed: cleanSeed,
            phaseTag: null,
            stickersJson: null,
            currentSteamAssetId: null,
            status: initialStatus,
            costSource: 'UNLINKED',
            purchasePlatform: null,
            purchaseOrderId: null,
            purchaseTime: params.order.startTime,
            purchaseCostCents: 0,
            targetDailyRentCents: params.order.dailyRentCents,
            cooldownUntil: params.order.cooldownEndTime ?? null,
            settledType: null,
            settledTime: null,
            settledNetCents: null,
            notes: `由 ${params.order.platform} 租单自动创建，待同步买单或补录成本`,
            createdAt: params.nowSec,
            updatedAt: params.nowSec,
          })
          .run();
        createdOrphan = true;
      }
    }

    const values = {
      assetId: effectiveAssetId,
      matchConfidence: !existing || (existing.assetId !== effectiveAssetId && effectiveAssetId)
        ? params.matchConfidence
        : existing.matchConfidence,
      status: params.order.status,
      leaseDays: params.order.leaseDays,
      dailyRentCents: params.order.dailyRentCents,
      grossRentCents: params.order.grossRentCents,
      platformFeeCents: params.order.platformFeeCents,
      isSubleased: params.order.isSubleased ? 1 : 0,
      subleaseRewardCents: params.order.subleaseRewardCents ?? 0,
      netRentCents: params.order.netRentCents,
      depositCents: params.order.depositCents,
      compensationCents: params.order.compensationCents,
      expectedEndTime: params.order.expectedEndTime,
      actualReturnTime: params.order.actualReturnTime ?? null,
      cooldownEndTime: params.order.cooldownEndTime ?? null,
      sourceUpdatedAt: params.order.sourceUpdatedAt ?? null,
      rawPayloadJson: params.order.rawPayloadJson,
    };
    if (existing && (Object.keys(values) as (keyof typeof values)[])
      .every((key) => existing[key] === values[key])) return;
    changed = true;
    if (existing) {
      db.update(rentalOrders)
        .set({ ...values, updatedAt: params.nowSec })
        .where(eq(rentalOrders.id, existing.id))
        .run();
    } else {
      db.insert(rentalOrders)
        .values({
          id: rentalId,
          platform: params.order.platform,
          externalLeaseId: params.order.externalLeaseId,
          syncAccountId: params.syncAccountId,
          canonicalId: params.canonicalId,
          startTime: params.order.startTime,
          ...values,
          createdAt: params.nowSec,
          updatedAt: params.nowSec,
        })
        .run();
    }

    if (effectiveAssetId) {
      const cfTime = Math.min(
        params.order.actualReturnTime ?? params.order.startTime,
        params.nowSec,
      );
      for (const [flowType, amountCents, notes] of [
        ['RENT_IN', params.order.netRentCents, `${params.order.platform} 同步租金 (${params.order.leaseDays}天)`],
        ['COMPENSATION_IN', params.order.compensationCents, `${params.order.platform} 同步赔偿收入`],
      ] as const) {
        if (amountCents <= 0) {
          db.delete(cashflowLedger).where(and(eq(cashflowLedger.refOrderType, 'RENTAL'),
            eq(cashflowLedger.refOrderId, rentalId), eq(cashflowLedger.flowType, flowType))).run();
          continue;
        }
        const flow = { flowTime: cfTime, amountCents, assetId: effectiveAssetId, notes };
        db.insert(cashflowLedger).values({
          ...flow, id: genId('cf'), flowType, refOrderType: 'RENTAL', refOrderId: rentalId, createdAt: params.nowSec,
        }).onConflictDoUpdate({
          target: [cashflowLedger.refOrderType, cashflowLedger.refOrderId, cashflowLedger.flowType],
          set: flow,
        }).run();
      }
    }
  };

  const write = () => {
    runWork();
    if (previousAssetId && effectiveAssetId && previousAssetId !== effectiveAssetId) {
      const removed = sqliteDb.runSync(`DELETE FROM assets WHERE id = ?
        AND cost_source = 'UNLINKED' AND purchase_cost_cents = 0 AND purchase_order_id IS NULL
        AND current_steam_asset_id IS NULL AND notes LIKE '由 % 租单自动创建，待同步买单或补录成本'
        AND NOT EXISTS (SELECT 1 FROM trade_orders WHERE asset_id = assets.id)
        AND NOT EXISTS (SELECT 1 FROM rental_orders WHERE asset_id = assets.id)
        AND NOT EXISTS (SELECT 1 FROM cashflow_ledger WHERE asset_id = assets.id)`, [previousAssetId]);
      if (removed.changes > 0) removedOrphanId = previousAssetId;
      else recalculateAssetStatusFromDb(previousAssetId, params.nowSec);
    }
  };
  if (params.skipTransaction) write();
  else sqliteDb.withTransactionSync(write);

  if (changed && effectiveAssetId && !params.skipRecalc) {
    recalculateAssetStatusFromDb(effectiveAssetId, params.nowSec);
  }

  return {
    rentalId,
    assetId: effectiveAssetId,
    isNewOrder: !existing,
    changed,
    createdOrphan,
    removedOrphanId,
  };
}
