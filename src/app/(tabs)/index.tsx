import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { Tabs, useRouter } from 'expo-router';
import * as Updates from 'expo-updates';
import { Ionicons } from '@expo/vector-icons';
import { usePortfolioStore } from '@/stores/usePortfolioStore';
import { useShallow } from 'zustand/react/shallow';
import { useFocusedBackHandler } from '@/hooks/useFocusedBackHandler';
import { getVaultSecret } from '@/infra/security/vault';
import { hasConfiguredMarketApi } from '@/adapters/market/historySyncService';
import { formatCents, formatPercent } from '@/engine/finance';
import { auditLedgerIntegrity } from '@/engine/ledgerAudit';
import { buildHoldingMovers } from '@/engine/holdingsMovers';
import {
  DashboardWidgetConfigItem,
  DashboardWidgetId,
  loadDashboardNavRange,
  loadDashboardWidgetLayout,
  saveDashboardNavRange,
  saveDashboardWidgetLayout,
} from '@/engine/dashboardWidgets';
import { syncAndroidHomeWidgets } from '@/widgets/syncAndroidWidgets';
import { DraggableWidgetList } from '@/components/dashboard/DraggableWidgetList';
import {
  FormulaMethodologyModal,
  WidgetStoreModal,
} from '@/components/dashboard/DashboardModals';
import { HeroNavSection } from '@/components/dashboard/HeroNavSection';
import { HoldingsMoversWidget } from '@/components/dashboard/HoldingsMoversWidget';
import {
  buildPortfolioIntradayStats,
  buildPortfolioNavHistory,
  type NavRangeKey,
  selectNavHistoryRange,
} from '@/engine/navHistory';
import { AssetStructureBar } from '@/components/charts/AssetStructureBar';
import { MonthlyRentChart } from '@/components/charts/MonthlyRentChart';
import { NavTrendChart } from '@/components/charts/NavTrendChart';
import { TradingPlatformCode } from '@/types/domain';
import { useTheme, useThemedStyles } from '@/theme/ThemeProvider';
import { PLATFORM_META, RADIUS, SPACING, type ThemeColors } from '@/theme/tokens';
import { dashboardMessages as copy } from '@/i18n/messages/dashboard';
import { navigationMessages as navCopy } from '@/i18n/messages/navigation';
import { useTranslation } from '@/i18n/useTranslation';
import { itemDisplayName } from '@/i18n/itemName';
import { localizeErrorMessage } from '@/i18n/storedText';
import {
  applyAvailableOtaUpdate,
  checkHasAvailableOtaUpdate,
} from '@/utils/appVersionInfo';

const CASH_PLATFORMS: TradingPlatformCode[] = ['BUFF', 'UUYP', 'C5', 'ECO'];

export default function DashboardScreen() {
  const { language, t } = useTranslation();
  const { colors: COLORS } = useTheme();
  const styles = useThemedStyles(createStyles);
  const router = useRouter();
  const {
    isReady,
    initError,
    lastRefreshedAt,
    accounts,
    assets,
    tradeOrders,
    rentalOrders,
    cashflows,
    withdrawals,
    dictionaryMap,
    rentalsByAsset,
    pendingConfirmOrders,
    summary,
    portfolioXirr,
    primaryValuationPlatform,
    prices,
    dailyNavs,
    itemPriceHistory,
    itemIntradayPrices,
    isDemoMode,
    isSyncingPrices,
    isSyncingHistory,
    historySyncProgress,
    initialize,
    refresh,
    syncLivePrices,
    syncPriceHistory,
    syncIntradayPrices,
    stopHistorySync,
    clearAllData,
  } = usePortfolioStore(
    useShallow((s) => ({
      isReady: s.isReady,
      initError: s.initError,
      lastRefreshedAt: s.lastRefreshedAt,
      accounts: s.accounts,
      assets: s.assets,
      tradeOrders: s.tradeOrders,
      rentalOrders: s.rentalOrders,
      cashflows: s.cashflows,
      withdrawals: s.withdrawals,
      dictionaryMap: s.dictionaryMap,
      rentalsByAsset: s.rentalsByAsset,
      pendingConfirmOrders: s.pendingConfirmOrders,
      summary: s.summary,
      portfolioXirr: s.portfolioXirr,
      primaryValuationPlatform: s.primaryValuationPlatform,
      prices: s.prices,
      dailyNavs: s.dailyNavs,
      itemPriceHistory: s.itemPriceHistory,
      itemIntradayPrices: s.itemIntradayPrices,
      isDemoMode: s.isDemoMode,
      isSyncingPrices: s.isSyncingPrices,
      isSyncingHistory: s.isSyncingHistory,
      historySyncProgress: s.historySyncProgress,
      initialize: s.initialize,
      refresh: s.refresh,
      syncLivePrices: s.syncLivePrices,
      syncPriceHistory: s.syncPriceHistory,
      syncIntradayPrices: s.syncIntradayPrices,
      stopHistorySync: s.stopHistorySync,
      clearAllData: s.clearAllData,
    })),
  );

  const [widgetLayout, setWidgetLayout] = useState<DashboardWidgetConfigItem[]>(
    () => loadDashboardWidgetLayout(),
  );
  const [navRange, setNavRange] = useState<NavRangeKey>(() =>
    loadDashboardNavRange(),
  );
  const layoutSyncKey = isReady ? lastRefreshedAt : -1;
  const [prevLayoutSyncKey, setPrevLayoutSyncKey] = useState(layoutSyncKey);
  if (prevLayoutSyncKey !== layoutSyncKey) {
    setPrevLayoutSyncKey(layoutSyncKey);
    if (isReady) {
      setWidgetLayout(loadDashboardWidgetLayout());
      setNavRange(loadDashboardNavRange());
    }
  }
  const [isEditingLayout, setIsEditingLayout] = useState(false);
  const [isDraggingWidget, setIsDraggingWidget] = useState(false);
  const [isScrubbingChart, setIsScrubbingChart] = useState(false);
  const [storeModalOpen, setStoreModalOpen] = useState(false);
  const [showFormulaInfo, setShowFormulaInfo] = useState(false);
  const handleChangeNavRange = useCallback(
    (nextRange: NavRangeKey) => {
      setNavRange(nextRange);
      saveDashboardNavRange(nextRange);
      syncAndroidHomeWidgets();
      if (nextRange === '1D' && !isDemoMode) {
        void syncIntradayPrices(false).catch(() => {});
      }
    },
    [isDemoMode, syncIntradayPrices],
  );

  // Quietly keep SteamDT hourly 1D intraday cache warm when user has 1D selected
  useEffect(() => {
    if (!isReady || isDemoMode || navRange !== '1D') return;
    void syncIntradayPrices(false).catch(() => {});
  }, [isDemoMode, isReady, navRange, syncIntradayPrices]);
  const [hasMarketApi, setHasMarketApi] = useState(false);
  const { isUpdateAvailable, isUpdatePending } = Updates.useUpdates();
  const [manualUpdateAvailable, setManualUpdateAvailable] = useState(false);
  const [isApplyingUpdate, setIsApplyingUpdate] = useState(false);

  const showUpdateAction =
    Platform.OS !== 'web' &&
    !__DEV__ &&
    Updates.isEnabled &&
    (isUpdateAvailable || isUpdatePending || manualUpdateAvailable);

  // Silently check for OTA updates once on app launch
  useEffect(() => {
    let cancelled = false;
    void checkHasAvailableOtaUpdate().then((available) => {
      if (!cancelled && available) {
        setManualUpdateAvailable(true);
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const handleApplyAvailableUpdate = useCallback(async () => {
    if (isApplyingUpdate) return;
    setIsApplyingUpdate(true);
    try {
      const res = await applyAvailableOtaUpdate(isUpdatePending, language);
      if (res.status === 'UP_TO_DATE') {
        setManualUpdateAvailable(false);
      }
    } catch (err) {
      Alert.alert(
        t(copy.otaUpdateFailedTitle),
        localizeErrorMessage(language, err),
      );
    } finally {
      setIsApplyingUpdate(false);
    }
  }, [isApplyingUpdate, isUpdatePending, language, t]);

  const enabledWidgetIds = useMemo(
    () => widgetLayout.filter((w) => w.enabled).map((w) => w.id),
    [widgetLayout],
  );
  const enabledWidgetSet = useMemo(
    () => new Set(enabledWidgetIds),
    [enabledWidgetIds],
  );
  const handleStartHistorySync = useCallback(() => {
    void syncPriceHistory(false).catch(() => {});
  }, [syncPriceHistory]);

  useEffect(() => {
    let cancelled = false;
    void hasConfiguredMarketApi()
      .then((ok) => {
        if (!cancelled) setHasMarketApi(ok);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [lastRefreshedAt]);

  useFocusedBackHandler(isEditingLayout, () => {
    setIsEditingLayout(false);
    setIsDraggingWidget(false);
    return true;
  });

  const renderHeaderRight = useCallback(
    () =>
      isEditingLayout ? (
        <View style={styles.headerEditActions}>
          <Pressable
            onPress={() => setStoreModalOpen(true)}
            hitSlop={10}
            style={styles.headerIconBtn}
            accessibilityRole="button"
            accessibilityLabel={t(copy.modules)}
          >
            <Ionicons name="add" size={24} color={COLORS.textPrimary} />
          </Pressable>
          <Pressable
            onPress={() => {
              setIsEditingLayout(false);
              setIsDraggingWidget(false);
            }}
            hitSlop={10}
            style={styles.headerIconBtn}
            accessibilityRole="button"
            accessibilityLabel={t(copy.done)}
          >
            <Ionicons name="checkmark" size={23} color={COLORS.textPrimary} />
          </Pressable>
        </View>
      ) : (
        <View style={styles.headerNormalActions}>
          <Pressable
            onPress={() => setIsEditingLayout(true)}
            hitSlop={10}
            style={styles.headerIconBtn}
            accessibilityRole="button"
            accessibilityLabel={t(copy.editLayout)}
          >
            <Ionicons
              name="pencil-outline"
              size={20}
              color={COLORS.textSecondary}
            />
          </Pressable>
          {showUpdateAction ? (
            <Pressable
              disabled={isApplyingUpdate}
              onPress={() => void handleApplyAvailableUpdate()}
              hitSlop={10}
              style={styles.headerIconBtn}
              accessibilityRole="button"
              accessibilityLabel={t(copy.otaUpdateAvailable)}
            >
              {isApplyingUpdate ? (
                <ActivityIndicator size="small" color={COLORS.green} />
              ) : (
                <View style={styles.updateIconWrap}>
                  <Ionicons
                    name="arrow-down-circle-outline"
                    size={21}
                    color={COLORS.green}
                  />
                  <View style={styles.updateDot} />
                </View>
              )}
            </Pressable>
          ) : null}
          <Pressable
            onPress={() => router.push('/settings')}
            hitSlop={10}
            style={styles.headerIconBtn}
            accessibilityRole="button"
            accessibilityLabel={t(navCopy.openSettings)}
          >
            <Ionicons
              name="settings-outline"
              size={20}
              color={COLORS.textSecondary}
            />
          </Pressable>
        </View>
      ),
    [
      COLORS,
      handleApplyAvailableUpdate,
      isApplyingUpdate,
      isEditingLayout,
      router,
      showUpdateAction,
      styles,
      t,
    ],
  );

  const persistLayout = (next: DashboardWidgetConfigItem[]) => {
    setWidgetLayout(next);
    saveDashboardWidgetLayout(next);
  };

  const addWidget = (id: DashboardWidgetId) => {
    persistLayout([
      ...widgetLayout.filter((item) => item.id !== id),
      { id, enabled: true },
    ]);
  };

  const hideWidget = (id: DashboardWidgetId) => {
    persistLayout(
      widgetLayout.map((item) =>
        item.id === id ? { ...item, enabled: false } : item,
      ),
    );
  };

  const reorderEnabledWidgets = (fromIdx: number, toIdx: number) => {
    setWidgetLayout((prev) => {
      const enabledIds = prev.filter((w) => w.enabled).map((w) => w.id);
      if (
        fromIdx < 0 ||
        toIdx < 0 ||
        fromIdx >= enabledIds.length ||
        toIdx >= enabledIds.length
      ) {
        return prev;
      }
      const nextEnabledIds = [...enabledIds];
      const [movedId] = nextEnabledIds.splice(fromIdx, 1);
      nextEnabledIds.splice(toIdx, 0, movedId);

      // Rebuild full list: place enabled widgets in their new relative slots,
      // keeping disabled widgets in place
      let enabledCursor = 0;
      const next = prev.map((item) => {
        if (!item.enabled) return item;
        const id = nextEnabledIds[enabledCursor++];
        return { id, enabled: true };
      });
      saveDashboardWidgetLayout(next);
      return next;
    });
  };

  const assetName = (assetId: string) => {
    const a = assets.find((item) => item.id === assetId);
    if (!a) return assetId;
    return itemDisplayName(language, dictionaryMap[a.canonicalId], a.canonicalId);
  };

  const priceSourceBanner = useMemo(() => {
    const activeCanonicalSet = new Set(
      assets.filter((a) => a.status !== 'SETTLED').map((a) => a.canonicalId),
    );
    const snapshots = Object.values(prices);
    let latestActiveApiSnap: (typeof snapshots)[number] | null = null;
    let latestActiveSnap: (typeof snapshots)[number] | null = null;
    let latestAnySnap: (typeof snapshots)[number] | null = null;

    for (let i = 0; i < snapshots.length; i++) {
      const snap = snapshots[i];
      if (snap.providerSource === 'SEED') continue;
      if (!latestAnySnap || snap.fetchedAt > latestAnySnap.fetchedAt) {
        latestAnySnap = snap;
      }
      if (activeCanonicalSet.has(snap.canonicalId)) {
        if (!latestActiveSnap || snap.fetchedAt > latestActiveSnap.fetchedAt) {
          latestActiveSnap = snap;
        }
        if (
          snap.providerSource !== 'MANUAL' &&
          (!latestActiveApiSnap || snap.fetchedAt > latestActiveApiSnap.fetchedAt)
        ) {
          latestActiveApiSnap = snap;
        }
      }
    }

    const liveSnap = latestActiveApiSnap ?? latestActiveSnap ?? latestAnySnap;
    if (!liveSnap) {
      return {
        isLive: false,
        text: t(copy.referencePrice, t(PLATFORM_META[primaryValuationPlatform].short)),
      };
    }
    const minsAgo = Math.max(
      0,
      Math.floor((lastRefreshedAt - liveSnap.fetchedAt) / 60),
    );
    const timeLabel =
      minsAgo < 1
        ? t(copy.justUpdated)
        : minsAgo < 60
          ? t(copy.minutesAgo, minsAgo)
          : minsAgo < 24 * 60
            ? t(copy.hoursAgo, Math.floor(minsAgo / 60))
            : t(copy.daysAgo, Math.floor(minsAgo / (24 * 60)));
    return {
      isLive: true,
      text: `${liveSnap.providerSource} · ${t(PLATFORM_META[primaryValuationPlatform].short)} · ${timeLabel}`,
    };
  }, [assets, prices, primaryValuationPlatform, lastRefreshedAt, t]);

  // Ledger reconciliation audit stats (gated behind LEDGER_AUDIT widget)
  const auditEnabled = enabledWidgetSet.has('LEDGER_AUDIT');
  const auditStats = useMemo(() => {
    const emptyRents: Record<
      TradingPlatformCode,
      { count: number; netCents: number }
    > = {
      UUYP: { count: 0, netCents: 0 },
      C5: { count: 0, netCents: 0 },
      ECO: { count: 0, netCents: 0 },
      BUFF: { count: 0, netCents: 0 },
    };
    if (!auditEnabled) {
      return {
        zeroCostCount: 0,
        unquotedCount: 0,
        pendingCount: 0,
        platformRents: emptyRents,
      };
    }

    const activeAssets = assets.filter((a) => a.status !== 'SETTLED');
    const zeroCostWeapons = activeAssets.filter(
      (a) => a.purchaseCostCents <= 0,
    );
    const unquotedCount = activeAssets.filter(
      (a) => !prices[a.canonicalId],
    ).length;

    for (const list of Object.values(rentalsByAsset)) {
      for (const r of list) {
        if (r.platform in emptyRents) {
          const slot = emptyRents[r.platform as TradingPlatformCode];
          slot.count += 1;
          slot.netCents += r.netRentCents;
        }
      }
    }

    return {
      zeroCostCount: zeroCostWeapons.length,
      unquotedCount,
      pendingCount: pendingConfirmOrders.length,
      platformRents: emptyRents,
    };
  }, [assets, auditEnabled, prices, rentalsByAsset, pendingConfirmOrders]);

  const integrityReport = useMemo(() => {
    if (!auditEnabled) {
      return {
        healthStatus: 'HEALTHY' as const,
        cashflowDrift: { isConsistent: true },
        totalIssueCount: 0,
      };
    }
    return auditLedgerIntegrity({
      assets,
      tradeOrders,
      rentalOrders,
      cashflows,
      prices,
      withdrawals,
      dictionaryMap,
      pendingConfirmCount: pendingConfirmOrders.length,
      nowSec: lastRefreshedAt,
    });
  }, [
    auditEnabled,
    assets,
    tradeOrders,
    rentalOrders,
    cashflows,
    prices,
    withdrawals,
    dictionaryMap,
    pendingConfirmOrders.length,
    lastRefreshedAt,
  ]);

  const needNavHistory =
    enabledWidgetSet.has('HERO_NAV') || enabledWidgetSet.has('NAV_TREND');
  const navHistory = useMemo(() => {
    if (!summary || !needNavHistory) return [];
    return buildPortfolioNavHistory({
      assets,
      quotesByCanonical: prices,
      accounts,
      dailyNavs,
      itemPriceHistory,
      rentalOrders,
      withdrawals,
      nowSec: lastRefreshedAt,
      currentNavFloorCents: summary.navFloorCents,
      currentActiveCostCents: summary.activeCostCents,
      currentCashTotalCents: summary.buckets.cashTotalCents,
      currentCumNetRentCents: summary.cumNetRentCents,
      currentOpenPnlFloorCents: summary.totalComprehensivePnlCents,
    });
  }, [
    accounts,
    assets,
    dailyNavs,
    itemPriceHistory,
    lastRefreshedAt,
    needNavHistory,
    prices,
    rentalOrders,
    summary,
    withdrawals,
  ]);

  const periodStats = useMemo(() => {
    if (navRange === '1D' && summary) {
      return buildPortfolioIntradayStats({
        assets,
        quotesByCanonical: prices,
        accounts,
        dailyNavs,
        itemPriceHistory,
        itemIntradayPrices,
        nowSec: lastRefreshedAt,
        currentNavFloorCents: summary.navFloorCents,
        currentActiveCostCents: summary.activeCostCents,
        currentCashTotalCents: summary.buckets.cashTotalCents,
        currentCumNetRentCents: summary.cumNetRentCents,
        currentOpenPnlFloorCents: summary.totalComprehensivePnlCents,
      });
    }
    return selectNavHistoryRange(navHistory, navRange, lastRefreshedAt);
  }, [
    accounts,
    assets,
    dailyNavs,
    itemIntradayPrices,
    itemPriceHistory,
    lastRefreshedAt,
    navHistory,
    navRange,
    prices,
    summary,
  ]);

  const moversEnabled = enabledWidgetSet.has('HOLDINGS_MOVERS');
  const holdingMovers = useMemo(() => {
    if (!summary || !moversEnabled) return [];
    return buildHoldingMovers({
      assets,
      metricsByAssetId: summary.metricsByAssetId,
      itemPriceHistory,
      itemIntradayPrices,
      range: navRange,
      nowSec: lastRefreshedAt,
    });
  }, [
    assets,
    itemIntradayPrices,
    itemPriceHistory,
    lastRefreshedAt,
    moversEnabled,
    navRange,
    summary,
  ]);

  // Top 5 rental earners (gated behind TOP_EARNERS widget)
  const topEarnersEnabled = enabledWidgetSet.has('TOP_EARNERS');
  const topEarners = useMemo(() => {
    if (!summary || !topEarnersEnabled) return [];
    return [...assets]
      .map((a) => ({
        asset: a,
        name: itemDisplayName(language, dictionaryMap[a.canonicalId], a.canonicalId),
        metrics: summary.metricsByAssetId[a.id],
      }))
      .filter((x) => (x.metrics?.netRentEarnedCents ?? 0) > 0)
      .sort(
        (a, b) =>
          (b.metrics?.netRentEarnedCents ?? 0) -
          (a.metrics?.netRentEarnedCents ?? 0),
      )
      .slice(0, 5);
  }, [assets, dictionaryMap, language, summary, topEarnersEnabled]);

  const handlePullRefresh = async () => {
    refresh();
    const [sdt, qaq] = await Promise.all([
      getVaultSecret('cred_steamdt_api_key'),
      getVaultSecret('cred_csqaq_api_token'),
    ]);
    if (sdt || qaq) {
      try {
        await syncLivePrices(false);
      } catch {
        // Silent fallback on pull-to-refresh
      }
      if (navRange === '1D' && sdt) {
        void syncIntradayPrices(false).catch(() => {});
      }
    }
  };

  if (initError) {
    return (
      <View style={styles.loadingWrap}>
        <Text
          style={[styles.loadingText, { color: COLORS.red, marginBottom: 12 }]}
        >{t(copy.databaseError, initError)}</Text>
        <Pressable onPress={initialize} style={styles.retryBtn}>
          <Text style={styles.retryBtnText}>{t(copy.retryInit)}</Text>
        </Pressable>
      </View>
    );
  }

  if (!isReady || !summary) {
    return (
      <View style={styles.loadingWrap}>
        <Text style={styles.loadingText}>{t(copy.loadingLedger)}</Text>
      </View>
    );
  }

  const displayComprehensiveApr = summary.overallComprehensiveApr;

  const renderWidget = (id: DashboardWidgetId) => {
    switch (id) {
      case 'HERO_NAV':
        return (
          <HeroNavSection
            summary={summary}
            portfolioXirr={portfolioXirr}
            navRange={navRange}
            onChangeNavRange={handleChangeNavRange}
            periodStats={periodStats}
            hasAnyRangeData={navHistory.length >= 2}
            priceSourceBanner={priceSourceBanner}
            isEditingLayout={isEditingLayout}
            hasMarketApi={hasMarketApi}
            isSyncingHistory={isSyncingHistory}
            historySyncProgress={historySyncProgress}
            onStartHistorySync={handleStartHistorySync}
            onStopHistorySync={stopHistorySync}
            onScrubActiveChange={setIsScrubbingChart}
          />
        );

      case 'HOLDINGS_MOVERS':
        return (
          <HoldingsMoversWidget
            rows={holdingMovers}
            dictionaryMap={dictionaryMap}
            navRange={navRange}
          />
        );

      case 'FINANCE_RATES':
        return (
          <View style={styles.sectionCard}>
            <View style={styles.sectionHeader}>
              <Text style={styles.sectionTitle}>{t(copy.returnMetrics)}</Text>
              <Pressable
                style={styles.infoBtn}
                onPress={() => setShowFormulaInfo(true)}
              >
                <Ionicons
                  name="help-circle-outline"
                  size={14}
                  color={COLORS.textSecondary}
                />
                <Text style={styles.sectionAction}>{t(copy.methodology)}</Text>
              </Pressable>
            </View>

            <View style={styles.rateGrid}>
              <View style={styles.rateBox}>
                <Text style={styles.rateLabel}>{t(copy.accountXirr)}</Text>
                <Text
                  style={[
                    styles.rateNum,
                    {
                      color:
                        (portfolioXirr ?? 0) >= 0 ? COLORS.green : COLORS.red,
                    },
                  ]}
                >
                  {formatPercent(portfolioXirr, { showSign: true })}
                </Text>
                <Text style={styles.rateHint}>{t(copy.annualizedReturn)}</Text>
              </View>

              <View style={styles.rateBox}>
                <Text style={styles.rateLabel}>{t(copy.rentalApr)}</Text>
                <Text style={[styles.rateNum, { color: COLORS.textPrimary }]}>
                  {formatPercent(summary.overallRealizedRentalApr)}
                </Text>
                <Text style={styles.rateHint}>{t(copy.includesIdle)}</Text>
              </View>

              <View style={styles.rateBox}>
                <Text style={styles.rateLabel}>{t(copy.totalApr)}</Text>
                <Text
                  style={[
                    styles.rateNum,
                    {
                      color:
                        (displayComprehensiveApr ?? 0) >= 0
                          ? COLORS.green
                          : COLORS.red,
                    },
                  ]}
                >
                  {formatPercent(displayComprehensiveApr, {
                    showSign: true,
                  })}
                </Text>
                <Text style={styles.rateHint}>{t(copy.rentAndPnl)}</Text>
              </View>
            </View>

            <View style={styles.summaryStrip}>
              <View style={styles.stripCol}>
                <Text style={styles.stripLabel}>{t(copy.occupancy)}</Text>
                <Text style={styles.stripVal}>
                  {(summary.overallOccupancyRate * 100).toFixed(1)}%
                </Text>
              </View>
              <View style={styles.stripCol}>
                <Text style={styles.stripLabel}>{t(copy.totalNetRent)}</Text>
                <Text style={[styles.stripVal, { color: COLORS.green }]}>
                  {formatCents(summary.cumNetRentCents)}
                </Text>
              </View>
              <View style={styles.stripCol}>
                <Text style={styles.stripLabel}>{t(copy.realizedPnl)}</Text>
                <Text
                  style={[
                    styles.stripVal,
                    {
                      color:
                        summary.settledRealizedPnlCents >= 0
                          ? COLORS.green
                          : COLORS.red,
                    },
                  ]}
                >
                  {formatCents(summary.settledRealizedPnlCents, {
                    showSign: true,
                  })}
                </Text>
              </View>
            </View>
          </View>
        );

      case 'ASSET_STRUCTURE':
        return <AssetStructureBar buckets={summary.buckets} />;

      case 'PLATFORM_CASH':
        return (
          <View style={styles.sectionCard}>
            <View style={styles.sectionHeader}>
              <Text style={styles.sectionTitle}>{t(copy.platformCash)}</Text>
              <Pressable onPress={() => router.push('/sync')}>
                <Text style={styles.sectionAction}>{t(copy.reconcile)}</Text>
              </Pressable>
            </View>
            <View style={styles.cashGrid}>
              {CASH_PLATFORMS.map((code) => {
                const acc = accounts.find((a) => a.platform === code);
                const total =
                  (acc?.availableBalanceCents ?? 0) +
                  (acc?.pendingRentCents ?? 0) +
                  (acc?.frozenBalanceCents ?? 0);
                return (
                  <View key={code} style={styles.cashCell}>
                    <Text style={styles.cashLabel}>
                      {t(PLATFORM_META[code].short)}
                    </Text>
                    <Text style={styles.cashVal}>{formatCents(total)}</Text>
                  </View>
                );
              })}
            </View>
          </View>
        );

      case 'TODO_ALERTS':
        return (
          <View style={styles.sectionCard}>
            <View style={styles.sectionHeader}>
              <Text style={styles.sectionTitle}>{t(copy.reminders)}</Text>
              <Text style={styles.sectionCount}>{t(copy.reminderCount, summary.todoAlerts.length)}</Text>
            </View>
            {summary.todoAlerts.length === 0 ? (
              <View style={styles.allClearBox}>
                <Ionicons
                  name="checkmark-circle-outline"
                  size={18}
                  color={COLORS.green}
                />
                <Text style={styles.allClearText}>{t(copy.noReminders)}</Text>
              </View>
            ) : (
              summary.todoAlerts.slice(0, 6).map((alert) => {
                const name = itemDisplayName(language, dictionaryMap[alert.canonicalId], alert.canonicalId);
                const title = {
                  UNLINKED_COST: copy.missingCostAlert,
                  COOLDOWN_READY: copy.cooldownAlert,
                  RENTAL_EXPIRING: copy.rentalAlert,
                }[alert.kind];
                const hours = alert.hoursRemaining ?? 0;
                const subtitle = {
                  UNLINKED_COST: copy.missingCostHelp,
                  COOLDOWN_READY: hours > 0 ? copy.cooldownHours : copy.cooldownEnded,
                  RENTAL_EXPIRING: hours > 0 ? copy.rentalHours : copy.rentalEnded,
                }[alert.kind];
                const tint =
                  alert.severity === 'danger'
                    ? COLORS.red
                    : alert.severity === 'warning'
                      ? COLORS.amber
                      : COLORS.textPrimary;
                return (
                  <Pressable
                    key={alert.id}
                    onPress={() => router.push(`/asset/${alert.assetId}`)}
                    style={styles.alertItem}
                  >
                    <View
                      style={[styles.alertDot, { backgroundColor: tint }]}
                    />
                    <View style={{ flex: 1 }}>
                      <Text style={styles.alertTitle} numberOfLines={1}>
                        {t(title, name)}
                      </Text>
                      <Text style={styles.alertSub} numberOfLines={1}>
                        {t(subtitle, hours)}
                      </Text>
                    </View>
                    <Ionicons
                      name="chevron-forward"
                      size={15}
                      color={COLORS.textMuted}
                    />
                  </Pressable>
                );
              })
            )}
          </View>
        );

      case 'MONTHLY_RENT':
        return <MonthlyRentChart series={summary.monthlyRentSeries} />;

      case 'NAV_TREND':
        return (
          <NavTrendChart
            data={dailyNavs}
            history={navHistory}
            nowSec={lastRefreshedAt}
          />
        );

      case 'TOP_EARNERS':
        return (
          <View style={styles.sectionCard}>
            <View style={styles.sectionHeader}>
              <Text style={styles.sectionTitle}>{t(copy.topEarners)}</Text>
              <Pressable onPress={() => router.push('/assets')}>
                <Text style={styles.sectionAction}>{t(copy.allHoldings)}</Text>
              </Pressable>
            </View>
            {topEarners.length === 0 ? (
              <Text style={styles.allClearText}>{t(copy.noRent)}</Text>
            ) : (
              topEarners.map((item, idx) => (
                <Pressable
                  key={item.asset.id}
                  style={styles.earnerRow}
                  onPress={() => router.push(`/asset/${item.asset.id}`)}
                >
                  <Text style={styles.earnerRank}>{idx + 1}</Text>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.earnerName} numberOfLines={1}>
                      {item.name}
                    </Text>
                    <Text style={styles.earnerSub}>{t(copy.earnerStats, ((item.metrics?.occupancyRate ?? 0) * 100).toFixed(0), formatPercent(item.metrics?.realizedRentalApr ?? null))}</Text>
                  </View>
                  <Text style={styles.earnerVal}>
                    {formatCents(item.metrics?.netRentEarnedCents ?? 0, {
                      showSign: true,
                    })}
                  </Text>
                </Pressable>
              ))
            )}
          </View>
        );

      case 'LOW_EFFICIENCY':
        return (
          <View style={styles.sectionCard}>
            <View style={styles.sectionHeader}>
              <Text style={styles.sectionTitle}>{t(copy.lowEfficiency)}</Text>
              <Text style={styles.sectionCount}>{t(copy.itemCount, summary.lowEfficiencyAlerts.length)}</Text>
            </View>
            {summary.lowEfficiencyAlerts.length === 0 ? (
              <View style={styles.allClearBox}>
                <Ionicons
                  name="checkmark-circle-outline"
                  size={18}
                  color={COLORS.green}
                />
                <Text style={styles.allClearText}>{t(copy.noLowEfficiency)}</Text>
              </View>
            ) : (
              summary.lowEfficiencyAlerts.map((m) => (
                <Pressable
                  key={m.assetId}
                  style={styles.earnerRow}
                  onPress={() => router.push(`/asset/${m.assetId}`)}
                >
                  <View style={styles.warnBadge}>
                    <Ionicons name="alert" size={12} color={COLORS.amber} />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.earnerName} numberOfLines={1}>
                      {assetName(m.assetId)}
                    </Text>
                    <Text style={styles.earnerSub}>{t(copy.idleAndPnl, m.idleDays.toFixed(0), m.totalPnlCents !== null
                        ? formatCents(m.totalPnlCents, { showSign: true })
                        : '--')}</Text>
                  </View>
                  <Text style={[styles.earnerVal, { color: COLORS.amber }]}>
                    {formatPercent(m.realizedRentalApr)}
                  </Text>
                </Pressable>
              ))
            )}
          </View>
        );

      case 'LEDGER_AUDIT':
        return (
          <View style={styles.sectionCard}>
            <View style={styles.sectionHeader}>
              <Text style={styles.sectionTitle}>{t(copy.ledgerAudit)}</Text>
              <Pressable onPress={() => router.push('/sync')}>
                <Text style={styles.sectionAction}>{t(copy.goToSync)}</Text>
              </Pressable>
            </View>
            <View style={styles.auditChips}>
              <View style={styles.auditChip}>
                <Text style={styles.auditChipLabel}>{t(copy.missingCost)}</Text>
                <Text
                  style={[
                    styles.auditChipVal,
                    {
                      color:
                        auditStats.zeroCostCount > 0
                          ? COLORS.amber
                          : COLORS.green,
                    },
                  ]}
                >{t(copy.itemCount, auditStats.zeroCostCount)}</Text>
              </View>
              <View style={styles.auditChip}>
                <Text style={styles.auditChipLabel}>{t(copy.missingQuote)}</Text>
                <Text
                  style={[
                    styles.auditChipVal,
                    {
                      color:
                        auditStats.unquotedCount > 0
                          ? COLORS.amber
                          : COLORS.green,
                    },
                  ]}
                >{t(copy.itemCount, auditStats.unquotedCount)}</Text>
              </View>
              <View style={styles.auditChip}>
                <Text style={styles.auditChipLabel}>{t(copy.pendingQueue)}</Text>
                <Text
                  style={[
                    styles.auditChipVal,
                    {
                      color:
                        auditStats.pendingCount > 0 ? COLORS.red : COLORS.green,
                    },
                  ]}
                >{t(copy.orderCount, auditStats.pendingCount)}</Text>
              </View>
            </View>
            <View style={styles.auditTable}>
              {CASH_PLATFORMS.map((code) => {
                const stat = auditStats.platformRents[code];
                return (
                  <View key={code} style={styles.auditRow}>
                    <Text style={styles.auditPlatform}>
                      {t(PLATFORM_META[code].short)}
                    </Text>
                    <Text style={styles.auditRowMeta}>{t(copy.rentImported, stat.count)}</Text>
                    <Text style={styles.auditRowVal}>
                      {formatCents(stat.netCents)}
                    </Text>
                  </View>
                );
              })}
            </View>
            <Pressable
              style={styles.integrityLinkRow}
              onPress={() => router.push('/settings?section=INTEGRITY')}
            >
              <Ionicons
                name={
                  integrityReport.healthStatus === 'HEALTHY'
                    ? 'shield-checkmark-outline'
                    : integrityReport.healthStatus === 'DRIFT'
                      ? 'warning-outline'
                      : 'alert-circle-outline'
                }
                size={15}
                color={
                  integrityReport.healthStatus === 'HEALTHY'
                    ? COLORS.green
                    : integrityReport.healthStatus === 'DRIFT'
                      ? COLORS.red
                      : COLORS.amber
                }
              />
              <Text
                style={[
                  styles.integrityLinkText,
                  {
                    color:
                      integrityReport.healthStatus === 'HEALTHY'
                        ? COLORS.green
                        : integrityReport.healthStatus === 'DRIFT'
                          ? COLORS.red
                          : COLORS.amber,
                  },
                ]}
                numberOfLines={1}
              >
                {!integrityReport.cashflowDrift.isConsistent
                  ? t(copy.integrityDrift)
                  : integrityReport.totalIssueCount > 0
                    ? t(copy.integrityAttention, integrityReport.totalIssueCount)
                    : t(copy.integrityHealthy)}
              </Text>
              <Text style={styles.sectionAction}>{t(copy.integrityAction)}</Text>
              <Ionicons name="chevron-forward" size={14} color={COLORS.textMuted} />
            </Pressable>
          </View>
        );
    }
  };

  return (
    <View style={styles.container}>
      <Tabs.Screen options={{ headerRight: renderHeaderRight }} />

      <ScrollView
        style={styles.container}
        contentContainerStyle={styles.content}
        scrollEnabled={!isDraggingWidget && !isScrubbingChart}
        refreshControl={
          <RefreshControl
            refreshing={isSyncingPrices}
            onRefresh={() => void handlePullRefresh()}
            tintColor={COLORS.textPrimary}
            enabled={!isEditingLayout}
          />
        }
      >
        {/* Demo Mode Onboarding Banner */}
        {isDemoMode ? (
          <View style={styles.demoBanner}>
            <View style={{ flex: 1 }}>
              <Text style={styles.demoTitle}>{t(copy.demoLedger)}</Text>
              <Text style={styles.demoSub}>{t(copy.demoHint)}</Text>
            </View>
            <Pressable
              style={styles.demoCtaBtn}
              onPress={() => {
                const doSwitch = () => {
                  clearAllData();
                  router.push('/sync');
                };
                if (Platform.OS === 'web') {
                  doSwitch();
                  return;
                }
                Alert.alert(
                  t(copy.clearDemoTitle),
                  t(copy.clearDemoDetails),
                  [
                    { text: t(copy.cancel), style: 'cancel' },
                    {
                      text: t(copy.confirmClear),
                      style: 'destructive',
                      onPress: doSwitch,
                    },
                  ],
                );
              }}
            >
              <Text style={styles.demoCtaText}>{t(copy.clearDemo)}</Text>
            </Pressable>
          </View>
        ) : null}

        {/* Draggable Modular Widget Stream */}
        {enabledWidgetIds.length === 0 ? (
          <View style={styles.emptyWidgetCard}>
            <Text style={styles.emptyWidgetTitle}>{t(copy.noModules)}</Text>
            <Text style={styles.emptyWidgetSub}>{t(copy.noModulesHint)}</Text>
            <Pressable
              style={styles.emptyAddBtn}
              onPress={() => setStoreModalOpen(true)}
            >
              <Ionicons name="add" size={16} color={COLORS.textPrimary} />
              <Text style={styles.emptyAddBtnText}>{t(copy.addModules)}</Text>
            </Pressable>
          </View>
        ) : (
          <DraggableWidgetList
            widgetIds={enabledWidgetIds}
            isEditing={isEditingLayout}
            onDragStateChange={setIsDraggingWidget}
            onReorder={reorderEnabledWidgets}
            onHideWidget={hideWidget}
            renderContent={renderWidget}
          />
        )}
      </ScrollView>

      {/* Add Widget Sheet */}
      <WidgetStoreModal
        visible={storeModalOpen}
        onClose={() => setStoreModalOpen(false)}
        widgetLayout={widgetLayout}
        onAddWidget={addWidget}
      />

      {/* Formula Explanation Modal */}
      <FormulaMethodologyModal
        visible={showFormulaInfo}
        onClose={() => setShowFormulaInfo(false)}
      />
    </View>
  );
}

const createStyles = (COLORS: ThemeColors, isDark: boolean) =>
  StyleSheet.create({
  container: { flex: 1, backgroundColor: COLORS.bg },
  content: { padding: SPACING.lg, gap: SPACING.md, paddingBottom: 40 },
  loadingWrap: {
    flex: 1,
    backgroundColor: COLORS.bg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  loadingText: { color: COLORS.textSecondary, fontSize: 14 },
  retryBtn: {
    backgroundColor: COLORS.accent,
    paddingHorizontal: 18,
    paddingVertical: 10,
    borderRadius: RADIUS.sm,
  },
  retryBtnText: { color: COLORS.accentText, fontWeight: '700' },
  headerNormalActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 16,
    marginRight: 16,
  },
  headerEditActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 18,
    marginRight: 16,
  },
  headerIconBtn: {
    padding: 4,
  },
  updateIconWrap: {
    position: 'relative',
  },
  updateDot: {
    position: 'absolute',
    top: -1,
    right: -1,
    width: 7,
    height: 7,
    borderRadius: 4,
    backgroundColor: COLORS.green,
    borderWidth: 1.5,
    borderColor: isDark ? COLORS.bg : COLORS.surface,
  },
  demoBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: COLORS.border,
    padding: SPACING.md,
  },
  demoTitle: { color: COLORS.textPrimary, fontSize: 13, fontWeight: '600' },
  demoSub: { color: COLORS.textMuted, fontSize: 11, marginTop: 2 },
  demoCtaBtn: {
    backgroundColor: COLORS.accent,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: RADIUS.sm,
  },
  demoCtaText: { color: COLORS.accentText, fontSize: 12, fontWeight: '700' },
  sectionCard: {
    backgroundColor: 'transparent',
    gap: 12,
  },
  sectionHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  sectionTitle: {
    color: COLORS.textPrimary,
    fontSize: 17,
    fontWeight: '700',
    letterSpacing: -0.2,
  },
  sectionCount: { color: COLORS.textMuted, fontSize: 12 },
  sectionAction: { color: COLORS.textSecondary, fontSize: 12, fontWeight: '600' },
  infoBtn: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  rateGrid: {
    flexDirection: 'row',
    gap: SPACING.sm,
  },
  rateBox: {
    flex: 1,
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: COLORS.border,
    padding: 10,
  },
  rateLabel: {
    color: COLORS.textSecondary,
    fontSize: 11,
    marginBottom: 4,
  },
  rateNum: {
    fontSize: 17,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
  rateHint: {
    color: COLORS.textMuted,
    fontSize: 10,
    marginTop: 2,
  },
  summaryStrip: {
    flexDirection: 'row',
    borderTopWidth: 1,
    borderTopColor: COLORS.border,
    paddingTop: 10,
  },
  stripCol: { flex: 1 },
  stripLabel: { color: COLORS.textMuted, fontSize: 11, marginBottom: 2 },
  stripVal: {
    color: COLORS.textPrimary,
    fontSize: 13,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  cashGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  cashCell: {
    width: '48.5%',
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: RADIUS.sm,
    padding: 10,
  },
  cashLabel: { color: COLORS.textMuted, fontSize: 11 },
  cashVal: {
    color: COLORS.textPrimary,
    fontSize: 15,
    fontWeight: '700',
    marginTop: 3,
    fontVariant: ['tabular-nums'],
  },
  allClearBox: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  allClearText: { color: COLORS.textSecondary, fontSize: 12 },
  alertItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 8,
    borderTopWidth: 1,
    borderTopColor: COLORS.border,
  },
  alertDot: { width: 7, height: 7, borderRadius: 4 },
  alertTitle: { color: COLORS.textPrimary, fontSize: 13, fontWeight: '600' },
  alertSub: { color: COLORS.textMuted, fontSize: 11, marginTop: 2 },
  auditChips: { flexDirection: 'row', gap: 8 },
  auditChip: {
    flex: 1,
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: RADIUS.sm,
    padding: 10,
  },
  auditChipLabel: { color: COLORS.textMuted, fontSize: 10 },
  auditChipVal: {
    fontSize: 14,
    fontWeight: '700',
    marginTop: 4,
    fontVariant: ['tabular-nums'],
  },
  auditTable: {
    borderTopWidth: 1,
    borderTopColor: COLORS.border,
    paddingTop: 8,
    gap: 6,
  },
  auditRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 3,
  },
  auditPlatform: {
    color: COLORS.textPrimary,
    fontSize: 12,
    fontWeight: '600',
    width: 48,
  },
  auditRowMeta: { color: COLORS.textMuted, fontSize: 11, flex: 1 },
  auditRowVal: {
    color: COLORS.green,
    fontSize: 12,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  integrityLinkRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderTopWidth: 1,
    borderTopColor: COLORS.border,
    paddingTop: 10,
    marginTop: 4,
  },
  integrityLinkText: {
    flex: 1,
    fontSize: 12,
    fontWeight: '600',
  },
  earnerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 8,
    borderTopWidth: 1,
    borderTopColor: COLORS.border,
  },
  earnerRank: {
    color: COLORS.textMuted,
    fontSize: 12,
    fontWeight: '700',
    width: 18,
    textAlign: 'center',
    fontVariant: ['tabular-nums'],
  },
  warnBadge: {
    width: 22,
    height: 22,
    borderRadius: 6,
    backgroundColor: COLORS.amberSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  earnerName: { color: COLORS.textPrimary, fontSize: 13, fontWeight: '500' },
  earnerSub: { color: COLORS.textMuted, fontSize: 11, marginTop: 2 },
  earnerVal: {
    color: COLORS.green,
    fontSize: 13,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  emptyWidgetCard: {
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    borderColor: COLORS.border,
    padding: SPACING.xl,
    alignItems: 'center',
    gap: 6,
  },
  emptyWidgetTitle: {
    color: COLORS.textPrimary,
    fontSize: 14,
    fontWeight: '600',
  },
  emptyWidgetSub: {
    color: COLORS.textMuted,
    fontSize: 12,
    textAlign: 'center',
    lineHeight: 18,
  },
  emptyAddBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    marginTop: 6,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: RADIUS.sm,
    borderWidth: 1,
    borderColor: COLORS.borderActive,
    backgroundColor: COLORS.surfaceSoft,
  },
  emptyAddBtnText: {
    color: COLORS.textPrimary,
    fontSize: 13,
    fontWeight: '600',
  },
});
