import {
  UnifiedRentalOrderDTO,
  UnifiedTradeOrderDTO,
} from '@/adapters/platforms/types';
import {
  claimLegacySyncOrder,
  findOrCreateDictionaryForSync,
  getIgnoredExternalOrderKeys,
  getLockedRentalFeeIds,
  loadFullPortfolioState,
} from '@/db/repositories/portfolioRepo';
import { sanitizePaintSeed, sanitizePaintWear } from '@/engine/fingerprint';
import { compatibleItemNames } from '@/engine/itemIdentity';
import {
  inferExterior,
  inferWeaponType,
  slugifyCanonicalId,
} from '@/engine/itemTaxonomy';
import {
  primarySyncAccountId,
  syncOrderKey,
  type OrderSyncCategory,
  type OrderSyncCursors,
} from '@/engine/orderSyncIdentity';
import { parseStoredRentalTraits } from '@/engine/storedRental';
import { parseStoredBuy, parseStoredSale } from '@/engine/storedSale';
import type { PlatformSyncBatch } from '@/engine/syncIngestor';
import {
  AssetRecord,
  FeeConfig,
  RentalOrderRecord,
  TradeOrderRecord,
  TradingPlatformCode,
} from '@/types/domain';

export interface SyncIngestionCounters {
  buysImported: number;
  sellsImported: number;
  positionsClosed: number;
  rentalsImported: number;
  rentalsUpdated: number;
  orphansBackfilled: number;
  orphansCreated: number;
  pendingConfirmCount: number;
}

export function resolveDictionaryId(
  platform: TradingPlatformCode,
  marketHashName: string,
  cnName?: string,
  platformGoodsId?: string,
): string {
  const hashName = marketHashName.trim() || cnName?.trim() || 'Unknown Skin';
  return findOrCreateDictionaryForSync({
    marketHashName: hashName,
    cnName: cnName?.trim() || hashName,
    buffGoodsId: platform === 'BUFF' ? platformGoodsId : undefined,
    uuypTemplateId: platform === 'UUYP' ? platformGoodsId : undefined,
    c5ItemId: platform === 'C5' ? platformGoodsId : undefined,
    ecoItemId: platform === 'ECO' ? platformGoodsId : undefined,
    weaponType: inferWeaponType(hashName),
    exterior: inferExterior(hashName),
    canonicalIdFallback: slugifyCanonicalId(hashName),
  });
}

function buildRentalsByAssetMap(
  rentals: RentalOrderRecord[],
): Record<string, RentalOrderRecord[]> {
  const map: Record<string, RentalOrderRecord[]> = {};
  for (const r of rentals) {
    if (!r.assetId) continue;
    if (!map[r.assetId]) map[r.assetId] = [];
    map[r.assetId].push(r);
  }
  return map;
}

export function storedTradeKey(t: TradeOrderRecord): string {
  const category = t.direction === 'BUY' ? 'BUY' : 'SELL';
  return syncOrderKey(t.platform, t.syncAccountId ?? null, category, t.externalOrderId);
}

export interface SyncIngestionContext {
  readonly batchPlatform: TradingPlatformCode;
  readonly nowSec: number;
  readonly initialTradeOrders: TradeOrderRecord[];
  readonly assetsList: AssetRecord[];
  readonly rentalsByAsset: Record<string, RentalOrderRecord[]>;
  readonly trades: Map<string, TradeOrderRecord>;
  readonly newTradeKeys: Set<string>;
  readonly existingRentalByKey: Map<string, RentalOrderRecord>;
  readonly touchedRentalAssetIds: Set<string>;
  readonly feeConfig: FeeConfig;
  readonly lockedRentalFees: Set<string>;
  readonly itemNames: Map<string, { marketHashName: string; cnName: string }>;
  readonly seen: OrderSyncCursors;
  readonly counters: SyncIngestionCounters;
  getLatestOrderTime: () => number | null;
  accountOf: (platform: TradingPlatformCode) => string;
  trackTime: (
    platform: TradingPlatformCode,
    category: OrderSyncCategory,
    ...times: (number | null | undefined)[]
  ) => void;
  isIgnored: (key: string, platform: TradingPlatformCode, externalId: string) => boolean;
  findIncomingOrder: <T extends TradeOrderRecord | RentalOrderRecord>(
    orders: Map<string, T>,
    key: string,
    accountId: string,
    category: OrderSyncCategory,
    externalId: string,
    incoming: UnifiedTradeOrderDTO | UnifiedRentalOrderDTO,
  ) => T | undefined;
  recordLinkedIds: (
    assetId: string,
    order: UnifiedTradeOrderDTO | UnifiedRentalOrderDTO,
  ) => void;
  buildMatchBase: (
    order: UnifiedTradeOrderDTO | UnifiedRentalOrderDTO,
    canonicalId: string,
  ) => {
    canonicalId: string;
    marketHashName: string;
    steamAssetIds: (string | null | undefined)[];
    linkedSteamAssetIds: (assetId: string) => ReadonlySet<string>;
    compatibleCanonicalId: (id: string) => boolean;
  };
}

export function createSyncIngestionContext(
  batch: PlatformSyncBatch,
  nowSec: number,
  batchAccount: string,
): SyncIngestionContext {
  const initialState = loadFullPortfolioState();
  const assetsList = [...initialState.assets];
  const itemNames = new Map<string, { marketHashName: string; cnName: string }>(
    initialState.dictionary.map((item) => [item.canonicalId, item]),
  );
  const saleEvidenceByAsset = new Map<string, UnifiedTradeOrderDTO>();

  if (batch.buyOrders.length > 0) {
    const assetsToBackfill = new Map(
      assetsList
        .filter((asset) => asset.status === 'SETTLED' && asset.costSource === 'UNLINKED')
        .map((asset) => [asset.id, asset]),
    );
    for (const order of initialState.tradeOrders) {
      const asset = order.assetId && assetsToBackfill.get(order.assetId);
      if (!asset || order.direction === 'BUY' || order.matchConfidence === 'IGNORED') continue;
      const sale = parseStoredSale(order, itemNames.get(order.canonicalId));
      if (!sale) continue;
      saleEvidenceByAsset.set(asset.id, sale);
      const wear = sanitizePaintWear(sale.paintWearRaw);
      asset.paintWearRaw ??= wear.raw;
      asset.paintWear ??= wear.num;
      asset.paintSeed ??= sanitizePaintSeed(sale.paintSeed, wear.num);
    }
  }
  const rentalsByAsset = buildRentalsByAssetMap(initialState.rentalOrders);
  const purchasesByAsset = new Map(
    initialState.tradeOrders
      .filter((order) => order.assetId && order.direction === 'BUY')
      .map((order) => [order.assetId, order]),
  );
  const linkedIds = new Map<string, Set<string>>();

  const addIds = (
    ids: Set<string>,
    order: { steamAssetId?: string | null; originalSteamAssetId?: string | null },
  ) => {
    if (order.steamAssetId) ids.add(order.steamAssetId);
    if (order.originalSteamAssetId) ids.add(order.originalSteamAssetId);
  };

  const getLinkedIds = (assetId: string): ReadonlySet<string> => {
    const cached = linkedIds.get(assetId);
    if (cached) return cached;
    const ids = new Set<string>();
    const purchase = purchasesByAsset.get(assetId);
    const sale = saleEvidenceByAsset.get(assetId);
    if (sale) addIds(ids, sale);
    if (purchase) {
      const parsedBuy = parseStoredBuy(purchase, itemNames.get(purchase.canonicalId));
      if (parsedBuy) addIds(ids, parsedBuy);
    }
    for (const rental of rentalsByAsset[assetId] ?? []) {
      const traits = parseStoredRentalTraits(rental);
      if (traits) addIds(ids, traits);
    }
    linkedIds.set(assetId, ids);
    return ids;
  };

  const recordLinkedIds = (
    assetId: string,
    order: UnifiedTradeOrderDTO | UnifiedRentalOrderDTO,
  ) => {
    if (!order.steamAssetId && !order.originalSteamAssetId) return;
    const set = linkedIds.get(assetId) ?? (getLinkedIds(assetId) as Set<string>);
    addIds(set, order);
  };

  const trades = new Map(
    initialState.tradeOrders.map((t) => [storedTradeKey(t), t]),
  );
  const existingRentalByKey = new Map(
    initialState.rentalOrders.map((r) => [
      syncOrderKey(r.platform, r.syncAccountId ?? null, 'RENTAL', r.externalLeaseId),
      r,
    ]),
  );
  const ignoredOrderKeys = getIgnoredExternalOrderKeys();
  const seen: OrderSyncCursors = {};
  let latestOrderTime: number | null = null;

  const accountOf = (platform: TradingPlatformCode) =>
    platform === batch.platform ? batchAccount : primarySyncAccountId(platform);

  const trackTime = (
    platform: TradingPlatformCode,
    category: OrderSyncCategory,
    ...times: (number | null | undefined)[]
  ) => {
    if (platform !== batch.platform) return;
    for (const t of times) {
      if (typeof t !== 'number' || !Number.isSafeInteger(t) || t <= 0 || t > nowSec) continue;
      seen[category] = Math.max(seen[category] ?? 0, t);
      latestOrderTime = Math.max(latestOrderTime ?? 0, t);
    }
  };

  const isIgnored = (key: string, platform: TradingPlatformCode, id: string) =>
    ignoredOrderKeys.has(key) || ignoredOrderKeys.has(`${platform}:${id}`);

  const findIncomingOrder = <T extends TradeOrderRecord | RentalOrderRecord>(
    orders: Map<string, T>,
    key: string,
    accountId: string,
    category: OrderSyncCategory,
    externalId: string,
    incoming: UnifiedTradeOrderDTO | UnifiedRentalOrderDTO,
  ): T | undefined => {
    const existing = orders.get(key);
    if (existing) return existing;
    const legacyKey = syncOrderKey(incoming.platform, null, category, externalId);
    const legacy = orders.get(legacyKey);
    if (!legacy) return undefined;
    const previous = itemNames.get(legacy.canonicalId);
    const timeMatches =
      'startTime' in legacy && 'startTime' in incoming
        ? legacy.startTime === incoming.startTime
        : 'tradeTime' in legacy && 'tradeTime' in incoming && legacy.tradeTime === incoming.tradeTime;
    const samePayload =
      incoming.rawPayloadJson.length > 2 && incoming.rawPayloadJson === legacy.rawPayloadJson;
    if (
      !samePayload &&
      (!timeMatches ||
        !previous ||
        !compatibleItemNames(previous, {
          marketHashName: incoming.marketHashName,
          cnName: incoming.cnName ?? incoming.marketHashName,
        }))
    ) {
      return undefined;
    }

    claimLegacySyncOrder(category === 'RENTAL' ? 'RENTAL' : 'TRADE', legacy.id, accountId);
    legacy.syncAccountId = accountId;
    orders.delete(legacyKey);
    orders.set(key, legacy);
    return legacy;
  };

  const buildMatchBase = (
    order: UnifiedTradeOrderDTO | UnifiedRentalOrderDTO,
    canonicalId: string,
  ) => {
    const names = {
      marketHashName: order.marketHashName,
      cnName: order.cnName ?? order.marketHashName,
    };
    if (!itemNames.has(canonicalId)) itemNames.set(canonicalId, names);
    return {
      canonicalId,
      marketHashName: names.marketHashName,
      steamAssetIds: [order.steamAssetId, order.originalSteamAssetId],
      linkedSteamAssetIds: getLinkedIds,
      compatibleCanonicalId: (id: string) => {
        const candidate = itemNames.get(id);
        return candidate !== undefined && compatibleItemNames(names, candidate);
      },
    };
  };

  return {
    batchPlatform: batch.platform,
    nowSec,
    initialTradeOrders: initialState.tradeOrders,
    assetsList,
    rentalsByAsset,
    trades,
    newTradeKeys: new Set<string>(),
    existingRentalByKey,
    touchedRentalAssetIds: new Set<string>(),
    feeConfig: initialState.feeConfig,
    lockedRentalFees: batch.rentalOrders.length > 0 ? getLockedRentalFeeIds() : new Set<string>(),
    itemNames,
    seen,
    counters: {
      buysImported: 0,
      sellsImported: 0,
      positionsClosed: 0,
      rentalsImported: 0,
      rentalsUpdated: 0,
      orphansBackfilled: 0,
      orphansCreated: 0,
      pendingConfirmCount: 0,
    },
    getLatestOrderTime: () => latestOrderTime,
    accountOf,
    trackTime,
    isIgnored,
    findIncomingOrder,
    recordLinkedIds,
    buildMatchBase,
  };
}
