import { beforeEach, describe, expect, it } from 'vitest';
import {
  isRejectedC5TradePayload,
  parseC5BuyOrders,
  parseC5LeaseOrders,
  parseC5SellOrders,
  parseC5Wallet,
} from '@/adapters/platforms/c5';
import { isRejectedPlatformTradePayload } from '@/adapters/platforms/rejectedTradePayload';
import {
  parseEcoBuyOrders,
  parseEcoLeaseOrders,
  parseEcoSellOrders,
  parseEcoWallet,
} from '@/adapters/platforms/eco';
import {
  classifyCapturedPayload,
  isAllowedSyncUrl,
} from '@/adapters/platforms/webviewBridge';
import { ensureDatabaseInitialized } from '@/db/client';
import { clearAllPortfolioData, seedBaseReferenceData } from '@/db/seed';
import { groupTradeOrders } from '@/engine/orderGrouping';
import type { TradeOrderRecord } from '@/types/domain';

describe('Milestone 4: C5GAME & ECOSteam WebView adapters', () => {
  it('filters C5 cancellations and opposite-side rows even when merchant status is 3', () => {
    const asset = {
      appId: 730,
      marketHashName: 'AWP | Asiimov (Field-Tested)',
      orderAssetPrice: 805,
      orderAssetStatus: 200,
    };
    const order = { status: 3, orderAssetList: [asset] };
    const raw = {
      data: {
        total: '6',
        list: [
          { ...order, orderId: 'sale', statusName: '出售成功' },
          { ...order, orderId: 'purchase', statusName: '购买成功' },
          { ...order, orderId: 'cancelled', statusName: '已取消' },
          { ...order, orderId: 'reversed', statusName: '交易已撤回' },
          { ...order, orderId: 'payment-only', statusName: '支付成功' },
          {
            ...order,
            orderId: 'cancelled-asset',
            statusName: '出售成功',
            orderAssetList: [{ ...asset, orderAssetStatus: 11 }],
          },
        ],
      },
    };

    expect(parseC5SellOrders(raw).map((o) => o.externalOrderId)).toEqual(['sale']);
    expect(parseC5BuyOrders(raw).map((o) => o.externalOrderId)).toEqual(['purchase']);
  });

  it('includes C5 post-delivery orders in 7-day trade protection (statusName: 已收货)', () => {
    const raw = {
      data: {
        list: [
          {
            orderId: '1609808670209601536',
            status: 3,
            statusName: '已收货',
            payStatus: 2,
            orderAssetNum: 1,
            orderAssetTotalPrice: 168,
            orderAssetTotalFee: 1.68,
            orderAssetIncome: 166.32,
            orderAssetList: [
              {
                orderAssetId: '1609808670209601537',
                appId: 730,
                marketHashName: 'Tec-9 | Cracked Opal (Factory New)',
                orderAssetPrice: '168.0000',
                orderAssetStatus: 10,
                orderAssetOriginalStatus: 10,
              },
            ],
          },
          {
            orderId: 'wait-delivery',
            status: 2,
            statusName: '待发货',
            orderAssetList: [
              {
                appId: 730,
                marketHashName: 'Tec-9 | Cracked Opal (Factory New)',
                orderAssetPrice: '10.00',
                orderAssetStatus: 1,
              },
            ],
          },
          {
            orderId: 'wait-receive',
            status: 2,
            statusName: '待收货',
            orderAssetList: [
              {
                appId: 730,
                marketHashName: 'Tec-9 | Cracked Opal (Factory New)',
                orderAssetPrice: '10.00',
                orderAssetStatus: 2,
              },
            ],
          },
          {
            orderId: 'paid-only',
            status: 3,
            statusName: '支付成功',
            orderAssetList: [
              {
                appId: 730,
                marketHashName: 'Tec-9 | Cracked Opal (Factory New)',
                orderAssetPrice: '10.00',
                orderAssetStatus: 1,
              },
            ],
          },
        ],
      },
    };

    const parsed = parseC5SellOrders(raw);
    expect(parsed).toHaveLength(1);
    expect(parsed[0]).toMatchObject({
      externalOrderId: '1609808670209601536',
      grossAmountCents: 16800,
      feeCents: 168,
      netAmountCents: 16632,
    });
  });

  it('filters C5 Steam trade-reversed rows (orderAssetStatus 220 / reversedSide > 0)', () => {
    const delivered = {
      appId: 730,
      marketHashName: 'USP-S | Alpine Camo (Factory New)',
      orderAssetPrice: 8.37,
      orderAssetStatus: 200,
      orderAssetOriginalStatus: 200,
    };
    const reversedAsset = {
      appId: 730,
      marketHashName: 'Five-SeveN | Coolant (Factory New)',
      orderAssetPrice: 1.02,
      orderAssetStatus: 220,
      orderAssetOriginalStatus: 220,
    };
    const raw = {
      data: {
        list: [
          {
            orderId: 'ok-buy',
            status: 3,
            statusName: '购买成功',
            reversedSide: 0,
            orderAssetList: [delivered],
          },
          {
            orderId: 'rev-buy',
            status: 3,
            statusName: '购买成功',
            reversedSide: 2,
            orderAssetList: [reversedAsset],
          },
          {
            orderId: 'rev-sell',
            status: 3,
            statusName: '出售成功',
            orderAssetList: [reversedAsset],
          },
          {
            orderId: 'rev-flag-only',
            status: 3,
            statusName: '购买成功',
            reversedSide: 1,
            orderAssetList: [delivered],
          },
        ],
      },
    };

    expect(parseC5BuyOrders(raw).map((o) => o.externalOrderId)).toEqual(['ok-buy']);
    expect(parseC5SellOrders(raw)).toEqual([]);
    expect(
      isRejectedC5TradePayload(
        JSON.stringify({ status: 3, statusName: '购买成功', reversedSide: 2, orderAssetList: [delivered] }),
      ),
    ).toBe(true);
    expect(
      isRejectedC5TradePayload(
        JSON.stringify({ status: 3, statusName: '购买成功', orderAssetList: [reversedAsset] }),
      ),
    ).toBe(true);
    expect(
      isRejectedC5TradePayload(
        JSON.stringify({ status: 3, statusName: '购买成功', reversedSide: 0, orderAssetList: [delivered] }),
      ),
    ).toBe(false);

    const c5Leases = parseC5LeaseOrders({
      data: {
        list: [
          {
            leaseOrderId: 'L-OK',
            statusName: '租赁中',
            marketHashName: 'AK-47 | Vulcan (Minimal Wear)',
            leaseDays: 8,
            dailyRent: '3.00',
            orderAssetStatus: 200,
          },
          {
            leaseOrderId: 'L-REV-220',
            statusName: '租赁中',
            marketHashName: 'AK-47 | Vulcan (Minimal Wear)',
            leaseDays: 8,
            dailyRent: '3.00',
            orderAssetStatus: 220,
          },
          {
            leaseOrderId: 'L-REV-TXT',
            statusName: '交易已撤销',
            marketHashName: 'AK-47 | Vulcan (Minimal Wear)',
            leaseDays: 8,
            dailyRent: '3.00',
          },
        ],
      },
    });
    expect(c5Leases.map((o) => o.externalLeaseId)).toEqual(['L-OK']);

    const c5StatusLeases = parseC5LeaseOrders({
      data: {
        list: [
          {
            orderId: 'L-DONE',
            status: 17,
            statusName: '已完成',
            orderCreateTime: 1796000000,
            orderAssetList: [
              {
                appId: 730,
                marketHashName: 'AWP | Redline (Minimal Wear)',
                price: 0.7,
                days: 8,
                actualPay: 5.6,
                status: 'COMPLETED',
              },
            ],
          },
          {
            orderId: '1602281554746421248',
            status: 21,
            statusName: '已转交',
            orderCreateTime: 1796227254,
            orderAssetList: [
              {
                appId: 730,
                marketHashName: '★ Classic Knife',
                price: 0.7,
                days: 8,
                actualPay: 5.6,
                status: 'FORWARDED',
              },
            ],
          },
          {
            orderId: 'L-ACTIVE',
            status: 3,
            statusName: '租赁中',
            orderCreateTime: 1798028352,
            orderAssetList: [
              {
                appId: 730,
                marketHashName: 'AWP | Redline (Minimal Wear)',
                price: 0.19,
                days: 8,
                actualPay: 1.52,
                status: 'LESSEEING',
              },
            ],
          },
          {
            orderId: 'L-CANCEL',
            status: 8,
            statusName: '已取消',
            orderCreateTime: 1796000000,
            orderAssetList: [
              {
                appId: 730,
                marketHashName: 'AWP | Redline (Minimal Wear)',
                price: 0.7,
                days: 8,
                actualPay: 5.6,
                status: 'CANCEL',
              },
            ],
          },
        ],
      },
    });
    expect(c5StatusLeases).toHaveLength(3);
    expect(c5StatusLeases[0].status).toBe('COMPLETED');
    expect(c5StatusLeases[0].cooldownEndTime).not.toBeNull();
    expect(c5StatusLeases[1]).toMatchObject({
      externalLeaseId: '1602281554746421248',
      status: 'COMPLETED',
      cooldownEndTime: null,
      netRentCents: 560,
    });
    expect(c5StatusLeases[2].status).toBe('ACTIVE');
  });

  it('filters ECOSteam trade-reversed orders even when State is 6 and dispatches across all 4 platforms', () => {
    const ecoRaw = {
      ResultData: {
        List: [
          {
            OrderNum: 'ECO-OK',
            HashName: 'AK-47 | The Oligarch (Minimal Wear)',
            FinishTotal: 872,
            State: 6,
            CancelType: 0,
            CurrentReasons: '订单交易成功',
            RefundAmount: 0,
          },
          {
            OrderNum: 'ECO-REV-REASON',
            HashName: 'AK-47 | The Oligarch (Minimal Wear)',
            FinishTotal: 872,
            State: 6,
            CancelType: 0,
            CurrentReasons: '交易已撤销',
          },
          {
            OrderNum: 'ECO-REV-FLAG',
            HashName: 'AK-47 | The Oligarch (Minimal Wear)',
            FinishTotal: 872,
            State: 6,
            CancelType: 0,
            IsReversed: true,
          },
          {
            OrderNum: 'ECO-FULL-REFUND',
            HashName: 'AK-47 | The Oligarch (Minimal Wear)',
            FinishTotal: 872,
            State: 6,
            CancelType: 0,
            RefundAmount: 872,
          },
        ],
      },
    };
    expect(parseEcoBuyOrders(ecoRaw).map((o) => o.externalOrderId)).toEqual(['ECO-OK']);
    expect(parseEcoSellOrders(ecoRaw).map((o) => o.externalOrderId)).toEqual(['ECO-OK']);

    const ecoLeases = parseEcoLeaseOrders({
      ResultData: {
        List: [
          {
            OrderId: 'EL-OK',
            HashName: 'AK-47 | The Oligarch (Minimal Wear)',
            RentDay: 8,
            DailyRent: 2,
            LeaseStatusName: '已归还',
          },
          {
            OrderId: 'EL-REV',
            HashName: 'AK-47 | The Oligarch (Minimal Wear)',
            RentDay: 8,
            DailyRent: 2,
            LeaseStatusName: '交易已撤回',
          },
          {
            OrderId: '2025051150444443219083265',
            Status: 7,
            CancelType: 0,
            CreateTime: '2025-10-19 20:02:33',
            RevertTime: '2025-10-27 20:28:47',
            Price: 0.7,
            OrderAmount: 165.6,
            RentAmount: 5.6,
            RefundAmount: 5.6,
            RentDay: 8,
            Deposits: 160,
            Tips: '饰品已归还, 订单交易成功',
            HashName: 'USP-S | Royal Guard (Minimal Wear)',
            GoodsName: 'USP消音版 | 皇家卫队 (略有磨损)',
          },
          {
            OrderId: '2026051166080329642229761',
            Status: 7,
            CancelType: 0,
            CreateTime: '2026-01-12 02:33:00',
            RevertTime: '2026-01-21 00:03:18',
            Price: 2,
            RentAmount: 16,
            RefundAmount: 16,
            RentDay: 8,
            Deposits: 3420,
            RentExpireSubletFailed: false,
            SubletOrder: { OrderId: '2026051167730501174509578' },
            Tips: '饰品已归还, 订单交易成功',
            HashName: '★ Skeleton Knife',
            GoodsName: '骷髅匕首（★）',
          },
        ],
      },
    });
    expect(ecoLeases.map((o) => o.externalLeaseId)).toEqual([
      'EL-OK',
      '2025051150444443219083265',
      '2026051166080329642229761',
    ]);
    expect(ecoLeases[1]).toMatchObject({
      status: 'COMPLETED',
      netRentCents: 560,
      depositCents: 16000,
    });
    expect(ecoLeases[1].cooldownEndTime).not.toBeNull();
    expect(ecoLeases[2]).toMatchObject({
      status: 'COMPLETED',
      netRentCents: 1600,
      depositCents: 342000,
      cooldownEndTime: null,
    });

    const ecoBuys = parseEcoBuyOrders({
      StatusData: {
        ResultData: {
          PageResult: [
            {
              OrderNo: 'ECO-BUY-OLIGARCH',
              GoodsName: 'AK-47 | 流金王朝 (略有磨损)',
              ClassID: '121861',
              State: 6,
              TotalMoney: 872,
              FinishTotal: 872,
              CreateTime: '2026-05-04 16:44:49',
              Assets: [
                {
                  ClassId: 0,
                  HashName: 'AK-47 | The Oligarch (Minimal Wear)',
                  Name: 'AK-47 | 流金王朝 (略有磨损)',
                  Price: 872,
                  PaintWear: '0.12082393278019919',
                  PaintSeed: -1,
                },
              ],
            },
            {
              OrderNo: 'ECO-BUY-ZERO-ID',
              GoodsName: 'P250 | 沙丘之砂 (略有磨损)',
              ClassID: 0,
              State: 6,
              TotalMoney: 1.24,
              FinishTotal: 1.24,
              CreateTime: '2026-05-05 16:44:49',
              Assets: [
                {
                  ClassId: 0,
                  HashName: 'P250 | Sand Dune (Minimal Wear)',
                  Name: 'P250 | 沙丘之砂 (略有磨损)',
                  Price: 1.24,
                },
              ],
            },
          ],
        },
      },
    });
    expect(ecoBuys).toHaveLength(2);
    expect(ecoBuys[0].platformGoodsId).toBe('121861');
    expect(ecoBuys[1].platformGoodsId).toBeUndefined();

    expect(isRejectedPlatformTradePayload('BUFF', JSON.stringify({ state: 3, is_reversed: true }))).toBe(true);
    expect(isRejectedPlatformTradePayload('UUYP', JSON.stringify({ order: { orderStatus: 340, reversedSide: 2 } }))).toBe(true);
    expect(isRejectedPlatformTradePayload('C5', JSON.stringify({ status: 3, reversedSide: 2 }))).toBe(true);
    expect(isRejectedPlatformTradePayload('ECO', JSON.stringify({ State: 6, CurrentReasons: '交易已撤销' }))).toBe(true);
    expect(isRejectedPlatformTradePayload('ECO', JSON.stringify({ State: 6, CurrentReasons: '订单交易成功' }))).toBe(false);
  });

  it('only flags explicit rejections in stored C5 trades and keeps valid parts of mixed orders', () => {
    const good = {
      orderAssetId: 'paid-item',
      orderAssetStatus: 200,
      marketHashName: 'AWP | Asiimov (Field-Tested)',
      orderAssetPrice: 805,
    };
    const bad = { ...good, orderAssetId: 'cancelled-item', orderAssetStatus: 11 };
    const mixed = { status: 3, orderId: 'order', orderAssetList: [good, bad] };
    const encode = (value: object) => isRejectedC5TradePayload(JSON.stringify(value));

    expect(encode({ status: 3, statusName: '已取消' })).toBe(true);
    expect(encode({ status: 3, orderAssetList: [bad] })).toBe(true);
    expect(encode({ status: 3, statusName: '交易撤回' })).toBe(true);
    expect(encode({ status: 3, statusName: '出售成功' })).toBe(false);
    expect(encode({ status: 3, statusName: '撤回申请失败' })).toBe(false);
    expect(encode({ status: 3, statusName: '已申请退款' })).toBe(false);
    expect(encode({ status: 3, orderAssetList: [bad, null] })).toBe(false);
    expect(encode(mixed)).toBe(false);
    expect(isRejectedC5TradePayload('{')).toBe(false);
    expect(isRejectedC5TradePayload(null)).toBe(false);
    expect(parseC5SellOrders({ data: [mixed] }).map((o) => o.externalOrderId))
      .toEqual(['order_paid-item']);
  });

  it('preserves exact current and original Steam asset IDs from C5 trade and rental rows', () => {
    const item = {
      marketHashName: '★ Paracord Knife',
      itemId: 'catalog-item',
      assetInfo: { assetId: '9007199254740993', originalAssetId: 12345678901 },
    };
    const sale = { ...item, orderId: 'sale', statusName: '出售成功', price: 123 };
    const rental = {
      ...item,
      leaseOrderId: 'rental',
      statusName: '租赁中',
      leaseDays: 8,
      dailyRent: '1.00',
    };
    const invalid = {
      ...sale,
      assetInfo: { assetId: Number.MAX_SAFE_INTEGER + 1, originalAssetId: '0' },
    };

    expect(parseC5SellOrders([sale])[0]).toMatchObject({
      platformGoodsId: 'catalog-item',
      steamAssetId: '9007199254740993',
      originalSteamAssetId: '12345678901',
    });
    expect(parseC5LeaseOrders([rental])[0]).toMatchObject({
      steamAssetId: '9007199254740993',
      originalSteamAssetId: '12345678901',
    });
    expect(parseC5SellOrders([invalid])[0]).toMatchObject({
      steamAssetId: null,
      originalSteamAssetId: null,
    });
  });

  it('enforces strict official domain whitelist for C5 and ECO', () => {
    expect(isAllowedSyncUrl('C5', 'https://www.c5game.com/user/order/buy')).toBe(true);
    expect(isAllowedSyncUrl('C5', 'https://openapi.c5game.com/merchant/account/v1/balance')).toBe(true);
    expect(isAllowedSyncUrl('C5', 'https://c5game.com.attacker.test/')).toBe(false);

    expect(isAllowedSyncUrl('ECO', 'https://www.ecosteam.cn/user/wallet')).toBe(true);
    expect(isAllowedSyncUrl('ECO', 'https://api.ecosteam.cn/api/merchant/v1/account/balance')).toBe(true);
    expect(isAllowedSyncUrl('ECO', 'https://evil-ecosteam.cn/')).toBe(false);
  });

  it('parses C5 and ECO payloads and classifies via WebView bridge', () => {
    const c5Buy = parseC5BuyOrders({
      success: true,
      data: {
        list: [
          {
            orderId: 'C5-1001',
            itemId: 55102,
            marketHashName: 'AWP | Asiimov (Field-Tested)',
            itemName: 'AWP | 二西莫夫 (久经沙场)',
            wear: '0.2641098231',
            paintSeed: 304,
            price: '805.00',
            statusName: '交易完成',
            finishTime: 1709000000,
          },
          {
            orderId: 'C5-1002-CANCEL',
            marketHashName: 'AWP | Asiimov (Field-Tested)',
            price: '800.00',
            statusName: '已取消',
          },
        ],
      },
    });
    expect(c5Buy).toHaveLength(1);
    expect(c5Buy[0].netAmountCents).toBe(80500);

    const c5Lease = parseC5LeaseOrders({
      data: {
        list: [
          {
            leaseOrderId: 'C5-L-1',
            marketHashName: 'AWP | Asiimov (Field-Tested)',
            leaseDays: 8,
            dailyRent: '3.50',
            deposit: '850.00',
            statusName: '租赁中',
            startTime: 1709500000,
          },
        ],
      },
    });
    expect(c5Lease).toHaveLength(1);
    expect(c5Lease[0].grossRentCents).toBe(2800);

    const c5Wallet = parseC5Wallet({
      data: { availableBalance: '512.30', freezeBalance: '40.00', pendingRent: '15.20' },
    });
    expect(c5Wallet?.availableBalanceCents).toBe(56750);
    expect(c5Wallet?.frozenBalanceCents).toBe(0);
    expect(c5Wallet?.pendingRentCents).toBe(0);

    const c5TotalWallet = parseC5Wallet({
      data: {
        totalAmount: '277.63',
        moneyAmount: '111.44',
        tradeSettleAmount: '49.90',
        depositAmount: '0.00',
      },
    });
    expect(c5TotalWallet?.availableBalanceCents).toBe(27763);
    expect(c5TotalWallet?.frozenBalanceCents).toBe(0);
    expect(c5TotalWallet?.pendingRentCents).toBe(0);

    const ecoBuy = parseEcoBuyOrders({
      ResultCode: 0,
      ResultData: {
        List: [
          {
            OrderNum: 'ECO-2001',
            GoodsId: 88210,
            HashName: 'USP-S | Printstream (Minimal Wear)',
            GoodsName: 'USP 消音版 | 印花集 (略有磨损)',
            PaintWear: '0.0923415678',
            PaintSeed: 128,
            OrderAmount: '472.00',
            OrderStateName: '已完成',
            FinishTime: 1709100000,
          },
        ],
      },
    });
    expect(ecoBuy).toHaveLength(1);
    expect(ecoBuy[0].netAmountCents).toBe(47200);

    const ecoLease = parseEcoLeaseOrders({
      ResultData: {
        List: [
          {
            LeaseNo: 'ECO-L-1',
            HashName: 'USP-S | Printstream (Minimal Wear)',
            LeaseDays: 8,
            DailyRent: '1.80',
            Deposit: '500.00',
            LeaseStatusName: '租赁中',
            StartTime: 1709600000,
          },
        ],
      },
    });
    expect(ecoLease).toHaveLength(1);
    expect(ecoLease[0].grossRentCents).toBe(1440);

    const ecoWallet = parseEcoWallet({
      ResultData: { AvailableBalance: '320.50', FreezeBalance: '0', PendingRent: '8.00' },
    });
    expect(ecoWallet?.availableBalanceCents).toBe(32850);
    expect(ecoWallet?.frozenBalanceCents).toBe(0);
    expect(ecoWallet?.pendingRentCents).toBe(0);

    const ecoTotalWallet = parseEcoWallet({
      ResultData: { TotalMoney: '500.00', Remaining: '200.00', Frozen: '100.00' },
    });
    expect(ecoTotalWallet?.availableBalanceCents).toBe(50000);

    const bridgeC5 = classifyCapturedPayload(
      'C5',
      'AUTO',
      'https://www.c5game.com/api/wallet/info',
      { data: { balance: '100.00' } },
    );
    expect(bridgeC5.wallet?.availableBalanceCents).toBe(10000);
  });
});

describe('Milestone 4: C5 & ECO WebView batch parsing + Real SQLite Ingestion', () => {
  const NOW = 1710000000;
  const DAY = 86400;

  beforeEach(() => {
    ensureDatabaseInitialized();
    clearAllPortfolioData();
    seedBaseReferenceData();
  });

  it('expands C5 truncated wearless batch orders without expanding worn guns', () => {
    const c5Batch = parseC5SellOrders({
      data: {
        list: [
          {
            orderId: 'C5-BATCH-100',
            statusName: '出售成功',
            orderAssetNum: 10,
            orderAssetTotalPrice: '99.70',
            orderAssetTotalFee: '2.00',
            orderEndTime: NOW - DAY,
            orderAssetList: [
              { orderAssetId: 'A1', marketHashName: 'Dreams & Nightmares Case', orderAssetPrice: '9.97', appId: 730 },
              { orderAssetId: 'A2', marketHashName: 'Dreams & Nightmares Case', orderAssetPrice: '9.97', appId: 730 },
              { orderAssetId: 'A3', marketHashName: 'Dreams & Nightmares Case', orderAssetPrice: '9.97', appId: 730 },
            ],
          },
        ],
      },
    });
    expect(c5Batch).toHaveLength(10);
    expect(c5Batch.reduce((s, o) => s + o.grossAmountCents, 0)).toBe(9970);
    expect(c5Batch.reduce((s, o) => s + o.feeCents, 0)).toBe(200);
    expect(c5Batch.reduce((s, o) => s + o.netAmountCents, 0)).toBe(9770);

    const grouped = groupTradeOrders(
      c5Batch.map<TradeOrderRecord>((dto) => ({
        id: dto.externalOrderId,
        platform: dto.platform,
        externalOrderId: dto.externalOrderId,
        direction: dto.direction,
        assetId: null,
        canonicalId: 'dreams-nightmares-case',
        matchConfidence: 'PENDING_CONFIRM',
        grossAmountCents: dto.grossAmountCents,
        feeCents: dto.feeCents,
        netAmountCents: dto.netAmountCents,
        tradeTime: dto.tradeTime,
        rawPayloadJson: null,
        createdAt: dto.tradeTime,
      })),
    );
    expect(grouped).toHaveLength(1);
    expect(grouped[0].orders).toHaveLength(10);
    expect(grouped[0].totalNetCents).toBe(9770);

    const wornGun = parseC5SellOrders({
      data: {
        list: [
          {
            orderId: 'C5-GUN-1',
            statusName: '出售成功',
            orderAssetNum: 1,
            orderAssetTotalPrice: '500.00',
            orderEndTime: NOW - DAY,
            orderAssetList: [
              {
                orderAssetId: 'G1',
                marketHashName: 'AK-47 | Redline (Field-Tested)',
                orderAssetPrice: '250.00',
                assetInfo: { wear: '0.152000', paintSeed: 123 },
                appId: 730,
              },
            ],
          },
        ],
      },
    });
    expect(wornGun).toHaveLength(1);
  });

  it('expands ECO multi-asset orders and wearless batch orders with accurate fee splitting', () => {
    const ecoMulti = parseEcoSellOrders({
      ResultData: [
        {
          OrderNo: 'ECO-MULTI-1',
          OrderStateName: '已完成',
          SellerFee: '0.60',
          FinishTotal: '30.00',
          FinishTime: NOW - DAY,
          Assets: [
            { AssetId: 'E1', HashName: 'Sticker | A', Name: '印花 | A', Price: '10.00' },
            { AssetId: 'E2', HashName: 'Sticker | B', Name: '印花 | B', Price: '10.00' },
            { AssetId: 'E3', HashName: 'Sticker | C', Name: '印花 | C', Price: '10.00' },
          ],
        },
      ],
    });
    expect(ecoMulti).toHaveLength(3);
    expect(ecoMulti.map((o) => o.externalOrderId)).toEqual([
      'ECO-MULTI-1_E1',
      'ECO-MULTI-1_E2',
      'ECO-MULTI-1_E3',
    ]);
    expect(ecoMulti.reduce((s, o) => s + o.feeCents, 0)).toBe(60);
    expect(ecoMulti.reduce((s, o) => s + o.netAmountCents, 0)).toBe(2940);

    const ecoBatch = parseEcoSellOrders({
      ResultData: [
        {
          OrderNo: 'ECO-BATCH-12',
          OrderStateName: '已完成',
          GoodsCount: 12,
          FinishTotal: '119.64',
          SellerFee: '1.20',
          FinishTime: NOW - DAY,
          Assets: [
            {
              AssetId: 'EC1',
              HashName: 'Dreams & Nightmares Case',
              Name: '梦魇武器箱',
              Price: '9.97',
            },
          ],
        },
      ],
    });
    expect(ecoBatch).toHaveLength(12);
    expect(ecoBatch.reduce((s, o) => s + o.grossAmountCents, 0)).toBe(11964);
    expect(ecoBatch.reduce((s, o) => s + o.feeCents, 0)).toBe(120);
    expect(ecoBatch.reduce((s, o) => s + o.netAmountCents, 0)).toBe(11844);

    const grouped = groupTradeOrders(
      ecoBatch.map<TradeOrderRecord>((dto) => ({
        id: dto.externalOrderId,
        platform: dto.platform,
        externalOrderId: dto.externalOrderId,
        direction: dto.direction,
        assetId: null,
        canonicalId: 'dreams-nightmares-case',
        matchConfidence: 'PENDING_CONFIRM',
        grossAmountCents: dto.grossAmountCents,
        feeCents: dto.feeCents,
        netAmountCents: dto.netAmountCents,
        tradeTime: dto.tradeTime,
        rawPayloadJson: null,
        createdAt: dto.tradeTime,
      })),
    );
    expect(grouped).toHaveLength(1);
    expect(grouped[0].orders).toHaveLength(12);
    expect(grouped[0].totalNetCents).toBe(11844);
  });

  it('treats overdue late-return penalty leases with returns on ECO and C5 as COMPLETED', () => {
    const ecoLeases = parseEcoLeaseOrders({
      ResultData: {
        List: [
          {
            OrderId: 'ECO-OVERDUE-1',
            HashName: '★ Nomad Knife | Slaughter (Factory New)',
            GoodsName: '流浪者匕首（★） | 屠夫 (崭新出厂)',
            RentDay: 8,
            Price: 1.3,
            RentAmount: 10.4,
            Deposits: 1500,
            IsCompensation: true,
            RevertTime: '2026-04-20 12:00:00',
            Tips: '饰品已归还, 订单交易成功',
          },
        ],
      },
    });
    expect(ecoLeases).toHaveLength(1);
    expect(ecoLeases[0].status).toBe('COMPLETED');

    const c5Leases = parseC5LeaseOrders({
      data: {
        list: [
          {
            leaseOrderId: 'C5-OVERDUE-1',
            marketHashName: '★ Nomad Knife | Slaughter (Factory New)',
            leaseDays: 8,
            dailyRent: '1.20',
            statusName: '逾期赔付',
            startTime: 1709500000,
          },
          {
            leaseOrderId: 'C5-OVERDUE-2',
            marketHashName: '★ Nomad Knife | Slaughter (Factory New)',
            leaseDays: 8,
            dailyRent: '1.20',
            statusName: '逾期归还赔付',
            startTime: 1709600000,
          },
        ],
      },
    });
    expect(c5Leases.map((l) => [l.externalLeaseId, l.status])).toEqual([
      ['C5-OVERDUE-1', 'COMPLETED'],
      ['C5-OVERDUE-2', 'COMPLETED'],
    ]);
  });
});
