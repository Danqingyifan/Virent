import React, {
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  Alert,
  FlatList,
  type FlatListProps,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useDragMultiSelect } from '@/hooks/useDragMultiSelect';
import { useFocusedBackHandler } from '@/hooks/useFocusedBackHandler';
import { useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { usePortfolioStore } from '@/stores/usePortfolioStore';
import {
  buildAssetPositionGroups,
  HoldingSortKey,
} from '@/engine/finance';
import {
  AssetCard,
  AssetGridCard,
  type AssetCardMetricMode,
} from '@/components/AssetCard';
import { ManualRentalModal } from '@/components/ManualRentalModal';
import { MinimalDropdown } from '@/components/MinimalDropdown';
import { BatchPurposeModal } from '@/components/assets/BatchPurposeModal';
import { BatchStatusModal } from '@/components/assets/BatchStatusModal';
import { PositionDrilldownModal } from '@/components/assets/PositionDrilldownModal';
import { useTheme, useThemedStyles } from '@/theme/ThemeProvider';
import {
  RADIUS,
  SPACING,
  type ThemeColors,
} from '@/theme/tokens';
import { holdingsMessages as copy } from '@/i18n/messages/holdings';
import { useTranslation } from '@/i18n/useTranslation';
import { itemDisplayName } from '@/i18n/itemName';
import {
  type AssetComputedMetrics,
  type AssetHoldingPurpose,
  type AssetPositionMetrics,
  type AssetPurposeChoice,
  type HoldingCategoryKey,
  type ItemDictionaryRecord,
  classifyHoldingCategory,
  getAssetHoldingPurpose,
  matchesHoldingCategory,
} from '@/types/domain';

type FilterKey = 'ALL_ACTIVE' | 'RENTING' | 'COOLDOWN' | 'AVAILABLE' | 'SETTLED';
type PurposeFilterKey = 'ALL' | AssetHoldingPurpose;
type SortKey = HoldingSortKey;
type DisplayFormatKey =
  | 'STACKED_GRID'
  | 'STACKED_LIST'
  | 'SINGLE_GRID'
  | 'SINGLE_LIST';

interface HoldingsRowItem {
  key: string;
  rowIndex: number;
  leftIndex: number;
  left: AssetPositionMetrics;
  rightIndex?: number;
  right?: AssetPositionMetrics;
}

interface HoldingsGridRowProps {
  leftIndex: number;
  left: AssetPositionMetrics;
  leftDict?: ItemDictionaryRecord;
  leftMetrics: AssetComputedMetrics;
  hasLeftLiveQuote: boolean;
  leftSelected: boolean;
  rightIndex?: number;
  right?: AssetPositionMetrics;
  rightDict?: ItemDictionaryRecord;
  rightMetrics?: AssetComputedMetrics;
  hasRightLiveQuote: boolean;
  rightSelected: boolean;
  nowSec: number;
  selectionMode: boolean;
  aprMode: AssetCardMetricMode;
  onPressIndex: (index: number) => void;
  onLongPressIndex: (index: number) => void;
}

const HoldingsGridRow = React.memo(function HoldingsGridRow({
  leftIndex,
  left,
  leftDict,
  leftMetrics,
  hasLeftLiveQuote,
  leftSelected,
  rightIndex,
  right,
  rightDict,
  rightMetrics,
  hasRightLiveQuote,
  rightSelected,
  nowSec,
  selectionMode,
  aprMode,
  onPressIndex,
  onLongPressIndex,
}: HoldingsGridRowProps) {
  const styles = useThemedStyles(createStyles);
  return (
    <View style={styles.gridRow}>
      <AssetGridCard
        asset={left.representative}
        dict={leftDict}
        metrics={leftMetrics}
        hasLiveQuote={hasLeftLiveQuote}
        position={left}
        nowSec={nowSec}
        selectionMode={selectionMode}
        selected={leftSelected}
        aprMode={aprMode}
        itemIndex={leftIndex}
        onPressIndex={onPressIndex}
        onLongPressIndex={onLongPressIndex}
      />
      {right && rightMetrics && rightIndex !== undefined ? (
        <AssetGridCard
          asset={right.representative}
          dict={rightDict}
          metrics={rightMetrics}
          hasLiveQuote={hasRightLiveQuote}
          position={right}
          nowSec={nowSec}
          selectionMode={selectionMode}
          selected={rightSelected}
          aprMode={aprMode}
          itemIndex={rightIndex}
          onPressIndex={onPressIndex}
          onLongPressIndex={onLongPressIndex}
        />
      ) : (
        <View style={styles.gridSpacer} />
      )}
    </View>
  );
});

interface HoldingsListRowProps {
  index: number;
  group: AssetPositionMetrics;
  dict?: ItemDictionaryRecord;
  metrics: AssetComputedMetrics;
  hasLiveQuote: boolean;
  selected: boolean;
  nowSec: number;
  selectionMode: boolean;
  aprMode: AssetCardMetricMode;
  onPressIndex: (index: number) => void;
  onLongPressIndex: (index: number) => void;
}

const HoldingsListRow = React.memo(function HoldingsListRow({
  index,
  group,
  dict,
  metrics,
  hasLiveQuote,
  selected,
  nowSec,
  selectionMode,
  aprMode,
  onPressIndex,
  onLongPressIndex,
}: HoldingsListRowProps) {
  return (
    <AssetCard
      asset={group.representative}
      dict={dict}
      metrics={metrics}
      hasLiveQuote={hasLiveQuote}
      position={group}
      nowSec={nowSec}
      selectionMode={selectionMode}
      selected={selected}
      aprMode={aprMode}
      itemIndex={index}
      onPressIndex={onPressIndex}
      onLongPressIndex={onLongPressIndex}
    />
  );
});

export default function AssetsScreen() {
  const { language, t } = useTranslation();
  const { colors: COLORS } = useTheme();
  const styles = useThemedStyles(createStyles);
  const router = useRouter();
  const assets = usePortfolioStore((s) => s.assets);
  const dictionaryMap = usePortfolioStore((s) => s.dictionaryMap);
  const prices = usePortfolioStore((s) => s.prices);
  const summary = usePortfolioStore((s) => s.summary);
  const lastRefreshedAt = usePortfolioStore((s) => s.lastRefreshedAt);
  const removeAsset = usePortfolioStore((s) => s.removeAsset);
  const batchRemoveAssets = usePortfolioStore((s) => s.batchRemoveAssets);
  const batchUpdateAssetsStatus = usePortfolioStore((s) => s.batchUpdateAssetsStatus);
  const batchUpdateAssetsPurpose = usePortfolioStore((s) => s.batchUpdateAssetsPurpose);
  const batchSettleAssetsZero = usePortfolioStore((s) => s.batchSettleAssetsZero);

  const [filter, setFilter] = useState<FilterKey>('ALL_ACTIVE');
  const [purposeFilter, setPurposeFilter] = useState<PurposeFilterKey>('ALL');
  const [categoryFilter, setCategoryFilter] = useState<HoldingCategoryKey>('ALL');
  const [sortBy, setSortBy] = useState<SortKey>('VALUE');
  const aprMode: AssetCardMetricMode =
    sortBy === 'APR' || sortBy === 'PAYBACK'
      ? 'RENTAL'
      : sortBy === 'COMPREHENSIVE_APR'
        ? 'COMPREHENSIVE'
        : 'ROI';
  const [searchQuery, setSearchQuery] = useState('');
  const [viewMode, setViewMode] = useState<'GRID' | 'LIST'>('GRID');
  const [stackSameItems, setStackSameItems] = useState(true);
  const [inspectingPositionKey, setInspectingPositionKey] = useState<string | null>(
    null,
  );
  const [showAddModal, setShowAddModal] = useState(false);
  const [selectionMode, setSelectionMode] = useState(false);
  const [selectedAssetIds, setSelectedAssetIds] = useState<Set<string>>(
    () => new Set(),
  );
  const [batchStatusModalOpen, setBatchStatusModalOpen] = useState(false);
  const [batchPurposeModalOpen, setBatchPurposeModalOpen] = useState(false);
  const [batchStatusValue, setBatchStatusValue] = useState<
    'IN_INVENTORY' | 'LISTED' | 'COOLDOWN'
  >('IN_INVENTORY');
  const [batchCooldownDays, setBatchCooldownDays] = useState('8');

  const statusFilteredAssets = useMemo(() => {
    return assets.filter((a) => {
      if (filter === 'ALL_ACTIVE') {
        return a.status !== 'SETTLED';
      }
      if (filter === 'RENTING') {
        return a.status === 'RENTING';
      }
      if (filter === 'COOLDOWN') {
        return a.status === 'COOLDOWN';
      }
      if (filter === 'AVAILABLE') {
        return a.status === 'IN_INVENTORY' || a.status === 'LISTED';
      }
      return a.status === 'SETTLED';
    });
  }, [assets, filter]);

  const categoryCounts = useMemo(() => {
    const counts: Record<HoldingCategoryKey, number> = {
      ALL: statusFilteredAssets.length,
      SKIN_GEAR: 0,
      KNIFE_GLOVES: 0,
      GUNS: 0,
      STICKER_CHARM: 0,
      CASE_CAPSULE: 0,
      OTHER: 0,
    };
    for (const a of statusFilteredAssets) {
      const cat = classifyHoldingCategory(dictionaryMap[a.canonicalId]);
      counts[cat] += 1;
      if (cat === 'KNIFE_GLOVES' || cat === 'GUNS') {
        counts.SKIN_GEAR += 1;
      }
    }
    return counts;
  }, [dictionaryMap, statusFilteredAssets]);

  const purposeCounts = useMemo(() => {
    let rental = 0;
    let appreciation = 0;
    for (const a of statusFilteredAssets) {
      if (getAssetHoldingPurpose(a) === 'APPRECIATION') {
        appreciation += 1;
      } else {
        rental += 1;
      }
    }
    return {
      ALL: statusFilteredAssets.length,
      RENTAL: rental,
      APPRECIATION: appreciation,
    } satisfies Record<PurposeFilterKey, number>;
  }, [statusFilteredAssets]);

  const deferredSearchQuery = useDeferredValue(searchQuery);

  const displayedAssets = useMemo(() => {
    const q = deferredSearchQuery.trim().toLowerCase();
    return statusFilteredAssets.filter((a) => {
      if (
        purposeFilter !== 'ALL' &&
        getAssetHoldingPurpose(a) !== purposeFilter
      ) {
        return false;
      }
      const dict = dictionaryMap[a.canonicalId];
      if (!matchesHoldingCategory(categoryFilter, dict)) return false;

      if (!q) return true;
      const displayName = itemDisplayName(language, dict, a.canonicalId);
      return (
        displayName.toLowerCase().includes(q) ||
        (dict?.cnName ?? '').toLowerCase().includes(q) ||
        (dict?.marketHashName ?? '').toLowerCase().includes(q) ||
        (a.notes ?? '').toLowerCase().includes(q) ||
        (a.phaseTag ?? '').toLowerCase().includes(q) ||
        (a.paintWearRaw ?? '').toLowerCase().includes(q) ||
        (a.currentSteamAssetId ?? '').toLowerCase().includes(q)
      );
    });
  }, [
    categoryFilter,
    deferredSearchQuery,
    dictionaryMap,
    language,
    purposeFilter,
    statusFilteredAssets,
  ]);

  const displayedGroups = useMemo(() => {
    if (!summary) return [];
    return buildAssetPositionGroups({
      displayedAssets,
      allAssets: assets,
      metricsByAssetId: summary.metricsByAssetId,
      dictionaryMap,
      stackByPosition: stackSameItems,
      sortBy,
    });
  }, [assets, dictionaryMap, displayedAssets, sortBy, stackSameItems, summary]);

  const inspectingStack = useMemo(
    () =>
      inspectingPositionKey
        ? (displayedGroups.find((g) => g.key === inspectingPositionKey) ?? null)
        : null,
    [displayedGroups, inspectingPositionKey],
  );

  const statusCounts = useMemo(() => {
    let allActive = 0;
    let renting = 0;
    let cooldown = 0;
    let available = 0;
    let settled = 0;
    for (const a of assets) {
      if (a.status === 'SETTLED') {
        settled += 1;
      } else {
        allActive += 1;
        if (a.status === 'RENTING') renting += 1;
        else if (a.status === 'COOLDOWN') cooldown += 1;
        else available += 1;
      }
    }
    return {
      ALL_ACTIVE: allActive,
      RENTING: renting,
      COOLDOWN: cooldown,
      AVAILABLE: available,
      SETTLED: settled,
    } satisfies Record<FilterKey, number>;
  }, [assets]);

  const filterOptions = useMemo(
    () => [
      { value: 'ALL_ACTIVE' as const, label: t(copy.allActive), badge: String(statusCounts.ALL_ACTIVE) },
      { value: 'RENTING' as const, label: t(copy.renting), badge: String(statusCounts.RENTING) },
      { value: 'COOLDOWN' as const, label: t(copy.coolingDown), badge: String(statusCounts.COOLDOWN) },
      { value: 'AVAILABLE' as const, label: t(copy.available), badge: String(statusCounts.AVAILABLE) },
      { value: 'SETTLED' as const, label: t(copy.settled), badge: String(statusCounts.SETTLED) },
    ],
    [statusCounts, t],
  );

  const sortOptions = useMemo(
    () => [
      { value: 'VALUE' as const, label: t(copy.marketValue) },
      { value: 'ROI' as const, label: t(copy.roi) },
      { value: 'COMPREHENSIVE_APR' as const, label: t(copy.comprehensiveApr) },
      { value: 'APR' as const, label: t(copy.rentalApr) },
      { value: 'PAYBACK' as const, label: t(copy.payback) },
    ],
    [t],
  );

  const displayFormat: DisplayFormatKey = stackSameItems
    ? viewMode === 'GRID'
      ? 'STACKED_GRID'
      : 'STACKED_LIST'
    : viewMode === 'GRID'
      ? 'SINGLE_GRID'
      : 'SINGLE_LIST';

  const categoryOptions = useMemo(
    () => [
      { value: 'ALL' as const, label: t(copy.catAll), badge: String(categoryCounts.ALL) },
      {
        value: 'SKIN_GEAR' as const,
        label: t(copy.catSkinGear),
        subtitle: t(copy.catSkinGearSub),
        badge: String(categoryCounts.SKIN_GEAR),
      },
      { value: 'KNIFE_GLOVES' as const, label: t(copy.catKnifeGloves), badge: String(categoryCounts.KNIFE_GLOVES) },
      {
        value: 'GUNS' as const,
        label: t(copy.catGuns),
        subtitle: t(copy.catGunsSub),
        badge: String(categoryCounts.GUNS),
      },
      { value: 'STICKER_CHARM' as const, label: t(copy.catStickerCharm), badge: String(categoryCounts.STICKER_CHARM) },
      { value: 'CASE_CAPSULE' as const, label: t(copy.catCaseCapsule), badge: String(categoryCounts.CASE_CAPSULE) },
      {
        value: 'OTHER' as const,
        label: t(copy.catOther),
        subtitle: t(copy.catOtherSub),
        badge: String(categoryCounts.OTHER),
      },
    ],
    [categoryCounts, t],
  );

  const displayFormatOptions = useMemo(
    () => [
      {
        value: 'STACKED_GRID' as const,
        label: t(copy.formatStackedGrid),
        subtitle: t(copy.formatStackedGridSub),
      },
      {
        value: 'STACKED_LIST' as const,
        label: t(copy.formatStackedList),
        subtitle: t(copy.formatStackedListSub),
      },
      {
        value: 'SINGLE_GRID' as const,
        label: t(copy.formatSingleGrid),
        subtitle: t(copy.formatSingleGridSub),
      },
      {
        value: 'SINGLE_LIST' as const,
        label: t(copy.formatSingleList),
        subtitle: t(copy.formatSingleListSub),
      },
    ],
    [t],
  );

  const selectedFormatLabel =
    displayFormat === 'STACKED_GRID'
      ? t(copy.formatStackedGridShort)
      : displayFormat === 'STACKED_LIST'
        ? t(copy.formatStackedListShort)
        : displayFormat === 'SINGLE_GRID'
          ? t(copy.formatSingleGridShort)
          : t(copy.formatSingleListShort);

  const handleDisplayFormatChange = (next: DisplayFormatKey) => {
    setStackSameItems(next === 'STACKED_GRID' || next === 'STACKED_LIST');
    setViewMode(next === 'STACKED_GRID' || next === 'SINGLE_GRID' ? 'GRID' : 'LIST');
  };

  const allVisibleAssetIds = useMemo(
    () => displayedAssets.map((a) => a.id),
    [displayedAssets],
  );
  const visibleAssetIdSet = useMemo(
    () => new Set(allVisibleAssetIds),
    [allVisibleAssetIds],
  );
  const allVisibleSelected =
    allVisibleAssetIds.length > 0 &&
    allVisibleAssetIds.every((id) => selectedAssetIds.has(id));
  const selectedIdsList = useMemo(
    () => Array.from(selectedAssetIds).filter((id) => visibleAssetIdSet.has(id)),
    [selectedAssetIds, visibleAssetIdSet],
  );

  const orderedKeyGroups = useMemo(
    () => displayedGroups.map((g) => g.items.map((i) => i.id)),
    [displayedGroups],
  );
  const {
    isDragging: isDragSelecting,
    bindContainer: bindDragContainer,
    bindScroller: bindDragScroller,
    containerResponderProps: dragContainerResponderProps,
    handleScroll: handleDragScroll,
    handleContentSizeChange: handleDragContentSizeChange,
    registerRowLayout: registerDragRowLayout,
    clearRowLayouts: clearAssetRowLayouts,
    pruneRowLayouts: pruneAssetRowLayouts,
    setListOriginY: setDragListOriginY,
    startDragAtIndex,
    endDrag: endDragSelect,
  } = useDragMultiSelect({
    orderedKeyGroups,
    selectedKeys: selectedAssetIds,
    columns: viewMode === 'GRID' ? 2 : 1,
    onEnterSelectionMode: () => setSelectionMode(true),
    onSelectionChange: setSelectedAssetIds,
  });
  useEffect(() => {
    setDragListOriginY(0);
    clearAssetRowLayouts();
  }, [clearAssetRowLayouts, setDragListOriginY, viewMode]);

  const listRows = useMemo<HoldingsRowItem[]>(() => {
    if (viewMode === 'GRID') {
      const rows: HoldingsRowItem[] = [];
      for (let i = 0; i < displayedGroups.length; i += 2) {
        const left = displayedGroups[i];
        const right = displayedGroups[i + 1];
        rows.push({
          key: left.key,
          rowIndex: i / 2,
          leftIndex: i,
          left,
          rightIndex: right ? i + 1 : undefined,
          right,
        });
      }
      return rows;
    }
    return displayedGroups.map((group, idx) => ({
      key: group.key,
      rowIndex: idx,
      leftIndex: idx,
      left: group,
    }));
  }, [displayedGroups, viewMode]);

  useEffect(() => {
    pruneAssetRowLayouts(listRows.length);
  }, [listRows.length, pruneAssetRowLayouts]);

  const exitSelectionMode = () => {
    endDragSelect();
    setSelectionMode(false);
    setSelectedAssetIds(new Set());
  };

  useFocusedBackHandler(selectionMode, () => {
    exitSelectionMode();
    return true;
  });

  const toggleGroupSelection = useCallback((ids: string[]) => {
    setSelectedAssetIds((prev) => {
      const next = new Set(prev);
      const everySelected = ids.length > 0 && ids.every((id) => next.has(id));
      if (everySelected) {
        for (const id of ids) next.delete(id);
      } else {
        for (const id of ids) next.add(id);
      }
      return next;
    });
  }, []);

  const displayedGroupsRef = useRef(displayedGroups);
  const selectionModeRef = useRef(selectionMode);
  const startDragAtIndexRef = useRef(startDragAtIndex);
  useEffect(() => {
    displayedGroupsRef.current = displayedGroups;
    selectionModeRef.current = selectionMode;
    startDragAtIndexRef.current = startDragAtIndex;
  }, [displayedGroups, selectionMode, startDragAtIndex]);

  const handlePressIndex = useCallback(
    (index: number) => {
      const group = displayedGroupsRef.current[index];
      if (!group) return;
      if (selectionModeRef.current) {
        toggleGroupSelection(group.items.map((i) => i.id));
        return;
      }
      if (group.quantity > 1) {
        setInspectingPositionKey(group.key);
        return;
      }
      router.push(`/asset/${group.representative.id}`);
    },
    [router, toggleGroupSelection],
  );

  const handleLongPressIndex = useCallback((index: number) => {
    startDragAtIndexRef.current(index, selectionModeRef.current);
  }, []);

  const listExtraData = useMemo(
    () => ({ selectedAssetIds, selectionMode, viewMode, lastRefreshedAt, aprMode }),
    [aprMode, lastRefreshedAt, selectedAssetIds, selectionMode, viewMode],
  );

  const renderCell = useCallback(
    (
      props: React.ComponentProps<
        NonNullable<FlatListProps<HoldingsRowItem>['CellRendererComponent']>
      >,
    ) => {
      const { index, onLayout, children, style, ...rest } = props;
      return (
        <View
          {...rest}
          style={style}
          onLayout={(e) => {
            onLayout?.(e);
            registerDragRowLayout(
              index,
              e.nativeEvent.layout.y,
              e.nativeEvent.layout.height,
            );
          }}
        >
          {children}
        </View>
      );
    },
    [registerDragRowLayout],
  );

  const keyExtractor = useCallback((item: HoldingsRowItem) => item.key, []);

  const renderListRow = useCallback(
    ({ item }: { item: HoldingsRowItem }) => {
      const leftMetrics = summary?.metricsByAssetId[item.left.representative.id];
      if (!leftMetrics) return null;
      const leftSelected =
        item.left.items.length > 0 &&
        item.left.items.every((i) => selectedAssetIds.has(i.id));

      if (viewMode === 'GRID') {
        const right = item.right;
        const rightMetrics = right
          ? summary?.metricsByAssetId[right.representative.id]
          : undefined;
        const rightSelected = Boolean(
          right &&
            right.items.length > 0 &&
            right.items.every((i) => selectedAssetIds.has(i.id)),
        );
        return (
          <HoldingsGridRow
            leftIndex={item.leftIndex}
            left={item.left}
            leftDict={dictionaryMap[item.left.representative.canonicalId]}
            leftMetrics={leftMetrics}
            hasLeftLiveQuote={Boolean(prices[item.left.representative.canonicalId])}
            leftSelected={leftSelected}
            rightIndex={item.rightIndex}
            right={right}
            rightDict={
              right ? dictionaryMap[right.representative.canonicalId] : undefined
            }
            rightMetrics={rightMetrics}
            hasRightLiveQuote={Boolean(
              right && prices[right.representative.canonicalId],
            )}
            rightSelected={rightSelected}
            nowSec={lastRefreshedAt}
            selectionMode={selectionMode}
            aprMode={aprMode}
            onPressIndex={handlePressIndex}
            onLongPressIndex={handleLongPressIndex}
          />
        );
      }

      return (
        <HoldingsListRow
          index={item.leftIndex}
          group={item.left}
          dict={dictionaryMap[item.left.representative.canonicalId]}
          metrics={leftMetrics}
          hasLiveQuote={Boolean(prices[item.left.representative.canonicalId])}
          selected={leftSelected}
          nowSec={lastRefreshedAt}
          selectionMode={selectionMode}
          aprMode={aprMode}
          onPressIndex={handlePressIndex}
          onLongPressIndex={handleLongPressIndex}
        />
      );
    },
    [
      aprMode,
      dictionaryMap,
      handleLongPressIndex,
      handlePressIndex,
      lastRefreshedAt,
      prices,
      selectedAssetIds,
      selectionMode,
      summary,
      viewMode,
    ],
  );

  const listEmptyElement = useMemo(
    () => (
      <View style={styles.emptyBox}>
        <Ionicons name="cube-outline" size={32} color={COLORS.textMuted} />
        <Text style={styles.emptyText}>{t(copy.noMatches)}</Text>
      </View>
    ),
    [COLORS, styles, t],
  );

  const handleToggleSelectAll = () => {
    if (allVisibleSelected) {
      setSelectedAssetIds((prev) => {
        const next = new Set(prev);
        for (const id of allVisibleAssetIds) next.delete(id);
        return next;
      });
    } else {
      setSelectedAssetIds((prev) => {
        const next = new Set(prev);
        for (const id of allVisibleAssetIds) next.add(id);
        return next;
      });
    }
  };

  const handleBatchRemove = () => {
    if (selectedIdsList.length === 0) return;
    Alert.alert(
      t(copy.batchRemoveConfirmTitle),
      t(copy.batchRemoveConfirmBody, selectedIdsList.length),
      [
        { text: t(copy.cancel), style: 'cancel' },
        {
          text: t(copy.removeAll),
          style: 'destructive',
          onPress: () => {
            const count = batchRemoveAssets(selectedIdsList);
            exitSelectionMode();
            Alert.alert(
              t(copy.batchRemoveConfirmTitle),
              t(copy.batchRemoveDone, count),
            );
          },
        },
      ],
    );
  };

  const handleBatchWriteOffZero = () => {
    if (selectedIdsList.length === 0) return;
    const activeIds = assets
      .filter((a) => selectedAssetIds.has(a.id) && a.status !== 'SETTLED')
      .map((a) => a.id);
    if (activeIds.length === 0) {
      Alert.alert(t(copy.batchWriteOffTitle), t(copy.batchWriteOffNoneActive));
      return;
    }
    Alert.alert(
      t(copy.batchWriteOffTitle),
      t(copy.batchWriteOffBody, activeIds.length),
      [
        { text: t(copy.cancel), style: 'cancel' },
        {
          text: t(copy.confirmWriteOff),
          style: 'destructive',
          onPress: () => {
            const count = batchSettleAssetsZero(activeIds);
            exitSelectionMode();
            Alert.alert(
              t(copy.batchWriteOffTitle),
              t(copy.batchWriteOffDone, count),
            );
          },
        },
      ],
    );
  };

  const handleApplyBatchStatus = () => {
    if (selectedIdsList.length === 0) return;
    let cooldownUntil: number | null = null;
    if (batchStatusValue === 'COOLDOWN') {
      const days = Number.parseFloat(batchCooldownDays.trim());
      if (!Number.isFinite(days) || days <= 0) {
        Alert.alert(t(copy.invalidInput), t(copy.batchCooldownDaysLabel));
        return;
      }
      cooldownUntil = Math.floor(Date.now() / 1000) + Math.round(days * 86400);
    }
    const count = batchUpdateAssetsStatus({
      assetIds: selectedIdsList,
      status: batchStatusValue,
      cooldownUntil,
    });
    setBatchStatusModalOpen(false);
    exitSelectionMode();
    Alert.alert(t(copy.batchStatus), t(copy.batchStatusDone, count));
  };

  const handleSelectBatchPurpose = (choice: AssetPurposeChoice) => {
    if (selectedIdsList.length === 0) return;
    if (choice === 'PERSONAL') {
      setBatchPurposeModalOpen(false);
      Alert.alert(
        t(copy.personalRemoveTitle),
        t(copy.personalRemoveBody, selectedIdsList.length),
        [
          { text: t(copy.cancel), style: 'cancel' },
          {
            text: t(copy.personalRemoveConfirm),
            style: 'destructive',
            onPress: () => {
              const count = batchRemoveAssets(
                selectedIdsList,
                '自用移出账本',
              );
              exitSelectionMode();
              Alert.alert(
                t(copy.personalRemoveTitle),
                t(copy.personalRemoveDone, count),
              );
            },
          },
        ],
      );
      return;
    }

    const count = batchUpdateAssetsPurpose(selectedIdsList, choice);
    setBatchPurposeModalOpen(false);
    exitSelectionMode();
    Alert.alert(
      t(copy.batchPurpose),
      t(
        copy.batchPurposeDone,
        count,
        choice === 'APPRECIATION'
          ? t(copy.purposeAppreciation)
          : t(copy.purposeRental),
      ),
    );
  };

  return (
    <View style={styles.container}>
      {/* Filter Bar */}
      <View style={styles.controlsWrap}>
        <View style={styles.searchBar}>
          <Ionicons name="search-outline" size={16} color={COLORS.textMuted} />
          <TextInput
            value={searchQuery}
            onChangeText={setSearchQuery}
            placeholder={t(copy.searchHoldingsPlaceholder)}
            placeholderTextColor={COLORS.textMuted}
            style={styles.searchInput}
            returnKeyType="search"
            autoCapitalize="none"
            autoCorrect={false}
          />
          {searchQuery ? (
            <Pressable hitSlop={8} onPress={() => setSearchQuery('')}>
              <Ionicons name="close-circle" size={16} color={COLORS.textMuted} />
            </Pressable>
          ) : null}
        </View>
        <View style={styles.purposePillRow}>
          {(
            [
              { key: 'ALL', label: t(copy.purposeAll), count: purposeCounts.ALL },
              {
                key: 'RENTAL',
                label: t(copy.purposeRental),
                count: purposeCounts.RENTAL,
              },
              {
                key: 'APPRECIATION',
                label: t(copy.purposeAppreciation),
                count: purposeCounts.APPRECIATION,
              },
            ] as const
          ).map((item) => {
            const active = purposeFilter === item.key;
            const isAppreciation = item.key === 'APPRECIATION';
            return (
              <Pressable
                key={item.key}
                onPress={() => setPurposeFilter(item.key)}
                style={[
                  styles.purposePill,
                  active &&
                    (isAppreciation
                      ? styles.purposePillAmberActive
                      : styles.purposePillActive),
                ]}
              >
                <Text
                  style={[
                    styles.purposePillText,
                    active &&
                      (isAppreciation
                        ? styles.purposePillAmberText
                        : styles.purposePillTextActive),
                  ]}
                  numberOfLines={1}
                >
                  {item.label} {item.count}
                </Text>
              </Pressable>
            );
          })}
        </View>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.dropdownRow}
        >
          <MinimalDropdown
            compact
            flex={0}
            title={t(copy.statusFilterTitle)}
            value={filter}
            options={filterOptions}
            onChange={setFilter}
            active={filter !== 'ALL_ACTIVE'}
          />
          <MinimalDropdown
            compact
            flex={0}
            title={t(copy.categoryFilterTitle)}
            value={categoryFilter}
            options={categoryOptions}
            onChange={setCategoryFilter}
            active={categoryFilter !== 'ALL'}
          />
          <MinimalDropdown
            compact
            flex={0}
            title={t(copy.sortRuleTitle)}
            value={sortBy}
            options={sortOptions}
            onChange={setSortBy}
            active={sortBy !== 'VALUE'}
          />
          <MinimalDropdown
            compact
            flex={0}
            title={t(copy.displayFormatTitle)}
            value={displayFormat}
            options={displayFormatOptions}
            displayLabel={selectedFormatLabel}
            onChange={handleDisplayFormatChange}
            active={displayFormat !== 'STACKED_GRID'}
          />
        </ScrollView>
        {selectionMode ? (
          <View style={styles.selectionBar}>
            <Text style={styles.selectionBarText}>
              {t(copy.selectedCount, selectedIdsList.length)}
            </Text>
            <View style={styles.selectionBarActions}>
              <Pressable hitSlop={6} onPress={handleToggleSelectAll}>
                <Text style={styles.selectionLink}>
                  {allVisibleSelected
                    ? t(copy.clearSelection)
                    : t(copy.selectAllCurrent)}
                </Text>
              </Pressable>
              <Pressable hitSlop={6} onPress={exitSelectionMode}>
                <Text style={styles.selectionDone}>{t(copy.exitSelection)}</Text>
              </Pressable>
            </View>
          </View>
        ) : null}
      </View>

      {/* Asset List */}
      <View
        ref={bindDragContainer}
        style={styles.listScroll}
        {...dragContainerResponderProps}
      >
        <FlatList<HoldingsRowItem>
          ref={bindDragScroller}
          style={styles.listScroll}
          contentContainerStyle={
            selectionMode ? styles.listContentSelecting : styles.listContent
          }
          data={listRows}
          extraData={listExtraData}
          keyExtractor={keyExtractor}
          renderItem={renderListRow}
          CellRendererComponent={renderCell}
          ListEmptyComponent={listEmptyElement}
          scrollEnabled={!isDragSelecting}
          scrollEventThrottle={16}
          onScroll={handleDragScroll}
          onContentSizeChange={handleDragContentSizeChange}
          initialNumToRender={8}
          maxToRenderPerBatch={6}
          updateCellsBatchingPeriod={16}
          windowSize={7}
          removeClippedSubviews={Platform.OS === 'android'}
          keyboardShouldPersistTaps="handled"
        />
      </View>

      {/* Floating Add Button / Batch Action Bar */}
      {selectionMode ? (
        <View style={styles.batchBar}>
          <Pressable
            disabled={selectedIdsList.length === 0}
            style={[
              styles.batchBtn,
              selectedIdsList.length === 0 && styles.batchBtnDisabled,
            ]}
            onPress={() => setBatchPurposeModalOpen(true)}
          >
            <Ionicons name="pricetag-outline" size={16} color={COLORS.amber} />
            <Text style={[styles.batchBtnText, { color: COLORS.amber }]} numberOfLines={1}>
              {t(copy.batchPurpose)}
            </Text>
          </Pressable>
          <Pressable
            disabled={selectedIdsList.length === 0}
            style={[
              styles.batchBtn,
              selectedIdsList.length === 0 && styles.batchBtnDisabled,
            ]}
            onPress={() => setBatchStatusModalOpen(true)}
          >
            <Ionicons name="swap-horizontal-outline" size={16} color={COLORS.textPrimary} />
            <Text style={styles.batchBtnText} numberOfLines={1}>
              {t(copy.batchStatus)}
            </Text>
          </Pressable>
          <Pressable
            disabled={selectedIdsList.length === 0}
            style={[
              styles.batchBtn,
              selectedIdsList.length === 0 && styles.batchBtnDisabled,
            ]}
            onPress={handleBatchWriteOffZero}
          >
            <Ionicons name="checkmark-done-outline" size={16} color={COLORS.textSecondary} />
            <Text style={[styles.batchBtnText, { color: COLORS.textSecondary }]} numberOfLines={1}>
              {t(copy.batchWriteOffZero)}
            </Text>
          </Pressable>
          <Pressable
            disabled={selectedIdsList.length === 0}
            style={[
              styles.batchBtn,
              styles.batchBtnDanger,
              selectedIdsList.length === 0 && styles.batchBtnDisabled,
            ]}
            onPress={handleBatchRemove}
          >
            <Ionicons name="trash-outline" size={16} color={COLORS.red} />
            <Text style={[styles.batchBtnText, { color: COLORS.red }]} numberOfLines={1}>
              {t(copy.batchRemove)}
            </Text>
          </Pressable>
        </View>
      ) : (
        <Pressable style={styles.fab} onPress={() => setShowAddModal(true)}>
          <Ionicons name="add" size={22} color={COLORS.accentText} />
          <Text style={styles.fabLabel}>{t(copy.addItem)}</Text>
        </Pressable>
      )}

      {/* Batch Purpose Modal */}
      {batchPurposeModalOpen ? (
        <BatchPurposeModal
          visible={batchPurposeModalOpen}
          onClose={() => setBatchPurposeModalOpen(false)}
          selectedCount={selectedIdsList.length}
          onSelect={handleSelectBatchPurpose}
        />
      ) : null}

      {/* Batch Status Modal */}
      {batchStatusModalOpen ? (
        <BatchStatusModal
          visible={batchStatusModalOpen}
          onClose={() => setBatchStatusModalOpen(false)}
          selectedCount={selectedIdsList.length}
          batchStatusValue={batchStatusValue}
          onChangeStatus={setBatchStatusValue}
          batchCooldownDays={batchCooldownDays}
          onChangeCooldownDays={setBatchCooldownDays}
          onApply={handleApplyBatchStatus}
        />
      ) : null}

      {/* Stock-Style Position Drill-Down Modal */}
      {inspectingStack ? (
        <PositionDrilldownModal
          inspectingStack={inspectingStack}
          onClose={() => setInspectingPositionKey(null)}
          dictionaryMap={dictionaryMap}
          metricsByAssetId={summary?.metricsByAssetId}
          onOpenAsset={(assetId) => router.push(`/asset/${assetId}`)}
          onRemoveAsset={removeAsset}
        />
      ) : null}

      {/* Manual Order / Asset Creation Modal (unified 3-in-1) */}
      {showAddModal ? (
        <ManualRentalModal
          visible={showAddModal}
          onClose={() => setShowAddModal(false)}
          defaultOrderKind="BUY"
        />
      ) : null}
    </View>
  );
}

const createStyles = (COLORS: ThemeColors, isDark: boolean) =>
  StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: COLORS.bg,
  },
  controlsWrap: {
    paddingTop: SPACING.md,
    paddingBottom: SPACING.sm,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.border,
  },
  searchBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginHorizontal: SPACING.lg,
    marginBottom: SPACING.sm,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: RADIUS.md,
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  searchInput: {
    flex: 1,
    color: COLORS.textPrimary,
    fontSize: 13,
    paddingVertical: 0,
  },
  purposePillRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginHorizontal: SPACING.lg,
    marginBottom: SPACING.sm,
  },
  purposePill: {
    flex: 1,
    paddingVertical: 6,
    borderRadius: RADIUS.pill,
    borderWidth: 1,
    borderColor: COLORS.border,
    backgroundColor: COLORS.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  purposePillActive: {
    borderColor: COLORS.borderActive,
    backgroundColor: COLORS.accentSoft,
  },
  purposePillAmberActive: {
    borderColor: 'rgba(245, 158, 11, 0.45)',
    backgroundColor: COLORS.amberSoft,
  },
  purposePillText: {
    color: COLORS.textSecondary,
    fontSize: 12,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  purposePillTextActive: {
    color: COLORS.textPrimary,
    fontWeight: '700',
  },
  purposePillAmberText: {
    color: COLORS.amber,
    fontWeight: '700',
  },
  dropdownRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: SPACING.lg,
  },
  listScroll: {
    flex: 1,
  },
  listContent: {
    padding: SPACING.lg,
    paddingBottom: 90,
  },
  listContentSelecting: {
    padding: SPACING.lg,
    paddingBottom: 116,
  },
  emptyBox: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 60,
    gap: 8,
  },
  emptyText: {
    color: COLORS.textMuted,
    fontSize: 13,
  },
  fab: {
    position: 'absolute',
    right: SPACING.lg,
    bottom: SPACING.lg,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: COLORS.accent,
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderRadius: RADIUS.pill,
    elevation: 4,
  },
  fabLabel: {
    color: COLORS.accentText,
    fontSize: 14,
    fontWeight: '700',
  },
  layoutToggleBtn: {
    marginLeft: 'auto',
    padding: 5,
    borderRadius: RADIUS.sm,
    backgroundColor: COLORS.surfaceElevated,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  gridRow: {
    flexDirection: 'row',
    gap: SPACING.sm,
    marginBottom: SPACING.sm,
  },
  gridSpacer: {
    flex: 1,
  },
  selectionBar: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    columnGap: 10,
    rowGap: 6,
    marginHorizontal: SPACING.lg,
    marginTop: SPACING.sm,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: RADIUS.sm,
    backgroundColor: COLORS.accentSoft,
    borderWidth: 1,
    borderColor: COLORS.accent,
  },
  selectionBarText: {
    color: COLORS.accent,
    fontSize: 12,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  selectionBarActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
  },
  selectionLink: {
    color: COLORS.textPrimary,
    fontSize: 12,
    fontWeight: '600',
  },
  selectionDone: {
    color: COLORS.accent,
    fontSize: 12,
    fontWeight: '700',
  },
  batchBar: {
    position: 'absolute',
    left: SPACING.lg,
    right: SPACING.lg,
    bottom: SPACING.lg,
    flexDirection: 'row',
    gap: 6,
    padding: 8,
    borderRadius: RADIUS.lg,
    backgroundColor: isDark ? COLORS.surfaceElevated : COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.borderActive,
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: isDark ? 0.45 : 0.14,
    shadowRadius: 12,
    elevation: 10,
  },
  batchBtn: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'column',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 3,
    paddingHorizontal: 4,
    paddingVertical: 8,
    borderRadius: RADIUS.md,
    backgroundColor: COLORS.surfaceSoft,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  batchBtnDanger: {
    backgroundColor: COLORS.redSoft,
    borderColor: isDark
      ? 'rgba(239, 68, 68, 0.35)'
      : 'rgba(220, 38, 38, 0.30)',
  },
  batchBtnDisabled: {
    opacity: 0.4,
  },
  batchBtnText: {
    color: COLORS.textPrimary,
    fontSize: 11,
    fontWeight: '700',
    textAlign: 'center',
  },
});
