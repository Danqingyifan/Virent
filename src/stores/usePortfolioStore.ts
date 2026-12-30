import { create } from 'zustand';
import { listWebViewProfiles } from '@/adapters/platforms/webviewProfile';
import {
  getValveCatalogInfo,
  getValvePresentation,
  loadValveCatalog,
} from '@/adapters/steam/valveCatalog';
import {
  ensureDatabaseInitialized,
  warmWebSqliteIfNeeded,
} from '@/db/client';
import {
  repairLegacySettlementsOnBoot,
  saveSteamAccounts,
} from '@/db/repositories/portfolioRepo';
import { seedIfFirstLaunch } from '@/db/seed';
import { DEFAULT_FEE_CONFIG } from '@/engine/platformFees';
import { DEFAULT_USD_CNY_RATE } from '@/engine/finance/formatters';
import { recoverOrphanedWebViewProfiles } from '@/engine/platformSubAccounts';
import { readInitialAppLanguage } from '@/i18n/languagePreference';
import { readInitialThemePreference } from '@/theme/themePreference';
import { getVaultSecret } from '@/infra/security/vault';
import { buildDerivedState } from '@/stores/portfolioDerived';
import type { PortfolioStoreState } from '@/stores/portfolioStoreTypes';
import { createLedgerMutationSlice } from '@/stores/slices/ledgerMutationSlice';
import { createPendingAndRecycleSlice } from '@/stores/slices/pendingAndRecycleSlice';
import { createSettingsSlice } from '@/stores/slices/settingsSlice';
import { createSyncSlice } from '@/stores/slices/syncSlice';
import type {
  ItemDictionaryRecord,
  SteamAccountEntry,
} from '@/types/domain';
import { syncLocalReminderNotifications } from '@/utils/localReminders';
import { syncAndroidHomeWidgets } from '@/widgets/syncAndroidWidgets';

function buildWidgetSource(
  state: Pick<
    PortfolioStoreState,
    | 'appLanguage'
    | 'themePreference'
    | 'displayCurrency'
    | 'usdCnyRate'
    | 'primaryValuationPlatform'
    | 'dictionary'
    | 'assets'
    | 'prices'
    | 'accounts'
    | 'dailyNavs'
    | 'itemPriceHistory'
    | 'itemIntradayPrices'
    | 'feeConfig'
    | 'summary'
  >,
  nowSec: number,
) {
  if (!state.summary) return undefined;
  return {
    appLanguage: state.appLanguage,
    themePreference: state.themePreference,
    displayCurrency: state.displayCurrency,
    usdCnyRate: state.usdCnyRate,
    primaryValuationPlatform: state.primaryValuationPlatform,
    dictionary: state.dictionary,
    assets: state.assets,
    prices: state.prices,
    accounts: state.accounts,
    dailyNavs: state.dailyNavs,
    itemPriceHistory: state.itemPriceHistory,
    itemIntradayPrices: state.itemIntradayPrices,
    feeConfig: state.feeConfig,
    summary: state.summary,
    nowSec,
  };
}

let activeInitPromise: Promise<void> | null = null;
let storeEpoch = 0;

export const usePortfolioStore = create<PortfolioStoreState>((set, get) => ({
  isReady: false,
  initError: null,
  lastRefreshedAt: Math.floor(Date.now() / 1000),
  dictionary: [],
  dictionaryMap: {},
  valveCatalogInfo: null,
  accounts: [],
  assets: [],
  tradeOrders: [],
  rentalOrders: [],
  rentalsByAsset: {},
  cashflows: [],
  prices: {},
  dailyNavs: [],
  itemPriceHistory: {},
  itemIntradayPrices: {},
  feeConfig: DEFAULT_FEE_CONFIG,
  appLanguage: readInitialAppLanguage(),
  themePreference: readInitialThemePreference(),
  displayCurrency: 'CNY',
  usdCnyRate: DEFAULT_USD_CNY_RATE,
  usdCnyRateUpdatedAt: null,
  isRefreshingFxRate: false,
  primaryValuationPlatform: 'BUFF',
  steamAccounts: [],
  steamImportNewItems: false,
  platformSubAccounts: [],
  withdrawals: [],
  isDemoMode: false,
  isSyncingPrices: false,
  isSyncingHistory: false,
  isSyncingIntraday: false,
  historySyncProgress: null,
  isSyncingSteam: false,
  lastPriceSyncInfo: null,
  lastHistorySyncInfo: null,
  lastSteamSyncInfo: null,
  lastPlatformSyncInfo: null,
  pendingConfirmOrders: [],
  ignoredEntries: [],
  summary: null,
  portfolioXirr: null,

  initialize: async () => {
    if (activeInitPromise) return activeInitPromise;
    const myEpoch = ++storeEpoch;
    activeInitPromise = (async () => {
      try {
        await warmWebSqliteIfNeeded();
        ensureDatabaseInitialized();
        seedIfFirstLaunch();
        const nowSec = Math.floor(Date.now() / 1000);
        repairLegacySettlementsOnBoot(nowSec);
        const derived = buildDerivedState(nowSec);
        // Paint the first screen immediately; enrich catalog/profiles/legacy creds in background
        set(derived);
        const bootWidgetSource = buildWidgetSource(derived, nowSec);
        if (bootWidgetSource) {
          syncAndroidHomeWidgets(bootWidgetSource);
        }

        void loadValveCatalog()
          .then(() => {
            if (storeEpoch !== myEpoch) return;
            const info = getValveCatalogInfo();
            if (!info) return;
            set((prev) => {
              const dictionary = prev.dictionary.map((item) => {
                const vp = getValvePresentation(item);
                return vp ? { ...item, valvePresentation: vp } : item;
              });
              const dictionaryMap: Record<string, ItemDictionaryRecord> = {};
              for (const d of dictionary) {
                dictionaryMap[d.canonicalId] = d;
              }
              return { valveCatalogInfo: info, dictionary, dictionaryMap };
            });
          })
          .catch(() => {});

        void listWebViewProfiles()
          .then((profiles) => {
            if (storeEpoch !== myEpoch) return;
            if (profiles.length > 0) {
              set({
                platformSubAccounts: recoverOrphanedWebViewProfiles(profiles),
              });
            }
          })
          .catch(() => {});

        // Auto-migrate legacy single cred_steam_id64 into multi-account steamAccounts
        if (derived.steamAccounts.length === 0) {
          void getVaultSecret('cred_steam_id64')
            .then((legacyId) => {
              if (storeEpoch !== myEpoch) return;
              if (get().steamAccounts.length > 0) return;
              if (legacyId && /^7656119\d{10}$/.test(legacyId.trim())) {
                const migrated: SteamAccountEntry[] = [
                  {
                    steamId64: legacyId.trim(),
                    label: '主号',
                    lastSyncedAt: null,
                    lastScannedCount: 0,
                  },
                ];
                saveSteamAccounts(migrated);
                set({ steamAccounts: migrated });
              }
            })
            .catch(() => {});
        }

        if (!derived.isDemoMode) {
          void get()
            .runBackgroundAutoSync({ reason: 'BOOT' })
            .catch(() => {
              // Silent background auto-sync; ignore missing key or transient network issues
            });
        }
      } catch (err) {
        set({
          isReady: true,
          initError: err instanceof Error ? err.message : String(err),
        });
      } finally {
        activeInitPromise = null;
      }
    })();
    return activeInitPromise;
  },

  refresh: () => {
    try {
      ensureDatabaseInitialized();
      const nowSec = Math.floor(Date.now() / 1000);
      const derived = buildDerivedState(nowSec);
      set(derived);
      const refreshWidgetSource = buildWidgetSource(derived, nowSec);
      if (refreshWidgetSource) {
        syncAndroidHomeWidgets(refreshWidgetSource);
      }
      void syncLocalReminderNotifications({
        assets: derived.assets,
        rentalsByAsset: derived.rentalsByAsset,
        dictionaryMap: derived.dictionaryMap,
        language: derived.appLanguage,
        nowSec,
      }).catch(() => {
        // Non-blocking background sync; ignore unavailable notification permissions
      });
    } catch (err) {
      set({
        isReady: true,
        initError: err instanceof Error ? err.message : String(err),
      });
    }
  },

  ...createSettingsSlice(set, get),
  ...createSyncSlice(set, get),
  ...createPendingAndRecycleSlice(get),
  ...createLedgerMutationSlice(get),
}));
