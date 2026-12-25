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
  return {
    setAppLanguage: (language) => {
      if (language === get().appLanguage) return;
      saveLanguagePreference(language);
      set({ appLanguage: language });
      const state = get();
      if (state.summary) {
        syncAndroidHomeWidgets({
          appLanguage: language,
          valuationMode: state.valuationMode,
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
      syncAndroidHomeWidgets({
        appLanguage: state.appLanguage,
        valuationMode: mode,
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
