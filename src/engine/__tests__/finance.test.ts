import { describe, expect, it } from 'vitest';
import { selectBestPlatformQuote } from '@/db/repositories/settingsAndWalletRepo';
import {
  buildAssetPositionGroups,
  computeAssetMetrics,
  computeEstimatedNetExternalCapitalCents,
  computePortfolioSummary,
  DEFAULT_FEE_CONFIG,
  getSellFeeRateForPlatform,
  getWithdrawFeeRateForPlatform,
  mergeTimeIntervalsToDays,
} from '@/engine/finance';
import { isSaneBuyBid } from '@/engine/valuationBid';
import {
  AssetRecord,
  ItemDictionaryRecord,
  PlatformAccountRecord,
  PlatformPriceQuote,
  PriceSnapshotRecord,
  RentalOrderRecord,
  ValuationPlatform,
} from '@/types/domain';

const DAY = 86400;
const NOW = 1_750_000_000;

function makeAsset(overrides: Partial<AssetRecord> = {}): AssetRecord {
  return {
    id: 'asset-1',
    canonicalId: 'ak47-vulcan-mw',
    fingerprintHash: null,
    paintWearRaw: '0.09123456789123',
    paintWear: 0.09123456789123,
    paintSeed: 55,
    phaseTag: null,
    stickersJson: null,
    currentSteamAssetId: null,
    status: 'IN_INVENTORY',
    costSource: 'SYNCED',
    purchasePlatform: 'BUFF',
    purchaseOrderId: null,
    purchaseTime: NOW - 100 * DAY,
    purchaseCostCents: 200000, // ¥2000.00
    targetDailyRentCents: 250,
    cooldownUntil: null,
    settledType: null,
    settledTime: null,
    settledNetCents: null,
    notes: null,
    createdAt: NOW - 100 * DAY,
    updatedAt: NOW,
    ...overrides,
  };
}

describe('rental finance engine', () => {
  it('merges overlapping time intervals accurately into fractional days', () => {
    const days = mergeTimeIntervalsToDays([
      [0, 10 * DAY],
      [8 * DAY, 15 * DAY],
      [20 * DAY, 25 * DAY],
    ]);
    expect(days).toBeCloseTo(20, 6);
  });

  it('decomposes holding period into renting, cooldown, and idle days with Realized APR', () => {
    const asset = makeAsset({ purchaseTime: NOW - 100 * DAY, purchaseCostCents: 200000 });
    const rentals: RentalOrderRecord[] = [
      {
        id: 'r-1',
        platform: 'UUYP',
        externalLeaseId: 'l-1',
        assetId: 'asset-1',
        canonicalId: 'ak47-vulcan-mw',
        matchConfidence: 'EXACT',
        status: 'COMPLETED',
        leaseDays: 30,
        dailyRentCents: 250,
        grossRentCents: 7500,
        platformFeeCents: 750,
        netRentCents: 6750,
        depositCents: 220000,
        compensationCents: 250, // sticker scratch compensation
        startTime: NOW - 90 * DAY,
        expectedEndTime: NOW - 60 * DAY,
        actualReturnTime: NOW - 60 * DAY,
        cooldownEndTime: NOW - 52 * DAY, // 8d cooldown
        rawPayloadJson: null,
        createdAt: NOW - 90 * DAY,
        updatedAt: NOW - 60 * DAY,
      },
      {
        id: 'r-2',
        platform: 'UUYP',
        externalLeaseId: 'l-2',
        assetId: 'asset-1',
        canonicalId: 'ak47-vulcan-mw',
        matchConfidence: 'EXACT',
        status: 'COMPLETED',
        leaseDays: 20,
        dailyRentCents: 250,
        grossRentCents: 5000,
        platformFeeCents: 500,
        netRentCents: 4500,
        depositCents: 220000,
        compensationCents: 0,
        startTime: NOW - 40 * DAY,
        expectedEndTime: NOW - 20 * DAY,
        actualReturnTime: NOW - 20 * DAY,
        cooldownEndTime: NOW - 12 * DAY, // 8d cooldown
        rawPayloadJson: null,
        createdAt: NOW - 40 * DAY,
        updatedAt: NOW - 20 * DAY,
      },
    ];

    const quote: PriceSnapshotRecord = {
      canonicalId: 'ak47-vulcan-mw',
      primaryPlatform: 'BUFF',
      sellFloorCents: 210000,
      buyBidCents: 200000,
      platformPrices: {},
      providerSource: 'SEED',
      fetchedAt: NOW,
    };

    const m = computeAssetMetrics(
      asset,
      rentals,
      quote,
      { sellFeeRate: 0.025, withdrawFeeRate: 0.01, deductWithdrawFeeInApr: true },
      NOW,
    );

    // Total 100d = 50d renting + (8d initial + 8d + 8d = 24d cooldown) + 26d idle
    expect(m.holdingDays).toBeCloseTo(100, 4);
    expect(m.rentingDays).toBeCloseTo(50, 4);
    expect(m.cooldownDays).toBeCloseTo(24, 4);
    expect(m.idleDays).toBeCloseTo(26, 4);
    expect(m.occupancyRate).toBeCloseTo(0.5, 4);
    expect(m.isShortSample).toBe(false);

    // Net rent + compensation = 6750 + 250 + 4500 = 11500 cents (¥115)
    expect(m.netRentEarnedCents).toBe(11500);
    expect(m.paybackRatio).toBeCloseTo(11500 / 200000, 6);

    // Realized APR = (11500 * 0.99 / 200000) * (365 / 100)
    const expectedApr = ((11500 * 0.99) / 200000) * (365 / 100);
    expect(m.realizedRentalApr).toBeCloseTo(expectedApr, 6);

    // Liquidation net = round(200000 * 0.975 * 0.99) = 193050
    expect(m.liquidationNetValueCents).toBe(193050);

    // Total PnL = 11500 + (210000 - 200000) = 21500
    expect(m.totalPnlCents).toBe(21500);
  });

  it('flags < 7 days holding as short sample and handles UNLINKED orphan cost safely', () => {
    const freshAsset = makeAsset({ purchaseTime: NOW - 3 * DAY });
    const freshMetrics = computeAssetMetrics(
      freshAsset,
      [],
      undefined,
      DEFAULT_FEE_CONFIG,
      NOW,
    );
    expect(freshMetrics.isShortSample).toBe(true);

    const orphanAsset = makeAsset({
      id: 'orphan-1',
      costSource: 'UNLINKED',
      purchaseCostCents: 0,
    });
    const orphanMetrics = computeAssetMetrics(
      orphanAsset,
      [],
      undefined,
      DEFAULT_FEE_CONFIG,
      NOW,
    );
    expect(orphanMetrics.paybackRatio).toBeNull();
    expect(orphanMetrics.realizedRentalApr).toBeNull();
    expect(orphanMetrics.comprehensiveApr).toBeNull();
  });

  it('computes dual-mode portfolio NAV and generates actionable todo alerts', () => {
    const orphan = makeAsset({
      id: 'orphan-a',
      costSource: 'UNLINKED',
      purchaseCostCents: 0,
      status: 'RENTING',
    });
    const cooling = makeAsset({
      id: 'cool-a',
      status: 'COOLDOWN',
      cooldownUntil: NOW + 6 * 3600,
    });
    const boughtOut = makeAsset({
      id: 'settled-a',
      status: 'SETTLED',
      settledType: 'BOUGHT_OUT',
      settledTime: NOW - 5 * DAY,
      settledNetCents: 230000,
    });

    const accounts: PlatformAccountRecord[] = [
      {
        id: 'BUFF',
        platform: 'BUFF',
        authMode: 'WEBVIEW',
        secureCredKey: null,
        displayAccountName: 'BUFF',
        isConnected: true,
        availableBalanceCents: 100000,
        frozenBalanceCents: 0,
        pendingRentCents: 0,
        lastSyncOrderTime: NOW,
        lastSyncedAt: NOW,
        updatedAt: NOW,
      },
    ];

    const quotes: Record<string, PriceSnapshotRecord> = {
      'ak47-vulcan-mw': {
        canonicalId: 'ak47-vulcan-mw',
        primaryPlatform: 'BUFF',
        sellFloorCents: 210000,
        buyBidCents: 200000,
        platformPrices: {},
        providerSource: 'SEED',
        fetchedAt: NOW,
      },
    };

    const summary = computePortfolioSummary(
      [orphan, cooling, boughtOut],
      {},
      quotes,
      accounts,
      DEFAULT_FEE_CONFIG,
      NOW,
    );

    // 2 active items * 210000 + 100000 cash = 520000
    expect(summary.navFloorCents).toBe(520000);
    // Liquidation: cash 100000 * 0.99 = 99000 + 2 * round(200000 * 0.975 * 0.99) = 99000 + 386100 = 485100
    expect(summary.navLiquidationCents).toBe(485100);
    expect(summary.settledRealizedPnlCents).toBe(30000);
    expect(summary.todoAlerts.some((t) => t.kind === 'UNLINKED_COST')).toBe(true);
    expect(summary.todoAlerts.some((t) => t.kind === 'COOLDOWN_READY')).toBe(true);
  });

  it('resolves per-platform sell and withdrawal fee rates with legacy fallback', () => {
    expect(getSellFeeRateForPlatform(DEFAULT_FEE_CONFIG, 'BUFF')).toBe(0.025);
    expect(getSellFeeRateForPlatform(DEFAULT_FEE_CONFIG, 'UUYP')).toBe(0.02);
    expect(getSellFeeRateForPlatform(DEFAULT_FEE_CONFIG, 'C5')).toBe(0.02);
    expect(getSellFeeRateForPlatform(DEFAULT_FEE_CONFIG, 'ECO')).toBe(0.02);
    expect(getSellFeeRateForPlatform(DEFAULT_FEE_CONFIG, 'OFFLINE')).toBe(0);
    expect(getSellFeeRateForPlatform(DEFAULT_FEE_CONFIG, 'MANUAL')).toBe(0);

    expect(getWithdrawFeeRateForPlatform(DEFAULT_FEE_CONFIG, 'BUFF')).toBe(0.01);
    expect(getWithdrawFeeRateForPlatform(DEFAULT_FEE_CONFIG, 'UUYP')).toBe(0.01);
    expect(getWithdrawFeeRateForPlatform(DEFAULT_FEE_CONFIG, 'C5')).toBe(0.01);
    expect(getWithdrawFeeRateForPlatform(DEFAULT_FEE_CONFIG, 'ECO')).toBe(0.01);

    const legacyCfg = {
      sellFeeRate: 0.03,
      withdrawFeeRate: 0.015,
      deductWithdrawFeeInApr: true,
    };
    expect(getSellFeeRateForPlatform(legacyCfg, 'UUYP')).toBe(0.03);
    expect(getWithdrawFeeRateForPlatform(legacyCfg, 'UUYP')).toBe(0.015);
    expect(getSellFeeRateForPlatform(legacyCfg, 'OFFLINE')).toBe(0);

    const customCfg = {
      sellFeeRate: 0.025,
      withdrawFeeRate: 0.01,
      deductWithdrawFeeInApr: true,
      sellFeeRates: { BUFF: 0.025, UUYP: 0.018, C5: 0.015, ECO: 0.01 },
      withdrawFeeRates: { BUFF: 0.01, UUYP: 0.005, C5: 0.02, ECO: 0.01 },
    };
    expect(getSellFeeRateForPlatform(customCfg, 'UUYP')).toBe(0.018);
    expect(getSellFeeRateForPlatform(customCfg, 'C5')).toBe(0.015);
    expect(getWithdrawFeeRateForPlatform(customCfg, 'UUYP')).toBe(0.005);
    expect(getWithdrawFeeRateForPlatform(customCfg, 'C5')).toBe(0.02);
  });

  it('applies per-platform sell/withdraw fees in liquidation NAV and rental APR', () => {
    const asset = makeAsset({
      id: 'asset-uuyp',
      canonicalId: 'skin-uuyp',
      purchaseTime: NOW - 100 * DAY,
      purchaseCostCents: 200000,
    });
    const rentals: RentalOrderRecord[] = [
      {
        id: 'r-u1',
        platform: 'UUYP',
        externalLeaseId: 'lu-1',
        assetId: 'asset-uuyp',
        canonicalId: 'skin-uuyp',
        matchConfidence: 'EXACT',
        status: 'COMPLETED',
        leaseDays: 10,
        dailyRentCents: 1000,
        grossRentCents: 10000,
        platformFeeCents: 0,
        netRentCents: 10000,
        depositCents: 200000,
        compensationCents: 0,
        startTime: NOW - 80 * DAY,
        expectedEndTime: NOW - 70 * DAY,
        actualReturnTime: NOW - 70 * DAY,
        cooldownEndTime: NOW - 62 * DAY,
        rawPayloadJson: null,
        createdAt: NOW - 80 * DAY,
        updatedAt: NOW - 70 * DAY,
      },
      {
        id: 'r-c1',
        platform: 'C5',
        externalLeaseId: 'lc-1',
        assetId: 'asset-uuyp',
        canonicalId: 'skin-uuyp',
        matchConfidence: 'EXACT',
        status: 'COMPLETED',
        leaseDays: 10,
        dailyRentCents: 1000,
        grossRentCents: 10000,
        platformFeeCents: 0,
        netRentCents: 10000,
        depositCents: 200000,
        compensationCents: 0,
        startTime: NOW - 50 * DAY,
        expectedEndTime: NOW - 40 * DAY,
        actualReturnTime: NOW - 40 * DAY,
        cooldownEndTime: NOW - 32 * DAY,
        rawPayloadJson: null,
        createdAt: NOW - 50 * DAY,
        updatedAt: NOW - 40 * DAY,
      },
    ];
    const quotes: Record<string, PriceSnapshotRecord> = {
      'skin-uuyp': {
        canonicalId: 'skin-uuyp',
        primaryPlatform: 'UUYP',
        sellFloorCents: 210000,
        buyBidCents: 200000,
        platformPrices: {},
        providerSource: 'SEED',
        fetchedAt: NOW,
      },
    };
    const accounts: PlatformAccountRecord[] = [
      {
        id: 'acc-buff',
        platform: 'BUFF',
        authMode: 'WEBVIEW',
        secureCredKey: null,
        displayAccountName: 'BUFF',
        isConnected: true,
        availableBalanceCents: 100000,
        frozenBalanceCents: 0,
        pendingRentCents: 0,
        lastSyncOrderTime: NOW,
        lastSyncedAt: NOW,
        updatedAt: NOW,
      },
      {
        id: 'acc-c5',
        platform: 'C5',
        authMode: 'WEBVIEW',
        secureCredKey: null,
        displayAccountName: 'C5',
        isConnected: true,
        availableBalanceCents: 100000,
        frozenBalanceCents: 0,
        pendingRentCents: 0,
        lastSyncOrderTime: NOW,
        lastSyncedAt: NOW,
        updatedAt: NOW,
      },
    ];
    const feeConfig = {
      sellFeeRate: 0.025,
      withdrawFeeRate: 0.01,
      deductWithdrawFeeInApr: true,
      sellFeeRates: { BUFF: 0.025, UUYP: 0.02, C5: 0.01, ECO: 0.02 },
      withdrawFeeRates: { BUFF: 0.01, UUYP: 0.005, C5: 0.02, ECO: 0.01 },
    };

    const m = computeAssetMetrics(asset, rentals, quotes['skin-uuyp'], feeConfig, NOW);
    // UUYP liquidation: round(200000 * 0.98 * 0.995) = 195020
    expect(m.liquidationNetValueCents).toBe(195020);
    // After-withdraw rent: 10000 * 0.995 + 10000 * 0.98 = 19750
    const expectedApr = (19750 / 200000) * (365 / 100);
    expect(m.realizedRentalApr).toBeCloseTo(expectedApr, 6);

    const summary = computePortfolioSummary(
      [asset],
      { 'asset-uuyp': rentals },
      quotes,
      accounts,
      feeConfig,
      NOW,
      'BUFF',
    );
    // Cash liq: BUFF 100000*0.99 (99000) + C5 100000*0.98 (98000) = 197000
    // Item liq: 195020 -> total 392020
    expect(summary.navLiquidationCents).toBe(392020);
    expect(summary.overallRealizedRentalApr).toBeCloseTo(expectedApr, 6);
  });

  it('does not fabricate post-return cooldown days for forwarded leases without cooldownEndTime', () => {
    const asset = makeAsset({
      purchasePlatform: 'OFFLINE',
      purchaseTime: NOW - 40 * DAY,
      purchaseCostCents: 100000,
    });
    const forwarded: RentalOrderRecord = {
      id: 'r-fwd',
      platform: 'ECO',
      externalLeaseId: 'eco-fwd-1',
      assetId: asset.id,
      canonicalId: asset.canonicalId,
      matchConfidence: 'EXACT',
      status: 'COMPLETED',
      leaseDays: 8,
      dailyRentCents: 200,
      grossRentCents: 1600,
      platformFeeCents: 0,
      netRentCents: 1600,
      depositCents: 100000,
      compensationCents: 0,
      startTime: NOW - 30 * DAY,
      expectedEndTime: NOW - 22 * DAY,
      actualReturnTime: NOW - 22 * DAY,
      cooldownEndTime: null,
      rawPayloadJson: null,
      createdAt: NOW - 30 * DAY,
      updatedAt: NOW - 22 * DAY,
    };

    const m = computeAssetMetrics(
      asset,
      [forwarded],
      undefined,
      DEFAULT_FEE_CONFIG,
      NOW,
    );
    expect(m.rentingDays).toBeCloseTo(8, 4);
    expect(m.cooldownDays).toBeCloseTo(0, 4);
    expect(m.idleDays).toBeCloseTo(32, 4);
  });

  describe('buildAssetPositionGroups (stock-style Option A)', () => {
    function makeRental(overrides: Partial<RentalOrderRecord> & { id: string; assetId: string }): RentalOrderRecord {
      return {
        platform: 'C5',
        externalLeaseId: `ext-${overrides.id}`,
        canonicalId: 'ak47-inheritance-mw',
        matchConfidence: 'EXACT',
        status: 'COMPLETED',
        leaseDays: 10,
        dailyRentCents: 100,
        grossRentCents: 1000,
        platformFeeCents: 0,
        netRentCents: 1000,
        depositCents: 0,
        compensationCents: 0,
        startTime: NOW - 20 * DAY,
        expectedEndTime: NOW - 10 * DAY,
        actualReturnTime: NOW - 10 * DAY,
        cooldownEndTime: null,
        rawPayloadJson: null,
        createdAt: NOW - 20 * DAY,
        updatedAt: NOW - 10 * DAY,
        ...overrides,
      };
    }

    const baseDict: Record<string, ItemDictionaryRecord> = {
      'ak47-inheritance-mw': {
        canonicalId: 'ak47-inheritance-mw',
        marketHashName: 'AK-47 | Inheritance (Minimal Wear)',
        cnName: 'AK-47 | 流金王朝 (略有磨损)',
        weaponType: 'RIFLE',
        exterior: 'MW',
        buffGoodsId: null,
        uuypTemplateId: null,
        c5ItemId: null,
        ecoItemId: null,
        iconUrl: null,
        updatedAt: NOW,
      },
      'classic-vanilla-en': {
        canonicalId: 'classic-vanilla-en',
        marketHashName: '★ Classic Knife',
        cnName: '海豹短刀（★）',
        weaponType: 'KNIFE',
        exterior: 'NONE',
        buffGoodsId: null,
        uuypTemplateId: null,
        c5ItemId: null,
        ecoItemId: null,
        iconUrl: null,
        updatedAt: NOW,
      },
      'classic-vanilla-cn': {
        canonicalId: 'classic-vanilla-cn',
        marketHashName: '海豹短刀（★）',
        cnName: '海豹短刀（★）',
        weaponType: 'KNIFE',
        exterior: 'NONE',
        buffGoodsId: null,
        uuypTemplateId: null,
        c5ItemId: null,
        ecoItemId: null,
        iconUrl: null,
        updatedAt: NOW,
      },
      'classic-blue-steel-mw': {
        canonicalId: 'classic-blue-steel-mw',
        marketHashName: '★ Classic Knife | Blue Steel (Minimal Wear)',
        cnName: '海豹短刀（★） | 蓝钢 (略有磨损)',
        weaponType: 'KNIFE',
        exterior: 'MW',
        buffGoodsId: null,
        uuypTemplateId: null,
        c5ItemId: null,
        ecoItemId: null,
        iconUrl: null,
        updatedAt: NOW,
      },
    };

    it('merges painted copies across wear/status with average cost and capital-weighted APR', () => {
      const lot1 = makeAsset({
        id: 'ak-1',
        canonicalId: 'ak47-inheritance-mw',
        status: 'RENTING',
        paintWear: 0.081,
        paintWearRaw: '0.0810',
        purchasePlatform: 'OFFLINE',
        purchaseTime: NOW - 100 * DAY,
        purchaseCostCents: 100000, // ¥1000
      });
      const lot2 = makeAsset({
        id: 'ak-2',
        canonicalId: 'ak47-inheritance-mw',
        status: 'IN_INVENTORY',
        paintWear: 0.125,
        paintWearRaw: '0.1250',
        purchasePlatform: 'OFFLINE',
        purchaseTime: NOW - 50 * DAY,
        purchaseCostCents: 200000, // ¥2000
      });
      const rentalsByAsset = {
        'ak-1': [
          makeRental({
            id: 'r-ak-1',
            assetId: 'ak-1',
            status: 'ACTIVE',
            netRentCents: 10000,
            startTime: NOW - 40 * DAY,
            expectedEndTime: NOW + 5 * DAY,
            actualReturnTime: null,
          }),
        ],
        'ak-2': [
          makeRental({
            id: 'r-ak-2',
            assetId: 'ak-2',
            status: 'COMPLETED',
            netRentCents: 5000,
            startTime: NOW - 30 * DAY,
            expectedEndTime: NOW - 20 * DAY,
            actualReturnTime: NOW - 20 * DAY,
          }),
        ],
      };
      const quotes: Record<string, PriceSnapshotRecord> = {
        'ak47-inheritance-mw': {
          canonicalId: 'ak47-inheritance-mw',
          primaryPlatform: 'BUFF',
          sellFloorCents: 180000,
          buyBidCents: 170000,
          platformPrices: {},
          providerSource: 'SEED',
          fetchedAt: NOW,
        },
      };

      const summary = computePortfolioSummary(
        [lot1, lot2],
        rentalsByAsset,
        quotes,
        [],
        DEFAULT_FEE_CONFIG,
        NOW,
      );
      const groups = buildAssetPositionGroups({
        displayedAssets: [lot1, lot2],
        allAssets: [lot1, lot2],
        metricsByAssetId: summary.metricsByAssetId,
        dictionaryMap: baseDict,
        stackByPosition: true,
        sortBy: 'APR',
      });

      expect(groups).toHaveLength(1);
      const pos = groups[0];
      expect(pos.quantity).toBe(2);
      expect(pos.rentingCount).toBe(1);
      expect(pos.availableCount).toBe(1);
      expect(pos.cooldownCount).toBe(0);
      expect(pos.totalCostCents).toBe(300000);
      expect(pos.avgCostCents).toBe(150000);
      expect(pos.totalValueCents).toBe(360000);
      expect(pos.totalPrincipalPnlCents).toBe(60000);
      expect(pos.principalPnlRatio).toBeCloseTo(0.2, 6);
      expect(pos.totalNetRentCents).toBe(15000);
      expect(pos.paybackRatio).toBeCloseTo(15000 / 300000, 6);
      // totalHoldingDays = 150, totalRentingDays = 40 + 10 = 50 -> 1/3
      expect(pos.occupancyRate).toBeCloseTo(50 / 150, 6);
      // Capital-weighted APR: (15000 * 0.99) / (100000*100/365 + 200000*50/365)
      const expectedCapitalYears =
        100000 * (100 / 365) + 200000 * (50 / 365);
      expect(pos.realizedRentalApr).toBeCloseTo(
        (15000 * 0.99) / expectedCapitalYears,
        6,
      );
    });

    it('keeps active position cost/APR isolated from sold siblings (Option A) while reporting lifetime P&L', () => {
      const active1 = makeAsset({
        id: 'ak-active-1',
        canonicalId: 'ak47-inheritance-mw',
        purchasePlatform: 'OFFLINE',
        purchaseTime: NOW - 100 * DAY,
        purchaseCostCents: 100000,
      });
      const active2 = makeAsset({
        id: 'ak-active-2',
        canonicalId: 'ak47-inheritance-mw',
        purchasePlatform: 'OFFLINE',
        purchaseTime: NOW - 100 * DAY,
        purchaseCostCents: 120000,
      });
      const sold3 = makeAsset({
        id: 'ak-sold-3',
        canonicalId: 'ak47-inheritance-mw',
        status: 'SETTLED',
        settledType: 'SOLD',
        settledTime: NOW - 10 * DAY,
        settledNetCents: 150000,
        purchasePlatform: 'OFFLINE',
        purchaseTime: NOW - 100 * DAY,
        purchaseCostCents: 100000,
      });
      const rentalsByAsset = {
        'ak-sold-3': [
          makeRental({
            id: 'r-sold-3',
            assetId: 'ak-sold-3',
            netRentCents: 8000,
            startTime: NOW - 50 * DAY,
            expectedEndTime: NOW - 40 * DAY,
            actualReturnTime: NOW - 40 * DAY,
          }),
        ],
      };
      const quotes: Record<string, PriceSnapshotRecord> = {
        'ak47-inheritance-mw': {
          canonicalId: 'ak47-inheritance-mw',
          primaryPlatform: 'BUFF',
          sellFloorCents: 130000,
          buyBidCents: 125000,
          platformPrices: {},
          providerSource: 'SEED',
          fetchedAt: NOW,
        },
      };

      const allAssets = [active1, active2, sold3];
      const summary = computePortfolioSummary(
        allAssets,
        rentalsByAsset,
        quotes,
        [],
        DEFAULT_FEE_CONFIG,
        NOW,
      );
      const groups = buildAssetPositionGroups({
        displayedAssets: [active1, active2],
        allAssets,
        metricsByAssetId: summary.metricsByAssetId,
        dictionaryMap: baseDict,
        stackByPosition: true,
        sortBy: 'VALUE',
      });

      expect(groups).toHaveLength(1);
      const pos = groups[0];
      expect(pos.avgCostCents).toBe(110000); // only active1 (1000) + active2 (1200)
      expect(pos.totalNetRentCents).toBe(0);
      expect(pos.realizedRentalApr).toBe(0);
      expect(pos.totalPnlCents).toBe(40000); // 260000 - 220000
      expect(pos.historicalSettledCount).toBe(1);
      expect(pos.historicalSettledRentCents).toBe(8000);
      expect(pos.historicalSettledRealizedPnlCents).toBe(58000); // (150000 - 100000) + 8000
      expect(pos.lifetimeTotalPnlCents).toBe(98000);
    });

    it('merges cross-platform vanilla knives while keeping Blue Steel separate and honors stackByPosition=false', () => {
      const vEn = makeAsset({
        id: 'v-en',
        canonicalId: 'classic-vanilla-en',
        paintWear: null,
        paintWearRaw: null,
        paintSeed: null,
        purchaseCostCents: 140000,
      });
      const vCn = makeAsset({
        id: 'v-cn',
        canonicalId: 'classic-vanilla-cn',
        paintWear: null,
        paintWearRaw: null,
        paintSeed: null,
        purchaseCostCents: 150000,
      });
      const bs = makeAsset({
        id: 'bs-1',
        canonicalId: 'classic-blue-steel-mw',
        purchaseCostCents: 160000,
      });
      const allAssets = [vEn, vCn, bs];
      const summary = computePortfolioSummary(
        allAssets,
        {},
        {},
        [],
        DEFAULT_FEE_CONFIG,
        NOW,
      );

      const merged = buildAssetPositionGroups({
        displayedAssets: allAssets,
        allAssets,
        metricsByAssetId: summary.metricsByAssetId,
        dictionaryMap: baseDict,
        stackByPosition: true,
        sortBy: 'VALUE',
      });
      expect(merged).toHaveLength(2);
      const vanillaGroup = merged.find((g) => g.quantity === 2)!;
      expect(vanillaGroup.items.map((i) => i.id).sort()).toEqual(['v-cn', 'v-en']);
      expect(vanillaGroup.avgCostCents).toBe(145000);

      const unmerged = buildAssetPositionGroups({
        displayedAssets: allAssets,
        allAssets,
        metricsByAssetId: summary.metricsByAssetId,
        dictionaryMap: baseDict,
        stackByPosition: false,
        sortBy: 'VALUE',
      });
      expect(unmerged).toHaveLength(3);
    });

    it('sorts merged positions by APR, VALUE, PNL, and PAYBACK using aggregated metrics', () => {
      const a1 = makeAsset({
        id: 'a-1',
        canonicalId: 'ak47-inheritance-mw',
        purchasePlatform: 'OFFLINE',
        purchaseTime: NOW - 100 * DAY,
        purchaseCostCents: 100000,
      });
      const a2 = makeAsset({
        id: 'a-2',
        canonicalId: 'ak47-inheritance-mw',
        purchasePlatform: 'OFFLINE',
        purchaseTime: NOW - 100 * DAY,
        purchaseCostCents: 100000,
      });
      const b1 = makeAsset({
        id: 'b-1',
        canonicalId: 'classic-blue-steel-mw',
        purchasePlatform: 'OFFLINE',
        purchaseTime: NOW - 100 * DAY,
        purchaseCostCents: 150000,
      });
      const rentalsByAsset = {
        'a-1': [makeRental({ id: 'ra1', assetId: 'a-1', netRentCents: 5000 })],
        'a-2': [makeRental({ id: 'ra2', assetId: 'a-2', netRentCents: 15000 })],
        'b-1': [makeRental({ id: 'rb1', assetId: 'b-1', canonicalId: 'classic-blue-steel-mw', netRentCents: 12000 })],
      };
      const quotes: Record<string, PriceSnapshotRecord> = {
        'ak47-inheritance-mw': {
          canonicalId: 'ak47-inheritance-mw',
          primaryPlatform: 'BUFF',
          sellFloorCents: 110000,
          buyBidCents: 100000,
          platformPrices: {},
          providerSource: 'SEED',
          fetchedAt: NOW,
        },
        'classic-blue-steel-mw': {
          canonicalId: 'classic-blue-steel-mw',
          primaryPlatform: 'BUFF',
          sellFloorCents: 180000,
          buyBidCents: 170000,
          platformPrices: {},
          providerSource: 'SEED',
          fetchedAt: NOW,
        },
      };
      const allAssets = [a1, a2, b1];
      const summary = computePortfolioSummary(
        allAssets,
        rentalsByAsset,
        quotes,
        [],
        DEFAULT_FEE_CONFIG,
        NOW,
      );
      const runSort = (sortBy: 'APR' | 'VALUE' | 'PNL' | 'PAYBACK') =>
        buildAssetPositionGroups({
          displayedAssets: allAssets,
          allAssets,
          metricsByAssetId: summary.metricsByAssetId,
          dictionaryMap: baseDict,
          stackByPosition: true,
          sortBy,
        }).map((g) => g.canonicalId);

      // AK merged: cost 200k, val 220k, pnl +20k, rent 20k (10% payback, higher APR)
      // BS single: cost 150k, val 180k, pnl +30k, rent 12k (8% payback, lower APR)
      expect(runSort('APR')).toEqual(['ak47-inheritance-mw', 'classic-blue-steel-mw']);
      expect(runSort('VALUE')).toEqual(['ak47-inheritance-mw', 'classic-blue-steel-mw']);
      expect(runSort('PAYBACK')).toEqual(['ak47-inheritance-mw', 'classic-blue-steel-mw']);
      expect(runSort('PNL')).toEqual(['classic-blue-steel-mw', 'ak47-inheritance-mw']);
    });

    it('sorts holdings by COMPREHENSIVE_APR including appreciation with zero rent', () => {
      const holdItem = makeAsset({
        id: 'hold-1',
        canonicalId: 'deagle-printstream-fn',
        purchaseTime: NOW - 365 * DAY,
        purchaseCostCents: 10000,
      });
      const rentItem = makeAsset({
        id: 'rent-1',
        canonicalId: 'ak47-redline-ft',
        purchaseTime: NOW - 365 * DAY,
        purchaseCostCents: 10000,
      });
      const rentalsByAsset: Record<string, RentalOrderRecord[]> = {
        'rent-1': [
          makeRental({
            id: 'r-1',
            assetId: 'rent-1',
            startTime: NOW - 200 * DAY,
            expectedEndTime: NOW - 192 * DAY,
            actualReturnTime: NOW - 192 * DAY,
            netRentCents: 1500,
            grossRentCents: 1500,
          }),
        ],
      };
      const quotes: Record<string, PriceSnapshotRecord> = {
        'deagle-printstream-fn': {
          canonicalId: 'deagle-printstream-fn',
          primaryPlatform: 'BUFF',
          sellFloorCents: 20000,
          buyBidCents: 19000,
          platformPrices: {},
          providerSource: 'SEED',
          fetchedAt: NOW,
        },
        'ak47-redline-ft': {
          canonicalId: 'ak47-redline-ft',
          primaryPlatform: 'BUFF',
          sellFloorCents: 10000,
          buyBidCents: 9500,
          platformPrices: {},
          providerSource: 'SEED',
          fetchedAt: NOW,
        },
      };
      const dict: Record<string, ItemDictionaryRecord> = {
        'deagle-printstream-fn': {
          canonicalId: 'deagle-printstream-fn',
          marketHashName: 'Desert Eagle | Printstream (Factory New)',
          cnName: '沙漠之鹰 | 印花集 (崭新出厂)',
          weaponType: 'PISTOL',
          exterior: 'FN',
          buffGoodsId: null,
          uuypTemplateId: null,
          c5ItemId: null,
          ecoItemId: null,
          iconUrl: null,
          updatedAt: NOW,
        },
        'ak47-redline-ft': {
          canonicalId: 'ak47-redline-ft',
          marketHashName: 'AK-47 | Redline (Field-Tested)',
          cnName: 'AK-47 | 红线 (久经沙场)',
          weaponType: 'RIFLE',
          exterior: 'FT',
          buffGoodsId: null,
          uuypTemplateId: null,
          c5ItemId: null,
          ecoItemId: null,
          iconUrl: null,
          updatedAt: NOW,
        },
      };
      const allAssets = [holdItem, rentItem];
      const summary = computePortfolioSummary(
        allAssets,
        rentalsByAsset,
        quotes,
        [],
        DEFAULT_FEE_CONFIG,
        NOW,
      );
      const sortOrder = (sortBy: 'COMPREHENSIVE_APR' | 'APR') =>
        buildAssetPositionGroups({
          displayedAssets: allAssets,
          allAssets,
          metricsByAssetId: summary.metricsByAssetId,
          dictionaryMap: dict,
          stackByPosition: true,
          sortBy,
        }).map((g) => g.canonicalId);

      // Hold item: +100% comprehensive APR, 0% rental APR
      // Rent item: ~15% comprehensive APR, ~15% rental APR
      expect(sortOrder('COMPREHENSIVE_APR')).toEqual([
        'deagle-printstream-fn',
        'ak47-redline-ft',
      ]);
      expect(sortOrder('APR')).toEqual([
        'ak47-redline-ft',
        'deagle-printstream-fn',
      ]);
    });
  });

  it('auto-estimates net external capital across buy, sell, reinvest, rent, and withdrawal fees', () => {
    // 1. Buy A ¥5,000, Sell A ¥5,200, Reinvest Buy B ¥5,200 -> net external capital = ¥5,000
    expect(
      computeEstimatedNetExternalCapitalCents(
        [
          { amountCents: -500000 },
          { amountCents: 520000 },
          { amountCents: -520000 },
        ],
        0,
      ),
    ).toBe(500000);

    // 2. Earn ¥500 rent, withdraw ¥500 (1% fee ¥5 -> WITHDRAW_FEE_OUT -¥5, wallet ¥0) -> ¥4,505
    expect(
      computeEstimatedNetExternalCapitalCents(
        [
          { amountCents: -500000 },
          { amountCents: 520000 },
          { amountCents: -520000 },
          { amountCents: 50000 },
          { amountCents: -500 },
        ],
        0,
      ),
    ).toBe(450500);

    // 3. Keeping ¥500 rent sitting in platform wallet keeps net external capital at ¥5,000
    expect(
      computeEstimatedNetExternalCapitalCents(
        [
          { amountCents: -500000 },
          { amountCents: 520000 },
          { amountCents: -520000 },
          { amountCents: 50000 },
        ],
        50000,
      ),
    ).toBe(500000);
  });

  it('falls back to another RMB platform buy bid and applies that platform fee rates', () => {
    const quotes = {
      BUFF: {
        platform: 'BUFF' as const,
        sellFloorCents: 318,
        buyBidCents: null,
        updatedAt: NOW,
      },
      UUYP: {
        platform: 'UUYP' as const,
        sellFloorCents: 320,
        buyBidCents: 290,
        updatedAt: NOW,
      },
    };
    const picked = selectBestPlatformQuote(quotes, 'BUFF');
    expect(picked).toEqual({
      platform: 'BUFF',
      sellFloorCents: 318,
      buyBidCents: 290,
    });

    const snapshot: PriceSnapshotRecord = {
      canonicalId: 'ak47-vulcan-mw',
      primaryPlatform: 'BUFF',
      sellFloorCents: 318,
      buyBidCents: 0,
      platformPrices: quotes,
      providerSource: 'STEAMDT',
      fetchedAt: NOW,
    };

    const asset = makeAsset({ purchaseCostCents: 500 });
    const metrics = computeAssetMetrics(
      asset,
      [],
      snapshot,
      DEFAULT_FEE_CONFIG,
      NOW,
    );
    // UUYP sell fee 2%, withdraw fee 1% -> round(290 * 0.98 * 0.99) = 281
    expect(metrics.liquidationNetValueCents).toBe(281);

    const summary = computePortfolioSummary(
      [asset],
      {},
      { 'ak47-vulcan-mw': snapshot },
      [],
      DEFAULT_FEE_CONFIG,
      NOW,
    );
    expect(summary.navLiquidationCents).toBe(281);
  });

  it('reports 0 liquidation value when no cash platform has a buy bid and ignores legacy Steam quotes', () => {
    const quotes = {
      BUFF: {
        platform: 'BUFF' as const,
        sellFloorCents: 318,
        buyBidCents: null,
        updatedAt: NOW,
      },
      UUYP: {
        platform: 'UUYP' as const,
        sellFloorCents: 315,
        buyBidCents: null,
        updatedAt: NOW,
      },
      C5: {
        platform: 'C5' as const,
        sellFloorCents: 320,
        buyBidCents: null,
        updatedAt: NOW,
      },
    };
    const picked = selectBestPlatformQuote(quotes, 'BUFF');
    expect(picked).toEqual({
      platform: 'BUFF',
      sellFloorCents: 318,
      buyBidCents: 0,
    });
    expect(
      selectBestPlatformQuote(
        {
          STEAM: {
            platform: 'STEAM',
            sellFloorCents: 450,
            buyBidCents: 400,
            updatedAt: NOW,
          },
        } as unknown as Partial<Record<ValuationPlatform, PlatformPriceQuote>>,
        'BUFF',
      ),
    ).toBeNull();

    const snapshot: PriceSnapshotRecord = {
      canonicalId: 'ak47-vulcan-mw',
      primaryPlatform: 'BUFF',
      sellFloorCents: 318,
      buyBidCents: 0,
      platformPrices: quotes,
      providerSource: 'STEAMDT',
      fetchedAt: NOW,
    };

    const asset = makeAsset({ purchaseCostCents: 500 });
    const metrics = computeAssetMetrics(
      asset,
      [],
      snapshot,
      DEFAULT_FEE_CONFIG,
      NOW,
    );
    expect(metrics.liquidationNetValueCents).toBe(0);
  });

  it('skips abnormal custom buy bids above sell floor and falls back to normal platform bid', () => {
    // Mirrors verified live SteamDT Vice Gloves (FT) quotes where C5/UUYP bids exceed lowest ask
    const quotes = {
      C5: {
        platform: 'C5' as const,
        sellFloorCents: 245500,
        buyBidCents: 340000,
        updatedAt: NOW,
      },
      UUYP: {
        platform: 'UUYP' as const,
        sellFloorCents: 249000,
        buyBidCents: 430000,
        updatedAt: NOW,
      },
      BUFF: {
        platform: 'BUFF' as const,
        sellFloorCents: 245000,
        buyBidCents: 241000,
        updatedAt: NOW,
      },
    };

    expect(selectBestPlatformQuote(quotes, 'C5')).toEqual({
      platform: 'C5',
      sellFloorCents: 245500,
      buyBidCents: 241000,
    });

    const snapshot: PriceSnapshotRecord = {
      canonicalId: 'gloves-vice-ft',
      primaryPlatform: 'C5',
      sellFloorCents: 245500,
      buyBidCents: 340000,
      platformPrices: quotes,
      providerSource: 'STEAMDT',
      fetchedAt: NOW,
    };
    const asset = makeAsset({ canonicalId: 'gloves-vice-ft', purchaseCostCents: 260000 });
    const metrics = computeAssetMetrics(
      asset,
      [],
      snapshot,
      DEFAULT_FEE_CONFIG,
      NOW,
    );
    // Falls back to BUFF bid (241000) with BUFF sell fee 2.5% and withdraw fee 1% -> round(241000 * 0.975 * 0.99) = 232625
    expect(metrics.liquidationNetValueCents).toBe(232625);

    // When every platform's bid exceeds its own sell floor, treat as no sane bid (0)
    const allAbnormalSnapshot: PriceSnapshotRecord = {
      canonicalId: 'gloves-vice-ft',
      primaryPlatform: 'C5',
      sellFloorCents: 245500,
      buyBidCents: 340000,
      platformPrices: {
        C5: quotes.C5,
        UUYP: quotes.UUYP,
      },
      providerSource: 'STEAMDT',
      fetchedAt: NOW,
    };
    expect(
      computeAssetMetrics(asset, [], allAbnormalSnapshot, DEFAULT_FEE_CONFIG, NOW)
        .liquidationNetValueCents,
    ).toBe(0);

    // Fallback path when platformPrices is empty also rejects buyBid > sellFloor
    const flatAbnormalSnapshot: PriceSnapshotRecord = {
      canonicalId: 'gloves-vice-ft',
      primaryPlatform: 'C5',
      sellFloorCents: 245500,
      buyBidCents: 340000,
      platformPrices: {},
      providerSource: 'STEAMDT',
      fetchedAt: NOW,
    };
    expect(
      computeAssetMetrics(asset, [], flatAbnormalSnapshot, DEFAULT_FEE_CONFIG, NOW)
        .liquidationNetValueCents,
    ).toBe(0);

    const summary = computePortfolioSummary(
      [asset],
      {},
      { 'ak47-vulcan-mw': snapshot },
      [],
      DEFAULT_FEE_CONFIG,
      NOW,
    );
    expect(summary.navLiquidationCents).toBe(0);
  });

  it('reports 0 liquidation value when market quote is completely missing', () => {
    const asset = makeAsset({ purchaseCostCents: 500 });
    const metrics = computeAssetMetrics(
      asset,
      [],
      undefined,
      DEFAULT_FEE_CONFIG,
      NOW,
    );
    expect(metrics.liquidationNetValueCents).toBe(0);
  });

  it('excludes frozenBalanceCents from navLiquidationCents consistently with cashTotalCents and navFloorCents', () => {
    const accounts: PlatformAccountRecord[] = [
      {
        id: 'UUYP',
        platform: 'UUYP',
        authMode: 'WEBVIEW',
        secureCredKey: null,
        displayAccountName: 'UUYP',
        isConnected: true,
        availableBalanceCents: 50000,
        frozenBalanceCents: 20000,
        pendingRentCents: 10000,
        lastSyncOrderTime: NOW,
        lastSyncedAt: NOW,
        updatedAt: NOW,
      },
    ];
    const summary = computePortfolioSummary(
      [],
      {},
      {},
      accounts,
      DEFAULT_FEE_CONFIG,
      NOW,
      'UUYP',
    );
    expect(summary.buckets.cashTotalCents).toBe(60000);
    expect(summary.navFloorCents).toBe(60000);
    expect(summary.navLiquidationCents).toBe(
      Math.round(60000 * (1 - getWithdrawFeeRateForPlatform(DEFAULT_FEE_CONFIG, 'UUYP'))),
    );
    expect(summary.navLiquidationCents).toBeLessThanOrEqual(summary.navFloorCents);
  });

  it('validates buy bids with isSaneBuyBid', () => {
    expect(isSaneBuyBid(241000, 245000)).toBe(true);
    expect(isSaneBuyBid(245000, 245000)).toBe(true);
    expect(isSaneBuyBid(340000, 245500)).toBe(false);
    expect(isSaneBuyBid(0, 245500)).toBe(false);
    expect(isSaneBuyBid(null, 245500)).toBe(false);
    expect(isSaneBuyBid(15000, null)).toBe(true);
  });
});
