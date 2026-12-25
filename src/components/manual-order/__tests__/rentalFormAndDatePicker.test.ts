import { beforeEach, describe, expect, it } from 'vitest';
import { __resetTestMemoryDatabase } from '@/db/__tests__/mockExpoSqlite';
import { resetDatabaseInitFlagForTests } from '@/db/client';
import { seedDemoPortfolio } from '@/db/seed';
import {
  addManualRentalOrder,
  createManualAsset,
  loadFullPortfolioState,
  updateRentalOrderDetails,
  updateTradeOrderDetails,
} from '@/db/repositories/portfolioRepo';
import { syncRentalAmounts } from '@/components/manual-order/rentalFormMath';
import {
  buildCalendarMonthCells,
  formatDateYmd,
  parseYmdParts,
} from '@/utils/dateInput';

describe('Manual rental bidirectional math, calendar helpers, and gross override', () => {
  const nowSec = 1766000000;

  beforeEach(() => {
    __resetTestMemoryDatabase();
    resetDatabaseInitFlagForTests();
    seedDemoPortfolio();
  });

  it('syncs daily rent and total gross rent bidirectionally across edits and duration changes', () => {
    // Daily -> Total
    expect(
      syncRentalAmounts({
        editedField: 'DAILY',
        lastEditedRentField: 'DAILY',
        daysStr: '8',
        dailyStr: '0.7',
        totalStr: '',
      }),
    ).toEqual({
      dailyStr: '0.7',
      totalStr: '5.60',
      lastEditedRentField: 'DAILY',
    });

    // Total -> Daily
    expect(
      syncRentalAmounts({
        editedField: 'TOTAL',
        lastEditedRentField: 'DAILY',
        daysStr: '8',
        dailyStr: '0.7',
        totalStr: '10',
      }),
    ).toEqual({
      dailyStr: '1.25',
      totalStr: '10',
      lastEditedRentField: 'TOTAL',
    });

    // Changing days keeps last edited DAILY field
    expect(
      syncRentalAmounts({
        editedField: 'DAYS',
        lastEditedRentField: 'DAILY',
        daysStr: '10',
        dailyStr: '0.7',
        totalStr: '5.60',
      }),
    ).toEqual({
      dailyStr: '0.7',
      totalStr: '7.00',
      lastEditedRentField: 'DAILY',
    });

    // Changing days keeps last edited TOTAL field
    expect(
      syncRentalAmounts({
        editedField: 'DAYS',
        lastEditedRentField: 'TOTAL',
        daysStr: '30',
        dailyStr: '1.25',
        totalStr: '30',
      }),
    ).toEqual({
      dailyStr: '1.00',
      totalStr: '30',
      lastEditedRentField: 'TOTAL',
    });

    // Clearing either input clears the paired field
    expect(
      syncRentalAmounts({
        editedField: 'DAILY',
        lastEditedRentField: 'DAILY',
        daysStr: '8',
        dailyStr: '',
        totalStr: '5.60',
      }),
    ).toEqual({
      dailyStr: '',
      totalStr: '',
      lastEditedRentField: 'DAILY',
    });
  });

  it('builds Monday-first calendar grids and validates YYYY-MM-DD parts including leap years', () => {
    expect(formatDateYmd(2026, 4, 3)).toBe('2026-04-03');
    expect(parseYmdParts('2024-02-29')).toEqual({ year: 2024, month: 2, day: 29 });
    expect(parseYmdParts('2026-02-29')).toBeNull();
    expect(parseYmdParts('2026-13-01')).toBeNull();

    // Feb 2024 starts on Thursday -> 3 leading nulls (Mon..Wed), 29 days, 3 trailing nulls -> 35 cells
    const feb2024 = buildCalendarMonthCells(2024, 2);
    expect(feb2024).toHaveLength(35);
    expect(feb2024.slice(0, 4)).toEqual([null, null, null, 1]);
    expect(feb2024.filter((d) => d !== null)).toHaveLength(29);

    // Feb 2026 starts on Sunday -> 6 leading nulls (Mon..Sat), 28 days, 1 trailing null -> 35 cells
    const feb2026 = buildCalendarMonthCells(2026, 2);
    expect(feb2026).toHaveLength(35);
    expect(feb2026.slice(0, 7)).toEqual([null, null, null, null, null, null, 1]);
    expect(feb2026.filter((d) => d !== null)).toHaveLength(28);
  });

  it('persists exact grossRentOverrideCents without daily rounding drift', () => {
    const canonicalId = loadFullPortfolioState().dictionary[0].canonicalId;
    const assetId = createManualAsset({
      canonicalId,
      purchasePlatform: 'UUYP',
      purchaseCostCents: 100000,
      purchaseTime: nowSec - 60 * 86400,
      initialStatus: 'IN_INVENTORY',
    });

    const leaseId = addManualRentalOrder({
      assetId,
      platform: 'UUYP',
      status: 'COMPLETED',
      leaseDays: 30,
      dailyRentCents: 33,
      grossRentOverrideCents: 1000,
      platformFeeRate: 0.2,
      depositCents: 100000,
      startTime: nowSec - 35 * 86400,
    });

    const rental = loadFullPortfolioState().rentalOrders.find(
      (r) => r.id === leaseId,
    )!;
    expect(rental.grossRentCents).toBe(1000);
    expect(rental.platformFeeCents).toBe(200);
    expect(rental.netRentCents).toBe(800);
  });

  it('rebinds a rental order to another holding and updates cashflows, platform, status, and fees', () => {
    const canonicalId = loadFullPortfolioState().dictionary[0].canonicalId;
    const assetA = createManualAsset({
      canonicalId,
      purchasePlatform: 'BUFF',
      purchaseCostCents: 100000,
      purchaseTime: nowSec - 60 * 86400,
      initialStatus: 'IN_INVENTORY',
    });
    const assetB = createManualAsset({
      canonicalId,
      purchasePlatform: 'C5',
      purchaseCostCents: 95000,
      purchaseTime: nowSec - 50 * 86400,
      initialStatus: 'IN_INVENTORY',
    });

    const leaseId = addManualRentalOrder({
      assetId: assetA,
      platform: 'UUYP',
      status: 'ACTIVE',
      leaseDays: 8,
      dailyRentCents: 100,
      platformFeeRate: 0,
      depositCents: 100000,
      startTime: nowSec - 2 * 86400,
    });

    updateRentalOrderDetails({
      rentalId: leaseId,
      assetId: assetB,
      platform: 'C5',
      status: 'ACTIVE',
      leaseDays: 10,
      grossRentCents: 1500,
      platformFeeCents: 300,
      compensationCents: 100,
      lockFee: true,
      nowSec,
    });

    const state = loadFullPortfolioState();
    const updatedRental = state.rentalOrders.find((r) => r.id === leaseId)!;
    expect(updatedRental.assetId).toBe(assetB);
    expect(updatedRental.platform).toBe('C5');
    expect(updatedRental.leaseDays).toBe(10);
    expect(updatedRental.grossRentCents).toBe(1500);
    expect(updatedRental.platformFeeCents).toBe(300);
    expect(updatedRental.netRentCents).toBe(1200);
    expect(updatedRental.compensationCents).toBe(100);

    const rentCf = state.cashflows.find(
      (c) => c.refOrderType === 'RENTAL' && c.refOrderId === leaseId && c.flowType === 'RENT_IN',
    )!;
    expect(rentCf.assetId).toBe(assetB);
    expect(rentCf.amountCents).toBe(1200);

    expect(state.assets.find((a) => a.id === assetA)!.status).toBe('IN_INVENTORY');
    expect(state.assets.find((a) => a.id === assetB)!.status).toBe('RENTING');

    // Verify trade order rebind updates old & new asset cost linkage cleanly
    const buyOrder = state.tradeOrders.find(
      (o) => o.assetId === assetA && o.direction === 'BUY',
    );
    if (buyOrder) {
      updateTradeOrderDetails({
        tradeOrderId: buyOrder.id,
        assetId: assetB,
        platform: 'ECO',
        grossAmountCents: 88000,
        feeCents: 0,
        nowSec,
      });
      const after = loadFullPortfolioState();
      expect(after.assets.find((a) => a.id === assetB)!.purchaseCostCents).toBe(88000);
    }
  });
});
