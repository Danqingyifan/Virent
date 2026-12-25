import { beforeEach, describe, expect, it } from 'vitest';
import {
  isRejectedBuffTradePayload,
  parseBuffBuyHistory,
  parseBuffSellHistory,
  parseBuffWallet,
} from '@/adapters/platforms/buff';
import {
  isRejectedUuypTradePayload,
  parseUuypLeaseOrders,
  parseUuypTradeOrders,
  parseUuypWallet,
} from '@/adapters/platforms/uuyp';
import {
  classifyCapturedPayload,
  isAllowedSyncUrl,
} from '@/adapters/platforms/webviewBridge';
import {
  confirmPendingOrderMatch,
  createManualAsset,
  getPendingConfirmationOrders,
  loadFullPortfolioState,
} from '@/db/repositories/portfolioRepo';
import { ensureDatabaseInitialized } from '@/db/client';
import { clearAllPortfolioData, seedBaseReferenceData } from '@/db/seed';
import { ingestPlatformSyncBatch } from '@/engine/syncIngestor';

describe('Milestone 3: BUFF & UUYP parsers and WebView security', () => {
  it('enforces strict official domain whitelist in isAllowedSyncUrl', () => {
    expect(isAllowedSyncUrl('BUFF', 'https://buff.163.com/market/buy_order/history')).toBe(true);
    expect(isAllowedSyncUrl('BUFF', 'https://m.buff.163.com/')).toBe(true);
    expect(isAllowedSyncUrl('BUFF', 'https://buff.163.com.evil.example/login')).toBe(false);
    expect(isAllowedSyncUrl('BUFF', 'javascript:alert(1)')).toBe(false);

    expect(isAllowedSyncUrl('UUYP', 'https://www.youpin898.com/user/lease-out')).toBe(true);
    expect(isAllowedSyncUrl('UUYP', 'https://api.youpin898.com/api/test')).toBe(true);
    expect(isAllowedSyncUrl('UUYP', 'https://phish-youpin898.com/')).toBe(false);
  });

  it('parses BUFF buy, sell, and wallet payloads accurately', () => {
    const buyPayload = {
      code: 'OK',
      data: {
        items: [
          {
            id: 'B1001',
            goods_id: 38220,
            price: '485.50',
            state: 'SUCCESS',
            transact_time: 1700000000,
            asset_info: {
              paintwear: '0.1684219034',
              info: { paintseed: 512 },
            },
          },
          {
            id: 'B1002-CANCELLED',
            goods_id: 38220,
            price: '480.00',
            state: 'CANCELLED',
            transact_time: 1700000100,
          },
        ],
        goods_infos: {
          '38220': {
            market_hash_name: 'AK-47 | Redline (Field-Tested)',
            name: 'AK-47 | 红线 (久经沙场)',
          },
        },
      },
    };

    const buys = parseBuffBuyHistory(buyPayload);
    expect(buys).toHaveLength(1);
    expect(buys[0].externalOrderId).toBe('B1001');
    expect(buys[0].netAmountCents).toBe(48550);
    expect(buys[0].paintWearRaw).toBe('0.1684219034');
    expect(buys[0].paintSeed).toBe(512);

    const sellPayload = {
      code: 'OK',
      data: {
        items: [
          {
            id: 'S2001',
            goods_id: 38220,
            price: '500.00',
            income: '487.50',
            fee: '12.50',
            state: 'SUCCESS',
            transact_time: 1705000000,
          },
        ],
        goods_infos: {
          '38220': {
            market_hash_name: 'AK-47 | Redline (Field-Tested)',
          },
        },
      },
    };
    const sells = parseBuffSellHistory(sellPayload);
    expect(sells).toHaveLength(1);
    expect(sells[0].grossAmountCents).toBe(50000);
    expect(sells[0].feeCents).toBe(1250);
    expect(sells[0].netAmountCents).toBe(48750);

    const wallet = parseBuffWallet({
      code: 'OK',
      data: { cash_amount: '1234.56', frozen_amount: '100.00' },
    });
    expect(wallet?.availableBalanceCents).toBe(133456);
    expect(wallet?.frozenBalanceCents).toBe(0);
    expect(wallet?.pendingRentCents).toBe(0);

    const buffTotalWallet = parseBuffWallet({
      code: 'OK',
      data: { total_amount: '1500.00', cash_amount: '1234.56', frozen_amount: '100.00' },
    });
    expect(buffTotalWallet?.availableBalanceCents).toBe(150000);
  });

  it('parses UUYP lease, trade, and wallet payloads and classifies via bridge', () => {
    const leasePayload = {
      code: 0,
      data: {
        list: [
          {
            orderNo: 'UU-L-001',
            templateId: 10942,
            marketHashName: 'AK-47 | Redline (Field-Tested)',
            commodityName: 'AK-47 | 红线 (久经沙场)',
            abrade: '0.1684219034',
            paintSeed: 512,
            leaseDays: 8,
            dailyRent: '2.10',
            deposit: '520.00',
            statusName: '租赁中',
            startTime: 1701000000,
          },
        ],
      },
    };
    const leases = parseUuypLeaseOrders(leasePayload);
    expect(leases).toHaveLength(1);
    expect(leases[0].status).toBe('ACTIVE');
    expect(leases[0].grossRentCents).toBe(1680);
    expect(leases[0].depositCents).toBe(52000);

    const tradePayload = {
      code: 0,
      data: {
        list: [
          {
            orderNo: 'UU-B-001',
            marketHashName: 'AK-47 | Redline (Field-Tested)',
            price: '490.00',
            statusName: '交易完成',
            createTime: 1700500000,
          },
        ],
      },
    };
    const trades = parseUuypTradeOrders(tradePayload, 'BUY');
    expect(trades).toHaveLength(1);
    expect(trades[0].netAmountCents).toBe(49000);

    const wallet = parseUuypWallet({
      code: 0,
      data: { Balance: '888.80', BlockMoney: '50.00', pendingRent: '32.40' },
    });
    expect(wallet?.availableBalanceCents).toBe(97120);
    expect(wallet?.frozenBalanceCents).toBe(0);
    expect(wallet?.pendingRentCents).toBe(0);

    const uuypTotalWallet = parseUuypWallet({
      code: 0,
      data: { totalAmount: '1000.00', Balance: '888.80', BlockMoney: '50.00' },
    });
    expect(uuypTotalWallet?.availableBalanceCents).toBe(100000);

    const classified = classifyCapturedPayload(
      'UUYP',
      'AUTO',
      'https://api.youpin898.com/api/lease/list',
      leasePayload,
    );
    expect(classified.rentalOrders).toHaveLength(1);
  });

  it('filters Steam trade-reversed orders on BUFF and UUYP while preserving disclaimers', () => {
    const buffBuy = parseBuffBuyHistory({
      data: {
        goods_infos: {
          '38220': { market_hash_name: 'AK-47 | Redline (Field-Tested)' },
        },
        items: [
          { id: 'B-OK', goods_id: 38220, price: '100', state: 3, state_text: '交易成功' },
          { id: 'B-REV-FLAG', goods_id: 38220, price: '100', state: 3, is_reversed: true },
          { id: 'B-REV-TXT', goods_id: 38220, price: '100', state: 3, state_text: '交易已撤回' },
          { id: 'B-FAIL-REASON', goods_id: 38220, price: '100', state: 'SUCCESS', fail_reason: '卖家已撤销报价' },
          { id: 'B-DISC', goods_id: 38220, price: '100', state: 3, fail_reason: '已超过撤回有效期，无交易撤回' },
        ],
      },
    });
    expect(buffBuy.map((o) => o.externalOrderId)).toEqual(['B-OK', 'B-DISC']);

    const buffSell = parseBuffSellHistory({
      data: {
        goods_infos: {
          '38220': { market_hash_name: 'AK-47 | Redline (Field-Tested)' },
        },
        items: [
          { id: 'S-OK', goods_id: 38220, price: '100', income: '97.5', state: 'SUCCESS' },
          { id: 'S-REV', goods_id: 38220, price: '100', income: '97.5', state: 'SUCCESS', reversed_side: 2 },
        ],
      },
    });
    expect(buffSell.map((o) => o.externalOrderId)).toEqual(['S-OK']);
    expect(isRejectedBuffTradePayload(JSON.stringify({ state: 3, is_reversed: true }))).toBe(true);
    expect(isRejectedBuffTradePayload(JSON.stringify({ state: 3, state_text: '交易成功' }))).toBe(false);

    const uuypTrades = parseUuypTradeOrders(
      {
        data: {
          orderList: [
            {
              orderNo: 'U-OK',
              orderStatus: 340,
              cancelReason: null,
              productDetail: { commodityHashName: 'AK-47 | Redline (Field-Tested)', price: 10000 },
            },
            {
              orderNo: 'U-CANCEL-REASON',
              orderStatus: 340,
              cancelReason: '卖家已撤销交易',
              productDetail: { commodityHashName: 'AK-47 | Redline (Field-Tested)', price: 10000 },
            },
            {
              orderNo: 'U-REV-DESC',
              orderStatus: 340,
              orderStatusDesc: '交易已撤销',
              productDetail: { commodityHashName: 'AK-47 | Redline (Field-Tested)', price: 10000 },
            },
            {
              orderNo: 'U-REV-FLAG',
              orderStatus: 340,
              reversedSide: 2,
              productDetail: { commodityHashName: 'AK-47 | Redline (Field-Tested)', price: 10000 },
            },
            {
              orderNo: 'U-CODE-280',
              orderStatus: 280,
              productDetail: { commodityHashName: 'AK-47 | Redline (Field-Tested)', price: 10000 },
            },
          ],
        },
      },
      'BUY',
    );
    expect(uuypTrades.map((o) => o.externalOrderId)).toEqual(['U-OK']);

    const uuypLeases = parseUuypLeaseOrders({
      data: {
        list: [
          {
            orderNo: 'UL-OK',
            marketHashName: 'AK-47 | Redline (Field-Tested)',
            leaseDays: 8,
            dailyRent: '2.00',
            statusName: '已归还',
          },
          {
            orderNo: 'UL-REV',
            marketHashName: 'AK-47 | Redline (Field-Tested)',
            leaseDays: 8,
            dailyRent: '2.00',
            statusName: '交易已撤回',
          },
          {
            orderNo: 'UL-SUBLET',
            marketHashName: 'AK-47 | Redline (Field-Tested)',
            leaseDays: 8,
            dailyRent: '2.00',
            statusName: '已转租',
          },
        ],
      },
    });
    expect(uuypLeases.map((o) => o.externalLeaseId)).toEqual(['UL-OK', 'UL-SUBLET']);
    expect(uuypLeases[0].cooldownEndTime).not.toBeNull();
    expect(uuypLeases[1]).toMatchObject({
      status: 'COMPLETED',
      cooldownEndTime: null,
    });
    expect(
      isRejectedUuypTradePayload(
        JSON.stringify({ order: { orderStatus: 340, cancelReason: '交易撤回' }, item: {} }),
      ),
    ).toBe(true);
    expect(
      isRejectedUuypTradePayload(
        JSON.stringify({ order: { orderStatus: 340, cancelReason: null }, item: {} }),
      ),
    ).toBe(false);

    const uuypBuys = parseUuypTradeOrders(
      {
        data: {
          orderDataList: [
            {
              orderNo: 'UB-OK',
              marketHashName: '★ Butterfly Knife | Damascus Steel (Factory New)',
              orderStatusDesc: '已完成',
              price: 3899,
            },
            {
              orderNo: 'UB-SELLER-REV',
              marketHashName: '★ Butterfly Knife | Damascus Steel (Factory New)',
              orderStatusDesc: '卖家已撤回',
              price: 3899,
            },
            {
              orderNo: 'UB-AFTERSALE-REFUND',
              marketHashName: '★ Butterfly Knife | Damascus Steel (Factory New)',
              orderStatusDesc: '已完成',
              afterSaleStatusDesc: '售后退款',
              price: 3899,
            },
          ],
        },
      },
      'BUY',
    );
    expect(uuypBuys.map((o) => o.externalOrderId)).toEqual(['UB-OK']);
    expect(
      isRejectedUuypTradePayload(
        JSON.stringify({ order: { orderStatusDesc: '卖家已撤回' }, item: {} }),
      ),
    ).toBe(true);
    expect(
      isRejectedUuypTradePayload(
        JSON.stringify({ order: { orderStatusDesc: '已完成', afterSaleStatusDesc: '售后退款' }, item: {} }),
      ),
    ).toBe(true);

    const overdueOrSubletLeases = parseUuypLeaseOrders({
      data: {
        list: [
          {
            orderNo: 'UL-SUBLET-TRANSFER',
            marketHashName: '★ Nomad Knife | Slaughter (Factory New)',
            leaseDays: 8,
            dailyRent: '1.20',
            statusName: '转租过户',
          },
          {
            orderNo: 'UL-OVERDUE-DEFAULT',
            marketHashName: '★ Nomad Knife | Slaughter (Factory New)',
            leaseDays: 8,
            dailyRent: '1.20',
            statusName: '逾期违约已归还',
          },
          {
            orderNo: 'UL-OVERDUE-COMP',
            marketHashName: '★ Nomad Knife | Slaughter (Factory New)',
            leaseDays: 8,
            dailyRent: '1.20',
            statusName: '逾期赔付',
          },
        ],
      },
    });
    expect(overdueOrSubletLeases.map((l) => [l.externalLeaseId, l.status])).toEqual([
      ['UL-SUBLET-TRANSFER', 'COMPLETED'],
      ['UL-OVERDUE-DEFAULT', 'COMPLETED'],
      ['UL-OVERDUE-COMP', 'COMPLETED'],
    ]);
  });
});

describe('Milestone 3: Cross-Platform Sync Ingestion Engine (Real SQLite)', () => {
  const NOW = 1710000000;
  const DAY = 86400;

  beforeEach(() => {
    ensureDatabaseInitialized();
    clearAllPortfolioData();
    seedBaseReferenceData();
  });

  it('links BUFF Buy -> UUYP Rent via Tier 1 exact fingerprint and handles idempotent re-sync', () => {
    const buyTime = NOW - 30 * DAY;
    const leaseStart = NOW - 10 * DAY;

    const buyReport = ingestPlatformSyncBatch(
      {
        platform: 'BUFF',
        buyOrders: [
          {
            platform: 'BUFF',
            externalOrderId: 'BUFF-BUY-1',
            direction: 'BUY',
            marketHashName: 'AK-47 | Redline (Field-Tested)',
            cnName: 'AK-47 | 红线 (久经沙场)',
            platformGoodsId: '38220',
            paintWearRaw: '0.1684219034',
            paintSeed: 512,
            grossAmountCents: 48500,
            feeCents: 0,
            netAmountCents: 48500,
            tradeTime: buyTime,
            rawPayloadJson: '{}',
          },
        ],
        sellOrders: [],
        rentalOrders: [],
        wallet: {
          platform: 'BUFF',
          availableBalanceCents: 200000,
          frozenBalanceCents: 0,
          pendingRentCents: 0,
          fetchedAt: NOW,
        },
      },
      NOW,
    );

    expect(buyReport.buysImported).toBe(1);
    expect(buyReport.walletUpdated).toBe(true);

    // Now sync UUYP ACTIVE rental for the exact same physical skin
    const rentReport1 = ingestPlatformSyncBatch(
      {
        platform: 'UUYP',
        buyOrders: [],
        sellOrders: [],
        rentalOrders: [
          {
            platform: 'UUYP',
            externalLeaseId: 'UU-LEASE-1',
            status: 'ACTIVE',
            marketHashName: 'AK-47 | Redline (Field-Tested)',
            paintWearRaw: '0.1684219034',
            paintSeed: 512,
            leaseDays: 8,
            dailyRentCents: 200,
            grossRentCents: 1600,
            platformFeeCents: 0,
            netRentCents: 1600,
            depositCents: 52000,
            compensationCents: 0,
            startTime: leaseStart,
            expectedEndTime: leaseStart + 8 * DAY,
            actualReturnTime: null,
            cooldownEndTime: null,
            rawPayloadJson: '{}',
          },
        ],
        wallet: null,
      },
      NOW,
    );

    expect(rentReport1.rentalsImported).toBe(1);
    expect(rentReport1.orphansCreated).toBe(0);

    let state = loadFullPortfolioState();
    expect(state.assets).toHaveLength(1);
    expect(state.assets[0].status).toBe('RENTING');
    expect(state.assets[0].purchaseCostCents).toBe(48500);
    expect(state.rentalOrders).toHaveLength(1);
    expect(state.rentalOrders[0].matchConfidence).toBe('EXACT');

    // Re-sync the same UUYP rental now COMPLETED and returned 2 days ago (in 8-day cooldown)
    const returnTime = NOW - 2 * DAY;
    const rentReport2 = ingestPlatformSyncBatch(
      {
        platform: 'UUYP',
        buyOrders: [],
        sellOrders: [],
        rentalOrders: [
          {
            platform: 'UUYP',
            externalLeaseId: 'UU-LEASE-1',
            status: 'COMPLETED',
            marketHashName: 'AK-47 | Redline (Field-Tested)',
            paintWearRaw: '0.1684219034',
            paintSeed: 512,
            leaseDays: 8,
            dailyRentCents: 200,
            grossRentCents: 1600,
            platformFeeCents: 0,
            netRentCents: 1600,
            depositCents: 52000,
            compensationCents: 0,
            startTime: leaseStart,
            expectedEndTime: leaseStart + 8 * DAY,
            actualReturnTime: returnTime,
            cooldownEndTime: returnTime + 8 * DAY,
            rawPayloadJson: '{}',
          },
        ],
        wallet: null,
      },
      NOW,
    );

    expect(rentReport2.rentalsImported).toBe(0);
    expect(rentReport2.rentalsUpdated).toBe(1);

    state = loadFullPortfolioState();
    expect(state.assets).toHaveLength(1);
    expect(state.assets[0].status).toBe('COOLDOWN');
    expect(state.rentalOrders).toHaveLength(1);
    const rentCashflows = state.cashflows.filter((c) => c.flowType === 'RENT_IN');
    expect(rentCashflows).toHaveLength(1);
  });

  it('queues UUYP rental as PENDING_CONFIRM when synced before BUFF Buy, then auto-binds once Buy arrives', () => {
    const buyTime = NOW - 25 * DAY;
    const leaseStart = NOW - 5 * DAY;

    const r1 = ingestPlatformSyncBatch(
      {
        platform: 'UUYP',
        buyOrders: [],
        sellOrders: [],
        rentalOrders: [
          {
            platform: 'UUYP',
            externalLeaseId: 'UU-ORPHAN-1',
            status: 'ACTIVE',
            marketHashName: 'AK-47 | Redline (Field-Tested)',
            paintWearRaw: '0.1899123456',
            paintSeed: 777,
            leaseDays: 8,
            dailyRentCents: 210,
            grossRentCents: 1680,
            platformFeeCents: 0,
            netRentCents: 1680,
            depositCents: 52000,
            compensationCents: 0,
            startTime: leaseStart,
            expectedEndTime: leaseStart + 8 * DAY,
            rawPayloadJson: '{}',
          },
        ],
        wallet: null,
      },
      NOW,
    );
    expect(r1.orphansCreated).toBe(0);
    expect(r1.pendingConfirmCount).toBe(1);

    let state = loadFullPortfolioState();
    expect(state.assets).toHaveLength(0);
    expect(state.rentalOrders).toHaveLength(1);
    expect(state.rentalOrders[0].assetId).toBeNull();
    expect(state.rentalOrders[0].matchConfidence).toBe('PENDING_CONFIRM');

    // Later, user syncs BUFF Buy history for the same physical skin
    ingestPlatformSyncBatch(
      {
        platform: 'BUFF',
        buyOrders: [
          {
            platform: 'BUFF',
            externalOrderId: 'BUFF-BACKFILL-1',
            direction: 'BUY',
            marketHashName: 'AK-47 | Redline (Field-Tested)',
            paintWearRaw: '0.1899123456',
            paintSeed: 777,
            grossAmountCents: 46000,
            feeCents: 0,
            netAmountCents: 46000,
            tradeTime: buyTime,
            rawPayloadJson: '{}',
          },
        ],
        sellOrders: [],
        rentalOrders: [],
        wallet: null,
      },
      NOW,
    );

    state = loadFullPortfolioState();
    expect(state.assets).toHaveLength(1);
    expect(state.assets[0].costSource).toBe('SYNCED');
    expect(state.assets[0].purchaseCostCents).toBe(46000);
    expect(state.assets[0].purchasePlatform).toBe('BUFF');
    expect(state.assets[0].status).toBe('RENTING');
    expect(state.rentalOrders[0].assetId).toBe(state.assets[0].id);
    expect(state.cashflows.filter((c) => c.flowType === 'RENT_IN')).toHaveLength(1);
  });

  it('queues Tier 2 ambiguous rentals into PENDING_CONFIRM and resolves via confirmPendingOrderMatch', () => {
    const stateBefore = loadFullPortfolioState();
    const vulcan = stateBefore.dictionary.find(
      (d) => d.marketHashName === 'AK-47 | Vulcan (Minimal Wear)',
    );
    expect(vulcan).toBeDefined();

    // Two identical-skin assets with no wear/seed
    const assetA = createManualAsset({
      canonicalId: vulcan!.canonicalId,
      purchasePlatform: 'BUFF',
      purchaseCostCents: 220000,
      purchaseTime: NOW - 30 * DAY,
      initialStatus: 'IN_INVENTORY',
    });
    createManualAsset({
      canonicalId: vulcan!.canonicalId,
      purchasePlatform: 'BUFF',
      purchaseCostCents: 225000,
      purchaseTime: NOW - 28 * DAY,
      initialStatus: 'IN_INVENTORY',
    });

    const report = ingestPlatformSyncBatch(
      {
        platform: 'UUYP',
        buyOrders: [],
        sellOrders: [],
        rentalOrders: [
          {
            platform: 'UUYP',
            externalLeaseId: 'UU-AMBIG-1',
            status: 'ACTIVE',
            marketHashName: 'AK-47 | Vulcan (Minimal Wear)',
            paintWearRaw: null,
            paintSeed: null,
            leaseDays: 8,
            dailyRentCents: 200,
            grossRentCents: 1600,
            platformFeeCents: 0,
            netRentCents: 1600,
            depositCents: 50000,
            compensationCents: 0,
            startTime: NOW - 2 * DAY,
            expectedEndTime: NOW + 6 * DAY,
            rawPayloadJson: '{}',
          },
        ],
        wallet: null,
      },
      NOW,
    );

    expect(report.pendingConfirmCount).toBe(1);
    const queue = getPendingConfirmationOrders();
    expect(queue).toHaveLength(1);
    expect(queue[0].candidateAssets).toHaveLength(2);

    // User resolves in UI by binding to assetA
    confirmPendingOrderMatch({
      orderType: 'RENTAL',
      orderId: queue[0].orderId,
      targetAssetId: assetA,
      nowSec: NOW,
    });

    expect(getPendingConfirmationOrders()).toHaveLength(0);
    const stateAfter = loadFullPortfolioState();
    const updatedA = stateAfter.assets.find((a) => a.id === assetA);
    expect(updatedA?.status).toBe('RENTING');
    expect(stateAfter.rentalOrders[0].matchConfidence).toBe('MANUAL');
    expect(
      stateAfter.cashflows.filter((c) => c.flowType === 'RENT_IN' && c.assetId === assetA),
    ).toHaveLength(1);
  });
});
