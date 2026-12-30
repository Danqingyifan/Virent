import React, { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { Ionicons } from '@expo/vector-icons';
import { Link, router } from 'expo-router';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  type LayoutChangeEvent,
  Platform,
  Pressable,
  ScrollView,
  type StyleProp,
  StyleSheet,
  Text,
  TextInput,
  View,
  type ViewStyle,
} from 'react-native';
import { useDragMultiSelect } from '@/hooks/useDragMultiSelect';
import { useFocusedBackHandler } from '@/hooks/useFocusedBackHandler';
import {
  formatCents,
  getC5SubleaseRewardRate,
} from '@/engine/finance';
import { groupTradeOrders, type TradeOrderGroup } from '@/engine/orderGrouping';
import { ManualRentalModal } from '@/components/ManualRentalModal';
import { MinimalDropdown } from '@/components/MinimalDropdown';
import {
  BatchOrderDetailModal,
  BatchRentalFeeModal,
  BatchSellFeeModal,
  DateRangeFilterModal,
} from '@/components/orders/OrderBatchModals';
import { itemDisplayName } from '@/i18n/itemName';
import type { AppLanguage, Message, Translate } from '@/i18n/language';
import { orderMessages as copy } from '@/i18n/messages/orders';
import { holdingsMessages as categoryCopy } from '@/i18n/messages/holdings';
import { useTranslation } from '@/i18n/useTranslation';
import { usePortfolioStore } from '@/stores/usePortfolioStore';
import { useTheme, useThemedStyles } from '@/theme/ThemeProvider';
import { formatShortDate, PLATFORM_META, RADIUS, SPACING, type ThemeColors } from '@/theme/tokens';
import { parseDateBoundarySec } from '@/utils/dateInput';
import {
  type AssetRecord,
  type HoldingCategoryKey,
  matchesHoldingCategory,
  type PlatformCode,
  type RentalOrderRecord,
  type TradeOrderRecord,
} from '@/types/domain';

const CATEGORIES = ['BUY', 'SELL', 'RENTAL'] as const;
const PLATFORM_FILTERS: ('ALL' | PlatformCode)[] = [
  'ALL',
  'BUFF',
  'UUYP',
  'C5',
  'ECO',
  'OFFLINE',
];
type OrderCategory = (typeof CATEGORIES)[number];
type DisplayRow = TradeOrderGroup | RentalOrderRecord;

function isTradeGroup(row: DisplayRow): row is TradeOrderGroup {
  return 'batchOrderNo' in row;
}

function formatYmd(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function formatFeePctSuffix(grossCents: number, feeCents: number): string {
  if (grossCents <= 0 || feeCents <= 0) return '';
  return ` (${Number(((feeCents / grossCents) * 100).toFixed(1))}%)`;
}

interface RentalOrderCardProps {
  order: RentalOrderRecord;
  index: number;
  name: string;
  assetId?: string;
  selectionMode: boolean;
  isSelected: boolean;
  t: Translate;
  onStartDrag: (index: number, selectionMode: boolean) => void;
  onToggleSelect: (rowId: string) => void;
  onEditRental: (order: RentalOrderRecord) => void;
  onDeleteRental: (order: RentalOrderRecord) => void;
}

const RentalOrderCard = React.memo(function RentalOrderCard({
  order,
  index,
  name,
  assetId,
  selectionMode,
  isSelected,
  t,
  onStartDrag,
  onToggleSelect,
  onEditRental,
  onDeleteRental,
}: RentalOrderCardProps) {
  const { colors: COLORS } = useTheme();
  const styles = useThemedStyles(createStyles);
  const platform = PLATFORM_META[order.platform];
  const date = formatShortDate(order.startTime);
  const orderDetail = `${t(copy.rentalStatus[order.status])} · ${t(copy.leaseDuration, order.leaseDays)}`;
  const isC5Subleased = Boolean(order.isSubleased);
  const subleaseRewardCents = order.subleaseRewardCents ?? 0;
  const pending = order.matchConfidence === 'PENDING_CONFIRM';
  const association: Message | null = pending
    ? copy.awaitingMatch
    : !assetId
      ? copy.missingAsset
      : null;

  const bodyContent = (
    <View style={styles.cardBody}>
      <View style={styles.cardHeading}>
        {selectionMode ? (
          <Ionicons
            name={isSelected ? 'checkmark-circle' : 'ellipse-outline'}
            size={19}
            color={isSelected ? COLORS.accent : COLORS.textMuted}
          />
        ) : null}
        <Text style={styles.itemName}>{name}</Text>
        {!selectionMode && assetId ? (
          <Ionicons name="chevron-forward" size={17} color={COLORS.textMuted} />
        ) : null}
      </View>
      <View style={styles.metaLine}>
        <Text style={[styles.platform, { color: platform.color }]}>{t(platform.short)}</Text>
        {isC5Subleased ? (
          <View style={styles.subleaseBadge}>
            <Text style={styles.subleaseBadgeText}>{t(copy.c5SubleasedTag)}</Text>
          </View>
        ) : null}
        <Text style={styles.meta}>{date}</Text>
        <Text style={styles.meta}>{orderDetail}</Text>
      </View>
      <View style={styles.amountBreakdownRow}>
        <View style={styles.amountCol}>
          <Text style={styles.amountColLabel}>{t(copy.grossRentLabel)}</Text>
          <Text style={styles.amountColVal}>{formatCents(order.grossRentCents)}</Text>
        </View>
        <View style={[styles.amountCol, styles.amountColCenter]}>
          <Text style={styles.amountColLabel}>{t(copy.feeLabel)}</Text>
          <Text
            style={[
              styles.amountColVal,
              order.platformFeeCents > 0 && { color: COLORS.amber },
            ]}
          >
            {order.platformFeeCents > 0
              ? `-${formatCents(order.platformFeeCents)}${formatFeePctSuffix(order.grossRentCents, order.platformFeeCents)}`
              : formatCents(0)}
          </Text>
          {subleaseRewardCents > 0 ? (
            <Text style={styles.amountColSub}>
              {t(copy.subleaseRewardShort, formatCents(subleaseRewardCents))}
              {formatFeePctSuffix(order.grossRentCents, subleaseRewardCents)}
            </Text>
          ) : null}
        </View>
        <View style={[styles.amountCol, styles.amountColRight]}>
          <Text style={styles.amountColLabel}>{t(copy.netRent)}</Text>
          <Text style={[styles.amountColNet, styles.income]}>
            {formatCents(order.netRentCents)}
          </Text>
        </View>
      </View>
    </View>
  );

  return (
    <View style={[styles.card, selectionMode && isSelected && styles.cardSelected]}>
      {selectionMode ? (
        <Pressable
          delayLongPress={260}
          onLongPress={() => onStartDrag(index, selectionMode)}
          onPress={() => onToggleSelect(order.id)}
          style={({ pressed }) => [pressed && styles.cardBodyPressed]}
        >
          {bodyContent}
        </Pressable>
      ) : assetId ? (
        <Link href={{ pathname: '/asset/[id]', params: { id: assetId } }} asChild>
          <Pressable
            accessibilityRole="link"
            accessibilityHint={t(copy.assetDetails)}
            delayLongPress={260}
            onLongPress={() => onStartDrag(index, selectionMode)}
            style={({ pressed }) => [pressed && styles.cardBodyPressed]}
          >
            {bodyContent}
          </Pressable>
        </Link>
      ) : (
        <Pressable
          delayLongPress={260}
          onLongPress={() => onStartDrag(index, selectionMode)}
        >
          {bodyContent}
        </Pressable>
      )}
      <View style={styles.reference}>
        <View style={styles.refMeta}>
          <Text style={styles.orderId}>{t(copy.orderNumber, order.externalLeaseId)}</Text>
          {association ? (
            <Text style={[styles.meta, pending && styles.pending]}>{t(association)}</Text>
          ) : null}
        </View>
        {selectionMode ? null : (
          <View style={styles.refActions}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t(copy.editOrder)}
              hitSlop={8}
              onPress={() => onEditRental(order)}
              style={styles.editBtn}
            >
              <Ionicons name="create-outline" size={15} color={COLORS.textSecondary} />
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t(copy.deleteOrder)}
              hitSlop={8}
              onPress={() => onDeleteRental(order)}
              style={styles.deleteBtn}
            >
              <Ionicons name="trash-outline" size={15} color={COLORS.red} />
            </Pressable>
          </View>
        )}
      </View>
    </View>
  );
});

interface TradeGroupCardProps {
  group: TradeOrderGroup;
  index: number;
  name: string;
  assetsById: Map<string, AssetRecord>;
  selectionMode: boolean;
  isSelected: boolean;
  t: Translate;
  onStartDrag: (index: number, selectionMode: boolean) => void;
  onToggleSelect: (rowId: string) => void;
  onInspectBatch: (group: TradeOrderGroup) => void;
  onEditTrade: (order: TradeOrderRecord) => void;
  onDeleteTradeGroup: (group: TradeOrderGroup) => void;
}

const TradeGroupCard = React.memo(function TradeGroupCard({
  group,
  index,
  name,
  assetsById,
  selectionMode,
  isSelected,
  t,
  onStartDrag,
  onToggleSelect,
  onInspectBatch,
  onEditTrade,
  onDeleteTradeGroup,
}: TradeGroupCardProps) {
  const { colors: COLORS } = useTheme();
  const styles = useThemedStyles(createStyles);
  const rep = group.representative;
  const isBatch = group.orders.length > 1;
  const isBuy = rep.direction === 'BUY';
  const platform = PLATFORM_META[rep.platform];
  const date = formatShortDate(group.tradeTime);
  const amountLabel = isBuy ? copy.paid : copy.proceeds;
  const singleAsset = !isBatch && rep.assetId ? assetsById.get(rep.assetId) : undefined;

  let pendingCount = 0;
  let closedCount = 0;
  for (const o of group.orders) {
    if (o.matchConfidence === 'PENDING_CONFIRM') pendingCount += 1;
    const linked = o.assetId ? assetsById.get(o.assetId) : undefined;
    if (linked?.status === 'SETTLED') closedCount += 1;
  }

  const summaryParts: string[] = [];
  if (isBatch) {
    if (!isBuy && closedCount > 0) {
      summaryParts.push(t(copy.batchClosedSummary, closedCount, group.orders.length));
    }
    if (pendingCount > 0) {
      summaryParts.push(t(copy.batchPendingSummary, pendingCount));
    }
  } else if (rep.matchConfidence === 'PENDING_CONFIRM') {
    summaryParts.push(t(copy.awaitingMatch));
  } else if (!singleAsset) {
    summaryParts.push(t(copy.missingAsset));
  } else if (!isBuy) {
    summaryParts.push(
      t(singleAsset.status === 'SETTLED' ? copy.assetClosed : copy.assetOpen),
    );
  }

  const bodyContent = (
    <View style={styles.cardBody}>
      <View style={styles.cardHeading}>
        {selectionMode ? (
          <Ionicons
            name={isSelected ? 'checkmark-circle' : 'ellipse-outline'}
            size={19}
            color={isSelected ? COLORS.accent : COLORS.textMuted}
          />
        ) : null}
        <Text style={styles.itemName}>
          {name}
          {isBatch ? (
            <Text style={styles.batchQty}> {t(copy.batchQuantity, group.orders.length)}</Text>
          ) : null}
        </Text>
        {!selectionMode && (isBatch || singleAsset) ? (
          <Ionicons name="chevron-forward" size={17} color={COLORS.textMuted} />
        ) : null}
      </View>
      <View style={styles.metaLine}>
        <Text style={[styles.platform, { color: platform.color }]}>{t(platform.short)}</Text>
        <Text style={styles.meta}>{date}</Text>
        {rep.direction === 'BUYOUT' ? (
          <Text style={styles.meta}>{t(copy.buyout)}</Text>
        ) : null}
        {isBatch ? (
          <Text style={styles.meta}>{t(copy.unitPrice, formatCents(group.unitNetCents))}</Text>
        ) : null}
      </View>
      <View style={styles.amountBreakdownRow}>
        <View style={styles.amountCol}>
          <Text style={styles.amountColLabel}>
            {t(isBuy ? copy.grossBuyLabel : copy.grossSaleLabel)}
          </Text>
          <Text style={styles.amountColVal}>{formatCents(group.totalGrossCents)}</Text>
        </View>
        <View style={[styles.amountCol, styles.amountColCenter]}>
          <Text style={styles.amountColLabel}>{t(copy.feeLabel)}</Text>
          <Text
            style={[
              styles.amountColVal,
              group.totalFeeCents > 0 && { color: COLORS.amber },
            ]}
          >
            {group.totalFeeCents > 0
              ? `${isBuy ? '+' : '-'}${formatCents(group.totalFeeCents)}${formatFeePctSuffix(group.totalGrossCents, group.totalFeeCents)}`
              : formatCents(0)}
          </Text>
        </View>
        <View style={[styles.amountCol, styles.amountColRight]}>
          <Text style={styles.amountColLabel}>
            {t(isBuy ? copy.netPaidLabel : amountLabel)}
          </Text>
          <Text style={[styles.amountColNet, !isBuy && styles.income]}>
            {formatCents(group.totalNetCents)}
          </Text>
        </View>
      </View>
    </View>
  );

  return (
    <View style={[styles.card, selectionMode && isSelected && styles.cardSelected]}>
      {selectionMode ? (
        <Pressable
          delayLongPress={260}
          onLongPress={() => onStartDrag(index, selectionMode)}
          onPress={() => onToggleSelect(group.id)}
          style={({ pressed }) => [pressed && styles.cardBodyPressed]}
        >
          {bodyContent}
        </Pressable>
      ) : isBatch ? (
        <Pressable
          accessibilityRole="button"
          delayLongPress={260}
          onLongPress={() => onStartDrag(index, selectionMode)}
          onPress={() => onInspectBatch(group)}
          style={({ pressed }) => [pressed && styles.cardBodyPressed]}
        >
          {bodyContent}
        </Pressable>
      ) : singleAsset ? (
        <Link href={{ pathname: '/asset/[id]', params: { id: singleAsset.id } }} asChild>
          <Pressable
            accessibilityRole="link"
            accessibilityHint={t(copy.assetDetails)}
            delayLongPress={260}
            onLongPress={() => onStartDrag(index, selectionMode)}
            style={({ pressed }) => [pressed && styles.cardBodyPressed]}
          >
            {bodyContent}
          </Pressable>
        </Link>
      ) : (
        <Pressable
          delayLongPress={260}
          onLongPress={() => onStartDrag(index, selectionMode)}
        >
          {bodyContent}
        </Pressable>
      )}
      <View style={styles.reference}>
        <View style={styles.refMeta}>
          <Text style={styles.orderId}>{t(copy.orderNumber, group.batchOrderNo)}</Text>
          {summaryParts.length > 0 ? (
            <Text style={[styles.meta, pendingCount > 0 && styles.pending]}>
              {summaryParts.join(' · ')}
            </Text>
          ) : null}
        </View>
        {selectionMode ? null : (
          <View style={styles.refActions}>
            {!isBatch ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t(copy.editOrder)}
                hitSlop={8}
                onPress={() => onEditTrade(rep)}
                style={styles.editBtn}
              >
                <Ionicons name="create-outline" size={15} color={COLORS.textSecondary} />
              </Pressable>
            ) : null}
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t(copy.deleteOrder)}
              hitSlop={8}
              onPress={() => onDeleteTradeGroup(group)}
              style={styles.deleteBtn}
            >
              <Ionicons name="trash-outline" size={15} color={COLORS.red} />
            </Pressable>
          </View>
        )}
      </View>
    </View>
  );
});

export default function OrdersScreen() {
  const { language, t } = useTranslation();
  const { colors: COLORS } = useTheme();
  const styles = useThemedStyles(createStyles);
  const [category, setCategory] = useState<OrderCategory>('BUY');
  const [platformFilter, setPlatformFilter] = useState<'ALL' | PlatformCode>('ALL');
  const [categoryFilter, setCategoryFilter] = useState<HoldingCategoryKey>('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const deferredSearchQuery = useDeferredValue(searchQuery);
  const [dateStartStr, setDateStartStr] = useState('');
  const [dateEndStr, setDateEndStr] = useState('');
  const [dateModalOpen, setDateModalOpen] = useState(false);
  const [draftStartStr, setDraftStartStr] = useState('');
  const [draftEndStr, setDraftEndStr] = useState('');
  const [manualModalOpen, setManualModalOpen] = useState(false);
  const [inspectingBatch, setInspectingBatch] = useState<TradeOrderGroup | null>(null);
  const [selectionMode, setSelectionMode] = useState(false);
  const [selectedRowKeys, setSelectedRowKeys] = useState<Set<string>>(
    () => new Set(),
  );
  const [batchFeeModalOpen, setBatchFeeModalOpen] = useState(false);
  const [batchBaseFeePct, setBatchBaseFeePct] = useState('0');
  const [batchApplyC5Sublease, setBatchApplyC5Sublease] = useState(true);
  const [batchC5SubleasePct, setBatchC5SubleasePct] = useState('5');
  const [batchSellFeeModalOpen, setBatchSellFeeModalOpen] = useState(false);
  const [batchSellFeePct, setBatchSellFeePct] = useState('2');

  // Unified single-order editor (trade or rental)
  const [editingTrade, setEditingTrade] = useState<TradeOrderRecord | null>(null);
  const [editingRental, setEditingRental] = useState<RentalOrderRecord | null>(null);

  const isReady = usePortfolioStore((state) => state.isReady);
  const initError = usePortfolioStore((state) => state.initError);
  const initialize = usePortfolioStore((state) => state.initialize);
  const tradeOrders = usePortfolioStore((state) => state.tradeOrders);
  const rentalOrders = usePortfolioStore((state) => state.rentalOrders);
  const dictionary = usePortfolioStore((state) => state.dictionaryMap);
  const assets = usePortfolioStore((state) => state.assets);
  const feeConfig = usePortfolioStore((state) => state.feeConfig);
  const deleteRentalOrder = usePortfolioStore((state) => state.deleteRentalOrder);
  const deleteTradeOrder = usePortfolioStore((state) => state.deleteTradeOrder);
  const batchUpdateRentalFees = usePortfolioStore(
    (state) => state.batchUpdateRentalFees,
  );
  const batchUpdateSellFees = usePortfolioStore(
    (state) => state.batchUpdateSellFees,
  );
  const batchDeleteOrders = usePortfolioStore((state) => state.batchDeleteOrders);

  const tradeGroups = useMemo(() => {
    const buys: TradeOrderRecord[] = [];
    const sales: TradeOrderRecord[] = [];
    for (const order of tradeOrders) {
      if (order.matchConfidence === 'IGNORED') continue;
      if (order.direction === 'BUY') buys.push(order);
      else sales.push(order);
    }
    return {
      BUY: groupTradeOrders(buys),
      SELL: groupTradeOrders(sales),
    };
  }, [tradeOrders]);

  const rentals = useMemo(
    () =>
      rentalOrders
        .filter((order) => order.matchConfidence !== 'IGNORED')
        .sort((a, b) => b.startTime - a.startTime),
    [rentalOrders],
  );

  const assetsById = useMemo(
    () => new Map(assets.map((asset) => [asset.id, asset])),
    [assets],
  );

  const dateBounds = useMemo(() => {
    const startSec = parseDateBoundarySec(dateStartStr, false);
    const endSec = parseDateBoundarySec(dateEndStr, true);
    return {
      startSec: startSec !== null && Number.isFinite(startSec) ? startSec : null,
      endSec: endSec !== null && Number.isFinite(endSec) ? endSec : null,
    };
  }, [dateEndStr, dateStartStr]);

  const hasDateFilter = dateBounds.startSec !== null || dateBounds.endSec !== null;
  const dateTriggerLabel = useMemo(() => {
    if (!hasDateFilter) return t(copy.dateRangeTrigger);
    const s = dateStartStr.trim() ? dateStartStr.trim().slice(5) : '..';
    const e = dateEndStr.trim() ? dateEndStr.trim().slice(5) : '..';
    return `${s}~${e}`;
  }, [dateEndStr, dateStartStr, hasDateFilter, t]);

  const filteredData = useMemo(() => {
    const q = deferredSearchQuery.trim().toLowerCase();
    const inDateRange = (ts: number) => {
      if (dateBounds.startSec !== null && ts < dateBounds.startSec) return false;
      if (dateBounds.endSec !== null && ts > dateBounds.endSec) return false;
      return true;
    };
    const matchesTradeGroup = (group: TradeOrderGroup) => {
      const rep = group.representative;
      if (platformFilter !== 'ALL' && rep.platform !== platformFilter) return false;
      if (!inDateRange(group.tradeTime)) return false;
      const dict = dictionary[rep.canonicalId];
      if (!matchesHoldingCategory(categoryFilter, dict)) return false;
      if (!q) return true;
      const name = itemDisplayName(language, dict, rep.canonicalId);
      return (
        name.toLowerCase().includes(q) ||
        (dict?.cnName ?? '').toLowerCase().includes(q) ||
        (dict?.marketHashName ?? '').toLowerCase().includes(q) ||
        group.batchOrderNo.toLowerCase().includes(q) ||
        group.orders.some((o) => o.externalOrderId.toLowerCase().includes(q))
      );
    };
    const matchesRental = (order: RentalOrderRecord) => {
      if (platformFilter !== 'ALL' && order.platform !== platformFilter) return false;
      if (!inDateRange(order.startTime)) return false;
      const dict = dictionary[order.canonicalId];
      if (!matchesHoldingCategory(categoryFilter, dict)) return false;
      if (!q) return true;
      const name = itemDisplayName(language, dict, order.canonicalId);
      return (
        name.toLowerCase().includes(q) ||
        (dict?.cnName ?? '').toLowerCase().includes(q) ||
        (dict?.marketHashName ?? '').toLowerCase().includes(q) ||
        order.externalLeaseId.toLowerCase().includes(q)
      );
    };

    const buyGroups = tradeGroups.BUY.filter(matchesTradeGroup);
    const sellGroups = tradeGroups.SELL.filter(matchesTradeGroup);
    const rentList = rentals.filter(matchesRental);

    return {
      rows: {
        BUY: buyGroups as readonly DisplayRow[],
        SELL: sellGroups as readonly DisplayRow[],
        RENTAL: rentList as readonly DisplayRow[],
      },
      counts: {
        BUY: {
          groups: buyGroups.length,
          items: buyGroups.reduce((sum, g) => sum + g.orders.length, 0),
        },
        SELL: {
          groups: sellGroups.length,
          items: sellGroups.reduce((sum, g) => sum + g.orders.length, 0),
        },
        RENTAL: {
          groups: rentList.length,
          items: rentList.length,
        },
      },
    };
  }, [categoryFilter, dateBounds, deferredSearchQuery, dictionary, language, platformFilter, rentals, tradeGroups]);

  const currentRows = filteredData.rows[category];
  const allCurrentSelected =
    currentRows.length > 0 &&
    currentRows.every((row) => selectedRowKeys.has(row.id));
  const selectedRows = useMemo(
    () => currentRows.filter((row) => selectedRowKeys.has(row.id)),
    [currentRows, selectedRowKeys],
  );
  const selectedRentals = useMemo(
    () =>
      category === 'RENTAL'
        ? selectedRows.filter((row): row is RentalOrderRecord => !isTradeGroup(row))
        : [],
    [category, selectedRows],
  );
  const selectedC5SubleasedCount = useMemo(
    () =>
      selectedRentals.filter((r) => r.platform === 'C5' && Boolean(r.isSubleased))
        .length,
    [selectedRentals],
  );
  const selectedGrossRentCents = useMemo(
    () => selectedRentals.reduce((sum, r) => sum + r.grossRentCents, 0),
    [selectedRentals],
  );

  const orderedOrderKeyGroups = useMemo(
    () => currentRows.map((row) => [row.id]),
    [currentRows],
  );
  const {
    isDragging: isDragSelecting,
    bindContainer: bindDragContainer,
    bindScroller: bindDragScroller,
    containerResponderProps: dragContainerResponderProps,
    handleScroll: handleDragScroll,
    handleContentSizeChange: handleDragContentSizeChange,
    registerRowLayout: registerDragRowLayout,
    clearRowLayouts: clearOrderRowLayouts,
    pruneRowLayouts: pruneOrderRowLayouts,
    startDragAtIndex,
    endDrag: endDragSelect,
  } = useDragMultiSelect({
    orderedKeyGroups: orderedOrderKeyGroups,
    selectedKeys: selectedRowKeys,
    columns: 1,
    onEnterSelectionMode: () => setSelectionMode(true),
    onSelectionChange: setSelectedRowKeys,
  });
  const registerRowLayoutRef = useRef(registerDragRowLayout);
  useEffect(() => {
    registerRowLayoutRef.current = registerDragRowLayout;
  }, [registerDragRowLayout]);
  useEffect(() => {
    clearOrderRowLayouts();
  }, [category, clearOrderRowLayouts, platformFilter]);
  useEffect(() => {
    pruneOrderRowLayouts(currentRows.length);
  }, [currentRows.length, pruneOrderRowLayouts]);

  const DragCellRenderer = useCallback(
    ({
      index,
      onLayout,
      children,
      style,
    }: {
      index: number;
      onLayout?: (event: LayoutChangeEvent) => void;
      children?: React.ReactNode;
      style?: StyleProp<ViewStyle>;
    }) => (
      <View
        style={style}
        onLayout={(e) => {
          onLayout?.(e);
          registerRowLayoutRef.current(
            index,
            e.nativeEvent.layout.y,
            e.nativeEvent.layout.height,
          );
        }}
      >
        {children}
      </View>
    ),
    [],
  );

  const exitSelectionMode = () => {
    endDragSelect();
    setSelectionMode(false);
    setSelectedRowKeys(new Set());
  };

  useFocusedBackHandler(selectionMode, () => {
    exitSelectionMode();
    return true;
  });

  const handleCategoryChange = (next: OrderCategory) => {
    setCategory(next);
    exitSelectionMode();
  };

  const toggleRowSelection = useCallback((rowId: string) => {
    setSelectedRowKeys((prev) => {
      const next = new Set(prev);
      if (next.has(rowId)) next.delete(rowId);
      else next.add(rowId);
      return next;
    });
  }, []);

  const handleToggleSelectAll = () => {
    if (allCurrentSelected) {
      setSelectedRowKeys(new Set());
    } else {
      setSelectedRowKeys(new Set(currentRows.map((row) => row.id)));
    }
  };

  const openDateModal = () => {
    setDraftStartStr(dateStartStr);
    setDraftEndStr(dateEndStr);
    setDateModalOpen(true);
  };

  const applyDatePreset = (preset: 'ALL' | '30D' | '90D' | 'THIS_YEAR' | 'LAST_YEAR') => {
    const now = new Date();
    if (preset === 'ALL') {
      setDraftStartStr('');
      setDraftEndStr('');
      return;
    }
    if (preset === '30D' || preset === '90D') {
      const days = preset === '30D' ? 30 : 90;
      const start = new Date(now.getTime() - (days - 1) * 86400 * 1000);
      setDraftStartStr(formatYmd(start));
      setDraftEndStr(formatYmd(now));
      return;
    }
    if (preset === 'THIS_YEAR') {
      setDraftStartStr(`${now.getFullYear()}-01-01`);
      setDraftEndStr(formatYmd(now));
      return;
    }
    const prevYear = now.getFullYear() - 1;
    setDraftStartStr(`${prevYear}-01-01`);
    setDraftEndStr(`${prevYear}-12-31`);
  };

  const handleApplyDateRange = () => {
    const s = parseDateBoundarySec(draftStartStr, false);
    const e = parseDateBoundarySec(draftEndStr, true);
    if ((s !== null && Number.isNaN(s)) || (e !== null && Number.isNaN(e))) {
      Alert.alert(t(copy.dateRangeTitle), t(copy.invalidDateRange));
      return;
    }
    setDateStartStr(draftStartStr.trim());
    setDateEndStr(draftEndStr.trim());
    setDateModalOpen(false);
  };

  const openBatchFeeModal = () => {
    if (selectedRentals.length === 0) return;
    setBatchBaseFeePct('0');
    setBatchApplyC5Sublease(selectedC5SubleasedCount > 0);
    setBatchC5SubleasePct(
      String(Number((getC5SubleaseRewardRate(feeConfig) * 100).toFixed(2))),
    );
    setBatchFeeModalOpen(true);
  };

  const batchFeePreview = useMemo(() => {
    const baseRate = Math.max(0, Math.min(80, Number.parseFloat(batchBaseFeePct) || 0)) / 100;
    const rewardRate = batchApplyC5Sublease
      ? Math.max(0, Math.min(50, Number.parseFloat(batchC5SubleasePct) || 0)) / 100
      : 0;
    let totalFee = 0;
    let totalNet = 0;
    for (const r of selectedRentals) {
      if (r.grossRentCents <= 0) continue;
      const isSub = r.platform === 'C5' && Boolean(r.isSubleased);
      const fee = Math.round(r.grossRentCents * baseRate);
      const reward = isSub
        ? Math.min(
            Math.max(0, r.grossRentCents - fee),
            Math.round(r.grossRentCents * rewardRate),
          )
        : 0;
      totalFee += fee + reward;
      totalNet += Math.max(0, r.grossRentCents - fee - reward);
    }
    return { baseRate, rewardRate, totalFee, totalNet };
  }, [batchApplyC5Sublease, batchBaseFeePct, batchC5SubleasePct, selectedRentals]);

  const handleApplyBatchFee = () => {
    if (selectedRentals.length === 0) return;
    const count = batchUpdateRentalFees({
      rentalIds: selectedRentals.map((r) => r.id),
      baseFeeRate: batchFeePreview.baseRate,
      c5SubleaseRewardRate: batchFeePreview.rewardRate,
    });
    setBatchFeeModalOpen(false);
    exitSelectionMode();
    Alert.alert(t(copy.batchEditFee), t(copy.batchFeeDone, count));
  };

  const handleBatchDeleteSelected = () => {
    if (selectedRows.length === 0) return;
    const rentalIds: string[] = [];
    const tradeIds: string[] = [];
    for (const row of selectedRows) {
      if (isTradeGroup(row)) {
        for (const o of row.orders) tradeIds.push(o.id);
      } else {
        rentalIds.push(row.id);
      }
    }
    const itemCount = rentalIds.length + tradeIds.length;
    Alert.alert(
      t(copy.batchDeleteConfirmTitle),
      t(copy.batchDeleteConfirmBody, selectedRows.length, itemCount),
      [
        { text: t(copy.cancel), style: 'cancel' },
        {
          text: t(copy.batchDelete),
          style: 'destructive',
          onPress: () => {
            const count = batchDeleteOrders({
              rentalOrderIds: rentalIds,
              tradeOrderIds: tradeIds,
            });
            exitSelectionMode();
            Alert.alert(t(copy.batchDelete), t(copy.batchDeleteDone, count));
          },
        },
      ],
    );
  };

  const confirmDeleteRental = useCallback(
    (order: RentalOrderRecord) => {
      Alert.alert(t(copy.deleteConfirmTitle), t(copy.deleteConfirmBody), [
        { text: t(copy.cancel), style: 'cancel' },
        {
          text: t(copy.deleteOrder),
          style: 'destructive',
          onPress: () => deleteRentalOrder(order.id),
        },
      ]);
    },
    [deleteRentalOrder, t],
  );

  const confirmDeleteTradeGroup = useCallback(
    (group: TradeOrderGroup) => {
      const isBatch = group.orders.length > 1;
      Alert.alert(
        t(copy.deleteConfirmTitle),
        isBatch
          ? t(copy.deleteBatchConfirmBody, group.orders.length)
          : t(copy.deleteConfirmBody),
        [
          { text: t(copy.cancel), style: 'cancel' },
          {
            text: t(copy.deleteOrder),
            style: 'destructive',
            onPress: () => {
              for (const o of group.orders) {
                deleteTradeOrder(o.id);
              }
            },
          },
        ],
      );
    },
    [deleteTradeOrder, t],
  );

  const openEditTradeModal = useCallback((order: TradeOrderRecord) => {
    setEditingRental(null);
    setEditingTrade(order);
  }, []);

  const openEditRentalModal = useCallback((order: RentalOrderRecord) => {
    setEditingTrade(null);
    setEditingRental(order);
  }, []);

  const selectedSellOrders = useMemo(() => {
    if (category !== 'SELL') return [];
    const list: TradeOrderRecord[] = [];
    for (const row of selectedRows) {
      if (isTradeGroup(row)) {
        for (const o of row.orders) {
          if (o.direction !== 'BUY') list.push(o);
        }
      }
    }
    return list;
  }, [category, selectedRows]);

  const selectedSellGrossCents = useMemo(
    () => selectedSellOrders.reduce((sum, o) => sum + o.grossAmountCents, 0),
    [selectedSellOrders],
  );

  const batchSellFeePreview = useMemo(() => {
    const rate = Math.max(0, Math.min(50, Number.parseFloat(batchSellFeePct) || 0)) / 100;
    let totalFee = 0;
    let totalNet = 0;
    for (const o of selectedSellOrders) {
      if (o.grossAmountCents <= 0) continue;
      const fee = Math.round(o.grossAmountCents * rate);
      totalFee += fee;
      totalNet += Math.max(0, o.grossAmountCents - fee);
    }
    return { rate, totalFee, totalNet };
  }, [batchSellFeePct, selectedSellOrders]);

  const handleApplyBatchSellFee = () => {
    if (selectedSellOrders.length === 0) return;
    const count = batchUpdateSellFees({
      tradeOrderIds: selectedSellOrders.map((o) => o.id),
      sellFeeRate: batchSellFeePreview.rate,
    });
    setBatchSellFeeModalOpen(false);
    exitSelectionMode();
    Alert.alert(t(copy.batchEditFee), t(copy.batchSellFeeDone, count));
  };

  const listExtraData = useMemo(
    () => ({ selectionMode, selectedRowKeys }),
    [selectionMode, selectedRowKeys],
  );

  const orderKeyExtractor = useCallback((row: DisplayRow) => row.id, []);

  const renderOrder = useCallback(
    ({ item: row, index }: { item: DisplayRow; index: number }) => {
      const isSelected = selectedRowKeys.has(row.id);
      if (!isTradeGroup(row)) {
        const asset = row.assetId ? assetsById.get(row.assetId) : undefined;
        const name = itemDisplayName(
          language as AppLanguage,
          dictionary[row.canonicalId],
          row.canonicalId,
        );
        return (
          <RentalOrderCard
            order={row}
            index={index}
            name={name}
            assetId={asset?.id}
            selectionMode={selectionMode}
            isSelected={isSelected}
            t={t}
            onStartDrag={startDragAtIndex}
            onToggleSelect={toggleRowSelection}
            onEditRental={openEditRentalModal}
            onDeleteRental={confirmDeleteRental}
          />
        );
      }

      const rep = row.representative;
      const name = itemDisplayName(
        language as AppLanguage,
        dictionary[rep.canonicalId],
        rep.canonicalId,
      );
      return (
        <TradeGroupCard
          group={row}
          index={index}
          name={name}
          assetsById={assetsById}
          selectionMode={selectionMode}
          isSelected={isSelected}
          t={t}
          onStartDrag={startDragAtIndex}
          onToggleSelect={toggleRowSelection}
          onInspectBatch={setInspectingBatch}
          onEditTrade={openEditTradeModal}
          onDeleteTradeGroup={confirmDeleteTradeGroup}
        />
      );
    },
    [
      assetsById,
      confirmDeleteRental,
      confirmDeleteTradeGroup,
      dictionary,
      language,
      openEditRentalModal,
      openEditTradeModal,
      selectedRowKeys,
      selectionMode,
      startDragAtIndex,
      t,
      toggleRowSelection,
    ],
  );

  if (initError) {
    return (
      <View style={[styles.screen, styles.centered]}>
        <Text style={styles.stateTitle}>{t(copy.loadError)}</Text>
        <Text style={[styles.meta, styles.centeredText]}>{initError}</Text>
        <Pressable accessibilityRole="button" onPress={() => void initialize()} style={styles.stateAction}>
          <Text style={styles.actionText}>{t(copy.retry)}</Text>
        </Pressable>
      </View>
    );
  }

  if (!isReady) {
    return (
      <View style={[styles.screen, styles.centered]}>
        <ActivityIndicator color={COLORS.textPrimary} />
        <Text style={styles.meta}>{t(copy.loading)}</Text>
      </View>
    );
  }

  const platformOptions = PLATFORM_FILTERS.map((code) => ({
    value: code,
    label: code === 'ALL' ? t(copy.allPlatforms) : t(PLATFORM_META[code].short),
  }));

  const itemCategoryOptions = [
    { value: 'ALL' as const, label: t(categoryCopy.catAll) },
    {
      value: 'SKIN_GEAR' as const,
      label: t(categoryCopy.catSkinGear),
      subtitle: t(categoryCopy.catSkinGearSub),
    },
    { value: 'KNIFE_GLOVES' as const, label: t(categoryCopy.catKnifeGloves) },
    {
      value: 'GUNS' as const,
      label: t(categoryCopy.catGuns),
      subtitle: t(categoryCopy.catGunsSub),
    },
    { value: 'STICKER_CHARM' as const, label: t(categoryCopy.catStickerCharm) },
    { value: 'CASE_CAPSULE' as const, label: t(categoryCopy.catCaseCapsule) },
    {
      value: 'OTHER' as const,
      label: t(categoryCopy.catOther),
      subtitle: t(categoryCopy.catOtherSub),
    },
  ];

  return (
    <View style={styles.screen}>
      <View style={styles.controlsHeader}>
        <View style={styles.searchBar}>
          <Ionicons name="search-outline" size={16} color={COLORS.textMuted} />
          <TextInput
            value={searchQuery}
            onChangeText={setSearchQuery}
            placeholder={t(copy.searchPlaceholder)}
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
        <View style={styles.categoryPillRow}>
          {CATEGORIES.map((value) => {
            const active = category === value;
            const count = filteredData.counts[value].items;
            return (
              <Pressable
                key={value}
                onPress={() => handleCategoryChange(value)}
                style={[
                  styles.categoryPill,
                  active && styles.categoryPillActive,
                ]}
              >
                <Text
                  style={[
                    styles.categoryPillText,
                    active && styles.categoryPillTextActive,
                  ]}
                  numberOfLines={1}
                >
                  {t(copy.category[value])} {count}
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
            title={t(copy.platformFilterTitle)}
            value={platformFilter}
            options={platformOptions}
            onChange={setPlatformFilter}
            active={platformFilter !== 'ALL'}
          />
          <MinimalDropdown
            compact
            flex={0}
            title={t(categoryCopy.categoryFilterTitle)}
            value={categoryFilter}
            options={itemCategoryOptions}
            onChange={setCategoryFilter}
            active={categoryFilter !== 'ALL'}
          />
          <Pressable
            style={[
              styles.dateTrigger,
              hasDateFilter && styles.dateTriggerActive,
            ]}
            onPress={openDateModal}
          >
            <Text
              style={[
                styles.dateTriggerText,
                hasDateFilter && styles.dateTriggerTextActive,
              ]}
              numberOfLines={1}
            >
              {dateTriggerLabel}
            </Text>
            <Ionicons
              name="chevron-down"
              size={12}
              color={hasDateFilter ? COLORS.accent : COLORS.textMuted}
            />
          </Pressable>
        </ScrollView>
        {selectionMode ? (
          <View style={styles.selectionBar}>
            <Text style={styles.selectionBarText}>
              {t(copy.selectedOrdersCount, selectedRows.length)}
            </Text>
            <View style={styles.selectionBarActions}>
              <Pressable hitSlop={6} onPress={handleToggleSelectAll}>
                <Text style={styles.selectionLink}>
                  {allCurrentSelected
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
      <View
        ref={bindDragContainer}
        style={{ flex: 1 }}
        {...dragContainerResponderProps}
      >
        <FlatList
          ref={bindDragScroller}
          key={`${category}-${platformFilter}`}
          data={filteredData.rows[category]}
          extraData={listExtraData}
          keyExtractor={orderKeyExtractor}
          renderItem={renderOrder}
          CellRendererComponent={DragCellRenderer}
          initialNumToRender={12}
          maxToRenderPerBatch={10}
          windowSize={7}
          removeClippedSubviews={Platform.OS === 'android'}
          scrollEnabled={!isDragSelecting}
          scrollEventThrottle={16}
          onScroll={handleDragScroll}
          onContentSizeChange={handleDragContentSizeChange}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={styles.list}
          ListEmptyComponent={(
            <View style={[styles.centered, styles.empty]}>
              <Ionicons name="receipt-outline" size={28} color={COLORS.textMuted} />
              <Text style={styles.stateTitle}>{t(copy.empty[category])}</Text>
              <Link href="/sync" asChild>
                <Pressable accessibilityRole="link" style={styles.stateAction}>
                  <Text style={styles.actionText}>{t(copy.goToSync)}</Text>
                </Pressable>
              </Link>
            </View>
          )}
        />
      </View>
      {selectionMode ? (
        <View style={styles.batchBar}>
          {category === 'RENTAL' ? (
            <Pressable
              disabled={selectedRentals.length === 0}
              style={[
                styles.batchBtn,
                selectedRentals.length === 0 && styles.batchBtnDisabled,
              ]}
              onPress={openBatchFeeModal}
            >
              <Ionicons name="calculator-outline" size={16} color={COLORS.accent} />
              <Text style={[styles.batchBtnText, { color: COLORS.accent }]}>
                {t(copy.batchEditFee)}
              </Text>
            </Pressable>
          ) : category === 'SELL' ? (
            <Pressable
              disabled={selectedSellOrders.length === 0}
              style={[
                styles.batchBtn,
                selectedSellOrders.length === 0 && styles.batchBtnDisabled,
              ]}
              onPress={() => setBatchSellFeeModalOpen(true)}
            >
              <Ionicons name="calculator-outline" size={16} color={COLORS.accent} />
              <Text style={[styles.batchBtnText, { color: COLORS.accent }]}>
                {t(copy.batchEditFee)}
              </Text>
            </Pressable>
          ) : null}
          <Pressable
            disabled={selectedRows.length === 0}
            style={[
              styles.batchBtn,
              styles.batchBtnDanger,
              selectedRows.length === 0 && styles.batchBtnDisabled,
            ]}
            onPress={handleBatchDeleteSelected}
          >
            <Ionicons name="trash-outline" size={16} color={COLORS.red} />
            <Text style={[styles.batchBtnText, { color: COLORS.red }]}>
              {t(copy.batchDelete)}
            </Text>
          </Pressable>
        </View>
      ) : (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t(copy.addOrder)}
          style={styles.fab}
          onPress={() => setManualModalOpen(true)}
        >
          <Ionicons name="add" size={18} color={COLORS.accentText} />
          <Text style={styles.fabLabel}>{t(copy.addOrder)}</Text>
        </Pressable>
      )}
      <ManualRentalModal
        visible={manualModalOpen || editingTrade !== null || editingRental !== null}
        onClose={() => {
          setManualModalOpen(false);
          setEditingTrade(null);
          setEditingRental(null);
        }}
        defaultOrderKind={category}
        editingTrade={editingTrade}
        editingRental={editingRental}
      />

      {/* Date Range Filter Modal */}
      <DateRangeFilterModal
        visible={dateModalOpen}
        onClose={() => setDateModalOpen(false)}
        draftStartStr={draftStartStr}
        onChangeDraftStart={setDraftStartStr}
        draftEndStr={draftEndStr}
        onChangeDraftEnd={setDraftEndStr}
        onApplyPreset={applyDatePreset}
        onReset={() => {
          setDraftStartStr('');
          setDraftEndStr('');
          setDateStartStr('');
          setDateEndStr('');
          setDateModalOpen(false);
        }}
        onApply={handleApplyDateRange}
      />

      {/* Batch Rental Fee Modal */}
      <BatchRentalFeeModal
        visible={batchFeeModalOpen}
        onClose={() => setBatchFeeModalOpen(false)}
        selectedCount={selectedRentals.length}
        selectedGrossRentCents={selectedGrossRentCents}
        batchBaseFeePct={batchBaseFeePct}
        onChangeBatchBaseFeePct={setBatchBaseFeePct}
        selectedC5SubleasedCount={selectedC5SubleasedCount}
        batchApplyC5Sublease={batchApplyC5Sublease}
        onChangeBatchApplyC5Sublease={setBatchApplyC5Sublease}
        batchC5SubleasePct={batchC5SubleasePct}
        onChangeBatchC5SubleasePct={setBatchC5SubleasePct}
        batchFeePreview={batchFeePreview}
        onApply={handleApplyBatchFee}
      />

      {/* Batch Order Detail Modal */}
      <BatchOrderDetailModal
        inspectingBatch={inspectingBatch}
        onClose={() => setInspectingBatch(null)}
        assetsById={assetsById}
        onOpenAsset={(assetId) =>
          router.push({ pathname: '/asset/[id]', params: { id: assetId } })
        }
        onEditSubOrder={openEditTradeModal}
      />

      {/* Batch Sell Fee Modal */}
      <BatchSellFeeModal
        visible={batchSellFeeModalOpen}
        onClose={() => setBatchSellFeeModalOpen(false)}
        selectedCount={selectedSellOrders.length}
        selectedSellGrossCents={selectedSellGrossCents}
        batchSellFeePct={batchSellFeePct}
        onChangeBatchSellFeePct={setBatchSellFeePct}
        batchSellFeePreview={batchSellFeePreview}
        onApply={handleApplyBatchSellFee}
      />
    </View>
  );
}

const createStyles = (COLORS: ThemeColors, isDark: boolean) =>
  StyleSheet.create({
  screen: { flex: 1, backgroundColor: COLORS.bg },
  controlsHeader: {
    borderBottomWidth: 1,
    borderBottomColor: COLORS.border,
    paddingTop: SPACING.md,
    paddingBottom: SPACING.sm,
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
  categoryPillRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginHorizontal: SPACING.lg,
    marginBottom: SPACING.sm,
  },
  categoryPill: {
    flex: 1,
    paddingVertical: 6,
    borderRadius: RADIUS.pill,
    borderWidth: 1,
    borderColor: COLORS.border,
    backgroundColor: COLORS.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  categoryPillActive: {
    borderColor: COLORS.borderActive,
    backgroundColor: COLORS.accentSoft,
  },
  categoryPillText: {
    color: COLORS.textSecondary,
    fontSize: 12,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  categoryPillTextActive: {
    color: COLORS.textPrimary,
    fontWeight: '700',
  },
  dropdownRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: SPACING.lg,
  },
  list: { flexGrow: 1, padding: SPACING.lg, paddingBottom: 88, gap: SPACING.md },
  card: {
    padding: SPACING.lg,
    gap: SPACING.sm,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: RADIUS.lg,
    backgroundColor: COLORS.surface,
  },
  cardBody: { gap: SPACING.sm },
  cardBodyPressed: { opacity: 0.72 },
  cardHeading: { flexDirection: 'row', alignItems: 'flex-start', gap: SPACING.sm },
  itemName: { flex: 1, color: COLORS.textPrimary, fontSize: 15, fontWeight: '700' },
  batchQty: { color: COLORS.accent, fontWeight: '700', fontVariant: ['tabular-nums'] },
  metaLine: { flexDirection: 'row', flexWrap: 'wrap', gap: SPACING.sm, alignItems: 'center' },
  platform: { fontSize: 12, fontWeight: '700' },
  meta: { color: COLORS.textSecondary, fontSize: 12 },
  amountLine: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'baseline', gap: SPACING.sm },
  amount: { color: COLORS.textPrimary, fontSize: 18, fontWeight: '700', fontVariant: ['tabular-nums'] },
  amountBreakdownRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: COLORS.surfaceSoft,
    borderRadius: RADIUS.sm,
    paddingHorizontal: 10,
    paddingVertical: 7,
    gap: 6,
  },
  amountCol: {
    flex: 1,
    gap: 2,
  },
  amountColCenter: {
    alignItems: 'center',
  },
  amountColRight: {
    alignItems: 'flex-end',
  },
  amountColLabel: {
    color: COLORS.textMuted,
    fontSize: 10,
  },
  amountColVal: {
    color: COLORS.textSecondary,
    fontSize: 12,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  amountColSub: {
    color: COLORS.textMuted,
    fontSize: 10,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  amountColNet: {
    color: COLORS.textPrimary,
    fontSize: 14,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  income: { color: COLORS.green },
  reference: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.sm,
    paddingTop: SPACING.sm,
    borderTopWidth: 1,
    borderTopColor: COLORS.border,
  },
  refMeta: { flex: 1, gap: 2 },
  orderId: { color: COLORS.textMuted, fontSize: 12, fontVariant: ['tabular-nums'] },
  pending: { color: COLORS.amber },
  deleteBtn: {
    padding: 6,
    borderRadius: RADIUS.sm,
    backgroundColor: COLORS.redSoft,
  },
  centered: { alignItems: 'center', justifyContent: 'center', gap: SPACING.md, padding: SPACING.lg },
  empty: { paddingTop: SPACING.xxl },
  centeredText: { textAlign: 'center' },
  stateTitle: { color: COLORS.textPrimary, fontSize: 15, fontWeight: '700' },
  stateAction: { backgroundColor: COLORS.surfaceElevated, borderRadius: RADIUS.md, padding: SPACING.md },
  actionText: { color: COLORS.textPrimary, fontSize: 13, fontWeight: '700' },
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
  dateTrigger: {
    height: 34,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    borderRadius: RADIUS.sm,
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.border,
    flexShrink: 0,
  },
  dateTriggerActive: {
    borderColor: COLORS.accent,
    backgroundColor: COLORS.accentSoft,
  },
  dateTriggerText: {
    color: COLORS.textSecondary,
    fontSize: 11.5,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  dateTriggerTextActive: {
    color: COLORS.accent,
  },
  cardSelected: {
    borderColor: COLORS.accent,
    backgroundColor: COLORS.accentSoft,
  },
  subleaseBadge: {
    paddingHorizontal: 5,
    paddingVertical: 1,
    borderRadius: 4,
    backgroundColor: COLORS.accentSoft,
    borderWidth: 1,
    borderColor: COLORS.accent,
  },
  subleaseBadgeText: {
    color: COLORS.accent,
    fontSize: 10,
    fontWeight: '700',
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
    gap: 8,
    padding: 8,
    borderRadius: RADIUS.lg,
    backgroundColor: isDark ? COLORS.surfaceElevated : COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.borderActive,
    elevation: 6,
  },
  batchBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 11,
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
    fontSize: 13,
    fontWeight: '700',
  },
  refActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  editBtn: {
    padding: 6,
    borderRadius: RADIUS.sm,
    backgroundColor: COLORS.surfaceElevated,
  },
});
