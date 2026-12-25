import {
  ISteamInventoryAdapter,
  SteamInventoryItemDTO,
} from '@/adapters/platforms/types';
import {
  createUnlinkedSteamAsset,
  getIgnoredSteamAssetIds,
  loadFullPortfolioState,
  markSteamAccountSynced,
  reconcileLedger,
  updateAssetSteamSyncState,
  upsertDictionaryEntryIfMissing,
} from '@/db/repositories/portfolioRepo';
import {
  inferExterior,
  inferWeaponType,
  slugifyCanonicalId,
} from '@/engine/itemTaxonomy';
import { matchIncomingItemToAsset } from '@/engine/matcher';
import { compatibleItemNames } from '@/engine/itemIdentity';
import { resolveAssetStatus } from '@/engine/stateMachine';
import {
  ExteriorCode,
  parseAttachedStickers,
  RentalOrderRecord,
  WeaponType,
} from '@/types/domain';
import { logDiag } from '@/utils/diagLogger';

export { inferExterior, inferWeaponType, slugifyCanonicalId };

const STEAM_ICON_PREFIX =
  'https://community.fastly.steamstatic.com/economy/image/';
const MAX_PAGES = 3;
const PAGE_COUNT = 1000;
const PAGE_DELAY_MS = 800;
const DEFAULT_TIMEOUT_MS = 20000;

export interface SteamTag {
  category?: string;
  internal_name?: string;
  localized_tag_name?: string;
}

export interface SteamDescriptionLine {
  value?: string;
}

export interface SteamInventoryDescription {
  classid: string;
  instanceid: string;
  market_hash_name?: string;
  market_name?: string;
  name?: string;
  icon_url?: string;
  tradable?: number;
  marketable?: number;
  type?: string;
  tags?: SteamTag[];
  cache_expiration?: string;
  owner_descriptions?: SteamDescriptionLine[];
  descriptions?: SteamDescriptionLine[];
}

export interface SteamInventoryAsset {
  assetid: string;
  classid: string;
  instanceid: string;
  amount?: string;
}

export interface SteamInventoryRawResponse {
  success?: number;
  more_items?: number;
  last_assetid?: string;
  assets?: SteamInventoryAsset[];
  descriptions?: SteamInventoryDescription[];
}

export interface ScannedSteamSkin extends SteamInventoryItemDTO {
  cnName: string;
  weaponType: WeaponType;
  exterior: ExteriorCode | null;
  iconUrl: string | null;
}

export interface SteamSyncResult {
  totalScanned: number;
  matchedUpdated: number;
  newUnlinkedCreated: number;
  skippedNewCount?: number;
  cooldownCount: number;
  syncedAt: number;
}

export interface SteamReconcileOptions {
  /**
   * When false (default in App), Steam scan ONLY calibrates existing holdings
   * (updating status, cooldown, AssetID, and skin icons) and ignores unrelated
   * items / drops in the Steam warehouse so the ledger stays clean.
   */
  importNewUnlinked?: boolean;
}

export interface MultiSteamAccountScanResult {
  steamId64: string;
  label: string;
  scannedCount: number;
  error?: string;
}

export interface MultiSteamSyncResult extends SteamSyncResult {
  accountResults: MultiSteamAccountScanResult[];
}

const EXCLUDED_INTERNAL_TYPES = new Set([
  'CSGO_Tool_Casket',
  'CSGO_Tool_GiftTag',
  'CSGO_Tool_Name_TagTag',
]);

const EXCLUDED_NAME_RE =
  /(Storage Unit|Service Medal|Loyalty Badge|Global Offensive Badge|Veteran Coin|Birthday Coin|Pick'Em Trophy)/i;

export function isTrackableCs2Skin(desc: SteamInventoryDescription): boolean {
  const hashName = desc.market_hash_name?.trim();
  if (!hashName) return false;

  const typeTag = desc.tags?.find((t) => t.category === 'Type')?.internal_name;
  if (typeTag && EXCLUDED_INTERNAL_TYPES.has(typeTag)) return false;
  if (EXCLUDED_NAME_RE.test(hashName)) return false;

  // Exclude non-tradable & non-marketable system collectibles/medals/coins
  if (
    typeTag === 'CSGO_Type_Collectible' &&
    desc.tradable !== 1 &&
    desc.marketable !== 1 &&
    parseSteamCooldownUntil(desc) === null
  ) {
    return false;
  }

  // Keep knives, gloves, weapon skins, cases, capsules, stickers, agents, music kits, charms, etc.
  if (
    desc.tradable === 1 ||
    desc.marketable === 1 ||
    parseSteamCooldownUntil(desc) !== null ||
    hashName.startsWith('★') ||
    inferExterior(hashName) !== null
  ) {
    return true;
  }

  return false;
}

/**
 * Parses Steam CS2 trade-lock expiration into Unix UTC seconds.
 * Priority 1: ISO `cache_expiration` (e.g. "2026-12-21T08:00:00Z").
 * Priority 2: English or Simplified Chinese cooldown text in `owner_descriptions` / `descriptions`.
 */
export function parseSteamCooldownUntil(
  desc: SteamInventoryDescription,
): number | null {
  if (desc.cache_expiration) {
    const ms = Date.parse(desc.cache_expiration);
    if (Number.isFinite(ms) && ms > 0) {
      return Math.floor(ms / 1000);
    }
  }

  const lines = [
    ...(desc.owner_descriptions ?? []),
    ...(desc.descriptions ?? []),
  ];

  for (const line of lines) {
    const text = line.value?.trim();
    if (!text) continue;

    // English: "Tradable After Dec 21, 2026 (8:00:00) GMT"
    const enMatch = text.match(
      /Tradable After\s+([A-Za-z]{3,9}\s+\d{1,2},\s+\d{4})\s*\((\d{1,2}:\d{2}:\d{2})\)\s*GMT/i,
    );
    if (enMatch) {
      const ms = Date.parse(`${enMatch[1]} ${enMatch[2]} GMT`);
      if (Number.isFinite(ms) && ms > 0) {
        return Math.floor(ms / 1000);
      }
    }

    // Simplified Chinese: "此物品将在 2026 年 12 月 21 日 (8:00:00) GMT 后可交易"
    const zhMatch = text.match(
      /(\d{4})\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日(?:\s*\((\d{1,2}):(\d{2}):(\d{2})\))?/,
    );
    if (zhMatch && /可交易|不可交易|冷却|保护/.test(text)) {
      const year = Number.parseInt(zhMatch[1], 10);
      const month = Number.parseInt(zhMatch[2], 10) - 1;
      const day = Number.parseInt(zhMatch[3], 10);
      const hour = zhMatch[4] ? Number.parseInt(zhMatch[4], 10) : 8;
      const min = zhMatch[5] ? Number.parseInt(zhMatch[5], 10) : 0;
      const sec = zhMatch[6] ? Number.parseInt(zhMatch[6], 10) : 0;
      const ms = Date.UTC(year, month, day, hour, min, sec);
      if (Number.isFinite(ms) && ms > 0) {
        return Math.floor(ms / 1000);
      }
    }
  }

  return null;
}

export function parseSteamInventoryResponse(
  raw: SteamInventoryRawResponse,
  nowSec = Math.floor(Date.now() / 1000),
): ScannedSteamSkin[] {
  if (!raw.assets || !raw.descriptions) return [];

  const descMap = new Map<string, SteamInventoryDescription>();
  for (const d of raw.descriptions) {
    descMap.set(`${d.classid}_${d.instanceid}`, d);
  }

  const out: ScannedSteamSkin[] = [];
  for (const a of raw.assets) {
    const desc = descMap.get(`${a.classid}_${a.instanceid}`);
    if (!desc || !isTrackableCs2Skin(desc)) continue;

    const marketHashName = desc.market_hash_name!.trim();
    const rawCooldown = parseSteamCooldownUntil(desc);
    const cooldownUntil =
      desc.tradable === 1 && rawCooldown !== null && rawCooldown <= nowSec
        ? null
        : rawCooldown;
    const tradable = desc.tradable === 1 && cooldownUntil === null;

    out.push({
      steamAssetId: a.assetid,
      marketHashName,
      cnName: (desc.market_name || desc.name || marketHashName).trim(),
      weaponType: inferWeaponType(marketHashName, desc.tags),
      exterior: inferExterior(marketHashName),
      iconUrl: desc.icon_url ? `${STEAM_ICON_PREFIX}${desc.icon_url}` : null,
      tradable,
      cooldownUntil,
    });
  }

  return out;
}

export class SteamInventoryAdapter implements ISteamInventoryAdapter {
  readonly platform = 'STEAM' as const;
  private readonly fetchImpl: typeof fetch;
  private readonly timeoutMs: number;
  private readonly pageDelayMs: number;

  constructor(options?: {
    fetchImpl?: typeof fetch;
    timeoutMs?: number;
    pageDelayMs?: number;
  }) {
    this.fetchImpl = options?.fetchImpl ?? fetch;
    this.timeoutMs = options?.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.pageDelayMs = options?.pageDelayMs ?? PAGE_DELAY_MS;
  }

  async fetchOwnerInventory(steamId64: string): Promise<ScannedSteamSkin[]> {
    const cleanId = steamId64.trim();
    if (!/^\d{17}$/.test(cleanId)) {
      throw new Error('Steam 64 位 ID 格式无效（需为 17 位纯数字，如 76561198...）');
    }

    const allItems: ScannedSteamSkin[] = [];
    let startAssetId: string | undefined;
    const seenCursors = new Set<string>();

    for (let page = 0; page < MAX_PAGES; page++) {
      if (page > 0 && this.pageDelayMs > 0) {
        await new Promise((r) => setTimeout(r, this.pageDelayMs));
      }

      const url = `https://steamcommunity.com/inventory/${cleanId}/730/2?l=schinese&count=${PAGE_COUNT}${
        startAssetId ? `&start_assetid=${encodeURIComponent(startAssetId)}` : ''
      }`;

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), this.timeoutMs);
      const t0 = Date.now();
      logDiag('INFO', 'STEAM', `开始请求 Steam 公开库存 (第 ${page + 1} 页)`, {
        steamId64: cleanId,
        timeoutMs: this.timeoutMs,
      });

      let res: Response;
      try {
        res = await this.fetchImpl(url, {
          method: 'GET',
          headers: { Accept: 'application/json' },
          signal: controller.signal,
        });
      } catch (err) {
        const elapsedMs = Date.now() - t0;
        const msg = err instanceof Error ? err.message : String(err);
        const name = err instanceof Error ? err.name : 'Error';
        const isCanceledOrTimeout =
          controller.signal.aborted ||
          name === 'AbortError' ||
          /cancel|abort|timeout/i.test(msg);

        logDiag('ERROR', 'STEAM', `Steam 库存请求失败 (${elapsedMs}ms): ${msg}`, {
          steamId64: cleanId,
          errorName: name,
          aborted: controller.signal.aborted,
          elapsedMs,
        });

        if (isCanceledOrTimeout) {
          throw new Error(
            `连接 Steam 社区超时或被中断 (${Math.round(this.timeoutMs / 1000)}s)：国内网络直连 steamcommunity.com 常被阻断，请先在手机开启加速/代理后再扫描（详情已记入诊断日志）`,
          );
        }
        throw new Error(`读取 Steam 库存网络异常：${msg}（详情已记入诊断日志）`);
      } finally {
        clearTimeout(timer);
      }

      const elapsedMs = Date.now() - t0;
      if (res.status === 403) {
        logDiag('WARN', 'STEAM', `Steam 库存未公开 (HTTP 403, ${elapsedMs}ms)`, { steamId64: cleanId });
        throw new Error('Steam 库存未公开，请在 Steam 隐私设置中将“库存”设为公开');
      }
      if (res.status === 429) {
        logDiag('WARN', 'STEAM', `Steam 接口触发限流 (HTTP 429, ${elapsedMs}ms)`, { steamId64: cleanId });
        throw new Error('Steam 接口请求过于频繁（429），请等待 1~2 分钟后再试');
      }
      if (!res.ok) {
        logDiag('ERROR', 'STEAM', `Steam 库存 HTTP 异常 (${res.status}, ${elapsedMs}ms)`, { steamId64: cleanId });
        throw new Error(`读取 Steam 库存失败 (HTTP ${res.status})`);
      }

      const raw = (await res.json()) as SteamInventoryRawResponse;
      if (raw.success === 0) {
        logDiag('WARN', 'STEAM', `Steam 返回 success=0 (${elapsedMs}ms)`, { steamId64: cleanId });
        throw new Error('Steam 返回库存读取失败，请确认 SteamID64 正确且库存公开');
      }

      const parsedPage = parseSteamInventoryResponse(raw);
      logDiag('INFO', 'STEAM', `Steam 库存第 ${page + 1} 页成功 (${elapsedMs}ms)，解析 ${parsedPage.length} 件可租饰品`, {
        steamId64: cleanId,
        rawAssets: raw.assets?.length ?? 0,
      });

      allItems.push(...parsedPage);

      if (raw.more_items === 1 && raw.last_assetid) {
        if (seenCursors.has(raw.last_assetid)) {
          logDiag('WARN', 'STEAM', `Steam 库存分页游标重复 (${raw.last_assetid})，已终止翻页`, {
            steamId64: cleanId,
            page: page + 1,
          });
          break;
        }
        seenCursors.add(raw.last_assetid);
        if (page + 1 >= MAX_PAGES) {
          logDiag(
            'WARN',
            'STEAM',
            `Steam 库存超过单次最大扫描上限（${MAX_PAGES * PAGE_COUNT} 件），后续饰品已截断`,
            { steamId64: cleanId, fetchedCount: allItems.length },
          );
          break;
        }
        startAssetId = raw.last_assetid;
      } else {
        break;
      }
    }

    return allItems;
  }
}

/**
 * Reconciles scanned Steam public inventory items across ONE OR MULTIPLE Steam
 * accounts in a single pass with a shared `claimedAssetIds` set (so moving a
 * skin between your own Steam accounts never creates a duplicate asset card).
 */
export function reconcileMultiSteamInventories(
  scans: { steamId64: string; label: string; items: ScannedSteamSkin[] }[],
  nowSec = Math.floor(Date.now() / 1000),
  options?: SteamReconcileOptions,
): SteamSyncResult {
  const importNewUnlinked = options?.importNewUnlinked ?? true;
  const state = loadFullPortfolioState();
  const rentalsByAsset: Record<string, RentalOrderRecord[]> = {};
  for (const r of state.rentalOrders) {
    if (!r.assetId) continue;
    if (!rentalsByAsset[r.assetId]) rentalsByAsset[r.assetId] = [];
    rentalsByAsset[r.assetId].push(r);
  }

  const activeAssets = state.assets.filter((a) => a.status !== 'SETTLED');
  const activeCanonicalIds = new Set(activeAssets.map((a) => a.canonicalId));
  const dictionary = new Map(state.dictionary.map((entry) => [entry.canonicalId, entry]));
  const claimedAssetIds = new Set<string>();
  const scannedSteamIds = new Set<string>();
  const ignoredSteamAssetIds = getIgnoredSteamAssetIds();
  const attachedStickerSteamIds = new Set<string>();
  for (const a of state.assets) {
    if (!a.stickersJson) continue;
    for (const stk of parseAttachedStickers(a.stickersJson)) {
      if (stk.sourceSteamAssetId) attachedStickerSteamIds.add(stk.sourceSteamAssetId);
    }
  }

  let totalScanned = 0;
  let matchedUpdated = 0;
  let newUnlinkedCreated = 0;
  let skippedNewCount = 0;
  let cooldownCount = 0;

  for (const scan of scans) {
    totalScanned += scan.items.length;

    for (const item of scan.items) {
      if (
        ignoredSteamAssetIds.has(item.steamAssetId) ||
        attachedStickerSteamIds.has(item.steamAssetId) ||
        scannedSteamIds.has(item.steamAssetId)
      ) {
        continue;
      }
      scannedSteamIds.add(item.steamAssetId);
      const slugId = slugifyCanonicalId(item.marketHashName);
      const compatibleCanonicalId = (id: string) => {
        const entry = dictionary.get(id);
        return entry !== undefined && compatibleItemNames(item, entry);
      };

      // Fast skip when in calibrate-only mode and user does not hold this skin at all
      if (
        !importNewUnlinked &&
        !activeCanonicalIds.has(slugId) &&
        !activeAssets.some((a) => a.currentSteamAssetId === item.steamAssetId || compatibleCanonicalId(a.canonicalId))
      ) {
        skippedNewCount += 1;
        continue;
      }

      const canonicalId = upsertDictionaryEntryIfMissing({
        canonicalId: slugId,
        marketHashName: item.marketHashName,
        cnName: item.cnName,
        weaponType: item.weaponType,
        exterior: item.exterior,
        iconUrl: item.iconUrl,
      });

      const isCooling = item.cooldownUntil !== null && item.cooldownUntil > nowSec;

      // 1. Try direct Steam assetid match first
      const availablePool = activeAssets.filter((a) => !claimedAssetIds.has(a.id));
      let matchedAsset = availablePool.find(
        (a) => a.currentSteamAssetId === item.steamAssetId,
      );

      // 2. Fall back to three-tier matcher (canonicalId + wear/seed + causal check)
      if (!matchedAsset) {
        const decision = matchIncomingItemToAsset(
          {
            sourceType: 'STEAM_INVENTORY',
            canonicalId,
            compatibleCanonicalId,
            paintSeed: item.paintSeed ?? null,
            paintWearRaw: item.paintWearRaw ?? null,
            eventTime: nowSec,
          },
          availablePool,
          rentalsByAsset,
        );

        if (decision.kind === 'MATCHED') {
          matchedAsset = availablePool.find((a) => a.id === decision.assetId);
        } else if (decision.kind === 'NEEDS_CONFIRMATION') {
          skippedNewCount += 1;
          continue;
        }
      }

      if (matchedAsset) {
        if (isCooling) cooldownCount += 1;
        claimedAssetIds.add(matchedAsset.id);
        const resolved = resolveAssetStatus(
          {
            currentStatus: matchedAsset.status,
            settledType: matchedAsset.settledType,
            existingCooldownUntil: matchedAsset.cooldownUntil,
            isListed: matchedAsset.status === 'LISTED',
            rentals: rentalsByAsset[matchedAsset.id] ?? [],
            steamScan: {
              inOwnerInventory: true,
              steamCooldownUntil: item.cooldownUntil,
            },
          },
          nowSec,
        );

        updateAssetSteamSyncState({
          assetId: matchedAsset.id,
          status: resolved.status,
          cooldownUntil: resolved.cooldownUntil,
          currentSteamAssetId: item.steamAssetId,
        });
        matchedUpdated += 1;
      } else if (importNewUnlinked) {
        if (isCooling) cooldownCount += 1;
        createUnlinkedSteamAsset({
          canonicalId,
          steamAssetId: item.steamAssetId,
          status: isCooling ? 'COOLDOWN' : 'IN_INVENTORY',
          cooldownUntil: isCooling ? item.cooldownUntil : null,
          discoveredAt: nowSec,
          accountLabel: scan.label,
        });
        newUnlinkedCreated += 1;
      } else {
        skippedNewCount += 1;
      }
    }
  }

  if (scans.length > 0) {
    const labelSummary =
      scans.length === 1 ? scans[0].steamId64 : `已同步 ${scans.length} 个 Steam 账号`;
    markSteamAccountSynced(labelSummary, nowSec);
    reconcileLedger(nowSec);
  }

  return {
    totalScanned,
    matchedUpdated,
    newUnlinkedCreated,
    skippedNewCount,
    cooldownCount,
    syncedAt: nowSec,
  };
}

export function reconcileSteamInventory(
  steamId64: string,
  scannedItems: ScannedSteamSkin[],
  nowSec = Math.floor(Date.now() / 1000),
  options?: SteamReconcileOptions,
): SteamSyncResult {
  return reconcileMultiSteamInventories(
    [{ steamId64, label: steamId64, items: scannedItems }],
    nowSec,
    options,
  );
}
