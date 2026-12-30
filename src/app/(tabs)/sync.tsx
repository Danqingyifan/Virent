import React, { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useDragMultiSelect } from '@/hooks/useDragMultiSelect';
import { useFocusedBackHandler } from '@/hooks/useFocusedBackHandler';
import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { PendingConfirmOrderItem } from '@/db/repositories/portfolioRepo';
import { PlatformSubAccount } from '@/engine/platformSubAccounts';
import { usePortfolioStore } from '@/stores/usePortfolioStore';
import { useShallow } from 'zustand/react/shallow';
import {
  AddPlatformAccountModal,
  PendingMatchPickerModal,
  RenamePlatformAccountModal,
  WalletCalibrationModal,
} from '@/components/sync/SyncModals';
import { TradingPlatformCode } from '@/types/domain';
import { formatCents, yuanToCents } from '@/engine/finance';
import { useTheme, useThemedStyles } from '@/theme/ThemeProvider';
import {
  formatShortDate,
  PLATFORM_META,
  RADIUS,
  SPACING,
  type ThemeColors,
} from '@/theme/tokens';
import { syncMessages as copy } from '@/i18n/messages/sync';
import { localizeAccountLabel, localizeErrorMessage } from '@/i18n/storedText';
import { useTranslation } from '@/i18n/useTranslation';

const TRADING_PLATFORMS: TradingPlatformCode[] = ['BUFF', 'UUYP', 'C5', 'ECO'];

export default function SyncScreen() {
  const { language, t } = useTranslation();
  const { colors: COLORS } = useTheme();
  const styles = useThemedStyles(createStyles);
  const {
    dictionaryMap,
    rentalsByAsset,
    steamAccounts,
    platformSubAccounts,
    isSyncingPrices,
    isSyncingHistory,
    historySyncProgress,
    isSyncingSteam,
    lastPriceSyncInfo,
    lastHistorySyncInfo,
    lastSteamSyncInfo,
    lastPlatformSyncInfo,
    pendingConfirmOrders,
    addSubAccount,
    renameSubAccount,
    removeSubAccount,
    updateSubAccountWallet,
    syncLivePrices,
    syncPriceHistory,
    stopHistorySync,
    syncAllSteamInventories,
    confirmPendingMatch,
    autoBindUniquePending,
    batchArchiveOrphanPending,
    batchDismissOrphanSells,
    batchDismissPendingMatches,
    dismissPendingMatch,
    createAndConfirmPendingMatch,
  } = usePortfolioStore(
    useShallow((s) => ({
      dictionaryMap: s.dictionaryMap,
      rentalsByAsset: s.rentalsByAsset,
      steamAccounts: s.steamAccounts,
      platformSubAccounts: s.platformSubAccounts,
      isSyncingPrices: s.isSyncingPrices,
      isSyncingHistory: s.isSyncingHistory,
      historySyncProgress: s.historySyncProgress,
      isSyncingSteam: s.isSyncingSteam,
      lastPriceSyncInfo: s.lastPriceSyncInfo,
      lastHistorySyncInfo: s.lastHistorySyncInfo,
      lastSteamSyncInfo: s.lastSteamSyncInfo,
      lastPlatformSyncInfo: s.lastPlatformSyncInfo,
      pendingConfirmOrders: s.pendingConfirmOrders,
      addSubAccount: s.addSubAccount,
      renameSubAccount: s.renameSubAccount,
      removeSubAccount: s.removeSubAccount,
      updateSubAccountWallet: s.updateSubAccountWallet,
      syncLivePrices: s.syncLivePrices,
      syncPriceHistory: s.syncPriceHistory,
      stopHistorySync: s.stopHistorySync,
      syncAllSteamInventories: s.syncAllSteamInventories,
      confirmPendingMatch: s.confirmPendingMatch,
      autoBindUniquePending: s.autoBindUniquePending,
      batchArchiveOrphanPending: s.batchArchiveOrphanPending,
      batchDismissOrphanSells: s.batchDismissOrphanSells,
      batchDismissPendingMatches: s.batchDismissPendingMatches,
      dismissPendingMatch: s.dismissPendingMatch,
      createAndConfirmPendingMatch: s.createAndConfirmPendingMatch,
    })),
  );

  // Wallet calibration modal (per platform account)
  const [editingPlatform, setEditingPlatform] =
    useState<TradingPlatformCode | null>(null);
  const [editingSubAccount, setEditingSubAccount] =
    useState<PlatformSubAccount | null>(null);
  const [availInput, setAvailInput] = useState('');

  // Add / rename platform account modals
  const [addingSubPlatform, setAddingSubPlatform] =
    useState<TradingPlatformCode | null>(null);
  const [newSubLabel, setNewSubLabel] = useState('');
  const [renamingSubAccount, setRenamingSubAccount] =
    useState<PlatformSubAccount | null>(null);
  const [renameSubLabel, setRenameSubLabel] = useState('');

  // Pending fuzzy match modal & expand state
  const [resolvingOrder, setResolvingOrder] =
    useState<PendingConfirmOrderItem | null>(null);
  const [pendingQueueExpanded, setPendingQueueExpanded] = useState(false);
  const [pendingSelectMode, setPendingSelectMode] = useState(false);
  const [selectedPendingKeys, setSelectedPendingKeys] = useState<Set<string>>(
    () => new Set(),
  );

  const visiblePendingOrders = useMemo(
    () =>
      pendingQueueExpanded
        ? pendingConfirmOrders
        : pendingConfirmOrders.slice(0, 12),
    [pendingConfirmOrders, pendingQueueExpanded],
  );

  const pendingKeyOf = (o: PendingConfirmOrderItem) => `${o.orderType}:${o.orderId}`;
  const selectedPendingOrders = useMemo(
    () => visiblePendingOrders.filter((o) => selectedPendingKeys.has(pendingKeyOf(o))),
    [selectedPendingKeys, visiblePendingOrders],
  );
  const allVisiblePendingSelected =
    visiblePendingOrders.length > 0 &&
    selectedPendingOrders.length === visiblePendingOrders.length;

  const orderedPendingKeyGroups = useMemo(
    () => visiblePendingOrders.map((o) => [pendingKeyOf(o)]),
    [visiblePendingOrders],
  );
  const {
    isDragging: isPendingDragging,
    bindContainer: bindPendingContainer,
    bindScroller: bindPendingScroller,
    containerResponderProps: pendingResponderProps,
    handleScroll: handlePendingScroll,
    handleContentSizeChange: handlePendingContentSizeChange,
    registerRowLayout: registerPendingRowLayout,
    pruneRowLayouts: prunePendingRowLayouts,
    setListOriginY: setPendingListOriginY,
    startDragAtIndex: startPendingDragAtIndex,
    endDrag: endPendingDrag,
  } = useDragMultiSelect({
    orderedKeyGroups: orderedPendingKeyGroups,
    selectedKeys: selectedPendingKeys,
    columns: 1,
    onEnterSelectionMode: () => setPendingSelectMode(true),
    onSelectionChange: setSelectedPendingKeys,
  });

  useEffect(() => {
    prunePendingRowLayouts(visiblePendingOrders.length);
  }, [prunePendingRowLayouts, visiblePendingOrders.length]);

  if (pendingSelectMode && pendingConfirmOrders.length === 0) {
    setPendingSelectMode(false);
    if (selectedPendingKeys.size > 0) {
      setSelectedPendingKeys(new Set());
    }
  }

  useEffect(() => {
    if (pendingConfirmOrders.length === 0) {
      endPendingDrag();
    }
  }, [endPendingDrag, pendingConfirmOrders.length]);

  const exitPendingSelection = () => {
    endPendingDrag();
    setPendingSelectMode(false);
    setSelectedPendingKeys(new Set());
  };

  useFocusedBackHandler(pendingSelectMode, () => {
    exitPendingSelection();
    return true;
  });

  const togglePendingKey = (key: string) => {
    setSelectedPendingKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const orphanBatchStats = useMemo(() => {
    const orphanSellTargets = pendingConfirmOrders.filter(
      (o) =>
        o.orderType === 'TRADE' &&
        o.tradeDirection !== 'BUY' &&
        o.candidateAssets.length === 0,
    );
    const orphanSellTotalCents = orphanSellTargets.reduce(
      (sum, o) => sum + o.amountCents,
      0,
    );
    const archivableOrphanTargets = orphanSellTargets.filter(
      (o) => o.amountCents > 0,
    );
    const archivableOrphanTotalCents = archivableOrphanTargets.reduce(
      (sum, o) => sum + o.amountCents,
      0,
    );
    return {
      orphanSellCount: orphanSellTargets.length,
      orphanSellTotalCents,
      archivableOrphanCount: archivableOrphanTargets.length,
      archivableOrphanTotalCents,
    };
  }, [pendingConfirmOrders]);

  const openWalletEditor = (
    code: TradingPlatformCode,
    sub: PlatformSubAccount,
  ) => {
    setEditingSubAccount(sub);
    const totalCents =
      sub.availableBalanceCents + sub.pendingRentCents + sub.frozenBalanceCents;
    setAvailInput((totalCents / 100).toFixed(2));
    setEditingPlatform(code);
  };

  const handleSaveWallet = () => {
    if (!editingPlatform || !editingSubAccount) return;
    updateSubAccountWallet({
      subAccountId: editingSubAccount.id,
      availableBalanceCents: yuanToCents(availInput),
      pendingRentCents: 0,
      frozenBalanceCents: 0,
    });
    setEditingPlatform(null);
    setEditingSubAccount(null);
  };

  const openSubWebSync = (
    code: TradingPlatformCode,
    sub?: PlatformSubAccount,
  ) => {
    if (!sub) {
      router.push(`/sync-webview/${code}`);
      return;
    }
    router.push({
      pathname: '/sync-webview/[platform]',
      params: {
        platform: code,
        subAccountId: sub.id,
        subLabel: localizeAccountLabel(language, sub.label),
      },
    });
  };

  const handleRefreshPrices = async () => {
    try {
      await syncLivePrices(false);
    } catch (err) {
      Alert.alert(
        t(copy.quoteRefreshFailed),
        localizeErrorMessage(language, err),
      );
    }
  };

  const handleScanSteam = async () => {
    if (steamAccounts.length === 0) {
      Alert.alert(
        t(copy.noSteamAccount),
        t(copy.linkSteamHint),
        [
          { text: t(copy.cancel), style: 'cancel' },
          { text: t(copy.openSettings), onPress: () => router.push('/settings') },
        ],
      );
      return;
    }
    try {
      await syncAllSteamInventories();
    } catch (err) {
      Alert.alert(
        t(copy.steamScanFailed),
        localizeErrorMessage(language, err),
      );
    }
  };

  const candidateAssets = useMemo(() => {
    if (!resolvingOrder) return [];
    return (
      pendingConfirmOrders.find(
        (order) =>
          order.orderType === resolvingOrder.orderType &&
          order.orderId === resolvingOrder.orderId,
      )?.candidateAssets ?? []
    );
  }, [resolvingOrder, pendingConfirmOrders]);

  const statusLine =
    lastPlatformSyncInfo ||
    lastSteamSyncInfo ||
    lastHistorySyncInfo ||
    lastPriceSyncInfo ||
    null;

  const handleSyncPriceHistory = async () => {
    try {
      await syncPriceHistory(false);
    } catch (err) {
      Alert.alert(
        t(copy.syncHistoryFailed),
        localizeErrorMessage(language, err),
      );
    }
  };

  return (
    <View style={styles.container}>
      <View
        ref={bindPendingContainer}
        style={styles.scroll}
        {...pendingResponderProps}
      >
        <ScrollView
          ref={bindPendingScroller}
          style={styles.scroll}
          contentContainerStyle={styles.content}
          keyboardShouldPersistTaps="handled"
          scrollEnabled={!isPendingDragging}
          scrollEventThrottle={16}
          onScroll={handlePendingScroll}
          onContentSizeChange={handlePendingContentSizeChange}
        >
        {/* 1. Quick Sync Actions */}
        <View style={styles.quickRow}>
          <Pressable
            style={[styles.quickBtn, isSyncingPrices && { opacity: 0.6 }]}
            disabled={isSyncingPrices}
            onPress={() => void handleRefreshPrices()}
          >
            <View style={styles.quickBtnIcon}>
              {isSyncingPrices ? (
                <ActivityIndicator size="small" color={COLORS.textPrimary} />
              ) : (
                <Ionicons name="pulse-outline" size={18} color={COLORS.textPrimary} />
              )}
            </View>
            <Text style={styles.quickBtnTitle} numberOfLines={2}>
              {t(copy.refreshQuotes)}
            </Text>
          </Pressable>

          <Pressable
            style={[styles.quickBtn, isSyncingSteam && { opacity: 0.6 }]}
            disabled={isSyncingSteam}
            onPress={() => void handleScanSteam()}
          >
            <View style={styles.quickBtnIcon}>
              {isSyncingSteam ? (
                <ActivityIndicator size="small" color={COLORS.textPrimary} />
              ) : (
                <Ionicons name="logo-steam" size={18} color={COLORS.textPrimary} />
              )}
            </View>
            <Text style={styles.quickBtnTitle} numberOfLines={2}>
              {t(copy.scanSteam, steamAccounts.length)}
            </Text>
          </Pressable>
        </View>

        {isSyncingHistory ? (
          <View style={styles.historyCard}>
            <View style={styles.historyRow}>
              <Text style={styles.historyText} numberOfLines={1}>
                {t(
                  copy.syncHistoryProgress,
                  historySyncProgress?.completed ?? 0,
                  historySyncProgress?.total ?? 0,
                  historySyncProgress?.currentItemName ?? '',
                )}
              </Text>
              <Pressable onPress={stopHistorySync} hitSlop={8}>
                <Text style={styles.historyStopText}>
                  {t(copy.stopHistoryBtn)}
                </Text>
              </Pressable>
            </View>
            <View style={styles.historyTrack}>
              <View
                style={[
                  styles.historyFill,
                  {
                    width: `${Math.min(
                      100,
                      Math.round(
                        ((historySyncProgress?.completed ?? 0) /
                          Math.max(1, historySyncProgress?.total ?? 1)) *
                          100,
                      ),
                    )}%`,
                  },
                ]}
              />
            </View>
          </View>
        ) : (
          <Pressable
            style={styles.historyBtn}
            onPress={() => void handleSyncPriceHistory()}
          >
            <Ionicons
              name="trending-up-outline"
              size={16}
              color={COLORS.textSecondary}
            />
            <Text style={styles.historyBtnText}>{t(copy.syncHistoryBtn)}</Text>
          </Pressable>
        )}

        {statusLine ? (
          <Text style={styles.statusHint} numberOfLines={2}>
            {t(statusLine)}
          </Text>
        ) : null}

        {/* 2. On-Device Offline Screenshot OCR Import */}
        <Text style={styles.sectionLabel}>
          {t(copy.screenshotImportSection)}
        </Text>
        <View style={styles.card}>
          <Pressable
            style={({ pressed }) => [
              styles.importEntryRow,
              pressed && styles.subAccountRowPressed,
            ]}
            onPress={() => router.push('/import-screenshot')}
            accessibilityRole="button"
            accessibilityLabel={t(copy.screenshotImportTitle)}
          >
            <View style={styles.importEntryIcon}>
              <Ionicons name="scan-outline" size={20} color={COLORS.accent} />
            </View>
            <View style={styles.importEntryBody}>
              <Text style={styles.platformName}>
                {t(copy.screenshotImportTitle)}
              </Text>
              <Text style={styles.platformSub}>
                {t(copy.screenshotImportSub)}
              </Text>
            </View>
            <View style={styles.solidPill}>
              <Text style={styles.solidPillText}>
                {t(copy.screenshotImportAction)}
              </Text>
            </View>
          </Pressable>
        </View>

        {/* 3. Trading Platform Web Sync (true peer-level accounts, starts empty) */}
        <Text style={styles.sectionLabel}>{t(copy.marketplaces)}</Text>
        <View style={styles.card}>
          {TRADING_PLATFORMS.map((code, idx) => {
            const subs = platformSubAccounts.filter((s) => s.platform === code);
            const meta = PLATFORM_META[code];
            return (
              <View key={code}>
                {idx > 0 ? <View style={styles.divider} /> : null}
                <View style={styles.platformRow}>
                  <View
                    style={[
                      styles.platformDot,
                      { backgroundColor: meta.color },
                    ]}
                  />
                  <Text style={[styles.platformName, { flex: 1 }]}>
                    {t(meta.name)}
                  </Text>
                  <Pressable
                    style={styles.addAccountBtn}
                    onPress={() => {
                      setAddingSubPlatform(code);
                      setNewSubLabel(t(copy.defaultAccountLabel, subs.length + 1));
                    }}
                    hitSlop={6}
                    accessibilityLabel={t(copy.addAccountA11y, t(meta.name))}
                  >
                    <Ionicons
                      name="person-add-outline"
                      size={13}
                      color={COLORS.textPrimary}
                    />
                    <Text style={styles.addAccountText}>
                      {t(copy.addAccount)}
                    </Text>
                  </Pressable>
                </View>

                {subs.length > 0 ? (
                  <View style={styles.subListWrap}>
                    {subs.map((sub) => {
                      const subTotal =
                        sub.availableBalanceCents +
                        sub.pendingRentCents +
                        sub.frozenBalanceCents;
                      const displayLabel = localizeAccountLabel(language, sub.label);
                      return (
                        <Pressable
                          key={sub.id}
                          style={({ pressed }) => [
                            styles.subAccountRow,
                            pressed && styles.subAccountRowPressed,
                          ]}
                          onPress={() => openWalletEditor(code, sub)}
                          onLongPress={() => {
                            Alert.alert(
                              t(copy.manageAccountTitle, displayLabel),
                              t(copy.manageAccountBody),
                              [
                                { text: t(copy.cancel), style: 'cancel' },
                                {
                                  text: t(copy.rename),
                                  onPress: () => {
                                    setRenamingSubAccount(sub);
                                    setRenameSubLabel(sub.label);
                                  },
                                },
                                {
                                  text: t(copy.delete),
                                  style: 'destructive',
                                  onPress: () =>
                                    Alert.alert(
                                      t(copy.deleteAccountTitle, displayLabel),
                                      t(copy.deleteAccountBody),
                                      [
                                        { text: t(copy.cancel), style: 'cancel' },
                                        {
                                          text: t(copy.confirmDelete),
                                          style: 'destructive',
                                          onPress: () => removeSubAccount(sub.id),
                                        },
                                      ],
                                    ),
                                },
                              ],
                            );
                          }}
                        >
                          <View style={{ flex: 1 }}>
                            <View style={styles.subNameLine}>
                              <Text style={styles.subAccountName}>
                                {displayLabel}
                              </Text>
                              <Pressable
                                onPress={() => {
                                  setRenamingSubAccount(sub);
                                  setRenameSubLabel(sub.label);
                                }}
                                hitSlop={8}
                                accessibilityLabel={t(copy.renameAccountA11y, displayLabel)}
                              >
                                <Ionicons
                                  name="pencil-outline"
                                  size={12}
                                  color={COLORS.textMuted}
                                />
                              </Pressable>
                            </View>
                            <Text style={styles.subAccountMeta}>
                              {t(copy.walletPrefix)}
                              {formatCents(subTotal)}
                              {sub.frozenBalanceCents > 0
                                ? t(
                                    copy.frozenAmount,
                                    formatCents(sub.frozenBalanceCents),
                                  )
                                : ''}
                              {sub.lastSyncedAt
                                ? ` · ${formatShortDate(sub.lastSyncedAt)}`
                                : ` · ${t(copy.notSynced)}`}
                            </Text>
                          </View>
                          <Pressable
                            style={styles.solidPill}
                            onPress={() => openSubWebSync(code, sub)}
                          >
                            <Text style={styles.solidPillText}>
                              {t(copy.webSync)}
                            </Text>
                          </Pressable>
                        </Pressable>
                      );
                    })}
                  </View>
                ) : null}
              </View>
            );
          })}
        </View>

        {/* 3. Pending Fuzzy Match Queue (Hidden automatically when 0) */}
        {pendingConfirmOrders.length > 0 ? (
          <>
            <View style={styles.queueHeaderRow}>
              <Pressable
                style={styles.queueTitleToggle}
                disabled={pendingConfirmOrders.length <= 12}
                onPress={() => setPendingQueueExpanded((v) => !v)}
              >
                <Text style={styles.sectionLabel} numberOfLines={1}>
                  {t(copy.pendingMatches, pendingConfirmOrders.length)}
                </Text>
                {pendingConfirmOrders.length > 12 ? (
                  <Ionicons
                    name={pendingQueueExpanded ? 'chevron-up' : 'chevron-down'}
                    size={15}
                    color={COLORS.textSecondary}
                  />
                ) : null}
              </Pressable>
              <View style={styles.queueActions}>
                {pendingSelectMode ? (
                  <>
                    <Pressable
                      onPress={() => {
                        if (allVisiblePendingSelected) {
                          setSelectedPendingKeys(new Set());
                        } else {
                          setSelectedPendingKeys(
                            new Set(visiblePendingOrders.map(pendingKeyOf)),
                          );
                        }
                      }}
                    >
                      <Text style={styles.linkAction}>
                        {allVisiblePendingSelected
                          ? t(copy.clearVisible)
                          : t(copy.selectAllVisible)}
                      </Text>
                    </Pressable>
                    <Pressable
                      disabled={selectedPendingOrders.length === 0}
                      onPress={() => {
                        if (selectedPendingOrders.length === 0) return;
                        const totalCents = selectedPendingOrders.reduce(
                          (sum, o) => sum + o.amountCents,
                          0,
                        );
                        Alert.alert(
                          t(copy.batchIgnoreTitle),
                          t(
                            copy.batchIgnoreBody,
                            selectedPendingOrders.length,
                            formatCents(totalCents),
                          ),
                          [
                            { text: t(copy.cancel), style: 'cancel' },
                            {
                              text: t(copy.confirmIgnore),
                              style: 'destructive',
                              onPress: () => {
                                const count = batchDismissPendingMatches(
                                  selectedPendingOrders.map((o) => ({
                                    orderType: o.orderType,
                                    orderId: o.orderId,
                                  })),
                                );
                                exitPendingSelection();
                                Alert.alert(
                                  t(copy.ignoredOrders),
                                  t(copy.batchIgnoreDone, count),
                                );
                              },
                            },
                          ],
                        );
                      }}
                    >
                      <Text
                        style={[
                          styles.linkAction,
                          {
                            color: COLORS.red,
                            opacity: selectedPendingOrders.length === 0 ? 0.4 : 1,
                          },
                        ]}
                      >
                        {t(copy.batchIgnoreSelected, selectedPendingOrders.length)}
                      </Text>
                    </Pressable>
                    <Pressable onPress={exitPendingSelection}>
                      <Text style={styles.linkAction}>{t(copy.cancel)}</Text>
                    </Pressable>
                  </>
                ) : (
                  <>
                    {pendingConfirmOrders.length > 1 ? (
                      <Pressable
                        onPress={() => {
                          setPendingSelectMode(true);
                          setSelectedPendingKeys(new Set());
                        }}
                      >
                        <Text style={[styles.linkAction, { color: COLORS.accent }]}>
                          {t(copy.multiSelect)}
                        </Text>
                      </Pressable>
                    ) : null}
                    <Pressable
                      onPress={() => {
                        const count = autoBindUniquePending();
                        Alert.alert(
                          t(copy.matchingComplete),
                          count > 0
                            ? t(copy.matchedCount, count)
                            : t(copy.noAutoMatches),
                        );
                      }}
                    >
                      <Text style={styles.linkAction}>{t(copy.autoMatch)}</Text>
                    </Pressable>
                    <Pressable
                      onPress={() => {
                        if (orphanBatchStats.orphanSellCount === 0) {
                          Alert.alert(t(copy.ignoredOrders), t(copy.noneIgnored));
                          return;
                        }
                        Alert.alert(
                          t(copy.ignoreUnmatchedTitle),
                          t(
                            copy.ignoreUnmatchedConfirmBody,
                            orphanBatchStats.orphanSellCount,
                            formatCents(orphanBatchStats.orphanSellTotalCents),
                          ),
                          [
                            { text: t(copy.cancel), style: 'cancel' },
                            {
                              text: t(copy.confirmIgnore),
                              style: 'destructive',
                              onPress: () => {
                                const count = batchDismissOrphanSells();
                                Alert.alert(
                                  t(copy.ignoredOrders),
                                  count > 0
                                    ? t(copy.ignoredCount, count)
                                    : t(copy.noneIgnored),
                                );
                              },
                            },
                          ],
                        );
                      }}
                    >
                      <Text style={[styles.linkAction, { color: COLORS.red }]}>{t(copy.ignoreUnmatched)}</Text>
                    </Pressable>
                    <Pressable
                      onPress={() => {
                        if (orphanBatchStats.archivableOrphanCount === 0) {
                          Alert.alert(t(copy.archiveComplete), t(copy.archiveCount, 0));
                          return;
                        }
                        Alert.alert(
                          t(copy.archiveUnmatchedTitle),
                          t(
                            copy.archiveUnmatchedConfirmBody,
                            orphanBatchStats.archivableOrphanCount,
                            formatCents(orphanBatchStats.archivableOrphanTotalCents),
                          ),
                          [
                            { text: t(copy.cancel), style: 'cancel' },
                            {
                              text: t(copy.confirmArchive),
                              onPress: () => {
                                const count = batchArchiveOrphanPending();
                                Alert.alert(t(copy.archiveComplete), t(copy.archiveCount, count));
                              },
                            },
                          ],
                        );
                      }}
                    >
                      <Text style={styles.linkAction}>{t(copy.archiveUnmatched)}</Text>
                    </Pressable>
                  </>
                )}
              </View>
            </View>

            <View
              style={styles.card}
              onLayout={(e) =>
                setPendingListOriginY(e.nativeEvent.layout.y)
              }
            >
              {visiblePendingOrders.map((order, idx) => {
                const key = pendingKeyOf(order);
                const checked = selectedPendingKeys.has(key);
                return (
                  <View
                    key={`${order.orderType}-${order.orderId}`}
                    onLayout={(e) =>
                      registerPendingRowLayout(
                        idx,
                        e.nativeEvent.layout.y,
                        e.nativeEvent.layout.height,
                      )
                    }
                  >
                    {idx > 0 ? <View style={styles.divider} /> : null}
                    <Pressable
                      style={[
                        styles.platformRow,
                        pendingSelectMode && checked && { backgroundColor: COLORS.accentSoft },
                      ]}
                      delayLongPress={260}
                      onLongPress={() =>
                        startPendingDragAtIndex(idx, pendingSelectMode)
                      }
                      onPress={() =>
                        pendingSelectMode
                          ? togglePendingKey(key)
                          : setResolvingOrder(order)
                      }
                    >
                      {pendingSelectMode ? (
                        <Ionicons
                          name={checked ? 'checkmark-circle' : 'ellipse-outline'}
                          size={19}
                          color={checked ? COLORS.accent : COLORS.textMuted}
                        />
                      ) : null}
                      <View style={{ flex: 1 }}>
                        <Text style={styles.platformName} numberOfLines={1}>
                          {t(order.summaryText)}
                        </Text>
                        <Text style={styles.platformSub}>
                          {t(PLATFORM_META[order.platform].short)} ·{' '}
                          {order.orderType === 'RENTAL' ? t(copy.rental) : t(copy.trade)} ·{' '}
                          {formatCents(order.amountCents)} ·{' '}
                          {formatShortDate(order.eventTime)}
                          {order.candidateAssets.length === 0
                            ? t(copy.noCandidateTag)
                            : ''}
                        </Text>
                      </View>
                      {pendingSelectMode ? null : (
                        <>
                          <Text style={styles.bindHint}>{t(copy.reviewMatch)}</Text>
                          <Ionicons
                            name="chevron-forward"
                            size={15}
                            color={COLORS.textMuted}
                          />
                        </>
                      )}
                    </Pressable>
                  </View>
                );
              })}
              {pendingConfirmOrders.length > 12 ? (
                <Pressable
                  style={styles.expandQueueBtn}
                  onPress={() => setPendingQueueExpanded((v) => !v)}
                >
                  <Text style={styles.expandQueueText}>
                    {pendingQueueExpanded
                      ? t(copy.collapseList)
                      : t(
                          copy.expandRemaining,
                          pendingConfirmOrders.length - 12,
                          pendingConfirmOrders.length,
                        )}
                  </Text>
                  <Ionicons
                    name={pendingQueueExpanded ? 'chevron-up' : 'chevron-down'}
                    size={15}
                    color={COLORS.accent}
                  />
                </Pressable>
              ) : null}
            </View>
          </>
        ) : null}

      </ScrollView>
      </View>

      {/* Wallet Calibration Modal */}
      <WalletCalibrationModal
        editingPlatform={editingPlatform}
        editingSubAccount={editingSubAccount}
        onClose={() => {
          setEditingPlatform(null);
          setEditingSubAccount(null);
        }}
        availInput={availInput}
        onChangeAvail={setAvailInput}
        onSave={handleSaveWallet}
      />

      {/* Add Platform Account Modal */}
      <AddPlatformAccountModal
        addingSubPlatform={addingSubPlatform}
        onClose={() => setAddingSubPlatform(null)}
        newSubLabel={newSubLabel}
        onChangeLabel={setNewSubLabel}
        onConfirm={() => {
          if (!addingSubPlatform) return;
          try {
            addSubAccount(addingSubPlatform, newSubLabel);
            setAddingSubPlatform(null);
          } catch (err) {
            Alert.alert(
              t(copy.addFailed),
              localizeErrorMessage(language, err),
            );
          }
        }}
      />

      {/* Rename Platform Account Modal */}
      <RenamePlatformAccountModal
        visible={renamingSubAccount !== null}
        onClose={() => setRenamingSubAccount(null)}
        renameSubLabel={renameSubLabel}
        onChangeLabel={setRenameSubLabel}
        onConfirm={() => {
          if (!renamingSubAccount) return;
          try {
            renameSubAccount(renamingSubAccount.id, renameSubLabel);
            setRenamingSubAccount(null);
          } catch (err) {
            Alert.alert(
              t(copy.renameFailed),
              localizeErrorMessage(language, err),
            );
          }
        }}
      />

      {/* Pending Fuzzy Match Resolution Modal */}
      <PendingMatchPickerModal
        resolvingOrder={resolvingOrder}
        onClose={() => setResolvingOrder(null)}
        candidateAssets={candidateAssets}
        dictionaryMap={dictionaryMap}
        rentalsByAsset={rentalsByAsset}
        onBindAsset={(assetId) => {
          if (!resolvingOrder) return;
          try {
            confirmPendingMatch(resolvingOrder.orderType, resolvingOrder.orderId, assetId);
            setResolvingOrder(null);
          } catch {
            Alert.alert(t(copy.bindingFailed));
          }
        }}
        onCreateAndConfirm={() => {
          if (!resolvingOrder) return;
          try {
            createAndConfirmPendingMatch(resolvingOrder.orderType, resolvingOrder.orderId);
            setResolvingOrder(null);
          } catch {
            Alert.alert(t(copy.bindingFailed));
          }
        }}
        onDismiss={() => {
          if (!resolvingOrder) return;
          dismissPendingMatch(resolvingOrder.orderType, resolvingOrder.orderId);
          setResolvingOrder(null);
        }}
      />
    </View>
  );
}

const createStyles = (COLORS: ThemeColors) => StyleSheet.create({
  container: { flex: 1, backgroundColor: COLORS.bg },
  scroll: { flex: 1 },
  content: { padding: SPACING.lg, gap: SPACING.md, paddingBottom: 40 },
  quickRow: { flexDirection: 'row', gap: SPACING.sm },
  quickBtn: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'column',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: RADIUS.md,
    paddingHorizontal: 10,
    paddingVertical: 12,
  },
  quickBtnIcon: {
    width: 32,
    height: 32,
    borderRadius: 10,
    backgroundColor: COLORS.surfaceElevated,
    alignItems: 'center',
    justifyContent: 'center',
  },
  quickBtnTitle: {
    color: COLORS.textPrimary,
    fontSize: 12.5,
    fontWeight: '600',
    textAlign: 'center',
  },
  historyBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: RADIUS.md,
    paddingVertical: 10,
  },
  historyBtnText: {
    color: COLORS.textSecondary,
    fontSize: 12.5,
    fontWeight: '600',
  },
  historyCard: {
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: RADIUS.md,
    paddingHorizontal: SPACING.md,
    paddingVertical: 10,
    gap: 6,
  },
  historyRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  historyText: {
    flex: 1,
    color: COLORS.textSecondary,
    fontSize: 11.5,
    fontVariant: ['tabular-nums'],
  },
  historyStopText: {
    color: COLORS.amber,
    fontSize: 11.5,
    fontWeight: '600',
  },
  historyTrack: {
    height: 4,
    borderRadius: 2,
    backgroundColor: COLORS.bg,
    overflow: 'hidden',
  },
  historyFill: {
    height: '100%',
    borderRadius: 2,
    backgroundColor: COLORS.accent,
  },
  statusHint: {
    color: COLORS.textMuted,
    fontSize: 11,
    lineHeight: 16,
    marginHorizontal: 2,
  },
  sectionLabel: {
    color: COLORS.textMuted,
    fontSize: 12,
    fontWeight: '600',
    marginTop: 4,
    marginLeft: 2,
  },
  card: {
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    borderColor: COLORS.border,
    overflow: 'hidden',
  },
  divider: {
    height: 1,
    backgroundColor: COLORS.border,
    marginHorizontal: SPACING.lg,
  },
  platformRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: SPACING.lg,
    paddingVertical: 13,
  },
  importEntryRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: SPACING.lg,
    paddingVertical: 14,
  },
  importEntryIcon: {
    width: 38,
    height: 38,
    borderRadius: 11,
    backgroundColor: COLORS.accentSoft,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  importEntryBody: {
    flex: 1,
    minWidth: 0,
  },
  platformDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  platformName: {
    color: COLORS.textPrimary,
    fontSize: 14,
    fontWeight: '600',
  },
  platformSub: {
    color: COLORS.textMuted,
    fontSize: 11,
    marginTop: 2,
  },
  solidPill: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: RADIUS.sm,
    backgroundColor: COLORS.accent,
  },
  solidPillText: {
    color: COLORS.accentText,
    fontSize: 12,
    fontWeight: '700',
  },
  addAccountBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: RADIUS.sm,
    borderWidth: 1,
    borderColor: COLORS.border,
    backgroundColor: COLORS.surfaceElevated,
  },
  addAccountText: {
    color: COLORS.textPrimary,
    fontSize: 12,
    fontWeight: '600',
  },
  subListWrap: {
    paddingHorizontal: SPACING.md,
    paddingBottom: SPACING.md,
    gap: 6,
  },
  subAccountRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: COLORS.surfaceSoft,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: RADIUS.sm,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  subAccountRowPressed: {
    backgroundColor: COLORS.surfaceElevated,
  },
  subNameLine: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  subAccountName: {
    color: COLORS.textPrimary,
    fontSize: 13,
    fontWeight: '600',
  },
  subAccountMeta: {
    color: COLORS.textMuted,
    fontSize: 11,
    marginTop: 2,
    fontVariant: ['tabular-nums'],
  },
  queueHeaderRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    columnGap: 8,
    rowGap: 6,
    marginTop: 4,
  },
  queueTitleToggle: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    flexShrink: 1,
  },
  queueActions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    columnGap: 12,
    rowGap: 4,
  },
  linkAction: {
    color: COLORS.textPrimary,
    fontSize: 12,
    fontWeight: '600',
  },
  bindHint: {
    color: COLORS.textPrimary,
    fontSize: 12,
    fontWeight: '600',
  },
  expandQueueBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 11,
    borderTopWidth: 1,
    borderTopColor: COLORS.border,
  },
  expandQueueText: {
    color: COLORS.accent,
    fontSize: 12,
    fontWeight: '600',
  },
});
