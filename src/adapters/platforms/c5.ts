import {
  extractRecordList,
  readSteamAssetId,
  toCents,
  toUnixSec,
} from '@/adapters/platforms/shared/parsePrimitives';
import {
  hasExplicitTradeReversalFlag,
  isRejectedStatusText,
} from '@/adapters/platforms/tradeStatusGuard';
import {
  UnifiedRentalOrderDTO,
  UnifiedTradeOrderDTO,
  WalletBalanceDTO,
  WebViewShortcut,
} from '@/adapters/platforms/types';
import { isC5SubleasedOrderObject } from '@/adapters/platforms/c5Sublease';
import { RentalStatus } from '@/types/domain';

export const C5_WHITELIST_DOMAINS = [
  'c5game.com',
  'open.c5game.com',
  'openapi.c5game.com',
] as const;

export const C5_SHORTCUTS: WebViewShortcut[] = [
  { key: 'home', label: '登录/主页', url: 'https://www.c5game.com/' },
  { key: 'buy', label: '购买记录', url: 'https://www.c5game.com/user/order/buy' },
  { key: 'sell', label: '出售记录', url: 'https://www.c5game.com/user/order/sell' },
  { key: 'lease', label: '我的出租', url: 'https://www.c5game.com/user/lease' },
  { key: 'wallet', label: '我的钱包', url: 'https://www.c5game.com/user/wallet' },
];

const DAY = 86400;

const C5_LIST_KEYS = [
  'list',
  'records',
  'items',
  'orders',
  'orderList',
  'rows',
  'data',
  'result',
  'pageData',
] as const;

function extractList(rawJson: unknown): Record<string, unknown>[] {
  return extractRecordList(rawJson, C5_LIST_KEYS);
}

const C5_TRADE_STATUS_PREFIX = /^(?:订单|交易|购买|出售|买入|卖出|(?:buy|sell|sale|purchase|trade)[\s_-]+)/i;
const C5_REJECTED_TRADE_STATUS = /^(?:已?(?:取消|关闭|撤回|撤销|回滚)|已退款|退款成功|撤回成功|撤销成功|失败|cancelled|canceled|failed|failure|refunded|reversed|revoked|rolled[\s_-]*back|rejected)$/i;
const C5_COMPLETED_TRADE_STATUS =
  /^(?:已?完成|成功|已收货|待结算|结算中|保护中|资金保护中|交易保护中|success(?:ful)?|completed?|finished?|done|received|settling)$/i;

function getTradeStatuses(item: Record<string, unknown>): string[] {
  return [item.statusName, item.orderStatusName, item.status, item.orderStatus, item.state]
    .filter((value): value is string => typeof value === 'string')
    .map((value) => value.trim())
    .filter((value) => value !== '' && !/^\d+$/.test(value));
}

function getC5TradeAssets(item: Record<string, unknown>): Record<string, unknown>[] {
  if (!Array.isArray(item.orderAssetList)) return [];
  return item.orderAssetList.filter(
    (asset): asset is Record<string, unknown> =>
      asset !== null && typeof asset === 'object' && !Array.isArray(asset),
  );
}

const C5_REJECTED_ASSET_STATUSES = new Set(['11', '220']);

function isRejectedC5TradeAsset(asset: Record<string, unknown>): boolean {
  const assetStatus = asset.orderAssetStatus ?? asset.orderAssetOriginalStatus;
  const origAssetStatus = asset.orderAssetOriginalStatus;
  // C5 uses 11 for cancelled item rows, 220 for Steam trade-reversed rows, and 200 for delivered rows.
  return (
    (assetStatus !== undefined &&
      assetStatus !== null &&
      C5_REJECTED_ASSET_STATUSES.has(String(assetStatus))) ||
    (origAssetStatus !== undefined &&
      origAssetStatus !== null &&
      C5_REJECTED_ASSET_STATUSES.has(String(origAssetStatus))) ||
    Number(asset.reversedSide ?? 0) > 0 ||
    hasExplicitTradeReversalFlag(asset) ||
    getTradeStatuses(asset).some(
      (status) =>
        isRejectedStatusText(status) ||
        C5_REJECTED_TRADE_STATUS.test(
          status.replace(C5_TRADE_STATUS_PREFIX, '').trim(),
        ),
    )
  );
}

export function isRejectedC5TradePayload(rawPayloadJson: string | null): boolean {
  if (!rawPayloadJson) return false;

  let item: unknown;
  try {
    item = JSON.parse(rawPayloadJson);
  } catch {
    return false;
  }
  if (!item || typeof item !== 'object' || Array.isArray(item)) return false;

  const order = item as Record<string, unknown>;
  const assets = getC5TradeAssets(order);
  return (
    isRejectedC5TradeAsset(order) ||
    (Array.isArray(order.orderAssetList) && assets.length === order.orderAssetList.length &&
      assets.length > 0 && assets.every(isRejectedC5TradeAsset))
  );
}

function isCompletedC5Trade(
  item: Record<string, unknown>,
  direction: 'BUY' | 'SELL',
): boolean {
  if (isRejectedC5TradeAsset(item)) return false;

  const statuses = getTradeStatuses(item);
  const otherDirection = direction === 'BUY'
    ? /^(?:出售|卖出|sell|sale)/i
    : /^(?:购买|买入|buy|purchase)/i;
  if (statuses.length > 0) {
    return statuses.every(
      (status) => !otherDirection.test(status) &&
        C5_COMPLETED_TRADE_STATUS.test(status.replace(C5_TRADE_STATUS_PREFIX, '').trim()),
    );
  }

  const raw = item.status ?? item.orderStatus ?? item.state;
  return raw == null || raw === 2 || raw === 3 || raw === 10 || raw === '3' || raw === '10';
}

function mapC5LeaseStatus(item: Record<string, unknown>): RentalStatus | null {
  const raw = String(
    item.statusName ?? item.leaseStatusName ?? item.status ?? item.leaseStatus ?? '',
  ).toLowerCase();

  if (
    isRejectedStatusText(raw) ||
    raw.includes('取消') ||
    raw.includes('撤回') ||
    raw.includes('撤销') ||
    raw.includes('回滚') ||
    raw.includes('退款') ||
    raw.includes('cancel') ||
    raw.includes('失败') ||
    raw.includes('revers') ||
    raw.includes('revok') ||
    raw.includes('rollback') ||
    raw.includes('refund')
  ) {
    return null;
  }
  const hasReturnedOrForwarded =
    raw.includes('已完成') ||
    raw.includes('已归还') ||
    raw.includes('已转交') ||
    raw.includes('已转租') ||
    raw.includes('逾期归还') ||
    raw.includes('逾期赔付') ||
    raw.includes('forwarded') ||
    raw.includes('ended') ||
    raw.includes('completed') ||
    raw === 'finish' ||
    String(item.status) === '21';

  if (
    !hasReturnedOrForwarded &&
    (raw.includes('买断') || raw.includes('buyout') || raw === 'bought_out')
  ) {
    return 'BOUGHT_OUT';
  }
  if (
    !hasReturnedOrForwarded &&
    (/全赔|违约全赔|丢失赔付|买断赔付/.test(raw) || raw === 'compensated')
  ) {
    return 'COMPENSATED';
  }
  if (raw.includes('归还中') || raw.includes('returning')) {
    return 'RETURNING';
  }
  if (hasReturnedOrForwarded) {
    return 'COMPLETED';
  }
  return 'ACTIVE';
}

function extractC5BatchCount(rawVal: unknown): number {
  if (rawVal === null || rawVal === undefined || rawVal === '') return 0;
  const n = Number(rawVal);
  return Number.isInteger(n) && n > 0 && n <= 500 ? n : 0;
}

function isC5WearlessValue(wear: string | null | undefined): boolean {
  return !wear || wear.trim() === '' || Number(wear) === 0;
}

function parseC5TradeList(
  rawJson: unknown,
  direction: 'BUY' | 'SELL',
): UnifiedTradeOrderDTO[] {
  const list = extractList(rawJson);
  const nowSec = Math.floor(Date.now() / 1000);
  const out: UnifiedTradeOrderDTO[] = [];

  for (const item of list) {
    if (!isCompletedC5Trade(item, direction)) continue;

    // Skip non-CS2 orders when appId is present
    if (
      item.appId !== undefined &&
      item.appId !== null &&
      Number(item.appId) !== 0 &&
      Number(item.appId) !== 730
    ) {
      continue;
    }

    const baseOrderId = String(
      item.orderId ?? item.orderNo ?? item.id ?? '',
    ).trim();
    if (!baseOrderId) continue;

    // Real C5 web API nests items inside `orderAssetList[]`; OpenAPI may be flat
    const nestedAssets = getC5TradeAssets(item);
    const assetEntries = nestedAssets.length > 0 ? nestedAssets : [item];
    const orderTotalCents = toCents(
      item.orderAssetTotalPrice ??
        item.totalAmount ??
        item.orderPrice ??
        item.actualAmount ??
        item.amount,
    );
    const explicitCount =
      [
        item.orderAssetNum,
        item.productCount,
        item.goodsCount,
        item.totalNum,
        item.num,
        item.count,
        item.quantity,
      ]
        .map(extractC5BatchCount)
        .find((n) => n > 0) ?? 0;

    const totalOrderFeeCents = toCents(
      item.orderAssetTotalFee ?? item.fee ?? item.serviceFee ?? item.commission,
    );
    const totalOrderIncomeCents = toCents(
      item.orderAssetIncome ?? item.income ?? item.receiveAmount ?? item.netAmount,
    );
    const rawEndTime = Number(item.orderEndTime ?? 0);
    const tradeTime = toUnixSec(
      rawEndTime > 0
        ? rawEndTime
        : (item.orderCreateTime ??
            item.finishTime ??
            item.updateTime ??
            item.createTime ??
            item.orderTime),
      nowSec,
    );

    const parsedEntries: UnifiedTradeOrderDTO[] = [];

    for (let idx = 0; idx < assetEntries.length; idx++) {
      const oa = assetEntries[idx];
      if (isRejectedC5TradeAsset(oa)) continue;
      if (
        oa.appId !== undefined &&
        oa.appId !== null &&
        Number(oa.appId) !== 0 &&
        Number(oa.appId) !== 730
      ) {
        continue;
      }

      const marketHashName = String(
        oa.marketHashName ??
          oa.market_hash_name ??
          oa.itemMarketHashName ??
          item.marketHashName ??
          item.market_hash_name ??
          oa.itemName ??
          item.itemName ??
          '',
      ).trim();
      if (!marketHashName) continue;

      const cnName = String(
        oa.name ??
          oa.shortName ??
          oa.itemName ??
          item.itemName ??
          item.cnName ??
          marketHashName,
      ).trim();

      const rawItemId = oa.itemId ?? item.itemId ?? item.productId;
      const platformGoodsId =
        rawItemId !== undefined && rawItemId !== null
          ? String(rawItemId)
          : undefined;

      const assetInfo = (oa.assetInfo ?? {}) as Record<string, unknown>;
      const wearVal =
        assetInfo.wear ??
        oa.wear ??
        oa.paintWear ??
        item.wear ??
        item.paintWear ??
        item.paint_wear ??
        item.abrade;
      const paintWearRaw =
        wearVal !== undefined && wearVal !== null && String(wearVal).trim() !== ''
          ? String(wearVal).trim()
          : null;

      const rawSeed =
        assetInfo.paintSeed ??
        oa.paintSeed ??
        item.paintSeed ??
        item.paint_seed ??
        item.seed;
      const parsedSeed =
        rawSeed !== undefined && rawSeed !== null && rawSeed !== ''
          ? Number.parseInt(String(rawSeed), 10)
          : null;
      const paintSeed =
        parsedSeed !== null && Number.isInteger(parsedSeed) ? parsedSeed : null;

      const grossAmountCents = toCents(
        oa.orderAssetPrice ??
          oa.price ??
          item.orderAssetTotalPrice ??
          item.price ??
          item.orderPrice ??
          item.actualAmount ??
          item.amount,
      );
      if (grossAmountCents <= 0) continue;

      const externalOrderId =
        assetEntries.length > 1
          ? `${baseOrderId}_${String(oa.orderAssetId ?? idx)}`
          : baseOrderId;

      parsedEntries.push({
        platform: 'C5',
        externalOrderId,
        direction,
        marketHashName,
        cnName,
        platformGoodsId,
        steamAssetId: readSteamAssetId(assetInfo.assetId),
        originalSteamAssetId: readSteamAssetId(assetInfo.originalAssetId),
        paintWearRaw,
        paintSeed,
        grossAmountCents,
        feeCents: 0,
        netAmountCents: grossAmountCents,
        tradeTime,
        rawPayloadJson: JSON.stringify(item),
      });
    }

    if (parsedEntries.length === 0) continue;

    const first = parsedEntries[0];
    const isHomogeneousWearless = parsedEntries.every(
      (entry) =>
        entry.marketHashName === first.marketHashName &&
        isC5WearlessValue(entry.paintWearRaw),
    );
    const previewSumCents = parsedEntries.reduce(
      (sum, entry) => sum + entry.grossAmountCents,
      0,
    );
    const uniformUnitCents = parsedEntries.every(
      (entry) => entry.grossAmountCents === first.grossAmountCents,
    )
      ? first.grossAmountCents
      : 0;

    let targetCount = parsedEntries.length;
    if (isHomogeneousWearless && explicitCount > parsedEntries.length) {
      targetCount = explicitCount;
    } else if (
      isHomogeneousWearless &&
      uniformUnitCents > 0 &&
      orderTotalCents > previewSumCents
    ) {
      const inferred = Math.round(orderTotalCents / uniformUnitCents);
      if (
        inferred > parsedEntries.length &&
        inferred <= 500 &&
        Math.abs(orderTotalCents - inferred * uniformUnitCents) <= inferred
      ) {
        targetCount = inferred;
      }
    }

    const finalEntries: UnifiedTradeOrderDTO[] = parsedEntries.map((entry) => ({
      ...entry,
    }));

    if (targetCount > parsedEntries.length) {
      if (
        parsedEntries.length === 1 &&
        orderTotalCents > 0 &&
        parsedEntries[0].grossAmountCents === orderTotalCents
      ) {
        const baseEach = Math.floor(orderTotalCents / targetCount);
        const rem = orderTotalCents - baseEach * targetCount;
        finalEntries[0].grossAmountCents = baseEach;
        for (let idx = 1; idx < targetCount; idx++) {
          const isLast = idx === targetCount - 1;
          finalEntries.push({
            ...first,
            externalOrderId: `${baseOrderId}_batch_${idx + 1}`,
            steamAssetId: null,
            originalSteamAssetId: null,
            grossAmountCents: baseEach + (isLast ? rem : 0),
            feeCents: 0,
            netAmountCents: baseEach + (isLast ? rem : 0),
          });
        }
      } else {
        const remaining = targetCount - parsedEntries.length;
        const unitFallback = uniformUnitCents || first.grossAmountCents;
        const remainingGrossTotal =
          orderTotalCents > previewSumCents
            ? orderTotalCents - previewSumCents
            : remaining * unitFallback;
        const baseEach = Math.floor(remainingGrossTotal / remaining);
        const rem = remainingGrossTotal - baseEach * remaining;
        for (let idx = parsedEntries.length; idx < targetCount; idx++) {
          const isLast = idx === targetCount - 1;
          const grossCents = baseEach + (isLast ? rem : 0);
          finalEntries.push({
            ...first,
            externalOrderId: `${baseOrderId}_batch_${idx + 1}`,
            steamAssetId: null,
            originalSteamAssetId: null,
            grossAmountCents: grossCents,
            feeCents: 0,
            netAmountCents: grossCents,
          });
        }
      }
    }

    const baseFee = Math.floor(totalOrderFeeCents / finalEntries.length);
    const feeRem = totalOrderFeeCents - baseFee * finalEntries.length;
    const distributeIncome =
      direction === 'SELL' &&
      totalOrderIncomeCents > 0 &&
      (finalEntries.length === 1 || isHomogeneousWearless);
    const baseIncome = distributeIncome
      ? Math.floor(totalOrderIncomeCents / finalEntries.length)
      : 0;
    const incomeRem = distributeIncome
      ? totalOrderIncomeCents - baseIncome * finalEntries.length
      : 0;

    for (let idx = 0; idx < finalEntries.length; idx++) {
      const isLast = idx === finalEntries.length - 1;
      const entryFee = baseFee + (isLast ? feeRem : 0);
      finalEntries[idx].feeCents = entryFee;
      if (direction === 'SELL') {
        finalEntries[idx].netAmountCents = distributeIncome
          ? baseIncome + (isLast ? incomeRem : 0)
          : Math.max(0, finalEntries[idx].grossAmountCents - entryFee);
      } else {
        finalEntries[idx].netAmountCents =
          finalEntries[idx].grossAmountCents + entryFee;
      }
    }

    out.push(...finalEntries);
  }

  return out;
}

export function parseC5BuyOrders(rawJson: unknown): UnifiedTradeOrderDTO[] {
  return parseC5TradeList(rawJson, 'BUY');
}

export function parseC5SellOrders(rawJson: unknown): UnifiedTradeOrderDTO[] {
  return parseC5TradeList(rawJson, 'SELL');
}

export function parseC5LeaseOrders(rawJson: unknown): UnifiedRentalOrderDTO[] {
  const list = extractList(rawJson);
  const nowSec = Math.floor(Date.now() / 1000);
  const out: UnifiedRentalOrderDTO[] = [];

  for (const item of list) {
    if (isRejectedC5TradeAsset(item)) continue;
    const nestedAssets = Array.isArray(item.orderAssetList)
      ? item.orderAssetList.filter(
          (x): x is Record<string, unknown> => !!x && typeof x === 'object',
        )
      : [];
    const assetEntries = nestedAssets.length > 0 ? nestedAssets : [item];

    const baseLeaseId = String(
      item.leaseOrderId ?? item.orderNo ?? item.orderId ?? item.id ?? '',
    ).trim();
    if (!baseLeaseId) continue;

    for (let idx = 0; idx < assetEntries.length; idx++) {
      const oa = assetEntries[idx];
      if (isRejectedC5TradeAsset(oa)) continue;
      if (
        oa.appId !== undefined &&
        oa.appId !== null &&
        Number(oa.appId) !== 0 &&
        Number(oa.appId) !== 730
      ) {
        continue;
      }

      const hasLeaseSignal =
        item.leaseOrderId !== undefined ||
        item.leaseDays !== undefined ||
        item.dailyRent !== undefined ||
        item.dayRent !== undefined ||
        item.rentPerDay !== undefined ||
        item.totalRent !== undefined ||
        item.deposit !== undefined ||
        item.depositAmount !== undefined ||
        item.leaseStatus !== undefined ||
        item.leaseStatusName !== undefined ||
        oa.deposit !== undefined ||
        oa.days !== undefined ||
        oa.actualPay !== undefined ||
        oa.status === 'LESSEEING' ||
        /租|归还|买断/.test(String(item.statusName ?? ''));
      if (!hasLeaseSignal) continue;

      const status = mapC5LeaseStatus({
        statusName: item.statusName ?? oa.statusName,
        leaseStatusName: item.leaseStatusName,
        status: oa.status ?? item.status,
        leaseStatus: item.leaseStatus,
      });
      if (!status) continue;

      const marketHashName = String(
        oa.marketHashName ??
          oa.market_hash_name ??
          item.marketHashName ??
          item.market_hash_name ??
          oa.name ??
          item.itemName ??
          '',
      ).trim();
      if (!marketHashName) continue;

      const cnName = String(
        oa.name ?? oa.itemName ?? item.itemName ?? item.cnName ?? marketHashName,
      ).trim();
      const rawItemId = oa.itemId ?? item.itemId;
      const platformGoodsId =
        rawItemId !== undefined && rawItemId !== null
          ? String(rawItemId)
          : undefined;

      const assetInfo = (oa.assetInfo ?? {}) as Record<string, unknown>;
      const wearVal =
        assetInfo.wear ?? oa.wear ?? item.wear ?? item.paintWear ?? item.abrade;
      const paintWearRaw =
        wearVal !== undefined && wearVal !== null && String(wearVal).trim() !== ''
          ? String(wearVal).trim()
          : null;

      const rawSeed =
        assetInfo.paintSeed ?? oa.paintSeed ?? item.paintSeed ?? item.paint_seed ?? item.seed;
      const parsedSeed =
        rawSeed !== undefined && rawSeed !== null && rawSeed !== ''
          ? Number.parseInt(String(rawSeed), 10)
          : null;
      const paintSeed =
        parsedSeed !== null && Number.isInteger(parsedSeed) ? parsedSeed : null;

      const leaseDays = Math.max(
        1,
        Number.parseInt(
          String(oa.realDays ?? oa.orderDays ?? oa.days ?? item.leaseDays ?? item.days ?? 8),
          10,
        ) || 8,
      );
      const dailyRentCents = toCents(
        oa.price ?? oa.dailyRent ?? item.dailyRent ?? item.dayRent ?? item.rentPerDay ?? item.unitPrice,
      );
      const explicitGross = toCents(
        oa.actualPay ?? oa.totalRent ?? item.totalRent ?? item.rentAmount ?? item.totalAmount,
      );
      const grossRentCents =
        explicitGross > 0 ? explicitGross : dailyRentCents * leaseDays;
      const platformFeeCents = toCents(oa.fee ?? item.fee ?? item.serviceFee);
      const explicitNet = toCents(oa.netRent ?? item.netRent ?? item.income);
      const netRentCents =
        explicitNet > 0 ? explicitNet : Math.max(0, grossRentCents - platformFeeCents);

      const depositCents = toCents(
        oa.deposit ?? item.deposit ?? item.depositAmount,
      );
      const compensationCents = toCents(
        oa.compensation ?? item.compensation ?? item.penaltyAmount,
      );

      const startTime = toUnixSec(
        item.orderCreateTime ?? item.startTime ?? item.leaseStartTime ?? item.createTime,
        nowSec,
      );
      const expectedEndTime = toUnixSec(
        item.endTime ?? item.expectedEndTime,
        startTime + leaseDays * DAY,
      );
      const actualReturnTime =
        status === 'COMPLETED' || status === 'BOUGHT_OUT' || status === 'COMPENSATED'
          ? toUnixSec(item.returnTime ?? item.actualReturnTime ?? item.finishTime, expectedEndTime)
          : null;
      const isForwarded = isC5SubleasedOrderObject(item, oa);
      const cooldownEndTime =
        status === 'COMPLETED' && !isForwarded && actualReturnTime !== null
          ? actualReturnTime + 8 * DAY
          : null;

      const externalLeaseId =
        assetEntries.length > 1
          ? `${baseLeaseId}_${String(oa.orderAssetId ?? idx)}`
          : baseLeaseId;

      out.push({
        platform: 'C5',
        externalLeaseId,
        status,
        marketHashName,
        cnName,
        platformGoodsId,
        steamAssetId: readSteamAssetId(assetInfo.assetId),
        originalSteamAssetId: readSteamAssetId(assetInfo.originalAssetId),
        paintWearRaw,
        paintSeed,
        leaseDays,
        dailyRentCents:
          dailyRentCents > 0 ? dailyRentCents : Math.round(grossRentCents / leaseDays),
        grossRentCents,
        platformFeeCents,
        netRentCents,
        depositCents,
        compensationCents,
        startTime,
        expectedEndTime,
        actualReturnTime,
        cooldownEndTime,
        sourceUpdatedAt: toUnixSec(item.updateTime ?? item.updatedAt ?? item.modifyTime, 0) || null,
        rawPayloadJson: JSON.stringify(item),
      });
    }
  }

  return out;
}

export function parseC5Wallet(rawJson: unknown): WalletBalanceDTO | null {
  if (!rawJson || typeof rawJson !== 'object') return null;
  const root = rawJson as Record<string, unknown>;
  const data = (root.data ?? root) as Record<string, unknown>;

  const hasFields =
    data.totalAmount !== undefined ||
    data.totalAssets !== undefined ||
    data.totalBalance !== undefined ||
    data.allAmount !== undefined ||
    data.moneyAmount !== undefined ||
    data.canWithdrawAmount !== undefined ||
    data.balance !== undefined ||
    data.availableBalance !== undefined ||
    data.money !== undefined ||
    data.freezeBalance !== undefined ||
    data.tradeSettleAmount !== undefined ||
    data.depositAmount !== undefined;
  if (!hasFields) return null;

  const explicitTotal =
    data.totalAmount ?? data.totalAssets ?? data.totalBalance ?? data.allAmount;
  const totalBalanceCents =
    explicitTotal !== undefined && explicitTotal !== null && explicitTotal !== ''
      ? toCents(explicitTotal)
      : toCents(
          data.moneyAmount ??
            data.canWithdrawAmount ??
            data.availableBalance ??
            data.balance ??
            data.money,
        ) +
        toCents(
          data.fastAmount ??
            data.secondAmount ??
            data.quickAmount ??
            data.fastWithdrawAmount ??
            data.instantAmount ??
            data.flashAmount,
        ) +
        toCents(
          data.depositAmount ??
            data.cantWithdrawAmount ??
            data.freezeBalance ??
            data.frozenBalance ??
            data.freezeMoney,
        ) +
        toCents(
          data.tradeSettleAmount ??
            data.pendingRent ??
            data.unsettledRent ??
            data.waitSettleRent,
        );

  return {
    platform: 'C5',
    availableBalanceCents: totalBalanceCents,
    frozenBalanceCents: 0,
    pendingRentCents: 0,
    fetchedAt: Math.floor(Date.now() / 1000),
  };
}

/**
 * Strictly read-only active pull helper for C5GAME WebView fallback.
 */
export function buildC5ActivePullScript(_sinceOrderTimeSec: number): string {
  return `(function(){
    var post = function(obj){
      if (window.ReactNativeWebView && window.ReactNativeWebView.postMessage) {
        window.ReactNativeWebView.postMessage(JSON.stringify(obj));
      }
    };
    post({
      type: 'SYNC_DONE',
      text: 'C5GAME 只读拦截已就绪！请依次点击上方「购买记录」「出售记录」「我的出租」「我的钱包」翻页浏览，数据会自动静默捕获'
    });
    true;
  })();`;
}
