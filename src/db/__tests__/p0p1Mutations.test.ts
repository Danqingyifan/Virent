import { beforeEach, describe, expect, it } from 'vitest';
import { __resetTestMemoryDatabase } from '@/db/__tests__/mockExpoSqlite';
import { resetDatabaseInitFlagForTests } from '@/db/client';
import { seedDemoPortfolio } from '@/db/seed';
import {
  addDepositRecord,
  addManualRentalOrder,
  createManualAsset,
  deleteDepositRecord,
  deleteRentalOrderById,
  deleteTradeOrderById,
  loadFullPortfolioState,
  settleAsset,
  updateAssetCostAndNotes,
  updateAssetManualStatus,
} from '@/db/repositories/portfolioRepo';

describe('P0/P1 repository mutations', () => {
  const nowSec = 1766000000;

  beforeEach(() => {
    __resetTestMemoryDatabase();
    resetDatabaseInitFlagForTests();
    seedDemoPortfolio();
  });

  it('updateAssetCostAndNotes updates purchase date, wear, seed, phaseTag, fingerprint, and PURCHASE_OUT cashflow', () => {
    const canonicalId = loadFullPortfolioState().dictionary[0].canonicalId;
    const assetId = createManualAsset({
      canonicalId,
      purchasePlatform: 'BUFF',
      purchaseCostCents: 100000,
      purchaseTime: nowSec - 10 * 86400,
      initialStatus: 'IN_INVENTORY',
    });

    const newTime = nowSec - 30 * 86400;
    updateAssetCostAndNotes({
      assetId,
      purchaseCostCents: 123400,
      purchaseTime: newTime,
      purchasePlatform: 'C5',
      notes: 'edited note',
      paintWearRaw: '0.1523456789',
      paintSeed: 661,
      phaseTag: 'Phase 2',
    });

    const state = loadFullPortfolioState();
    const updated = state.assets.find((a) => a.id === assetId)!;
    expect(updated.purchaseCostCents).toBe(123400);
    expect(updated.purchaseTime).toBe(newTime);
    expect(updated.purchasePlatform).toBe('C5');
    expect(updated.paintWearRaw).toBe('0.1523456789');
    expect(updated.paintSeed).toBe(661);
    expect(updated.phaseTag).toBe('Phase 2');
    expect(updated.fingerprintHash).not.toBeNull();
    expect(updated.notes).toBe('edited note');

    const buyFlow = state.cashflows.find(
      (c) => c.assetId === assetId && c.flowType === 'PURCHASE_OUT',
    )!;
    expect(buyFlow.amountCents).toBe(-123400);
    expect(buyFlow.flowTime).toBe(newTime);
  });

  it('updateAssetManualStatus closes active rentals when switching away from RENTING and sets cooldownUntil', () => {
    const canonicalId = loadFullPortfolioState().dictionary[0].canonicalId;
    const assetId = createManualAsset({
      canonicalId,
      purchasePlatform: 'UUYP',
      purchaseCostCents: 50000,
      purchaseTime: nowSec - 15 * 86400,
      initialStatus: 'IN_INVENTORY',
    });

    const rentalId = addManualRentalOrder({
      assetId,
      platform: 'UUYP',
      status: 'ACTIVE',
      leaseDays: 7,
      dailyRentCents: 500,
      platformFeeRate: 0.2,
      depositCents: 50000,
      startTime: nowSec - 2 * 86400,
    });

    expect(
      loadFullPortfolioState().assets.find((a) => a.id === assetId)!.status,
    ).toBe('RENTING');

    const cooldownUntil = nowSec + 8 * 86400;
    updateAssetManualStatus({
      assetId,
      status: 'COOLDOWN',
      cooldownUntil,
      nowSec,
    });

    const state = loadFullPortfolioState();
    const asset = state.assets.find((a) => a.id === assetId)!;
    const rental = state.rentalOrders.find((r) => r.id === rentalId)!;
    expect(asset.status).toBe('COOLDOWN');
    expect(asset.cooldownUntil).toBe(cooldownUntil);
    expect(rental.status).toBe('COMPLETED');
    expect(rental.cooldownEndTime).toBe(cooldownUntil);
  });

  it('deleteRentalOrderById removes rental cashflow and recalculates status from RENTING to IN_INVENTORY', () => {
    const canonicalId = loadFullPortfolioState().dictionary[0].canonicalId;
    const assetId = createManualAsset({
      canonicalId,
      purchasePlatform: 'UUYP',
      purchaseCostCents: 50000,
      purchaseTime: nowSec - 10 * 86400,
      initialStatus: 'IN_INVENTORY',
    });

    const rentalId = addManualRentalOrder({
      assetId,
      platform: 'UUYP',
      status: 'ACTIVE',
      leaseDays: 7,
      dailyRentCents: 500,
      platformFeeRate: 0.2,
      depositCents: 50000,
      startTime: nowSec - 1 * 86400,
    });

    deleteRentalOrderById(rentalId, nowSec);

    const state = loadFullPortfolioState();
    expect(state.rentalOrders.some((r) => r.id === rentalId)).toBe(false);
    expect(
      state.cashflows.some(
        (c) => c.refOrderType === 'RENTAL' && c.refOrderId === rentalId,
      ),
    ).toBe(false);
    expect(state.assets.find((a) => a.id === assetId)!.status).toBe(
      'IN_INVENTORY',
    );
  });

  it('deleteTradeOrderById reopens a settled asset on SELL deletion and unlinks cost on BUY deletion', () => {
    const canonicalId = loadFullPortfolioState().dictionary[0].canonicalId;
    const assetId = createManualAsset({
      canonicalId,
      purchasePlatform: 'BUFF',
      purchaseCostCents: 80000,
      purchaseTime: nowSec - 20 * 86400,
      initialStatus: 'IN_INVENTORY',
    });

    settleAsset({
      assetId,
      settledType: 'SOLD',
      settledNetCents: 90000,
      settledTime: nowSec - 2 * 86400,
      platform: 'BUFF',
    });

    let state = loadFullPortfolioState();
    expect(state.assets.find((a) => a.id === assetId)!.status).toBe('SETTLED');
    const sellOrder = state.tradeOrders.find(
      (o) => o.assetId === assetId && o.direction === 'SELL',
    )!;
    const buyOrder = state.tradeOrders.find(
      (o) => o.assetId === assetId && o.direction === 'BUY',
    )!;

    deleteTradeOrderById(sellOrder.id, nowSec);
    state = loadFullPortfolioState();
    expect(state.assets.find((a) => a.id === assetId)!.status).toBe(
      'IN_INVENTORY',
    );
    expect(state.assets.find((a) => a.id === assetId)!.settledType).toBeNull();

    deleteTradeOrderById(buyOrder.id, nowSec);
    state = loadFullPortfolioState();
    const unlinked = state.assets.find((a) => a.id === assetId)!;
    expect(unlinked.costSource).toBe('UNLINKED');
    expect(unlinked.purchaseCostCents).toBe(0);
    expect(unlinked.purchaseOrderId).toBeNull();
  });

  it('addDepositRecord and deleteDepositRecord persist in app_settings without polluting cashflow_ledger', () => {
    const beforeFlows = loadFullPortfolioState().cashflows.length;
    const dep = addDepositRecord({
      platform: 'UUYP',
      amountCents: 200000,
      channel: '支付宝',
      depositTime: nowSec - 86400,
      notes: '本金追加',
    });

    let state = loadFullPortfolioState();
    expect(state.deposits).toHaveLength(1);
    expect(state.deposits[0].amountCents).toBe(200000);
    expect(state.cashflows).toHaveLength(beforeFlows);

    deleteDepositRecord(dep.id);
    state = loadFullPortfolioState();
    expect(state.deposits).toHaveLength(0);
  });
});
