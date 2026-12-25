import { describe, expect, it } from 'vitest';
import {
  buildPortfolioNavHistory,
  selectNavHistoryRange,
  toLocalDateKey,
} from '@/engine/navHistory';
import type {
  AssetRecord,
  FeeConfig,
  PlatformAccountRecord,
  PortfolioDailyNavRecord,
  PriceSnapshotRecord,
} from '@/types/domain';

const BASE_FEE: FeeConfig = {
  sellFeeRate: 0.025,
  withdrawFeeRate: 0.01,
  deductWithdrawFeeInApr: false,
};

function makeAsset(overrides: Partial<AssetRecord>): AssetRecord {
  return {
    id: 'asset-1',
    canonicalId: 'ak47-vulcan-ft',
    fingerprintHash: null,
    paintWearRaw: null,
    paintWear: null,
    paintSeed: null,
    phaseTag: null,
    stickersJson: null,
    currentSteamAssetId: null,
    status: 'IN_INVENTORY',
    holdingPurpose: 'RENTAL',
    costSource: 'MANUAL',
    purchasePlatform: 'BUFF',
    purchaseOrderId: null,
    purchaseTime: 0,
    purchaseCostCents: 100000,
    targetDailyRentCents: null,
    cooldownUntil: null,
    settledType: null,
    settledTime: null,
    settledNetCents: null,
    notes: null,
    createdAt: 0,
    updatedAt: 0,
    ...overrides,
  };
}

function makeAccount(availableBalanceCents: number): PlatformAccountRecord {
  return {
    id: 'acc-buff',
    platform: 'BUFF',
    authMode: 'WEBVIEW',
    secureCredKey: null,
    displayAccountName: 'Main',
    isConnected: true,
    availableBalanceCents,
    frozenBalanceCents: 0,
    pendingRentCents: 0,
    lastSyncOrderTime: 0,
    lastSyncedAt: null,
    updatedAt: 0,
  };
}

function makeQuote(canonicalId: string, sellFloorCents: number): PriceSnapshotRecord {
  return {
    canonicalId,
    primaryPlatform: 'BUFF',
    sellFloorCents,
    buyBidCents: Math.round(sellFloorCents * 0.9),
    platformPrices: {
      BUFF: {
        platform: 'BUFF',
        sellFloorCents,
        buyBidCents: Math.round(sellFloorCents * 0.9),
        updatedAt: 0,
      },
    },
    providerSource: 'CSQAQ',
    fetchedAt: 0,
  };
}

describe('navHistory real-data-only engine', () => {
  const daySec = 86_400;
  const nowSec = Math.floor(new Date(2026, 11, 25, 12, 0, 0).getTime() / 1000);

  it('hides the curve completely when neither multi-day snapshots nor K-line history exist', () => {
    const history = buildPortfolioNavHistory({
      assets: [makeAsset({ purchaseTime: nowSec - 45 * daySec, purchaseCostCents: 100000 })],
      quotesByCanonical: {
        'ak47-vulcan-ft': makeQuote('ak47-vulcan-ft', 130000),
      },
      accounts: [makeAccount(20000)],
      dailyNavs: [],
      itemPriceHistory: {},
      feeConfig: BASE_FEE,
      nowSec,
      currentNavFloorCents: 150000,
      currentNavLiquidationCents: 135000,
      currentActiveCostCents: 100000,
      currentCashTotalCents: 20000,
    });

    expect(history).toHaveLength(1);
    const stats = selectNavHistoryRange(history, '1M', 'FLOOR', nowSec);
    expect(stats.hasCurveData).toBe(false);
    expect(stats.deltaPct).toBeNull();
  });

  it('faithfully reproduces a market crash and rebound from fetched K-line history with cash included', () => {
    const dBefore = toLocalDateKey(nowSec - 20 * daySec);
    const dCrash = toLocalDateKey(nowSec - 10 * daySec);
    const dRebound = toLocalDateKey(nowSec - 2 * daySec);

    const history = buildPortfolioNavHistory({
      assets: [
        makeAsset({
          id: 'knife-1',
          canonicalId: 'karambit-doppler-fn',
          purchaseTime: nowSec - 25 * daySec,
          purchaseCostCents: 200000,
        }),
      ],
      quotesByCanonical: {
        'karambit-doppler-fn': makeQuote('karambit-doppler-fn', 180000),
      },
      accounts: [makeAccount(20000)], // ¥200 cash
      dailyNavs: [],
      itemPriceHistory: {
        'karambit-doppler-fn': [
          { priceDate: dBefore, sellFloorCents: 200000 }, // ¥2,000
          { priceDate: dCrash, sellFloorCents: 110000 },  // ¥1,100 crash (-45%)
          { priceDate: dRebound, sellFloorCents: 180000 }, // ¥1,800 rebound
        ],
      },
      feeConfig: BASE_FEE,
      nowSec,
      currentNavFloorCents: 200000, // ¥1,800 + ¥200 cash
      currentNavLiquidationCents: 180000,
      currentActiveCostCents: 200000,
      currentCashTotalCents: 20000,
    });

    const pBefore = history.find((p) => p.date === dBefore);
    const pCrash = history.find((p) => p.date === dCrash);
    const pRebound = history.find((p) => p.date === dRebound);
    const pToday = history[history.length - 1];

    expect(pBefore?.navFloorCents).toBe(220000); // ¥2,000 + ¥200 cash
    expect(pCrash?.navFloorCents).toBe(130000);  // ¥1,100 + ¥200 cash (real crash preserved!)
    expect(pRebound?.navFloorCents).toBe(200000); // ¥1,800 + ¥200 cash
    expect(pToday.isRecordedSnapshot).toBe(true);

    const stats = selectNavHistoryRange(history, '1M', 'FLOOR', nowSec);
    expect(stats.hasCurveData).toBe(true);
    expect(stats.hasHistoricalKlinePoints).toBe(true);
  });

  it('strictly prioritizes real recorded portfolio_daily_nav snapshots over K-line values', () => {
    const targetDate = toLocalDateKey(nowSec - 3 * daySec);
    const recorded: PortfolioDailyNavRecord = {
      snapshotDate: targetDate,
      cashTotalCents: 10000,
      inInventoryValCents: 88800,
      rentingValCents: 0,
      cooldownValCents: 0,
      totalCostCents: 100000,
      cumNetRentCents: 5000,
      navFloorCents: 98800,
      navLiquidationCents: 91000,
      createdAt: nowSec - 3 * daySec,
    };

    const history = buildPortfolioNavHistory({
      assets: [makeAsset({ purchaseTime: nowSec - 10 * daySec, purchaseCostCents: 100000 })],
      quotesByCanonical: {
        'ak47-vulcan-ft': makeQuote('ak47-vulcan-ft', 150000),
      },
      accounts: [makeAccount(10000)],
      dailyNavs: [recorded],
      itemPriceHistory: {
        'ak47-vulcan-ft': [
          { priceDate: targetDate, sellFloorCents: 150000 },
        ],
      },
      feeConfig: BASE_FEE,
      nowSec,
    });

    const hit = history.find((p) => p.date === targetDate);
    expect(hit).toEqual({
      date: targetDate,
      navFloorCents: 98800,
      navLiquidationCents: 91000,
      costBasisCents: 100000,
      cumNetRentCents: 5000,
      openPnlFloorCents: -6200, // 88800 - 100000 + 5000 (cash 10000 excluded!)
      openPnlLiquidationCents: -13900, // (91000 - 9900 discounted cash) - 100000 + 5000
      isRecordedSnapshot: true,
    });
  });

  it('computes exact historical openPnlFloorCents excluding wallet cash and including rent, compensation, settled P/L, and withdraw fees', () => {
    const dMid = toLocalDateKey(nowSec - 5 * daySec);
    const history = buildPortfolioNavHistory({
      assets: [
        makeAsset({
          id: 'held',
          canonicalId: 'ak47-vulcan-ft',
          purchaseTime: nowSec - 15 * daySec,
          purchaseCostCents: 100000,
        }),
        makeAsset({
          id: 'sold',
          canonicalId: 'sold-item',
          purchaseTime: nowSec - 20 * daySec,
          purchaseCostCents: 50000,
          status: 'SETTLED',
          settledTime: nowSec - 8 * daySec,
          settledNetCents: 62000, // +12000 realized
        }),
      ],
      quotesByCanonical: {},
      accounts: [makeAccount(30000)], // ¥300 cash MUST NOT count as P/L
      dailyNavs: [],
      itemPriceHistory: {
        'ak47-vulcan-ft': [
          { priceDate: dMid, sellFloorCents: 92000 }, // -8000 unrealized
        ],
      },
      rentalOrders: [
        {
          id: 'r-comp',
          platform: 'BUFF',
          externalLeaseId: 'ext-comp',
          syncAccountId: 'main',
          assetId: 'held',
          canonicalId: 'ak47-vulcan-ft',
          matchConfidence: 'EXACT',
          status: 'COMPLETED',
          leaseDays: 8,
          dailyRentCents: 500,
          grossRentCents: 4000,
          platformFeeCents: 0,
          isSubleased: false,
          subleaseRewardCents: 0,
          netRentCents: 4000,
          depositCents: 0,
          compensationCents: 1500,
          startTime: nowSec - 10 * daySec,
          expectedEndTime: nowSec - 2 * daySec,
          actualReturnTime: nowSec - 2 * daySec,
          cooldownEndTime: null,
          sourceUpdatedAt: null,
          rawPayloadJson: null,
          createdAt: nowSec - 10 * daySec,
          updatedAt: nowSec - 10 * daySec,
        },
      ],
      withdrawals: [
        {
          id: 'w1',
          platform: 'BUFF',
          grossAmountCents: 50000,
          feeCents: 500,
          netReceivedCents: 49500,
          channel: 'ALIPAY',
          withdrawTime: nowSec - 7 * daySec,
          notes: null,
          createdAt: nowSec - 7 * daySec,
        },
      ],
      feeConfig: BASE_FEE,
      nowSec,
      currentNavFloorCents: 122000,
      currentActiveCostCents: 100000,
      currentCumNetRentCents: 5500,
      currentOpenPnlFloorCents: 9000,
    });

    const mid = history.find((p) => p.date === dMid)!;
    // nav includes ¥300 cash: 92000 + 30000 = 122000
    expect(mid.navFloorCents).toBe(122000);
    // openPnl excludes cash: -8000 (unrealized) + 4000 (rent) + 1500 (comp) + 12000 (settled) - 500 (wd fee) = +9000
    expect(mid.openPnlFloorCents).toBe(9000);
    const today = history[history.length - 1];
    expect(today.openPnlFloorCents).toBe(9000);
  });

  it('accumulates historical cumNetRentCents and uses createdAt fallback when purchaseTime is 0', () => {
    const dEarly = toLocalDateKey(nowSec - 10 * daySec);
    const dMid = toLocalDateKey(nowSec - 5 * daySec);
    const history = buildPortfolioNavHistory({
      assets: [
        makeAsset({
          id: 'no-purchase-time',
          canonicalId: 'ak47-vulcan-ft',
          purchaseTime: 0,
          createdAt: nowSec - 15 * daySec,
          purchaseCostCents: 80000,
        }),
      ],
      quotesByCanonical: {},
      accounts: [makeAccount(0)],
      dailyNavs: [],
      itemPriceHistory: {
        'ak47-vulcan-ft': [
          { priceDate: dEarly, sellFloorCents: 90000 },
          { priceDate: dMid, sellFloorCents: 95000 },
        ],
      },
      rentalOrders: [
        {
          id: 'r1',
          platform: 'BUFF',
          externalLeaseId: 'ext-1',
          syncAccountId: 'main',
          assetId: 'no-purchase-time',
          canonicalId: 'ak47-vulcan-ft',
          matchConfidence: 'EXACT',
          status: 'COMPLETED',
          leaseDays: 8,
          dailyRentCents: 500,
          grossRentCents: 4000,
          platformFeeCents: 0,
          isSubleased: false,
          subleaseRewardCents: 0,
          netRentCents: 4000,
          depositCents: 0,
          compensationCents: 0,
          startTime: nowSec - 11 * daySec,
          expectedEndTime: nowSec - 3 * daySec,
          actualReturnTime: nowSec - 3 * daySec,
          cooldownEndTime: nowSec,
          sourceUpdatedAt: null,
          rawPayloadJson: null,
          createdAt: nowSec - 11 * daySec,
          updatedAt: nowSec - 11 * daySec,
        },
        {
          id: 'r2',
          platform: 'BUFF',
          externalLeaseId: 'ext-2',
          syncAccountId: 'main',
          assetId: 'no-purchase-time',
          canonicalId: 'ak47-vulcan-ft',
          matchConfidence: 'EXACT',
          status: 'ACTIVE',
          leaseDays: 8,
          dailyRentCents: 600,
          grossRentCents: 4800,
          platformFeeCents: 0,
          isSubleased: false,
          subleaseRewardCents: 0,
          netRentCents: 4800,
          depositCents: 0,
          compensationCents: 0,
          startTime: nowSec - 6 * daySec,
          expectedEndTime: nowSec + 2 * daySec,
          actualReturnTime: null,
          cooldownEndTime: null,
          sourceUpdatedAt: null,
          rawPayloadJson: null,
          createdAt: nowSec - 6 * daySec,
          updatedAt: nowSec - 6 * daySec,
        },
      ],
      feeConfig: BASE_FEE,
      nowSec,
    });

    const pEarly = history.find((p) => p.date === dEarly);
    const pMid = history.find((p) => p.date === dMid);
    expect(pEarly?.navFloorCents).toBe(90000);
    expect(pEarly?.cumNetRentCents).toBe(4000);
    expect(pMid?.navFloorCents).toBe(95000);
    expect(pMid?.cumNetRentCents).toBe(8800);
  });

  it('drops settled items after settledTime', () => {
    const dHold = toLocalDateKey(nowSec - 8 * daySec);
    const dAfterSell = toLocalDateKey(nowSec - 2 * daySec);
    const history = buildPortfolioNavHistory({
      assets: [
        makeAsset({
          id: 'held',
          purchaseTime: nowSec - 15 * daySec,
          purchaseCostCents: 100000,
        }),
        makeAsset({
          id: 'sold',
          canonicalId: 'm4a1-printstream',
          purchaseTime: nowSec - 12 * daySec,
          purchaseCostCents: 50000,
          status: 'SETTLED',
          settledTime: nowSec - 5 * daySec,
          settledNetCents: 60000,
        }),
      ],
      quotesByCanonical: {},
      accounts: [makeAccount(0)],
      dailyNavs: [],
      itemPriceHistory: {
        'ak47-vulcan-ft': [
          { priceDate: dHold, sellFloorCents: 100000 },
          { priceDate: dAfterSell, sellFloorCents: 100000 },
        ],
        'm4a1-printstream': [
          { priceDate: dHold, sellFloorCents: 55000 },
          { priceDate: dAfterSell, sellFloorCents: 60000 },
        ],
      },
      feeConfig: BASE_FEE,
      nowSec,
    });

    expect(history.find((p) => p.date === dHold)?.navFloorCents).toBe(155000);
    expect(history.find((p) => p.date === dAfterSell)?.navFloorCents).toBe(100000);
  });
});
