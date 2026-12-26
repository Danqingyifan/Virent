import { and, eq, isNull } from 'drizzle-orm';
import { ensureDatabaseInitialized, getDb } from '@/db/client';
import {
  appSettings,
  assets,
  cashflowLedger,
  itemDictionary,
  rentalOrders,
  tradeOrders,
} from '@/db/schema';
import { parseAttachedStickers, type PlatformCode } from '@/types/domain';
import type { FullPortfolioSnapshot } from '@/db/repositories/settingsAndWalletRepo';
import {
  getLockedRentalFeeIds,
  getLockedTradeFeeIds,
  isTradingPlatform,
  parseSettingJson,
  resolveSafeFingerprintHash,
  runInSyncTransaction,
  saveAppSetting,
} from '@/db/repositories/repoShared';

/**
 * Persistent set of dismissed external order keys (`PLATFORM:externalId`)
 * so dismissed non-investment orders (e.g. weekly drop cases) never re-enter
 * the pending confirmation queue on future syncs.
 */
export function getIgnoredExternalOrderKeys(): Set<string> {
  ensureDatabaseInitialized();
  const db = getDb();
  const row = db
    .select()
    .from(appSettings)
    .where(eq(appSettings.key, 'ignored_external_order_keys'))
    .get();
  return new Set(parseSettingJson<string[]>(row?.value, []));
}

export interface IgnoredEntryRecord {
  key: string;
  kind: 'ASSET' | 'ORDER' | 'STEAM';
  platform: PlatformCode | null;
  category: 'ASSET' | 'BUY' | 'SELL' | 'RENTAL' | 'STEAM';
  externalId: string;
  canonicalId?: string | null;
  itemName: string | null;
  amountCents: number | null;
  reason: string | null;
  ignoredAt: number;
  hasSnapshot?: boolean;
  linkedTradeCount?: number;
  linkedRentalCount?: number;
}

export interface DeletedAssetSnapshot {
  snapshotId: string;
  asset: typeof assets.$inferSelect;
  dictionaryEntry?: typeof itemDictionary.$inferSelect | null;
  tradeOrders: (typeof tradeOrders.$inferSelect)[];
  rentalOrders: (typeof rentalOrders.$inferSelect)[];
  cashflows: (typeof cashflowLedger.$inferSelect)[];
  lockedTradeIds: string[];
  lockedRentalIds: string[];
  ignoredSteamAssetId: string | null;
  ignoredOrderKeys: string[];
  itemName: string | null;
  reason: string;
  ignoredAt: number;
}

const IGNORED_ENTRIES_META_KEY = 'ignored_entries_meta';
const DELETED_ASSET_SNAPSHOTS_KEY = 'deleted_asset_snapshots_json';

function getDeletedAssetSnapshotsMap(): Record<string, DeletedAssetSnapshot> {
  ensureDatabaseInitialized();
  const row = getDb()
    .select()
    .from(appSettings)
    .where(eq(appSettings.key, DELETED_ASSET_SNAPSHOTS_KEY))
    .get();
  return parseSettingJson<Record<string, DeletedAssetSnapshot>>(row?.value, {});
}

export function saveDeletedAssetSnapshot(snapshot: DeletedAssetSnapshot): void {
  saveDeletedAssetSnapshotsBatch([snapshot]);
}

export function saveDeletedAssetSnapshotsBatch(
  snapshots: DeletedAssetSnapshot[],
): void {
  if (snapshots.length === 0) return;
  const map = getDeletedAssetSnapshotsMap();
  for (const snapshot of snapshots) {
    map[snapshot.snapshotId] = snapshot;
  }
  saveAppSetting(DELETED_ASSET_SNAPSHOTS_KEY, JSON.stringify(map));
}

function getIgnoredEntriesMeta(): Record<string, IgnoredEntryRecord> {
  ensureDatabaseInitialized();
  const row = getDb()
    .select()
    .from(appSettings)
    .where(eq(appSettings.key, IGNORED_ENTRIES_META_KEY))
    .get();
  return parseSettingJson<Record<string, IgnoredEntryRecord>>(row?.value, {});
}

export function saveIgnoredEntryMeta(entries: IgnoredEntryRecord[]): void {
  if (entries.length === 0) return;
  const meta = getIgnoredEntriesMeta();
  let changed = false;
  for (const entry of entries) {
    if (!entry.key) continue;
    meta[entry.key] = entry;
    changed = true;
  }
  if (changed) {
    saveAppSetting(IGNORED_ENTRIES_META_KEY, JSON.stringify(meta));
  }
}

function parseIgnoredOrderKey(key: string): {
  platform: PlatformCode | null;
  accountId: string | null;
  category: 'BUY' | 'SELL' | 'RENTAL' | null;
  externalId: string;
} {
  const trimmed = key.trim();
  if (trimmed.startsWith('[')) {
    try {
      const arr = JSON.parse(trimmed) as unknown;
      if (
        Array.isArray(arr) &&
        arr.length >= 4 &&
        typeof arr[0] === 'string' &&
        typeof arr[3] === 'string'
      ) {
        const category =
          arr[2] === 'BUY' || arr[2] === 'SELL' || arr[2] === 'RENTAL'
            ? arr[2]
            : null;
        return {
          platform: isTradingPlatform(arr[0]) ? arr[0] : null,
          accountId: typeof arr[1] === 'string' && arr[1].trim() ? arr[1].trim() : null,
          category,
          externalId: arr[3],
        };
      }
    } catch {
      // Fall through to legacy colon-delimited parser
    }
  }
  const parts = key.split(':');
  if (parts.length >= 4 && (parts[2] === 'BUY' || parts[2] === 'SELL' || parts[2] === 'RENTAL')) {
    return {
      platform: isTradingPlatform(parts[0]) ? parts[0] : null,
      accountId: parts[1].trim() || null,
      category: parts[2],
      externalId: parts.slice(3).join(':'),
    };
  }
  if (parts.length >= 2) {
    return {
      platform: isTradingPlatform(parts[0]) ? parts[0] : null,
      accountId: null,
      category: null,
      externalId: parts.slice(1).join(':'),
    };
  }
  return { platform: null, accountId: null, category: null, externalId: key };
}

export function addIgnoredExternalOrderKeys(
  keys: string[],
  metaEntries?: IgnoredEntryRecord[],
): void {
  if (keys.length === 0 && (!metaEntries || metaEntries.length === 0)) return;
  const set = getIgnoredExternalOrderKeys();
  let changed = false;
  for (const k of keys) {
    if (k && !set.has(k)) {
      set.add(k);
      changed = true;
    }
  }
  if (changed) {
    saveAppSetting('ignored_external_order_keys', JSON.stringify(Array.from(set)));
  }
  if (metaEntries && metaEntries.length > 0) {
    saveIgnoredEntryMeta(metaEntries);
  }
}

export function getIgnoredRecycleBinEntries(
  preloadedSnapshot?: FullPortfolioSnapshot,
): IgnoredEntryRecord[] {
  if (!preloadedSnapshot) {
    ensureDatabaseInitialized();
  }
  const sm = preloadedSnapshot?.settingsMap;
  const orderKeys = sm
    ? Array.from(new Set(parseSettingJson<string[]>(sm.get('ignored_external_order_keys'), [])))
    : Array.from(getIgnoredExternalOrderKeys());
  const steamIds = sm
    ? Array.from(new Set(parseSettingJson<string[]>(sm.get('ignored_steam_asset_ids'), [])))
    : Array.from(getIgnoredSteamAssetIds());
  const metaMap = sm
    ? parseSettingJson<Record<string, IgnoredEntryRecord>>(sm.get(IGNORED_ENTRIES_META_KEY), {})
    : getIgnoredEntriesMeta();
  const snapshots = Object.values(
    sm
      ? parseSettingJson<Record<string, DeletedAssetSnapshot>>(sm.get(DELETED_ASSET_SNAPSHOTS_KEY), {})
      : getDeletedAssetSnapshotsMap(),
  );

  const ownedSteamIds = new Set<string>();
  const assetStickerRows = preloadedSnapshot
    ? preloadedSnapshot.assets
    : getDb().select({ stickersJson: assets.stickersJson }).from(assets).all();
  for (const row of assetStickerRows) {
    if (!row.stickersJson) continue;
    for (const stk of parseAttachedStickers(row.stickersJson)) {
      if (stk.sourceSteamAssetId) ownedSteamIds.add(stk.sourceSteamAssetId);
    }
  }
  const ownedOrderKeys = new Set<string>();
  const ownedOrderDedupIds = new Set<string>();
  const assetEntries: IgnoredEntryRecord[] = [];
  for (const snap of snapshots) {
    if (snap.ignoredSteamAssetId) ownedSteamIds.add(snap.ignoredSteamAssetId);
    for (const k of snap.ignoredOrderKeys) ownedOrderKeys.add(k);
    for (const row of snap.tradeOrders) {
      if (row.externalOrderId) {
        ownedOrderDedupIds.add(`${row.platform}:${row.externalOrderId}`);
      }
    }
    for (const row of snap.rentalOrders) {
      if (row.externalLeaseId) {
        ownedOrderDedupIds.add(`${row.platform}:${row.externalLeaseId}`);
      }
    }
    assetEntries.push({
      key: snap.snapshotId,
      kind: 'ASSET',
      platform: (snap.asset.purchasePlatform as PlatformCode | null) ?? null,
      category: 'ASSET',
      externalId: snap.asset.id,
      canonicalId: snap.asset.canonicalId,
      itemName: snap.itemName,
      amountCents:
        snap.asset.purchaseCostCents > 0 ? snap.asset.purchaseCostCents : null,
      reason: snap.reason,
      ignoredAt: snap.ignoredAt,
      hasSnapshot: true,
      linkedTradeCount: snap.tradeOrders.length,
      linkedRentalCount: snap.rentalOrders.length,
    });
  }

  const groupedOrders = new Map<string, IgnoredEntryRecord>();
  for (const key of orderKeys) {
    if (ownedOrderKeys.has(key)) continue;
    const meta = metaMap[key];
    const parsed = parseIgnoredOrderKey(key);
    const effPlatform = meta ? (meta.platform ?? parsed.platform) : parsed.platform;
    const effExternalId =
      meta && !meta.externalId.startsWith('[') ? meta.externalId : parsed.externalId;
    const effCategory = meta
      ? meta.category === 'STEAM' || meta.category === 'ASSET'
        ? 'SELL'
        : meta.category
      : (parsed.category ?? 'SELL');
    const dedupId = `${effPlatform ?? 'UNKNOWN'}:${effExternalId}`;
    if (ownedOrderDedupIds.has(dedupId)) continue;
    const candidate: IgnoredEntryRecord = meta
      ? {
          ...meta,
          platform: effPlatform,
          category: effCategory,
          externalId: effExternalId,
        }
      : {
          key,
          kind: 'ORDER',
          platform: effPlatform,
          category: effCategory,
          externalId: effExternalId,
          itemName: null,
          amountCents: null,
          reason: null,
          ignoredAt: 0,
        };
    const prev = groupedOrders.get(dedupId);
    const prevHasExplicitCat = prev ? prev.category !== 'SELL' : false;
    const candHasExplicitCat = candidate.category !== 'SELL';
    if (
      !prev ||
      (!prev.itemName && Boolean(candidate.itemName)) ||
      (Boolean(prev.itemName) === Boolean(candidate.itemName) &&
        candidate.ignoredAt > prev.ignoredAt) ||
      (!prev.itemName &&
        !candidate.itemName &&
        candidate.ignoredAt === prev.ignoredAt &&
        candHasExplicitCat &&
        !prevHasExplicitCat)
    ) {
      groupedOrders.set(dedupId, candidate);
    }
  }

  const orderEntries = Array.from(groupedOrders.values());
  const needsEnrichment = orderEntries.some(
    (entry) => entry.itemName === null || entry.amountCents === null,
  );
  if (needsEnrichment) {
    const dictRows = preloadedSnapshot
      ? preloadedSnapshot.dictionary
      : getDb().select().from(itemDictionary).all();
    const dictNameMap = new Map<string, string>();
    for (const d of dictRows) {
      const label = d.cnName || d.marketHashName;
      if (label) dictNameMap.set(d.canonicalId, label);
    }

    const ignoredTrades = preloadedSnapshot
      ? preloadedSnapshot.tradeOrders.filter((row) => row.matchConfidence === 'IGNORED')
      : getDb()
          .select()
          .from(tradeOrders)
          .where(eq(tradeOrders.matchConfidence, 'IGNORED'))
          .all();
    const tradeByKey = new Map<
      string,
      {
        canonicalId: string | null;
        itemName: string | null;
        amountCents: number;
        category: 'BUY' | 'SELL';
      }
    >();
    for (const row of ignoredTrades) {
      tradeByKey.set(`${row.platform}:${row.externalOrderId}`, {
        canonicalId: row.canonicalId ?? null,
        itemName: dictNameMap.get(row.canonicalId) ?? null,
        amountCents: row.netAmountCents || row.grossAmountCents,
        category: row.direction === 'BUY' ? 'BUY' : 'SELL',
      });
    }

    const ignoredRentals = preloadedSnapshot
      ? preloadedSnapshot.rentalOrders.filter((row) => row.matchConfidence === 'IGNORED')
      : getDb()
          .select()
          .from(rentalOrders)
          .where(eq(rentalOrders.matchConfidence, 'IGNORED'))
          .all();
    const rentalByKey = new Map<
      string,
      {
        canonicalId: string | null;
        itemName: string | null;
        amountCents: number;
        category: 'RENTAL';
      }
    >();
    for (const row of ignoredRentals) {
      rentalByKey.set(`${row.platform}:${row.externalLeaseId}`, {
        canonicalId: row.canonicalId ?? null,
        itemName: dictNameMap.get(row.canonicalId) ?? null,
        amountCents: row.netRentCents || row.grossRentCents,
        category: 'RENTAL',
      });
    }

    for (const entry of orderEntries) {
      if (
        entry.itemName !== null &&
        entry.amountCents !== null &&
        entry.canonicalId
      ) {
        continue;
      }
      if (!entry.platform) continue;
      const lookupKey = `${entry.platform}:${entry.externalId}`;
      const match =
        (entry.category === 'RENTAL'
          ? rentalByKey.get(lookupKey)
          : tradeByKey.get(lookupKey)) ??
        tradeByKey.get(lookupKey) ??
        rentalByKey.get(lookupKey);
      if (!match) continue;
      if (!entry.canonicalId && match.canonicalId) {
        entry.canonicalId = match.canonicalId;
      }
      if (entry.itemName === null && match.itemName) {
        entry.itemName = match.itemName;
      }
      if (entry.amountCents === null) {
        entry.amountCents = match.amountCents;
      }
      if (!metaMap[entry.key]) {
        entry.category = match.category;
      }
    }
  }

  const out: IgnoredEntryRecord[] = [...assetEntries, ...orderEntries];
  for (const steamId of steamIds) {
    if (ownedSteamIds.has(steamId)) continue;
    const key = `steam:${steamId}`;
    out.push(
      metaMap[key] ?? {
        key,
        kind: 'STEAM',
        platform: 'STEAM',
        category: 'STEAM',
        externalId: steamId,
        itemName: null,
        amountCents: null,
        reason: null,
        ignoredAt: 0,
      },
    );
  }

  return out.sort((a, b) => b.ignoredAt - a.ignoredAt);
}

export function restoreIgnoredRecycleBinEntry(
  entry: Pick<IgnoredEntryRecord, 'kind' | 'key' | 'platform' | 'externalId'>,
): void {
  batchRestoreIgnoredRecycleBinEntries([entry]);
}

export function batchRestoreIgnoredRecycleBinEntries(
  entries: Pick<IgnoredEntryRecord, 'kind' | 'key' | 'platform' | 'externalId'>[],
): number {
  if (entries.length === 0) return 0;
  ensureDatabaseInitialized();
  const db = getDb();
  let restoredCount = 0;

  runInSyncTransaction(() => {
    const steamSet = getIgnoredSteamAssetIds();
    const orderKeys = getIgnoredExternalOrderKeys();
    const meta = getIgnoredEntriesMeta();
    const snapshotsMap = getDeletedAssetSnapshotsMap();
    const lockedTradeSet = getLockedTradeFeeIds();
    const lockedRentalSet = getLockedRentalFeeIds();
    let steamChanged = false;
    let ordersChanged = false;
    let metaChanged = false;
    let snapshotsChanged = false;
    let lockedTradesChanged = false;
    let lockedRentalsChanged = false;

    const orderEntriesToDelete: {
      platform: string;
      accountId: string | null;
      category: 'BUY' | 'SELL' | 'RENTAL' | null;
      externalId: string;
    }[] = [];
    const seenKeys = new Set<string>();
    const remainingOrderKeys = new Set(orderKeys);

    for (const entry of entries) {
      const dedupKey = `${entry.kind}:${entry.key}`;
      if (seenKeys.has(dedupKey)) continue;
      seenKeys.add(dedupKey);

      if (entry.kind === 'ASSET') {
        const snap = snapshotsMap[entry.key];
        if (!snap) continue;

        if (snap.ignoredSteamAssetId) {
          if (steamSet.delete(snap.ignoredSteamAssetId)) steamChanged = true;
          const steamMetaKey = `steam:${snap.ignoredSteamAssetId}`;
          if (steamMetaKey in meta) {
            delete meta[steamMetaKey];
            metaChanged = true;
          }
        }

        const ownedKeysSet = new Set(snap.ignoredOrderKeys);
        const ownedPairs: { platform: string; externalId: string }[] = [];
        for (const tRow of snap.tradeOrders) {
          if (tRow.externalOrderId) {
            ownedPairs.push({ platform: tRow.platform, externalId: tRow.externalOrderId });
          }
        }
        for (const rRow of snap.rentalOrders) {
          if (rRow.externalLeaseId) {
            ownedPairs.push({ platform: rRow.platform, externalId: rRow.externalLeaseId });
          }
        }

        for (const k of Array.from(remainingOrderKeys)) {
          const parsed = parseIgnoredOrderKey(k);
          const matchesOwned =
            ownedKeysSet.has(k) ||
            ownedPairs.some(
              (pair) =>
                pair.platform === parsed.platform &&
                pair.externalId === parsed.externalId,
            );
          if (matchesOwned) {
            remainingOrderKeys.delete(k);
            ordersChanged = true;
            if (k in meta) {
              delete meta[k];
              metaChanged = true;
            }
          }
        }

        let effectiveCanonicalId = snap.asset.canonicalId;
        if (snap.dictionaryEntry) {
          const existingByHash = db
            .select({ canonicalId: itemDictionary.canonicalId })
            .from(itemDictionary)
            .where(eq(itemDictionary.marketHashName, snap.dictionaryEntry.marketHashName))
            .get();
          if (existingByHash) {
            effectiveCanonicalId = existingByHash.canonicalId;
          } else {
            db.insert(itemDictionary)
              .values(snap.dictionaryEntry)
              .onConflictDoNothing()
              .run();
          }
        }

        for (const tRow of snap.tradeOrders) {
          if (!tRow.externalOrderId) continue;
          const dirCond = tRow.direction === 'BUY' ? eq(tradeOrders.direction, 'BUY') : undefined;
          const acctCond = tRow.syncAccountId
            ? eq(tradeOrders.syncAccountId, tRow.syncAccountId)
            : undefined;
          db.delete(tradeOrders)
            .where(
              and(
                eq(tradeOrders.matchConfidence, 'IGNORED'),
                eq(tradeOrders.platform, tRow.platform),
                eq(tradeOrders.externalOrderId, tRow.externalOrderId),
                ...(dirCond ? [dirCond] : []),
                ...(acctCond ? [acctCond] : []),
              ),
            )
            .run();
        }
        for (const rRow of snap.rentalOrders) {
          if (!rRow.externalLeaseId) continue;
          const acctCond = rRow.syncAccountId
            ? eq(rentalOrders.syncAccountId, rRow.syncAccountId)
            : undefined;
          db.delete(rentalOrders)
            .where(
              and(
                eq(rentalOrders.matchConfidence, 'IGNORED'),
                eq(rentalOrders.platform, rRow.platform),
                eq(rentalOrders.externalLeaseId, rRow.externalLeaseId),
                ...(acctCond ? [acctCond] : []),
              ),
            )
            .run();
        }

        const safeFingerprint =
          snap.asset.status === 'SETTLED'
            ? snap.asset.fingerprintHash
            : resolveSafeFingerprintHash(snap.asset.fingerprintHash, snap.asset.id);

        db.insert(assets)
          .values({
            ...snap.asset,
            canonicalId: effectiveCanonicalId,
            fingerprintHash: safeFingerprint,
            holdingPurpose: snap.asset.holdingPurpose ?? 'APPRECIATION',
          })
          .onConflictDoNothing()
          .run();

        for (const tRow of snap.tradeOrders) {
          db.insert(tradeOrders)
            .values({
              ...tRow,
              canonicalId:
                tRow.canonicalId === snap.asset.canonicalId
                  ? effectiveCanonicalId
                  : tRow.canonicalId,
            })
            .onConflictDoNothing()
            .run();
        }
        for (const rRow of snap.rentalOrders) {
          db.insert(rentalOrders)
            .values({
              ...rRow,
              canonicalId:
                rRow.canonicalId === snap.asset.canonicalId
                  ? effectiveCanonicalId
                  : rRow.canonicalId,
              isSubleased: rRow.isSubleased ?? 0,
              subleaseRewardCents: rRow.subleaseRewardCents ?? 0,
            })
            .onConflictDoNothing()
            .run();
        }
        for (const cfRow of snap.cashflows) {
          db.insert(cashflowLedger).values(cfRow).onConflictDoNothing().run();
        }

        for (const id of snap.lockedTradeIds) {
          if (!lockedTradeSet.has(id)) {
            lockedTradeSet.add(id);
            lockedTradesChanged = true;
          }
        }
        for (const id of snap.lockedRentalIds) {
          if (!lockedRentalSet.has(id)) {
            lockedRentalSet.add(id);
            lockedRentalsChanged = true;
          }
        }

        delete snapshotsMap[entry.key];
        snapshotsChanged = true;
        restoredCount += 1;
        continue;
      }

      if (entry.kind === 'STEAM') {
        const hadSteam = steamSet.delete(entry.externalId);
        if (hadSteam) steamChanged = true;
        const steamMetaKey = `steam:${entry.externalId}`;
        if (steamMetaKey in meta) {
          delete meta[steamMetaKey];
          metaChanged = true;
        }
        if (hadSteam || entry.externalId) restoredCount += 1;
        continue;
      }

      const parsedEntry = parseIgnoredOrderKey(entry.key);
      const effPlatform = entry.platform ?? parsedEntry.platform;
      const effExternalId = entry.externalId.startsWith('[')
        ? parsedEntry.externalId
        : entry.externalId;
      const effAccountId = parsedEntry.accountId;
      const effCategory = parsedEntry.category;
      const legacyKey = effPlatform ? `${effPlatform}:${effExternalId}` : '';
      let matchedOrderKey = false;
      for (const k of Array.from(remainingOrderKeys)) {
        const parsed = parseIgnoredOrderKey(k);
        const sameAccount =
          !effAccountId || !parsed.accountId || parsed.accountId === effAccountId;
        const sameCategory =
          !effCategory || !parsed.category || parsed.category === effCategory;
        const matches =
          k === entry.key ||
          (legacyKey !== '' && k === legacyKey) ||
          (effPlatform !== null &&
            parsed.platform === effPlatform &&
            parsed.externalId === effExternalId &&
            sameAccount &&
            sameCategory);
        if (matches) {
          remainingOrderKeys.delete(k);
          ordersChanged = true;
          matchedOrderKey = true;
          if (k in meta) {
            delete meta[k];
            metaChanged = true;
          }
        }
      }
      if (entry.key in meta) {
        delete meta[entry.key];
        metaChanged = true;
      }
      if (effPlatform) {
        orderEntriesToDelete.push({
          platform: effPlatform,
          accountId: effAccountId,
          category: effCategory,
          externalId: effExternalId,
        });
      }
      if (matchedOrderKey || effPlatform) restoredCount += 1;
    }

    if (steamChanged) {
      saveAppSetting('ignored_steam_asset_ids', JSON.stringify(Array.from(steamSet)));
    }
    if (ordersChanged) {
      saveAppSetting(
        'ignored_external_order_keys',
        JSON.stringify(Array.from(remainingOrderKeys)),
      );
    }
    if (metaChanged) {
      saveAppSetting(IGNORED_ENTRIES_META_KEY, JSON.stringify(meta));
    }
    if (snapshotsChanged) {
      saveAppSetting(DELETED_ASSET_SNAPSHOTS_KEY, JSON.stringify(snapshotsMap));
    }
    if (lockedTradesChanged) {
      saveAppSetting('fee_locked_trade_ids', JSON.stringify(Array.from(lockedTradeSet)));
    }
    if (lockedRentalsChanged) {
      saveAppSetting('fee_locked_rental_ids', JSON.stringify(Array.from(lockedRentalSet)));
    }

    for (const row of orderEntriesToDelete) {
      if (row.category !== 'RENTAL') {
        const tradeConds = [
          eq(tradeOrders.matchConfidence, 'IGNORED'),
          eq(tradeOrders.platform, row.platform),
          eq(tradeOrders.externalOrderId, row.externalId),
        ];
        if (row.accountId) {
          tradeConds.push(eq(tradeOrders.syncAccountId, row.accountId));
        }
        if (row.category === 'BUY') {
          tradeConds.push(eq(tradeOrders.direction, 'BUY'));
        }
        db.delete(tradeOrders)
          .where(and(...tradeConds))
          .run();
      }
      if (row.category === null || row.category === 'RENTAL') {
        const rentalConds = [
          eq(rentalOrders.matchConfidence, 'IGNORED'),
          eq(rentalOrders.platform, row.platform),
          eq(rentalOrders.externalLeaseId, row.externalId),
        ];
        if (row.accountId) {
          rentalConds.push(eq(rentalOrders.syncAccountId, row.accountId));
        }
        db.delete(rentalOrders)
          .where(and(...rentalConds))
          .run();
      }
    }
  });

  return restoredCount;
}

export function clearAllIgnoredRecycleBinEntries(): void {
  ensureDatabaseInitialized();
  const db = getDb();
  runInSyncTransaction(() => {
    saveAppSetting('ignored_external_order_keys', JSON.stringify([]));
    saveAppSetting('ignored_steam_asset_ids', JSON.stringify([]));
    saveAppSetting(IGNORED_ENTRIES_META_KEY, JSON.stringify({}));
    saveAppSetting(DELETED_ASSET_SNAPSHOTS_KEY, JSON.stringify({}));
    db.delete(tradeOrders)
      .where(
        and(eq(tradeOrders.matchConfidence, 'IGNORED'), isNull(tradeOrders.assetId)),
      )
      .run();
    db.delete(rentalOrders)
      .where(
        and(eq(rentalOrders.matchConfidence, 'IGNORED'), isNull(rentalOrders.assetId)),
      )
      .run();
  });
}

export function getIgnoredSteamAssetIds(): Set<string> {
  ensureDatabaseInitialized();
  const db = getDb();
  const row = db
    .select()
    .from(appSettings)
    .where(eq(appSettings.key, 'ignored_steam_asset_ids'))
    .get();
  return new Set(parseSettingJson<string[]>(row?.value, []));
}
