import { fetchLiveUsdCnyRate } from '@/adapters/market/fxRate';
import {
  batchUpdateRentalOrderFees,
  batchUpdateSellOrderFees,
  recalculatePrimarySnapshotPlatform,
  recalculateSyncedRentalFees,
  recalculateSyncedSellFees,
  runInSyncTransaction,
  saveAppSetting,
} from '@/db/repositories/portfolioRepo';
import { clearAllPortfolioData, seedDemoPortfolio } from '@/db/seed';
import {
  MAX_USD_CNY_RATE,
  MIN_USD_CNY_RATE,
  sanitizeDisplayCurrency,
  sanitizeUsdCnyRate,
  setActiveDisplayCurrency,
} from '@/engine/finance/formatters';
import {
  getC5SubleaseRewardRate,
  getSellFeeRateForPlatform,
  getWithdrawFeeRateForPlatform,
} from '@/engine/platformFees';
import { buildPortfolioXirrCashflows, calculateXirr } from '@/engine/xirr';
import { saveLanguagePreference } from '@/i18n/languagePreference';
import type {
  PortfolioGet,
  PortfolioSet,
  PortfolioStoreState,
} from '@/stores/portfolioStoreTypes';
import type { FeeConfig } from '@/types/domain';
import { syncAndroidHomeWidgets } from '@/widgets/syncAndroidWidgets';

type SettingsSlice = Pick<
  PortfolioStoreState,
  | 'setAppLanguage'
  | 'setDisplayCurrency'
  | 'setUsdCnyRate'
  | 'refreshUsdCnyRate'
  | 'setValuationMode'
  | 'setPrimaryValuationPlatform'
  | 'setSteamImportNewItems'
  | 'updateFeeConfig'
  | 'recalculateOrderFees'
  | 'batchUpdateRentalFees'
  | 'batchUpdateSellFees'
  | 'resetWithDemo'
  | 'clearAllData'
>;

export function createSettingsSlice(
  set: PortfolioSet,
  get: PortfolioGet,
): SettingsSlice {
  const pushWidgets = (
    overrides?: Partial<
      Pick<
        PortfolioStoreState,
        'appLanguage' | 'displayCurrency' | 'usdCnyRate' | 'valuationMode'
      >
    >,
  ) => {
    const state = get();
    if (state.summary) {
      syncAndroidHomeWidgets({
        appLanguage: overrides?.appLanguage ?? state.appLanguage,
        displayCurrency: overrides?.displayCurrency ?? state.displayCurrency,
        usdCnyRate: overrides?.usdCnyRate ?? state.usdCnyRate,
        valuationMode: overrides?.valuationMode ?? state.valuationMode,
        primaryValuationPlatform: state.primaryValuationPlatform,
        dictionary: state.dictionary,
        assets: state.assets,
        prices: state.prices,
        accounts: state.accounts,
        dailyNavs: state.dailyNavs,
        itemPriceHistory: state.itemPriceHistory,
        feeConfig: state.feeConfig,
        summary: state.summary,
        nowSec: state.lastRefreshedAt,
      });
    } else {
      syncAndroidHomeWidgets();
    }
  };

  return {
    setAppLanguage: (language) => {
      if (language === get().appLanguage) return;
      saveLanguagePreference(language);
      set({ appLanguage: language });
      pushWidgets({ appLanguage: language });
    },

    setDisplayCurrency: (currency) => {
      const safeCurrency = sanitizeDisplayCurrency(currency);
      if (safeCurrency === get().displayCurrency) return;
      saveAppSetting('display_currency', safeCurrency);
      setActiveDisplayCurrency(safeCurrency, get().usdCnyRate);
      set({ displayCurrency: safeCurrency });
      pushWidgets({ displayCurrency: safeCurrency });
    },

    setUsdCnyRate: (rate) => {
      if (
        !Number.isFinite(rate) ||
        rate < MIN_USD_CNY_RATE ||
        rate > MAX_USD_CNY_RATE
      ) {
        throw new Error('请输入有效的 USD/CNY 汇率（1 ~ 50）');
      }
      const safeRate = sanitizeUsdCnyRate(rate);
      const nowSec = Math.floor(Date.now() / 1000);
      saveAppSetting('usd_cny_rate', String(safeRate));
      saveAppSetting('usd_cny_rate_updated_at', String(nowSec));
      setActiveDisplayCurrency(get().displayCurrency, safeRate);
      set({ usdCnyRate: safeRate, usdCnyRateUpdatedAt: nowSec });
      pushWidgets({ usdCnyRate: safeRate });
    },

    refreshUsdCnyRate: async () => {
      if (get().isRefreshingFxRate) {
        return {
          rate: get().usdCnyRate,
          source: 'ER_API',
          fetchedAt: get().usdCnyRateUpdatedAt ?? Math.floor(Date.now() / 1000),
        };
      }
      set({ isRefreshingFxRate: true });
      try {
        const res = await fetchLiveUsdCnyRate();
        saveAppSetting('usd_cny_rate', String(res.rate));
        saveAppSetting('usd_cny_rate_updated_at', String(res.fetchedAt));
        setActiveDisplayCurrency(get().displayCurrency, res.rate);
        set({ usdCnyRate: res.rate, usdCnyRateUpdatedAt: res.fetchedAt });
        pushWidgets({ usdCnyRate: res.rate });
        return res;
      } finally {
        set({ isRefreshingFxRate: false });
      }
    },

    setValuationMode: (mode) => {
      if (mode === get().valuationMode) return;
      saveAppSetting('valuation_mode', mode);
      const state = get();
      if (!state.summary) {
        get().refresh();
        return;
      }
      const terminalItemsValue =
        mode === 'FLOOR'
          ? state.summary.buckets.activeItemsFloorCents
          : state.summary.buckets.activeItemsLiquidationCents;
      const terminalValueCents =
        terminalItemsValue + state.summary.buckets.pendingRentCents;
      const xirrFlows = buildPortfolioXirrCashflows(
        state.cashflows,
        terminalValueCents,
        state.lastRefreshedAt,
      );
      const portfolioXirr = calculateXirr(xirrFlows);
      set({ valuationMode: mode, portfolioXirr });
      pushWidgets({ valuationMode: mode });
    },

    setPrimaryValuationPlatform: (platform) => {
      saveAppSetting('primary_valuation_platform', platform);
      recalculatePrimarySnapshotPlatform(platform);
      get().refresh();
    },

    setSteamImportNewItems: (enabled) => {
      saveAppSetting('steam_import_new_items', enabled ? 'true' : 'false');
      set({ steamImportNewItems: enabled });
    },

    updateFeeConfig: (partial) => {
      const current = get().feeConfig;
      const primaryPlatform = get().primaryValuationPlatform;
      const next: FeeConfig = {
        ...current,
        ...partial,
        ...(partial.sellFeeRates !== undefined
          ? {
              sellFeeRates: {
                ...(current.sellFeeRates ?? {}),
                ...partial.sellFeeRates,
              },
            }
          : {}),
        ...(partial.withdrawFeeRates !== undefined
          ? {
              withdrawFeeRates: {
                ...(current.withdrawFeeRates ?? {}),
                ...partial.withdrawFeeRates,
              },
            }
          : {}),
        ...(partial.rentalFeeRates !== undefined
          ? {
              rentalFeeRates: {
                ...(current.rentalFeeRates ?? {}),
                ...partial.rentalFeeRates,
              },
            }
          : {}),
      };
      if (partial.sellFeeRates !== undefined && partial.sellFeeRate === undefined) {
        next.sellFeeRate = getSellFeeRateForPlatform(next, primaryPlatform);
      }
      if (
        partial.withdrawFeeRates !== undefined &&
        partial.withdrawFeeRate === undefined
      ) {
        next.withdrawFeeRate = getWithdrawFeeRateForPlatform(
          next,
          primaryPlatform,
        );
      }
      saveAppSetting('fee_config', JSON.stringify(next));
      get().refresh();
    },

    recalculateOrderFees: ({
      rentalFeeRates,
      sellFeeRates,
      withdrawFeeRates,
      c5SubleaseRewardRate,
    }) => {
      const current = get().feeConfig;
      const primaryPlatform = get().primaryValuationPlatform;
      const effectiveC5Reward =
        typeof c5SubleaseRewardRate === 'number' && Number.isFinite(c5SubleaseRewardRate)
          ? c5SubleaseRewardRate
          : getC5SubleaseRewardRate(current);
      const next: FeeConfig = {
        ...current,
        sellFeeRates: {
          ...(current.sellFeeRates ?? {}),
          ...sellFeeRates,
        },
        ...(withdrawFeeRates !== undefined
          ? {
              withdrawFeeRates: {
                ...(current.withdrawFeeRates ?? {}),
                ...withdrawFeeRates,
              },
            }
          : {}),
        rentalFeeRates: {
          ...(current.rentalFeeRates ?? {}),
          ...rentalFeeRates,
        },
        c5SubleaseRewardRate: effectiveC5Reward,
      };
      next.sellFeeRate = getSellFeeRateForPlatform(next, primaryPlatform);
      if (withdrawFeeRates !== undefined) {
        next.withdrawFeeRate = getWithdrawFeeRateForPlatform(
          next,
          primaryPlatform,
        );
      }
      const nowSec = Math.floor(Date.now() / 1000);
      const { rentalsUpdated, sellsUpdated } = runInSyncTransaction(() => {
        saveAppSetting('fee_config', JSON.stringify(next));
        const rentals = recalculateSyncedRentalFees(
          next.rentalFeeRates ?? {},
          nowSec,
          effectiveC5Reward,
        );
        const sells = recalculateSyncedSellFees(
          next.sellFeeRates ?? {},
          nowSec,
        );
        return { rentalsUpdated: rentals, sellsUpdated: sells };
      });
      get().refresh();
      return { rentalsUpdated, sellsUpdated };
    },

    batchUpdateRentalFees: (params) => {
      const count = batchUpdateRentalOrderFees(params);
      if (count > 0) get().refresh();
      return count;
    },

    batchUpdateSellFees: (params) => {
      const count = batchUpdateSellOrderFees(params);
      if (count > 0) get().refresh();
      return count;
    },

    resetWithDemo: () => {
      seedDemoPortfolio();
      get().refresh();
    },

    clearAllData: () => {
      clearAllPortfolioData();
      get().refresh();
    },
  };
}
