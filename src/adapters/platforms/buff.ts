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
  type WebViewShortcut,
} from '@/adapters/platforms/types';

export type { WebViewShortcut };

export const BUFF_WHITELIST_DOMAINS = [
  'buff.163.com',
  '163.com',
  '126.net',
] as const;

export const BUFF_SHORTCUTS: WebViewShortcut[] = [
  { key: 'home', label: '登录/主页', url: 'https://buff.163.com/' },
  {
    key: 'buy',
    label: '购买记录',
    url: 'https://buff.163.com/market/buy_order/history?game=csgo',
  },
  {
    key: 'sell',
    label: '出售记录',
    url: 'https://buff.163.com/market/sell_order/history?game=csgo',
  },
  {
    key: 'wallet',
    label: '我的钱包',
    url: 'https://buff.163.com/user-center/asset/',
  },
];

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
      rawPayloadJson: JSON.stringify(item),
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
      rawPayloadJson: JSON.stringify(item),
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

/**
 * Strictly read-only active incremental pull script executed inside BUFF's
 * authenticated WebView session with 800~1400ms random jitter between pages.
 */
export function buildBuffActivePullScript(sinceOrderTimeSec: number): string {
  const safeSince = Math.max(0, Math.floor(sinceOrderTimeSec));
  return `(function(){
    var post = function(obj){
      if (window.ReactNativeWebView && window.ReactNativeWebView.postMessage) {
        window.ReactNativeWebView.postMessage(JSON.stringify(obj));
      }
    };
    var sleep = function(ms){ return new Promise(function(r){ setTimeout(r, ms); }); };
    var jitter = function(){ return 800 + Math.floor(Math.random() * 600); };

    async function run(){
      try {
        post({ type: 'SYNC_STATUS', text: '正在读取 BUFF 钱包余额...' });
        var wRes = await fetch('/api/asset/get_brief_asset', { credentials: 'include' });
        if (wRes.ok) {
          var wJson = await wRes.json();
          if (wJson && wJson.code === 'OK') {
            post({ type: 'SYNC_CHUNK', platform: 'BUFF', category: 'WALLET', payload: wJson });
          } else {
            post({ type: 'SYNC_ERROR', text: 'BUFF 未登录或会话已过期，请先在上方网页完成登录' });
            return;
          }
        }

        var targets = [
          { cat: 'BUY', label: '购买记录', url: '/api/market/buy_order/history?game=csgo&page_size=20&page_num=' },
          { cat: 'SELL', label: '出售记录', url: '/api/market/sell_order/history?game=csgo&page_size=20&page_num=' }
        ];

        for (var t = 0; t < targets.length; t++) {
          var cfg = targets[t];
          for (var page = 1; page <= 8; page++) {
            await sleep(jitter());
            post({ type: 'SYNC_STATUS', text: '正在增量读取 BUFF ' + cfg.label + '第 ' + page + ' 页...' });
            var res = await fetch(cfg.url + page, { credentials: 'include' });
            if (!res.ok) break;
            var json = await res.json();
            if (!json || json.code !== 'OK' || !json.data || !Array.isArray(json.data.items)) break;
            post({ type: 'SYNC_CHUNK', platform: 'BUFF', category: cfg.cat, payload: json });

            var items = json.data.items;
            if (items.length === 0) break;
            var oldest = items[items.length - 1];
            var oldestTs = Number(oldest.transact_time || oldest.created_time || 0);
            var totalPage = Number(json.data.total_page || page);
            if (page >= totalPage || (${safeSince} > 0 && oldestTs > 0 && oldestTs <= ${safeSince})) {
              break;
            }
          }
        }
        post({ type: 'SYNC_DONE', text: 'BUFF 增量读取完成，点击下方“写入本地账本”即可入库' });
      } catch (err) {
        post({ type: 'SYNC_ERROR', text: 'BUFF 拉取异常: ' + String(err) });
      }
    }
    run();
    true;
  })();`;
}
