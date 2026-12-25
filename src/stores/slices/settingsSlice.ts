import {
  batchUpdateRentalOrderFees,
  batchUpdateSellOrderFees,
  recalculatePrimarySnapshotPlatform,
  recalculateSyncedRentalFees,
  recalculateSyncedSellFees,
  saveAppSetting,
} from '@/db/repositories/portfolioRepo';
import { clearAllPortfolioData, seedDemoPortfolio } from '@/db/seed';
import {
  getC5SubleaseRewardRate,
  getSellFeeRateForPlatform,
  getWithdrawFeeRateForPlatform,
} from '@/engine/platformFees';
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
  | 'recalculateRentalFees'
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
      saveAppSetting('valuation_mode', mode);
      get().refresh();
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

    recalculateRentalFees: (rentalFeeRates, c5SubleaseRewardRate) => {
      const effectiveC5Reward =
        typeof c5SubleaseRewardRate === 'number' && Number.isFinite(c5SubleaseRewardRate)
          ? c5SubleaseRewardRate
          : getC5SubleaseRewardRate(get().feeConfig);
      const next: FeeConfig = {
        ...get().feeConfig,
        rentalFeeRates: {
          ...(get().feeConfig.rentalFeeRates ?? {}),
          ...rentalFeeRates,
        },
        c5SubleaseRewardRate: effectiveC5Reward,
      };
      saveAppSetting('fee_config', JSON.stringify(next));
      const count = recalculateSyncedRentalFees(
        next.rentalFeeRates ?? {},
        Math.floor(Date.now() / 1000),
        effectiveC5Reward,
      );
      get().refresh();
      return count;
    },

    recalculateOrderFees: ({
      rentalFeeRates,
      sellFeeRates,
      c5SubleaseRewardRate,
    }) => {
      const current = get().feeConfig;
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
        rentalFeeRates: {
          ...(current.rentalFeeRates ?? {}),
          ...rentalFeeRates,
        },
        c5SubleaseRewardRate: effectiveC5Reward,
      };
      next.sellFeeRate = getSellFeeRateForPlatform(
        next,
        get().primaryValuationPlatform,
      );
      saveAppSetting('fee_config', JSON.stringify(next));
      const nowSec = Math.floor(Date.now() / 1000);
      const rentalsUpdated = recalculateSyncedRentalFees(
        next.rentalFeeRates ?? {},
        nowSec,
        effectiveC5Reward,
      );
      const sellsUpdated = recalculateSyncedSellFees(
        next.sellFeeRates ?? {},
        nowSec,
      );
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
