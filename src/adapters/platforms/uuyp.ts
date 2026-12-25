import {
  extractRecordList,
  toCents,
  toCentsFromFenOrYuan,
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
import { hasOrderList, orderPageHasMore } from '@/adapters/platforms/orderPagination';
import { RentalStatus } from '@/types/domain';

export const UUYP_WHITELIST_DOMAINS = [
  'youpin898.com',
  'uu898.com',
] as const;

export const UUYP_SHORTCUTS: WebViewShortcut[] = [
  { key: 'home', label: '登录/主页', url: 'https://www.youpin898.com/' },
  {
    key: 'lease',
    label: '我的出租',
    url: 'https://www.youpin898.com/user/lease-out',
  },
  {
    key: 'buy',
    label: '我的买单',
    url: 'https://www.youpin898.com/user/buy-order',
  },
  {
    key: 'wallet',
    label: '我的钱包',
    url: 'https://www.youpin898.com/user/wallet',
  },
];

const DAY = 86400;

const UUYP_LIST_KEYS = [
  'orderDataList',
  'OrderDataList',
  'orderList',
  'list',
  'items',
  'records',
  'rows',
  'data',
  'Data',
  'result',
  'pageData',
] as const;

function extractList(rawJson: unknown): Record<string, unknown>[] {
  return extractRecordList(rawJson, UUYP_LIST_KEYS);
}

const UUYP_REJECTED_STATUS_STRINGS = new Set([
  'cancelled',
  'canceled',
  'reversed',
  'revoked',
  'refunded',
  'failed',
]);

function isRejectedUuypRecord(rec: Record<string, unknown>): boolean {
  if (hasExplicitTradeReversalFlag(rec)) return true;

  const statusTexts = [
    rec.orderStatusDesc,
    rec.orderSubStatusDesc,
    rec.statusDesc,
    rec.subStatusDesc,
    rec.statusName,
    rec.orderStatusName,
    rec.tradeStatusDesc,
    rec.leaseStatusDesc,
    rec.leaseStatusName,
    rec.afterSaleDesc,
    rec.afterSaleStatusDesc,
    rec.closeReason,
  ].filter((v): v is string => typeof v === 'string' && v.trim() !== '');
  if (statusTexts.some(isRejectedStatusText)) return true;

  const rawCode = rec.orderStatus ?? rec.status;
  if (Number(rawCode) === 280) return true;
  if (typeof rawCode === 'string') {
    const low = rawCode.trim().toLowerCase();
    if (UUYP_REJECTED_STATUS_STRINGS.has(low)) return true;
  }
  return false;
}

export function isRejectedUuypTradePayload(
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
  if (rec.order && typeof rec.order === 'object' && !Array.isArray(rec.order)) {
    if (isRejectedUuypRecord(rec.order as Record<string, unknown>)) return true;
    if (rec.item && typeof rec.item === 'object' && !Array.isArray(rec.item)) {
      if (isRejectedUuypRecord(rec.item as Record<string, unknown>)) return true;
    }
    return false;
  }
  return isRejectedUuypRecord(rec);
}

function mapUuypLeaseStatus(rawStatus: unknown, statusName?: unknown): RentalStatus | null {
  const nameStr = typeof statusName === 'string' ? statusName : '';
  const statusStr = String(rawStatus ?? '').toLowerCase();

  if (
    isRejectedStatusText(nameStr) ||
    /取消|失败|关闭|撤回|撤销|回滚|退款|cancel|fail|close|revers|revok|rollback|refund/i.test(nameStr) ||
    UUYP_REJECTED_STATUS_STRINGS.has(statusStr) ||
    Number(rawStatus) === 280
  ) {
    return null;
  }
  const hasReturnedOrForwarded =
    /已归还|已完成|已完结|已转租|已转交|转租完成|转租过户|逾期归还|逾期赔付|forwarded|completed|finished|returned/i.test(
      nameStr,
    ) ||
    statusStr === 'completed' ||
    statusStr === '3' ||
    rawStatus === 3;

  if (
    !hasReturnedOrForwarded &&
    (/买断|buyout/i.test(nameStr) ||
      statusStr === 'bought_out' ||
      statusStr === 'buyout')
  ) {
    return 'BOUGHT_OUT';
  }
  if (
    !hasReturnedOrForwarded &&
    (/全赔|违约全赔|丢失赔付|买断赔付|compensated/i.test(nameStr) ||
      statusStr === 'compensated')
  ) {
    return 'COMPENSATED';
  }
  if (/归还中|returning/i.test(nameStr) || statusStr === 'returning') {
    return 'RETURNING';
  }
  if (hasReturnedOrForwarded) {
    return 'COMPLETED';
  }
  return 'ACTIVE';
}

function isCatalogTemplateItem(row: Record<string, unknown>): boolean {
  return (
    row.onSaleCount !== undefined ||
    row.onLeaseCount !== undefined ||
    row.haveLease !== undefined ||
    row.minLeaseDeposit !== undefined
  );
}

export function parseUuypLeaseOrders(rawJson: unknown): UnifiedRentalOrderDTO[] {
  const rows = extractList(rawJson);
  const nowSec = Math.floor(Date.now() / 1000);
  const out: UnifiedRentalOrderDTO[] = [];

  for (const row of rows) {
    if (isCatalogTemplateItem(row)) continue;

    const info = (
      row.leaseOrderInfo && typeof row.leaseOrderInfo === 'object'
        ? row.leaseOrderInfo
        : {}
    ) as Record<string, unknown>;
    if (isRejectedUuypRecord(row) || isRejectedUuypRecord(info)) continue;
    const prod = (
      row.productDetail && typeof row.productDetail === 'object'
        ? row.productDetail
        : {}
    ) as Record<string, unknown>;

    const leaseStatusText = String(
      row.statusDesc ??
        row.orderStatusDesc ??
        row.leaseStatusDesc ??
        row.statusName ??
        row.orderStatusName ??
        '',
    );
    const status = mapUuypLeaseStatus(
      row.status ?? row.orderStatus ?? row.leaseStatus ?? info.status,
      leaseStatusText,
    );
    if (!status) continue;

    const externalLeaseId = String(
      row.orderNo ??
        row.order_no ??
        row.leaseOrderNo ??
        row.orderId ??
        row.orderNumber ??
        row.OrderNo ??
        row.OrderId ??
        '',
    ).trim();
    if (!externalLeaseId) continue;

    const marketHashName = String(
      row.commodityHashName ??
        prod.commodityHashName ??
        row.marketHashName ??
        prod.marketHashName ??
        row.market_hash_name ??
        row.goodsHashName ??
        row.commodityName ??
        prod.commodityName ??
        row.goods_name ??
        '',
    ).trim();
    if (!marketHashName) continue;

    const cnName = String(
      row.commodityName ??
        prod.commodityName ??
        prod.name ??
        row.goods_name ??
        row.goodsName ??
        marketHashName,
    ).trim();

    const templateId =
      row.templateId ??
      row.template_id ??
      row.commodityTemplateId ??
      prod.commodityTemplateId ??
      prod.templateId;
    const rawWear =
      row.abrade ??
      prod.abrade ??
      row.paintWear ??
      row.paintwear ??
      row.wear ??
      prod.wear;
    const rawSeed =
      row.paintSeed ?? prod.paintSeed ?? row.paint_seed ?? row.seed;
    const paintSeed =
      rawSeed !== undefined && rawSeed !== null && rawSeed !== ''
        ? Number.parseInt(String(rawSeed), 10)
        : null;

    const startTime = toUnixSec(
      info.leaseStartTime ??
        row.leaseStartTime ??
        row.startTime ??
        row.start_time ??
        row.createOrderTime ??
        info.createTime ??
        row.createTime,
      nowSec,
    );
    const leaseDaysRaw = Number(
      info.leaseDays ?? row.leaseDays ?? row.rentDays ?? row.lease_days ?? row.days ?? 0,
    );
    const expectedEndTime = toUnixSec(
      info.leaseExpireTime ??
        row.leaseExpireTime ??
        row.endTime ??
        row.end_time ??
        row.expectedEndTime ??
        row.leaseEndTime,
      startTime + Math.max(1, leaseDaysRaw || 8) * DAY,
    );
    const leaseDays =
      leaseDaysRaw > 0
        ? Math.round(leaseDaysRaw)
        : Math.max(1, Math.round((expectedEndTime - startTime) / DAY));

    const dailyRentYuan =
      info.leasePriceYuan ??
      row.leasePriceYuan ??
      row.dailyRent ??
      row.unitPrice ??
      row.rent_price;
    const dailyRentCents =
      dailyRentYuan !== undefined && dailyRentYuan !== null && dailyRentYuan !== ''
        ? toCents(dailyRentYuan)
        : toCentsFromFenOrYuan(row.leaseUnitPrice ?? info.leaseUnitPrice);

    const grossRentYuan =
      row.leaseAmountYuan ??
      row.leasedAmountYuan ??
      row.totalLeasePriceYuan ??
      row.totalRent ??
      row.grossRent ??
      row.rentTotalAmount ??
      row.rentAmount;
    const grossRentExplicit =
      grossRentYuan !== undefined && grossRentYuan !== null && grossRentYuan !== ''
        ? toCents(grossRentYuan)
        : toCentsFromFenOrYuan(
            row.leasedAmount ?? row.leaseAmount ?? row.totalLeasePrice,
          );
    const grossRentCents =
      grossRentExplicit > 0 ? grossRentExplicit : dailyRentCents * leaseDays;
    if (grossRentCents <= 0 && dailyRentCents <= 0) continue;

    const explicitFee = toCents(
      row.platformFee ?? row.serviceFee ?? row.fee ?? row.commission,
    );
    const explicitNet = toCents(row.netRent ?? row.actualIncome ?? row.income);
    const platformFeeCents =
      explicitFee > 0
        ? explicitFee
        : explicitNet > 0
          ? Math.max(0, grossRentCents - explicitNet)
          : Math.round(grossRentCents * 0.1);
    const netRentCents =
      explicitNet > 0
        ? explicitNet
        : Math.max(0, grossRentCents - platformFeeCents);

    const depositYuan =
      info.depositAmountYuan ??
      row.depositAmountYuan ??
      row.leaseDeposit ??
      row.deposit;
    const depositCents =
      depositYuan !== undefined && depositYuan !== null && depositYuan !== ''
        ? toCents(depositYuan)
        : toCentsFromFenOrYuan(row.depositAmount ?? info.depositAmount);
    const compensationCents = toCents(
      row.compensation ?? row.compensationAmount ?? row.penaltyIncome,
    );

    const isFinished =
      status === 'COMPLETED' ||
      status === 'BOUGHT_OUT' ||
      status === 'COMPENSATED';
    const actualReturnTime = isFinished
      ? toUnixSec(
          row.actualReturnTime ?? row.returnTime ?? row.finishTime,
          expectedEndTime,
        )
      : null;
    const isSubletForwarded =
      /已转租|已转交|转租完成|forwarded/i.test(leaseStatusText) ||
      row.isSublet === true ||
      row.isSublet === 1 ||
      Boolean(row.subletOrderNo || info.subletOrderNo);
    const cooldownEndTime =
      status === 'COMPLETED' && !isSubletForwarded && actualReturnTime !== null
        ? toUnixSec(row.cooldownEndTime, actualReturnTime + 8 * DAY)
        : null;

    out.push({
      platform: 'UUYP',
      externalLeaseId,
      status,
      marketHashName,
      cnName,
      platformGoodsId: templateId !== undefined ? String(templateId) : undefined,
      paintWearRaw:
        rawWear !== undefined && rawWear !== null && rawWear !== ''
          ? String(rawWear)
          : null,
      paintSeed:
        paintSeed !== null && Number.isInteger(paintSeed) ? paintSeed : null,
      leaseDays,
      dailyRentCents:
        dailyRentCents > 0
          ? dailyRentCents
          : Math.round(grossRentCents / Math.max(1, leaseDays)),
      grossRentCents,
      platformFeeCents,
      netRentCents,
      depositCents,
      compensationCents,
      startTime,
      expectedEndTime,
      actualReturnTime,
      cooldownEndTime,
      sourceUpdatedAt: toUnixSec(row.updateTime ?? row.updatedAt ?? row.modifyTime, 0) || null,
      rawPayloadJson: JSON.stringify(row),
    });
  }

  return out;
}

export function parseUuypTradeOrders(
  rawJson: unknown,
  defaultDirection: 'BUY' | 'SELL' = 'BUY',
): UnifiedTradeOrderDTO[] {
  const rows = extractList(rawJson);
  const nowSec = Math.floor(Date.now() / 1000);
  const out: UnifiedTradeOrderDTO[] = [];

  for (const row of rows) {
    if (isCatalogTemplateItem(row)) continue;
    if (isRejectedUuypRecord(row)) continue;

    const statusName = String(
      row.orderStatusDesc ??
        row.statusDesc ??
        row.statusName ??
        row.orderStatusName ??
        '',
    );

    const baseOrderId = String(
      row.orderNo ??
        row.order_no ??
        row.orderId ??
        row.orderNumber ??
        row.OrderNo ??
        row.OrderId ??
        '',
    ).trim();
    if (!baseOrderId) continue;

    const tradeTime = toUnixSec(
      row.finishOrderTime ??
        row.finishTime ??
        row.createOrderTime ??
        row.createTime ??
        row.create_time,
      nowSec,
    );

    const orderTotalCents =
      row.totalAmountYuan !== undefined
        ? toCents(row.totalAmountYuan)
        : toCentsFromFenOrYuan(row.totalAmount ?? row.orderAmount ?? row.amount);

    const extractBatchCount = (rawVal: unknown): number => {
      if (rawVal === null || rawVal === undefined || rawVal === '') return 0;
      const n = Number(rawVal);
      return Number.isInteger(n) && n > 0 && n <= 500 ? n : 0;
    };

    const explicitRowCount = [
      row.productCount,
      row.commodityCount,
      row.totalNum,
      row.commodityNum,
      row.productNum,
      row.goodsCount,
      row.orderAssetCount,
      row.itemCount,
      row.quantity,
      row.count,
      row.num,
    ]
      .map(extractBatchCount)
      .find((n) => n > 0) ?? 0;

    const productList = Array.isArray(row.productDetailList)
      ? row.productDetailList.filter(
          (x): x is Record<string, unknown> => Boolean(x && typeof x === 'object'),
        )
      : row.productDetail && typeof row.productDetail === 'object'
        ? [row.productDetail as Record<string, unknown>]
        : [];

    if (productList.length > 0) {
      const singleItemNumCount =
        productList.length === 1 ? extractBatchCount(productList[0].num) : 0;
      const explicitCount = Math.max(explicitRowCount, singleItemNumCount);

      const parsedPreview: {
        dto: UnifiedTradeOrderDTO;
        hasExplicitItemFee: boolean;
      }[] = [];

      for (let i = 0; i < productList.length; i++) {
        const item = productList[i];
        if (isRejectedUuypRecord(item)) continue;
        const detailNo = String(item.orderDetailNo ?? '').trim();
        const externalOrderId = detailNo
          ? `${baseOrderId}_${detailNo}`
          : productList.length > 1
            ? `${baseOrderId}_${i}`
            : baseOrderId;

        const marketHashName = String(
          item.commodityHashName ??
            item.marketHashName ??
            item.commodityName ??
            item.name ??
            '',
        ).trim();
        if (!marketHashName) continue;

        const cnName = String(
          item.commodityName ?? item.name ?? marketHashName,
        ).trim();

        const grossAmountCents =
          item.priceYuan !== undefined
            ? toCents(item.priceYuan)
            : toCentsFromFenOrYuan(item.price ?? row.totalAmount ?? row.amount);
        if (grossAmountCents <= 0) continue;

        const hasExplicitItemFee =
          item.fee !== undefined && item.fee !== null && item.fee !== '';
        const itemFeeCents = hasExplicitItemFee ? toCents(item.fee) : 0;

        const rawWear = item.abrade ?? item.paintWear ?? item.wear;
        const rawSeed = item.paintSeed ?? item.paint_seed;
        const paintSeed =
          rawSeed !== undefined && rawSeed !== null && rawSeed !== ''
            ? Number.parseInt(String(rawSeed), 10)
            : null;
        const templateId =
          item.commodityTemplateId ?? item.templateId ?? item.commodityId;

        parsedPreview.push({
          hasExplicitItemFee,
          dto: {
            platform: 'UUYP',
            externalOrderId,
            direction: /买断|buyout/i.test(statusName) ? 'BUYOUT' : defaultDirection,
            marketHashName,
            cnName,
            platformGoodsId: templateId !== undefined ? String(templateId) : undefined,
            paintWearRaw:
              rawWear !== undefined && rawWear !== null && rawWear !== ''
                ? String(rawWear)
                : null,
            paintSeed:
              paintSeed !== null && Number.isInteger(paintSeed) ? paintSeed : null,
            phaseTag:
              typeof item.dopplerName === 'string' && item.dopplerName.trim()
                ? item.dopplerName.trim()
                : null,
            grossAmountCents,
            feeCents: itemFeeCents,
            netAmountCents:
              defaultDirection === 'BUY'
                ? grossAmountCents + itemFeeCents
                : Math.max(0, grossAmountCents - itemFeeCents),
            tradeTime,
            rawPayloadJson: JSON.stringify({ order: row, item }),
          },
        });
      }

      if (parsedPreview.length === 0) continue;

      const firstDto = parsedPreview[0].dto;
      const isHomogeneousWearless = parsedPreview.every(
        (entry) =>
          entry.dto.marketHashName === firstDto.marketHashName &&
          (entry.dto.paintWearRaw === null ||
            entry.dto.paintWearRaw === undefined ||
            entry.dto.paintWearRaw.trim() === '' ||
            Number(entry.dto.paintWearRaw) === 0),
      );
      const previewSumCents = parsedPreview.reduce(
        (sum, entry) => sum + entry.dto.grossAmountCents,
        0,
      );
      const uniformUnitCents = parsedPreview.every(
        (entry) => entry.dto.grossAmountCents === firstDto.grossAmountCents,
      )
        ? firstDto.grossAmountCents
        : 0;

      // UUYP list APIs truncate productDetailList to 3 preview thumbnails.
      // Expand missing homogeneous wearless items using explicit count or order totalAmount.
      let targetCount = parsedPreview.length;
      if (
        explicitCount > parsedPreview.length &&
        (isHomogeneousWearless || singleItemNumCount > parsedPreview.length)
      ) {
        targetCount = explicitCount;
      } else if (
        isHomogeneousWearless &&
        uniformUnitCents > 0 &&
        orderTotalCents > previewSumCents
      ) {
        const inferred = Math.round(orderTotalCents / uniformUnitCents);
        if (
          inferred > parsedPreview.length &&
          inferred <= 500 &&
          Math.abs(orderTotalCents - inferred * uniformUnitCents) <= inferred
        ) {
          targetCount = inferred;
        }
      }

      const orderLevelFeeCents = toCents(row.fee ?? row.serviceFee);
      const hasOrderLevelFee =
        orderLevelFeeCents > 0 &&
        parsedPreview.every((entry) => !entry.hasExplicitItemFee);

      const finalEntries: UnifiedTradeOrderDTO[] = parsedPreview.map((entry) => ({
        ...entry.dto,
      }));

      if (targetCount > parsedPreview.length) {
        const remaining = targetCount - parsedPreview.length;
        const unitFallback = uniformUnitCents || firstDto.grossAmountCents;
        const remainingGrossTotal =
          orderTotalCents > previewSumCents
            ? orderTotalCents - previewSumCents
            : remaining * unitFallback;
        const baseEach = Math.floor(remainingGrossTotal / remaining);
        const remainder = remainingGrossTotal - baseEach * remaining;

        for (let idx = parsedPreview.length; idx < targetCount; idx++) {
          const isLast = idx === targetCount - 1;
          const grossCents = baseEach + (isLast ? remainder : 0);
          finalEntries.push({
            ...firstDto,
            externalOrderId: `${baseOrderId}_batch_${idx + 1}`,
            grossAmountCents: grossCents,
            feeCents: 0,
            netAmountCents: grossCents,
          });
        }
      }

      if (hasOrderLevelFee && finalEntries.length > 0) {
        const baseFee = Math.floor(orderLevelFeeCents / finalEntries.length);
        const feeRem = orderLevelFeeCents - baseFee * finalEntries.length;
        for (let idx = 0; idx < finalEntries.length; idx++) {
          const entryFee = baseFee + (idx === finalEntries.length - 1 ? feeRem : 0);
          finalEntries[idx].feeCents = entryFee;
          finalEntries[idx].netAmountCents =
            defaultDirection === 'BUY'
              ? finalEntries[idx].grossAmountCents + entryFee
              : Math.max(0, finalEntries[idx].grossAmountCents - entryFee);
        }
      }

      out.push(...finalEntries);
      continue;
    }

    const marketHashName = String(
      row.commodityHashName ??
        row.marketHashName ??
        row.market_hash_name ??
        row.goods_name ??
        '',
    ).trim();
    if (!marketHashName) continue;

    const cnName = String(
      row.commodityName ?? row.goods_name ?? marketHashName,
    ).trim();

    const grossAmountCents = toCents(row.price ?? row.totalAmount ?? row.amount);
    if (grossAmountCents <= 0) continue;

    const feeCents = toCents(row.fee ?? row.serviceFee);
    const netAmountCents =
      defaultDirection === 'BUY'
        ? grossAmountCents + feeCents
        : Math.max(0, grossAmountCents - feeCents);

    const rawWear = row.abrade ?? row.paintWear ?? row.paintwear;
    const rawSeed = row.paintSeed ?? row.paint_seed;
    const paintSeed =
      rawSeed !== undefined && rawSeed !== null && rawSeed !== ''
        ? Number.parseInt(String(rawSeed), 10)
        : null;

    out.push({
      platform: 'UUYP',
      externalOrderId: baseOrderId,
      direction: /买断|buyout/i.test(statusName) ? 'BUYOUT' : defaultDirection,
      marketHashName,
      cnName,
      platformGoodsId:
        row.templateId !== undefined ? String(row.templateId) : undefined,
      paintWearRaw:
        rawWear !== undefined && rawWear !== null && rawWear !== ''
          ? String(rawWear)
          : null,
      paintSeed:
        paintSeed !== null && Number.isInteger(paintSeed) ? paintSeed : null,
      phaseTag: null,
      grossAmountCents,
      feeCents,
      netAmountCents,
      tradeTime,
      rawPayloadJson: JSON.stringify(row),
    });
  }

  return out;
}

export function parseUuypWallet(rawJson: unknown): WalletBalanceDTO | null {
  if (!rawJson || typeof rawJson !== 'object') return null;
  const root = rawJson as Record<string, unknown>;
  const outer = (root.data ?? root.Data ?? root) as Record<string, unknown>;
  if (!outer || typeof outer !== 'object') return null;
  const data = (
    outer.account && typeof outer.account === 'object'
      ? outer.account
      : outer.wallet && typeof outer.wallet === 'object'
        ? outer.wallet
        : outer
  ) as Record<string, unknown>;

  const hasBalance =
    data.Balance !== undefined ||
    data.balance !== undefined ||
    data.availableTotalAmount !== undefined ||
    data.availableBalance !== undefined ||
    data.availableAmount !== undefined ||
    data.accountAmount !== undefined ||
    data.withdrawAmount !== undefined ||
    data.totalAmount !== undefined ||
    data.totalBalance !== undefined ||
    data.totalAssets !== undefined;
  if (!hasBalance) return null;

  const explicitTotal =
    data.totalAmount ?? data.totalBalance ?? data.totalAssets;
  const totalBalanceCents =
    explicitTotal !== undefined && explicitTotal !== null && explicitTotal !== ''
      ? toCents(explicitTotal)
      : toCents(
          data.availableTotalAmount ??
            data.availableBalance ??
            data.availableAmount ??
            data.withdrawAmount ??
            data.Balance ??
            data.balance ??
            data.accountAmount,
        ) +
        toCents(
          data.frozeTotalAmount ??
            data.balanceFroze ??
            data.BlockMoney ??
            data.freezeAmount ??
            data.frozenAmount ??
            data.frozen_balance ??
            data.frozenBalance ??
            data.deposit,
        ) +
        toCents(
          data.pendingRent ??
            data.unsettledRent ??
            data.waitSettlementAmount ??
            data.pending_rent,
        );

  return {
    platform: 'UUYP',
    availableBalanceCents: totalBalanceCents,
    frozenBalanceCents: 0,
    pendingRentCents: 0,
    fetchedAt: Math.floor(Date.now() / 1000),
  };
}

export interface UuypSessionAuth {
  headers?: Record<string, string>;
  cookie?: string;
}

export interface UuypNativeProbeResponse {
  url: string;
  method: string;
  status: number;
  ts: number;
  payload: unknown;
}

export interface UuypNativeFetchOptions {
  maxPages?: number;
  delayMs?: number;
  onProgress?: (page: number, fetchedItems: number) => void;
  shouldStop?: () => boolean;
  onComplete?: () => void;
}

/**
 * Strictly READ-ONLY native BFF fetcher for Youpin898.
 * Runs in React Native (bypassing Android WebView CORS restrictions) using the
 * user's own logged-in session token captured from the WebView.
 */
export async function fetchUuypOrdersNatively(
  category: 'BUY' | 'SELL' | 'LEASE' | 'WALLET',
  auth: UuypSessionAuth,
  fetchImpl: typeof fetch = fetch,
  options?: UuypNativeFetchOptions,
): Promise<UuypNativeProbeResponse[]> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'application/json',
    Origin: 'https://www.youpin898.com',
    Referer: 'https://www.youpin898.com/',
    'App-Version': '5.26.0',
    AppType: '4',
    Platform: 'android',
  };
  if (auth.headers) {
    for (const [k, v] of Object.entries(auth.headers)) {
      if (typeof v === 'string' && v.trim()) {
        headers[k] = v.replace(/[\r\n]/g, '').trim();
      }
    }
  }
  if (auth.cookie && auth.cookie.trim()) {
    headers.Cookie = auth.cookie.replace(/[\r\n]/g, '').trim();
  }

  const probeOne = async (target: {
    url: string;
    body: Record<string, unknown>;
  }): Promise<UuypNativeProbeResponse> => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 6000);
    try {
      const res = await fetchImpl(target.url, {
        method: 'POST',
        headers,
        body: JSON.stringify(target.body),
        signal: controller.signal,
      });
      const txt = await res.text();
      let payload: unknown;
      try {
        payload = JSON.parse(txt);
      } catch {
        payload = { rawText: txt.slice(0, 300) };
      }
      return {
        url: target.url,
        method: 'POST',
        status: res.status,
        ts: Date.now(),
        payload,
      };
    } catch (err) {
      return {
        url: target.url,
        method: 'POST',
        status: 0,
        ts: Date.now(),
        payload: { fetchError: err instanceof Error ? err.message : String(err) },
      };
    } finally {
      clearTimeout(timer);
    }
  };

  if (category !== 'WALLET') {
    const isLease = category === 'LEASE';
    const endpoint = isLease
      ? 'https://api.youpin898.com/api/youpin/bff/trade/v1/order/lease/out/list'
      : `https://api.youpin898.com/api/youpin/bff/trade/sale/v1/${category.toLowerCase()}/list`;
    const pageSize = isLease ? 50 : 20;
    const maxPages = Math.min(80, Math.max(1, options?.maxPages ?? (isLease ? 1 : 5)));
    const delayMs = options?.delayMs ?? 250;
    const pages: UuypNativeProbeResponse[] = [];
    const signatures = new Set<string>();
    let totalItems = 0;

    for (let page = 1; page <= maxPages; page++) {
      if (options?.shouldStop?.()) break;
      if (page > 1 && delayMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, delayMs));
        if (options?.shouldStop?.()) break;
      }
      const r = await probeOne({
        url: endpoint,
        body: isLease ? { gameId: 730, pageIndex: page, pageSize, sortType: 0, keywords: '' } : {
          keys: '',
          orderStatus: 340,
          pageIndex: page,
          pageSize,
          presenterId: 0,
          sceneType: 0,
        },
      });
      pages.push(r);
      if (r.status !== 200) break;
      const payload = r.payload as Record<string, unknown> | null;
      const code = payload?.code ?? payload?.Code;
      if (code != null && !['0', '200'].includes(String(code))) break;
      const rows = extractList(r.payload);
      const signature = JSON.stringify(rows);
      if (rows.length && signatures.has(signature)) break;
      signatures.add(signature);
      totalItems += rows.length;
      options?.onProgress?.(page, totalItems);
      const hasMore = orderPageHasMore(r.payload, page, pageSize);
      if ((hasMore === false || (hasMore === undefined && rows.length === 0))
        && (rows.length > 0 || hasOrderList(r.payload))) {
        options?.onComplete?.();
        break;
      }
      if (rows.length === 0) break;
    }
    return pages;
  }

  return [await probeOne({
    url: 'https://pc-api.youpin898.com/api/youpin/bff/payment/v1/user/account/info',
    body: {},
  })];
}

/**
 * Strictly read-only active pull script for Youpin898.
 * Uses the session's captured Authorization token (from passive interceptor or localStorage)
 * and guides user to tap shortcut tabs if dynamic BFF signing is enforced.
 */
export function buildUuypActivePullScript(_sinceOrderTimeSec: number): string {
  return `(function(){
    var post = function(obj){
      if (window.ReactNativeWebView && window.ReactNativeWebView.postMessage) {
        window.ReactNativeWebView.postMessage(JSON.stringify(obj));
      }
    };
    async function run(){
      try {
        var auth = window.__CS_CAPTURED_AUTH__ || '';
        if (!auth) {
          try {
            var lsToken = localStorage.getItem('token') || localStorage.getItem('uu_token') || localStorage.getItem('Authorization') || '';
            if (lsToken) auth = lsToken.indexOf('Bearer ') === 0 ? lsToken : ('Bearer ' + lsToken);
          } catch (e) {}
        }
        if (!auth) {
          post({ type: 'SYNC_STATUS', text: '请先在悠悠网页完成登录，然后依次点击上方「我的出租」「我的买单」「我的钱包」即可自动无感捕获数据' });
          return;
        }
        post({ type: 'SYNC_STATUS', text: '正在尝试读取悠悠钱包信息...' });
        var res = await fetch('https://api.youpin898.com/api/user/Account/getUserInfo', {
          method: 'GET',
          headers: { 'Authorization': auth, 'Accept': 'application/json' }
        });
        if (res.ok) {
          var json = await res.json();
          post({ type: 'SYNC_CHUNK', platform: 'UUYP', category: 'WALLET', payload: json });
        }
        post({ type: 'SYNC_DONE', text: '已就绪！在上方点击「我的出租」「我的买单」翻页浏览时，页面数据会自动被动捕获到下方计数栏' });
      } catch (err) {
        post({ type: 'SYNC_STATUS', text: '悠悠接口需使用页面自带签名，请直接点击上方「我的出租」「我的买单」「我的钱包」标签，APP 会自动静默捕获' });
      }
    }
    run();
    true;
  })();`;
}
