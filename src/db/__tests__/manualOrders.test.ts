import { beforeEach, describe, expect, it } from 'vitest';
import { __resetTestMemoryDatabase } from '@/db/__tests__/mockExpoSqlite';
import { resetDatabaseInitFlagForTests } from '@/db/client';
import {
  clearAllPortfolioData,
  seedBaseReferenceData,
  seedDemoPortfolio,
  seedIfFirstLaunch,
} from '@/db/seed';
import {
  addDepositRecord,
  addManualBuyOrder,
  addManualHistoricalSellOrder,
  addWithdrawalRecord,
  createManualAsset,
  loadFullPortfolioState,
  settleAsset,
} from '@/db/repositories/portfolioRepo';

describe('Manual Buy / Sell / Historical Sell order backfill', () => {
  const nowSec = 1766000000;

  beforeEach(() => {
    __resetTestMemoryDatabase();
    resetDatabaseInitFlagForTests();
    seedDemoPortfolio();
  });

  it('addManualBuyOrder creates dictionary entry, asset, BUY order, and PURCHASE_OUT cashflow from a custom skin name with exterior', () => {
    const assetId = addManualBuyOrder({
      marketHashName: 'AK-47 | Custom Test',
      cnName: 'AK-47 | 测试皮肤',
      exterior: 'MW',
      purchasePlatform: 'OFFLINE',
      purchaseCostCents: 188800,
      purchaseTime: nowSec - 5 * 86400,
      initialStatus: 'IN_INVENTORY',
      paintWearRaw: '0.11223344',
      paintSeed: 321,
      notes: '线下补录',
    });

    const state = loadFullPortfolioState();
    const asset = state.assets.find((a) => a.id === assetId)!;
    const dict = state.dictionary.find((d) => d.canonicalId === asset.canonicalId)!;
    expect(dict.marketHashName).toBe('AK-47 | Custom Test (Minimal Wear)');
    expect(dict.cnName).toBe('AK-47 | 测试皮肤 (略有磨损)');
    expect(dict.exterior).toBe('MW');
    expect(dict.weaponType).toBe('RIFLE');
    expect(asset.purchaseCostCents).toBe(188800);
    expect(asset.paintWearRaw).toBe('0.11223344');
    expect(asset.paintSeed).toBe(321);

    const buyOrder = state.tradeOrders.find(
      (o) => o.assetId === assetId && o.direction === 'BUY',
    )!;
    expect(buyOrder.platform).toBe('OFFLINE');
    expect(buyOrder.netAmountCents).toBe(188800);
    expect(buyOrder.matchConfidence).toBe('MANUAL');

    const buyFlow = state.cashflows.find(
      (c) => c.assetId === assetId && c.flowType === 'PURCHASE_OUT',
    )!;
    expect(buyFlow.amountCents).toBe(-188800);
    expect(buyFlow.flowTime).toBe(nowSec - 5 * 86400);
  });

  it('addManualBuyOrder attaches cost to an existing UNLINKED asset without duplicating holdings', () => {
    const before = loadFullPortfolioState();
    const canonicalId = before.dictionary[0].canonicalId;
    const unlinkedId = createManualAsset({
      canonicalId,
      purchasePlatform: 'STEAM',
      purchaseCostCents: 0,
      purchaseTime: nowSec - 10 * 86400,
      initialStatus: 'IN_INVENTORY',
    });
    const countAfterCreate = loadFullPortfolioState().assets.length;

    const returnedId = addManualBuyOrder({
      targetAssetId: unlinkedId,
      purchasePlatform: 'UUYP',
      purchaseCostCents: 99900,
      purchaseTime: nowSec - 12 * 86400,
      notes: '补录老买单',
    });

    expect(returnedId).toBe(unlinkedId);
    const state = loadFullPortfolioState();
    expect(state.assets.length).toBe(countAfterCreate);
    const updated = state.assets.find((a) => a.id === unlinkedId)!;
    expect(updated.costSource).toBe('MANUAL');
    expect(updated.purchaseCostCents).toBe(99900);
    expect(updated.purchasePlatform).toBe('UUYP');
    expect(updated.purchaseTime).toBe(nowSec - 12 * 86400);
  });

  it('settleAsset stores explicit grossAmountCents and feeCents and marks asset SETTLED', () => {
    const canonicalId = loadFullPortfolioState().dictionary[0].canonicalId;
    const assetId = createManualAsset({
      canonicalId,
      purchasePlatform: 'BUFF',
      purchaseCostCents: 100000,
      purchaseTime: nowSec - 20 * 86400,
      initialStatus: 'IN_INVENTORY',
    });

    settleAsset({
      assetId,
      settledType: 'SOLD',
      grossAmountCents: 120000,
      feeCents: 3000,
      settledNetCents: 117000,
      settledTime: nowSec - 86400,
      platform: 'BUFF',
    });

    const state = loadFullPortfolioState();
    const asset = state.assets.find((a) => a.id === assetId)!;
    expect(asset.status).toBe('SETTLED');
    expect(asset.settledNetCents).toBe(117000);

    const sellOrder = state.tradeOrders.find(
      (o) => o.assetId === assetId && o.direction === 'SELL',
    )!;
    expect(sellOrder.grossAmountCents).toBe(120000);
    expect(sellOrder.feeCents).toBe(3000);
    expect(sellOrder.netAmountCents).toBe(117000);

    const sellFlow = state.cashflows.find(
      (c) => c.assetId === assetId && c.flowType === 'SELL_IN',
    )!;
    expect(sellFlow.amountCents).toBe(117000);
  });

  it('addManualHistoricalSellOrder supports both standalone zero-cost and paired cost sales', () => {
    const zeroCostAssetId = addManualHistoricalSellOrder({
      cnName: '老箱子',
      marketHashName: 'Old Case',
      exterior: 'NONE',
      platform: 'C5',
      settledType: 'SOLD',
      grossAmountCents: 5000,
      feeCents: 100,
      settledNetCents: 4900,
      settledTime: nowSec - 3 * 86400,
    });

    const pairedAssetId = addManualHistoricalSellOrder({
      cnName: '蝴蝶刀 | 历史单',
      marketHashName: 'Butterfly Knife | Historic',
      exterior: 'FN',
      platform: 'UUYP',
      settledType: 'BOUGHT_OUT',
      grossAmountCents: 500000,
      feeCents: 10000,
      settledNetCents: 490000,
      settledTime: nowSec - 2 * 86400,
      purchaseCostCents: 400000,
      notes: '租客买断补录',
    });

    const state = loadFullPortfolioState();
    const zeroAsset = state.assets.find((a) => a.id === zeroCostAssetId)!;
    expect(zeroAsset.status).toBe('SETTLED');
    expect(zeroAsset.costSource).toBe('UNLINKED');
    expect(
      state.tradeOrders.filter((o) => o.assetId === zeroCostAssetId && o.direction === 'BUY'),
    ).toHaveLength(0);
    const zeroSell = state.tradeOrders.find(
      (o) => o.assetId === zeroCostAssetId && o.direction === 'SELL',
    )!;
    expect(zeroSell.grossAmountCents).toBe(5000);
    expect(zeroSell.feeCents).toBe(100);
    expect(zeroSell.netAmountCents).toBe(4900);

    const pairedAsset = state.assets.find((a) => a.id === pairedAssetId)!;
    expect(pairedAsset.status).toBe('SETTLED');
    expect(pairedAsset.costSource).toBe('MANUAL');
    expect(pairedAsset.purchaseCostCents).toBe(400000);
    expect(pairedAsset.settledType).toBe('BOUGHT_OUT');
    expect(
      state.tradeOrders.some((o) => o.assetId === pairedAssetId && o.direction === 'BUY'),
    ).toBe(true);
    expect(
      state.tradeOrders.some((o) => o.assetId === pairedAssetId && o.direction === 'BUYOUT'),
    ).toBe(true);
    expect(
      state.cashflows.some((c) => c.assetId === pairedAssetId && c.flowType === 'PURCHASE_OUT'),
    ).toBe(true);
    expect(
      state.cashflows.some((c) => c.assetId === pairedAssetId && c.flowType === 'BUYOUT_IN'),
    ).toBe(true);
  });

  it('clearAllPortfolioData + seedIfFirstLaunch keeps dictionary, prices, and ledgers empty while manual buy still works', () => {
    addDepositRecord({
      platform: 'UUYP',
      amountCents: 100000,
      channel: '支付宝',
      depositTime: nowSec - 86400,
    });
    addWithdrawalRecord({
      platform: 'BUFF',
      grossAmountCents: 50000,
      feeCents: 500,
      channel: '支付宝',
      withdrawTime: nowSec - 86400,
    });

    clearAllPortfolioData(nowSec);
    // Simulate launching after a previous version cleared holdings but left SEED dictionary rows
    seedBaseReferenceData(nowSec);
    seedIfFirstLaunch();

    let state = loadFullPortfolioState();
    expect(state.assets).toHaveLength(0);
    expect(state.dictionary).toHaveLength(0);
    expect(Object.keys(state.prices)).toHaveLength(0);
    expect(state.deposits).toHaveLength(0);
    expect(state.withdrawals).toHaveLength(0);

    // Manual buy must still work cleanly starting from a completely empty dictionary
    const assetId = addManualBuyOrder({
      marketHashName: 'USP-S | Cortex',
      cnName: 'USP-S | 脑洞大开',
      exterior: 'MW',
      purchasePlatform: 'BUFF',
      purchaseCostCents: 4500,
      purchaseTime: nowSec - 3600,
    });
    state = loadFullPortfolioState();
    expect(state.assets.find((a) => a.id === assetId)).toBeDefined();
    expect(state.dictionary).toHaveLength(1);
  });
});
