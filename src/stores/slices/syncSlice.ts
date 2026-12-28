import { syncMarketPrices } from '@/adapters/market/marketService';
import {
  hasConfiguredMarketApi,
  syncHistoricalMarketPrices,
  syncIntradayMarketPrices,
} from '@/adapters/market/historySyncService';
import { loadDashboardNavRange } from '@/engine/dashboardWidgets';
import { toLocalDateKey } from '@/engine/navHistory';
import {
  deleteWebViewProfile,
  getWebViewProfileName,
} from '@/adapters/platforms/webviewProfile';
import {
  type MultiSteamAccountScanResult,
  reconcileMultiSteamInventories,
  type ScannedSteamSkin,
  SteamInventoryAdapter,
} from '@/adapters/steam/inventory';
import {
  loadAllItemIntradayPrices,
  loadAllItemPriceHistory,
  saveSteamAccounts,
} from '@/db/repositories/portfolioRepo';
import {
  addPlatformSubAccount,
  removePlatformSubAccount,
  renamePlatformSubAccount,
  touchSubAccountSynced,
  updateSubAccountWalletAndRollup,
} from '@/engine/platformSubAccounts';
import { ingestPlatformSyncBatch } from '@/engine/syncIngestor';
import { inBothLanguages } from '@/i18n/language';
import { syncFeedbackMessages as syncCopy } from '@/i18n/messages/syncFeedback';
import {
  formatSteamResult,
  primaryPlatformAccount,
} from '@/stores/portfolioDerived';
import type {
  PortfolioGet,
  PortfolioSet,
  PortfolioStoreState,
} from '@/stores/portfolioStoreTypes';
import type { SteamAccountEntry } from '@/types/domain';
import { logDiag } from '@/utils/diagLogger';

type SyncSlice = Pick<
  PortfolioStoreState,
  | 'syncLivePrices'
  | 'syncPriceHistory'
  | 'syncItemPriceHistory'
  | 'syncIntradayPrices'
  | 'syncItemIntradayPrices'
  | 'runBackgroundAutoSync'
  | 'stopHistorySync'
  | 'addSteamAccount'
  | 'updateSteamAccount'
  | 'removeSteamAccount'
  | 'syncAllSteamInventories'
  | 'ingestSyncBatch'
  | 'addSubAccount'
  | 'renameSubAccount'
  | 'removeSubAccount'
  | 'updateSubAccountWallet'
>;

const FX_AUTO_REFRESH_TTL_SEC = 24 * 60 * 60;
const FOREGROUND_AUTO_SYNC_DEBOUNCE_SEC = 60;

let historyStopRequested = false;
let silentHistoryStopRequested = false;
let activeAutoSyncPromise: Promise<void> | null = null;
let lastAutoSyncStartedAt = 0;

export function createSyncSlice(
  set: PortfolioSet,
  get: PortfolioGet,
): SyncSlice {
  return {
    stopHistorySync: () => {
      historyStopRequested = true;
      silentHistoryStopRequested = true;
    },

    syncPriceHistory: async (force = false) => {
      if (get().isSyncingHistory) {
        return {
          totalTargets: 0,
          fetchedItems: 0,
          skippedCachedItems: 0,
          failedItems: 0,
          totalPointsSaved: 0,
          cancelled: false,
        };
      }
      // Pause any silent background history pass so manual sync has exclusive control
      silentHistoryStopRequested = true;
      historyStopRequested = false;
      set({ isSyncingHistory: true, historySyncProgress: null });
      try {
        const result = await syncHistoricalMarketPrices({
          force,
          language: get().appLanguage,
          shouldStop: () => historyStopRequested,
          onProgress: (progress) => set({ historySyncProgress: progress }),
          onBatchSaved: () => set({ itemPriceHistory: loadAllItemPriceHistory() }),
        });
        set({ itemPriceHistory: loadAllItemPriceHistory() });
        const summaryText = inBothLanguages((t) =>
          result.cancelled
            ? t(
                syncCopy.historyCancelled,
                result.fetchedItems,
                result.totalTargets,
              )
            : t(
                syncCopy.historySynced,
                result.fetchedItems,
                result.skippedCachedItems,
                result.failedItems > 0 ? t(syncCopy.historyFailedSuffix, result.failedItems) : '',
              ),
        );
        set({ lastHistorySyncInfo: summaryText });
        return result;
      } catch (err) {
        logDiag(
          'ERROR',
          'MARKET',
          `同步历史K线失败: ${err instanceof Error ? err.message : String(err)}`,
        );
        throw err;
      } finally {
        historyStopRequested = false;
        set({ isSyncingHistory: false, historySyncProgress: null });
      }
    },

    syncItemPriceHistory: async (canonicalId: string) => {
      const result = await syncHistoricalMarketPrices({
        force: true,
        targetCanonicalId: canonicalId,
        language: get().appLanguage,
        onBatchSaved: () =>
          set({
            itemPriceHistory: loadAllItemPriceHistory(),
            itemIntradayPrices: loadAllItemIntradayPrices(),
          }),
      });
      set({
        itemPriceHistory: loadAllItemPriceHistory(),
        itemIntradayPrices: loadAllItemIntradayPrices(),
      });
      return result;
    },

    syncIntradayPrices: async (force = false) => {
      if (get().isSyncingIntraday) {
        return {
          totalTargets: 0,
          fetchedItems: 0,
          skippedCachedItems: 0,
          failedItems: 0,
          totalPointsSaved: 0,
          cancelled: false,
        };
      }
      set({ isSyncingIntraday: true });
      try {
        const result = await syncIntradayMarketPrices({
          force,
          onBatchSaved: () =>
            set({ itemIntradayPrices: loadAllItemIntradayPrices() }),
        });
        set({ itemIntradayPrices: loadAllItemIntradayPrices() });
        if (result.fetchedItems > 0) {
          get().refresh();
        }
        return result;
      } finally {
        set({ isSyncingIntraday: false });
      }
    },

    syncItemIntradayPrices: async (canonicalId: string, force = false) => {
      const result = await syncIntradayMarketPrices({
        force,
        targetCanonicalId: canonicalId,
        onBatchSaved: () =>
          set({ itemIntradayPrices: loadAllItemIntradayPrices() }),
      });
      set({ itemIntradayPrices: loadAllItemIntradayPrices() });
      return result;
    },

    runBackgroundAutoSync: async (options = {}) => {
      const state = get();
      if (!state.isReady || state.isDemoMode) return;

      const nowSec = Math.floor(Date.now() / 1000);
      // Roll over calendar date immediately when returning from background after midnight
      if (
        options.reason === 'FOREGROUND' &&
        toLocalDateKey(nowSec) !== toLocalDateKey(state.lastRefreshedAt)
      ) {
        get().refresh();
      }

      if (activeAutoSyncPromise) return activeAutoSyncPromise;
      if (
        options.reason === 'FOREGROUND' &&
        nowSec - lastAutoSyncStartedAt < FOREGROUND_AUTO_SYNC_DEBOUNCE_SEC
      ) {
        return;
      }

      lastAutoSyncStartedAt = nowSec;
      activeAutoSyncPromise = (async () => {
        try {
          // 1. FX rate auto-refresh (24h TTL, non-blocking)
          const fxUpdatedAt = get().usdCnyRateUpdatedAt;
          if (
            fxUpdatedAt === null ||
            nowSec - fxUpdatedAt >= FX_AUTO_REFRESH_TTL_SEC
          ) {
            void get()
              .refreshUsdCnyRate()
              .catch(() => {});
          }

          const hasActiveAssets = get().assets.some(
            (a) => a.status !== 'SETTLED',
          );
          if (!hasActiveAssets) return;

          const hasApi = await hasConfiguredMarketApi().catch(() => false);
          if (!hasApi) return;

          // 2. Live batch quotes (15m TTL; also updates today's 1D tick & daily close)
          try {
            await get().syncLivePrices(false);
          } catch {
            // Non-fatal in background
          }

          // 3. 1D hourly K-line if 1D is currently active (45m TTL)
          if (loadDashboardNavRange() === '1D') {
            try {
              await get().syncIntradayPrices(false);
            } catch {
              // Non-fatal in background
            }
          }

          // 4. Historical daily/weekly K-line silent backfill (24h TTL, zero UI disruption)
          if (!get().isSyncingHistory) {
            silentHistoryStopRequested = false;
            try {
              const res = await syncHistoricalMarketPrices({
                force: false,
                language: get().appLanguage,
                shouldStop: () =>
                  silentHistoryStopRequested || get().isSyncingHistory,
                onBatchSaved: () =>
                  set({ itemPriceHistory: loadAllItemPriceHistory() }),
              });
              if (res.fetchedItems > 0) {
                set({ itemPriceHistory: loadAllItemPriceHistory() });
                get().refresh();
              }
            } catch {
              // Silent background fallback
            }
          }
        } finally {
          activeAutoSyncPromise = null;
        }
      })();
      return activeAutoSyncPromise;
    },

    syncLivePrices: async (force = false) => {
      if (get().isSyncingPrices) {
        return {
          updatedCount: 0,
          skippedCachedCount: 0,
          providerUsed: 'CACHE' as const,
          fallbackUsed: false,
          syncedAt: Math.floor(Date.now() / 1000),
        };
      }
      set({ isSyncingPrices: true });
      try {
        const result = await syncMarketPrices({
          force,
          primaryPlatform: get().primaryValuationPlatform,
        });
        get().refresh();
        const summaryText = inBothLanguages((t) =>
          result.providerUsed === 'CACHE'
            ? t(syncCopy.cachedQuotes, result.skippedCachedCount)
            : t(
                syncCopy.updatedQuotes,
                result.providerUsed,
                result.updatedCount,
                result.warningMessage ? ` · ${result.warningMessage}` : '',
              ),
        );
        set({ lastPriceSyncInfo: summaryText });
        logDiag('INFO', 'MARKET', summaryText[0]);
        return result;
      } catch (err) {
        logDiag(
          'ERROR',
          'MARKET',
          `刷新实时行情失败: ${err instanceof Error ? err.message : String(err)}`,
        );
        throw err;
      } finally {
        set({ isSyncingPrices: false });
      }
    },

    addSteamAccount: (steamId64, label) => {
      const cleanId = steamId64.trim();
      if (!/^7656119\d{10}$/.test(cleanId)) {
        throw new Error('请输入有效的 17 位 Steam 64 位 ID（以 7656119 开头）');
      }
      const existing = get().steamAccounts;
      if (existing.some((a) => a.steamId64 === cleanId)) {
        throw new Error('该 Steam 账号已在列表中，请勿重复添加');
      }
      const cleanLabel = label.trim() || `Steam 账号 ${existing.length + 1}`;
      const next: SteamAccountEntry[] = [
        ...existing,
        {
          steamId64: cleanId,
          label: cleanLabel,
          lastSyncedAt: null,
          lastScannedCount: 0,
        },
      ];
      saveSteamAccounts(next);
      get().refresh();
    },

    removeSteamAccount: (steamId64) => {
      const next = get().steamAccounts.filter((a) => a.steamId64 !== steamId64);
      saveSteamAccounts(next);
      get().refresh();
    },

    updateSteamAccount: (oldSteamId64, newSteamId64, newLabel) => {
      const cleanId = newSteamId64.trim();
      if (!/^7656119\d{10}$/.test(cleanId)) {
        throw new Error('请输入有效的 17 位 Steam 64 位 ID（以 7656119 开头）');
      }
      const existing = get().steamAccounts;
      if (
        cleanId !== oldSteamId64 &&
        existing.some((a) => a.steamId64 === cleanId)
      ) {
        throw new Error('该 Steam64 ID 已存在于列表中，请勿重复');
      }
      const next = existing.map((a) => {
        if (a.steamId64 !== oldSteamId64) return a;
        const idChanged = cleanId !== oldSteamId64;
        return {
          ...a,
          steamId64: cleanId,
          label: newLabel.trim() || a.label,
          lastSyncedAt: idChanged ? null : a.lastSyncedAt,
          lastScannedCount: idChanged ? 0 : a.lastScannedCount,
        };
      });
      saveSteamAccounts(next);
      get().refresh();
    },

    syncAllSteamInventories: async (targetSteamId64?: string) => {
      if (get().isSyncingSteam) {
        throw new Error('正在扫描 Steam 库存，请稍候完成后再试');
      }
      set({ isSyncingSteam: true });
      try {
        const allAccounts = get().steamAccounts;
        const targets = targetSteamId64
          ? allAccounts.filter((a) => a.steamId64 === targetSteamId64)
          : allAccounts;

        if (targets.length === 0) {
          throw new Error('请先添加至少 1 个 17 位 Steam 64 位 ID');
        }

        const adapter = new SteamInventoryAdapter();
        const scans: { steamId64: string; label: string; items: ScannedSteamSkin[] }[] = [];
        const accountResults: MultiSteamAccountScanResult[] = [];
        const nowSec = Math.floor(Date.now() / 1000);
        const syncedStatsById = new Map<string, { lastSyncedAt: number; lastScannedCount: number }>();

        for (let i = 0; i < targets.length; i++) {
          const acc = targets[i];
          if (i > 0) {
            await new Promise((r) => setTimeout(r, 1000));
          }
          try {
            const items = await adapter.fetchOwnerInventory(acc.steamId64);
            scans.push({ steamId64: acc.steamId64, label: acc.label, items });
            accountResults.push({
              steamId64: acc.steamId64,
              label: acc.label,
              scannedCount: items.length,
            });
            syncedStatsById.set(acc.steamId64, {
              lastSyncedAt: nowSec,
              lastScannedCount: items.length,
            });
          } catch (err) {
            accountResults.push({
              steamId64: acc.steamId64,
              label: acc.label,
              scannedCount: 0,
              error: err instanceof Error ? err.message : String(err),
            });
          }
        }

        const importNewUnlinked = get().steamImportNewItems;
        const reconciled =
          scans.length > 0
            ? reconcileMultiSteamInventories(scans, nowSec, { importNewUnlinked })
            : {
                totalScanned: 0,
                matchedUpdated: 0,
                newUnlinkedCreated: 0,
                skippedNewCount: 0,
                cooldownCount: 0,
                syncedAt: nowSec,
              };

        // Re-read fresh steamAccounts so concurrent user edits/removals during scan are preserved
        if (syncedStatsById.size > 0) {
          const latestAccounts = get().steamAccounts;
          const merged = latestAccounts.map((acc) => {
            const stats = syncedStatsById.get(acc.steamId64);
            return stats
              ? {
                  ...acc,
                  lastSyncedAt: stats.lastSyncedAt,
                  lastScannedCount: stats.lastScannedCount,
                }
              : acc;
          });
          saveSteamAccounts(merged);
        }
        get().refresh();

        const failedCount = accountResults.filter((r) => r.error).length;
        set({
          lastSteamSyncInfo: inBothLanguages((t) =>
            t(
              syncCopy.steamScan,
              targets.length,
              targets.length - failedCount,
              formatSteamResult(t, reconciled, importNewUnlinked),
            ),
          ),
        });

        return { ...reconciled, accountResults };
      } finally {
        set({ isSyncingSteam: false });
      }
    },

    ingestSyncBatch: (batch, subAccountId) => {
      const subAccounts = get().platformSubAccounts;
      const accountId =
        subAccountId ??
        (batch.progress
          ? primaryPlatformAccount(batch.platform, subAccounts)
          : undefined);
      const hasPersistedSubAccount =
        Boolean(accountId) && subAccounts.some((s) => s.id === accountId);
      const nowSec = Math.floor(Date.now() / 1000);
      const report = ingestPlatformSyncBatch(
        hasPersistedSubAccount && batch.wallet ? { ...batch, wallet: null } : batch,
        nowSec,
        {
          subAccountId: accountId,
          updateSubAccount: hasPersistedSubAccount && accountId
            ? () => {
                if (batch.wallet) {
                  updateSubAccountWalletAndRollup({
                    subAccountId: accountId,
                    availableBalanceCents: batch.wallet.availableBalanceCents,
                    pendingRentCents: batch.wallet.pendingRentCents,
                    frozenBalanceCents: batch.wallet.frozenBalanceCents,
                    syncedAt: nowSec,
                    fetchedAt: batch.wallet.fetchedAt,
                  });
                } else {
                  touchSubAccountSynced(accountId, nowSec);
                }
              }
            : undefined,
        },
      );
      const walletUpdated = batch.wallet !== null;
      get().refresh();
      set({
        lastPlatformSyncInfo: inBothLanguages((t) => {
          const counts = [
            [syncCopy.buys, report.buysImported],
            [syncCopy.sales, report.sellsImported],
            [syncCopy.positionsClosed, report.positionsClosed],
            [syncCopy.rentals, report.rentalsImported],
            [syncCopy.updatedRentals, report.rentalsUpdated],
            [syncCopy.backfilled, report.orphansBackfilled],
            [syncCopy.pending, report.pendingConfirmCount],
          ] as const;
          const parts = counts
            .filter(([, count]) => count > 0)
            .map(([message, count]) => t(message, count));
          if (walletUpdated) parts.push(t(syncCopy.walletUpdated));
          return t(
            syncCopy.platformSynced,
            report.platform,
            parts.join(' · ') || t(syncCopy.noChanges),
          );
        }),
      });
      return { ...report, walletUpdated };
    },

    addSubAccount: (platform, label) => {
      const created = addPlatformSubAccount(platform, label);
      get().refresh();
      return created;
    },

    renameSubAccount: (subAccountId, label) => {
      renamePlatformSubAccount(subAccountId, label);
      get().refresh();
    },

    removeSubAccount: (subAccountId) => {
      const removed = removePlatformSubAccount(subAccountId);
      if (removed) {
        const profileName = getWebViewProfileName(removed.platform, removed.id);
        if (profileName) {
          void deleteWebViewProfile(profileName);
        }
      }
      get().refresh();
    },

    updateSubAccountWallet: (params) => {
      updateSubAccountWalletAndRollup(params);
      get().refresh();
    },
  };
}
