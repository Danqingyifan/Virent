import { and, eq, ne, sql } from 'drizzle-orm';
import {
  parseEcoBuyOrders,
  parseEcoLeaseOrders,
  parseEcoSellOrders,
} from '@/adapters/platforms/eco';
import { isRejectedPlatformTradePayload } from '@/adapters/platforms/rejectedTradePayload';
import type {
  UnifiedRentalOrderDTO,
  UnifiedTradeOrderDTO,
} from '@/adapters/platforms/types';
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
import { canMergeDuplicateHoldings, compatibleItemNames } from '@/engine/itemIdentity';
import {
  inferExterior,
  inferWeaponType,
  slugifyCanonicalId,
} from '@/engine/itemTaxonomy';
import { matchIncomingItemToAsset } from '@/engine/matcher';
import { syncOrderKey } from '@/engine/orderSyncIdentity';
import { parseStoredRentalTraits } from '@/engine/storedRental';
import { parseStoredBuy, parseStoredSale } from '@/engine/storedSale';
import type {
  AssetRecord,
  FeeConfig,
  RentalOrderRecord,
} from '@/types/domain';
import {
  ignoreSale,
  mergeDuplicateAsset,
  recalculateAssetStatusFromDb,
  repairPositionAfterSaleRemoval,
} from '@/db/repositories/assetRepo';
import { syncRentalCashflowInTx } from '@/db/repositories/cashflowRepo';
import { confirmPendingOrderMatch } from '@/db/repositories/pendingQueueRepo';
import {
  addIgnoredExternalOrderKeys,
  type IgnoredEntryRecord,
} from '@/db/repositories/recycleBinRepo';
import {
  closeActiveRentalsOnSettlementInTx,
  DAY,
  genId,
  getLockedRentalFeeIds,
  isTradingPlatform,
  loadAppSetting,
  lookupDictDisplayName,
  parseSettingJson,
  resolveSafeFingerprintHash,
  runInSyncTransaction,
  saveAppSetting,
  unbindIgnoredOrdersFromAssetInTx,
} from '@/db/repositories/repoShared';
import {
  DEFAULT_FEE_CONFIG,
  getRentalFeeRateForPlatform,
} from '@/engine/platformFees';
import {
  findOrCreateDictionaryForSync,
  loadFullPortfolioState,
} from '@/db/repositories/settingsAndWalletRepo';

function repairPollutedEcoRecords(nowSec: number): void {
  const db = getDb();
  const sqliteDb = getSqliteDb();

  const placeholderHit = sqliteDb.getFirstSync<{ cnt: number }>(
    `SELECT COUNT(*) AS cnt FROM item_dictionary
     WHERE eco_item_id IN ('0', '-1', '')
        OR c5_item_id IN ('0', '-1', '')
        OR buff_goods_id IN ('0', '-1', '')
        OR uuyp_template_id IN ('0', '-1', '')`,
  );
  const hasPlaceholderIds = (placeholderHit?.cnt ?? 0) > 0;

  const dictRows = db.select().from(itemDictionary).all();
  const dictMap = new Map(dictRows.map((d) => [d.canonicalId, d]));

  const ecoTrades = db
    .select()
    .from(tradeOrders)
    .where(eq(tradeOrders.platform, 'ECO'))
    .all();
  const pollutedTrades: {
    order: typeof ecoTrades[number];
    parsed: UnifiedTradeOrderDTO;
  }[] = [];

  for (const order of ecoTrades) {
    if (!order.rawPayloadJson) continue;
    let raw: Record<string, unknown>;
    try {
      raw = JSON.parse(order.rawPayloadJson) as Record<string, unknown>;
    } catch {
      continue;
    }
    const payload = raw?.order ?? raw;
    const parsedList =
      order.direction === 'BUY'
        ? parseEcoBuyOrders([payload])
        : parseEcoSellOrders([payload]);
    const parsed =
      parsedList.find((c) => c.externalOrderId === order.externalOrderId) ??
      (parsedList.length === 1 ? parsedList[0] : undefined);
    if (!parsed || !parsed.marketHashName) continue;

    const currentDict = dictMap.get(order.canonicalId);
    const parsedNames = {
      marketHashName: parsed.marketHashName,
      cnName: parsed.cnName?.trim() || parsed.marketHashName,
    };
    if (currentDict && compatibleItemNames(currentDict, parsedNames)) continue;
    pollutedTrades.push({ order, parsed });
  }

  const ecoRentals = db
    .select()
    .from(rentalOrders)
    .where(eq(rentalOrders.platform, 'ECO'))
    .all();
  const pollutedRentals: {
    rental: typeof ecoRentals[number];
    parsed: UnifiedRentalOrderDTO;
  }[] = [];

  for (const rental of ecoRentals) {
    if (!rental.rawPayloadJson) continue;
    let raw: unknown;
    try {
      raw = JSON.parse(rental.rawPayloadJson);
    } catch {
      continue;
    }
    const parsedList = parseEcoLeaseOrders([raw]);
    const parsed =
      parsedList.find((c) => c.externalLeaseId === rental.externalLeaseId) ??
      (parsedList.length === 1 ? parsedList[0] : undefined);
    if (!parsed || !parsed.marketHashName) continue;

    const currentDict = dictMap.get(rental.canonicalId);
    const parsedNames = {
      marketHashName: parsed.marketHashName,
      cnName: parsed.cnName?.trim() || parsed.marketHashName,
    };
    if (currentDict && compatibleItemNames(currentDict, parsedNames)) continue;
    pollutedRentals.push({ rental, parsed });
  }

  if (
    !hasPlaceholderIds &&
    pollutedTrades.length === 0 &&
    pollutedRentals.length === 0
  ) {
    return;
  }

  runInSyncTransaction(() => {
    if (hasPlaceholderIds) {
      sqliteDb.runSync(
        `UPDATE item_dictionary SET eco_item_id = NULL WHERE eco_item_id IN ('0', '-1', '')`,
      );
      sqliteDb.runSync(
        `UPDATE item_dictionary SET c5_item_id = NULL WHERE c5_item_id IN ('0', '-1', '')`,
      );
      sqliteDb.runSync(
        `UPDATE item_dictionary SET buff_goods_id = NULL WHERE buff_goods_id IN ('0', '-1', '')`,
      );
      sqliteDb.runSync(
        `UPDATE item_dictionary SET uuyp_template_id = NULL WHERE uuyp_template_id IN ('0', '-1', '')`,
      );
    }

    const allAssets = db.select().from(assets).all();
    const resolveDictAndCache = (
      marketHashName: string,
      cnName?: string,
      ecoItemId?: string,
    ): string => {
      const id = findOrCreateDictionaryForSync({
        marketHashName,
        cnName,
        ecoItemId,
        weaponType: inferWeaponType(marketHashName),
        exterior: inferExterior(marketHashName),
        canonicalIdFallback: slugifyCanonicalId(marketHashName),
      });
      if (!dictMap.has(id)) {
        const row = db
          .select()
          .from(itemDictionary)
          .where(eq(itemDictionary.canonicalId, id))
          .get();
        if (row) dictMap.set(id, row);
      }
      return id;
    };

    for (const { order, parsed } of pollutedTrades) {
      const correctCanonicalId = resolveDictAndCache(
        parsed.marketHashName,
        parsed.cnName,
        parsed.platformGoodsId,
      );
      db.update(tradeOrders)
        .set({ canonicalId: correctCanonicalId })
        .where(eq(tradeOrders.id, order.id))
        .run();

      if (order.direction === 'BUY' && order.assetId) {
        const linkedAsset = allAssets.find((a) => a.id === order.assetId);
        if (linkedAsset && linkedAsset.purchaseOrderId === order.id) {
          const wear = sanitizePaintWear(linkedAsset.paintWearRaw ?? linkedAsset.paintWear);
          const seed = sanitizePaintSeed(linkedAsset.paintSeed, wear.num);
          const candidateFp =
            hasHighPrecisionFingerprintTraits(seed, wear.raw, 10) &&
            seed !== null &&
            wear.raw
              ? computeFingerprintHash(correctCanonicalId, seed, wear.raw)
              : null;
          const nextFp =
            linkedAsset.status === 'SETTLED'
              ? candidateFp
              : resolveSafeFingerprintHash(candidateFp, linkedAsset.id);
          db.update(assets)
            .set({
              canonicalId: correctCanonicalId,
              fingerprintHash: nextFp,
              updatedAt: nowSec,
            })
            .where(eq(assets.id, linkedAsset.id))
            .run();
          linkedAsset.canonicalId = correctCanonicalId;
          linkedAsset.fingerprintHash = nextFp;
        }
      } else if (
        order.direction === 'BUY' &&
        order.assetId === null &&
        order.matchConfidence === 'PENDING_CONFIRM'
      ) {
        const cleanWear = sanitizePaintWear(parsed.paintWearRaw);
        const cleanSeed = sanitizePaintSeed(parsed.paintSeed, cleanWear.num);
        const nextFp =
          hasHighPrecisionFingerprintTraits(cleanSeed, cleanWear.raw, 10) &&
          cleanSeed !== null &&
          cleanWear.raw
            ? computeFingerprintHash(correctCanonicalId, cleanSeed, cleanWear.raw)
            : null;
        const parsedNames = {
          marketHashName: parsed.marketHashName,
          cnName: parsed.cnName?.trim() || parsed.marketHashName,
        };
        const orphanCandidates = allAssets.filter(
          (a) => a.costSource === 'UNLINKED' || a.purchaseCostCents <= 0,
        ) as AssetRecord[];
        const orphanDecision = matchIncomingItemToAsset(
          {
            sourceType: 'BUY',
            canonicalId: correctCanonicalId,
            marketHashName: parsed.marketHashName,
            paintWearRaw: parsed.paintWearRaw,
            paintSeed: parsed.paintSeed,
            steamAssetIds: [parsed.steamAssetId, parsed.originalSteamAssetId],
            eventTime: order.tradeTime,
            compatibleCanonicalId: (id) => {
              if (id === correctCanonicalId) return true;
              const dictEntry = dictMap.get(id);
              return Boolean(dictEntry && compatibleItemNames(dictEntry, parsedNames));
            },
          },
          orphanCandidates,
        );
        if (orphanDecision.kind === 'MATCHED') {
          confirmPendingOrderMatch({
            orderType: 'TRADE',
            orderId: order.id,
            targetAssetId: orphanDecision.assetId,
            nowSec,
            skipTransaction: true,
          });
          db.update(tradeOrders)
            .set({ matchConfidence: orphanDecision.confidence })
            .where(eq(tradeOrders.id, order.id))
            .run();
          const matchedAsset = allAssets.find((a) => a.id === orphanDecision.assetId);
          if (matchedAsset) {
            matchedAsset.costSource = 'SYNCED';
            matchedAsset.purchasePlatform = 'ECO';
            matchedAsset.purchaseOrderId = order.id;
            matchedAsset.purchaseTime = order.tradeTime;
            matchedAsset.purchaseCostCents = order.netAmountCents;
          }
          continue;
        }
        const hasOrphanOrFpConflict = allAssets.some((a) => {
          if (nextFp && a.status !== 'SETTLED' && a.purchaseCostCents > 0 && a.fingerprintHash === nextFp) {
            return true;
          }
          if (a.costSource !== 'UNLINKED' && a.purchaseCostCents > 0) {
            return false;
          }
          if (a.canonicalId === correctCanonicalId) return true;
          const dictEntry = dictMap.get(a.canonicalId);
          return Boolean(dictEntry && compatibleItemNames(dictEntry, parsedNames));
        });

        if (!hasOrphanOrFpConflict) {
          const newAssetId = genId('asset-sync');
          const safeNewFp = resolveSafeFingerprintHash(nextFp);
          const purchaseCooldownUntil = order.tradeTime + 8 * DAY;
          const isInCooldown = purchaseCooldownUntil > nowSec;
          const newRow: typeof assets.$inferInsert = {
            id: newAssetId,
            canonicalId: correctCanonicalId,
            fingerprintHash: safeNewFp,
            paintWearRaw: cleanWear.raw,
            paintWear: cleanWear.num,
            paintSeed: cleanSeed,
            phaseTag: parsed.phaseTag ?? null,
            stickersJson: null,
            currentSteamAssetId: null,
            status: isInCooldown ? 'COOLDOWN' : 'IN_INVENTORY',
            holdingPurpose: 'APPRECIATION',
            costSource: 'SYNCED',
            purchasePlatform: 'ECO',
            purchaseOrderId: order.id,
            purchaseTime: order.tradeTime,
            purchaseCostCents: order.netAmountCents,
            targetDailyRentCents: null,
            cooldownUntil: isInCooldown ? purchaseCooldownUntil : null,
            settledType: null,
            settledTime: null,
            settledNetCents: null,
            notes: null,
            createdAt: nowSec,
            updatedAt: nowSec,
          };
          db.insert(assets).values(newRow).run();
          db.update(tradeOrders)
            .set({
              assetId: newAssetId,
              matchConfidence: nextFp ? 'EXACT' : 'FUZZY_AUTO',
            })
            .where(eq(tradeOrders.id, order.id))
            .run();
          sqliteDb.runSync(
            `DELETE FROM cashflow_ledger WHERE ref_order_type = 'TRADE' AND ref_order_id = ?`,
            [order.id],
          );
          if (order.netAmountCents > 0) {
            db.insert(cashflowLedger)
              .values({
                id: genId('cf'),
                flowTime: order.tradeTime,
                flowType: 'PURCHASE_OUT',
                amountCents: -order.netAmountCents,
                assetId: newAssetId,
                refOrderType: 'TRADE',
                refOrderId: order.id,
                notes: 'ECO 自动修复误归类买入',
                createdAt: nowSec,
              })
              .run();
          }
          allAssets.push(newRow as typeof allAssets[number]);
        }
      }
    }

    for (const { rental, parsed } of pollutedRentals) {
      const correctCanonicalId = resolveDictAndCache(
        parsed.marketHashName,
        parsed.cnName,
        parsed.platformGoodsId,
      );
      db.update(rentalOrders)
        .set({ canonicalId: correctCanonicalId, updatedAt: nowSec })
        .where(eq(rentalOrders.id, rental.id))
        .run();
    }
  });
}

const LEGACY_RENTAL_ORPHAN_NOTE_RE = /^由\s+\S+\s+租单自动创建，待同步买单或补录成本$/;

function isLegacyRentalOrphanNote(notes: string | null | undefined): boolean {
  return typeof notes === 'string' && LEGACY_RENTAL_ORPHAN_NOTE_RE.test(notes.trim());
}

export interface LedgerReconcileReport {
  mergedOrphans: number;
  buysBound: number;
  rentalsBound: number;
  sellsSettled: number;
  totalChanged: number;
}

export function reconcileLedger(
  nowSec = Math.floor(Date.now() / 1000),
  options?: { skipTransaction?: boolean },
): LedgerReconcileReport {
  ensureDatabaseInitialized();
  const db = getDb();
  let mergedOrphans = 0;
  let buysBound = 0;
  let rentalsBound = 0;
  let sellsSettled = 0;
  const touchedRentalAssetIds = new Set<string>();

  const run = () => {
    // Step A: Merge all provably-identical auto-created 0-cost orphans into paid holdings
    // in its own bounded loop so >= 3 orphans never starve Steps B/C/D.
    const MAX_ORPHAN_MERGES = 50;
    for (let mergeStep = 0; mergeStep < MAX_ORPHAN_MERGES; mergeStep++) {
      const snapshot = loadFullPortfolioState();
      const dictRecord = Object.fromEntries(
        snapshot.dictionary.map((d) => [d.canonicalId, d]),
      );
      const rentalsByAsset: Record<string, RentalOrderRecord[]> = {};
      for (const r of snapshot.rentalOrders) {
        if (!r.assetId) continue;
        (rentalsByAsset[r.assetId] ??= []).push(r);
      }

      const manualLockedAssetIds = new Set<string>();
      for (const r of snapshot.rentalOrders) {
        if (r.matchConfidence === 'MANUAL' && r.assetId) {
          manualLockedAssetIds.add(r.assetId);
        }
      }
      for (const t of snapshot.tradeOrders) {
        if (t.matchConfidence === 'MANUAL' && t.assetId) {
          manualLockedAssetIds.add(t.assetId);
        }
      }

      const orphanSources = snapshot.assets.filter(
        (a) =>
          a.costSource === 'UNLINKED' &&
          a.purchaseCostCents === 0 &&
          !a.purchaseOrderId &&
          a.status !== 'SETTLED' &&
          !manualLockedAssetIds.has(a.id),
      );
      let mergedThisStep = false;
      for (const src of orphanSources) {
        const sameSkinPaid = snapshot.assets.filter(
          (tgt) =>
            tgt.id !== src.id &&
            tgt.purchaseCostCents > 0 &&
            tgt.status !== 'SETTLED' &&
            canMergeDuplicateHoldings(src, tgt, dictRecord),
        );
        if (sameSkinPaid.length === 0) continue;

        const srcWear = sanitizePaintWear(src.paintWearRaw ?? src.paintWear).num;
        const srcRentalSteamIds = new Set<string>();
        for (const r of rentalsByAsset[src.id] ?? []) {
          const traits = parseStoredRentalTraits(r);
          if (traits?.steamAssetId) srcRentalSteamIds.add(traits.steamAssetId);
          if (traits?.originalSteamAssetId) srcRentalSteamIds.add(traits.originalSteamAssetId);
        }

        const hasWearAmbiguity =
          srcWear !== null &&
          (sameSkinPaid.some(
            (t) => sanitizePaintWear(t.paintWearRaw ?? t.paintWear).num === null,
          ) ||
            sameSkinPaid.filter((t) => {
              const tw = sanitizePaintWear(t.paintWearRaw ?? t.paintWear).num;
              return tw !== null && Math.abs(tw - srcWear) <= 0.0001;
            }).length !== 1);

        const strongTargets = sameSkinPaid.filter((tgt) => {
          if (src.fingerprintHash !== null && tgt.fingerprintHash === src.fingerprintHash) {
            return true;
          }
          if (
            tgt.currentSteamAssetId !== null &&
            (tgt.currentSteamAssetId === src.currentSteamAssetId ||
              srcRentalSteamIds.has(tgt.currentSteamAssetId))
          ) {
            return true;
          }
          const tgtWear = sanitizePaintWear(tgt.paintWearRaw ?? tgt.paintWear).num;
          if (
            srcWear !== null &&
            tgtWear !== null &&
            Math.abs(tgtWear - srcWear) <= 0.0001 &&
            !hasWearAmbiguity
          ) {
            return true;
          }
          return false;
        });

        if (strongTargets.length === 1) {
          mergeDuplicateAsset({
            sourceAssetId: src.id,
            targetAssetId: strongTargets[0].id,
            nowSec,
            skipTransaction: true,
            skipRecalc: true,
          });
          touchedRentalAssetIds.add(strongTargets[0].id);
          mergedOrphans += 1;
          mergedThisStep = true;
          break;
        }
        if (
          strongTargets.length === 0 &&
          sameSkinPaid.length === 1 &&
          !src.currentSteamAssetId &&
          isLegacyRentalOrphanNote(src.notes)
        ) {
          const solePaid = sameSkinPaid[0];
          const srcRentals = rentalsByAsset[src.id] ?? [];
          const causallySafe = srcRentals.every(
            (r) => r.startTime >= solePaid.purchaseTime - 43200,
          );
          if (causallySafe) {
            mergeDuplicateAsset({
              sourceAssetId: src.id,
              targetAssetId: solePaid.id,
              nowSec,
              skipTransaction: true,
              skipRecalc: true,
            });
            touchedRentalAssetIds.add(solePaid.id);
            mergedOrphans += 1;
            mergedThisStep = true;
            break;
          }
        }
      }
      if (!mergedThisStep) break;
    }

    const MAX_PASSES = 3;
    for (let pass = 0; pass < MAX_PASSES; pass++) {
      let passChanges = 0;
      const snapshot = loadFullPortfolioState();
      const dictMap = new Map(snapshot.dictionary.map((d) => [d.canonicalId, d]));
      const rentalsByAsset: Record<string, RentalOrderRecord[]> = {};
      for (const r of snapshot.rentalOrders) {
        if (!r.assetId) continue;
        (rentalsByAsset[r.assetId] ??= []).push(r);
      }

      // Step B: Reconcile pending BUY orders against 0-cost orphans
      const pendingBuys = snapshot.tradeOrders
        .filter(
          (t) =>
            t.direction === 'BUY' &&
            t.matchConfidence === 'PENDING_CONFIRM' &&
            t.assetId === null,
        )
        .sort((a, b) => a.tradeTime - b.tradeTime);
      const availableOrphans = snapshot.assets.filter(
        (a) =>
          (a.costSource === 'UNLINKED' || a.purchaseCostCents <= 0) &&
          !a.purchaseOrderId,
      );
      for (const order of pendingBuys) {
        if (availableOrphans.length === 0) break;
        const dict = dictMap.get(order.canonicalId);
        const parsed = parseStoredBuy(order, dict);
        const itemNames = {
          marketHashName:
            parsed?.marketHashName ?? dict?.marketHashName ?? order.canonicalId,
          cnName:
            parsed?.cnName?.trim() ||
            dict?.cnName ||
            parsed?.marketHashName ||
            order.canonicalId,
        };
        const incomingWear = parsed
          ? sanitizePaintWear(parsed.paintWearRaw).num
          : null;
        const isCompatible = (id: string) => {
          if (id === order.canonicalId) return true;
          const dictEntry = dictMap.get(id);
          return Boolean(dictEntry && compatibleItemNames(dictEntry, itemNames));
        };
        const decision = matchIncomingItemToAsset(
          {
            sourceType: 'BUY',
            canonicalId: order.canonicalId,
            marketHashName: itemNames.marketHashName,
            paintWearRaw: parsed?.paintWearRaw,
            paintSeed: parsed?.paintSeed,
            steamAssetIds: [parsed?.steamAssetId, parsed?.originalSteamAssetId],
            eventTime: order.tradeTime,
            compatibleCanonicalId: isCompatible,
          },
          availableOrphans,
          rentalsByAsset,
        );
        if (decision.kind !== 'MATCHED') continue;
        const targetIdx = availableOrphans.findIndex(
          (a) => a.id === decision.assetId,
        );
        if (targetIdx === -1) continue;
        const target = availableOrphans[targetIdx];
        const targetWear = sanitizePaintWear(
          target.paintWearRaw ?? target.paintWear,
        ).num;
        const sameNameOrphanCount = availableOrphans.filter((a) =>
          isCompatible(a.canonicalId),
        ).length;
        const isSafeMatch =
          decision.confidence === 'EXACT' ||
          (incomingWear !== null &&
            targetWear !== null &&
            Math.abs(targetWear - incomingWear) <= 0.0001) ||
          (incomingWear === null &&
            target.status !== 'SETTLED' &&
            sameNameOrphanCount === 1);
        if (!isSafeMatch) continue;

        confirmPendingOrderMatch({
          orderType: 'TRADE',
          orderId: order.id,
          targetAssetId: decision.assetId,
          nowSec,
          skipTransaction: true,
        });
        db.update(tradeOrders)
          .set({ matchConfidence: decision.confidence })
          .where(eq(tradeOrders.id, order.id))
          .run();

        if (parsed) {
          const wear = sanitizePaintWear(parsed.paintWearRaw);
          const seed = sanitizePaintSeed(parsed.paintSeed, wear.num);
          const assetPatch: Partial<typeof assets.$inferInsert> = {};
          if (!target.paintWearRaw && wear.raw) {
            assetPatch.paintWearRaw = wear.raw;
            assetPatch.paintWear = wear.num;
            target.paintWearRaw = wear.raw;
            target.paintWear = wear.num;
          }
          if (target.paintSeed === null && seed !== null) {
            assetPatch.paintSeed = seed;
            target.paintSeed = seed;
          }
          if (
            !target.fingerprintHash &&
            target.canonicalId === order.canonicalId &&
            decision.fingerprintHash
          ) {
            const safeFp =
              target.status === 'SETTLED'
                ? decision.fingerprintHash
                : resolveSafeFingerprintHash(decision.fingerprintHash, target.id);
            if (safeFp) {
              assetPatch.fingerprintHash = safeFp;
              target.fingerprintHash = safeFp;
            }
          }
          if (Object.keys(assetPatch).length > 0) {
            assetPatch.updatedAt = nowSec;
            db.update(assets)
              .set(assetPatch)
              .where(eq(assets.id, target.id))
              .run();
          }
        }
        target.costSource = 'SYNCED';
        target.purchaseCostCents = order.netAmountCents;
        target.purchaseOrderId = order.id;
        target.purchaseTime = order.tradeTime;
        target.purchasePlatform = order.platform;
        availableOrphans.splice(targetIdx, 1);
        buysBound += 1;
        passChanges += 1;
      }

      // Step C: Reconcile pending RENTAL orders against all holdings
      const pendingRentals = snapshot.rentalOrders
        .filter(
          (r) => r.matchConfidence === 'PENDING_CONFIRM' && r.assetId === null,
        )
        .sort((a, b) => a.startTime - b.startTime);
      for (const rental of pendingRentals) {
        const traits = parseStoredRentalTraits(rental);
        const dict = dictMap.get(rental.canonicalId);
        const itemNames = {
          marketHashName:
            traits?.marketHashName ??
            dict?.marketHashName ??
            rental.canonicalId,
          cnName:
            traits?.cnName?.trim() ||
            dict?.cnName ||
            traits?.marketHashName ||
            rental.canonicalId,
        };
        const decision = matchIncomingItemToAsset(
          {
            sourceType: 'RENTAL',
            canonicalId: rental.canonicalId,
            marketHashName: itemNames.marketHashName,
            compatibleCanonicalId: (id) => {
              if (id === rental.canonicalId) return true;
              const dictEntry = dictMap.get(id);
              return Boolean(
                dictEntry && compatibleItemNames(dictEntry, itemNames),
              );
            },
            paintWearRaw: traits?.paintWearRaw,
            paintSeed: traits?.paintSeed,
            steamAssetIds: [traits?.steamAssetId, traits?.originalSteamAssetId],
            eventTime: rental.startTime,
            leaseStartTime: rental.startTime,
            leaseEndTime: rental.actualReturnTime ?? rental.expectedEndTime,
          },
          snapshot.assets,
          rentalsByAsset,
        );
        if (decision.kind !== 'MATCHED') continue;
        confirmPendingOrderMatch({
          orderType: 'RENTAL',
          orderId: rental.id,
          targetAssetId: decision.assetId,
          nowSec,
          skipTransaction: true,
          skipRecalc: true,
        });
        db.update(rentalOrders)
          .set({ matchConfidence: decision.confidence, updatedAt: nowSec })
          .where(eq(rentalOrders.id, rental.id))
          .run();
        rental.assetId = decision.assetId;
        rental.matchConfidence = decision.confidence;
        (rentalsByAsset[decision.assetId] ??= []).push(rental);
        touchedRentalAssetIds.add(decision.assetId);
        rentalsBound += 1;
        passChanges += 1;
      }

      // Step D: Reconcile pending SELL / BUYOUT orders against unsettled holdings
      const pendingSells = snapshot.tradeOrders
        .filter(
          (t) =>
            t.direction !== 'BUY' &&
            t.matchConfidence === 'PENDING_CONFIRM' &&
            t.assetId === null &&
            t.netAmountCents > 0 &&
            !isRejectedPlatformTradePayload(t.platform, t.rawPayloadJson),
        )
        .sort((a, b) => a.tradeTime - b.tradeTime);
      const unsettledAssets = snapshot.assets.filter(
        (a) => a.status !== 'SETTLED',
      );
      for (const order of pendingSells) {
        if (unsettledAssets.length === 0) break;
        const dict = dictMap.get(order.canonicalId);
        const parsed = parseStoredSale(order, dict);
        const itemNames = {
          marketHashName:
            parsed?.marketHashName ?? dict?.marketHashName ?? order.canonicalId,
          cnName:
            parsed?.cnName?.trim() ||
            dict?.cnName ||
            parsed?.marketHashName ||
            order.canonicalId,
        };
        const decision = matchIncomingItemToAsset(
          {
            sourceType: 'SELL',
            canonicalId: order.canonicalId,
            marketHashName: itemNames.marketHashName,
            compatibleCanonicalId: (id) => {
              if (id === order.canonicalId) return true;
              const dictEntry = dictMap.get(id);
              return Boolean(
                dictEntry && compatibleItemNames(dictEntry, itemNames),
              );
            },
            paintWearRaw: parsed?.paintWearRaw,
            paintSeed: parsed?.paintSeed,
            steamAssetIds: [parsed?.steamAssetId, parsed?.originalSteamAssetId],
            eventTime: order.tradeTime,
          },
          unsettledAssets,
          rentalsByAsset,
        );
        if (decision.kind !== 'MATCHED') continue;
        confirmPendingOrderMatch({
          orderType: 'TRADE',
          orderId: order.id,
          targetAssetId: decision.assetId,
          nowSec,
          skipTransaction: true,
        });
        db.update(tradeOrders)
          .set({ matchConfidence: decision.confidence })
          .where(eq(tradeOrders.id, order.id))
          .run();
        const idx = unsettledAssets.findIndex((a) => a.id === decision.assetId);
        if (idx !== -1) {
          unsettledAssets[idx].status = 'SETTLED';
          unsettledAssets[idx].settledTime = order.tradeTime;
          unsettledAssets[idx].settledNetCents = order.netAmountCents;
          unsettledAssets.splice(idx, 1);
        }
        sellsSettled += 1;
        passChanges += 1;
      }

      if (passChanges === 0) break;
    }

    for (const aid of touchedRentalAssetIds) {
      recalculateAssetStatusFromDb(aid, nowSec);
    }

    backfillActiveAssetFingerprintsInTx(nowSec);
  };

  if (options?.skipTransaction) run();
  else runInSyncTransaction(run);

  return {
    mergedOrphans,
    buysBound,
    rentalsBound,
    sellsSettled,
    totalChanged: mergedOrphans + buysBound + rentalsBound + sellsSettled,
  };
}

function repairRejectedBuyOrders(nowSec: number): void {
  const db = getDb();
  const sqliteDb = getSqliteDb();
  const rejectedBuys = db
    .select()
    .from(tradeOrders)
    .where(and(eq(tradeOrders.direction, 'BUY'), ne(tradeOrders.matchConfidence, 'IGNORED')))
    .all()
    .filter((order) => isRejectedPlatformTradePayload(order.platform, order.rawPayloadJson));

  if (rejectedBuys.length === 0) return;

  runInSyncTransaction(() => {
    const ignoredKeys: string[] = [];
    const metaEntries: IgnoredEntryRecord[] = [];
    for (const order of rejectedBuys) {
      if (order.externalOrderId) {
        const scopedKey = isTradingPlatform(order.platform)
          ? syncOrderKey(order.platform, order.syncAccountId ?? null, 'BUY', order.externalOrderId)
          : `${order.platform}:${order.externalOrderId}`;
        ignoredKeys.push(scopedKey);
        const legacyKey = `${order.platform}:${order.externalOrderId}`;
        if (legacyKey !== scopedKey) ignoredKeys.push(legacyKey);
        metaEntries.push({
          key: scopedKey,
          kind: 'ORDER',
          platform: isTradingPlatform(order.platform) ? order.platform : null,
          category: 'BUY',
          externalId: order.externalOrderId,
          itemName: lookupDictDisplayName(order.canonicalId),
          amountCents: order.netAmountCents,
          reason: '交易撤回自动清理',
          ignoredAt: nowSec,
        });
      }
      db.update(tradeOrders)
        .set({ matchConfidence: 'IGNORED', assetId: null })
        .where(eq(tradeOrders.id, order.id))
        .run();
      sqliteDb.runSync(
        `DELETE FROM cashflow_ledger WHERE ref_order_type = 'TRADE' AND ref_order_id = ?`,
        [order.id],
      );

      if (order.assetId) {
        const asset = db.select().from(assets).where(eq(assets.id, order.assetId)).get();
        if (asset && asset.purchaseOrderId === order.id) {
          const rentalRef = sqliteDb.getFirstSync<{ cnt: number }>(
            `SELECT COUNT(*) AS cnt FROM rental_orders WHERE asset_id = ?`,
            [asset.id],
          );
          const tradeRef = sqliteDb.getFirstSync<{ cnt: number }>(
            `SELECT COUNT(*) AS cnt FROM trade_orders WHERE asset_id = ? AND match_confidence != 'IGNORED'`,
            [asset.id],
          );
          if ((rentalRef?.cnt ?? 0) === 0 && (tradeRef?.cnt ?? 0) === 0) {
            unbindIgnoredOrdersFromAssetInTx(asset.id);
            sqliteDb.runSync(`DELETE FROM cashflow_ledger WHERE asset_id = ?`, [asset.id]);
            sqliteDb.runSync(`DELETE FROM assets WHERE id = ?`, [asset.id]);
          } else {
            db.update(assets)
              .set({
                costSource: 'UNLINKED',
                purchasePlatform: null,
                purchaseOrderId: null,
                purchaseCostCents: 0,
                updatedAt: nowSec,
              })
              .where(eq(assets.id, asset.id))
              .run();
          }
        }
      }
    }
    if (ignoredKeys.length > 0) {
      addIgnoredExternalOrderKeys(ignoredKeys, metaEntries);
    }
  });
}

function rentalPayloadShowsReturn(rawPayloadJson: string | null): boolean {
  if (!rawPayloadJson) return false;
  if (/已归还|已转租|已转交|转租完成|转租过户|逾期归还|逾期赔付/.test(rawPayloadJson)) {
    return true;
  }
  try {
    const parsed = JSON.parse(rawPayloadJson) as Record<string, unknown>;
    return Boolean(
      parsed?.RevertTime || parsed?.returnTime || parsed?.actualReturnTime,
    );
  } catch {
    return false;
  }
}

function repairRentalOnlyFalseSettlements(nowSec: number): void {
  const db = getDb();
  const sqliteDb = getSqliteDb();
  const falseSettledAssets = db.all<{ id: string }>(sql`
    SELECT a.id FROM assets a
    WHERE a.status = 'SETTLED'
      AND a.settled_type IS NULL
      AND NOT EXISTS (
        SELECT 1 FROM trade_orders t
        WHERE t.asset_id = a.id
          AND t.direction != 'BUY'
          AND t.match_confidence != 'IGNORED'
      )
  `);
  const falseSettledSet = new Set(falseSettledAssets.map((a) => a.id));

  const suspectRentals = db.all<{
    id: string;
    asset_id: string | null;
    start_time: number;
    raw_payload_json: string | null;
    settled_type: string | null;
    has_newer_rental: number;
  }>(sql`
    SELECT r.id, r.asset_id, r.start_time, r.raw_payload_json,
           a.settled_type,
           CASE WHEN r.asset_id IS NOT NULL AND EXISTS (
             SELECT 1 FROM rental_orders r2
             WHERE r2.asset_id = r.asset_id
               AND r2.start_time > r.start_time
           ) THEN 1 ELSE 0 END AS has_newer_rental
    FROM rental_orders r
    LEFT JOIN assets a ON a.id = r.asset_id
    WHERE r.match_confidence != 'MANUAL'
      AND r.status IN ('BOUGHT_OUT', 'COMPENSATED')
  `);

  const rentalIdsToDemote = suspectRentals
    .filter(
      (r) =>
        (r.asset_id !== null && falseSettledSet.has(r.asset_id)) ||
        r.settled_type === null ||
        r.has_newer_rental === 1 ||
        rentalPayloadShowsReturn(r.raw_payload_json),
    )
    .map((r) => r.id);

  if (falseSettledAssets.length === 0 && rentalIdsToDemote.length === 0) {
    return;
  }

  runInSyncTransaction(() => {
    for (const rid of rentalIdsToDemote) {
      sqliteDb.runSync(
        `UPDATE rental_orders SET status = 'COMPLETED', updated_at = ? WHERE id = ?`,
        [nowSec, rid],
      );
    }
    for (const asset of falseSettledAssets) {
      sqliteDb.runSync(
        `UPDATE assets
         SET status = 'IN_INVENTORY',
             settled_type = NULL,
             settled_time = NULL,
             settled_net_cents = NULL,
             updated_at = ?
         WHERE id = ?`,
        [nowSec, asset.id],
      );
      recalculateAssetStatusFromDb(asset.id, nowSec);
    }
  });
}

function cleanupLegacyRentalOrphans(nowSec: number): void {
  const sqliteDb = getSqliteDb();
  const orphans = sqliteDb.getAllSync<{ id: string }>(`
    SELECT id FROM assets
    WHERE cost_source = 'UNLINKED'
      AND purchase_cost_cents = 0
      AND purchase_order_id IS NULL
      AND current_steam_asset_id IS NULL
      AND status != 'SETTLED'
      AND notes LIKE '由 % 租单自动创建，待同步买单或补录成本'
      AND NOT EXISTS (
        SELECT 1 FROM trade_orders t
        WHERE t.asset_id = assets.id AND t.match_confidence != 'IGNORED'
      )
      AND NOT EXISTS (
        SELECT 1 FROM rental_orders r
        WHERE r.asset_id = assets.id AND r.match_confidence = 'MANUAL'
      )
  `);
  if (orphans.length === 0) return;

  runInSyncTransaction(() => {
    for (const orphan of orphans) {
      const linkedRentals = sqliteDb.getAllSync<{ id: string }>(
        `SELECT id FROM rental_orders WHERE asset_id = ?`,
        [orphan.id],
      );
      for (const r of linkedRentals) {
        sqliteDb.runSync(
          `DELETE FROM cashflow_ledger WHERE ref_order_type = 'RENTAL' AND ref_order_id = ?`,
          [r.id],
        );
      }
      sqliteDb.runSync(
        `DELETE FROM cashflow_ledger WHERE asset_id = ?`,
        [orphan.id],
      );
      sqliteDb.runSync(
        `UPDATE rental_orders SET asset_id = NULL, match_confidence = 'PENDING_CONFIRM', updated_at = ? WHERE asset_id = ?`,
        [nowSec, orphan.id],
      );
      unbindIgnoredOrdersFromAssetInTx(orphan.id);
      sqliteDb.runSync(`DELETE FROM assets WHERE id = ?`, [orphan.id]);
    }
  });
}

function backfillActiveAssetFingerprintsInTx(nowSec: number): void {
  const sqliteDb = getSqliteDb();
  const rows = sqliteDb.getAllSync<{
    id: string;
    canonical_id: string;
    paint_wear_raw: string | null;
    paint_wear: number | null;
    paint_seed: number | null;
  }>(
    `SELECT id, canonical_id, paint_wear_raw, paint_wear, paint_seed
     FROM assets
     WHERE status != 'SETTLED'
       AND fingerprint_hash IS NULL
       AND paint_seed IS NOT NULL
       AND (paint_wear_raw IS NOT NULL OR paint_wear IS NOT NULL)`,
  );
  for (const row of rows) {
    const wear = sanitizePaintWear(row.paint_wear_raw ?? row.paint_wear);
    const seed = sanitizePaintSeed(row.paint_seed, wear.num);
    if (seed === null || !wear.raw || !hasHighPrecisionFingerprintTraits(seed, wear.raw, 10)) {
      continue;
    }
    const candidate = computeFingerprintHash(row.canonical_id, seed, wear.raw);
    const safeFp = resolveSafeFingerprintHash(candidate, row.id);
    if (safeFp) {
      sqliteDb.runSync(
        `UPDATE assets SET fingerprint_hash = ?, updated_at = ? WHERE id = ?`,
        [safeFp, nowSec, row.id],
      );
    }
  }
}

function hasExplicitUuypRentalFeeInPayload(rawPayloadJson: string | null): boolean {
  if (!rawPayloadJson) return false;
  try {
    const raw = JSON.parse(rawPayloadJson) as Record<string, unknown>;
    if (!raw || typeof raw !== 'object') return false;
    const hasVal = (v: unknown) =>
      v !== undefined && v !== null && String(v).trim() !== '' && Number(v) > 0;
    return (
      hasVal(raw.platformFee) ||
      hasVal(raw.serviceFee) ||
      hasVal(raw.fee) ||
      hasVal(raw.commission) ||
      hasVal(raw.netRent) ||
      hasVal(raw.actualIncome) ||
      hasVal(raw.income)
    );
  } catch {
    return false;
  }
}

/**
 * Idempotent one-time v1.0.1 upgrade self-heal for v1.0.0 user databases:
 * 1. Close still-ACTIVE/RETURNING rentals attached to already-SETTLED assets.
 * 2. Backfill missing fingerprint_hash on active re-bought skins now that v6 uses a partial unique index.
 * 3. Recalculate unlocked UUYP rentals that were previously stamped with hardcoded 10% fees.
 * 4. Clear stale UUYP completed-feed sync flags so truncated page-1 histories can backfill on next sync.
 */
function runV101SelfHealOnce(nowSec: number): void {
  if (loadAppSetting('self_heal_v101_done') === 'true') {
    return;
  }

  runInSyncTransaction(() => {
    const sqliteDb = getSqliteDb();

    // 1. Close active rentals lingering on settled assets
    const settledWithActiveRentals = sqliteDb.getAllSync<{
      id: string;
      settled_time: number | null;
    }>(
      `SELECT DISTINCT a.id, a.settled_time
       FROM assets a
       INNER JOIN rental_orders r ON r.asset_id = a.id
       WHERE a.status = 'SETTLED'
         AND r.status IN ('ACTIVE', 'RETURNING')`,
    );
    for (const row of settledWithActiveRentals) {
      closeActiveRentalsOnSettlementInTx(
        row.id,
        row.settled_time ?? nowSec,
        nowSec,
      );
    }

    // 2. Backfill active asset fingerprints
    backfillActiveAssetFingerprintsInTx(nowSec);

    // 3. Recalculate unlocked legacy UUYP synced rentals that suffered from hardcoded 10% fee
    const feeConfig = parseSettingJson<FeeConfig>(
      loadAppSetting('fee_config') ?? undefined,
      DEFAULT_FEE_CONFIG,
    );
    const uuypRate = getRentalFeeRateForPlatform(feeConfig, 'UUYP');
    const lockedRentalIds = getLockedRentalFeeIds();
    const uuypRentals = sqliteDb.getAllSync<{
      id: string;
      asset_id: string | null;
      match_confidence: string;
      lease_days: number;
      gross_rent_cents: number;
      platform_fee_cents: number;
      compensation_cents: number;
      start_time: number;
      expected_end_time: number;
      actual_return_time: number | null;
      raw_payload_json: string | null;
    }>(
      `SELECT id, asset_id, match_confidence, lease_days, gross_rent_cents,
              platform_fee_cents, compensation_cents, start_time, expected_end_time,
              actual_return_time, raw_payload_json
       FROM rental_orders
       WHERE platform = 'UUYP'
         AND match_confidence NOT IN ('MANUAL', 'IGNORED')
         AND gross_rent_cents > 0`,
    );

    for (const r of uuypRentals) {
      if (lockedRentalIds.has(r.id)) continue;
      if (hasExplicitUuypRentalFeeInPayload(r.raw_payload_json)) continue;
      const legacy10PctFee = Math.round(r.gross_rent_cents * 0.1);
      if (r.platform_fee_cents !== legacy10PctFee) continue;
      const nextFee = Math.round(r.gross_rent_cents * uuypRate);
      if (nextFee === r.platform_fee_cents) continue;
      const nextNet = Math.max(0, r.gross_rent_cents - nextFee);
      sqliteDb.runSync(
        `UPDATE rental_orders
         SET platform_fee_cents = ?, net_rent_cents = ?, updated_at = ?
         WHERE id = ?`,
        [nextFee, nextNet, nowSec, r.id],
      );
      syncRentalCashflowInTx({
        rentalId: r.id,
        assetId: r.asset_id,
        matchConfidence: r.match_confidence,
        netRentCents: nextNet,
        compensationCents: r.compensation_cents,
        flowTime: Math.min(r.actual_return_time ?? r.start_time, nowSec),
        compFlowTime: Math.min(r.actual_return_time ?? r.expected_end_time, nowSec),
        rentNotes: `UUYP 租金 (${r.lease_days}天)`,
        nowSec,
      });
    }

    // 4. Reset potentially truncated UUYP completed-feed flags so next sync can pull pages 2..N
    const rawProgress = loadAppSetting('order_sync_progress_v1');
    if (rawProgress) {
      const progress = parseSettingJson<Record<string, unknown>>(rawProgress, {});
      let progressMutated = false;
      for (const [k, v] of Object.entries(progress)) {
        if (k.startsWith('UUYP:') && v && typeof v === 'object') {
          const rec = v as Record<string, unknown>;
          if (rec.completedAt !== undefined) {
            delete rec.completedAt;
            progressMutated = true;
          }
        }
      }
      if (progressMutated) {
        saveAppSetting('order_sync_progress_v1', JSON.stringify(progress));
      }
    }

    saveAppSetting('self_heal_v101_done', 'true');
  });
}

export function repairLegacySettlements(nowSec = Math.floor(Date.now() / 1000)): void {
  ensureDatabaseInitialized();
  repairPollutedEcoRecords(nowSec);
  repairRejectedBuyOrders(nowSec);
  repairRentalOnlyFalseSettlements(nowSec);
  reconcileLedger(nowSec);
  cleanupLegacyRentalOrphans(nowSec);
  runV101SelfHealOnce(nowSec);
  const db = getDb();
  const cancelled = db.select().from(tradeOrders).where(and(
    ne(tradeOrders.direction, 'BUY'), ne(tradeOrders.matchConfidence, 'IGNORED'))).all()
    .filter((order) => isRejectedPlatformTradePayload(order.platform, order.rawPayloadJson));
  const synthetic = db.all<{ id: string }>(sql`
    SELECT a.id FROM assets a WHERE a.id LIKE 'asset-hist-%' AND a.status = 'SETTLED'
    AND a.settled_type = 'SOLD' AND a.settled_net_cents = 0 AND a.notes = '历史已售出自动归档'
    AND NOT EXISTS (SELECT 1 FROM trade_orders t WHERE t.asset_id = a.id AND t.direction != 'BUY')
  `);
  if (!cancelled.length && !synthetic.length) {
    saveAppSetting('boot_repair_v101_done', 'true');
    return;
  }

  runInSyncTransaction(() => {
    const affected = new Set(synthetic.map((asset) => asset.id));
    for (const order of cancelled) {
      ignoreSale(order.id);
      if (order.assetId) affected.add(order.assetId);
    }
    for (const id of affected) repairPositionAfterSaleRemoval(id, nowSec);
  });
  saveAppSetting('boot_repair_v101_done', 'true');
}

/**
 * Cold-start fast path for `usePortfolioStore.initialize()`:
 * - On first boot after upgrading from v1.0.0 (or after backup restore / DB reset),
 *   runs full `repairLegacySettlements(nowSec)` synchronously before first paint.
 * - On subsequent normal cold starts, checks via O(1) indexed LIMIT 1 probes
 *   whether any pending orders or unlinked orphans exist before running `reconcileLedger`.
 */
export function repairLegacySettlementsOnBoot(
  nowSec = Math.floor(Date.now() / 1000),
): void {
  ensureDatabaseInitialized();
  if (
    loadAppSetting('boot_repair_v101_done') !== 'true' ||
    loadAppSetting('self_heal_v101_done') !== 'true'
  ) {
    repairLegacySettlements(nowSec);
    return;
  }

  const sqliteDb = getSqliteDb();
  const hasPendingWork = Boolean(
    sqliteDb.getFirstSync<{ hit: number }>(
      `SELECT 1 AS hit FROM trade_orders WHERE match_confidence = 'PENDING_CONFIRM' LIMIT 1`,
    ) ||
      sqliteDb.getFirstSync<{ hit: number }>(
        `SELECT 1 AS hit FROM rental_orders WHERE match_confidence = 'PENDING_CONFIRM' LIMIT 1`,
      ),
  );
  if (hasPendingWork) {
    reconcileLedger(nowSec);
  }
}
