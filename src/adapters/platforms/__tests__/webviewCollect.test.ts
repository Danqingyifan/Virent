import { describe, expect, it, vi } from 'vitest';
import {
  buildAutoPaginateScript,
  buildNextPageRequest,
  findBestPaginatableTarget,
} from '@/adapters/platforms/autoPagination';
import { fetchUuypOrdersNatively } from '@/adapters/platforms/uuyp';
import {
  collectFromCapturedResponses,
  isAllowedSyncUrl,
  isConfirmedEmptyOrderResponse,
  PLATFORM_HOME_URLS,
  PLATFORM_SYNC_STEPS,
  urlsMatchSyncTarget,
} from '@/adapters/platforms/webviewBridge';

describe('User-Driven Current-Page WebView Capture', () => {
  it.each([false, true])('uses the first C5 page size for a short last page and detects repeated pages (repeat=%s)', async (repeat) => {
    const url = 'https://www.c5game.com/api/v1/search/v2/sell/orders/list?page=1';
    const firstList = [{ orderId: '1' }, { orderId: '2' }];
    const fetchPage = vi.fn<typeof fetch>(async (input) => {
      expect(new URL(String(input)).searchParams.get('page')).toBe('2');
      return Response.json({ data: { totalCount: 3, list: repeat ? firstList : [{ orderId: '3' }] } });
    });
    const messages = await new Promise<{ type: string; reason?: string; page?: number }[]>((resolve) => {
      const messages: { type: string; reason?: string; page?: number }[] = [];
      const webView = {
        location: { origin: 'https://www.c5game.com' },
        __CS_RECENT_RESPONSES__: [{ url, method: 'GET', payload: { data: { totalCount: 3, list: firstList } } }],
        ReactNativeWebView: { postMessage: (raw: string) => {
          const message = JSON.parse(raw) as typeof messages[number];
          messages.push(message);
          if (message.type === 'AUTO_PAGE_DONE') resolve(messages);
        } },
      };
      const runScript = new Function('window', 'fetch', 'setTimeout', buildAutoPaginateScript({
        platform: 'C5', category: 'SELL', targetUrl: url,
      }));
      runScript(webView, fetchPage, (fn: () => void) => fn());
    });
    expect(fetchPage).toHaveBeenCalledTimes(1);
    expect(messages.at(-1)?.reason).toBe(repeat ? 'REPEATED_PAGE' : 'COMPLETED');
    expect(messages.filter((message) => message.type === 'AUTO_PAGE_CHUNK').map((message) => message.page))
      .toEqual(repeat ? [] : [2]);
  });

  it('only completes UUYP rental progress after fetching all lease pages', async () => {
    const pages: number[] = [];
    const mockFetch: typeof fetch = async (_url, init) => {
      const { pageIndex, pageSize } = JSON.parse(String(init?.body)) as { pageIndex: number; pageSize: number };
      expect(pageSize).toBe(50);
      pages.push(pageIndex);
      return Response.json({ code: 0, data: {
        orderDataList: [{ orderNo: `rent-${pageIndex}` }], hasMore: pageIndex < 2,
      } });
    };
    const complete = vi.fn();
    const auth = { headers: { Authorization: 'Bearer fixture' } };
    expect(await fetchUuypOrdersNatively('LEASE', auth, mockFetch, { maxPages: 1, onComplete: complete })).toHaveLength(1);
    expect(complete).not.toHaveBeenCalled();
    expect(await fetchUuypOrdersNatively('LEASE', auth, mockFetch, { maxPages: 3, delayMs: 0, onComplete: complete })).toHaveLength(2);
    expect(pages).toEqual([1, 1, 2]);
    expect(complete).toHaveBeenCalledTimes(1);
  });

  it('defines official homepage URLs for all 4 platforms', () => {
    expect(PLATFORM_HOME_URLS.BUFF).toBe('https://buff.163.com/');
    expect(PLATFORM_HOME_URLS.UUYP).toBe('https://www.youpin898.com/');
    expect(PLATFORM_HOME_URLS.C5).toBe('https://www.c5game.com/');
    expect(PLATFORM_HOME_URLS.ECO).toBe('https://www.ecosteam.cn/');
  });

  it('extracts C5 BUY orders from deeply nested wrapper keys without misclassifying as LEASE', () => {
    const responses = [
      {
        url: 'https://www.c5game.com/gw/api/v2/some-unknown-path',
        payload: {
          code: 0,
          data: {
            pageData: {
              rows: [
                {
                  orderId: 'C5-NESTED-1',
                  marketHashName: 'AWP | Asiimov (Field-Tested)',
                  price: '810.00',
                  statusName: '交易完成',
                  finishTime: 1709000000,
                },
              ],
            },
          },
        },
      },
    ];

    const asBuy = collectFromCapturedResponses('C5', 'BUY', responses);
    expect(asBuy.chunk.buyOrders).toHaveLength(1);
    expect(asBuy.chunk.buyOrders[0].externalOrderId).toBe('C5-NESTED-1');
    expect(asBuy.chunk.rentalOrders).toHaveLength(0);

    // Selecting LEASE on a BUY page must NOT falsely create a lease order
    const asLease = collectFromCapturedResponses('C5', 'LEASE', responses);
    expect(asLease.chunk.rentalOrders).toHaveLength(0);
    expect(asLease.chunk.buyOrders).toHaveLength(0);
  });

  it('extracts ECO LEASE orders and UUYP WALLET from arbitrary API URLs when category is explicit', () => {
    const ecoRes = collectFromCapturedResponses('ECO', 'LEASE', [
      {
        url: 'https://www.ecosteam.cn/bff/v3/custom-endpoint',
        payload: {
          ResultCode: 0,
          ResultData: {
            pageData: {
              orderList: [
                {
                  LeaseNo: 'ECO-NESTED-L1',
                  HashName: 'USP-S | Printstream (Minimal Wear)',
                  LeaseDays: 8,
                  DailyRent: '1.90',
                  Deposit: '500.00',
                  LeaseStatusName: '租赁中',
                  StartTime: 1709500000,
                },
              ],
            },
          },
        },
      },
    ]);
    expect(ecoRes.chunk.rentalOrders).toHaveLength(1);
    expect(ecoRes.chunk.rentalOrders[0].externalLeaseId).toBe('ECO-NESTED-L1');

    const uuypWallet = collectFromCapturedResponses('UUYP', 'WALLET', [
      {
        url: 'https://api.youpin898.com/api/v9/any-user-endpoint',
        payload: {
          code: 0,
          data: { Balance: '1234.50', BlockMoney: '60.00', pendingRent: '22.00' },
        },
      },
    ]);
    expect(uuypWallet.chunk.wallet?.availableBalanceCents).toBe(131650);
    expect(uuypWallet.chunk.wallet?.frozenBalanceCents).toBe(0);
    expect(uuypWallet.chunk.wallet?.pendingRentCents).toBe(0);
  });

  it('parses real production C5 orderAssetList (BUY, SELL, LEASE) and v2/money WALLET schemas', () => {
    const c5Buy = collectFromCapturedResponses('C5', 'BUY', [
      {
        url: 'https://www.c5game.com/api/v1/search/v2/purchase/orders/list?page=1&limit=10',
        payload: {
          success: true,
          data: {
            list: [
              {
                orderId: '1573445966079741952',
                appId: 730,
                status: 3,
                statusName: '购买成功',
                orderCreateTime: 1789352313,
                orderEndTime: 0,
                orderAssetTotalPrice: 8.37,
                orderAssetTotalFee: 0,
                orderAssetList: [
                  {
                    orderAssetId: '1573445966079741953',
                    name: 'USP消音版 | 阿尔卑斯迷彩 (崭新出厂)',
                    marketHashName: 'USP-S | Alpine Camo (Factory New)',
                    appId: 730,
                    orderAssetPrice: '8.3700',
                    itemId: '1315828904240078848',
                    assetInfo: { wear: '0.0312345678', paintSeed: 215 },
                  },
                ],
              },
            ],
          },
        },
      },
    ]);
    expect(c5Buy.chunk.buyOrders).toHaveLength(1);
    expect(c5Buy.chunk.buyOrders[0].netAmountCents).toBe(837);
    expect(c5Buy.chunk.buyOrders[0].paintWearRaw).toBe('0.0312345678');
    expect(c5Buy.chunk.buyOrders[0].paintSeed).toBe(215);

    const c5Lease = collectFromCapturedResponses('C5', 'LEASE', [
      {
        url: 'https://www.c5game.com/api/v1/trade/order/lessee/v1/list?rentType=2',
        payload: {
          success: true,
          data: {
            list: [
              {
                orderId: '1606281140008824832',
                orderCreateTime: 1797180829,
                status: 3,
                statusName: '租赁中',
                orderAssetList: [
                  {
                    appId: 730,
                    orderAssetId: '1606281140017213440',
                    price: 0.15,
                    deposit: 418.2,
                    days: 8,
                    actualPay: 1.2,
                    status: 'LESSEEING',
                    marketHashName: 'AWP | Printstream (Minimal Wear)',
                    itemId: '1381040398706446336',
                    name: 'AWP | 印花集',
                  },
                ],
              },
            ],
          },
        },
      },
    ]);
    expect(c5Lease.chunk.rentalOrders).toHaveLength(1);
    expect(c5Lease.chunk.rentalOrders[0].status).toBe('ACTIVE');
    expect(c5Lease.chunk.rentalOrders[0].grossRentCents).toBe(120);
    expect(c5Lease.chunk.rentalOrders[0].depositCents).toBe(41820);

    const c5Wallet = collectFromCapturedResponses('C5', 'WALLET', [
      {
        url: 'https://www.c5game.com/api/v1/balance/user/account/v2/money',
        payload: {
          success: true,
          data: {
            totalAmount: 51.43,
            moneyAmount: 51.43,
            depositAmount: 10,
            canWithdrawAmount: 51.43,
            tradeSettleAmount: 5.5,
          },
        },
      },
    ]);
    expect(c5Wallet.chunk.wallet?.availableBalanceCents).toBe(5143);
    expect(c5Wallet.chunk.wallet?.frozenBalanceCents).toBe(0);
    expect(c5Wallet.chunk.wallet?.pendingRentCents).toBe(0);
  });

  it('parses real production ECO StatusData.ResultData.PageResult (BUY, SELL, LEASE + QueryPreviewAssets wear enrichment)', () => {
    const ecoBuy = collectFromCapturedResponses('ECO', 'BUY', [
      {
        url: '/Api/Order/GetMyOrdersList',
        payload: {
          StatusCode: '0',
          StatusData: {
            ResultCode: '0',
            ResultData: {
              PageResult: [
                {
                  OrderNo: '2026011186970827231608879',
                  GoodsName: 'AK-47 | 流金王朝 (略有磨损)',
                  TradeType: 1,
                  TotalMoney: 872,
                  FinishTotal: 872,
                  BuyerFee: 0,
                  State: 6,
                  CurrentReasons: '订单交易成功',
                  CreateTime: '2026-05-04 16:44:49',
                  TradeTime: '0001-01-01 00:00:00',
                  AvgPaintWear: '0.120824',
                  ClassID: '121861',
                  Assets: [
                    {
                      HashName: 'AK-47 | Gold Arabesque (Minimal Wear)',
                      PaintWear: '0.1208241122',
                      PaintSeed: 404,
                    },
                  ],
                },
                {
                  OrderNo: '2026031187767455618220042',
                  GoodsName: 'UMP-45 | 白狼 (崭新出厂)',
                  TradeType: 3, // Supply/special trade mode is still valid on the user's BUY page
                  TotalMoney: 43.3,
                  FinishTotal: 43.3,
                  State: 6,
                  CreateTime: '2026-05-08 23:47:15',
                },
                {
                  OrderNo: '2026021187767455618229999',
                  GoodsName: 'AK-47 | 狩猎网格 (久经沙场)',
                  TradeType: 2,
                  TotalMoney: 0.7,
                  FinishTotal: 0.7,
                  State: 4, // Canceled trade should be filtered out
                  CancelType: 1,
                  CurrentReasons: '交易取消',
                  CreateTime: '2026-05-09 10:00:00',
                },
              ],
            },
          },
        },
      },
    ]);
    expect(ecoBuy.chunk.buyOrders).toHaveLength(2);
    expect(ecoBuy.chunk.buyOrders[0].netAmountCents).toBe(87200);
    expect(ecoBuy.chunk.buyOrders[0].paintWearRaw).toBe('0.1208241122');
    expect(ecoBuy.chunk.buyOrders[0].paintSeed).toBe(404);

    // Supply-to-buy-order SELL (TradeType = 1) must NOT be filtered out under SELL
    const ecoSell = collectFromCapturedResponses('ECO', 'SELL', [
      {
        url: '/Api/Order/GetMyOrdersList',
        payload: {
          StatusCode: '0',
          StatusData: {
            ResultCode: '0',
            ResultData: {
              PageResult: [
                {
                  OrderNo: '2025011150460317418143745',
                  GoodsName: 'Tec-9 | 生瓷 (久经沙场)',
                  TradeType: 1,
                  TotalMoney: 0.25,
                  FinishTotal: 0.25,
                  State: 6,
                  CreateTime: '2025-10-19 22:05:54',
                },
                {
                  OrderNo: '2025021150650695929807425',
                  GoodsName: 'AK-47 | 狩猎网格 (久经沙场)',
                  TradeType: 2,
                  TotalMoney: 0.7,
                  FinishTotal: 0.7,
                  State: 6,
                  CreateTime: '2025-10-20 22:43:17',
                },
              ],
            },
          },
        },
      },
    ]);
    expect(ecoSell.chunk.sellOrders).toHaveLength(2);

    const ecoLease = collectFromCapturedResponses('ECO', 'LEASE', [
      {
        url: '/Api/SteamGoods/QueryPreviewAssets',
        payload: {
          StatusCode: '0',
          StatusData: {
            ResultData: [
              {
                AssetId: '52896289716',
                HashName: '★ Stiletto Knife',
                PaintWear: '0.1512345678',
                PaintSeed: 888,
              },
            ],
          },
        },
      },
      {
        url: '/Api/Rent/QueryOrders',
        payload: {
          StatusCode: '0',
          StatusData: {
            ResultData: {
              PageResult: [
                {
                  OrderId: '2026051202721284054925313',
                  Status: 7,
                  CancelType: 0,
                  CreateTime: '2026-07-28 14:04:14',
                  TransferTime: '2026-07-28 14:05:14',
                  RentExpire: '2026-08-05 14:05:14',
                  RevertTime: '2026-08-05 22:05:47',
                  Price: 0.96,
                  RentAmount: 7.68,
                  RentDay: 8,
                  Deposits: 1920,
                  Tips: '饰品已归还, 订单交易成功',
                  AssetId: '52896289716',
                  HashName: '★ Stiletto Knife',
                  GoodsName: '短剑（★）',
                  ClassID: '18661',
                },
              ],
            },
          },
        },
      },
    ]);
    expect(ecoLease.chunk.rentalOrders).toHaveLength(1);
    expect(ecoLease.chunk.rentalOrders[0].status).toBe('COMPLETED');
    expect(ecoLease.chunk.rentalOrders[0].grossRentCents).toBe(768);
    expect(ecoLease.chunk.rentalOrders[0].depositCents).toBe(192000);
    expect(ecoLease.chunk.rentalOrders[0].paintWearRaw).toBe('0.1512345678');
    expect(ecoLease.chunk.rentalOrders[0].paintSeed).toBe(888);

    const ecoWallet = collectFromCapturedResponses('ECO', 'WALLET', [
      {
        url: '/Api/UserFundManage/GetTotalMoney',
        payload: {
          StatusCode: '0',
          StatusData: {
            ResultCode: '0',
            ResultData: {
              Money: 12.5,
              Remaining: 12.5,
              Frozen: 3,
              WaitSettlementMoney: 4.2,
              CashOutMoney: 0,
            },
          },
        },
      },
    ]);
    expect(ecoWallet.chunk.wallet?.availableBalanceCents).toBe(1970);
    expect(ecoWallet.chunk.wallet?.frozenBalanceCents).toBe(0);
    expect(ecoWallet.chunk.wallet?.pendingRentCents).toBe(0);
  });

  it('excludes C5 lessee-side rentType=1 borrowed items and only collects/paginates rentType=2 landlord leases', () => {
    const lesseeResp = {
      url: 'https://www.c5game.com/api/v1/trade/order/lessee/v1/list?rentType=1&page=1&limit=10&keywords=',
      status: 200,
      payload: {
        success: true,
        data: {
          total: '5',
          list: [
            {
              orderId: 'C5-BORROWED-1',
              status: 17,
              statusName: '已完成',
              orderAssetList: [
                {
                  appId: 730,
                  marketHashName: '★ Shadow Daggers | Tiger Tooth (Factory New)',
                  name: '暗影双匕（★） | 虎牙 (崭新出厂)',
                  days: 8,
                  price: 1.5,
                  actualPay: 12,
                  status: 'COMPLETED',
                },
              ],
            },
          ],
        },
      },
    };
    const settleLesseeResp = {
      url: 'https://www.c5game.com/api/v1/search/v1/rent/lessee/settle/list?page=1',
      status: 200,
      payload: lesseeResp.payload,
    };
    const lessorResp = {
      url: 'https://www.c5game.com/api/v1/trade/order/lessee/v1/list?rentType=2&page=1&limit=10&keywords=&status=',
      status: 200,
      payload: {
        success: true,
        data: {
          total: '1',
          list: [
            {
              orderId: 'C5-LANDLORD-1',
              status: 3,
              statusName: '租赁中',
              orderAssetList: [
                {
                  appId: 730,
                  marketHashName: 'AWP | Redline (Minimal Wear)',
                  name: 'AWP | 红线 (略有磨损)',
                  days: 8,
                  price: 0.2,
                  actualPay: 1.6,
                  status: 'LESSEEING',
                },
              ],
            },
          ],
        },
      },
    };

    const collected = collectFromCapturedResponses('C5', 'LEASE', [
      lesseeResp,
      settleLesseeResp,
      lessorResp,
    ]);
    expect(collected.chunk.rentalOrders.map((o) => o.externalLeaseId)).toEqual([
      'C5-LANDLORD-1',
    ]);
    expect(
      findBestPaginatableTarget('C5', 'LEASE', [lesseeResp, settleLesseeResp]),
    ).toBeNull();
    expect(
      findBestPaginatableTarget('C5', 'LEASE', [lessorResp, lesseeResp])?.url,
    ).toBe(lessorResp.url);
  });

  it('defines verified whitelisted fixed sync steps for all 4 platforms with C5 landlord actag=2', () => {
    const platforms = ['BUFF', 'UUYP', 'C5', 'ECO'] as const;
    for (const p of platforms) {
      const steps = PLATFORM_SYNC_STEPS[p];
      expect(steps.length).toBeGreaterThanOrEqual(3);
      for (const step of steps) {
        expect(isAllowedSyncUrl(p, step.url)).toBe(true);
      }
      expect(steps.some((s) => s.category === 'WALLET')).toBe(true);
    }
    expect(PLATFORM_SYNC_STEPS.BUFF.some((s) => s.category === 'LEASE')).toBe(false);
    const c5Lease = PLATFORM_SYNC_STEPS.C5.find((s) => s.category === 'LEASE')!;
    expect(c5Lease.url).toContain('actag=2');
    expect(c5Lease.url).not.toContain('rentType=1');
  });

  it('rejects UUYP homepage commodity catalog false positives and supports native BFF fetch', async () => {
    const catalogPayload = {
      Code: 0,
      Data: {
        contents: [
          {
            id: 120527,
            commodityName: 'AK-47 | 爱神 (略有磨损)',
            commodityHashName: 'AK-47 | Aphrodite (Minimal Wear)',
            onSaleCount: 1375,
            onLeaseCount: 57,
            haveLease: 1,
            leaseUnitPrice: '0.13',
            price: '159.7',
            minLeaseDeposit: '199',
          },
        ],
      },
    };

    expect(
      collectFromCapturedResponses('UUYP', 'BUY', [
        { url: 'https://pc-api.youpin898.com/api/homepage/pc/commodity/page', payload: catalogPayload },
      ]).chunk.buyOrders,
    ).toHaveLength(0);
    expect(
      collectFromCapturedResponses('UUYP', 'SELL', [
        { url: 'https://pc-api.youpin898.com/api/homepage/pc/commodity/page', payload: catalogPayload },
      ]).chunk.sellOrders,
    ).toHaveLength(0);
    expect(
      collectFromCapturedResponses('UUYP', 'LEASE', [
        { url: 'https://pc-api.youpin898.com/api/homepage/pc/commodity/page', payload: catalogPayload },
      ]).chunk.rentalOrders,
    ).toHaveLength(0);

    let capturedAuthHeader = '';
    const mockFetch: typeof fetch = async (_url, init) => {
      const h = (init?.headers ?? {}) as Record<string, string>;
      capturedAuthHeader = h.Authorization ?? '';
      return new Response(
        JSON.stringify({ code: 0, data: { availableAmount: '88.50' } }),
        { status: 200 },
      );
    };

    const nativeRes = await fetchUuypOrdersNatively(
      'WALLET',
      { headers: { Authorization: 'Bearer test-uuyp-jwt' } },
      mockFetch,
    );
    expect(capturedAuthHeader).toBe('Bearer test-uuyp-jwt');
    expect(nativeRes).toHaveLength(1);
    expect(nativeRes[0].status).toBe(200);
  });

  it('parses real UUYP BFF v1 orderList.productDetailList (BUY/SELL), orderDataList (LEASE), and account/info (WALLET)', async () => {
    const uuBuy = collectFromCapturedResponses('UUYP', 'BUY', [
      {
        url: 'https://api.youpin898.com/api/youpin/bff/trade/sale/v1/buy/list',
        payload: {
          code: 0,
          data: {
            orderList: [
              {
                orderNo: 'UU-BUY-20260001',
                createOrderTime: '2026-06-15 10:20:30',
                orderStatus: 340,
                orderStatusDesc: '已完成',
                productDetailList: [
                  {
                    orderDetailNo: 'D1',
                    commodityName: 'AK-47 | 血腥运动 (略有磨损)',
                    commodityHashName: 'AK-47 | Bloodsport (Minimal Wear)',
                    price: 85600, // 856.00 yuan in cents
                    abrade: '0.09123456',
                    paintSeed: 512,
                    commodityTemplateId: 45123,
                  },
                ],
              },
            ],
          },
        },
      },
    ]);
    expect(uuBuy.chunk.buyOrders).toHaveLength(1);
    expect(uuBuy.chunk.buyOrders[0].externalOrderId).toBe('UU-BUY-20260001_D1');
    expect(uuBuy.chunk.buyOrders[0].grossAmountCents).toBe(85600);
    expect(uuBuy.chunk.buyOrders[0].paintWearRaw).toBe('0.09123456');
    expect(uuBuy.chunk.buyOrders[0].paintSeed).toBe(512);

    const uuLease = collectFromCapturedResponses('UUYP', 'LEASE', [
      {
        url: 'https://pc-api.youpin898.com/api/youpin/bff/trade/v1/order/lease/out/list',
        payload: {
          code: 0,
          data: {
            totalCount: 1,
            orderDataList: [
              {
                orderNo: 'UU-LEASE-20260009',
                statusDesc: '租赁中',
                productDetail: {
                  commodityName: '★ 蝴蝶刀',
                  commodityHashName: '★ Butterfly Knife',
                  abrade: '0.321000',
                  paintSeed: 128,
                },
                leaseOrderInfo: {
                  leasePriceYuan: '4.50',
                  depositAmountYuan: '9500.00',
                  leaseDays: 8,
                  leaseStartTime: '2026-06-10 12:00:00',
                  leaseExpireTime: '2026-06-18 12:00:00',
                },
              },
            ],
          },
        },
      },
    ]);
    expect(uuLease.chunk.rentalOrders).toHaveLength(1);
    expect(uuLease.chunk.rentalOrders[0].externalLeaseId).toBe('UU-LEASE-20260009');
    expect(uuLease.chunk.rentalOrders[0].dailyRentCents).toBe(450);
    expect(uuLease.chunk.rentalOrders[0].grossRentCents).toBe(3600);
    expect(uuLease.chunk.rentalOrders[0].depositCents).toBe(950000);

    const uuWallet = collectFromCapturedResponses('UUYP', 'WALLET', [
      {
        url: 'https://pc-api.youpin898.com/api/youpin/bff/payment/v1/user/account/info',
        payload: {
          code: 0,
          data: {
            balance: '120.5',
            balanceFroze: '15.0',
            availableTotalAmount: '120.5',
            frozeTotalAmount: '15.0',
          },
        },
      },
    ]);
    expect(uuWallet.chunk.wallet?.availableBalanceCents).toBe(13550);
    expect(uuWallet.chunk.wallet?.frozenBalanceCents).toBe(0);
    expect(uuWallet.chunk.wallet?.pendingRentCents).toBe(0);

    const calledUrls: string[] = [];
    const mockBuyFetch: typeof fetch = async (url, init) => {
      calledUrls.push(String(url));
      const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      expect(body.orderStatus).toBe(340);
      expect(body.pageSize).toBe(20);
      return new Response(JSON.stringify({ code: 0, data: { orderList: [] } }), {
        status: 200,
      });
    };
    await fetchUuypOrdersNatively('BUY', { headers: { Authorization: 'Bearer t' } }, mockBuyFetch);
    expect(calledUrls).toContain('https://api.youpin898.com/api/youpin/bff/trade/sale/v1/buy/list');
  });

  it('detects best paginatable list API and builds next-page requests for C5 query, ECO JSON body, and BUFF query', () => {
    const c5Next = buildNextPageRequest({
      url: 'https://www.c5game.com/api/v1/trade/order/lessee/v1/list?rentType=2&page=1&limit=15',
      method: 'GET',
      targetPage: 2,
      platform: 'C5',
    });
    expect(c5Next.location).toBe('QUERY');
    expect(c5Next.detectedCurrentPage).toBe(1);
    expect(c5Next.url).toContain('page=2');
    expect(c5Next.url).toContain('rentType=2');

    const ecoNext = buildNextPageRequest({
      url: 'https://www.ecosteam.cn/Api/Rent/QueryOrders',
      method: 'POST',
      reqBody: JSON.stringify({ PageIndex: 1, PageSize: 15, Status: 0 }),
      targetPage: 3,
      platform: 'ECO',
    });
    expect(ecoNext.location).toBe('JSON_BODY');
    expect(ecoNext.pageKey).toBe('PageIndex');
    expect(JSON.parse(ecoNext.body!)).toMatchObject({ PageIndex: 3, PageSize: 15 });

    const buffNext = buildNextPageRequest({
      url: '/api/market/buy_order/history?game=csgo&page_size=20&page_num=1',
      method: 'GET',
      targetPage: 5,
      platform: 'BUFF',
    });
    expect(buffNext.url).toBe('/api/market/buy_order/history?game=csgo&page_size=20&page_num=5');

    const target = findBestPaginatableTarget('C5', 'LEASE', [
      { url: 'https://www.c5game.com/api/v1/banner/list', status: 200, payload: { data: [] } },
      {
        url: 'https://www.c5game.com/api/v1/trade/order/lessee/v1/list?rentType=2&page=1',
        status: 200,
        payload: {
          success: true,
          data: {
            list: [
              {
                orderId: 'C5-L-AUTO-1',
                statusName: '租赁中',
                orderAssetList: [
                  {
                    orderAssetId: 'A1',
                    marketHashName: 'AWP | Printstream (Minimal Wear)',
                    price: 0.5,
                    days: 8,
                    actualPay: 4.0,
                    deposit: 400,
                  },
                ],
              },
            ],
          },
        },
      },
    ]);
    expect(target?.url).toContain('/trade/order/lessee/v1/list');
  });

  it('expands truncated UUYP batch trade orders (3 preview items -> 23 via totalAmount and 5 via explicit count) without expanding worn guns', () => {
    const baseItem = (idx: number) => ({
      orderDetailNo: `2025091117241150770${idx}`,
      commodityName: '梦魇武器箱',
      commodityHashName: 'Dreams & Nightmares Case',
      price: 997,
      abrade: null,
      paintSeed: null,
      commodityTemplateId: 50001,
    });

    const inferredBatch = collectFromCapturedResponses('UUYP', 'SELL', [
      {
        url: 'https://api.youpin898.com/api/youpin/bff/trade/sale/v1/sell/list',
        payload: {
          code: 0,
          data: {
            orderList: [
              {
                orderNo: '202509111724115077',
                finishOrderTime: 1757561044000,
                orderStatus: 340,
                orderStatusDesc: '已完成',
                totalAmount: 22931, // 23 * 997 fen
                productDetailList: [baseItem(1), baseItem(2), baseItem(3)],
              },
            ],
          },
        },
      },
    ]);

    expect(inferredBatch.chunk.sellOrders).toHaveLength(23);
    expect(inferredBatch.chunk.sellOrders[0].externalOrderId).toBe(
      '202509111724115077_20250911172411507701',
    );
    expect(inferredBatch.chunk.sellOrders[2].externalOrderId).toBe(
      '202509111724115077_20250911172411507703',
    );
    expect(inferredBatch.chunk.sellOrders[3].externalOrderId).toBe(
      '202509111724115077_batch_4',
    );
    expect(inferredBatch.chunk.sellOrders[22].externalOrderId).toBe(
      '202509111724115077_batch_23',
    );
    expect(
      inferredBatch.chunk.sellOrders.reduce((s, o) => s + o.netAmountCents, 0),
    ).toBe(22931);

    const explicitBatch = collectFromCapturedResponses('UUYP', 'SELL', [
      {
        url: 'https://api.youpin898.com/api/youpin/bff/trade/sale/v1/sell/list',
        payload: {
          code: 0,
          data: {
            orderList: [
              {
                orderNo: '202509111724067702',
                finishOrderTime: 1757560998000,
                orderStatus: 340,
                orderStatusDesc: '已完成',
                productCount: 5,
                totalAmount: 4985,
                productDetailList: [baseItem(1), baseItem(2), baseItem(3)],
              },
            ],
          },
        },
      },
    ]);
    expect(explicitBatch.chunk.sellOrders).toHaveLength(5);
    expect(
      explicitBatch.chunk.sellOrders.reduce((s, o) => s + o.netAmountCents, 0),
    ).toBe(4985);

    const singleWornGun = collectFromCapturedResponses('UUYP', 'SELL', [
      {
        url: 'https://api.youpin898.com/api/youpin/bff/trade/sale/v1/sell/list',
        payload: {
          code: 0,
          data: {
            orderList: [
              {
                orderNo: '202509111729999999',
                finishOrderTime: 1757562000000,
                orderStatus: 340,
                orderStatusDesc: '已完成',
                totalAmount: 88000,
                productDetailList: [
                  {
                    orderDetailNo: 'D1',
                    commodityName: 'AK-47 | 红线 (久经沙场)',
                    commodityHashName: 'AK-47 | Redline (Field-Tested)',
                    price: 44000,
                    abrade: '0.168421',
                    paintSeed: 512,
                  },
                ],
              },
            ],
          },
        },
      },
    ]);
    expect(singleWornGun.chunk.sellOrders).toHaveLength(1);
  });

  it('uses TotalRecord and does not include deprecated ECO 30-day rolling windows', () => {
    const script = buildAutoPaginateScript({
      platform: 'ECO',
      category: 'LEASE',
      targetUrl: '/Api/Rent/QueryOrders',
    });
    expect(script).toContain('obj.TotalRecord');
    expect(script).not.toContain('ECO_WINDOWS');
    expect(script).not.toContain('applyDateWindow');
  });

  it('matches target sync step URLs accurately and rejects stale homepage/previous-step URLs', () => {
    expect(
      urlsMatchSyncTarget(
        'https://buff.163.com/',
        'https://buff.163.com/market/buy_order/history?game=csgo',
      ),
    ).toBe(false);
    expect(
      urlsMatchSyncTarget(
        'https://buff.163.com/market/buy_order/history?game=csgo&page_num=1',
        'https://buff.163.com/market/buy_order/history?game=csgo',
      ),
    ).toBe(true);
    expect(
      urlsMatchSyncTarget(
        'https://www.c5game.com/user/rent?actag=1',
        'https://www.c5game.com/user/rent?actag=2',
      ),
    ).toBe(false);
    expect(
      urlsMatchSyncTarget(
        'https://m.c5game.com/user/rent/?actag=2&tab=all',
        'https://www.c5game.com/user/rent?actag=2',
      ),
    ).toBe(true);
    expect(
      urlsMatchSyncTarget(
        'https://www.ecosteam.cn/html/person/buyorder.html',
        'https://www.ecosteam.cn/html/person/sellorder.html',
      ),
    ).toBe(false);
  });

  it('distinguishes confirmed empty order lists from unrelated APIs across all 4 platforms', () => {
    expect(
      isConfirmedEmptyOrderResponse('BUFF', 'BUY', [
        { url: '/api/market/buy_order/history?game=csgo', status: 200, payload: { code: 'OK', data: { items: [] } } },
      ]),
    ).toBe(true);
    expect(
      isConfirmedEmptyOrderResponse('BUFF', 'BUY', [
        { url: '/api/message/notification', status: 200, payload: { code: 'OK', data: { items: [] } } },
      ]),
    ).toBe(false);
    expect(
      isConfirmedEmptyOrderResponse('C5', 'BUY', [
        { url: 'https://www.c5game.com/api/v1/search/v2/purchase/orders/list', status: 200, payload: { success: true, data: { list: [] } } },
      ]),
    ).toBe(true);
    // Auxiliary C5 endpoints on /user/sell?actag=2 (e.g. on-sale or wait-deliver) must NOT trigger early skip
    expect(
      isConfirmedEmptyOrderResponse('C5', 'SELL', [
        { url: 'https://www.c5game.com/api/v1/sell/on-sale/list', status: 200, payload: { success: true, data: { list: [] } } },
        { url: 'https://www.c5game.com/api/v1/trade/order/wait-deliver/list', status: 200, payload: { success: true, data: { list: [] } } },
      ]),
    ).toBe(false);
    expect(
      isConfirmedEmptyOrderResponse('C5', 'SELL', [
        { url: 'https://www.c5game.com/api/v1/search/v2/sell/orders/list?page=1', status: 200, payload: { success: true, data: { list: [] } } },
      ]),
    ).toBe(true);
    expect(
      isConfirmedEmptyOrderResponse('C5', 'LEASE', [
        { url: 'https://www.c5game.com/api/v1/trade/order/lessee/v1/list?rentType=1', status: 200, payload: { success: true, data: { list: [] } } },
      ]),
    ).toBe(false);
    expect(
      isConfirmedEmptyOrderResponse('C5', 'LEASE', [
        { url: 'https://www.c5game.com/api/v1/trade/order/lessee/v1/list?rentType=2', status: 200, payload: { success: true, data: { list: [] } } },
      ]),
    ).toBe(true);
    expect(
      isConfirmedEmptyOrderResponse('ECO', 'LEASE', [
        { url: '/Api/Rent/QueryOrders', status: 200, payload: { ResultCode: 0, ResultData: { PageResult: [] } } },
      ]),
    ).toBe(true);
    expect(
      isConfirmedEmptyOrderResponse('UUYP', 'SELL', [
        { url: 'https://api.youpin898.com/api/youpin/bff/trade/sale/v1/sell/list', status: 200, payload: { code: 0, data: { orderList: [] } } },
      ]),
    ).toBe(true);
    expect(
      isConfirmedEmptyOrderResponse('BUFF', 'WALLET', [
        { url: '/api/asset/get_brief_asset', status: 200, payload: { code: 'OK', data: { items: [] } } },
      ]),
    ).toBe(false);
  });
});
