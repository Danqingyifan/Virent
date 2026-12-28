import { beforeEach, describe, expect, it } from 'vitest';
import {
  __execRawTestSql,
  __resetTestMemoryDatabase,
} from '@/db/__tests__/mockExpoSqlite';
import { resetDatabaseInitFlagForTests } from '@/db/client';
import { usePortfolioStore } from '@/stores/usePortfolioStore';

describe('Full-Stack Real SQLite Runtime Boot & CRUD Integration', () => {
  beforeEach(() => {
    __resetTestMemoryDatabase();
    resetDatabaseInitFlagForTests();
    usePortfolioStore.setState({
      isReady: false,
      initError: null,
      assets: [],
      summary: null,
      portfolioXirr: null,
    });
  });

  it('boots cleanly on cold first launch from an empty SQLite database without no-such-table crash', async () => {
    await usePortfolioStore.getState().initialize();
    const state = usePortfolioStore.getState();

    expect(state.initError).toBeNull();
    expect(state.isReady).toBe(true);
    expect(state.dictionary.length).toBe(23);
    expect(state.assets.length).toBe(30);
    expect(state.summary).not.toBeNull();
    expect(state.summary!.buckets.activeCount).toBe(28);
    expect(state.summary!.buckets.settledCount).toBe(2);
    expect(state.summary!.navFloorCents).toBeGreaterThan(3_000_000);
    expect(state.portfolioXirr).not.toBeNull();
    expect(Number.isFinite(state.portfolioXirr!)).toBe(true);
    expect(state.dailyNavs.length).toBeGreaterThanOrEqual(90);
    // Showcase features: 1Y K-lines, 1D intraday, Hold pool, attached stickers, C5 sublease, withdrawals
    expect(Object.keys(state.itemPriceHistory).length).toBeGreaterThanOrEqual(13);
    expect(state.itemPriceHistory['bfk-doppler-fn']?.length).toBeGreaterThan(150);
    expect(state.itemIntradayPrices['bfk-doppler-fn']?.length).toBeGreaterThanOrEqual(2);
    expect(state.assets.some((a) => a.holdingPurpose === 'APPRECIATION')).toBe(true);
    expect(state.assets.some((a) => a.holdingPurpose === 'RENTAL')).toBe(true);
    expect(state.assets.some((a) => Boolean(a.stickersJson))).toBe(true);
    expect(state.rentalOrders.some((r) => r.isSubleased)).toBe(true);
    expect(state.withdrawals.length).toBeGreaterThanOrEqual(2);
  });

  it('self-heals a corrupted partial DB where user_version=1 exists but tables are missing', async () => {
    __execRawTestSql('PRAGMA user_version = 1;');
    await usePortfolioStore.getState().initialize();

    const state = usePortfolioStore.getState();
    expect(state.initError).toBeNull();
    expect(state.assets.length).toBe(30);
  });

  it('persists the chosen language and falls back to Chinese for an unknown preference', async () => {
    await usePortfolioStore.getState().initialize();
    expect(usePortfolioStore.getState().appLanguage).toBe('zh-CN');

    usePortfolioStore.getState().setAppLanguage('en');
    expect(usePortfolioStore.getState().appLanguage).toBe('en');
    usePortfolioStore.setState({ appLanguage: 'zh-CN' });
    await usePortfolioStore.getState().initialize();
    expect(usePortfolioStore.getState().appLanguage).toBe('en');

    __execRawTestSql("UPDATE app_settings SET value = 'unsupported' WHERE key = 'app_language';");
    await usePortfolioStore.getState().initialize();
    expect(usePortfolioStore.getState().appLanguage).toBe('zh-CN');
  });

  it('executes full user lifecycle mutations end-to-end against real SQLite', async () => {
    await usePortfolioStore.getState().initialize();

    // 1. Fix orphan UNLINKED cost on demo-asset-orphan
    expect(
      usePortfolioStore
        .getState()
        .summary!.todoAlerts.some((t) => t.kind === 'UNLINKED_COST'),
    ).toBe(true);
    usePortfolioStore.getState().updateAssetCost({
      assetId: 'demo-asset-orphan',
      purchaseCostCents: 34500,
      purchaseTime: Math.floor(Date.now() / 1000) - 45 * 86400,
      purchasePlatform: 'OFFLINE',
      notes: '已补录线下购入价',
    });
    expect(
      usePortfolioStore
        .getState()
        .summary!.todoAlerts.some((t) => t.kind === 'UNLINKED_COST'),
    ).toBe(false);

    // 3. Add a new manual asset and reject duplicate fingerprint gracefully
    const newId = usePortfolioStore.getState().addManualBuy({
      canonicalId: 'karambit-fade-fn',
      paintWearRaw: '0.01451234567890',
      paintSeed: 888,
      phaseTag: '96% 渐变',
      purchasePlatform: 'BUFF',
      purchaseCostCents: 1450000,
      purchaseTime: Math.floor(Date.now() / 1000) - 2 * 86400,
      initialStatus: 'IN_INVENTORY',
      notes: '测试新建爪子刀',
    });
    expect(newId).toBeTruthy();
    expect(usePortfolioStore.getState().assets.length).toBe(31);

    expect(() =>
      usePortfolioStore.getState().addManualBuy({
        canonicalId: 'karambit-fade-fn',
        paintWearRaw: '0.01451234569999', // same 10-digit prefix & seed
        paintSeed: 888,
        purchasePlatform: 'BUFF',
        purchaseCostCents: 1450000,
        purchaseTime: Math.floor(Date.now() / 1000),
        initialStatus: 'IN_INVENTORY',
      }),
    ).toThrow(/请勿重复建档/);

    // 4. Add rental order and verify net rent increases
    const rentBefore = usePortfolioStore.getState().summary!.cumNetRentCents;
    usePortfolioStore.getState().addRental({
      assetId: newId,
      platform: 'UUYP',
      status: 'ACTIVE',
      leaseDays: 15,
      dailyRentCents: 1800,
      platformFeeRate: 0.1,
      depositCents: 1480000,
      startTime: Math.floor(Date.now() / 1000),
    });
    expect(usePortfolioStore.getState().summary!.cumNetRentCents).toBeGreaterThan(
      rentBefore,
    );

    // 5. Settle asset by buyout
    const activeBeforeSettle =
      usePortfolioStore.getState().summary!.buckets.activeCount;
    usePortfolioStore.getState().settleAssetById({
      assetId: newId,
      settledType: 'BOUGHT_OUT',
      settledNetCents: 1520000,
      settledTime: Math.floor(Date.now() / 1000),
      platform: 'UUYP',
    });
    expect(usePortfolioStore.getState().summary!.buckets.activeCount).toBe(
      activeBeforeSettle - 1,
    );

    // 6. Calibrate wallet balance via sub-account rollup
    const navBeforeWallet = usePortfolioStore.getState().summary!.navFloorCents;
    const buffAcc = usePortfolioStore.getState().addSubAccount('BUFF', '测试 BUFF 号');
    usePortfolioStore.getState().updateSubAccountWallet({
      subAccountId: buffAcc.id,
      availableBalanceCents: 228000, // +1000 RMB over demo 128000
      pendingRentCents: 0,
      frozenBalanceCents: 0,
    });
    expect(usePortfolioStore.getState().summary!.navFloorCents).toBe(
      navBeforeWallet + 100000,
    );

    // 7. Clear all data (empty portfolio state must not crash or produce NaN)
    usePortfolioStore.getState().clearAllData();
    const emptyState = usePortfolioStore.getState();
    expect(emptyState.initError).toBeNull();
    expect(emptyState.assets.length).toBe(0);
    expect(emptyState.summary!.navFloorCents).toBe(0);
    expect(emptyState.portfolioXirr).toBeNull();

    // 8. Restore demo portfolio cleanly
    usePortfolioStore.getState().resetWithDemo();
    expect(usePortfolioStore.getState().assets.length).toBe(30);
  });
});
