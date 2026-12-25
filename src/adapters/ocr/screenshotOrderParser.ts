import { requestVlmVisionCompletion, type VlmConfig } from '@/infra/ai/vlmClient';
import type { PlatformSyncBatch } from '@/engine/syncIngestor';
import type { UnifiedTradeOrderDTO } from '@/adapters/platforms/types';
import {
  AssetRecord,
  ItemDictionaryRecord,
  RentalStatus,
  TradingPlatformCode,
} from '@/types/domain';
import { yuanToCents } from '@/engine/finance';
import { formatDateYmd, parseYmdParts } from '@/utils/dateInput';

export type ScreenshotOrderKind = 'RENTAL' | 'BUY' | 'SELL';

export interface RecognizedTradeDraft {
  id: string;
  direction: 'BUY' | 'SELL';
  skinName: string;
  platform: TradingPlatformCode;
  priceCents: number;
  tradeDateStr: string; // YYYY-MM-DD
  wearHint?: string | null;
  matchedAssetId: string | null;
  selected: boolean;
}

export interface RecognizedRentalDraft {
  id: string;
  skinName: string;
  platform: TradingPlatformCode;
  status: RentalStatus;
  leaseDays: number;
  /** Net rent in cents (or gross if fee not shown separately) */
  netRentCents: number;
  dailyRentCents: number;
  startDateStr: string; // YYYY-MM-DD
  wearHint?: string | null;
  matchedAssetId: string | null;
  selected: boolean;
}

const RENTAL_SYSTEM_PROMPT = `你是专业的 CS2 饰品租赁账单视觉识别助手。
用户会上传来自「悠悠有品 / C5GAME / ECOSteam / 网易BUFF」手机 App 的租赁订单截图（可能是普通截图，也可能是多条订单的滚动长截图）。

请严格提取截图中【每一笔】可见的出租订单，并以纯 JSON 数组返回，不要包含任何多余文字或解释。

每个对象的字段定义如下：
{
  "skinName": "饰品完整名称（含外观，如 AK-47 | 血腥运动 (略有磨损) 或 专业手套（★） | 深红之网 (久经沙场)）",
  "platform": "UUYP" | "C5" | "ECO" | "BUFF",
  "status": "COMPLETED" | "ACTIVE" | "BOUGHT_OUT",
  "leaseDays": 整数租期天数（如 8、15、30）,
  "totalRentYuan": 数字，本单总租金/实收租金（单位：元，注意绝对不要把押金 deposit 误当成租金！）,
  "dailyRentYuan": 数字，日租金（单位：元，如未显示可填 0）,
  "startDate": "YYYY-MM-DD 格式的起租日期或下单日期（如无法看清年份默认用当前年份）",
  "wearHint": "若图中有显示磨损小数如 0.1523 则填字符串，否则填 null"
}

重要规则：
1. 绝对不要把「押金」（通常几百到几千元）当成「租金」（通常几元到几十元）！
2. 如果同一张长截图里有 10 笔订单，必须全部提取，不要遗漏。
3. 「已归还」「已完成」「已完结」「已结算」映射为 "COMPLETED"；「租赁中」「出租中」「待归还」映射为 "ACTIVE"；「已买断」「过户」映射为 "BOUGHT_OUT"；已取消/关闭的订单请直接忽略不要输出。
4. 只返回 JSON 数组，例如：[{"skinName":"...","platform":"UUYP","status":"COMPLETED","leaseDays":8,"totalRentYuan":12.8,"dailyRentYuan":1.6,"startDate":"2026-05-10","wearHint":null}]`;

function buildTradeSystemPrompt(direction: 'BUY' | 'SELL'): string {
  const dirCn = direction === 'BUY' ? '购买（买入）' : '出售（卖出）';
  return `你是专业的 CS2 饰品${dirCn}账单视觉识别助手。
用户会上传来自「悠悠有品 / C5GAME / ECOSteam / 网易BUFF」手机 App 的${dirCn}记录截图（可能是普通截图，也可能是多条订单的滚动长截图）。

请严格提取截图中【每一笔】已成交的${dirCn}订单，并以纯 JSON 数组返回，不要包含任何多余文字或解释。

每个对象的字段定义如下：
{
  "skinName": "饰品完整名称（含外观，如 AK-47 | 血腥运动 (略有磨损) 或 千瓦武器箱）",
  "platform": "UUYP" | "C5" | "ECO" | "BUFF",
  "priceYuan": 数字，本单成交总价或实际到手金额（单位：元）,
  "tradeDate": "YYYY-MM-DD 格式的成交日期（如无法看清年份默认用当前年份）",
  "wearHint": "若图中有显示磨损小数如 0.1523 则填字符串，否则填 null"
}

重要规则：
1. 只提取已成交/已完成的订单；已取消、已退款、待付款、失败的订单请直接忽略不要输出。
2. 如果同一张长截图里有 10 笔订单，必须全部提取，不要遗漏。
3. 只返回 JSON 数组，例如：[{"skinName":"AK-47 | 火神 (略有磨损)","platform":"UUYP","priceYuan":2380.5,"tradeDate":"2026-05-10","wearHint":"0.0894"}]`;
}

function extractBalancedJsonArray(text: string): string | null {
  const start = text.indexOf('[');
  if (start < 0) return null;
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < text.length; i++) {
    const ch = text[i];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
    } else if (ch === '[') {
      depth += 1;
    } else if (ch === ']') {
      depth -= 1;
      if (depth === 0) {
        return text.slice(start, i + 1);
      }
    }
  }
  return null;
}

function stripJsonFences(text: string): string {
  // Strip <think>...</think> blocks (and any unclosed <think> tail) emitted by reasoning VLMs
  const noThink = text
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/<think>[\s\S]*$/gi, '')
    .trim();
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(noThink);
  const candidate = fenced ? fenced[1].trim() : noThink;
  const balanced = extractBalancedJsonArray(candidate);
  return balanced ?? candidate;
}

function safeParseVlmJson(rawText: string): unknown {
  const cleaned = stripJsonFences(rawText);
  try {
    return JSON.parse(cleaned) as unknown;
  } catch {
    throw new Error('视觉模型未返回合法的 JSON 数组，请重试或更换模型');
  }
}

function normalizeDateStr(raw: unknown): string {
  const today = new Date();
  const fallback = formatDateYmd(
    today.getFullYear(),
    today.getMonth() + 1,
    today.getDate(),
  );
  if (typeof raw !== 'string') return fallback;
  const trimmed = raw.trim();
  const full = /(\d{4})[-/.年](\d{1,2})[-/.月](\d{1,2})/.exec(trimmed);
  if (full) {
    const ymd = `${full[1]}-${String(Number(full[2])).padStart(2, '0')}-${String(Number(full[3])).padStart(2, '0')}`;
    return parseYmdParts(ymd) ? ymd : fallback;
  }
  const md = /(\d{1,2})[-/.月](\d{1,2})/.exec(trimmed);
  if (md) {
    const month = Number(md[1]);
    const day = Number(md[2]);
    let year = today.getFullYear();
    const candidateThisYear = formatDateYmd(year, month, day);
    if (!parseYmdParts(candidateThisYear)) return fallback;
    // If scanning a Dec/Nov screenshot in Jan/Feb, avoid mapping to the future
    if (month > today.getMonth() + 2) {
      year -= 1;
      const prevYear = formatDateYmd(year, month, day);
      return parseYmdParts(prevYear) ? prevYear : fallback;
    }
    return candidateThisYear;
  }
  return fallback;
}

function normalizePlatform(raw: unknown, fallback: TradingPlatformCode): TradingPlatformCode {
  const s = String(raw ?? '').toUpperCase();
  if (s.includes('UU') || s.includes('悠悠')) return 'UUYP';
  if (s.includes('C5')) return 'C5';
  if (s.includes('ECO')) return 'ECO';
  if (s.includes('BUFF') || s.includes('网易')) return 'BUFF';
  return fallback;
}

function normalizeStatus(raw: unknown): RentalStatus {
  const s = String(raw ?? '').toUpperCase();
  if (s === 'ACTIVE' || /租.*中|待归还/.test(s)) return 'ACTIVE';
  if (s === 'BOUGHT_OUT' || /买断/.test(s)) return 'BOUGHT_OUT';
  return 'COMPLETED';
}

function tokenizeName(str: string): string[] {
  return str
    .toLowerCase()
    .replace(/[（()）|★™\-_·\s]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter((t) => t.length >= 1);
}

function collectKnownSkinNames(
  assets: AssetRecord[],
  dictionaryMap: Record<string, ItemDictionaryRecord>,
): string[] {
  return Array.from(
    new Set(
      assets
        .map((a) => dictionaryMap[a.canonicalId]?.cnName)
        .filter((n): n is string => Boolean(n)),
    ),
  ).slice(0, 40);
}

/**
 * Fuzzy-matches an OCR-recognized skin name (and optional wear hint) to the best
 * asset in the user's local ledger.
 */
export function matchRecognizedSkinToAsset(
  skinName: string,
  wearHint: string | null | undefined,
  assets: AssetRecord[],
  dictionaryMap: Record<string, ItemDictionaryRecord>,
): string | null {
  if (!skinName.trim() || assets.length === 0) return null;
  const queryNorm = skinName.toLowerCase().replace(/\s+/g, '');
  const queryTokens = tokenizeName(skinName);
  const wearNum = wearHint ? Number(wearHint) : NaN;

  let bestId: string | null = null;
  let bestScore = 0;

  for (const a of assets) {
    const dict = dictionaryMap[a.canonicalId];
    const cn = (dict?.cnName ?? '').toLowerCase();
    const en = (dict?.marketHashName ?? '').toLowerCase();
    const cnNorm = cn.replace(/\s+/g, '');
    const enNorm = en.replace(/\s+/g, '');

    let score = 0;
    if (cnNorm && cnNorm === queryNorm) {
      score += 80;
    } else if (enNorm && enNorm === queryNorm) {
      score += 80;
    } else if (cnNorm && (cnNorm.includes(queryNorm) || queryNorm.includes(cnNorm))) {
      score += 55;
    } else if (enNorm && (enNorm.includes(queryNorm) || queryNorm.includes(enNorm))) {
      score += 55;
    } else {
      const targetStr = `${cn} ${en}`;
      let matchedTokens = 0;
      for (const tok of queryTokens) {
        if (tok.length >= 2 && targetStr.includes(tok)) {
          matchedTokens++;
        }
      }
      if (queryTokens.length > 0 && matchedTokens > 0) {
        score += Math.round((matchedTokens / queryTokens.length) * 45);
      }
    }

    if (score === 0) continue;

    if (Number.isFinite(wearNum) && a.paintWear !== null) {
      const diff = Math.abs(a.paintWear - wearNum);
      if (diff < 0.001) score += 30;
      else if (diff < 0.01) score += 15;
    }

    if (a.status !== 'SETTLED') score += 5;
    if (a.purchaseCostCents > 0) score += 3;

    if (score > bestScore) {
      bestScore = score;
      bestId = a.id;
    }
  }

  return bestScore >= 25 ? bestId : null;
}

export function parseVlmRentalJsonResponse(
  rawText: string,
  defaultPlatform: TradingPlatformCode,
  assets: AssetRecord[],
  dictionaryMap: Record<string, ItemDictionaryRecord>,
): RecognizedRentalDraft[] {
  const parsed = safeParseVlmJson(rawText);
  const arr = Array.isArray(parsed)
    ? parsed
    : parsed && typeof parsed === 'object' && Array.isArray((parsed as Record<string, unknown>).orders)
      ? ((parsed as Record<string, unknown>).orders as unknown[])
      : [];

  const out: RecognizedRentalDraft[] = [];
  for (let i = 0; i < arr.length; i++) {
    const row = arr[i];
    if (!row || typeof row !== 'object') continue;
    const r = row as Record<string, unknown>;
    const skinName = String(r.skinName ?? r.name ?? r.commodityName ?? '').trim();
    if (!skinName) continue;

    const leaseDays = Math.max(
      1,
      Math.round(Number(r.leaseDays ?? r.days ?? 8) || 8),
    );
    const totalRentCents = yuanToCents(
      String(r.totalRentYuan ?? r.totalRent ?? r.rent ?? 0),
    );
    const dailyRentCentsRaw = yuanToCents(
      String(r.dailyRentYuan ?? r.dailyRent ?? 0),
    );
    const netRentCents =
      totalRentCents > 0 ? totalRentCents : dailyRentCentsRaw * leaseDays;
    if (netRentCents <= 0) continue;

    const dailyRentCents =
      dailyRentCentsRaw > 0
        ? dailyRentCentsRaw
        : Math.max(1, Math.round(netRentCents / leaseDays));
    const wearHint =
      typeof r.wearHint === 'string' && r.wearHint.trim() ? r.wearHint.trim() : null;

    out.push({
      id: `ocr-${Date.now()}-${i}-${Math.random().toString(36).slice(2, 6)}`,
      skinName,
      platform: normalizePlatform(r.platform, defaultPlatform),
      status: normalizeStatus(r.status),
      leaseDays,
      netRentCents,
      dailyRentCents,
      startDateStr: normalizeDateStr(r.startDate ?? r.date),
      wearHint,
      matchedAssetId: matchRecognizedSkinToAsset(
        skinName,
        wearHint,
        assets,
        dictionaryMap,
      ),
      selected: true,
    });
  }
  return out;
}

export async function extractRentalsFromScreenshot(params: {
  imageBase64: string;
  mimeType?: string;
  config: VlmConfig;
  apiKey: string;
  defaultPlatform: TradingPlatformCode;
  assets: AssetRecord[];
  dictionaryMap: Record<string, ItemDictionaryRecord>;
  fetchImpl?: typeof fetch;
  signal?: AbortSignal;
}): Promise<RecognizedRentalDraft[]> {
  const knownNames = collectKnownSkinNames(params.assets, params.dictionaryMap);
  const userPrompt =
    knownNames.length > 0
      ? `请识别这张截图中的所有 CS2 租赁订单并输出 JSON 数组。用户账本中已有以下饰品名供参考对齐：\n${knownNames.join('、')}`
      : '请识别这张截图中的所有 CS2 租赁订单并输出 JSON 数组。';

  const content = await requestVlmVisionCompletion({
    config: params.config,
    apiKey: params.apiKey,
    systemPrompt: RENTAL_SYSTEM_PROMPT,
    userPrompt,
    imageBase64: params.imageBase64,
    mimeType: params.mimeType,
    fetchImpl: params.fetchImpl,
    signal: params.signal,
  });

  return parseVlmRentalJsonResponse(
    content,
    params.defaultPlatform,
    params.assets,
    params.dictionaryMap,
  );
}

export function parseVlmTradeJsonResponse(
  rawText: string,
  direction: 'BUY' | 'SELL',
  defaultPlatform: TradingPlatformCode,
  assets: AssetRecord[],
  dictionaryMap: Record<string, ItemDictionaryRecord>,
): RecognizedTradeDraft[] {
  const parsed = safeParseVlmJson(rawText);
  const arr = Array.isArray(parsed)
    ? parsed
    : parsed &&
        typeof parsed === 'object' &&
        Array.isArray((parsed as Record<string, unknown>).orders)
      ? ((parsed as Record<string, unknown>).orders as unknown[])
      : [];

  const out: RecognizedTradeDraft[] = [];
  for (let i = 0; i < arr.length; i++) {
    const row = arr[i];
    if (!row || typeof row !== 'object') continue;
    const r = row as Record<string, unknown>;
    const skinName = String(
      r.skinName ?? r.name ?? r.commodityName ?? r.goodsName ?? '',
    ).trim();
    if (!skinName) continue;

    const priceCents = yuanToCents(
      String(r.priceYuan ?? r.amountYuan ?? r.price ?? r.amount ?? 0),
    );
    if (priceCents <= 0) continue;

    const wearHint =
      typeof r.wearHint === 'string' && r.wearHint.trim()
        ? r.wearHint.trim()
        : null;

    out.push({
      id: `ocr-trd-${Date.now()}-${i}-${Math.random().toString(36).slice(2, 6)}`,
      direction,
      skinName,
      platform: normalizePlatform(r.platform, defaultPlatform),
      priceCents,
      tradeDateStr: normalizeDateStr(r.tradeDate ?? r.date ?? r.createTime),
      wearHint,
      matchedAssetId:
        direction === 'SELL'
          ? matchRecognizedSkinToAsset(skinName, wearHint, assets, dictionaryMap)
          : null,
      selected: true,
    });
  }
  return out;
}

export async function extractTradesFromScreenshot(params: {
  imageBase64: string;
  mimeType?: string;
  direction: 'BUY' | 'SELL';
  config: VlmConfig;
  apiKey: string;
  defaultPlatform: TradingPlatformCode;
  assets: AssetRecord[];
  dictionaryMap: Record<string, ItemDictionaryRecord>;
  fetchImpl?: typeof fetch;
  signal?: AbortSignal;
}): Promise<RecognizedTradeDraft[]> {
  const knownNames = collectKnownSkinNames(params.assets, params.dictionaryMap);
  const dirCn = params.direction === 'BUY' ? '购买' : '出售';
  const userPrompt =
    knownNames.length > 0
      ? `请识别这张截图中的所有 CS2 ${dirCn}成交订单并输出 JSON 数组。用户账本中已有以下饰品名供参考对齐：\n${knownNames.join('、')}`
      : `请识别这张截图中的所有 CS2 ${dirCn}成交订单并输出 JSON 数组。`;

  const content = await requestVlmVisionCompletion({
    config: params.config,
    apiKey: params.apiKey,
    systemPrompt: buildTradeSystemPrompt(params.direction),
    userPrompt,
    imageBase64: params.imageBase64,
    mimeType: params.mimeType,
    fetchImpl: params.fetchImpl,
    signal: params.signal,
  });

  return parseVlmTradeJsonResponse(
    content,
    params.direction,
    params.defaultPlatform,
    params.assets,
    params.dictionaryMap,
  );
}

function dateStrToSec(dateStr: string): number {
  const parts = parseYmdParts(dateStr.trim().replace(/\//g, '-'));
  if (!parts) return Math.floor(Date.now() / 1000);
  const ms = Date.UTC(parts.year, parts.month - 1, parts.day, 4, 0, 0);
  return Number.isFinite(ms) ? Math.floor(ms / 1000) : Math.floor(Date.now() / 1000);
}

/**
 * Converts user-verified OCR BUY/SELL drafts into standard PlatformSyncBatch objects
 * grouped by platform so they go through the full matching + FIFO + cashflow pipeline.
 */
export function buildSyncBatchesFromTradeDrafts(
  drafts: RecognizedTradeDraft[],
  assets: AssetRecord[],
  dictionaryMap: Record<string, ItemDictionaryRecord>,
): PlatformSyncBatch[] {
  const byPlatform = new Map<TradingPlatformCode, PlatformSyncBatch>();
  const claimedMatchedAssetIds = new Set<string>();

  for (let i = 0; i < drafts.length; i++) {
    const d = drafts[i];
    if (!d.selected || d.priceCents <= 0) continue;

    let batch = byPlatform.get(d.platform);
    if (!batch) {
      batch = {
        platform: d.platform,
        buyOrders: [],
        sellOrders: [],
        rentalOrders: [],
        wallet: null,
      };
      byPlatform.set(d.platform, batch);
    }

    const rawMatchedAsset = d.matchedAssetId
      ? assets.find((a) => a.id === d.matchedAssetId)
      : undefined;
    const matchedAsset =
      rawMatchedAsset && !claimedMatchedAssetIds.has(rawMatchedAsset.id)
        ? rawMatchedAsset
        : undefined;
    if (matchedAsset) {
      claimedMatchedAssetIds.add(matchedAsset.id);
    }
    const matchedDict = rawMatchedAsset
      ? dictionaryMap[rawMatchedAsset.canonicalId]
      : undefined;

    const dto: UnifiedTradeOrderDTO = {
      platform: d.platform,
      externalOrderId: `ocr-${d.direction.toLowerCase()}-${d.tradeDateStr}-${d.priceCents}-${i}-${Math.random().toString(36).slice(2, 6)}`,
      direction: d.direction,
      marketHashName: matchedDict?.marketHashName ?? d.skinName,
      cnName: matchedDict?.cnName ?? d.skinName,
      paintWearRaw: matchedAsset?.paintWearRaw ?? d.wearHint ?? null,
      paintSeed: matchedAsset?.paintSeed ?? null,
      grossAmountCents: d.priceCents,
      feeCents: 0,
      netAmountCents: d.priceCents,
      tradeTime: dateStrToSec(d.tradeDateStr),
      rawPayloadJson: JSON.stringify({ source: 'SCREENSHOT_OCR', draft: d }),
    };

    if (d.direction === 'BUY') {
      batch.buyOrders.push(dto);
    } else {
      batch.sellOrders.push(dto);
    }
  }

  return Array.from(byPlatform.values());
}
