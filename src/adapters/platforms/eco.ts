import {
  DEFAULT_MIN_VALID_UNIX_SEC,
  extractRecordList,
  toCents,
  toUnixSec as parseUnixSec,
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
import { RentalStatus } from '@/types/domain';

export const ECO_WHITELIST_DOMAINS = [
  'ecosteam.cn',
  'api.ecosteam.cn',
] as const;

export const ECO_SHORTCUTS: WebViewShortcut[] = [
  { key: 'home', label: '登录/主页', url: 'https://www.ecosteam.cn/' },
  { key: 'buy', label: '购买记录', url: 'https://www.ecosteam.cn/user/buy-order' },
  { key: 'sell', label: '出售记录', url: 'https://www.ecosteam.cn/user/sell-order' },
  { key: 'lease', label: '我的租赁', url: 'https://www.ecosteam.cn/user/lease' },
  { key: 'wallet', label: '我的钱包', url: 'https://www.ecosteam.cn/user/wallet' },
];

const DAY = 86400;

// ---------------------------------------------------------------------------
// ECOSteam Payload Parsers
// ---------------------------------------------------------------------------

const toUnixSec = (raw: unknown, fallbackSec: number): number =>
  parseUnixSec(raw, fallbackSec, { minValidSec: DEFAULT_MIN_VALID_UNIX_SEC });

const ECO_LIST_KEYS = [
  'PageResult',
  'List',
  'list',
  'Items',
  'items',
  'Orders',
  'orders',
  'orderList',
  'rows',
  'records',
  'StatusData',
  'ResultData',
  'resultData',
  'data',
  'result',
  'pageData',
] as const;

function extractEcoList(rawJson: unknown): Record<string, unknown>[] {
  return extractRecordList(rawJson, ECO_LIST_KEYS, 0, 5);
}

function pickValidEcoGoodsId(...candidates: unknown[]): string | undefined {
  for (const raw of candidates) {
    if (raw === undefined || raw === null) continue;
    const s = String(raw).trim();
    if (
      !s ||
      s === '0' ||
      s === '-1' ||
      s.toLowerCase() === 'null' ||
      s.toLowerCase() === 'undefined'
    ) {
      continue;
    }
    return s;
  }
  return undefined;
}

function unwrapEcoData(rawJson: unknown): unknown {
  if (!rawJson || typeof rawJson !== 'object') return rawJson;
  const root = rawJson as Record<string, unknown>;
  const statusData = (root.StatusData ?? root.statusData) as
    | Record<string, unknown>
    | undefined;
  if (statusData && typeof statusData === 'object') {
    if (statusData.ResultData !== undefined) return statusData.ResultData;
    if (statusData.resultData !== undefined) return statusData.resultData;
    return statusData;
  }
  if (root.ResultData !== undefined) return root.ResultData;
  if (root.resultData !== undefined) return root.resultData;
  if (root.data !== undefined) return root.data;
  return root;
}

function isRejectedEcoTrade(
  item: Record<string, unknown>,
  isLease = false,
): boolean {
  if (item.CancelType !== undefined && Number(item.CancelType) > 0) {
    return true;
  }
  if (hasExplicitTradeReversalFlag(item)) {
    return true;
  }
  if (!isLease) {
    const refundAmt = Number(item.RefundAmount ?? 0);
    const finishTotal = Number(item.FinishTotal ?? 0);
    if (
      Number.isFinite(refundAmt) &&
      refundAmt > 0 &&
      Number.isFinite(finishTotal) &&
      finishTotal > 0 &&
      refundAmt >= finishTotal * 0.99
    ) {
      return true;
    }
  }
  const statusTexts = [
    item.CurrentReasons,
    item.OrderStateName,
    item.StatusName,
    item.Tips,
    item.OrderState,
    item.status,
  ].filter((v): v is string => typeof v === 'string' && v.trim() !== '');
  return statusTexts.some(isRejectedStatusText);
}

export function isRejectedEcoTradePayload(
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
  const rec = parsed as Record<string, unknown>;
  if (isRejectedEcoTrade(rec)) return true;
  if (Array.isArray(rec.Assets) && rec.Assets.length > 0) {
    const validAssets = rec.Assets.filter(
      (a): a is Record<string, unknown> =>
        a !== null && typeof a === 'object' && !Array.isArray(a),
    );
    if (
      validAssets.length === rec.Assets.length &&
      validAssets.every((asset) => isRejectedEcoTrade(asset))
    ) {
      return true;
    }
  }
  return false;
}

function isCompletedEcoTrade(item: Record<string, unknown>): boolean {
  if (isRejectedEcoTrade(item)) {
    return false;
  }
  if (typeof item.State === 'number') {
    return item.State === 6;
  }
  return true;
}

function extractEcoBatchCount(rawVal: unknown): number {
  if (rawVal === null || rawVal === undefined || rawVal === '') return 0;
  const n = Number(rawVal);
  return Number.isInteger(n) && n > 0 && n <= 500 ? n : 0;
}

function isEcoWearlessValue(wear: string | null | undefined): boolean {
  return !wear || wear.trim() === '' || Number(wear) === 0;
}

function parseEcoTradeList(
  rawJson: unknown,
  direction: 'BUY' | 'SELL',
): UnifiedTradeOrderDTO[] {
  const list = extractEcoList(rawJson);
  const nowSec = Math.floor(Date.now() / 1000);
  const out: UnifiedTradeOrderDTO[] = [];

  for (const item of list) {
    if (!isCompletedEcoTrade(item)) continue;

    // Note: ECOSteam's TradeType indicates trade mode (1 = buy-order/supply, 2 = listing, 3 = special),
    // NOT buy/sell direction — a supply-to-buy-order sale on the SELL page also has TradeType = 1.
    // Direction is strictly determined by the user's active tab / explicit capture category.

    const baseOrderId = String(
      item.OrderNo ?? item.OrderNum ?? item.OrderId ?? item.orderNo ?? item.id ?? '',
    ).trim();
    if (!baseOrderId) continue;

    const nestedAssets = Array.isArray(item.Assets)
      ? item.Assets.filter(
          (a): a is Record<string, unknown> =>
            a !== null && typeof a === 'object' && !Array.isArray(a),
        )
      : [];
    const assetEntries = nestedAssets.length > 0 ? nestedAssets : [item];

    const orderTotalCents = toCents(
      item.FinishTotal ??
        item.TotalMoney ??
        item.OrderAmount ??
        item.Price ??
        item.price ??
        item.Amount,
    );
    const orderFeeCents =
      direction === 'SELL'
        ? toCents(item.SellerFee ?? item.TransFee ?? item.Fee ?? item.ServiceFee ?? item.fee)
        : toCents(item.BuyerFee ?? item.Fee ?? item.ServiceFee ?? item.fee);
    const orderExplicitNetCents = toCents(
      item.RealAmount ?? item.Income ?? item.netAmount,
    );

    const rowExplicitCount =
      [
        item.GoodsCount,
        item.AssetCount,
        item.OrderCount,
        item.TotalCount,
        item.GoodsNum,
        item.Num,
        item.Count,
        item.Quantity,
        item.num,
        item.count,
      ]
        .map(extractEcoBatchCount)
        .find((n) => n > 0) ?? 0;
    const singleNestedCount =
      nestedAssets.length === 1
        ? extractEcoBatchCount(nestedAssets[0].Num ?? nestedAssets[0].Count)
        : 0;
    const explicitCount = Math.max(rowExplicitCount, singleNestedCount);

    const tradeTime = toUnixSec(
      item.FinishTime ?? item.CreateTime ?? item.OrderTime ?? item.createTime,
      nowSec,
    );

    const evenBase =
      orderTotalCents > 0 ? Math.floor(orderTotalCents / assetEntries.length) : 0;
    const evenRem =
      orderTotalCents > 0 ? orderTotalCents - evenBase * assetEntries.length : 0;

    const parsedEntries: UnifiedTradeOrderDTO[] = [];

    for (let idx = 0; idx < assetEntries.length; idx++) {
      const entry = assetEntries[idx];
      if (isRejectedEcoTrade(entry)) continue;
      const marketHashName = String(
        entry.HashName ??
          item.HashName ??
          item.MarketHashName ??
          item.marketHashName ??
          item.GoodsName ??
          entry.Name ??
          item.Name ??
          '',
      ).trim();
      if (!marketHashName) continue;

      const cnName = String(
        entry.Name ?? item.GoodsName ?? item.CnName ?? item.Name ?? marketHashName,
      ).trim();
      const platformGoodsId = pickValidEcoGoodsId(
        item.ClassID,
        entry.ClassId,
        item.GoodsId,
        entry.GoodsId,
        item.ItemId,
      );

      const wearVal =
        entry.PaintWear ??
        item.PaintWear ??
        item.AvgPaintWear ??
        item.Abrasion ??
        item.wear ??
        item.paintWear;
      const paintWearRaw =
        wearVal !== undefined && wearVal !== null && String(wearVal).trim() !== ''
          ? String(wearVal).trim()
          : null;

      const rawSeed =
        entry.PaintSeed ?? item.PaintSeed ?? item.paintSeed ?? item.Seed;
      const parsedSeed =
        rawSeed !== undefined && rawSeed !== null && rawSeed !== ''
          ? Number.parseInt(String(rawSeed), 10)
          : null;
      const paintSeed =
        parsedSeed !== null && Number.isInteger(parsedSeed) ? parsedSeed : null;

      const entryPriceCents = toCents(entry.Price ?? entry.price);
      let grossAmountCents: number;
      if (assetEntries.length > 1 && entryPriceCents > 0) {
        grossAmountCents = entryPriceCents;
      } else if (
        assetEntries.length === 1 &&
        explicitCount > 1 &&
        entryPriceCents > 0 &&
        entryPriceCents < orderTotalCents
      ) {
        grossAmountCents = entryPriceCents;
      } else if (orderTotalCents > 0) {
        grossAmountCents =
          evenBase + (idx === assetEntries.length - 1 ? evenRem : 0);
      } else {
        grossAmountCents = entryPriceCents;
      }
      if (grossAmountCents <= 0) continue;

      const externalOrderId =
        assetEntries.length > 1
          ? `${baseOrderId}_${String(entry.AssetId ?? entry.OrderGoodsId ?? entry.Id ?? idx + 1)}`
          : baseOrderId;

      parsedEntries.push({
        platform: 'ECO',
        externalOrderId,
        direction,
        marketHashName,
        cnName,
        platformGoodsId,
        paintWearRaw,
        paintSeed,
        grossAmountCents,
        feeCents: 0,
        netAmountCents: grossAmountCents,
        tradeTime,
        rawPayloadJson: JSON.stringify(
          assetEntries.length > 1 ? { order: item, asset: entry } : item,
        ),
      });
    }

    if (parsedEntries.length === 0) continue;

    const first = parsedEntries[0];
    const isHomogeneousWearless = parsedEntries.every(
      (entry) =>
        entry.marketHashName === first.marketHashName &&
        isEcoWearlessValue(entry.paintWearRaw),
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
    if (
      explicitCount > parsedEntries.length &&
      (isHomogeneousWearless || singleNestedCount > parsedEntries.length)
    ) {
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
            grossAmountCents: grossCents,
            feeCents: 0,
            netAmountCents: grossCents,
          });
        }
      }
    }

    const baseFee = Math.floor(orderFeeCents / finalEntries.length);
    const feeRem = orderFeeCents - baseFee * finalEntries.length;
    const distributeNet =
      direction === 'SELL' &&
      orderExplicitNetCents > 0 &&
      (finalEntries.length === 1 || isHomogeneousWearless);
    const baseNet = distributeNet
      ? Math.floor(orderExplicitNetCents / finalEntries.length)
      : 0;
    const netRem = distributeNet
      ? orderExplicitNetCents - baseNet * finalEntries.length
      : 0;

    for (let idx = 0; idx < finalEntries.length; idx++) {
      const isLast = idx === finalEntries.length - 1;
      const entryFee = baseFee + (isLast ? feeRem : 0);
      finalEntries[idx].feeCents = entryFee;
      if (direction === 'SELL') {
        finalEntries[idx].netAmountCents = distributeNet
          ? baseNet + (isLast ? netRem : 0)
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

export function parseEcoBuyOrders(rawJson: unknown): UnifiedTradeOrderDTO[] {
  return parseEcoTradeList(rawJson, 'BUY');
}

export function parseEcoSellOrders(rawJson: unknown): UnifiedTradeOrderDTO[] {
  return parseEcoTradeList(rawJson, 'SELL');
}

export interface EcoPreviewAssetTrait {
  paintWearRaw?: string | null;
  paintSeed?: number | null;
}

export function extractEcoPreviewAssetMap(
  rawJson: unknown,
): Record<string, EcoPreviewAssetTrait> {
  const list = extractEcoList(rawJson);
  const map: Record<string, EcoPreviewAssetTrait> = {};
  for (const item of list) {
    const assetId = item.AssetId !== undefined ? String(item.AssetId).trim() : '';
    if (!assetId) continue;
    const wearRaw =
      item.PaintWear !== undefined && item.PaintWear !== null
        ? String(item.PaintWear).trim()
        : null;
    const rawSeed = item.PaintSeed;
    const parsedSeed =
      rawSeed !== undefined && rawSeed !== null && rawSeed !== ''
        ? Number.parseInt(String(rawSeed), 10)
        : null;
    map[assetId] = {
      paintWearRaw: wearRaw && Number(wearRaw) > 0 ? wearRaw : null,
      paintSeed: parsedSeed !== null && Number.isInteger(parsedSeed) && parsedSeed > 0 ? parsedSeed : null,
    };
  }
  return map;
}

export function parseEcoLeaseOrders(
  rawJson: unknown,
  previewAssetMap: Record<string, EcoPreviewAssetTrait> = {},
): UnifiedRentalOrderDTO[] {
  const list = extractEcoList(rawJson);
  const nowSec = Math.floor(Date.now() / 1000);
  const out: UnifiedRentalOrderDTO[] = [];

  for (const item of list) {
    const hasLeaseSignal =
      item.LeaseNo !== undefined ||
      item.RentDay !== undefined ||
      item.LeaseDays !== undefined ||
      item.DailyRent !== undefined ||
      item.DayPrice !== undefined ||
      item.dailyRent !== undefined ||
      item.TotalRent !== undefined ||
      item.RentAmount !== undefined ||
      item.Deposits !== undefined ||
      item.Deposit !== undefined ||
      item.DepositAmount !== undefined ||
      item.RentExpire !== undefined ||
      item.LeaseStatusName !== undefined;
    if (!hasLeaseSignal) continue;

    if (isRejectedEcoTrade(item, true)) continue;

    const rawStatus = String(
      item.Tips ?? item.LeaseStatusName ?? item.StatusName ?? item.status ?? '',
    ).toLowerCase();
    if (
      isRejectedStatusText(rawStatus) ||
      (/(?:已取消|已关闭|已撤回|已撤销|交易取消|交易撤回|交易撤销|交易关闭|交易失败|订单取消|取消订单|已回滚|cancel|reversed|revoked|rollback)/i.test(
        rawStatus,
      ) &&
        !/无交易撤回|不可撤回|未撤回/.test(rawStatus))
    ) {
      continue;
    }

    const hasReturnedOrForwarded =
      Boolean(item.RevertTime) ||
      item.Status === 7 ||
      /已归还|已转租|已转交|转租完成|转租过户|逾期归还|逾期赔付|forwarded|交易成功|完成|ended|completed/.test(
        rawStatus,
      );

    let status: RentalStatus = 'ACTIVE';
    if (
      !item.RevertTime &&
      (Boolean(item.BuyoutTime) ||
        rawStatus.includes('买断') ||
        rawStatus.includes('buyout'))
    ) {
      status = 'BOUGHT_OUT';
    } else if (
      !hasReturnedOrForwarded &&
      /全赔|违约全赔|丢失赔付|买断赔付|compensated/.test(rawStatus)
    ) {
      status = 'COMPENSATED';
    } else if (rawStatus.includes('归还中') || rawStatus.includes('returning')) {
      status = 'RETURNING';
    } else if (hasReturnedOrForwarded) {
      status = 'COMPLETED';
    }

    const externalLeaseId = String(
      item.OrderId ?? item.LeaseNo ?? item.OrderNum ?? item.orderNo ?? item.id ?? '',
    ).trim();
    if (!externalLeaseId) continue;

    const marketHashName = String(
      item.HashName ?? item.MarketHashName ?? item.marketHashName ?? item.GoodsName ?? '',
    ).trim();
    if (!marketHashName) continue;

    const cnName = String(item.GoodsName ?? item.CnName ?? marketHashName).trim();
    const platformGoodsId = pickValidEcoGoodsId(item.ClassID, item.GoodsId);

    const assetIdKey = item.AssetId !== undefined ? String(item.AssetId).trim() : '';
    const previewTrait = assetIdKey ? previewAssetMap[assetIdKey] : undefined;

    const wearVal = item.PaintWear ?? item.Abrasion ?? item.wear ?? previewTrait?.paintWearRaw;
    const paintWearRaw =
      wearVal !== undefined && wearVal !== null && String(wearVal).trim() !== ''
        ? String(wearVal).trim()
        : null;

    const rawSeed = item.PaintSeed ?? item.paintSeed ?? previewTrait?.paintSeed;
    const parsedSeed =
      rawSeed !== undefined && rawSeed !== null && rawSeed !== ''
        ? Number.parseInt(String(rawSeed), 10)
        : null;
    const paintSeed =
      parsedSeed !== null && Number.isInteger(parsedSeed) ? parsedSeed : null;

    const leaseDays = Math.max(
      1,
      Number.parseInt(
        String(item.RentDay ?? item.MaxRentDay ?? item.LeaseDays ?? item.Days ?? 8),
        10,
      ) || 8,
    );
    const dailyRentCents = toCents(
      item.Price ?? item.DailyRent ?? item.DayPrice ?? item.dailyRent,
    );
    const explicitGross = toCents(item.RentAmount ?? item.TotalRent);
    const grossRentCents =
      explicitGross > 0 ? explicitGross : dailyRentCents * leaseDays;
    const platformFeeCents = toCents(item.Fee ?? item.ServiceFee);
    const netRentCents = Math.max(0, grossRentCents - platformFeeCents);
    const depositCents = toCents(
      item.Deposits ?? item.Deposit ?? item.DepositAmount,
    );
    const compensationCents = toCents(item.Compensation ?? item.PenaltyAmount);

    const startTime = toUnixSec(
      item.TransferTime ?? item.PayTime ?? item.StartTime ?? item.CreateTime,
      nowSec,
    );
    const expectedEndTime = toUnixSec(
      item.RentExpire ?? item.EndTime ?? item.ExpectedEndTime,
      startTime + leaseDays * DAY,
    );
    const actualReturnTime =
      status === 'COMPLETED' || status === 'BOUGHT_OUT' || status === 'COMPENSATED'
        ? toUnixSec(
            item.RevertTime ?? item.BuyoutTime ?? item.ReturnTime ?? item.FinishTime,
            expectedEndTime,
          )
        : null;
    const isSubletForwarded =
      Boolean(
        item.SubletOrder &&
          typeof item.SubletOrder === 'object' &&
          item.RentExpireSubletFailed !== true,
      ) || /已转租|已转交|转租完成|forwarded/i.test(rawStatus);
    const cooldownEndTime =
      status === 'COMPLETED' && !isSubletForwarded && actualReturnTime !== null
        ? actualReturnTime + 8 * DAY
        : null;

    out.push({
      platform: 'ECO',
      externalLeaseId,
      status,
      marketHashName,
      cnName,
      platformGoodsId,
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
      sourceUpdatedAt: toUnixSec(item.UpdateTime ?? item.UpdatedAt ?? item.ModifyTime, 0) || null,
      rawPayloadJson: JSON.stringify(item),
    });
  }

  return out;
}

export function parseEcoWallet(rawJson: unknown): WalletBalanceDTO | null {
  if (!rawJson || typeof rawJson !== 'object') return null;
  const unwrapped = unwrapEcoData(rawJson);

  if (typeof unwrapped === 'number' && Number.isFinite(unwrapped) && unwrapped >= 0) {
    return {
      platform: 'ECO',
      availableBalanceCents: Math.round(unwrapped * 100),
      frozenBalanceCents: 0,
      pendingRentCents: 0,
      fetchedAt: Math.floor(Date.now() / 1000),
    };
  }

  if (!unwrapped || typeof unwrapped !== 'object' || Array.isArray(unwrapped)) {
    return null;
  }

  const data = unwrapped as Record<string, unknown>;
  const hasFields =
    data.Money !== undefined ||
    data.Remaining !== undefined ||
    data.Frozen !== undefined ||
    data.WaitSettlementMoney !== undefined ||
    data.TotalMoney !== undefined ||
    data.TotalAmount !== undefined ||
    data.TotalBalance !== undefined ||
    data.CanWithdrawMoney !== undefined ||
    data.Balance !== undefined ||
    data.AvailableBalance !== undefined ||
    data.balance !== undefined ||
    data.FreezeBalance !== undefined ||
    data.FreezeMoney !== undefined;
  if (!hasFields) return null;

  const explicitTotal =
    data.TotalMoney ?? data.TotalAmount ?? data.TotalBalance;
  const totalBalanceCents =
    explicitTotal !== undefined && explicitTotal !== null && explicitTotal !== ''
      ? toCents(explicitTotal)
      : toCents(
          data.Remaining ??
            data.Money ??
            data.AvailableBalance ??
            data.CanWithdrawMoney ??
            data.Balance ??
            data.balance,
        ) +
        toCents(
          data.Frozen ??
            data.FreezeBalance ??
            data.FrozenBalance ??
            data.FreezeMoney ??
            data.DepositMoney ??
            data.freezeBalance,
        ) +
        toCents(
          data.WaitSettlementMoney ??
            data.PendingRent ??
            data.WaitSettleAmount ??
            data.pendingRent,
        );

  return {
    platform: 'ECO',
    availableBalanceCents: totalBalanceCents,
    frozenBalanceCents: 0,
    pendingRentCents: 0,
    fetchedAt: Math.floor(Date.now() / 1000),
  };
}

/**
 * Strictly read-only active pull helper for ECOSteam WebView fallback.
 */
export function buildEcoActivePullScript(_sinceOrderTimeSec: number): string {
  return `(function(){
    var post = function(obj){
      if (window.ReactNativeWebView && window.ReactNativeWebView.postMessage) {
        window.ReactNativeWebView.postMessage(JSON.stringify(obj));
      }
    };
    post({
      type: 'SYNC_DONE',
      text: 'ECOSteam 只读拦截已就绪！请依次点击上方「购买记录」「出售记录」「我的租赁」「我的钱包」翻页浏览，数据会自动静默捕获'
    });
    true;
  })();`;
}
