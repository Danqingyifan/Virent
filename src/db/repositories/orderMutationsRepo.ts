import { eq } from 'drizzle-orm';
import { ensureDatabaseInitialized, getDb, getSqliteDb } from '@/db/client';
import {
  appSettings,
  assets,
  cashflowLedger,
  itemDictionary,
  rentalOrders,
  tradeOrders,
} from '@/db/schema';
import { isC5SubleasedRentalPayload } from '@/adapters/platforms/c5Sublease';
import { DEFAULT_C5_SUBLEASE_REWARD_RATE } from '@/engine/platformFees';
import { sha256Hex } from '@/infra/crypto/sha256';
import type {
  AssetHoldingPurpose,
  AssetStatus,
  ExteriorCode,
  ItemDictionaryRecord,
  PlatformCode,
  RentalStatus,
  SettledType,
  TradeOrderRecord,
  TradingPlatformCode,
} from '@/types/domain';
import {
  createManualAsset,
  recalculateAssetStatusFromDb,
  refreshSettledAssetFromLatestSaleInTx,
  repairPositionAfterSaleRemoval,
  updateAssetCostAndNotes,
} from '@/db/repositories/assetRepo';
import {
  syncRentalCashflowInTx,
  syncTradeCashflowInTx,
} from '@/db/repositories/cashflowRepo';
import {
  closeActiveRentalsOnSettlementInTx,
  DAY,
  genId,
  getLockedRentalFeeIds,
  getLockedTradeFeeIds,
  parseSettingJson,
  saveAppSetting,
} from '@/db/repositories/repoShared';
import { findOrCreateDictionaryForSync } from '@/db/repositories/settingsAndWalletRepo';

export interface AddManualRentalInput {
  assetId: string;
  platform: TradingPlatformCode;
  status: RentalStatus;
  leaseDays: number;
  dailyRentCents: number;
  platformFeeRate: number;
  isSubleased?: boolean;
  subleaseRewardRate?: number;
  subleaseRewardCents?: number;
  depositCents: number;
  compensationCents?: number;
  /** Optional direct total net rent in cents (bypasses dailyRent * days * (1 - feeRate) for fast historical backfill). */
  netRentOverrideCents?: number;
  /** Optional exact pre-fee gross total rent in cents (avoids daily rounding drift when user inputs total gross rent). */
  grossRentOverrideCents?: number;
  startTime: number;
}

export function addManualRentalOrder(input: AddManualRentalInput): string {
  ensureDatabaseInitialized();
  const db = getDb();
  const sqliteDb = getSqliteDb();
  const nowSec = Math.floor(Date.now() / 1000);
  const leaseId = genId('lease');

  sqliteDb.withTransactionSync(() => {
    const asset = db
      .select()
      .from(assets)
      .where(eq(assets.id, input.assetId))
      .get();
    if (!asset) throw new Error('Asset not found');

    const hasDirectNet =
      typeof input.netRentOverrideCents === 'number' &&
      input.netRentOverrideCents > 0;
    const hasDirectGross =
      !hasDirectNet &&
      typeof input.grossRentOverrideCents === 'number' &&
      input.grossRentOverrideCents > 0;
    const grossRentCents = hasDirectNet
      ? Math.round(input.netRentOverrideCents!)
      : hasDirectGross
        ? Math.round(input.grossRentOverrideCents!)
        : input.leaseDays * input.dailyRentCents;
    const platformFeeCents = hasDirectNet
      ? 0
      : Math.round(grossRentCents * input.platformFeeRate);
    const isSubleased = Boolean(input.isSubleased);
    const subleaseRewardCents =
      hasDirectNet || !isSubleased
        ? 0
        : Math.min(
            Math.max(0, grossRentCents - platformFeeCents),
            typeof input.subleaseRewardCents === 'number'
              ? Math.max(0, Math.round(input.subleaseRewardCents))
              : Math.round(
                  grossRentCents * Math.max(0, input.subleaseRewardRate ?? 0),
                ),
          );
    const netRentCents = hasDirectNet
      ? Math.round(input.netRentOverrideCents!)
      : Math.max(0, grossRentCents - platformFeeCents - subleaseRewardCents);
    const effectiveDailyRentCents = hasDirectNet
      ? Math.max(1, Math.round(netRentCents / Math.max(1, input.leaseDays)))
      : hasDirectGross
        ? Math.max(1, Math.round(grossRentCents / Math.max(1, input.leaseDays)))
        : input.dailyRentCents;
    const compensationCents = Math.max(0, input.compensationCents ?? 0);

    const expectedEndTime = input.startTime + input.leaseDays * DAY;
    const isFinished =
      input.status === 'COMPLETED' ||
      input.status === 'BOUGHT_OUT' ||
      input.status === 'COMPENSATED';
    const actualReturnTime = isFinished ? expectedEndTime : null;
    const cooldownEndTime =
      !isSubleased && input.status === 'COMPLETED' && actualReturnTime !== null
        ? actualReturnTime + 8 * DAY
        : null;

    db.insert(rentalOrders)
      .values({
        id: leaseId,
        platform: input.platform,
        externalLeaseId: `MANUAL-${leaseId}`,
        assetId: input.assetId,
        canonicalId: asset.canonicalId,
        matchConfidence: 'MANUAL',
        status: input.status,
        leaseDays: input.leaseDays,
        dailyRentCents: effectiveDailyRentCents,
        grossRentCents,
        platformFeeCents,
        isSubleased: isSubleased ? 1 : 0,
        subleaseRewardCents,
        netRentCents,
        depositCents: input.depositCents,
        compensationCents,
        startTime: input.startTime,
        expectedEndTime,
        actualReturnTime,
        cooldownEndTime,
        rawPayloadJson: null,
        createdAt: nowSec,
        updatedAt: nowSec,
      })
      .run();

    const cfTime = Math.min(actualReturnTime ?? input.startTime, nowSec);
    if (netRentCents > 0) {
      db.insert(cashflowLedger)
        .values({
          id: genId('cf'),
          flowTime: cfTime,
          flowType: 'RENT_IN',
          amountCents: netRentCents,
          assetId: input.assetId,
          refOrderType: 'RENTAL',
          refOrderId: leaseId,
          notes: `${input.platform} 手动记录租金 (${input.leaseDays}天)`,
          createdAt: nowSec,
        })
        .run();
    }

    if (compensationCents > 0) {
      db.insert(cashflowLedger)
        .values({
          id: genId('cf'),
          flowTime: cfTime,
          flowType: 'COMPENSATION_IN',
          amountCents: compensationCents,
          assetId: input.assetId,
          refOrderType: 'RENTAL',
          refOrderId: leaseId,
          notes: '赔偿收入',
          createdAt: nowSec,
        })
        .run();
    }

    // Update asset status smoothly (never clobber SETTLED or currently RENTING assets with old historical leases)
    if (input.status === 'ACTIVE' || input.status === 'RETURNING') {
      db.update(assets)
        .set({ status: 'RENTING', cooldownUntil: null, updatedAt: nowSec })
        .where(eq(assets.id, input.assetId))
        .run();
    } else if (
      input.status === 'COMPLETED' &&
      asset.status === 'IN_INVENTORY' &&
      cooldownEndTime !== null &&
      cooldownEndTime > nowSec
    ) {
      db.update(assets)
        .set({
          status: 'COOLDOWN',
          cooldownUntil: cooldownEndTime,
          updatedAt: nowSec,
        })
        .where(eq(assets.id, input.assetId))
        .run();
    }
  });

  return leaseId;
}

const EXTERIOR_SUFFIXES: Record<Exclude<ExteriorCode, 'NONE'>, { en: string; zh: string }> = {
  FN: { en: 'Factory New', zh: '崭新出厂' },
  MW: { en: 'Minimal Wear', zh: '略有磨损' },
  FT: { en: 'Field-Tested', zh: '久经沙场' },
  WW: { en: 'Well-Worn', zh: '破损不堪' },
  BS: { en: 'Battle-Scarred', zh: '战痕累累' },
};

function inferManualExterior(name: string): ExteriorCode | null {
  const s = name.toLowerCase();
  if (s.includes('(factory new)') || s.includes('崭新出厂')) return 'FN';
  if (s.includes('(minimal wear)') || s.includes('略有磨损')) return 'MW';
  if (s.includes('(field-tested)') || s.includes('久经沙场')) return 'FT';
  if (s.includes('(well-worn)') || s.includes('破损不堪')) return 'WW';
  if (s.includes('(battle-scarred)') || s.includes('战痕累累')) return 'BS';
  return null;
}

function inferManualWeaponType(name: string): ItemDictionaryRecord['weaponType'] {
  const s = name.toLowerCase();
  if (
    s.includes('knife') ||
    s.includes('karambit') ||
    s.includes('bayonet') ||
    s.includes('daggers') ||
    s.includes('刀') ||
    s.includes('匕首')
  ) {
    return 'KNIFE';
  }
  if (s.includes('gloves') || s.includes('wraps') || s.includes('手套')) {
    return 'GLOVES';
  }
  if (
    /(ak-47|m4a4|m4a1-s|awp|ssg 08|aug|sg 553|famas|galil|scar-20|g3sg1)/i.test(
      s,
    )
  ) {
    return 'RIFLE';
  }
  if (
    /(usp-s|glock-18|desert eagle|p250|five-seven|tec-9|cz75|p2000|dual berettas|r8 revolver|沙鹰)/i.test(
      s,
    )
  ) {
    return 'PISTOL';
  }
  return 'OTHER';
}

function resolveOrCreateManualDictionary(params: {
  canonicalId?: string;
  marketHashName?: string;
  cnName?: string;
  exterior?: ExteriorCode | null;
}): string {
  ensureDatabaseInitialized();
  const db = getDb();

  if (params.canonicalId) {
    const existing = db
      .select({ canonicalId: itemDictionary.canonicalId })
      .from(itemDictionary)
      .where(eq(itemDictionary.canonicalId, params.canonicalId))
      .get();
    if (existing) return existing.canonicalId;
  }

  let marketHashName = (params.marketHashName ?? params.cnName ?? '').trim();
  let cnName = (params.cnName ?? params.marketHashName ?? '').trim();
  if (!marketHashName) {
    throw new Error('请选择饰品或输入饰品名称');
  }

  const ext = params.exterior ?? null;
  if (ext && ext !== 'NONE') {
    const suffix = EXTERIOR_SUFFIXES[ext];
    if (!inferManualExterior(marketHashName)) {
      marketHashName = `${marketHashName} (${suffix.en})`;
    }
    if (!inferManualExterior(cnName)) {
      cnName = `${cnName} (${suffix.zh})`;
    }
  }

  const resolvedExterior = inferManualExterior(marketHashName) ?? (ext === 'NONE' ? null : ext);
  return findOrCreateDictionaryForSync({
    marketHashName,
    cnName,
    weaponType: inferManualWeaponType(`${marketHashName} ${cnName}`),
    exterior: resolvedExterior,
    canonicalIdFallback: `manual-${sha256Hex(marketHashName).slice(0, 12)}`,
  });
}

export interface AddManualBuyInput {
  targetAssetId?: string;
  canonicalId?: string;
  marketHashName?: string;
  cnName?: string;
  exterior?: ExteriorCode | null;
  purchasePlatform: PlatformCode;
  purchaseCostCents: number;
  purchaseTime: number;
  initialStatus?: Exclude<AssetStatus, 'SETTLED'>;
  holdingPurpose?: AssetHoldingPurpose;
  paintWearRaw?: string | null;
  paintSeed?: number | null;
  phaseTag?: string | null;
  notes?: string | null;
}

export function addManualBuyOrder(input: AddManualBuyInput): string {
  const costCents = Math.max(0, Math.round(input.purchaseCostCents));
  if (costCents <= 0) {
    throw new Error('买入金额必须大于 0 元');
  }

  if (input.targetAssetId) {
    updateAssetCostAndNotes({
      assetId: input.targetAssetId,
      purchaseCostCents: costCents,
      purchaseTime: input.purchaseTime,
      purchasePlatform: input.purchasePlatform,
      notes: input.notes ?? null,
      paintWearRaw: input.paintWearRaw,
      paintSeed: input.paintSeed,
      phaseTag: input.phaseTag,
    });
    return input.targetAssetId;
  }

  const canonicalId = resolveOrCreateManualDictionary({
    canonicalId: input.canonicalId,
    marketHashName: input.marketHashName,
    cnName: input.cnName,
    exterior: input.exterior,
  });

  return createManualAsset({
    canonicalId,
    paintWearRaw: input.paintWearRaw,
    paintSeed: input.paintSeed,
    phaseTag: input.phaseTag,
    purchasePlatform: input.purchasePlatform,
    purchaseCostCents: costCents,
    purchaseTime: input.purchaseTime,
    initialStatus: input.initialStatus ?? 'IN_INVENTORY',
    holdingPurpose: input.holdingPurpose,
    notes: input.notes,
  });
}

export interface AddManualHistoricalSellInput {
  canonicalId?: string;
  marketHashName?: string;
  cnName?: string;
  exterior?: ExteriorCode | null;
  platform: PlatformCode;
  settledType: SettledType;
  grossAmountCents?: number;
  feeCents?: number;
  settledNetCents: number;
  settledTime: number;
  purchaseCostCents?: number;
  purchaseTime?: number;
  notes?: string | null;
}

export function addManualHistoricalSellOrder(
  input: AddManualHistoricalSellInput,
): string {
  ensureDatabaseInitialized();
  const db = getDb();
  const sqliteDb = getSqliteDb();
  const nowSec = Math.floor(Date.now() / 1000);
  const canonicalId = resolveOrCreateManualDictionary({
    canonicalId: input.canonicalId,
    marketHashName: input.marketHashName,
    cnName: input.cnName,
    exterior: input.exterior,
  });

  const feeCents = Math.max(0, Math.round(input.feeCents ?? 0));
  const netCents = Math.max(0, Math.round(input.settledNetCents));
  const grossCents =
    input.grossAmountCents !== undefined
      ? Math.max(netCents, Math.round(input.grossAmountCents))
      : netCents + feeCents;
  const buyCostCents = Math.max(0, Math.round(input.purchaseCostCents ?? 0));
  const buyTime = Math.min(
    input.settledTime,
    input.purchaseTime ?? input.settledTime,
  );
  const assetId = genId('asset-manual-sell');
  const buyOrderId = genId('ord-buy');
  const sellOrderId = genId('ord-sell');

  sqliteDb.withTransactionSync(() => {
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
        status: 'SETTLED',
        holdingPurpose: 'APPRECIATION',
        costSource: buyCostCents > 0 ? 'MANUAL' : 'UNLINKED',
        purchasePlatform: input.platform,
        purchaseOrderId: buyCostCents > 0 ? buyOrderId : null,
        purchaseTime: buyTime,
        purchaseCostCents: buyCostCents,
        targetDailyRentCents: null,
        cooldownUntil: null,
        settledType: input.settledType,
        settledTime: input.settledTime,
        settledNetCents: netCents,
        notes: input.notes?.trim() || null,
        createdAt: nowSec,
        updatedAt: nowSec,
      })
      .run();

    if (buyCostCents > 0) {
      db.insert(tradeOrders)
        .values({
          id: buyOrderId,
          platform: input.platform,
          externalOrderId: `MANUAL-${buyOrderId}`,
          direction: 'BUY',
          assetId,
          canonicalId,
          matchConfidence: 'MANUAL',
          grossAmountCents: buyCostCents,
          feeCents: 0,
          netAmountCents: buyCostCents,
          tradeTime: buyTime,
          rawPayloadJson: null,
          createdAt: nowSec,
        })
        .run();

      db.insert(cashflowLedger)
        .values({
          id: genId('cf'),
          flowTime: buyTime,
          flowType: 'PURCHASE_OUT',
          amountCents: -buyCostCents,
          assetId,
          refOrderType: 'TRADE',
          refOrderId: buyOrderId,
          notes: '补录历史卖单附带购入成本',
          createdAt: nowSec,
        })
        .run();
    }

    db.insert(tradeOrders)
      .values({
        id: sellOrderId,
        platform: input.platform,
        externalOrderId: `MANUAL-${sellOrderId}`,
        direction: input.settledType === 'BOUGHT_OUT' ? 'BUYOUT' : 'SELL',
        assetId,
        canonicalId,
        matchConfidence: 'MANUAL',
        grossAmountCents: grossCents,
        feeCents,
        netAmountCents: netCents,
        tradeTime: input.settledTime,
        rawPayloadJson: null,
        createdAt: nowSec,
      })
      .run();

    syncTradeCashflowInTx({
      orderId: sellOrderId,
      assetId,
      direction: input.settledType === 'BOUGHT_OUT' ? 'BUYOUT' : 'SELL',
      matchConfidence: 'MANUAL',
      netAmountCents: netCents,
      flowTime: input.settledTime,
      notes: `手动补录历史卖单 (${input.settledType})`,
      nowSec,
    });
  });

  return assetId;
}

/** Recalculates rental fees and cashflows, skipping ignored and fee-locked orders. */
export function recalculateSyncedRentalFees(
  rentalFeeRates: Partial<Record<TradingPlatformCode, number>>,
  nowSec = Math.floor(Date.now() / 1000),
  c5SubleaseRewardRate?: number,
): number {
  ensureDatabaseInitialized();
  const db = getDb();
  const sqliteDb = getSqliteDb();
  const lockedSet = getLockedRentalFeeIds();
  const extraC5Rate = Math.max(
    0,
    Math.min(
      0.5,
      typeof c5SubleaseRewardRate === 'number' && Number.isFinite(c5SubleaseRewardRate)
        ? c5SubleaseRewardRate
        : DEFAULT_C5_SUBLEASE_REWARD_RATE,
    ),
  );

  const rows = db.select().from(rentalOrders).all();
  let updatedCount = 0;

  sqliteDb.withTransactionSync(() => {
    for (const r of rows) {
      if (r.matchConfidence === 'IGNORED') continue;
      if (lockedSet.has(r.id)) continue;
      if (r.grossRentCents <= 0) continue;
      const platform = r.platform as TradingPlatformCode;
      const rawRate = rentalFeeRates[platform];
      if (typeof rawRate !== 'number' || !Number.isFinite(rawRate)) continue;

      const baseRate = Math.max(0, Math.min(0.5, rawRate));
      const isSubleased =
        r.isSubleased === 1 ||
        (platform === 'C5' &&
          isC5SubleasedRentalPayload(r.rawPayloadJson, r.externalLeaseId));
      const nextPlatformFee = Math.round(r.grossRentCents * baseRate);
      const nextSubleaseReward = isSubleased
        ? Math.min(
            Math.max(0, r.grossRentCents - nextPlatformFee),
            platform === 'C5'
              ? Math.round(r.grossRentCents * extraC5Rate)
              : r.subleaseRewardCents,
          )
        : 0;
      const nextNet = Math.max(
        0,
        r.grossRentCents - nextPlatformFee - nextSubleaseReward,
      );

      if (
        (isSubleased ? 1 : 0) === r.isSubleased &&
        nextPlatformFee === r.platformFeeCents &&
        nextSubleaseReward === r.subleaseRewardCents &&
        nextNet === r.netRentCents
      ) {
        continue;
      }

      db.update(rentalOrders)
        .set({
          isSubleased: isSubleased ? 1 : 0,
          platformFeeCents: nextPlatformFee,
          subleaseRewardCents: nextSubleaseReward,
          netRentCents: nextNet,
          updatedAt: nowSec,
        })
        .where(eq(rentalOrders.id, r.id))
        .run();

      syncRentalCashflowInTx({
        rentalId: r.id,
        assetId: r.assetId,
        matchConfidence: r.matchConfidence,
        netRentCents: nextNet,
        compensationCents: r.compensationCents,
        flowTime: Math.min(r.actualReturnTime ?? r.startTime, nowSec),
        compFlowTime: Math.min(r.actualReturnTime ?? r.expectedEndTime, nowSec),
        rentNotes: `${r.platform} 租金 (${r.leaseDays}天)`,
        nowSec,
      });
      updatedCount++;
    }
  });

  return updatedCount;
}

/**
 * Batch-updates rental fee rates for a selected set of rentals (e.g. a historical
 * period where platform fees differed), optionally stacking a C5 sublease reward
 * on forwarded/subleased C5 leases. Locks all updated rental IDs so subsequent
 * global recalculations or re-syncs never overwrite them.
 */
export function batchUpdateRentalOrderFees(params: {
  rentalIds: string[];
  baseFeeRate: number;
  c5SubleaseRewardRate?: number;
  nowSec?: number;
}): number {
  ensureDatabaseInitialized();
  const db = getDb();
  const sqliteDb = getSqliteDb();
  const nowSec = params.nowSec ?? Math.floor(Date.now() / 1000);
  const uniqueIds = Array.from(new Set(params.rentalIds.map((id) => id.trim()).filter(Boolean)));
  if (uniqueIds.length === 0) return 0;

  const baseRate = Math.max(0, Math.min(0.8, Number.isFinite(params.baseFeeRate) ? params.baseFeeRate : 0));
  const extraC5Rate = Math.max(
    0,
    Math.min(
      0.5,
      typeof params.c5SubleaseRewardRate === 'number' && Number.isFinite(params.c5SubleaseRewardRate)
        ? params.c5SubleaseRewardRate
        : 0,
    ),
  );

  let updatedCount = 0;
  sqliteDb.withTransactionSync(() => {
    const lockedRow = db
      .select()
      .from(appSettings)
      .where(eq(appSettings.key, 'fee_locked_rental_ids'))
      .get();
    const lockedSet = new Set(parseSettingJson<string[]>(lockedRow?.value, []));
    let lockedChanged = false;

    for (const rentalId of uniqueIds) {
      const order = db
        .select()
        .from(rentalOrders)
        .where(eq(rentalOrders.id, rentalId))
        .get();
      if (!order || order.grossRentCents <= 0) continue;

      const isSubleased =
        order.isSubleased === 1 ||
        (order.platform === 'C5' &&
          isC5SubleasedRentalPayload(order.rawPayloadJson, order.externalLeaseId));
      const nextPlatformFee = Math.round(order.grossRentCents * baseRate);
      const nextSubleaseReward = isSubleased
        ? Math.min(
            Math.max(0, order.grossRentCents - nextPlatformFee),
            Math.round(order.grossRentCents * extraC5Rate),
          )
        : 0;
      const nextNet = Math.max(
        0,
        order.grossRentCents - nextPlatformFee - nextSubleaseReward,
      );

      db.update(rentalOrders)
        .set({
          isSubleased: isSubleased ? 1 : 0,
          platformFeeCents: nextPlatformFee,
          subleaseRewardCents: nextSubleaseReward,
          netRentCents: nextNet,
          updatedAt: nowSec,
        })
        .where(eq(rentalOrders.id, order.id))
        .run();

      syncRentalCashflowInTx({
        rentalId: order.id,
        assetId: order.assetId,
        matchConfidence: order.matchConfidence,
        netRentCents: nextNet,
        compensationCents: order.compensationCents,
        flowTime: Math.min(order.actualReturnTime ?? order.startTime, nowSec),
        compFlowTime: Math.min(order.actualReturnTime ?? order.expectedEndTime, nowSec),
        rentNotes: `${order.platform} 租金 (${order.leaseDays}天)`,
        nowSec,
      });

      if (!lockedSet.has(order.id)) {
        lockedSet.add(order.id);
        lockedChanged = true;
      }
      updatedCount += 1;
    }

    if (lockedChanged) {
      saveAppSetting('fee_locked_rental_ids', JSON.stringify(Array.from(lockedSet)));
    }
  });

  return updatedCount;
}

/** Recalculates sell fees and cashflows, skipping ignored, zero-gross, and fee-locked orders. */
export function recalculateSyncedSellFees(
  sellFeeRates: Partial<Record<TradingPlatformCode, number>>,
  nowSec = Math.floor(Date.now() / 1000),
): number {
  ensureDatabaseInitialized();
  const db = getDb();
  const sqliteDb = getSqliteDb();
  const lockedSet = getLockedTradeFeeIds();

  const rows = db.select().from(tradeOrders).all();
  let updatedCount = 0;

  sqliteDb.withTransactionSync(() => {
    const touchedAssetIds = new Set<string>();
    for (const row of rows) {
      if (row.direction !== 'SELL') continue;
      if (row.matchConfidence === 'IGNORED') continue;
      if (lockedSet.has(row.id)) continue;
      if (row.grossAmountCents <= 0) continue;
      const platform = row.platform as TradingPlatformCode;
      const rawRate = sellFeeRates[platform];
      if (typeof rawRate !== 'number' || !Number.isFinite(rawRate)) continue;

      const rate = Math.max(0, Math.min(0.2, rawRate));
      const nextFee = Math.round(row.grossAmountCents * rate);
      const nextNet = Math.max(0, row.grossAmountCents - nextFee);
      if (nextFee === row.feeCents && nextNet === row.netAmountCents) continue;

      db.update(tradeOrders)
        .set({ feeCents: nextFee, netAmountCents: nextNet })
        .where(eq(tradeOrders.id, row.id))
        .run();

      syncTradeCashflowInTx({
        orderId: row.id,
        assetId: row.assetId,
        direction: row.direction,
        matchConfidence: row.matchConfidence,
        netAmountCents: nextNet,
        flowTime: row.tradeTime,
        notes: `${row.platform} 平仓 (${row.externalOrderId || row.id})`,
        nowSec,
      });
      if (row.assetId) touchedAssetIds.add(row.assetId);
      updatedCount += 1;
    }

    for (const aid of touchedAssetIds) {
      refreshSettledAssetFromLatestSaleInTx(aid, nowSec);
    }
  });

  return updatedCount;
}

/**
 * Batch-updates sell/buyout fee rates for a selected set of trade orders and locks
 * them in `fee_locked_trade_ids` so subsequent global recalculations preserve them.
 */
export function batchUpdateSellOrderFees(params: {
  tradeOrderIds: string[];
  sellFeeRate: number;
  nowSec?: number;
}): number {
  const uniqueIds = Array.from(
    new Set(params.tradeOrderIds.map((id) => id.trim()).filter(Boolean)),
  );
  if (uniqueIds.length === 0) return 0;

  ensureDatabaseInitialized();
  const db = getDb();
  const sqliteDb = getSqliteDb();
  const nowSec = params.nowSec ?? Math.floor(Date.now() / 1000);
  const rate = Math.max(
    0,
    Math.min(0.5, Number.isFinite(params.sellFeeRate) ? params.sellFeeRate : 0),
  );

  let updatedCount = 0;
  sqliteDb.withTransactionSync(() => {
    const lockedSet = getLockedTradeFeeIds();
    let lockedChanged = false;
    const touchedAssetIds = new Set<string>();

    for (const tradeOrderId of uniqueIds) {
      const order = db
        .select()
        .from(tradeOrders)
        .where(eq(tradeOrders.id, tradeOrderId))
        .get();
      if (!order || order.direction === 'BUY' || order.grossAmountCents <= 0) {
        continue;
      }

      const nextFee = Math.round(order.grossAmountCents * rate);
      const nextNet = Math.max(0, order.grossAmountCents - nextFee);

      db.update(tradeOrders)
        .set({ feeCents: nextFee, netAmountCents: nextNet })
        .where(eq(tradeOrders.id, order.id))
        .run();

      syncTradeCashflowInTx({
        orderId: order.id,
        assetId: order.assetId,
        direction: order.direction,
        matchConfidence: order.matchConfidence,
        netAmountCents: nextNet,
        flowTime: order.tradeTime,
        notes: `${order.platform} 平仓 (${order.externalOrderId || order.id})`,
        nowSec,
      });

      if (order.assetId) touchedAssetIds.add(order.assetId);
      if (!lockedSet.has(order.id)) {
        lockedSet.add(order.id);
        lockedChanged = true;
      }
      updatedCount += 1;
    }

    for (const aid of touchedAssetIds) {
      refreshSettledAssetFromLatestSaleInTx(aid, nowSec);
    }
    if (lockedChanged) {
      saveAppSetting('fee_locked_trade_ids', JSON.stringify(Array.from(lockedSet)));
    }
  });

  return updatedCount;
}

export function updateTradeOrderDetails(params: {
  tradeOrderId: string;
  assetId?: string;
  settledType?: SettledType;
  tradeTime?: number;
  platform?: PlatformCode;
  direction?: TradeOrderRecord['direction'];
  grossAmountCents?: number;
  feeCents?: number;
  netAmountCents?: number;
  lockFee?: boolean;
  nowSec?: number;
}): void {
  ensureDatabaseInitialized();
  const db = getDb();
  const sqliteDb = getSqliteDb();
  const nowSec = params.nowSec ?? Math.floor(Date.now() / 1000);

  sqliteDb.withTransactionSync(() => {
    const order = db
      .select()
      .from(tradeOrders)
      .where(eq(tradeOrders.id, params.tradeOrderId))
      .get();
    if (!order) throw new Error('交易订单记录不存在');

    const oldAssetId = order.assetId;
    let nextAssetId = order.assetId;
    let nextCanonicalId = order.canonicalId;
    if (params.assetId !== undefined && params.assetId !== order.assetId) {
      const targetAsset = db
        .select()
        .from(assets)
        .where(eq(assets.id, params.assetId))
        .get();
      if (!targetAsset) throw new Error('目标饰品档案不存在');
      nextAssetId = targetAsset.id;
      nextCanonicalId = targetAsset.canonicalId;
    }

    const nextDirection = params.direction ?? (order.direction as TradeOrderRecord['direction']);
    const nextPlatform = params.platform ?? (order.platform as PlatformCode);
    const nextTradeTime = params.tradeTime ?? order.tradeTime;
    const nextGross = Math.max(0, Math.round(params.grossAmountCents ?? order.grossAmountCents));
    const nextFee = Math.max(0, Math.round(params.feeCents ?? order.feeCents));
    const nextNet =
      params.netAmountCents !== undefined
        ? Math.max(0, Math.round(params.netAmountCents))
        : nextDirection === 'BUY'
          ? nextGross + nextFee
          : Math.max(0, nextGross - nextFee);

    db.update(tradeOrders)
      .set({
        assetId: nextAssetId,
        canonicalId: nextCanonicalId,
        direction: nextDirection,
        platform: nextPlatform,
        tradeTime: nextTradeTime,
        grossAmountCents: nextGross,
        feeCents: nextFee,
        netAmountCents: nextNet,
      })
      .where(eq(tradeOrders.id, order.id))
      .run();

    syncTradeCashflowInTx({
      orderId: order.id,
      assetId: nextAssetId,
      direction: nextDirection,
      matchConfidence: order.matchConfidence,
      netAmountCents: nextNet,
      flowTime: nextTradeTime,
      notes: `${nextPlatform} ${nextDirection === 'BUY' ? '买入' : '平仓'} (${order.externalOrderId || order.id})`,
      nowSec,
    });

    const assetRebound = nextAssetId !== oldAssetId;
    const directionChanged = order.direction !== nextDirection;
    if ((assetRebound || directionChanged) && oldAssetId) {
      if (order.direction === 'SELL' || order.direction === 'BUYOUT') {
        repairPositionAfterSaleRemoval(oldAssetId, nowSec);
      } else if (order.direction === 'BUY') {
        const oldAsset = db
          .select()
          .from(assets)
          .where(eq(assets.id, oldAssetId))
          .get();
        if (oldAsset && oldAsset.purchaseOrderId === order.id) {
          const remainingBuy = sqliteDb.getFirstSync<{
            id: string;
            platform: string;
            net_amount_cents: number;
            trade_time: number;
            match_confidence: string;
          }>(
            `SELECT id, platform, net_amount_cents, trade_time, match_confidence
             FROM trade_orders
             WHERE asset_id = ? AND direction = 'BUY' AND match_confidence != 'IGNORED'
             ORDER BY trade_time DESC LIMIT 1`,
            [oldAssetId],
          );
          if (remainingBuy) {
            db.update(assets)
              .set({
                purchaseOrderId: remainingBuy.id,
                purchasePlatform: remainingBuy.platform as PlatformCode,
                purchaseCostCents: Math.max(0, remainingBuy.net_amount_cents),
                purchaseTime: remainingBuy.trade_time,
                costSource:
                  remainingBuy.match_confidence === 'MANUAL' ? 'MANUAL' : 'SYNCED',
                updatedAt: nowSec,
              })
              .where(eq(assets.id, oldAssetId))
              .run();
          } else {
            db.update(assets)
              .set({
                purchaseCostCents: 0,
                costSource: 'UNLINKED',
                purchaseOrderId: null,
                updatedAt: nowSec,
              })
              .where(eq(assets.id, oldAssetId))
              .run();
          }
        }
      }
    }

    if (nextAssetId) {
      if (nextDirection === 'BUY') {
        const targetAsset = db
          .select()
          .from(assets)
          .where(eq(assets.id, nextAssetId))
          .get();
        if (
          targetAsset &&
          (assetRebound ||
            targetAsset.purchaseOrderId === order.id ||
            targetAsset.costSource === 'UNLINKED' ||
            targetAsset.purchaseCostCents <= 0)
        ) {
          db.update(assets)
            .set({
              purchaseOrderId: order.id,
              purchaseTime: nextTradeTime,
              purchasePlatform: nextPlatform,
              purchaseCostCents: nextNet,
              costSource:
                order.matchConfidence === 'MANUAL' ? 'MANUAL' : 'SYNCED',
              updatedAt: nowSec,
            })
            .where(eq(assets.id, nextAssetId))
            .run();
        }
      } else {
        const targetAsset = db
          .select()
          .from(assets)
          .where(eq(assets.id, nextAssetId))
          .get();
        if (targetAsset && targetAsset.status !== 'SETTLED') {
          const settledType: SettledType =
            params.settledType ??
            (nextDirection === 'BUYOUT' ? 'BOUGHT_OUT' : 'SOLD');
          closeActiveRentalsOnSettlementInTx(nextAssetId, nextTradeTime, nowSec);
          db.update(assets)
            .set({
              status: 'SETTLED',
              cooldownUntil: null,
              settledType,
              settledTime: nextTradeTime,
              settledNetCents: nextNet,
              updatedAt: nowSec,
            })
            .where(eq(assets.id, nextAssetId))
            .run();
        } else {
          refreshSettledAssetFromLatestSaleInTx(nextAssetId, nowSec);
          if (params.settledType) {
            db.update(assets)
              .set({ settledType: params.settledType, updatedAt: nowSec })
              .where(eq(assets.id, nextAssetId))
              .run();
          }
        }
      }
    }

    if (params.lockFee && nextDirection !== 'BUY') {
      const lockedSet = getLockedTradeFeeIds();
      if (!lockedSet.has(order.id)) {
        lockedSet.add(order.id);
        saveAppSetting('fee_locked_trade_ids', JSON.stringify(Array.from(lockedSet)));
      }
    }
  });
}

export function updateAssetSettlementDetails(params: {
  assetId: string;
  settledTime: number;
  settledType: SettledType;
  platform: PlatformCode;
  grossAmountCents: number;
  feeCents: number;
  settledNetCents: number;
  nowSec?: number;
}): void {
  ensureDatabaseInitialized();
  const db = getDb();
  const sqliteDb = getSqliteDb();
  const nowSec = params.nowSec ?? Math.floor(Date.now() / 1000);
  const safeFee = Math.max(0, Math.round(params.feeCents));
  const safeNet = Math.max(0, Math.round(params.settledNetCents));
  const safeGross = Math.max(safeNet, Math.round(params.grossAmountCents));

  sqliteDb.withTransactionSync(() => {
    const asset = db
      .select()
      .from(assets)
      .where(eq(assets.id, params.assetId))
      .get();
    if (!asset) throw new Error('饰品档案不存在');

    db.update(assets)
      .set({
        settledTime: params.settledTime,
        settledType: params.settledType,
        settledNetCents: safeNet,
        updatedAt: nowSec,
      })
      .where(eq(assets.id, asset.id))
      .run();

    const latestSale = sqliteDb.getFirstSync<{
      id: string;
      match_confidence: string;
      external_order_id: string | null;
    }>(
      `SELECT id, match_confidence, external_order_id FROM trade_orders
       WHERE asset_id = ? AND direction IN ('SELL', 'BUYOUT') AND match_confidence != 'IGNORED'
       ORDER BY trade_time DESC LIMIT 1`,
      [asset.id],
    );
    if (latestSale) {
      const nextDirection =
        params.settledType === 'BOUGHT_OUT' ? 'BUYOUT' : 'SELL';

      db.update(tradeOrders)
        .set({
          tradeTime: params.settledTime,
          platform: params.platform,
          direction: nextDirection,
          grossAmountCents: safeGross,
          feeCents: safeFee,
          netAmountCents: safeNet,
        })
        .where(eq(tradeOrders.id, latestSale.id))
        .run();

      syncTradeCashflowInTx({
        orderId: latestSale.id,
        assetId: asset.id,
        direction: nextDirection,
        matchConfidence: latestSale.match_confidence,
        netAmountCents: safeNet,
        flowTime: params.settledTime,
        notes: `${params.platform} 平仓 (${latestSale.external_order_id || latestSale.id})`,
        nowSec,
      });

      const lockedSet = getLockedTradeFeeIds();
      if (!lockedSet.has(latestSale.id)) {
        lockedSet.add(latestSale.id);
        saveAppSetting('fee_locked_trade_ids', JSON.stringify(Array.from(lockedSet)));
      }
    }
  });
}

export function updateRentalOrderDetails(params: {
  rentalId: string;
  assetId?: string;
  platform?: TradingPlatformCode;
  status?: RentalStatus;
  grossRentCents?: number;
  compensationCents?: number;
  platformFeeCents: number;
  isSubleased?: boolean;
  subleaseRewardCents?: number;
  startTime?: number;
  leaseDays?: number;
  lockFee?: boolean;
  nowSec?: number;
}): void {
  ensureDatabaseInitialized();
  const db = getDb();
  const sqliteDb = getSqliteDb();
  const nowSec = params.nowSec ?? Math.floor(Date.now() / 1000);
  const touchedAssetIds = new Set<string>();

  sqliteDb.withTransactionSync(() => {
    const order = db
      .select()
      .from(rentalOrders)
      .where(eq(rentalOrders.id, params.rentalId))
      .get();
    if (!order) throw new Error('租单记录不存在');

    let nextAssetId = order.assetId;
    let nextCanonicalId = order.canonicalId;
    if (params.assetId !== undefined && params.assetId !== order.assetId) {
      const targetAsset = db
        .select()
        .from(assets)
        .where(eq(assets.id, params.assetId))
        .get();
      if (!targetAsset) throw new Error('目标饰品档案不存在');
      nextAssetId = targetAsset.id;
      nextCanonicalId = targetAsset.canonicalId;
    }

    const nextPlatform = params.platform ?? (order.platform as TradingPlatformCode);
    const nextStatus = params.status ?? (order.status as RentalStatus);
    const safeDays = Math.max(1, Math.round(params.leaseDays ?? order.leaseDays));
    const nextStart = params.startTime ?? order.startTime;
    const timingChanged = nextStart !== order.startTime || safeDays !== order.leaseDays;
    const nextExpectedEnd = nextStart + safeDays * DAY;

    const wasSubleased = order.isSubleased === 1;
    const nextIsSubleased = params.isSubleased ?? wasSubleased;

    let nextActualReturn = order.actualReturnTime;
    let nextCooldownEnd = order.cooldownEndTime;
    if (nextStatus === 'ACTIVE') {
      nextActualReturn = null;
      nextCooldownEnd = null;
    } else if (nextStatus === 'COMPLETED') {
      if (timingChanged || nextActualReturn === null) {
        nextActualReturn = nextExpectedEnd;
      }
      if (nextIsSubleased) {
        nextCooldownEnd = null;
      } else if (wasSubleased || timingChanged || nextCooldownEnd === null) {
        nextCooldownEnd = nextActualReturn + 8 * DAY;
      }
    } else if (timingChanged && nextActualReturn !== null) {
      nextActualReturn = nextExpectedEnd;
      nextCooldownEnd = null;
    } else if (nextIsSubleased) {
      nextCooldownEnd = null;
    }

    const nextGross =
      params.grossRentCents !== undefined
        ? Math.max(0, Math.round(params.grossRentCents))
        : order.grossRentCents;
    const nextComp =
      params.compensationCents !== undefined
        ? Math.max(0, Math.round(params.compensationCents))
        : order.compensationCents;
    const safeFee = Math.max(
      0,
      Math.min(nextGross, Math.round(params.platformFeeCents)),
    );
    const safeSubleaseReward = nextIsSubleased
      ? Math.max(
          0,
          Math.min(
            nextGross - safeFee,
            Math.round(params.subleaseRewardCents ?? order.subleaseRewardCents),
          ),
        )
      : 0;
    const nextNet = Math.max(0, nextGross - safeFee - safeSubleaseReward);
    const nextDaily =
      nextGross > 0
        ? Math.max(1, Math.round(nextGross / safeDays))
        : order.dailyRentCents;

    db.update(rentalOrders)
      .set({
        assetId: nextAssetId,
        canonicalId: nextCanonicalId,
        platform: nextPlatform,
        status: nextStatus,
        startTime: nextStart,
        leaseDays: safeDays,
        expectedEndTime: nextExpectedEnd,
        actualReturnTime: nextActualReturn,
        cooldownEndTime: nextCooldownEnd,
        grossRentCents: nextGross,
        compensationCents: nextComp,
        dailyRentCents: nextDaily,
        platformFeeCents: safeFee,
        isSubleased: nextIsSubleased ? 1 : 0,
        subleaseRewardCents: safeSubleaseReward,
        netRentCents: nextNet,
        updatedAt: nowSec,
      })
      .where(eq(rentalOrders.id, order.id))
      .run();

    const cfTime = Math.min(nextActualReturn ?? nextStart, nowSec);
    syncRentalCashflowInTx({
      rentalId: order.id,
      assetId: nextAssetId,
      matchConfidence: order.matchConfidence,
      netRentCents: nextNet,
      compensationCents: nextComp,
      flowTime: cfTime,
      compFlowTime: Math.min(nextActualReturn ?? nextExpectedEnd, nowSec),
      rentNotes: `${nextPlatform} 租金 (${safeDays}天)`,
      nowSec,
    });

    const shouldLock =
      params.lockFee ??
      (safeFee !== order.platformFeeCents ||
        safeSubleaseReward !== order.subleaseRewardCents ||
        nextIsSubleased !== wasSubleased);
    if (shouldLock) {
      const lockedSet = getLockedRentalFeeIds();
      if (!lockedSet.has(order.id)) {
        lockedSet.add(order.id);
        saveAppSetting('fee_locked_rental_ids', JSON.stringify(Array.from(lockedSet)));
      }
    }
    if (order.assetId) touchedAssetIds.add(order.assetId);
    if (nextAssetId) touchedAssetIds.add(nextAssetId);
    for (const aid of touchedAssetIds) {
      recalculateAssetStatusFromDb(aid, nowSec);
    }
  });
}

/**
 * Updates a single rental order's platform fee and locks it against future global
 * default-rate recalculations so period-specific promos (e.g. 0% fee coupons) are preserved.
 */
export function updateRentalOrderFee(params: {
  rentalId: string;
  platformFeeCents: number;
  nowSec?: number;
}): void {
  updateRentalOrderDetails({
    rentalId: params.rentalId,
    platformFeeCents: params.platformFeeCents,
    lockFee: true,
    nowSec: params.nowSec,
  });
}

function deleteRentalOrderInTx(
  rentalId: string,
  nowSec: number,
): { deleted: boolean; affectedAssetId: string | null } {
  const db = getDb();
  const sqliteDb = getSqliteDb();
  const order = db
    .select()
    .from(rentalOrders)
    .where(eq(rentalOrders.id, rentalId))
    .get();
  if (!order) return { deleted: false, affectedAssetId: null };

  sqliteDb.runSync(
    `DELETE FROM cashflow_ledger WHERE ref_order_type = 'RENTAL' AND ref_order_id = ?`,
    [rentalId],
  );
  sqliteDb.runSync(`DELETE FROM rental_orders WHERE id = ?`, [rentalId]);

  if (order.assetId && (order.status === 'BOUGHT_OUT' || order.status === 'COMPENSATED')) {
    repairPositionAfterSaleRemoval(order.assetId, nowSec);
  }
  return { deleted: true, affectedAssetId: order.assetId };
}

export function deleteRentalOrderById(
  rentalId: string,
  nowSec: number = Math.floor(Date.now() / 1000),
): void {
  batchDeleteOrders({ rentalOrderIds: [rentalId], nowSec });
}

function deleteTradeOrderInTx(
  tradeOrderId: string,
  nowSec: number,
): { deleted: boolean; affectedAssetId: string | null } {
  const db = getDb();
  const sqliteDb = getSqliteDb();
  const order = db
    .select()
    .from(tradeOrders)
    .where(eq(tradeOrders.id, tradeOrderId))
    .get();
  if (!order) return { deleted: false, affectedAssetId: null };

  sqliteDb.runSync(
    `DELETE FROM cashflow_ledger WHERE ref_order_type = 'TRADE' AND ref_order_id = ?`,
    [tradeOrderId],
  );
  sqliteDb.runSync(`DELETE FROM trade_orders WHERE id = ?`, [tradeOrderId]);

  if (!order.assetId) return { deleted: true, affectedAssetId: null };

  if (order.direction === 'SELL' || order.direction === 'BUYOUT') {
    repairPositionAfterSaleRemoval(order.assetId, nowSec);
    return { deleted: true, affectedAssetId: null };
  }

  if (order.direction === 'BUY') {
    const asset = db
      .select()
      .from(assets)
      .where(eq(assets.id, order.assetId))
      .get();
    if (asset && asset.purchaseOrderId === order.id) {
      const remainingBuy = sqliteDb.getFirstSync<{
        id: string;
        platform: string;
        net_amount_cents: number;
        trade_time: number;
        match_confidence: string;
      }>(
        `SELECT id, platform, net_amount_cents, trade_time, match_confidence
         FROM trade_orders
         WHERE asset_id = ? AND direction = 'BUY' AND match_confidence != 'IGNORED'
         ORDER BY trade_time DESC LIMIT 1`,
        [order.assetId],
      );

      if (remainingBuy) {
        db.update(assets)
          .set({
            purchaseOrderId: remainingBuy.id,
            purchasePlatform: remainingBuy.platform as PlatformCode,
            purchaseCostCents: Math.max(0, remainingBuy.net_amount_cents),
            purchaseTime: remainingBuy.trade_time,
            costSource:
              remainingBuy.match_confidence === 'MANUAL' ? 'MANUAL' : 'SYNCED',
            updatedAt: nowSec,
          })
          .where(eq(assets.id, order.assetId))
          .run();
      } else {
        db.update(assets)
          .set({
            purchaseCostCents: 0,
            costSource: 'UNLINKED',
            purchaseOrderId: null,
            updatedAt: nowSec,
          })
          .where(eq(assets.id, order.assetId))
          .run();
      }
    }
  }
  return { deleted: true, affectedAssetId: null };
}

export function deleteTradeOrderById(
  tradeOrderId: string,
  nowSec: number = Math.floor(Date.now() / 1000),
): void {
  batchDeleteOrders({ tradeOrderIds: [tradeOrderId], nowSec });
}

export function batchDeleteOrders(params: {
  tradeOrderIds?: string[];
  rentalOrderIds?: string[];
  nowSec?: number;
}): number {
  const uniqueTrades = Array.from(
    new Set((params.tradeOrderIds ?? []).map((id) => id.trim()).filter(Boolean)),
  );
  const uniqueRentals = Array.from(
    new Set((params.rentalOrderIds ?? []).map((id) => id.trim()).filter(Boolean)),
  );
  if (uniqueTrades.length === 0 && uniqueRentals.length === 0) return 0;

  ensureDatabaseInitialized();
  const sqliteDb = getSqliteDb();
  const nowSec = params.nowSec ?? Math.floor(Date.now() / 1000);
  let deletedCount = 0;

  sqliteDb.withTransactionSync(() => {
    const affectedAssets = new Set<string>();
    for (const rid of uniqueRentals) {
      const res = deleteRentalOrderInTx(rid, nowSec);
      if (res.deleted) deletedCount += 1;
      if (res.affectedAssetId) affectedAssets.add(res.affectedAssetId);
    }
    for (const tid of uniqueTrades) {
      const res = deleteTradeOrderInTx(tid, nowSec);
      if (res.deleted) deletedCount += 1;
    }
    for (const aid of affectedAssets) {
      recalculateAssetStatusFromDb(aid, nowSec);
    }
  });

  return deletedCount;
}
