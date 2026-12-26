import { beforeEach, describe, expect, it } from 'vitest';
import { fetchLiveUsdCnyRate } from '@/adapters/market/fxRate';
import { __resetTestMemoryDatabase } from '@/db/__tests__/mockExpoSqlite';
import { resetDatabaseInitFlagForTests } from '@/db/client';
import {
  computePortfolioSummary,
  DEFAULT_USD_CNY_RATE,
  formatCents,
  getActiveDisplayCurrency,
  resetActiveDisplayCurrency,
  sanitizeDisplayCurrency,
  sanitizeUsdCnyRate,
  setActiveDisplayCurrency,
} from '@/engine/finance';
import { DEFAULT_FEE_CONFIG } from '@/engine/platformFees';
import { localizeErrorMessage } from '@/i18n/storedText';
import { usePortfolioStore } from '@/stores/usePortfolioStore';
import { buildWidgetSnapshotFromState } from '@/widgets/widgetData';
import type {
  AssetRecord,
  ItemDictionaryRecord,
  PriceSnapshotRecord,
} from '@/types/domain';

describe('Display currency (CNY / USD) formatting, persistence, FX adapter & widgets', () => {
  beforeEach(() => {
    __resetTestMemoryDatabase();
    resetDatabaseInitFlagForTests();
    resetActiveDisplayCurrency();
    usePortfolioStore.setState({
      isReady: false,
      initError: null,
      displayCurrency: 'CNY',
      usdCnyRate: DEFAULT_USD_CNY_RATE,
      usdCnyRateUpdatedAt: null,
      isRefreshingFxRate: false,
      assets: [],
      summary: null,
      portfolioXirr: null,
    });
  });

  it('formats CNY and USD accurately with sign, compact, and custom rates while sanitizing invalid inputs', () => {
    expect(sanitizeDisplayCurrency('USD')).toBe('USD');
    expect(sanitizeDisplayCurrency('EUR')).toBe('CNY');
    expect(sanitizeUsdCnyRate('7.185')).toBe(7.185);
    expect(sanitizeUsdCnyRate(-2)).toBe(DEFAULT_USD_CNY_RATE);
    expect(sanitizeUsdCnyRate(999)).toBe(DEFAULT_USD_CNY_RATE);

    expect(formatCents(72500)).toBe('¥725.00');
    expect(
      formatCents(72500, { currency: 'USD', usdCnyRate: 7.25 }),
    ).toBe('$100.00');
    expect(
      formatCents(-36250, { currency: 'USD', usdCnyRate: 7.25 }),
    ).toBe('-$50.00');
    expect(
      formatCents(14500, { currency: 'USD', usdCnyRate: 7.25, showSign: true }),
    ).toBe('+$20.00');
    expect(
      formatCents(72500, {
        currency: 'USD',
        usdCnyRate: 7.25,
        minimumFractionDigits: 0,
        maximumFractionDigits: 0,
      }),
    ).toBe('$100');
    expect(
      formatCents(14500000, { currency: 'USD', usdCnyRate: 7.25, compact: true }),
    ).toBe('$20K');

    // Global active display currency applies to default formatCents calls
    setActiveDisplayCurrency('USD', 7.25);
    expect(formatCents(72500)).toBe('$100.00');
    // Explicit CNY override keeps input form previews strictly in CNY
    expect(formatCents(72500, { currency: 'CNY' })).toBe('¥725.00');
  });

  it('persists displayCurrency and usdCnyRate in SQLite across store re-initialization', async () => {
    await usePortfolioStore.getState().initialize();
    expect(usePortfolioStore.getState().displayCurrency).toBe('CNY');
    expect(usePortfolioStore.getState().usdCnyRate).toBe(DEFAULT_USD_CNY_RATE);

    usePortfolioStore.getState().setDisplayCurrency('USD');
    usePortfolioStore.getState().setUsdCnyRate(7.15);

    expect(usePortfolioStore.getState().displayCurrency).toBe('USD');
    expect(usePortfolioStore.getState().usdCnyRate).toBe(7.15);
    expect(getActiveDisplayCurrency()).toEqual({
      currency: 'USD',
      usdCnyRate: 7.15,
    });
    expect(formatCents(71500)).toBe('$100.00');

    // Reject out-of-range rates and localize error in English
    expect(() => usePortfolioStore.getState().setUsdCnyRate(0)).toThrow(
      /USD\/CNY/,
    );
    expect(
      localizeErrorMessage('en', new Error('请输入有效的 USD/CNY 汇率（1 ~ 50）')),
    ).toBe('Enter a valid USD/CNY exchange rate between 1 and 50.');

    // Simulate app relaunch (reset in-memory store & formatter state, keep SQLite DB)
    resetActiveDisplayCurrency();
    usePortfolioStore.setState({
      isReady: false,
      displayCurrency: 'CNY',
      usdCnyRate: DEFAULT_USD_CNY_RATE,
      usdCnyRateUpdatedAt: null,
    });
    await usePortfolioStore.getState().initialize();

    expect(usePortfolioStore.getState().displayCurrency).toBe('USD');
    expect(usePortfolioStore.getState().usdCnyRate).toBe(7.15);
    expect(formatCents(71500)).toBe('$100.00');
  });

  it('fetches live USD/CNY rate with automatic fallback and rejects invalid/failed responses', async () => {
    const primaryFetch = (async () => ({
      ok: true,
      status: 200,
      json: async () => ({ result: 'success', rates: { CNY: 7.21456 } }),
    })) as unknown as typeof fetch;

    const r1 = await fetchLiveUsdCnyRate(primaryFetch);
    expect(r1.rate).toBe(7.2146);
    expect(r1.source).toBe('ER_API');

    let calls = 0;
    const fallbackFetch = (async () => {
      calls += 1;
      if (calls === 1) {
        return { ok: false, status: 503, json: async () => ({}) };
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({ rates: { CNY: 7.19 } }),
      };
    }) as unknown as typeof fetch;

    const r2 = await fetchLiveUsdCnyRate(fallbackFetch);
    expect(r2.rate).toBe(7.19);
    expect(r2.source).toBe('FRANKFURTER');

    const failFetch = (async () => ({
      ok: false,
      status: 500,
      json: async () => ({}),
    })) as unknown as typeof fetch;

    await expect(fetchLiveUsdCnyRate(failFetch)).rejects.toThrow(/刷新汇率失败/);
  });

  it('renders Android widget snapshots in USD when displayCurrency is USD', () => {
    const nowSec = Math.floor(new Date(2026, 11, 25, 12, 0, 0).getTime() / 1000);
    const dictionary: ItemDictionaryRecord[] = [
      {
        canonicalId: 'ak-redline-ft',
        marketHashName: 'AK-47 | Redline (Field-Tested)',
        cnName: 'AK-47 | 红线 (久经沙场)',
        weaponType: 'RIFLE',
        exterior: 'FT',
        buffGoodsId: null,
        uuypTemplateId: null,
        c5ItemId: null,
        ecoItemId: null,
        iconUrl: null,
        updatedAt: nowSec,
      },
    ];
    const assets: AssetRecord[] = [
      {
        id: 'a1',
        canonicalId: 'ak-redline-ft',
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
        purchaseTime: nowSec - 10 * 86400,
        purchaseCostCents: 72500,
        targetDailyRentCents: null,
        cooldownUntil: null,
        settledType: null,
        settledTime: null,
        settledNetCents: null,
        notes: null,
        createdAt: nowSec - 10 * 86400,
        updatedAt: nowSec,
      },
    ];
    const prices: Record<string, PriceSnapshotRecord> = {
      'ak-redline-ft': {
        canonicalId: 'ak-redline-ft',
        primaryPlatform: 'BUFF',
        sellFloorCents: 72500,
        buyBidCents: 70000,
        platformPrices: {},
        providerSource: 'STEAMDT',
        fetchedAt: nowSec,
      },
    };
    const summary = computePortfolioSummary(
      assets,
      {},
      prices,
      [],
      DEFAULT_FEE_CONFIG,
      nowSec,
      'BUFF',
    );

    const usdSnap = buildWidgetSnapshotFromState({
      appLanguage: 'en',
      displayCurrency: 'USD',
      usdCnyRate: 7.25,
      valuationMode: 'FLOOR',
      primaryValuationPlatform: 'BUFF',
      dictionary,
      assets,
      prices,
      accounts: [],
      dailyNavs: [],
      itemPriceHistory: {},
      feeConfig: DEFAULT_FEE_CONFIG,
      summary,
      nowSec,
    });

    expect(usdSnap.navText).toBe('$100.00');
    expect(usdSnap.holdings[0]?.valueText).toBe('$100.00');
    expect(usdSnap.holdings[0]?.subtitle).toBe('1 · $100.00');
  });
});
