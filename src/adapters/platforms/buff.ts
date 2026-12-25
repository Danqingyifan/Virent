import {
  toCents,
  toUnixSec,
} from '@/adapters/platforms/shared/parsePrimitives';
import {
  hasExplicitTradeReversalFlag,
  isRejectedStatusText,
} from '@/adapters/platforms/tradeStatusGuard';
import {
  UnifiedTradeOrderDTO,
  WalletBalanceDTO,
} from '@/adapters/platforms/types';

export const BUFF_WHITELIST_DOMAINS = [
  'buff.163.com',
  '163.com',
  '126.net',
] as const;

function isCompletedBuffState(state: unknown): boolean {
  if (state === 3 || state === '3') return true;
  if (typeof state === 'string') {
    const normalized = state.trim().toLowerCase();
    return (
      normalized === 'success' ||
      normalized === 'completed' ||
      normalized === 'delivered' ||
      normalized === 'received' ||
      normalized === 'settling' ||
      normalized === 'trade_protected' ||
      normalized === 'protected'
    );
  }
  return false;
}

function isRejectedBuffTrade(item: Record<string, unknown>): boolean {
  if (hasExplicitTradeReversalFlag(item)) return true;
  const statusTexts = [
    item.state_text,
    item.state_toast,
    item.status_text,
    item.trade_status_text,
    item.order_status_text,
  ].filter((v): v is string => typeof v === 'string' && v.trim() !== '');
  if (statusTexts.some(isRejectedStatusText)) return true;
  return item.state !== undefined && !isCompletedBuffState(item.state);
}

export function isRejectedBuffTradePayload(
  rawPayloadJson: string | null,
): boolean {
  if (!rawPayloadJson) return false;
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawPayloadJson);
  } catch {
    return false;
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return false;
  }
  return isRejectedBuffTrade(parsed as Record<string, unknown>);
}

function extractBuffOrderFields(
  item: Record<string, unknown>,
  goodsInfos: Record<string, Record<string, unknown>>,
) {
  const goodsId = item.goods_id !== undefined ? String(item.goods_id) : undefined;
  const inlineInfo = (item.goods_info ?? {}) as Record<string, unknown>;
  const mapInfo = goodsId ? goodsInfos[goodsId] ?? {} : {};
  const assetInfo = (item.asset_info ?? {}) as Record<string, unknown>;
  const assetInner = (assetInfo.info ?? {}) as Record<string, unknown>;
  const phaseData = (assetInner.phase_data ?? {}) as Record<string, unknown>;

  const marketHashName = String(
    item.market_hash_name ||
      mapInfo.market_hash_name ||
      inlineInfo.market_hash_name ||
      mapInfo.name ||
      inlineInfo.name ||
      '',
  ).trim();

  const cnName = String(
    mapInfo.name || inlineInfo.name || item.goods_name || marketHashName,
  ).trim();

  const paintWearRaw =
    assetInfo.paintwear !== undefined && assetInfo.paintwear !== null
      ? String(assetInfo.paintwear)
      : item.paintwear !== undefined && item.paintwear !== null
        ? String(item.paintwear)
        : null;

  const rawSeed = assetInner.paintseed ?? assetInfo.paintseed ?? item.paintseed;
  const paintSeed =
    rawSeed !== undefined && rawSeed !== null && rawSeed !== ''
      ? Number.parseInt(String(rawSeed), 10)
      : null;

  const phaseTag =
    typeof phaseData.name === 'string' && phaseData.name.trim()
      ? phaseData.name.trim()
      : null;

  return {
    goodsId,
    marketHashName,
    cnName,
    paintWearRaw,
    paintSeed: paintSeed !== null && Number.isInteger(paintSeed) ? paintSeed : null,
    phaseTag,
  };
}

export function parseBuffBuyHistory(rawJson: unknown): UnifiedTradeOrderDTO[] {
  if (!rawJson || typeof rawJson !== 'object') return [];
  const root = rawJson as Record<string, unknown>;
  const data = (root.data ?? root) as Record<string, unknown>;
  const items = Array.isArray(data.items) ? data.items : [];
  const goodsInfos =
    data.goods_infos && typeof data.goods_infos === 'object'
      ? (data.goods_infos as Record<string, Record<string, unknown>>)
      : {};

  const nowSec = Math.floor(Date.now() / 1000);
  const out: UnifiedTradeOrderDTO[] = [];

  for (const rawItem of items) {
    if (!rawItem || typeof rawItem !== 'object') continue;
    const item = rawItem as Record<string, unknown>;
    if (isRejectedBuffTrade(item)) continue;

    const externalOrderId = String(item.id ?? item.bill_order_id ?? '').trim();
    if (!externalOrderId) continue;

    const meta = extractBuffOrderFields(item, goodsInfos);
    if (!meta.marketHashName) continue;

    const grossAmountCents = toCents(item.price ?? item.order_amount);
    if (grossAmountCents <= 0) continue;

    const feeCents = toCents(item.fee);
    const netAmountCents = grossAmountCents + feeCents;
    const tradeTime = toUnixSec(
      item.transact_time ?? item.created_time ?? item.updated_time,
      nowSec,
    );

    const goodsInfo = meta.goodsId ? goodsInfos[meta.goodsId] : undefined;
    const storedItem =
      goodsInfo && !item.goods_info
        ? { ...item, goods_info: goodsInfo }
        : !item.market_hash_name && !item.goods_info
          ? {
              ...item,
              goods_info: {
                market_hash_name: meta.marketHashName,
                name: meta.cnName,
              },
            }
          : item;

    out.push({
      platform: 'BUFF',
      externalOrderId,
      direction: 'BUY',
      marketHashName: meta.marketHashName,
      cnName: meta.cnName,
      platformGoodsId: meta.goodsId,
      paintWearRaw: meta.paintWearRaw,
      paintSeed: meta.paintSeed,
      phaseTag: meta.phaseTag,
      grossAmountCents,
      feeCents,
      netAmountCents,
      tradeTime,
      rawPayloadJson: JSON.stringify(storedItem),
    });
  }

  return out;
}

export function parseBuffSellHistory(rawJson: unknown): UnifiedTradeOrderDTO[] {
  if (!rawJson || typeof rawJson !== 'object') return [];
  const root = rawJson as Record<string, unknown>;
  const data = (root.data ?? root) as Record<string, unknown>;
  const items = Array.isArray(data.items) ? data.items : [];
  const goodsInfos =
    data.goods_infos && typeof data.goods_infos === 'object'
      ? (data.goods_infos as Record<string, Record<string, unknown>>)
      : {};

  const nowSec = Math.floor(Date.now() / 1000);
  const out: UnifiedTradeOrderDTO[] = [];

  for (const rawItem of items) {
    if (!rawItem || typeof rawItem !== 'object') continue;
    const item = rawItem as Record<string, unknown>;
    if (isRejectedBuffTrade(item)) continue;

    const externalOrderId = String(item.id ?? item.bill_order_id ?? '').trim();
    if (!externalOrderId) continue;

    const meta = extractBuffOrderFields(item, goodsInfos);
    if (!meta.marketHashName) continue;

    const grossAmountCents = toCents(item.price ?? item.order_amount);
    const incomeCents = toCents(item.income);
    const explicitFee = toCents(item.fee);
    const netAmountCents =
      incomeCents > 0 ? incomeCents : Math.max(0, grossAmountCents - explicitFee);
    const feeCents =
      explicitFee > 0 ? explicitFee : Math.max(0, grossAmountCents - netAmountCents);

    if (netAmountCents <= 0) continue;

    const tradeTime = toUnixSec(
      item.transact_time ?? item.created_time ?? item.updated_time,
      nowSec,
    );

    const goodsInfo = meta.goodsId ? goodsInfos[meta.goodsId] : undefined;
    const storedItem =
      goodsInfo && !item.goods_info
        ? { ...item, goods_info: goodsInfo }
        : !item.market_hash_name && !item.goods_info
          ? {
              ...item,
              goods_info: {
                market_hash_name: meta.marketHashName,
                name: meta.cnName,
              },
            }
          : item;

    out.push({
      platform: 'BUFF',
      externalOrderId,
      direction: 'SELL',
      marketHashName: meta.marketHashName,
      cnName: meta.cnName,
      platformGoodsId: meta.goodsId,
      paintWearRaw: meta.paintWearRaw,
      paintSeed: meta.paintSeed,
      phaseTag: meta.phaseTag,
      grossAmountCents,
      feeCents,
      netAmountCents,
      tradeTime,
      rawPayloadJson: JSON.stringify(storedItem),
    });
  }

  return out;
}

export function parseBuffWallet(rawJson: unknown): WalletBalanceDTO | null {
  if (!rawJson || typeof rawJson !== 'object') return null;
  const root = rawJson as Record<string, unknown>;
  const data = (root.data ?? root) as Record<string, unknown>;

  const hasTotalFields =
    data.total_amount !== undefined || data.totalAmount !== undefined;
  const hasBriefFields =
    data.alipay_amount !== undefined ||
    data.bankcard_amount !== undefined ||
    data.epay_amount !== undefined ||
    data.cash_amount !== undefined;
  const hasSimpleFields =
    data.balance !== undefined || data.freeze_balance !== undefined;

  if (!hasTotalFields && !hasBriefFields && !hasSimpleFields) return null;

  const explicitTotal = data.total_amount ?? data.totalAmount;
  const totalBalanceCents =
    explicitTotal !== undefined && explicitTotal !== null && explicitTotal !== ''
      ? toCents(explicitTotal)
      : (hasBriefFields
          ? toCents(data.alipay_amount) +
            toCents(data.bankcard_amount) +
            toCents(data.epay_amount) +
            toCents(data.cash_amount)
          : toCents(data.balance)) +
        toCents(data.frozen_amount ?? data.freeze_balance ?? data.frozen_balance);

  return {
    platform: 'BUFF',
    availableBalanceCents: totalBalanceCents,
    frozenBalanceCents: 0,
    pendingRentCents: 0,
    fetchedAt: Math.floor(Date.now() / 1000),
  };
}
