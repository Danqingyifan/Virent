import type { LocalOcrLine, LocalOcrResult } from '../../../modules/virent-ocr';
import { yuanToCents } from '@/engine/finance';
import type {
  AssetRecord,
  ItemDictionaryRecord,
  RentalStatus,
  TradingPlatformCode,
} from '@/types/domain';
import { formatDateYmd, parseYmdParts } from '@/utils/dateInput';
import {
  matchRecognizedSkinToAsset,
  resolveStandardSkinName,
  type RecognizedRentalDraft,
  type RecognizedTradeDraft,
  type ScreenshotOrderKind,
} from '@/adapters/ocr/screenshotOrderParser';

export type AutoOrPlatform = 'AUTO' | TradingPlatformCode;
export type AutoOrOrderKind = 'AUTO' | ScreenshotOrderKind;

export interface LocalOcrParseResult {
  detectedPlatform: TradingPlatformCode;
  detectedKind: ScreenshotOrderKind;
  rentals: RecognizedRentalDraft[];
  trades: RecognizedTradeDraft[];
  skippedCancelledCount: number;
}

const CANCELLED_RE =
  /已取消|交易取消|出售失败|购买失败|交易失败|订单取消|已关闭|已退款|取消原因/;

const EXTERIOR_BADGE_MAP: Record<string, string> = {
  崭新: '崭新出厂',
  略磨: '略有磨损',
  久经: '久经沙场',
  破损: '破损不堪',
  战痕: '战痕累累',
};

const THUMBNAIL_NOISE_RE =
  /^(?:崭新|略磨|久经|破损|战痕|无涂装|隐秘|普通级|受限|军规级|保密|工业级|消费级|违禁|非凡|纪|★|!|100%|\d{1,3}%)(?:\s+(?:崭新|略磨|久经|破损|战痕|无涂装|隐秘|普通级|纪|★|100%|\d{1,3}%))*$/;

const STATUS_ONLY_RE =
  /^(?:购买成功|出售成功|交易成功|已完成|已收货|已归还|被买断|已买断|租赁中|出租中|转租中|归还中|待发货|待收货|已取消|交易取消|出售失败|购买失败|求购|预售)$/;

const HEADER_STOP_RE =
  /^(?:全部|待付款|待发货|待收货|已完成|已取消|售后|租赁中|转租中|归还中|归还超时|客服仲裁|我的还价|等待收货|转卖记录|统计|报价处理|处理报价|查看>|今日购买|近7天购买|近30天购买|预计总收益|今日预计收益|累计收益|在租市场价值|30天收益|今日预计|7天收益)$/;

const WEAR_FLOAT_RE = /(?:磨损\s*[:：]?\s*)?(0\.\d{4,20})/;
const FULL_TS_RE = /(\d{4})[-./](\d{1,2})[-./](\d{1,2})\s+\d{1,2}:\d{2}(?::\d{2})?/;
const YUAN_RE = /[¥￥]\s*(\d+(?:\.\d{1,2})?)/;

export function exteriorFromWearFloat(wearStr: string | null | undefined): string | null {
  if (!wearStr) return null;
  const v = Number(wearStr);
  if (!Number.isFinite(v) || v < 0 || v > 1) return null;
  if (v < 0.07) return '崭新出厂';
  if (v < 0.15) return '略有磨损';
  if (v < 0.38) return '久经沙场';
  if (v < 0.45) return '破损不堪';
  return '战痕累累';
}

function normalizeYmd(y: string, m: string, d: string): string {
  const ymd = `${y}-${String(Number(m)).padStart(2, '0')}-${String(Number(d)).padStart(2, '0')}`;
  if (parseYmdParts(ymd)) return ymd;
  const now = new Date();
  return formatDateYmd(now.getFullYear(), now.getMonth() + 1, now.getDate());
}

function extractDateFromText(text: string): string | null {
  const m = FULL_TS_RE.exec(text);
  if (m) return normalizeYmd(m[1], m[2], m[3]);
  const dOnly = /(\d{4})[-./](\d{1,2})[-./](\d{1,2})/.exec(text);
  if (dOnly) return normalizeYmd(dOnly[1], dOnly[2], dOnly[3]);
  return null;
}

function normalizeLines(lines: readonly LocalOcrLine[]): LocalOcrLine[] {
  return [...lines]
    .map((l) => ({
      ...l,
      text: l.text.trim(),
    }))
    .filter((l) => l.text.length > 0)
    .sort((a, b) => (Math.abs(a.y - b.y) < 0.004 ? a.x - b.x : a.y - b.y));
}

export function detectScreenshotPlatformAndKind(
  lines: readonly LocalOcrLine[],
  overrides?: {
    platform?: AutoOrPlatform;
    kind?: AutoOrOrderKind;
  },
): { platform: TradingPlatformCode; kind: ScreenshotOrderKind } {
  const fullText = lines.map((l) => l.text).join('\n');
  const topText = lines
    .filter((l) => l.y < 0.35)
    .map((l) => l.text)
    .join('\n');

  let platform: TradingPlatformCode | null =
    overrides?.platform && overrides.platform !== 'AUTO'
      ? overrides.platform
      : null;

  if (!platform) {
    if (
      /ECOSteam/i.test(fullText) ||
      /ECO_[0-9a-z]+/i.test(fullText) ||
      (/转卖记录/.test(topText) && /购买记录/.test(topText)) ||
      (/饰品出租/.test(topText) && /\/天\s*[x×]\s*\d+/i.test(fullText)) ||
      /交易成功|交易取消/.test(fullText)
    ) {
      platform = 'ECO';
    } else if (
      /我买到的|我出租的|我卖出的/.test(topText) ||
      /预计总收益|在租市场价值|今日购买|30天收益|Steam服务正常/.test(topText) ||
      /出租\d+天[，,]还剩\d+天/.test(fullText) ||
      /收益\s*[¥￥]\s*\d/.test(fullText)
    ) {
      platform = 'C5';
    } else if (
      /下单时间\s*\d{4}\.\d{2}\.\d{2}/.test(fullText) ||
      (/创单[:：]/.test(fullText) && /押金[:：]/.test(fullText)) ||
      /YP00\d{5,}/.test(fullText) ||
      (/报价处理|处理报价/.test(topText) && /出租记录|购买记录|出售记录/.test(topText)) ||
      /饰品已归还给您|承租方自行买断/.test(fullText)
    ) {
      platform = 'UUYP';
    } else if (
      /等待收货|我的还价/.test(topText) ||
      /出售成功|出售失败/.test(fullText) ||
      /购买成功/.test(fullText) ||
      /任意一方在交易完成后撤销交易/.test(topText)
    ) {
      platform = 'BUFF';
    } else {
      platform = 'UUYP';
    }
  }

  let kind: ScreenshotOrderKind | null =
    overrides?.kind && overrides.kind !== 'AUTO' ? overrides.kind : null;

  if (!kind) {
    if (
      /出租记录|我出租的|饰品出租/.test(topText) ||
      /\/天\s*(?:[(（]共\d+天|[x×]\s*\d+)/i.test(fullText) ||
      /出租\d+天|押金[:：]\s*[¥￥]|创单[:：]|收益\s*[¥￥]/.test(fullText)
    ) {
      kind = 'RENTAL';
    } else if (
      /出售记录|我卖出的|ECOSteam出售记录/.test(topText) ||
      /出售成功|出售失败|30天收益|7天收益/.test(fullText)
    ) {
      kind = 'SELL';
    } else if (
      /购买记录|我买到的/.test(topText) ||
      /购买成功|今日购买|近7天购买|近30天购买/.test(fullText)
    ) {
      kind = 'BUY';
    } else {
      kind = 'RENTAL';
    }
  }

  return { platform, kind };
}

/**
 * Finds the Y boundary below the page header / search bar so summary cards
 * (like C5's "今日购买 ¥0.00" or "预计总收益 ¥46.6") are never mistaken for orders.
 */
function findListStartY(lines: readonly LocalOcrLine[]): number {
  let startY = 0;
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (l.y > 0.45) break;
    if (
      /搜索|请输入订单号|任意一方在交易完成后|全部|待收货|待发货|归还超时/.test(
        l.text,
      )
    ) {
      const bottom = l.y + l.h;
      if (bottom > startY) startY = bottom;
    }
  }
  return startY;
}

function isNoiseLine(text: string): boolean {
  const clean = text.trim();
  if (!clean) return true;
  if (THUMBNAIL_NOISE_RE.test(clean)) return true;
  if (STATUS_ONLY_RE.test(clean)) return true;
  if (HEADER_STOP_RE.test(clean)) return true;
  if (/^(?:磨损\s*[:：]?\s*)?0\.\d{4,}$/.test(clean)) return true;
  if (/^(?:下单时间|创单|截止|押金|取消原因|饰品已归还|承租方自行买断|ECO_[0-9a-z]+|YP00\d+)/i.test(clean)) {
    return true;
  }
  if (/^[¥￥]\s*\d/.test(clean) || /^收益\s*[¥￥]/.test(clean)) return true;
  if (/^出租\d+天/.test(clean)) return true;
  if (FULL_TS_RE.test(clean)) return true;
  if (/^100%/.test(clean) || /^\d{1,2}:\d{2}$/.test(clean)) return true;
  return false;
}

function joinSkinNameFragments(fragments: string[]): string {
  let out = '';
  for (const raw of fragments) {
    const part = raw.trim();
    if (!part) continue;
    if (!out) {
      out = part;
      continue;
    }
    // If previous line ended mid-parenthesis like "(破损不" or "(崭新出", glue without space
    if (
      /[（(][^）)]*$/.test(out) ||
      /^[）)]/.test(part) ||
      /[\u4e00-\u9fa5]$/.test(out)
    ) {
      out += part;
    } else {
      out += ` ${part}`;
    }
  }
  return out
    .replace(/\s*\|\s*/g, ' | ')
    .replace(/（/g, '(')
    .replace(/）/g, ')')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

function extractSkinNameFromCard(
  cardLines: readonly LocalOcrLine[],
  priceLineY: number | null,
  platform: TradingPlatformCode,
): string {
  // Skin titles across all 4 platforms sit to the right of the thumbnail (x >= 0.22)
  // and on or above the price line (not in the far-right status column x > 0.76).
  const candidates = cardLines.filter((l) => {
    if (isNoiseLine(l.text)) return false;
    if (l.x < 0.20) return false;
    if (l.x > 0.74) return false;
    // On UUYP, the top-left nickname sits above the thumbnail & skin title;
    // skin title sits strictly right of the thumbnail (x >= 0.23) and close above the price line
    if (platform === 'UUYP' && priceLineY !== null && l.y < priceLineY - 0.14) {
      return false;
    }
    // On ECO BUY, the seller nickname sits strictly BELOW the skin name (and often near/below the price line)
    if (platform === 'ECO' && priceLineY !== null && l.y > priceLineY + 0.025) {
      return false;
    }
    if (priceLineY !== null && l.y > priceLineY + 0.015) {
      return false;
    }
    return true;
  });

  if (candidates.length === 0) return '';

  // For UUYP BUY/SELL, nickname can sometimes have x ~0.10-0.25 if wide; prefer lines containing
  // CS2 markers (`|`, `(`, `★`, `箱`, `印花`, `挂件`, `手套`, `刀`, `匕首`) or closest above priceLineY
  const filtered =
    platform === 'UUYP' && candidates.length > 1
      ? candidates.filter((c, idx) => {
          const looksLikeSkin =
            /[|()（）★]|武器箱|印花|挂件|手套|匕首|短剑|爪刀|熊刀|蝴蝶刀|廓尔喀/.test(
              c.text,
            );
          if (looksLikeSkin) return true;
          // Keep wrapped continuation of the previous skin line
          if (idx > 0 && Math.abs(c.y - candidates[idx - 1].y) < 0.032) {
            return true;
          }
          // Skip top nickname line when a real skin line exists right below it
          return idx === candidates.length - 1;
        })
      : candidates;

  return joinSkinNameFragments(filtered.map((l) => l.text));
}

function extractWearHintFromCard(cardLines: readonly LocalOcrLine[]): string | null {
  for (const l of cardLines) {
    const m = WEAR_FLOAT_RE.exec(l.text);
    if (m) {
      const val = Number(m[1]);
      if (Number.isFinite(val) && val >= 0 && val <= 1) {
        return m[1];
      }
    }
  }
  return null;
}

function extractExteriorBadgeFromCard(cardLines: readonly LocalOcrLine[]): string | null {
  for (const l of cardLines) {
    if (l.x > 0.28) continue;
    for (const [shortTag, fullExt] of Object.entries(EXTERIOR_BADGE_MAP)) {
      if (l.text.includes(shortTag)) return fullExt;
    }
  }
  return null;
}

function enrichSkinNameWithExterior(
  skinName: string,
  wearHint: string | null,
  badgeExt: string | null,
): string {
  if (!skinName || /[（(](?:崭新出厂|略有磨损|久经沙场|破损不堪|战痕累累)[）)]/.test(skinName)) {
    return skinName;
  }
  // Vanilla knives/gloves, cases, stickers, charms have no wear exterior suffix
  if (!skinName.includes('|') || /^(?:挂件|印花|探员|布章)/.test(skinName)) {
    return skinName;
  }
  const ext = badgeExt ?? exteriorFromWearFloat(wearHint);
  return ext ? `${skinName} (${ext})` : skinName;
}

function splitCardsByTopTimestamp(
  bodyLines: readonly LocalOcrLine[],
): { timestampText: string; lines: LocalOcrLine[] }[] {
  const anchors: { idx: number; y: number; text: string }[] = [];
  for (let i = 0; i < bodyLines.length; i++) {
    const l = bodyLines[i];
    if (l.x <= 0.45 && FULL_TS_RE.test(l.text)) {
      anchors.push({ idx: i, y: l.y, text: l.text });
    }
  }
  if (anchors.length === 0) return [];
  const cards: { timestampText: string; lines: LocalOcrLine[] }[] = [];
  for (let a = 0; a < anchors.length; a++) {
    const startY = anchors[a].y - 0.008;
    const endY = a + 1 < anchors.length ? anchors[a + 1].y - 0.008 : 1.01;
    const cardLines = bodyLines.filter((l) => l.y >= startY && l.y < endY);
    cards.push({ timestampText: anchors[a].text, lines: cardLines });
  }
  return cards;
}

function splitUuypTradeCards(
  bodyLines: readonly LocalOcrLine[],
): { dateText: string; lines: LocalOcrLine[] }[] {
  // UUYP BUY/SELL cards end with "下单时间 2025.10.24 16:12:19" at the bottom-right of each card
  const bottomAnchors: { y: number; text: string }[] = [];
  for (const l of bodyLines) {
    if (/下单时间/.test(l.text) || (l.x > 0.35 && /\d{4}\.\d{2}\.\d{2}\s+\d{2}:\d{2}/.test(l.text))) {
      bottomAnchors.push({ y: l.y + l.h, text: l.text });
    }
  }
  if (bottomAnchors.length === 0) return [];
  const cards: { dateText: string; lines: LocalOcrLine[] }[] = [];
  let prevEndY = -0.01;
  for (let i = 0; i < bottomAnchors.length; i++) {
    const endY = bottomAnchors[i].y + 0.008;
    const cardLines = bodyLines.filter((l) => l.y > prevEndY && l.y <= endY);
    cards.push({ dateText: bottomAnchors[i].text, lines: cardLines });
    prevEndY = endY;
  }
  return cards;
}

function splitUuypRentalCards(
  bodyLines: readonly LocalOcrLine[],
): { startDateText: string; lines: LocalOcrLine[] }[] {
  // UUYP RENTAL cards each contain "创单: 2025-08-19 20:03:49" near the bottom,
  // optionally followed by a gray status banner ("饰品已归还给您..." / "承租方自行买断...")
  const createAnchors: { y: number; text: string }[] = [];
  for (const l of bodyLines) {
    if (/创单\s*[:：]/.test(l.text) && FULL_TS_RE.test(l.text)) {
      createAnchors.push({ y: l.y + l.h, text: l.text });
    }
  }
  if (createAnchors.length === 0) return [];
  const cards: { startDateText: string; lines: LocalOcrLine[] }[] = [];
  let prevEndY = -0.01;
  for (let i = 0; i < createAnchors.length; i++) {
    // Include the gray summary box right below "创单:" (approx +0.06 normalized height),
    // stopping cleanly before the next card's nickname/status row.
    const rawEndY = createAnchors[i].y + 0.055;
    const nextAnchorY = i + 1 < createAnchors.length ? createAnchors[i + 1].y : 1.05;
    const endY = Math.min(rawEndY, nextAnchorY - 0.14);
    const effectiveEndY = endY > createAnchors[i].y ? endY : createAnchors[i].y + 0.01;
    const cardLines = bodyLines.filter((l) => l.y > prevEndY && l.y <= effectiveEndY);
    cards.push({ startDateText: createAnchors[i].text, lines: cardLines });
    prevEndY = effectiveEndY;
  }
  return cards;
}

function parseTradeCard(params: {
  cardLines: readonly LocalOcrLine[];
  dateText: string;
  platform: TradingPlatformCode;
  direction: 'BUY' | 'SELL';
  assets: AssetRecord[];
  dictionary: ItemDictionaryRecord[];
  dictionaryMap: Record<string, ItemDictionaryRecord>;
  sourceImageUri?: string | null;
  idx: number;
}): { draft: RecognizedTradeDraft | null; skippedCancelled: boolean } {
  const joined = params.cardLines.map((l) => l.text).join(' ');
  if (CANCELLED_RE.test(joined)) {
    return { draft: null, skippedCancelled: true };
  }

  // Locate price line (`¥ 870`, `¥872.00`, `¥ 0.34`)
  let priceCents = 0;
  let priceLineY: number | null = null;
  for (const l of params.cardLines) {
    if (/押金/.test(l.text)) continue;
    const m = YUAN_RE.exec(l.text);
    if (m) {
      const cents = yuanToCents(m[1]);
      if (cents > 0) {
        priceCents = cents;
        priceLineY = l.y;
        break;
      }
    }
  }
  if (priceCents <= 0) {
    return { draft: null, skippedCancelled: false };
  }

  const wearHint = extractWearHintFromCard(params.cardLines);
  const badgeExt = extractExteriorBadgeFromCard(params.cardLines);
  const rawSkinName = extractSkinNameFromCard(
    params.cardLines,
    priceLineY,
    params.platform,
  );
  if (!rawSkinName) {
    return { draft: null, skippedCancelled: false };
  }

  const skinName = enrichSkinNameWithExterior(rawSkinName, wearHint, badgeExt);
  const std = resolveStandardSkinName(skinName, params.dictionary);
  const tradeDateStr =
    extractDateFromText(params.dateText) ??
    extractDateFromText(joined) ??
    formatDateYmd(
      new Date().getFullYear(),
      new Date().getMonth() + 1,
      new Date().getDate(),
    );

  const matchedAssetId =
    params.direction === 'SELL'
      ? matchRecognizedSkinToAsset(
          std?.cnName ?? skinName,
          wearHint,
          params.assets,
          params.dictionaryMap,
          std?.marketHashName,
        )
      : null;

  return {
    skippedCancelled: false,
    draft: {
      id: `loc-trd-${Date.now()}-${params.idx}-${Math.random().toString(36).slice(2, 6)}`,
      direction: params.direction,
      skinName: std?.cnName ?? skinName,
      canonicalMarketHashName: std?.marketHashName ?? null,
      canonicalCnName: std?.cnName ?? null,
      platform: params.platform,
      priceCents,
      applyPlatformFee: params.direction === 'SELL',
      tradeDateStr,
      wearHint,
      matchedAssetId,
      sourceImageUri: params.sourceImageUri ?? null,
      selected: true,
    },
  };
}

function parseRentalCard(params: {
  cardLines: readonly LocalOcrLine[];
  dateText: string;
  platform: TradingPlatformCode;
  assets: AssetRecord[];
  dictionary: ItemDictionaryRecord[];
  dictionaryMap: Record<string, ItemDictionaryRecord>;
  sourceImageUri?: string | null;
  idx: number;
}): { draft: RecognizedRentalDraft | null; skippedCancelled: boolean } {
  const joined = params.cardLines.map((l) => l.text).join(' ');
  if (CANCELLED_RE.test(joined)) {
    return { draft: null, skippedCancelled: true };
  }

  let status: RentalStatus = 'COMPLETED';
  if (/被买断|已买断|承租方自行买断/.test(joined)) {
    status = 'BOUGHT_OUT';
  } else if (/租赁中|出租中|转租中|归还中|还剩\d+天/.test(joined)) {
    status = 'ACTIVE';
  }

  let leaseDays = 0;
  let dailyRentCents = 0;
  let totalRentCents = 0;
  let depositCents = 0;
  let priceLineY: number | null = null;

  for (const l of params.cardLines) {
    const txt = l.text;

    // 1. UUYP deposit line: "押金: ¥1688.00" (strictly NEVER rent!)
    const depM = /押金\s*[:：]?\s*[¥￥]\s*(\d+(?:\.\d{1,2})?)/.exec(txt);
    if (depM) {
      depositCents = yuanToCents(depM[1]);
      continue;
    }

    // 2. UUYP rental summary line: "¥0.70/天 (共8天) | 共¥5.60"
    const uuypDaily = /[¥￥]\s*(\d+(?:\.\d{1,2})?)\s*\/\s*天/.exec(txt);
    if (uuypDaily) {
      dailyRentCents = yuanToCents(uuypDaily[1]);
      if (priceLineY === null || l.y < priceLineY) priceLineY = l.y;
    }
    const uuypDays = /共\s*(\d{1,3})\s*天/.exec(txt);
    if (uuypDays) {
      leaseDays = Number.parseInt(uuypDays[1], 10);
    }
    const uuypTotal = /共\s*[¥￥]\s*(\d+(?:\.\d{1,2})?)/.exec(txt);
    if (uuypTotal) {
      totalRentCents = yuanToCents(uuypTotal[1]);
    }

    // 3. ECO rental rate line: "¥ 0.96/天x8" or "¥0.96/天×8"
    const ecoRate = /[¥￥]\s*(\d+(?:\.\d{1,2})?)\s*\/\s*天\s*[x×*]\s*(\d{1,3})/i.exec(txt);
    if (ecoRate) {
      dailyRentCents = yuanToCents(ecoRate[1]);
      leaseDays = Number.parseInt(ecoRate[2], 10);
      if (priceLineY === null || l.y < priceLineY) priceLineY = l.y;
    }

    // 4. C5 rental days line: "出租8天，还剩7天" or "出租8天"
    const c5Days = /出租\s*(\d{1,3})\s*天/.exec(txt);
    if (c5Days) {
      leaseDays = Number.parseInt(c5Days[1], 10);
    }

    // 5. C5 rental earnings line: "收益 ¥ 2.88"
    const c5Total = /收益\s*[¥￥]\s*(\d+(?:\.\d{1,2})?)/.exec(txt);
    if (c5Total) {
      totalRentCents = yuanToCents(c5Total[1]);
    }

    // 6. ECO standalone total rent line (right-aligned "¥7.68", not "/天" and not "押金")
    if (
      params.platform === 'ECO' &&
      l.x >= 0.65 &&
      !/\/\s*天|押金/.test(txt)
    ) {
      const m = YUAN_RE.exec(txt);
      if (m) {
        totalRentCents = yuanToCents(m[1]);
        if (priceLineY === null || l.y < priceLineY) priceLineY = l.y;
      }
    }
  }

  if (leaseDays <= 0 && dailyRentCents > 0 && totalRentCents > 0) {
    leaseDays = Math.max(1, Math.round(totalRentCents / dailyRentCents));
  }
  if (leaseDays <= 0) leaseDays = 8;

  if (totalRentCents <= 0 && dailyRentCents > 0) {
    totalRentCents = dailyRentCents * leaseDays;
  }
  if (dailyRentCents <= 0 && totalRentCents > 0) {
    dailyRentCents = Math.max(1, Math.round(totalRentCents / leaseDays));
  }
  if (totalRentCents <= 0) {
    return { draft: null, skippedCancelled: false };
  }

  const wearHint = extractWearHintFromCard(params.cardLines);
  const badgeExt = extractExteriorBadgeFromCard(params.cardLines);
  // For C5 & ECO rentals, price sits on the right column at the same Y as the skin name,
  // so pass null for priceLineY (horizontal x-filter already isolates the middle title column)
  const effectivePriceY = params.platform === 'UUYP' ? priceLineY : null;
  const rawSkinName = extractSkinNameFromCard(
    params.cardLines,
    effectivePriceY,
    params.platform,
  );
  if (!rawSkinName) {
    return { draft: null, skippedCancelled: false };
  }

  const skinName = enrichSkinNameWithExterior(rawSkinName, wearHint, badgeExt);
  const std = resolveStandardSkinName(skinName, params.dictionary);
  const startDateStr =
    extractDateFromText(params.dateText) ??
    extractDateFromText(joined) ??
    formatDateYmd(
      new Date().getFullYear(),
      new Date().getMonth() + 1,
      new Date().getDate(),
    );

  const matchedAssetId = matchRecognizedSkinToAsset(
    std?.cnName ?? skinName,
    wearHint,
    params.assets,
    params.dictionaryMap,
    std?.marketHashName,
  );

  // Platform screenshots show gross rent before platform rental commission
  // (UUYP displays gross ¥0.70*8=¥5.60; C5/ECO have 0% base fee by default)
  return {
    skippedCancelled: false,
    draft: {
      id: `loc-rnt-${Date.now()}-${params.idx}-${Math.random().toString(36).slice(2, 6)}`,
      skinName: std?.cnName ?? skinName,
      canonicalMarketHashName: std?.marketHashName ?? null,
      canonicalCnName: std?.cnName ?? null,
      platform: params.platform,
      status,
      leaseDays,
      netRentCents: totalRentCents,
      grossRentCents: totalRentCents,
      dailyRentCents,
      depositCents: depositCents > 0 ? depositCents : undefined,
      applyPlatformFee: params.platform === 'UUYP',
      isSubleased: /转租/.test(joined),
      startDateStr,
      wearHint,
      matchedAssetId,
      sourceImageUri: params.sourceImageUri ?? null,
      selected: true,
    },
  };
}

/**
 * Pure deterministic 4-platform (BUFF / UUYP / C5 / ECO) offline OCR parser.
 * Converts bounding-box text lines from native ML Kit into structured BUY / SELL / RENTAL drafts.
 */
export function parseLocalOcrOrders(
  ocrResult: LocalOcrResult,
  options: {
    platformOverride?: AutoOrPlatform;
    kindOverride?: AutoOrOrderKind;
    assets: AssetRecord[];
    dictionary: ItemDictionaryRecord[];
    dictionaryMap: Record<string, ItemDictionaryRecord>;
    sourceImageUri?: string | null;
  },
): LocalOcrParseResult {
  const lines = normalizeLines(ocrResult.lines);
  const { platform, kind } = detectScreenshotPlatformAndKind(lines, {
    platform: options.platformOverride,
    kind: options.kindOverride,
  });

  const listStartY = findListStartY(lines);
  const bodyLines = lines.filter((l) => l.y >= listStartY - 0.004);

  const rentals: RecognizedRentalDraft[] = [];
  const trades: RecognizedTradeDraft[] = [];
  let skippedCancelledCount = 0;

  if (platform === 'UUYP' && kind === 'RENTAL') {
    const cards = splitUuypRentalCards(bodyLines);
    cards.forEach((card, idx) => {
      const res = parseRentalCard({
        cardLines: card.lines,
        dateText: card.startDateText,
        platform,
        assets: options.assets,
        dictionary: options.dictionary,
        dictionaryMap: options.dictionaryMap,
        sourceImageUri: options.sourceImageUri,
        idx,
      });
      if (res.skippedCancelled) skippedCancelledCount += 1;
      if (res.draft) rentals.push(res.draft);
    });
  } else if (platform === 'UUYP' && kind !== 'RENTAL') {
    const cards = splitUuypTradeCards(bodyLines);
    cards.forEach((card, idx) => {
      const res = parseTradeCard({
        cardLines: card.lines,
        dateText: card.dateText,
        platform,
        direction: kind,
        assets: options.assets,
        dictionary: options.dictionary,
        dictionaryMap: options.dictionaryMap,
        sourceImageUri: options.sourceImageUri,
        idx,
      });
      if (res.skippedCancelled) skippedCancelledCount += 1;
      if (res.draft) trades.push(res.draft);
    });
  } else {
    const cards = splitCardsByTopTimestamp(bodyLines);
    cards.forEach((card, idx) => {
      if (kind === 'RENTAL') {
        const res = parseRentalCard({
          cardLines: card.lines,
          dateText: card.timestampText,
          platform,
          assets: options.assets,
          dictionary: options.dictionary,
          dictionaryMap: options.dictionaryMap,
          sourceImageUri: options.sourceImageUri,
          idx,
        });
        if (res.skippedCancelled) skippedCancelledCount += 1;
        if (res.draft) rentals.push(res.draft);
      } else {
        const res = parseTradeCard({
          cardLines: card.lines,
          dateText: card.timestampText,
          platform,
          direction: kind,
          assets: options.assets,
          dictionary: options.dictionary,
          dictionaryMap: options.dictionaryMap,
          sourceImageUri: options.sourceImageUri,
          idx,
        });
        if (res.skippedCancelled) skippedCancelledCount += 1;
        if (res.draft) trades.push(res.draft);
      }
    });
  }

  return {
    detectedPlatform: platform,
    detectedKind: kind,
    rentals,
    trades,
    skippedCancelledCount,
  };
}
