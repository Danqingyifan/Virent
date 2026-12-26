import { and, eq, ne } from 'drizzle-orm';
import { ensureDatabaseInitialized, getDb, getSqliteDb } from '@/db/client';
import {
  assets,
  cashflowLedger,
  itemDictionary,
  rentalOrders,
  tradeOrders,
} from '@/db/schema';
import {
  computeFingerprintHash,
  hasHighPrecisionFingerprintTraits,
  sanitizePaintSeed,
  sanitizePaintWear,
} from '@/engine/fingerprint';
import { canMergeDuplicateHoldings } from '@/engine/itemIdentity';
import { syncOrderKey } from '@/engine/orderSyncIdentity';
import { resolveAssetStatus } from '@/engine/stateMachine';
import {
  parseAttachedStickers,
  type AssetHoldingPurpose,
  type AssetStatus,
  type AttachedStickerRecord,
  type MatchConfidence,
  type PlatformCode,
  type RentalOrderRecord,
  type RentalStatus,
  type SettledType,
} from '@/types/domain';
import { syncTradeCashflowInTx } from '@/db/repositories/cashflowRepo';
import {
  addIgnoredExternalOrderKeys,
  getIgnoredSteamAssetIds,
  saveDeletedAssetSnapshotsBatch,
  type DeletedAssetSnapshot,
} from '@/db/repositories/recycleBinRepo';
import {
  closeActiveRentalsOnSettlementInTx,
  DAY,
  genId,
  getLockedRentalFeeIds,
  getLockedTradeFeeIds,
  isTradingPlatform,
  lookupDictDisplayName,
  resolveSafeFingerprintHash,
  runInSyncTransaction,
  saveAppSetting,
} from '@/db/repositories/repoShared';

export interface CreateManualAssetInput {
  canonicalId: string;
  paintWearRaw?: string | null;
  paintSeed?: number | null;
  phaseTag?: string | null;
  purchasePlatform: PlatformCode;
  purchaseCostCents: number;
  purchaseTime: number;
  initialStatus: Exclude<AssetStatus, 'SETTLED'>;
  holdingPurpose?: AssetHoldingPurpose;
  targetDailyRentCents?: number | null;
  cooldownDays?: number;
  notes?: string | null;
}

export function createManualAsset(input: CreateManualAssetInput): string {
  ensureDatabaseInitialized();
  const db = getDb();
  const sqliteDb = getSqliteDb();
  const nowSec = Math.floor(Date.now() / 1000);
  const assetId = genId('asset');
  const orderId = genId('ord');

  const { raw: wearRaw, num: wearNum } = sanitizePaintWear(input.paintWearRaw);
  const seed = sanitizePaintSeed(input.paintSeed, wearNum);
  const fingerprintHash =
    seed !== null && wearRaw !== null && hasHighPrecisionFingerprintTraits(seed, wearRaw)
      ? computeFingerprintHash(input.canonicalId, seed, wearRaw)
      : null;

  if (fingerprintHash !== null) {
    const duplicate = db
      .select({ id: assets.id })
      .from(assets)
      .where(eq(assets.fingerprintHash, fingerprintHash))
      .get();
    if (duplicate) {
      throw new Error('已存在相同磨损与模板编号的单品档案，请勿重复建档');
    }
  }

  const cooldownUntil =
    input.initialStatus === 'COOLDOWN'
      ? nowSec + (input.cooldownDays ?? 8) * DAY
      : null;

  sqliteDb.withTransactionSync(() => {
    db.insert(assets)
      .values({
        id: assetId,
        canonicalId: input.canonicalId,
        fingerprintHash,
        paintWearRaw: wearRaw,
        paintWear: wearNum,
        paintSeed: seed,
        phaseTag: input.phaseTag?.trim() || null,
        stickersJson: null,
        currentSteamAssetId: null,
        status: input.initialStatus,
        holdingPurpose: input.holdingPurpose ?? 'APPRECIATION',
        costSource: input.purchaseCostCents > 0 ? 'MANUAL' : 'UNLINKED',
        purchasePlatform: input.purchasePlatform,
        purchaseOrderId: input.purchaseCostCents > 0 ? orderId : null,
        purchaseTime: input.purchaseTime,
        purchaseCostCents: Math.max(0, input.purchaseCostCents),
        targetDailyRentCents: input.targetDailyRentCents ?? null,
        cooldownUntil,
        settledType: null,
        settledTime: null,
        settledNetCents: null,
        notes: input.notes?.trim() || null,
        createdAt: nowSec,
        updatedAt: nowSec,
      })
      .run();

    if (input.purchaseCostCents > 0) {
      db.insert(tradeOrders)
        .values({
          id: orderId,
          platform: input.purchasePlatform,
          externalOrderId: `MANUAL-${orderId}`,
          direction: 'BUY',
          assetId,
          canonicalId: input.canonicalId,
          matchConfidence: 'MANUAL',
          grossAmountCents: input.purchaseCostCents,
          feeCents: 0,
          netAmountCents: input.purchaseCostCents,
          tradeTime: input.purchaseTime,
          rawPayloadJson: null,
          createdAt: nowSec,
        })
        .run();

      db.insert(cashflowLedger)
        .values({
          id: genId('cf'),
          flowTime: input.purchaseTime,
          flowType: 'PURCHASE_OUT',
          amountCents: -input.purchaseCostCents,
          assetId,
          refOrderType: 'TRADE',
          refOrderId: orderId,
          notes: `手动建档买入 (${input.purchasePlatform})`,
          createdAt: nowSec,
        })
        .run();
    }
  });

  return assetId;
}

export function updateAssetCostAndNotes(params: {
  assetId: string;
  purchaseCostCents: number;
  purchaseTime: number;
  purchasePlatform: PlatformCode;
  notes: string | null;
  paintWearRaw?: string | null;
  paintSeed?: number | null;
  phaseTag?: string | null;
}): void {
  ensureDatabaseInitialized();
  const db = getDb();
  const sqliteDb = getSqliteDb();
  const nowSec = Math.floor(Date.now() / 1000);

  sqliteDb.withTransactionSync(() => {
    const existing = db
      .select()
      .from(assets)
      .where(eq(assets.id, params.assetId))
      .get();
    if (!existing) return;

    const orderId = existing.purchaseOrderId ?? genId('ord-cost');
    const traitsProvided =
      params.paintWearRaw !== undefined ||
      params.paintSeed !== undefined ||
      params.phaseTag !== undefined;
    const nextWear =
      params.paintWearRaw !== undefined
        ? sanitizePaintWear(params.paintWearRaw)
        : sanitizePaintWear(existing.paintWearRaw ?? existing.paintWear);
    const nextSeed =
      params.paintSeed !== undefined
        ? sanitizePaintSeed(params.paintSeed, nextWear.num)
        : sanitizePaintSeed(existing.paintSeed, nextWear.num);
    const nextPhaseTag =
      params.phaseTag !== undefined
        ? params.phaseTag?.trim() || null
        : existing.phaseTag;
    const candidateFingerprintHash = traitsProvided
      ? nextSeed !== null &&
        nextWear.raw !== null &&
        hasHighPrecisionFingerprintTraits(nextSeed, nextWear.raw)
        ? computeFingerprintHash(existing.canonicalId, nextSeed, nextWear.raw)
        : null
      : existing.fingerprintHash;
    const nextFingerprintHash =
      existing.status === 'SETTLED'
        ? candidateFingerprintHash
        : resolveSafeFingerprintHash(candidateFingerprintHash, params.assetId);

    const attachedStickers = parseAttachedStickers(existing.stickersJson);
    const stickersCostCents = attachedStickers.reduce(
      (sum, s) => sum + Math.max(0, Math.round(s.costCents)),
      0,
    );
    const totalCostCents = Math.max(0, Math.round(params.purchaseCostCents));
    const weaponBuyCostCents = Math.max(0, totalCostCents - stickersCostCents);

    db.update(assets)
      .set({
        purchaseCostCents: totalCostCents,
        purchaseTime: params.purchaseTime,
        purchasePlatform: params.purchasePlatform,
        purchaseOrderId: totalCostCents > 0 ? orderId : existing.purchaseOrderId,
        costSource: totalCostCents > 0 ? 'MANUAL' : 'UNLINKED',
        notes: params.notes,
        paintWearRaw: traitsProvided ? nextWear.raw : existing.paintWearRaw,
        paintWear: traitsProvided ? nextWear.num : existing.paintWear,
        paintSeed: traitsProvided ? nextSeed : existing.paintSeed,
        phaseTag: traitsProvided ? nextPhaseTag : existing.phaseTag,
        fingerprintHash: nextFingerprintHash,
        updatedAt: nowSec,
      })
      .where(eq(assets.id, params.assetId))
      .run();

    // Clear any stale MANUAL cost-delta cashflow for this asset without touching attached stickers' cashflows
    sqliteDb.runSync(
      `DELETE FROM cashflow_ledger
       WHERE asset_id = ? AND ref_order_type = 'MANUAL' AND ref_order_id = ? AND flow_type = 'PURCHASE_OUT'`,
      [params.assetId, params.assetId],
    );

    if (totalCostCents > 0) {
      db.insert(tradeOrders)
        .values({
          id: orderId,
          platform: params.purchasePlatform,
          externalOrderId: `MANUAL-${orderId}`,
          direction: 'BUY',
          assetId: params.assetId,
          canonicalId: existing.canonicalId,
          matchConfidence: 'MANUAL',
          grossAmountCents: weaponBuyCostCents,
          feeCents: 0,
          netAmountCents: weaponBuyCostCents,
          tradeTime: params.purchaseTime,
          rawPayloadJson: null,
          createdAt: nowSec,
        })
        .onConflictDoUpdate({
          target: tradeOrders.id,
          set: {
            platform: params.purchasePlatform,
            grossAmountCents: weaponBuyCostCents,
            feeCents: 0,
            netAmountCents: weaponBuyCostCents,
            tradeTime: params.purchaseTime,
          },
        })
        .run();

      syncTradeCashflowInTx({
        orderId,
        assetId: params.assetId,
        direction: 'BUY',
        matchConfidence: 'MANUAL',
        netAmountCents: weaponBuyCostCents,
        flowTime: params.purchaseTime,
        notes: '更新/补录购入成本',
        nowSec,
      });
    } else {
      if (existing.purchaseOrderId) {
        sqliteDb.runSync(
          `DELETE FROM cashflow_ledger WHERE ref_order_type = 'TRADE' AND ref_order_id = ? AND flow_type = 'PURCHASE_OUT'`,
          [existing.purchaseOrderId],
        );
        const prevBuy = db
          .select()
          .from(tradeOrders)
          .where(eq(tradeOrders.id, existing.purchaseOrderId))
          .get();
        if (prevBuy && prevBuy.matchConfidence === 'MANUAL') {
          db.update(tradeOrders)
            .set({ grossAmountCents: 0, feeCents: 0, netAmountCents: 0 })
            .where(eq(tradeOrders.id, prevBuy.id))
            .run();
        }
      }
    }
  });
}

export function settleAsset(params: {
  assetId: string;
  settledType: SettledType;
  settledNetCents: number;
  grossAmountCents?: number;
  feeCents?: number;
  settledTime: number;
  platform: PlatformCode;
}): void {
  ensureDatabaseInitialized();
  const db = getDb();
  const sqliteDb = getSqliteDb();
  const nowSec = Math.floor(Date.now() / 1000);
  const feeCents = Math.max(0, Math.round(params.feeCents ?? 0));
  const netCents = Math.max(0, Math.round(params.settledNetCents));
  const grossCents =
    params.grossAmountCents !== undefined
      ? Math.max(netCents, Math.round(params.grossAmountCents))
      : netCents + feeCents;

  sqliteDb.withTransactionSync(() => {
    const asset = db
      .select()
      .from(assets)
      .where(eq(assets.id, params.assetId))
      .get();
    if (!asset) return;

    const orderId = genId('ord-settle');

    closeActiveRentalsOnSettlementInTx(params.assetId, params.settledTime, nowSec);

    db.update(assets)
      .set({
        status: 'SETTLED',
        cooldownUntil: null,
        settledType: params.settledType,
        settledTime: params.settledTime,
        settledNetCents: netCents,
        updatedAt: nowSec,
      })
      .where(eq(assets.id, params.assetId))
      .run();

    db.insert(tradeOrders)
      .values({
        id: orderId,
        platform: params.platform,
        externalOrderId: `MANUAL-${orderId}`,
        direction: params.settledType === 'BOUGHT_OUT' ? 'BUYOUT' : 'SELL',
        assetId: params.assetId,
        canonicalId: asset.canonicalId,
        matchConfidence: 'MANUAL',
        grossAmountCents: grossCents,
        feeCents,
        netAmountCents: netCents,
        tradeTime: params.settledTime,
        rawPayloadJson: null,
        createdAt: nowSec,
      })
      .run();

    syncTradeCashflowInTx({
      orderId,
      assetId: params.assetId,
      direction: params.settledType === 'BOUGHT_OUT' ? 'BUYOUT' : 'SELL',
      matchConfidence: 'MANUAL',
      netAmountCents: netCents,
      flowTime: params.settledTime,
      notes: `平仓结算 (${params.settledType})`,
      nowSec,
    });
  });
}

/**
 * Batch ¥0 write-off settlement (e.g. opened cases, applied stickers, gifts).
 * Inserts a MANUAL ¥0 trade_order so startup repair never reverts it and
 * `undoAssetSale` works cleanly, while keeping existing PURCHASE_OUT cashflows
 * intact for accurate XIRR.
 */
export function batchSettleAssetsZero(params: {
  assetIds: string[];
  settledType?: SettledType;
  platform?: PlatformCode;
  settledTime?: number;
  nowSec?: number;
}): number {
  ensureDatabaseInitialized();
  const db = getDb();
  const sqliteDb = getSqliteDb();
  const nowSec = params.nowSec ?? Math.floor(Date.now() / 1000);
  const settledTime = params.settledTime ?? nowSec;
  const settledType = params.settledType ?? 'SOLD';
  const uniqueIds = Array.from(new Set(params.assetIds.map((id) => id.trim()).filter(Boolean)));
  if (uniqueIds.length === 0) return 0;

  let settledCount = 0;
  sqliteDb.withTransactionSync(() => {
    for (const assetId of uniqueIds) {
      const asset = db
        .select()
        .from(assets)
        .where(eq(assets.id, assetId))
        .get();
      if (!asset || asset.status === 'SETTLED') continue;

      sqliteDb.runSync(
        `UPDATE rental_orders
         SET status = 'COMPLETED',
             actual_return_time = COALESCE(actual_return_time, ?),
             cooldown_end_time = NULL,
             updated_at = ?
         WHERE asset_id = ? AND status IN ('ACTIVE', 'RETURNING')`,
        [settledTime, nowSec, asset.id],
      );

      const orderId = genId('ord-writeoff');
      db.insert(tradeOrders)
        .values({
          id: orderId,
          platform: params.platform ?? (asset.purchasePlatform as PlatformCode | null) ?? 'MANUAL',
          externalOrderId: `MANUAL-WRITEOFF-${orderId}`,
          direction: settledType === 'BOUGHT_OUT' ? 'BUYOUT' : 'SELL',
          assetId: asset.id,
          canonicalId: asset.canonicalId,
          matchConfidence: 'MANUAL',
          grossAmountCents: 0,
          feeCents: 0,
          netAmountCents: 0,
          tradeTime: settledTime,
          rawPayloadJson: null,
          createdAt: nowSec,
        })
        .run();

      db.update(assets)
        .set({
          status: 'SETTLED',
          settledType,
          settledTime,
          settledNetCents: 0,
          cooldownUntil: null,
          updatedAt: nowSec,
        })
        .where(eq(assets.id, asset.id))
        .run();

      settledCount += 1;
    }
  });

  return settledCount;
}

export function updateAssetSteamSyncState(params: {
  assetId: string;
  status: AssetStatus;
  cooldownUntil: number | null;
  currentSteamAssetId: string;
}): void {
  ensureDatabaseInitialized();
  const db = getDb();
  const nowSec = Math.floor(Date.now() / 1000);

  db.update(assets)
    .set({
      status: params.status,
      cooldownUntil: params.cooldownUntil,
      currentSteamAssetId: params.currentSteamAssetId,
      updatedAt: nowSec,
    })
    .where(eq(assets.id, params.assetId))
    .run();
}

export function createUnlinkedSteamAsset(params: {
  canonicalId: string;
  steamAssetId: string;
  status: 'IN_INVENTORY' | 'COOLDOWN';
  cooldownUntil: number | null;
  discoveredAt: number;
  accountLabel?: string;
}): string {
  ensureDatabaseInitialized();
  const db = getDb();
  const assetId = genId('asset');
  const notePrefix = params.accountLabel
    ? `由 Steam [${params.accountLabel}] 公开库存扫描导入`
    : '由 Steam 公开库存自动扫描导入';

  db.insert(assets)
    .values({
      id: assetId,
      canonicalId: params.canonicalId,
      fingerprintHash: null,
      paintWearRaw: null,
      paintWear: null,
      paintSeed: null,
      phaseTag: null,
      stickersJson: null,
      currentSteamAssetId: params.steamAssetId,
      status: params.status,
      holdingPurpose: 'APPRECIATION',
      costSource: 'UNLINKED',
      purchasePlatform: null,
      purchaseOrderId: null,
      purchaseTime: params.discoveredAt,
      purchaseCostCents: 0,
      targetDailyRentCents: null,
      cooldownUntil: params.cooldownUntil,
      settledType: null,
      settledTime: null,
      settledNetCents: null,
      notes: `${notePrefix}，待补录购入成本`,
      createdAt: params.discoveredAt,
      updatedAt: params.discoveredAt,
    })
    .run();

  return assetId;
}

export function recalculateAssetStatusFromDb(
  assetId: string,
  nowSec: number = Math.floor(Date.now() / 1000),
): void {
  ensureDatabaseInitialized();
  const db = getDb();

  const asset = db
    .select()
    .from(assets)
    .where(eq(assets.id, assetId))
    .get();
  if (!asset) return;

  const assetRentals = db
    .select()
    .from(rentalOrders)
    .where(eq(rentalOrders.assetId, assetId))
    .all()
    .map<RentalOrderRecord>((r) => ({
      id: r.id,
      platform: r.platform as PlatformCode,
      externalLeaseId: r.externalLeaseId,
      assetId: r.assetId,
      canonicalId: r.canonicalId,
      matchConfidence: r.matchConfidence as MatchConfidence,
      status: r.status as RentalStatus,
      leaseDays: r.leaseDays,
      dailyRentCents: r.dailyRentCents,
      grossRentCents: r.grossRentCents,
      platformFeeCents: r.platformFeeCents,
      netRentCents: r.netRentCents,
      depositCents: r.depositCents,
      compensationCents: r.compensationCents,
      startTime: r.startTime,
      expectedEndTime: r.expectedEndTime,
      actualReturnTime: r.actualReturnTime,
      cooldownEndTime: r.cooldownEndTime,
      rawPayloadJson: r.rawPayloadJson,
      createdAt: r.createdAt,
      updatedAt: r.updatedAt,
    }));

  const resolved = resolveAssetStatus(
    {
      currentStatus: asset.status as AssetStatus,
      settledType: (asset.settledType as SettledType | null) ?? null,
      existingCooldownUntil: asset.cooldownUntil,
      isListed: asset.status === 'LISTED',
      rentals: assetRentals,
    },
    nowSec,
  );

  if (
    resolved.status !== asset.status ||
    resolved.cooldownUntil !== asset.cooldownUntil
  ) {
    db.update(assets)
      .set({
        status: resolved.status,
        cooldownUntil: resolved.cooldownUntil,
        updatedAt: nowSec,
      })
      .where(eq(assets.id, assetId))
      .run();
  }
}

export function repairPositionAfterSaleRemoval(assetId: string, nowSec: number): void {
  const db = getDb();
  const sale = getSqliteDb().getFirstSync<{ direction: string; trade_time: number; net_amount_cents: number }>(
    `SELECT direction, trade_time, net_amount_cents FROM trade_orders
     WHERE asset_id = ? AND direction IN ('SELL', 'BUYOUT') AND match_confidence != 'IGNORED'
     ORDER BY trade_time DESC LIMIT 1`, [assetId],
  );
  db.update(assets).set({
    status: sale ? 'SETTLED' : 'IN_INVENTORY',
    settledType: sale ? (sale.direction === 'BUYOUT' ? 'BOUGHT_OUT' : 'SOLD') : null,
    settledTime: sale?.trade_time ?? null,
    settledNetCents: sale?.net_amount_cents ?? null,
    updatedAt: nowSec,
  }).where(eq(assets.id, assetId)).run();
  if (!sale) recalculateAssetStatusFromDb(assetId, nowSec);
}

export function ignoreSale(orderId: string): void {
  getDb().update(tradeOrders).set({ assetId: null, matchConfidence: 'IGNORED' })
    .where(eq(tradeOrders.id, orderId)).run();
  getSqliteDb().runSync(
    `DELETE FROM cashflow_ledger WHERE ref_order_type = 'TRADE' AND ref_order_id = ?`, [orderId],
  );
}

export function undoAssetSale(assetId: string, nowSec = Math.floor(Date.now() / 1000)): void {
  runInSyncTransaction(() => {
    const db = getDb();
    const sqliteDb = getSqliteDb();
    const asset = db.select().from(assets).where(eq(assets.id, assetId)).get();
    if (!asset || asset.status !== 'SETTLED') {
      throw new Error('此档案没有可撤销的平仓记录');
    }
    const sales = db.select({ id: tradeOrders.id }).from(tradeOrders)
      .where(and(eq(tradeOrders.assetId, assetId), ne(tradeOrders.direction, 'BUY'))).all();
    for (const sale of sales) ignoreSale(sale.id);
    sqliteDb.runSync(
      `UPDATE rental_orders
       SET status = 'COMPLETED', updated_at = ?
       WHERE asset_id = ? AND status IN ('BOUGHT_OUT', 'COMPENSATED')`,
      [nowSec, assetId],
    );
    repairPositionAfterSaleRemoval(assetId, nowSec);
  });
}

export function refreshSettledAssetFromLatestSaleInTx(assetId: string, nowSec: number): void {
  const db = getDb();
  const sqliteDb = getSqliteDb();
  const asset = db.select().from(assets).where(eq(assets.id, assetId)).get();
  if (!asset || asset.status !== 'SETTLED') return;
  const latestSale = sqliteDb.getFirstSync<{
    direction: string;
    trade_time: number;
    net_amount_cents: number;
  }>(
    `SELECT direction, trade_time, net_amount_cents FROM trade_orders
     WHERE asset_id = ? AND direction IN ('SELL', 'BUYOUT') AND match_confidence != 'IGNORED'
     ORDER BY trade_time DESC LIMIT 1`,
    [assetId],
  );
  if (!latestSale) return;
  const nextSettledType: SettledType =
    latestSale.direction === 'BUYOUT'
      ? 'BOUGHT_OUT'
      : asset.settledType === 'COMPENSATED'
        ? 'COMPENSATED'
        : 'SOLD';
  db.update(assets)
    .set({
      settledTime: latestSale.trade_time,
      settledNetCents: latestSale.net_amount_cents,
      settledType: nextSettledType,
      updatedAt: nowSec,
    })
    .where(eq(assets.id, assetId))
    .run();
}

function updateAssetManualStatusInTx(
  assetId: string,
  status: Exclude<AssetStatus, 'SETTLED'>,
  cooldownUntil: number | null,
  nowSec: number,
): boolean {
  const db = getDb();
  const sqliteDb = getSqliteDb();
  const existing = db
    .select()
    .from(assets)
    .where(eq(assets.id, assetId))
    .get();
  if (!existing || existing.status === 'SETTLED') return false;

  // Close active/returning rentals when manually overriding away from RENTING
  // so subsequent recalculateAssetStatusFromDb calls preserve the override.
  if (status !== 'RENTING') {
    sqliteDb.runSync(
      `UPDATE rental_orders
       SET status = 'COMPLETED',
           actual_return_time = COALESCE(actual_return_time, ?),
           cooldown_end_time = ?,
           updated_at = ?
       WHERE asset_id = ? AND status IN ('ACTIVE', 'RETURNING')`,
      [nowSec, cooldownUntil, nowSec, assetId],
    );
  }

  db.update(assets)
    .set({
      status,
      cooldownUntil,
      settledType: null,
      settledTime: null,
      settledNetCents: null,
      updatedAt: nowSec,
    })
    .where(eq(assets.id, assetId))
    .run();
  return true;
}

export function updateAssetManualStatus(params: {
  assetId: string;
  status: Exclude<AssetStatus, 'SETTLED'>;
  cooldownUntil: number | null;
  nowSec?: number;
}): void {
  batchUpdateAssetManualStatus({
    assetIds: [params.assetId],
    status: params.status,
    cooldownUntil: params.cooldownUntil,
    nowSec: params.nowSec,
  });
}

export function batchUpdateAssetManualStatus(params: {
  assetIds: string[];
  status: Exclude<AssetStatus, 'SETTLED'>;
  cooldownUntil: number | null;
  nowSec?: number;
}): number {
  const uniqueIds = Array.from(new Set(params.assetIds.map((id) => id.trim()).filter(Boolean)));
  if (uniqueIds.length === 0) return 0;
  ensureDatabaseInitialized();
  const sqliteDb = getSqliteDb();
  const nowSec = params.nowSec ?? Math.floor(Date.now() / 1000);
  const cooldownUntil =
    params.status === 'COOLDOWN' ? params.cooldownUntil : null;

  let updated = 0;
  sqliteDb.withTransactionSync(() => {
    for (const assetId of uniqueIds) {
      if (updateAssetManualStatusInTx(assetId, params.status, cooldownUntil, nowSec)) {
        updated += 1;
      }
    }
  });
  return updated;
}

export function updateAssetHoldingPurpose(
  assetId: string,
  holdingPurpose: AssetHoldingPurpose,
): void {
  batchUpdateAssetHoldingPurpose([assetId], holdingPurpose);
}

export function batchUpdateAssetHoldingPurpose(
  assetIds: string[],
  holdingPurpose: AssetHoldingPurpose,
): number {
  const uniqueIds = Array.from(
    new Set(assetIds.map((id) => id.trim()).filter(Boolean)),
  );
  if (uniqueIds.length === 0) return 0;
  ensureDatabaseInitialized();
  const db = getDb();
  const sqliteDb = getSqliteDb();
  const nowSec = Math.floor(Date.now() / 1000);
  let updated = 0;

  sqliteDb.withTransactionSync(() => {
    for (const assetId of uniqueIds) {
      const existing = db
        .select({ id: assets.id })
        .from(assets)
        .where(eq(assets.id, assetId))
        .get();
      if (!existing) continue;
      db.update(assets)
        .set({
          holdingPurpose,
          updatedAt: nowSec,
        })
        .where(eq(assets.id, assetId))
        .run();
      updated += 1;
    }
  });
  return updated;
}

/**
 * Permanently removes an asset (and its linked trade/rental/cashflow rows) from
 * the local ledger. If the asset has a Steam assetid, remembers it in
 * `ignored_steam_asset_ids` so future Steam inventory scans won't re-import it.
 */
export function attachStickersToAsset(params: {
  targetAssetId: string;
  stickerAssetIds: string[];
  nowSec?: number;
}): { attachedCount: number; addedCostCents: number } {
  ensureDatabaseInitialized();
  const db = getDb();
  const sqliteDb = getSqliteDb();
  const nowSec = params.nowSec ?? Math.floor(Date.now() / 1000);

  let attachedCount = 0;
  let addedCostCents = 0;

  sqliteDb.withTransactionSync(() => {
    const target = db
      .select()
      .from(assets)
      .where(eq(assets.id, params.targetAssetId))
      .get();
    if (!target) {
      throw new Error('目标饰品不存在');
    }

    const uniqueIds = Array.from(
      new Set(
        params.stickerAssetIds
          .map((id) => id.trim())
          .filter((id) => Boolean(id) && id !== params.targetAssetId),
      ),
    );
    const stickerAssets = uniqueIds
      .map((id) => db.select().from(assets).where(eq(assets.id, id)).get())
      .filter(
        (row): row is NonNullable<typeof row> =>
          Boolean(row) && row!.status !== 'SETTLED',
      );
    if (stickerAssets.length === 0) {
      throw new Error('请先选择至少一件在库印花或挂件');
    }

    const existingStickers = parseAttachedStickers(target.stickersJson);
    const newStickers: AttachedStickerRecord[] = [];

    for (const s of stickerAssets) {
      const linkedBuys = db
        .select({ id: tradeOrders.id })
        .from(tradeOrders)
        .where(
          and(eq(tradeOrders.assetId, s.id), eq(tradeOrders.direction, 'BUY')),
        )
        .all();
      const sourceBuyOrderIds = linkedBuys.map((b) => b.id);
      for (const buyId of sourceBuyOrderIds) {
        sqliteDb.runSync(
          `UPDATE trade_orders SET asset_id = ? WHERE id = ?`,
          [target.id, buyId],
        );
      }

      const linkedPurchaseCfs = db
        .select({ id: cashflowLedger.id })
        .from(cashflowLedger)
        .where(
          and(
            eq(cashflowLedger.assetId, s.id),
            eq(cashflowLedger.flowType, 'PURCHASE_OUT'),
          ),
        )
        .all();
      const sourceCashflowIds = linkedPurchaseCfs.map((cf) => cf.id);
      for (const cfId of sourceCashflowIds) {
        sqliteDb.runSync(
          `UPDATE cashflow_ledger SET asset_id = ? WHERE id = ?`,
          [target.id, cfId],
        );
      }

      const stickerCost = Math.max(0, s.purchaseCostCents);
      if (stickerCost > 0 && sourceCashflowIds.length === 0) {
        const cfId = genId('cf');
        db.insert(cashflowLedger)
          .values({
            id: cfId,
            flowTime: s.purchaseTime,
            flowType: 'PURCHASE_OUT',
            amountCents: -stickerCost,
            assetId: target.id,
            refOrderType: 'TRADE',
            refOrderId: sourceBuyOrderIds[0] ?? null,
            notes: '印花成本并入饰品',
            createdAt: nowSec,
          })
          .run();
        sourceCashflowIds.push(cfId);
      }

      // Safety cleanup of any non-BUY trade, rental, or non-PURCHASE_OUT cashflow referencing s.id
      sqliteDb.runSync(
        `DELETE FROM trade_orders WHERE asset_id = ? AND direction != 'BUY'`,
        [s.id],
      );
      sqliteDb.runSync(`DELETE FROM rental_orders WHERE asset_id = ?`, [s.id]);
      sqliteDb.runSync(
        `DELETE FROM cashflow_ledger WHERE asset_id = ? AND flow_type != 'PURCHASE_OUT'`,
        [s.id],
      );

      sqliteDb.runSync(`DELETE FROM assets WHERE id = ?`, [s.id]);

      const stickerName =
        lookupDictDisplayName(s.canonicalId) ?? s.canonicalId;
      newStickers.push({
        id: genId('stk'),
        canonicalId: s.canonicalId,
        name: stickerName,
        costCents: stickerCost,
        purchaseTime: s.purchaseTime,
        purchasePlatform: (s.purchasePlatform as PlatformCode | null) ?? null,
        attachedAt: nowSec,
        sourceAssetId: s.id,
        sourceSteamAssetId: s.currentSteamAssetId ?? null,
        sourceBuyOrderIds,
        sourceCashflowIds,
      });

      attachedCount += 1;
      addedCostCents += stickerCost;
    }

    const nextCostCents = target.purchaseCostCents + addedCostCents;
    const nextCostSource =
      nextCostCents > 0 && target.costSource === 'UNLINKED'
        ? 'SYNCED'
        : target.costSource;

    db.update(assets)
      .set({
        purchaseCostCents: nextCostCents,
        costSource: nextCostSource,
        stickersJson: JSON.stringify([...existingStickers, ...newStickers]),
        updatedAt: nowSec,
      })
      .where(eq(assets.id, target.id))
      .run();
  });

  return { attachedCount, addedCostCents };
}

export function detachStickerFromAsset(params: {
  targetAssetId: string;
  stickerRecordId: string;
  nowSec?: number;
}): { restoredAssetId: string; deductedCostCents: number } {
  ensureDatabaseInitialized();
  const db = getDb();
  const sqliteDb = getSqliteDb();
  const nowSec = params.nowSec ?? Math.floor(Date.now() / 1000);

  let restoredAssetId = '';
  let deductedCostCents = 0;

  sqliteDb.withTransactionSync(() => {
    const target = db
      .select()
      .from(assets)
      .where(eq(assets.id, params.targetAssetId))
      .get();
    if (!target) {
      throw new Error('目标饰品不存在');
    }

    const existingStickers = parseAttachedStickers(target.stickersJson);
    const rec = existingStickers.find((x) => x.id === params.stickerRecordId);
    if (!rec) {
      throw new Error('未找到对应的已绑定印花记录');
    }

    const costCents = Math.max(0, Math.round(rec.costCents));
    restoredAssetId = genId('asset-stk');
    deductedCostCents = costCents;

    db.insert(assets)
      .values({
        id: restoredAssetId,
        canonicalId: rec.canonicalId,
        fingerprintHash: null,
        paintWearRaw: null,
        paintWear: null,
        paintSeed: null,
        phaseTag: null,
        stickersJson: null,
        currentSteamAssetId: rec.sourceSteamAssetId ?? null,
        status: 'IN_INVENTORY',
        holdingPurpose: 'APPRECIATION',
        costSource: costCents > 0 ? 'SYNCED' : 'UNLINKED',
        purchasePlatform: rec.purchasePlatform,
        purchaseOrderId: rec.sourceBuyOrderIds?.[0] ?? null,
        purchaseTime: rec.purchaseTime,
        purchaseCostCents: costCents,
        targetDailyRentCents: null,
        cooldownUntil: null,
        settledType: null,
        settledTime: null,
        settledNetCents: null,
        notes: '从饰品退回仓库',
        createdAt: nowSec,
        updatedAt: nowSec,
      })
      .run();

    for (const buyId of rec.sourceBuyOrderIds ?? []) {
      sqliteDb.runSync(
        `UPDATE trade_orders SET asset_id = ? WHERE id = ? AND asset_id = ?`,
        [restoredAssetId, buyId, target.id],
      );
    }

    let reparentedCfCount = 0;
    for (const cfId of rec.sourceCashflowIds ?? []) {
      const cfRow = db
        .select({ id: cashflowLedger.id })
        .from(cashflowLedger)
        .where(
          and(
            eq(cashflowLedger.id, cfId),
            eq(cashflowLedger.assetId, target.id),
          ),
        )
        .get();
      if (cfRow) {
        sqliteDb.runSync(
          `UPDATE cashflow_ledger SET asset_id = ? WHERE id = ?`,
          [restoredAssetId, cfId],
        );
        reparentedCfCount += 1;
      }
    }

    // Fallback after cashflow rebuild / backup restore where cashflow row IDs were regenerated:
    // match by stable (ref_order_type = 'TRADE', ref_order_id IN sourceBuyOrderIds).
    if (reparentedCfCount === 0 && (rec.sourceBuyOrderIds?.length ?? 0) > 0) {
      for (const buyId of rec.sourceBuyOrderIds ?? []) {
        const res = sqliteDb.runSync(
          `UPDATE cashflow_ledger
           SET asset_id = ?
           WHERE ref_order_type = 'TRADE'
             AND ref_order_id = ?
             AND flow_type = 'PURCHASE_OUT'
             AND asset_id = ?`,
          [restoredAssetId, buyId, target.id],
        );
        reparentedCfCount += res.changes;
      }
    }

    if (costCents > 0 && reparentedCfCount === 0) {
      const existingTargetCf = db
        .select()
        .from(cashflowLedger)
        .where(
          and(
            eq(cashflowLedger.assetId, target.id),
            eq(cashflowLedger.flowType, 'PURCHASE_OUT'),
          ),
        )
        .get();
      if (existingTargetCf) {
        const adjusted = existingTargetCf.amountCents + costCents;
        if (adjusted >= 0) {
          sqliteDb.runSync(`DELETE FROM cashflow_ledger WHERE id = ?`, [
            existingTargetCf.id,
          ]);
        } else {
          sqliteDb.runSync(
            `UPDATE cashflow_ledger SET amount_cents = ? WHERE id = ?`,
            [adjusted, existingTargetCf.id],
          );
        }
      }
      const primaryBuyId = rec.sourceBuyOrderIds?.[0];
      if (primaryBuyId) {
        syncTradeCashflowInTx({
          orderId: primaryBuyId,
          assetId: restoredAssetId,
          direction: 'BUY',
          matchConfidence: 'MANUAL',
          netAmountCents: costCents,
          flowTime: rec.purchaseTime,
          notes: '印花退回仓库',
          nowSec,
        });
      } else {
        db.insert(cashflowLedger)
          .values({
            id: genId('cf'),
            flowTime: rec.purchaseTime,
            flowType: 'PURCHASE_OUT',
            amountCents: -costCents,
            assetId: restoredAssetId,
            refOrderType: 'MANUAL',
            refOrderId: restoredAssetId,
            notes: '印花退回仓库',
            createdAt: nowSec,
          })
          .onConflictDoNothing()
          .run();
      }
    }

    if (rec.sourceSteamAssetId) {
      const ignoredSteam = getIgnoredSteamAssetIds();
      if (ignoredSteam.delete(rec.sourceSteamAssetId)) {
        saveAppSetting(
          'ignored_steam_asset_ids',
          JSON.stringify(Array.from(ignoredSteam)),
        );
      }
    }

    const remaining = existingStickers.filter(
      (x) => x.id !== params.stickerRecordId,
    );
    db.update(assets)
      .set({
        purchaseCostCents: Math.max(0, target.purchaseCostCents - costCents),
        stickersJson: remaining.length > 0 ? JSON.stringify(remaining) : null,
        updatedAt: nowSec,
      })
      .where(eq(assets.id, target.id))
      .run();
  });

  return { restoredAssetId, deductedCostCents };
}

interface BatchDeleteHoistedState {
  ignoredSteamSet: Set<string>;
  ignoredSteamDirty: boolean;
  newIgnoredOrderKeys: string[];
  deletedSnapshots: DeletedAssetSnapshot[];
  lockedTradeSet: Set<string>;
  lockedRentalSet: Set<string>;
}

function deleteAssetFromLedgerInTx(
  assetId: string,
  nowSec: number,
  reason: string,
  hoisted: BatchDeleteHoistedState,
): boolean {
  const db = getDb();
  const sqliteDb = getSqliteDb();
  const existing = db
    .select()
    .from(assets)
    .where(eq(assets.id, assetId))
    .get();
  if (!existing || existing.status === 'SETTLED') return false;

  const dictRow =
    db
      .select()
      .from(itemDictionary)
      .where(eq(itemDictionary.canonicalId, existing.canonicalId))
      .get() ?? null;
  const assetDisplayName =
    dictRow?.cnName || dictRow?.marketHashName || lookupDictDisplayName(existing.canonicalId);

  const ignoredSteamAssetId = existing.currentSteamAssetId ?? null;
  if (ignoredSteamAssetId && !hoisted.ignoredSteamSet.has(ignoredSteamAssetId)) {
    hoisted.ignoredSteamSet.add(ignoredSteamAssetId);
    hoisted.ignoredSteamDirty = true;
  }

  const ignoredOrderKeys: string[] = [];
  const linkedTrades = db
    .select()
    .from(tradeOrders)
    .where(eq(tradeOrders.assetId, assetId))
    .all();
  for (const row of linkedTrades) {
    if (!row.externalOrderId) continue;
    const cat = row.direction === 'BUY' ? 'BUY' : 'SELL';
    const scopedKey = isTradingPlatform(row.platform)
      ? syncOrderKey(row.platform, row.syncAccountId ?? null, cat, row.externalOrderId)
      : `${row.platform}:${row.externalOrderId}`;
    ignoredOrderKeys.push(scopedKey);
    const legacyKey = `${row.platform}:${row.externalOrderId}`;
    if (legacyKey !== scopedKey) ignoredOrderKeys.push(legacyKey);
  }

  const linkedRentals = db
    .select()
    .from(rentalOrders)
    .where(eq(rentalOrders.assetId, assetId))
    .all();
  for (const row of linkedRentals) {
    if (!row.externalLeaseId) continue;
    const scopedKey = isTradingPlatform(row.platform)
      ? syncOrderKey(row.platform, row.syncAccountId ?? null, 'RENTAL', row.externalLeaseId)
      : `${row.platform}:${row.externalLeaseId}`;
    ignoredOrderKeys.push(scopedKey);
    const legacyKey = `${row.platform}:${row.externalLeaseId}`;
    if (legacyKey !== scopedKey) ignoredOrderKeys.push(legacyKey);
  }

  const linkedCashflows = db
    .select()
    .from(cashflowLedger)
    .where(eq(cashflowLedger.assetId, assetId))
    .all();

  const lockedTradeIds = linkedTrades
    .map((t) => t.id)
    .filter((id) => hoisted.lockedTradeSet.has(id));
  const lockedRentalIds = linkedRentals
    .map((r) => r.id)
    .filter((id) => hoisted.lockedRentalSet.has(id));

  if (ignoredOrderKeys.length > 0) {
    hoisted.newIgnoredOrderKeys.push(...ignoredOrderKeys);
  }

  hoisted.deletedSnapshots.push({
    snapshotId: `asset:${existing.id}`,
    asset: existing,
    dictionaryEntry: dictRow,
    tradeOrders: linkedTrades,
    rentalOrders: linkedRentals,
    cashflows: linkedCashflows,
    lockedTradeIds,
    lockedRentalIds,
    ignoredSteamAssetId,
    ignoredOrderKeys,
    itemName: assetDisplayName,
    reason,
    ignoredAt: nowSec,
  });

  sqliteDb.runSync(`DELETE FROM cashflow_ledger WHERE asset_id = ?`, [assetId]);
  sqliteDb.runSync(`DELETE FROM rental_orders WHERE asset_id = ?`, [assetId]);
  sqliteDb.runSync(`DELETE FROM trade_orders WHERE asset_id = ?`, [assetId]);
  sqliteDb.runSync(`DELETE FROM assets WHERE id = ?`, [assetId]);
  return true;
}

export function deleteAssetFromLedger(
  assetId: string,
  reason?: string,
): void {
  batchDeleteAssetsFromLedger([assetId], reason);
}

export function batchDeleteAssetsFromLedger(
  assetIds: string[],
  reason = '移出账本',
): number {
  const uniqueIds = Array.from(new Set(assetIds.map((id) => id.trim()).filter(Boolean)));
  if (uniqueIds.length === 0) return 0;
  ensureDatabaseInitialized();
  const sqliteDb = getSqliteDb();
  const nowSec = Math.floor(Date.now() / 1000);
  let deletedCount = 0;

  sqliteDb.withTransactionSync(() => {
    const hoisted: BatchDeleteHoistedState = {
      ignoredSteamSet: getIgnoredSteamAssetIds(),
      ignoredSteamDirty: false,
      newIgnoredOrderKeys: [],
      deletedSnapshots: [],
      lockedTradeSet: getLockedTradeFeeIds(),
      lockedRentalSet: getLockedRentalFeeIds(),
    };
    for (const assetId of uniqueIds) {
      if (deleteAssetFromLedgerInTx(assetId, nowSec, reason, hoisted)) {
        deletedCount += 1;
      }
    }
    if (hoisted.ignoredSteamDirty) {
      saveAppSetting(
        'ignored_steam_asset_ids',
        JSON.stringify(Array.from(hoisted.ignoredSteamSet)),
      );
    }
    if (hoisted.newIgnoredOrderKeys.length > 0) {
      addIgnoredExternalOrderKeys(hoisted.newIgnoredOrderKeys);
    }
    if (hoisted.deletedSnapshots.length > 0) {
      saveDeletedAssetSnapshotsBatch(hoisted.deletedSnapshots);
    }
  });
  return deletedCount;
}

/**
 * Merges a duplicate asset (`sourceAssetId`) into `targetAssetId`:
 * - Reassigns all trade_orders, rental_orders, and cashflow_ledger rows to target
 * - Preserves real purchase cost / wear / Steam assetid if target lacked them
 * - Removes the duplicate source asset and recalculates target status (including reopening if wrongly settled)
 */
export function mergeDuplicateAsset(params: {
  sourceAssetId: string;
  targetAssetId: string;
  nowSec?: number;
  skipTransaction?: boolean;
  skipRecalc?: boolean;
}): void {
  ensureDatabaseInitialized();
  const db = getDb();
  const sqliteDb = getSqliteDb();
  const nowSec = params.nowSec ?? Math.floor(Date.now() / 1000);

  if (params.sourceAssetId === params.targetAssetId) return;

  const work = () => {
    const src = db
      .select()
      .from(assets)
      .where(eq(assets.id, params.sourceAssetId))
      .get();
    const tgt = db
      .select()
      .from(assets)
      .where(eq(assets.id, params.targetAssetId))
      .get();
    if (!src || !tgt) throw new Error('待合并的饰品档案不存在');
    const dictSrc = db
      .select()
      .from(itemDictionary)
      .where(eq(itemDictionary.canonicalId, src.canonicalId))
      .get();
    const dictTgt =
      tgt.canonicalId === src.canonicalId
        ? dictSrc
        : db
            .select()
            .from(itemDictionary)
            .where(eq(itemDictionary.canonicalId, tgt.canonicalId))
            .get();
    const dictionary: Record<string, Parameters<typeof canMergeDuplicateHoldings>[2][string]> = {};
    if (dictSrc) dictionary[dictSrc.canonicalId] = dictSrc as Parameters<typeof canMergeDuplicateHoldings>[2][string];
    if (dictTgt) dictionary[dictTgt.canonicalId] = dictTgt as Parameters<typeof canMergeDuplicateHoldings>[2][string];
    if (
      !canMergeDuplicateHoldings(
        src as unknown as Parameters<typeof canMergeDuplicateHoldings>[0],
        tgt as unknown as Parameters<typeof canMergeDuplicateHoldings>[1],
        dictionary,
      )
    ) {
      throw new Error('两条档案的购入或饰品信息冲突，无法合并');
    }

    sqliteDb.runSync(
      `UPDATE trade_orders SET asset_id = ?, canonical_id = ? WHERE asset_id = ?`,
      [tgt.id, tgt.canonicalId, src.id],
    );
    sqliteDb.runSync(
      `UPDATE rental_orders SET asset_id = ?, canonical_id = ? WHERE asset_id = ?`,
      [tgt.id, tgt.canonicalId, src.id],
    );
    sqliteDb.runSync(
      `UPDATE cashflow_ledger SET asset_id = ? WHERE asset_id = ?`,
      [tgt.id, src.id],
    );

    const patch: Partial<typeof assets.$inferInsert> = { updatedAt: nowSec };
    if (
      (tgt.costSource === 'UNLINKED' || tgt.purchaseCostCents === 0) &&
      src.purchaseCostCents > 0
    ) {
      patch.costSource = src.costSource;
      patch.purchasePlatform = src.purchasePlatform;
      patch.purchaseOrderId = src.purchaseOrderId;
      patch.purchaseTime = src.purchaseTime;
      patch.purchaseCostCents = src.purchaseCostCents;
    }
    if (!tgt.paintWearRaw && src.paintWearRaw) {
      patch.paintWearRaw = src.paintWearRaw;
      patch.paintWear = src.paintWear;
    }
    if (tgt.paintSeed === null && src.paintSeed !== null) {
      patch.paintSeed = src.paintSeed;
    }
    if (!tgt.currentSteamAssetId && src.currentSteamAssetId) {
      patch.currentSteamAssetId = src.currentSteamAssetId;
    }
    if (src.stickersJson) {
      const tgtStickers = parseAttachedStickers(tgt.stickersJson);
      const srcStickers = parseAttachedStickers(src.stickersJson);
      const existingIds = new Set(tgtStickers.map((s) => s.id));
      const mergedStickers = [
        ...tgtStickers,
        ...srcStickers.filter((s) => !existingIds.has(s.id)),
      ];
      if (mergedStickers.length > 0) {
        patch.stickersJson = JSON.stringify(mergedStickers);
      }
    }

    sqliteDb.runSync(`DELETE FROM assets WHERE id = ?`, [src.id]);

    if (!tgt.fingerprintHash && src.fingerprintHash && tgt.canonicalId === src.canonicalId) {
      patch.fingerprintHash =
        tgt.status === 'SETTLED'
          ? src.fingerprintHash
          : resolveSafeFingerprintHash(src.fingerprintHash, tgt.id);
    }

    // If source brought a committed SELL/BUYOUT order onto an unsettled target, settle target.
    if (tgt.status !== 'SETTLED') {
      const committedSale = sqliteDb.getFirstSync<{
        direction: string;
        trade_time: number;
        net_amount_cents: number;
      }>(
        `SELECT direction, trade_time, net_amount_cents
         FROM trade_orders
         WHERE asset_id = ? AND direction IN ('SELL', 'BUYOUT')
           AND match_confidence NOT IN ('IGNORED', 'PENDING_CONFIRM')
         ORDER BY trade_time DESC LIMIT 1`,
        [tgt.id],
      );
      if (committedSale) {
        closeActiveRentalsOnSettlementInTx(tgt.id, committedSale.trade_time, nowSec);
        patch.status = 'SETTLED';
        patch.cooldownUntil = null;
        patch.settledType = committedSale.direction === 'BUYOUT' ? 'BOUGHT_OUT' : 'SOLD';
        patch.settledTime = committedSale.trade_time;
        patch.settledNetCents = committedSale.net_amount_cents;
      }
    }

    db.update(assets).set(patch).where(eq(assets.id, tgt.id)).run();
    if (!params.skipRecalc) {
      recalculateAssetStatusFromDb(params.targetAssetId, nowSec);
    }
  };

  if (params.skipTransaction) work();
  else sqliteDb.withTransactionSync(work);
}
