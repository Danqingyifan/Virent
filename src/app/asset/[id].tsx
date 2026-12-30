import React, { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { DatePickerField } from '@/components/DatePickerField';
import { ItemThumbnail } from '@/components/ItemThumbnail';
import { ManualRentalModal } from '@/components/ManualRentalModal';
import { WearBar } from '@/components/WearBar';
import {
  AssetStatusModal,
  ManualFloorModal,
  MergeDuplicateModal,
} from '@/components/asset/AssetAuxModals';
import { AttachStickerModal } from '@/components/asset/AttachStickerModal';
import { BatchPurposeModal } from '@/components/assets/BatchPurposeModal';
import { AssetPriceChart } from '@/components/charts/AssetPriceChart';
import { AssetRentalChart } from '@/components/charts/AssetRentalChart';
import { PositionDonutRing } from '@/components/charts/PositionDonutRing';
import {
  buildAssetPriceSeries,
  buildAssetRentalSeries,
} from '@/engine/assetPriceSeries';
import {
  formatCents,
  formatPercent,
  yuanToCents,
} from '@/engine/finance';
import { canMergeDuplicateHoldings } from '@/engine/itemIdentity';
import { NAV_RANGE_KEYS, type NavRangeKey } from '@/engine/navHistory';
import { itemDisplayName } from '@/i18n/itemName';
import { detailMessages as copy } from '@/i18n/messages/detail';
import { holdingsMessages as holdingsCopy } from '@/i18n/messages/holdings';
import { localizeErrorMessage, localizeStoredNote } from '@/i18n/storedText';
import { useTranslation } from '@/i18n/useTranslation';
import { usePortfolioStore } from '@/stores/usePortfolioStore';
import { useShallow } from 'zustand/react/shallow';
import { useTheme, useThemedStyles } from '@/theme/ThemeProvider';
import {
  formatCountdown,
  formatShortDate,
  PLATFORM_META,
  RADIUS,
  SETTLED_META,
  SPACING,
  type ThemeColors,
} from '@/theme/tokens';
import {
  AssetPurposeChoice,
  AssetRecord,
  AssetStatus,
  AttachedStickerRecord,
  getAssetHoldingPurpose,
  isStickerOrAttachmentItem,
  parseAttachedStickers,
  PlatformCode,
  RentalOrderRecord,
  TradeOrderRecord,
} from '@/types/domain';
import { parseDateInputToSec } from '@/utils/dateInput';

const COST_PLATFORMS: PlatformCode[] = ['BUFF', 'UUYP', 'C5', 'ECO', 'OFFLINE'];
const DEFAULT_TIMELINE_VISIBLE = 6;

function shortHeaderTitle(name: string): string {
  return name.replace(/\s*[（(][^）)]+[）)]\s*$/, '').trim();
}

function RangeStatRow({
  label,
  lowCents,
  highCents,
  currentCents,
}: {
  label: string;
  lowCents: number;
  highCents: number;
  currentCents: number;
}) {
  const styles = useThemedStyles(createStyles);
  const span = Math.max(highCents - lowCents, 1);
  const posPct = Math.max(
    0,
    Math.min(100, ((currentCents - lowCents) / span) * 100),
  );
  return (
    <View style={styles.rangeStatBlock}>
      <View style={styles.rangeStatTop}>
        <Text style={styles.rangeStatLabel}>{label}</Text>
        <View style={styles.rangeStatNums}>
          <Text style={styles.rangeStatBound}>{formatCents(lowCents)}</Text>
          <Text style={styles.rangeStatDash}>–</Text>
          <Text style={styles.rangeStatBound}>{formatCents(highCents)}</Text>
        </View>
      </View>
      <View style={styles.rangeStatTrack}>
        <View
          style={[
            styles.rangeStatMarker,
            { left: `${posPct}%` },
          ]}
        />
      </View>
    </View>
  );
}

export default function AssetDetailScreen() {
  const { language, t } = useTranslation();
  const {
    colors: COLORS,
    isDark,
    statusMeta,
    holdingPurposeMeta,
  } = useTheme();
  const styles = useThemedStyles(createStyles);
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const {
    assets,
    dictionaryMap,
    rentalsByAsset,
    tradeOrders,
    itemPriceHistory,
    itemIntradayPrices,
    summary,
    lastRefreshedAt,
    updateAssetCost,
    updateAssetStatus,
    updateAssetPurpose,
    setManualFloorPrice,
    removeAsset,
    attachStickers,
    detachSticker,
    mergeAssets,
    undoSale,
    syncItemPriceHistory,
    syncItemIntradayPrices,
  } = usePortfolioStore(
    useShallow((s) => ({
      assets: s.assets,
      dictionaryMap: s.dictionaryMap,
      rentalsByAsset: s.rentalsByAsset,
      tradeOrders: s.tradeOrders,
      itemPriceHistory: s.itemPriceHistory,
      itemIntradayPrices: s.itemIntradayPrices,
      summary: s.summary,
      lastRefreshedAt: s.lastRefreshedAt,
      updateAssetCost: s.updateAssetCost,
      updateAssetStatus: s.updateAssetStatus,
      updateAssetPurpose: s.updateAssetPurpose,
      setManualFloorPrice: s.setManualFloorPrice,
      removeAsset: s.removeAsset,
      attachStickers: s.attachStickers,
      detachSticker: s.detachSticker,
      mergeAssets: s.mergeAssets,
      undoSale: s.undoSale,
      syncItemPriceHistory: s.syncItemPriceHistory,
      syncItemIntradayPrices: s.syncItemIntradayPrices,
    })),
  );

  const asset = useMemo(() => assets.find((a) => a.id === id), [assets, id]);
  const duplicateCandidates = useMemo(
    () =>
      asset
        ? assets.filter((a) => canMergeDuplicateHoldings(asset, a, dictionaryMap))
        : [],
    [assets, asset, dictionaryMap],
  );
  const dict = asset ? dictionaryMap[asset.canonicalId] : undefined;
  const metrics = asset && summary ? summary.metricsByAssetId[asset.id] : undefined;
  const rentals = useMemo(
    () => (asset ? rentalsByAsset[asset.id] ?? [] : []),
    [asset, rentalsByAsset],
  );

  // Interactive chart state
  const [priceRange, setPriceRange] = useState<NavRangeKey>('3M');
  const [scrubIndex, setScrubIndex] = useState<number | null>(null);
  const [isScrubbingChart, setIsScrubbingChart] = useState(false);
  const [isFetchingKline, setIsFetchingKline] = useState(false);

  // Rental Yield section toggle: Stock Events amber Chart vs Timeline List
  const [yieldView, setYieldView] = useState<'CHART' | 'LIST'>('CHART');
  const [timelineExpanded, setTimelineExpanded] = useState(false);

  // Overflow action sheet & modals
  const [showActionsSheet, setShowActionsSheet] = useState(false);
  const [showMergeModal, setShowMergeModal] = useState(false);
  const [showPurposeModal, setShowPurposeModal] = useState(false);

  // Quick Cost & Details Edit Modal
  const [showCostModal, setShowCostModal] = useState(false);
  const [editCostYuan, setEditCostYuan] = useState('');
  const [editPlatform, setEditPlatform] = useState<PlatformCode>('BUFF');
  const [editPurchaseDateStr, setEditPurchaseDateStr] = useState('');
  const [editWearRaw, setEditWearRaw] = useState('');
  const [editSeedStr, setEditSeedStr] = useState('');
  const [editPhaseTag, setEditPhaseTag] = useState('');
  const [editNotes, setEditNotes] = useState('');

  // Manual Status Override Modal
  const [showStatusModal, setShowStatusModal] = useState(false);
  const [editStatus, setEditStatus] =
    useState<Exclude<AssetStatus, 'SETTLED'>>('IN_INVENTORY');
  const [editCooldownDays, setEditCooldownDays] = useState('8');

  // Manual Floor Price Override Modal
  const [showFloorModal, setShowFloorModal] = useState(false);
  const [editFloorYuan, setEditFloorYuan] = useState('');

  // Unified Order Editor (Create Rental / Create Sell / Edit Rental / Edit Settlement)
  const [orderModalOpen, setOrderModalOpen] = useState(false);
  const [orderModalKind, setOrderModalKind] = useState<'RENTAL' | 'SELL'>('RENTAL');
  const [editingRental, setEditingRental] = useState<RentalOrderRecord | null>(null);
  const [editingTrade, setEditingTrade] = useState<TradeOrderRecord | null>(null);
  const [editingSettlementAsset, setEditingSettlementAsset] =
    useState<AssetRecord | null>(null);

  // Bind inventory stickers modal
  const [showStickerModal, setShowStickerModal] = useState(false);
  const [stickerSearch, setStickerSearch] = useState('');
  const [onlyStickersFilter, setOnlyStickersFilter] = useState(true);
  const [selectedStickerQty, setSelectedStickerQty] = useState<
    Record<string, number>
  >({});

  const attachedStickers = useMemo(
    () => parseAttachedStickers(asset?.stickersJson ?? null),
    [asset?.stickersJson],
  );
  const attachedStickersTotalCents = useMemo(
    () => attachedStickers.reduce((sum, s) => sum + Math.max(0, s.costCents), 0),
    [attachedStickers],
  );
  const canBindStickers = !isStickerOrAttachmentItem(dict);

  const stickerGroups = useMemo(() => {
    if (!asset) return [];
    const q = stickerSearch.trim().toLowerCase();
    const map = new Map<
      string,
      {
        canonicalId: string;
        displayName: string;
        items: AssetRecord[];
        avgCostCents: number;
      }
    >();
    for (const item of assets) {
      if (item.id === asset.id || item.status === 'SETTLED') continue;
      const itemDict = dictionaryMap[item.canonicalId];
      if (onlyStickersFilter && !isStickerOrAttachmentItem(itemDict)) continue;
      const displayName = itemDisplayName(language, itemDict, item.canonicalId);
      if (q) {
        const hay = `${displayName} ${itemDict?.marketHashName ?? ''} ${itemDict?.cnName ?? ''}`.toLowerCase();
        if (!hay.includes(q)) continue;
      }
      const existing = map.get(item.canonicalId);
      if (existing) {
        existing.items.push(item);
      } else {
        map.set(item.canonicalId, {
          canonicalId: item.canonicalId,
          displayName,
          items: [item],
          avgCostCents: 0,
        });
      }
    }
    return Array.from(map.values())
      .map((g) => {
        g.items.sort((a, b) => a.purchaseTime - b.purchaseTime);
        const total = g.items.reduce(
          (s, x) => s + Math.max(0, x.purchaseCostCents),
          0,
        );
        return {
          ...g,
          avgCostCents:
            g.items.length > 0 ? Math.round(total / g.items.length) : 0,
        };
      })
      .sort((a, b) => a.displayName.localeCompare(b.displayName));
  }, [assets, asset, dictionaryMap, onlyStickersFilter, stickerSearch, language]);

  const stickerSelection = useMemo(() => {
    const ids: string[] = [];
    let costCents = 0;
    for (const g of stickerGroups) {
      const qty = Math.min(
        g.items.length,
        Math.max(0, selectedStickerQty[g.canonicalId] ?? 0),
      );
      for (let i = 0; i < qty; i += 1) {
        ids.push(g.items[i].id);
        costCents += Math.max(0, g.items[i].purchaseCostCents);
      }
    }
    return { ids, count: ids.length, costCents };
  }, [stickerGroups, selectedStickerQty]);

  useEffect(() => {
    if (!asset || priceRange !== '1D') return;
    void syncItemIntradayPrices(asset.canonicalId, false).catch(() => {});
  }, [asset, priceRange, syncItemIntradayPrices]);

  const hasAnyPriceHistory = useMemo(() => {
    if (!asset) return false;
    return (
      (itemPriceHistory[asset.canonicalId]?.length ?? 0) >= 2 ||
      (itemIntradayPrices[asset.canonicalId]?.length ?? 0) >= 2
    );
  }, [asset, itemIntradayPrices, itemPriceHistory]);

  const priceSeries = useMemo(() => {
    if (!asset || !metrics) return null;
    return buildAssetPriceSeries({
      history: itemPriceHistory[asset.canonicalId],
      intradayHistory: itemIntradayPrices[asset.canonicalId],
      liveFloorCents: metrics.marketFloorValueCents,
      purchaseCostCents: asset.purchaseCostCents,
      purchaseTime: asset.purchaseTime,
      status: asset.status,
      settledPriceCents: asset.settledNetCents,
      settledTime: asset.settledTime,
      range: priceRange,
      nowSec: lastRefreshedAt,
    });
  }, [asset, itemIntradayPrices, itemPriceHistory, lastRefreshedAt, metrics, priceRange]);

  const rentalSeries = useMemo(
    () => buildAssetRentalSeries(rentals, language),
    [language, rentals],
  );

  if (!asset || !metrics || !priceSeries) {
    return (
      <View style={styles.notFoundWrap}>
        <Text style={styles.notFoundText}>{t(copy.notFound)}</Text>
      </View>
    );
  }

  const displayName = itemDisplayName(language, dict, asset.canonicalId);
  const showEnglishSub =
    language === 'zh-CN' &&
    Boolean(dict?.marketHashName) &&
    dict?.marketHashName !== displayName;

  const statusInfo = statusMeta[asset.status];
  const isUnlinked =
    asset.costSource === 'UNLINKED' || asset.purchaseCostCents <= 0;

  const closeOrderModal = () => {
    setOrderModalOpen(false);
    setEditingRental(null);
    setEditingTrade(null);
    setEditingSettlementAsset(null);
  };

  const openCreateRental = () => {
    setEditingRental(null);
    setEditingTrade(null);
    setEditingSettlementAsset(null);
    setOrderModalKind('RENTAL');
    setOrderModalOpen(true);
  };

  const openCreateSell = () => {
    setEditingRental(null);
    setEditingTrade(null);
    setEditingSettlementAsset(null);
    setOrderModalKind('SELL');
    setOrderModalOpen(true);
  };

  const openEditRental = (r: RentalOrderRecord) => {
    setEditingTrade(null);
    setEditingSettlementAsset(null);
    setEditingRental(r);
    setOrderModalKind('RENTAL');
    setOrderModalOpen(true);
  };

  const openEditSettlement = () => {
    const latestSale = tradeOrders
      .filter(
        (o) =>
          o.assetId === asset.id &&
          (o.direction === 'SELL' || o.direction === 'BUYOUT') &&
          o.matchConfidence !== 'IGNORED',
      )
      .sort((a, b) => b.tradeTime - a.tradeTime)[0];
    setEditingRental(null);
    if (latestSale) {
      setEditingSettlementAsset(null);
      setEditingTrade(latestSale);
    } else {
      setEditingTrade(null);
      setEditingSettlementAsset(asset);
    }
    setOrderModalKind('SELL');
    setOrderModalOpen(true);
  };

  const openCostModal = () => {
    setEditCostYuan(
      asset.purchaseCostCents > 0
        ? (asset.purchaseCostCents / 100).toFixed(2)
        : '',
    );
    setEditPlatform(asset.purchasePlatform ?? 'BUFF');
    setEditPurchaseDateStr(formatShortDate(asset.purchaseTime));
    setEditWearRaw(asset.paintWearRaw ?? '');
    setEditSeedStr(asset.paintSeed !== null ? String(asset.paintSeed) : '');
    setEditPhaseTag(asset.phaseTag ?? '');
    setEditNotes(asset.notes ?? '');
    setShowCostModal(true);
  };

  const handleSaveCost = () => {
    const cents = yuanToCents(editCostYuan);
    if (cents <= 0) {
      Alert.alert(t(copy.invalidCost), t(copy.costPositive));
      return;
    }
    const parsedTime = parseDateInputToSec(editPurchaseDateStr);
    if (parsedTime === null) {
      Alert.alert(t(copy.invalidInput), t(copy.invalidDate));
      return;
    }
    const trimmedWear = editWearRaw.trim();
    if (trimmedWear) {
      const parsedWear = Number(trimmedWear);
      if (
        !/^(?:0(?:\.\d+)?|1(?:\.0+)?|\.\d+)$/.test(trimmedWear) ||
        !Number.isFinite(parsedWear) ||
        parsedWear < 0 ||
        parsedWear > 1
      ) {
        Alert.alert(t(copy.invalidInput), t(copy.invalidWear));
        return;
      }
    }
    const parsedSeed = editSeedStr.trim()
      ? Number.parseInt(editSeedStr.trim(), 10)
      : null;
    if (
      parsedSeed !== null &&
      (!Number.isInteger(parsedSeed) || parsedSeed < 0 || parsedSeed > 1000)
    ) {
      Alert.alert(t(copy.invalidInput), t(copy.invalidSeed));
      return;
    }
    updateAssetCost({
      assetId: asset.id,
      purchaseCostCents: cents,
      purchaseTime: parsedTime,
      purchasePlatform: editPlatform,
      notes: editNotes.trim() || null,
      paintWearRaw: trimmedWear || null,
      paintSeed: parsedSeed,
      phaseTag: editPhaseTag.trim() || null,
    });
    setShowCostModal(false);
  };

  const openStatusModal = () => {
    setEditStatus(asset.status === 'SETTLED' ? 'IN_INVENTORY' : asset.status);
    const remainDays =
      asset.cooldownUntil && asset.cooldownUntil > lastRefreshedAt
        ? Math.max(1, Math.ceil((asset.cooldownUntil - lastRefreshedAt) / 86400))
        : 8;
    setEditCooldownDays(String(remainDays));
    setShowStatusModal(true);
  };

  const handleSaveStatus = () => {
    let cooldownUntil: number | null = null;
    if (editStatus === 'COOLDOWN') {
      const days = Number.parseFloat(editCooldownDays.trim());
      if (!Number.isFinite(days) || days <= 0) {
        Alert.alert(t(copy.invalidInput), t(copy.invalidCooldownDays));
        return;
      }
      cooldownUntil = Math.floor(Date.now() / 1000) + Math.round(days * 86400);
    }
    updateAssetStatus({
      assetId: asset.id,
      status: editStatus,
      cooldownUntil,
    });
    setShowStatusModal(false);
  };

  const openStickerModal = () => {
    setStickerSearch('');
    setOnlyStickersFilter(true);
    setSelectedStickerQty({});
    setShowStickerModal(true);
  };

  const adjustStickerQty = (canonicalId: string, max: number, delta: number) => {
    setSelectedStickerQty((prev) => {
      const cur = prev[canonicalId] ?? 0;
      const next = Math.max(0, Math.min(max, cur + delta));
      if (next === 0) {
        const nextMap = { ...prev };
        delete nextMap[canonicalId];
        return nextMap;
      }
      return { ...prev, [canonicalId]: next };
    });
  };

  const handleConfirmBindStickers = () => {
    if (stickerSelection.ids.length === 0) return;
    try {
      const res = attachStickers(asset.id, stickerSelection.ids);
      setShowStickerModal(false);
      setSelectedStickerQty({});
      Alert.alert(
        t(copy.bindStickers),
        t(copy.bindStickerSuccess, res.attachedCount, formatCents(res.addedCostCents)),
      );
    } catch (err) {
      Alert.alert(
        t(copy.invalidInput),
        localizeErrorMessage(language, err),
      );
    }
  };

  const handleDetachSticker = (rec: AttachedStickerRecord) => {
    Alert.alert(
      t(copy.detachStickerConfirmTitle),
      t(copy.detachStickerConfirmBody, rec.name, formatCents(rec.costCents)),
      [
        { text: t(copy.cancel), style: 'cancel' },
        {
          text: t(copy.detachSticker),
          onPress: () => {
            try {
              detachSticker(asset.id, rec.id);
            } catch (err) {
              Alert.alert(
                t(copy.correctionFailed),
                localizeErrorMessage(language, err),
              );
            }
          },
        },
      ],
    );
  };

  const handleSaveManualFloor = () => {
    const floorCents = yuanToCents(editFloorYuan);
    if (floorCents <= 0) {
      Alert.alert(t(copy.invalidPrice), t(copy.pricePositive));
      return;
    }
    setManualFloorPrice(asset.canonicalId, floorCents);
    setShowFloorModal(false);
  };

  const handleRemoveFromLedger = () => {
    Alert.alert(
      t(copy.removeItem),
      t(copy.removeDetails, displayName),
      [
        { text: t(copy.cancel), style: 'cancel' },
        {
          text: t(copy.confirmRemove),
          style: 'destructive',
          onPress: () => {
            removeAsset(asset.id);
            router.back();
          },
        },
      ],
    );
  };

  const handleUndoSale = () => {
    Alert.alert(t(copy.undoSale), t(copy.undoSaleDetails), [
      { text: t(copy.cancel), style: 'cancel' },
      {
        text: t(copy.undoSale),
        onPress: () => {
          try {
            undoSale(asset.id);
          } catch {
            Alert.alert(t(copy.correctionFailed));
          }
        },
      },
    ]);
  };

  const handleSelectPurpose = (choice: AssetPurposeChoice) => {
    setShowPurposeModal(false);
    if (choice === 'PERSONAL') {
      Alert.alert(
        t(holdingsCopy.personalRemoveTitle),
        t(holdingsCopy.personalRemoveSingleBody, displayName),
        [
          { text: t(copy.cancel), style: 'cancel' },
          {
            text: t(holdingsCopy.personalRemoveConfirm),
            style: 'destructive',
            onPress: () => {
              removeAsset(asset.id, '自用移出账本');
              router.back();
            },
          },
        ],
      );
      return;
    }
    updateAssetPurpose(asset.id, choice);
  };

  const handleFetchSingleKline = async () => {
    if (isFetchingKline) return;
    setIsFetchingKline(true);
    try {
      const res = await syncItemPriceHistory(asset.canonicalId);
      if (res.totalPointsSaved > 0) {
        Alert.alert(
          t(copy.fetchItemKline),
          t(copy.klineSyncedToast, res.totalPointsSaved),
        );
      } else {
        Alert.alert(
          t(copy.fetchItemKline),
          res.warningMessage
            ? localizeErrorMessage(language, res.warningMessage)
            : t(copy.klineEmptyToast),
        );
      }
    } catch (err) {
      Alert.alert(
        t(copy.fetchItemKline),
        localizeErrorMessage(language, err),
      );
    } finally {
      setIsFetchingKline(false);
    }
  };

  const currentPurpose = getAssetHoldingPurpose(asset);
  const purposeMeta = holdingPurposeMeta[currentPurpose];

  // Scrubbing overrides hero price + delta cleanly
  const scrubPoint =
    scrubIndex !== null &&
    scrubIndex >= 0 &&
    scrubIndex < priceSeries.points.length
      ? priceSeries.points[scrubIndex]
      : null;

  const displayPriceCents = scrubPoint
    ? scrubPoint.priceCents
    : metrics.effectiveValueCents;

  const periodDeltaCents = scrubPoint
    ? scrubPoint.priceCents - priceSeries.startPriceCents
    : priceSeries.deltaCents;
  const periodDeltaPct = scrubPoint
    ? priceSeries.startPriceCents > 0
      ? (periodDeltaCents / priceSeries.startPriceCents) * 100
      : null
    : priceSeries.deltaPct;
  const periodPositive = periodDeltaCents >= 0;
  const periodColor = periodPositive ? COLORS.green : COLORS.red;
  const periodSoftBg = periodPositive ? COLORS.greenSoft : COLORS.redSoft;
  const periodArrow = periodPositive ? '↑' : '↓';
  const periodPctStr =
    periodDeltaPct !== null
      ? ` (${periodDeltaPct >= 0 ? '+' : ''}${periodDeltaPct.toFixed(1)}%)`
      : '';
  const periodContextLabel = scrubPoint ? scrubPoint.date : priceRange;

  // vs. Cost delta for hero second line
  const vsCostDeltaCents = !isUnlinked
    ? displayPriceCents - asset.purchaseCostCents
    : null;
  const vsCostPct =
    !isUnlinked && asset.purchaseCostCents > 0 && vsCostDeltaCents !== null
      ? (vsCostDeltaCents / asset.purchaseCostCents) * 100
      : null;
  const vsCostPositive = (vsCostDeltaCents ?? 0) >= 0;
  const vsCostColor =
    vsCostDeltaCents === null
      ? COLORS.textMuted
      : vsCostPositive
        ? COLORS.green
        : COLORS.red;

  // Portfolio weight for Stock Events donut ring
  const portfolioNavCents = summary?.navFloorCents ?? 0;
  const portfolioWeightRatio =
    asset.status !== 'SETTLED' && portfolioNavCents > 0
      ? Math.max(0, Math.min(1, metrics.effectiveValueCents / portfolioNavCents))
      : Math.max(0, Math.min(1, metrics.paybackRatio ?? 0));
  const ringSecondaryText =
    asset.status !== 'SETTLED' && portfolioNavCents > 0
      ? t(copy.portfolioShareLabel, (portfolioWeightRatio * 100).toFixed(1))
      : `${(portfolioWeightRatio * 100).toFixed(0)}%`;

  // Price & Total P&L percentages
  const pricePnlPct =
    !isUnlinked && asset.purchaseCostCents > 0 && metrics.principalPnlCents !== null
      ? (metrics.principalPnlCents / asset.purchaseCostCents) * 100
      : null;
  const totalPnlPct =
    !isUnlinked && asset.purchaseCostCents > 0 && metrics.totalPnlCents !== null
      ? (metrics.totalPnlCents / asset.purchaseCostCents) * 100
      : null;

  // Holding period 3-segment percentages
  const totalDays = Math.max(metrics.holdingDays, 0.1);
  const rentPct = (metrics.rentingDays / totalDays) * 100;
  const cdPct = (metrics.cooldownDays / totalDays) * 100;
  const idlePct = Math.max(0, 100 - rentPct - cdPct);

  // Timeline visibility (compact by default)
  const totalTimelineCount =
    rentals.length + 1 + (asset.status === 'SETTLED' && asset.settledTime ? 1 : 0);
  const activeYieldView =
    rentalSeries.length === 0 ? 'LIST' : yieldView;
  const visibleRentals = timelineExpanded
    ? rentals
    : rentals.slice(0, DEFAULT_TIMELINE_VISIBLE);
  const hiddenRentalCount = Math.max(0, rentals.length - visibleRentals.length);

  const exactWearStr = asset.paintWearRaw
    ? asset.paintWearRaw
    : asset.paintWear !== null
      ? asset.paintWear.toFixed(8)
      : null;

  const statusBadgeText = `${t(statusInfo.label)}${
    asset.status === 'RENTING' && metrics.activeRental
      ? ` · ${formatCountdown(metrics.activeRental.expectedEndTime, lastRefreshedAt, t)}`
      : asset.status === 'COOLDOWN' && asset.cooldownUntil
        ? ` · ${formatCountdown(asset.cooldownUntil, lastRefreshedAt, t)}`
        : asset.status === 'SETTLED' && asset.settledType
          ? ` · ${t(SETTLED_META[asset.settledType])}`
          : ''
  }`;

  return (
    <View style={styles.screen}>
      <Stack.Screen
        options={{
          title: shortHeaderTitle(displayName),
          headerRight: () => (
            <View style={styles.headerActions}>
              <Pressable
                hitSlop={10}
                onPress={openCostModal}
                style={styles.headerIconBtn}
                accessibilityRole="button"
                accessibilityLabel={t(copy.editCostAndTraits)}
              >
                <Ionicons
                  name="create-outline"
                  size={20}
                  color={COLORS.textSecondary}
                />
              </Pressable>
              <Pressable
                hitSlop={10}
                onPress={() => setShowActionsSheet(true)}
                style={styles.headerIconBtn}
                accessibilityRole="button"
                accessibilityLabel={language === 'en' ? 'More actions' : '更多操作'}
              >
                <Ionicons
                  name="ellipsis-horizontal"
                  size={20}
                  color={COLORS.textPrimary}
                />
              </Pressable>
            </View>
          ),
        }}
      />

      <ScrollView
        style={styles.container}
        contentContainerStyle={styles.content}
        scrollEnabled={!isScrubbingChart}
      >
        {/* 1. Stock Events Hero: Title + Huge Price + Full-Bleed K-Line Chart */}
        <View style={styles.heroSection}>
          <Text style={styles.heroTitle}>{displayName}</Text>
          {showEnglishSub ? (
            <Text style={styles.heroSubTitle} numberOfLines={1}>
              {dict?.marketHashName}
            </Text>
          ) : null}

          <View style={styles.heroPriceBlock}>
            <Text style={styles.heroPrice}>
              {formatCents(displayPriceCents)}
            </Text>

            {priceSeries.hasCurveData ? (
              <View style={styles.heroDeltaRow}>
                <Text style={[styles.heroDeltaPrimary, { color: periodColor }]}>
                  {`${periodArrow} ${formatCents(Math.abs(periodDeltaCents))}${periodPctStr}`}
                </Text>
                <Text style={styles.heroDeltaContext}>{periodContextLabel}</Text>
              </View>
            ) : null}

            {vsCostDeltaCents !== null ? (
              <View style={styles.heroDeltaRow}>
                <Text style={[styles.heroDeltaSecondary, { color: vsCostColor }]}>
                  {`${vsCostPositive ? '↑' : '↓'} ${formatCents(Math.abs(vsCostDeltaCents))}${
                    vsCostPct !== null
                      ? ` (${vsCostPct >= 0 ? '+' : ''}${vsCostPct.toFixed(1)}%)`
                      : ''
                  }`}
                </Text>
                <Text style={styles.heroDeltaContext}>{t(copy.vsCostLabel)}</Text>
              </View>
            ) : null}
          </View>

          {isUnlinked ? (
            <Pressable style={styles.orphanBanner} onPress={openCostModal}>
              <Ionicons name="alert-circle" size={16} color={COLORS.red} />
              <Text style={styles.orphanBannerText}>{t(copy.unlinkedRental)}</Text>
              <Ionicons name="chevron-forward" size={14} color={COLORS.red} />
            </Pressable>
          ) : null}

          {/* Full-Bleed K-Line Chart with Dashed Buy Cost Line */}
          {priceSeries.hasCurveData ? (
            <AssetPriceChart
              points={priceSeries.points}
              accentColor={periodColor}
              purchaseCostCents={priceSeries.purchaseCostCents}
              purchasePointIndex={priceSeries.purchasePointIndex}
              costLineLabel={t(copy.costLineLabel)}
              scrubIndex={scrubIndex}
              onScrubIndexChange={setScrubIndex}
              onScrubActiveChange={setIsScrubbingChart}
            />
          ) : (
            <View style={styles.emptyChartBox}>
              <View style={styles.emptyChartTextWrap}>
                <Ionicons
                  name="trending-up-outline"
                  size={16}
                  color={COLORS.textMuted}
                />
                <Text style={styles.emptyChartHint}>{t(copy.noKlineHint)}</Text>
              </View>
              <Pressable
                style={[
                  styles.emptyChartBtn,
                  isFetchingKline && { opacity: 0.6 },
                ]}
                disabled={isFetchingKline}
                onPress={() => void handleFetchSingleKline()}
              >
                {isFetchingKline ? (
                  <ActivityIndicator size="small" color={COLORS.textPrimary} />
                ) : null}
                <Text style={styles.emptyChartBtnText}>
                  {isFetchingKline
                    ? t(copy.fetchingKline)
                    : t(copy.fetchItemKline)}
                </Text>
              </Pressable>
            </View>
          )}

          {priceSeries.hasCurveData || hasAnyPriceHistory ? (
            <View style={styles.rangeRow}>
              {NAV_RANGE_KEYS.map((key) => {
                const active = priceRange === key;
                return (
                  <Pressable
                    key={key}
                    onPress={() => {
                      setScrubIndex(null);
                      setPriceRange(key);
                    }}
                    style={[
                      styles.rangePill,
                      active && { backgroundColor: periodSoftBg },
                    ]}
                  >
                    <Text
                      style={[
                        styles.rangePillText,
                        active && { color: periodColor, fontWeight: '700' },
                      ]}
                    >
                      {key}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          ) : null}

          {/* Stock Events Pill Primary Actions */}
          <View style={styles.actionBar}>
            <Pressable style={styles.primaryPillBtn} onPress={openCreateRental}>
              <Ionicons
                name="add"
                size={18}
                color={isDark ? '#06121E' : COLORS.onColorText}
              />
              <Text style={styles.primaryPillText}>{t(copy.addRental)}</Text>
            </Pressable>

            <Pressable
              style={styles.secondaryPillBtn}
              onPress={
                asset.status === 'SETTLED' ? openEditSettlement : openCreateSell
              }
            >
              <Ionicons
                name={
                  asset.status === 'SETTLED'
                    ? 'create-outline'
                    : 'checkmark-done-outline'
                }
                size={16}
                color={COLORS.textPrimary}
              />
              <Text style={styles.secondaryPillText}>
                {asset.status === 'SETTLED' ? t(copy.editSale) : t(copy.settle)}
              </Text>
            </Pressable>
          </View>
        </View>

        <View style={styles.sectionDivider} />

        {/* 2. Your Position (Stock Events Holdings + Donut Ring + Price Ranges) */}
        <View style={styles.section}>
          <Text style={styles.sectionHeading}>{t(copy.yourPositionTitle)}</Text>

          <View style={styles.positionBody}>
            <View style={styles.positionRows}>
              <Pressable style={styles.kvRow} onPress={openCostModal}>
                <Text style={styles.kvLabel}>{t(copy.purchaseCost)}</Text>
                <View style={styles.kvValueRow}>
                  <Text style={styles.kvValue}>
                    {isUnlinked
                      ? t(copy.missingCost)
                      : formatCents(asset.purchaseCostCents)}
                  </Text>
                  <Ionicons
                    name="chevron-forward"
                    size={13}
                    color={COLORS.textMuted}
                  />
                </View>
              </Pressable>

              <View style={styles.kvRow}>
                <Text style={styles.kvLabel}>{t(copy.principalPnl)}</Text>
                <Text
                  style={[
                    styles.kvValue,
                    {
                      color:
                        metrics.principalPnlCents === null
                          ? COLORS.textMuted
                          : metrics.principalPnlCents >= 0
                            ? COLORS.green
                            : COLORS.red,
                    },
                  ]}
                >
                  {metrics.principalPnlCents !== null
                    ? `${formatCents(metrics.principalPnlCents, { showSign: true })}${
                        pricePnlPct !== null
                          ? ` (${pricePnlPct >= 0 ? '+' : ''}${pricePnlPct.toFixed(1)}%)`
                          : ''
                      }`
                    : '--'}
                </Text>
              </View>

              <View style={styles.kvRow}>
                <Text style={styles.kvLabel}>{t(copy.totalPnl)}</Text>
                <Text
                  style={[
                    styles.kvValue,
                    {
                      color:
                        metrics.totalPnlCents === null
                          ? COLORS.textMuted
                          : metrics.totalPnlCents >= 0
                            ? COLORS.green
                            : COLORS.red,
                    },
                  ]}
                >
                  {metrics.totalPnlCents !== null
                    ? `${formatCents(metrics.totalPnlCents, { showSign: true })}${
                        totalPnlPct !== null
                          ? ` (${totalPnlPct >= 0 ? '+' : ''}${totalPnlPct.toFixed(1)}%)`
                          : ''
                      }`
                    : '--'}
                </Text>
              </View>

              <View style={[styles.kvRow, styles.kvRowLast]}>
                <View style={{ flexShrink: 1 }}>
                  <Text style={styles.kvLabel}>{t(copy.comprehensiveApr)}</Text>
                  {metrics.isShortSample ? (
                    <Text style={styles.kvSubNote}>{t(copy.shortHolding)}</Text>
                  ) : null}
                </View>
                <Text
                  style={[
                    styles.kvValue,
                    {
                      color:
                        metrics.comprehensiveApr === null
                          ? COLORS.textMuted
                          : metrics.comprehensiveApr >= 0
                            ? COLORS.green
                            : COLORS.red,
                    },
                  ]}
                >
                  {formatPercent(metrics.comprehensiveApr, { showSign: true })}
                </Text>
              </View>
            </View>

            <PositionDonutRing
              ratio={portfolioWeightRatio}
              primaryText={formatCents(metrics.effectiveValueCents)}
              secondaryText={ringSecondaryText}
              accentColor={
                asset.status === 'SETTLED'
                  ? COLORS.amber
                  : (metrics.totalPnlCents ?? 0) >= 0
                    ? COLORS.green
                    : COLORS.red
              }
            />
          </View>

          {priceSeries.hasCurveData &&
          priceSeries.weekLowCents !== null &&
          priceSeries.weekHighCents !== null ? (
            <View style={styles.rangesWrap}>
              <RangeStatRow
                label={t(copy.weekRangeLabel)}
                lowCents={priceSeries.weekLowCents}
                highCents={priceSeries.weekHighCents}
                currentCents={metrics.effectiveValueCents}
              />
              {priceSeries.yearLowCents !== null &&
              priceSeries.yearHighCents !== null ? (
                <RangeStatRow
                  label={t(copy.yearRangeLabel)}
                  lowCents={priceSeries.yearLowCents}
                  highCents={priceSeries.yearHighCents}
                  currentCents={metrics.effectiveValueCents}
                />
              ) : null}
            </View>
          ) : null}
        </View>

        <View style={styles.sectionDivider} />

        {/* 3. Rental Yield (Stock Events Dividends: Big APR + Amber Chart / List Toggle + 2x2 Grid) */}
        <View style={styles.section}>
          <Text style={styles.sectionHeading}>{t(copy.rentalYieldTitle)}</Text>

          <View style={styles.yieldHeroRow}>
            <View style={styles.yieldHeroLeft}>
              <Text style={styles.yieldHeroValue}>
                {formatPercent(metrics.realizedRentalApr)}
              </Text>
              <Text style={styles.yieldHeroCaption}>
                {t(copy.yieldSubtitle)}
              </Text>
            </View>
            <View
              style={[
                styles.yieldStatusPill,
                { backgroundColor: statusInfo.bg },
              ]}
            >
              <Text
                style={[styles.yieldStatusText, { color: statusInfo.color }]}
              >
                {statusBadgeText}
              </Text>
            </View>
          </View>

          <View style={styles.viewToggleRow}>
            {rentalSeries.length > 0 ? (
              <Pressable
                style={[
                  styles.viewTogglePill,
                  activeYieldView === 'CHART' && styles.viewTogglePillActive,
                ]}
                onPress={() => setYieldView('CHART')}
              >
                <Ionicons
                  name="trending-up-outline"
                  size={14}
                  color={
                    activeYieldView === 'CHART'
                      ? COLORS.amber
                      : COLORS.textSecondary
                  }
                />
                <Text
                  style={[
                    styles.viewToggleText,
                    activeYieldView === 'CHART' && styles.viewToggleTextActive,
                  ]}
                >
                  {t(copy.viewChart)}
                </Text>
              </Pressable>
            ) : null}
            <Pressable
              style={[
                styles.viewTogglePill,
                activeYieldView === 'LIST' && styles.viewTogglePillActive,
              ]}
              onPress={() => setYieldView('LIST')}
            >
              <Ionicons
                name="list-outline"
                size={14}
                color={
                  activeYieldView === 'LIST'
                    ? COLORS.amber
                    : COLORS.textSecondary
                }
              />
              <Text
                style={[
                  styles.viewToggleText,
                  activeYieldView === 'LIST' && styles.viewToggleTextActive,
                ]}
              >
                {t(copy.viewTimeline, totalTimelineCount)}
              </Text>
            </Pressable>
          </View>

          {activeYieldView === 'CHART' ? (
            rentalSeries.length > 0 ? (
              <AssetRentalChart points={rentalSeries} />
            ) : (
              <Text style={styles.emptyYieldText}>{t(copy.noRentalsYet)}</Text>
            )
          ) : (
            <View style={styles.timelineBlock}>
              <Text style={styles.timelineHint}>{t(copy.tapRowToEdit)}</Text>

              {asset.status === 'SETTLED' && asset.settledTime ? (
                <Pressable
                  style={styles.timelineItem}
                  onPress={openEditSettlement}
                >
                  <View
                    style={[
                      styles.timelineDot,
                      { backgroundColor: COLORS.amber },
                    ]}
                  />
                  <View style={styles.timelineContent}>
                    <View style={styles.timelineRow}>
                      <Text style={styles.timelineTitle}>
                        {t(copy.settlementPrefix)}
                        {asset.settledType
                          ? t(SETTLED_META[asset.settledType])
                          : t(copy.closed)}
                      </Text>
                      <Text style={styles.timelineMoney}>
                        +{formatCents(asset.settledNetCents ?? 0)}
                      </Text>
                    </View>
                    <Text style={styles.timelineSub}>
                      {t(
                        copy.settlementSummary,
                        formatShortDate(asset.settledTime),
                        formatCents(asset.settledNetCents ?? 0),
                      )}
                    </Text>
                  </View>
                </Pressable>
              ) : null}

              {visibleRentals.map((r) => {
                const isC5Subleased = Boolean(r.isSubleased);
                const subleaseRewardCents = r.subleaseRewardCents ?? 0;
                return (
                  <Pressable
                    key={r.id}
                    style={styles.timelineItem}
                    onPress={() => openEditRental(r)}
                  >
                    <View
                      style={[
                        styles.timelineDot,
                        {
                          backgroundColor:
                            r.status === 'ACTIVE'
                              ? COLORS.green
                              : COLORS.textSecondary,
                        },
                      ]}
                    />
                    <View style={styles.timelineContent}>
                      <View style={styles.timelineRow}>
                        <View style={styles.timelineTitleWrap}>
                          <Text style={styles.timelineTitle} numberOfLines={2}>
                            {t(
                              copy.rentalSummary,
                              t(PLATFORM_META[r.platform].short),
                              r.leaseDays,
                              formatCents(r.dailyRentCents),
                            )}
                          </Text>
                          {isC5Subleased ? (
                            <View style={styles.subleaseTag}>
                              <Text style={styles.subleaseTagText}>
                                {t(copy.c5SubleasedTag)}
                              </Text>
                            </View>
                          ) : null}
                        </View>
                        <Text style={styles.timelineMoney}>
                          +{formatCents(r.netRentCents + r.compensationCents)}
                        </Text>
                      </View>
                      <Text style={styles.timelineSub}>
                        {formatShortDate(r.startTime)} →{' '}
                        {formatShortDate(r.actualReturnTime ?? r.expectedEndTime)}
                        {t(copy.feePrefix)} {formatCents(r.platformFeeCents)}
                        {subleaseRewardCents > 0
                          ? `${t(copy.subleaseRewardPrefix)} ${formatCents(subleaseRewardCents)}`
                          : ''}
                        {r.compensationCents > 0
                          ? t(copy.compensation, formatCents(r.compensationCents))
                          : ''}
                      </Text>
                    </View>
                  </Pressable>
                );
              })}

              {rentals.length > DEFAULT_TIMELINE_VISIBLE ? (
                <Pressable
                  style={styles.expandTimelineBtn}
                  onPress={() => setTimelineExpanded((prev) => !prev)}
                >
                  <Text style={styles.expandTimelineText}>
                    {timelineExpanded
                      ? t(copy.collapseEntries)
                      : t(copy.showAllEntries, rentals.length)}
                  </Text>
                  <Ionicons
                    name={timelineExpanded ? 'chevron-up' : 'chevron-down'}
                    size={14}
                    color={COLORS.textSecondary}
                  />
                </Pressable>
              ) : null}

              {hiddenRentalCount === 0 || timelineExpanded ? (
                <Pressable style={styles.timelineItem} onPress={openCostModal}>
                  <View
                    style={[
                      styles.timelineDot,
                      { backgroundColor: COLORS.textMuted },
                    ]}
                  />
                  <View style={styles.timelineContent}>
                    <View style={styles.timelineRow}>
                      <Text style={styles.timelineTitle}>
                        {t(copy.purchasePrefix)}
                        {asset.purchasePlatform
                          ? t(PLATFORM_META[asset.purchasePlatform].short)
                          : t(copy.missingCost)}
                      </Text>
                      <Text style={styles.timelineCost}>
                        {isUnlinked
                          ? t(copy.missingCost)
                          : formatCents(-asset.purchaseCostCents)}
                      </Text>
                    </View>
                    <Text style={styles.timelineSub}>
                      {t(
                        copy.purchaseSource,
                        formatShortDate(asset.purchaseTime),
                        asset.costSource,
                      )}
                    </Text>
                  </View>
                </Pressable>
              ) : null}
            </View>
          )}

          {/* Stock Events 2x2 Yield Summary Grid */}
          <View style={styles.yieldMetricsGrid}>
            <View style={styles.yieldMetricCell}>
              <Text style={[styles.yieldMetricVal, { color: COLORS.green }]}>
                {formatCents(metrics.netRentEarnedCents)}
              </Text>
              <Text style={styles.yieldMetricLabel}>{t(copy.netRent)}</Text>
            </View>
            <View style={styles.yieldMetricCell}>
              <Text style={styles.yieldMetricVal}>{metrics.rentalCount}</Text>
              <Text style={styles.yieldMetricLabel}>
                {t(copy.rentalCountLabel)}
              </Text>
            </View>
            <View style={styles.yieldMetricCell}>
              <Text style={styles.yieldMetricVal}>
                {formatPercent(metrics.paybackRatio)}
              </Text>
              <Text style={styles.yieldMetricLabel}>{t(copy.payback)}</Text>
            </View>
            <View style={styles.yieldMetricCell}>
              <Text style={styles.yieldMetricVal}>
                {metrics.daysToPayback !== null
                  ? t(copy.paybackEstimate, metrics.daysToPayback)
                  : metrics.paybackRatio !== null && metrics.paybackRatio >= 1
                    ? t(copy.paidBack)
                    : '--'}
              </Text>
              <Text style={styles.yieldMetricLabel}>
                {t(copy.paybackRemainingLabel)}
              </Text>
            </View>
          </View>
        </View>

        <View style={styles.sectionDivider} />

        {/* 4. Holding Efficiency (Stock Events Expense Ratio Bar Style) */}
        <View style={styles.section}>
          <Text style={styles.sectionHeading}>
            {t(copy.holdingEfficiencyTitle)}
          </Text>

          <View style={styles.yieldHeroLeft}>
            <Text style={styles.yieldHeroValue}>
              {(metrics.occupancyRate * 100).toFixed(1)}%
            </Text>
            <Text style={styles.yieldHeroCaption}>
              {t(copy.occupancyLabel)}
            </Text>
          </View>

          <View style={styles.triTrack}>
            <View
              style={[
                styles.triSeg,
                { flex: Math.max(rentPct, 1), backgroundColor: COLORS.green },
              ]}
            />
            <View
              style={[
                styles.triSeg,
                { flex: Math.max(cdPct, 1), backgroundColor: COLORS.amber },
              ]}
            />
            <View
              style={[
                styles.triSeg,
                {
                  flex: Math.max(idlePct, 1),
                  backgroundColor: COLORS.borderActive,
                },
              ]}
            />
          </View>

          <View style={styles.triLegend}>
            <Text style={[styles.triLegendText, { color: COLORS.green }]}>
              {t(
                copy.rentedDays,
                metrics.rentingDays.toFixed(1),
                rentPct.toFixed(0),
              )}
            </Text>
            <Text style={[styles.triLegendText, { color: COLORS.amber }]}>
              {t(
                copy.cooldownDays,
                metrics.cooldownDays.toFixed(1),
                cdPct.toFixed(0),
              )}
            </Text>
            <Text
              style={[styles.triLegendText, { color: COLORS.textSecondary }]}
            >
              {t(
                copy.idleDays,
                metrics.idleDays.toFixed(1),
                idlePct.toFixed(0),
              )}
            </Text>
          </View>

          <Text style={styles.holdTotalSub}>
            {t(copy.daysHeld, metrics.holdingDays.toFixed(1))}
          </Text>
        </View>

        <View style={styles.sectionDivider} />

        {/* 5. Details & Attached Stickers (Stock Events About Section) */}
        <View style={styles.section}>
          <Text style={styles.sectionHeading}>{t(copy.detailsSectionTitle)}</Text>

          {asset.paintWear !== null ? (
            <View style={styles.wearSection}>
              <WearBar wear={asset.paintWear} height={4} />
            </View>
          ) : null}

          <View style={styles.detailsList}>
            {exactWearStr ? (
              <View style={styles.detailRow}>
                <Text style={styles.detailLabel}>{t(copy.floatRowLabel)}</Text>
                <Text style={styles.detailValue}>{exactWearStr}</Text>
              </View>
            ) : null}
            {asset.paintSeed !== null ? (
              <View style={styles.detailRow}>
                <Text style={styles.detailLabel}>{t(copy.seedRowLabel)}</Text>
                <Text style={styles.detailValue}>#{asset.paintSeed}</Text>
              </View>
            ) : null}
            {asset.phaseTag ? (
              <View style={styles.detailRow}>
                <Text style={styles.detailLabel}>{t(copy.variantRowLabel)}</Text>
                <Text style={styles.detailValue}>{asset.phaseTag}</Text>
              </View>
            ) : null}
            <View style={styles.detailRow}>
              <Text style={styles.detailLabel}>
                {t(copy.purchaseDateRowLabel)}
              </Text>
              <Text style={styles.detailValue}>
                {formatShortDate(asset.purchaseTime)}
              </Text>
            </View>
            {asset.purchasePlatform ? (
              <View style={styles.detailRow}>
                <Text style={styles.detailLabel}>
                  {t(copy.purchasePlatformRowLabel)}
                </Text>
                <Text style={styles.detailValue}>
                  {t(PLATFORM_META[asset.purchasePlatform].short)}
                </Text>
              </View>
            ) : null}
            {asset.notes ? (
              <View style={styles.detailRow}>
                <Text style={styles.detailLabel}>{t(copy.notesRowLabel)}</Text>
                <Text style={[styles.detailValue, styles.detailNoteValue]}>
                  {localizeStoredNote(language, asset.notes)}
                </Text>
              </View>
            ) : null}
          </View>

          {attachedStickers.length > 0 ? (
            <View style={styles.stickersBlock}>
              <Text style={styles.subSectionTitle}>
                {t(
                  copy.boundStickersTitle,
                  attachedStickers.length,
                  formatCents(attachedStickersTotalCents),
                )}
              </Text>
              {attachedStickers.map((stk) => (
                <View key={stk.id} style={styles.stickerRow}>
                  <ItemThumbnail
                    dict={dictionaryMap[stk.canonicalId]}
                    size={36}
                  />
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <Text style={styles.timelineTitle} numberOfLines={1}>
                      {stk.name}
                    </Text>
                    <Text style={styles.timelineSub}>
                      +{formatCents(stk.costCents)} ·{' '}
                      {formatShortDate(stk.attachedAt)}
                    </Text>
                  </View>
                  <Pressable
                    style={styles.detachBtn}
                    onPress={() => handleDetachSticker(stk)}
                  >
                    <Text style={styles.detachBtnText}>
                      {t(copy.detachSticker)}
                    </Text>
                  </Pressable>
                </View>
              ))}
            </View>
          ) : null}
        </View>
      </ScrollView>

      {/* Overflow Minimal Action Sheet */}
      <Modal
        visible={showActionsSheet}
        transparent
        animationType="fade"
        onRequestClose={() => setShowActionsSheet(false)}
      >
        <View style={styles.sheetBackdrop}>
          <Pressable
            style={StyleSheet.absoluteFill}
            onPress={() => setShowActionsSheet(false)}
          />
          <View style={styles.sheetCard}>
            <View style={styles.grabber} />
            <Text style={styles.sheetTitle}>{displayName}</Text>

            <Pressable
              style={styles.sheetItem}
              onPress={() => {
                setShowActionsSheet(false);
                openCostModal();
              }}
            >
              <Ionicons
                name="create-outline"
                size={18}
                color={COLORS.textPrimary}
              />
              <Text style={styles.sheetItemText}>
                {t(copy.editCostAndTraits)}
              </Text>
            </Pressable>

            <Pressable
              style={[styles.sheetItem, styles.sheetDivider]}
              onPress={() => {
                setShowActionsSheet(false);
                setShowPurposeModal(true);
              }}
            >
              <Ionicons
                name="pricetag-outline"
                size={18}
                color={purposeMeta.color}
              />
              <Text style={styles.sheetItemText}>
                {t(copy.assetPurposeAction)} · {t(purposeMeta.label)}
              </Text>
            </Pressable>

            {asset.status !== 'SETTLED' ? (
              <>
                <Pressable
                  style={[styles.sheetItem, styles.sheetDivider]}
                  onPress={() => {
                    setShowActionsSheet(false);
                    openStatusModal();
                  }}
                >
                  <Ionicons
                    name="swap-horizontal-outline"
                    size={18}
                    color={COLORS.textPrimary}
                  />
                  <Text style={styles.sheetItemText}>
                    {t(copy.adjustStatus)}
                  </Text>
                </Pressable>
                <Pressable
                  style={[styles.sheetItem, styles.sheetDivider]}
                  onPress={() => {
                    setShowActionsSheet(false);
                    setEditFloorYuan(
                      (metrics.marketFloorValueCents / 100).toFixed(2),
                    );
                    setShowFloorModal(true);
                  }}
                >
                  <Ionicons
                    name="pricetag-outline"
                    size={18}
                    color={COLORS.textPrimary}
                  />
                  <Text style={styles.sheetItemText}>{t(copy.editPrice)}</Text>
                </Pressable>
                <Pressable
                  style={[styles.sheetItem, styles.sheetDivider]}
                  onPress={() => {
                    setShowActionsSheet(false);
                    void handleFetchSingleKline();
                  }}
                >
                  <Ionicons
                    name="trending-up-outline"
                    size={18}
                    color={COLORS.textPrimary}
                  />
                  <Text style={styles.sheetItemText}>
                    {t(copy.fetchItemKline)}
                  </Text>
                </Pressable>
              </>
            ) : (
              <Pressable
                style={[styles.sheetItem, styles.sheetDivider]}
                onPress={() => {
                  setShowActionsSheet(false);
                  handleUndoSale();
                }}
              >
                <Ionicons
                  name="arrow-undo-outline"
                  size={18}
                  color={COLORS.amber}
                />
                <Text style={[styles.sheetItemText, { color: COLORS.amber }]}>
                  {t(copy.undoSale)}
                </Text>
              </Pressable>
            )}

            {canBindStickers ? (
              <Pressable
                style={[styles.sheetItem, styles.sheetDivider]}
                onPress={() => {
                  setShowActionsSheet(false);
                  openStickerModal();
                }}
              >
                <Ionicons
                  name="sparkles-outline"
                  size={18}
                  color={COLORS.textPrimary}
                />
                <Text style={styles.sheetItemText}>{t(copy.bindStickers)}</Text>
              </Pressable>
            ) : null}

            {duplicateCandidates.length > 0 ? (
              <Pressable
                style={[styles.sheetItem, styles.sheetDivider]}
                onPress={() => {
                  setShowActionsSheet(false);
                  setShowMergeModal(true);
                }}
              >
                <Ionicons
                  name="git-merge-outline"
                  size={18}
                  color={COLORS.textPrimary}
                />
                <Text style={styles.sheetItemText}>{t(copy.merge)}</Text>
              </Pressable>
            ) : null}

            <Pressable
              style={[styles.sheetItem, styles.sheetDivider]}
              onPress={() => {
                setShowActionsSheet(false);
                handleRemoveFromLedger();
              }}
            >
              <Ionicons name="trash-outline" size={18} color={COLORS.red} />
              <Text style={[styles.sheetItemText, { color: COLORS.red }]}>
                {t(copy.removeItem)}
              </Text>
            </Pressable>
          </View>
        </View>
      </Modal>

      {/* Modal 1: Quick Cost & Notes Edit */}
      <Modal
        visible={showCostModal}
        transparent
        animationType="slide"
        onRequestClose={() => setShowCostModal(false)}
      >
        <KeyboardAvoidingView style={styles.modalBackdrop} behavior="padding">
          <View style={styles.modalCard}>
            <ScrollView
              keyboardShouldPersistTaps="handled"
              bounces={false}
              contentContainerStyle={styles.modalScrollContent}
            >
              <Text style={styles.modalTitle}>{t(copy.editCostTitle)}</Text>
              <Text style={styles.inputLabel}>{t(copy.purchasePlatform)}</Text>
              <View style={styles.chipRow}>
                {COST_PLATFORMS.map((p) => (
                  <Pressable
                    key={p}
                    onPress={() => setEditPlatform(p)}
                    style={[
                      styles.chip,
                      editPlatform === p && styles.chipActive,
                    ]}
                  >
                    <Text
                      style={[
                        styles.chipText,
                        editPlatform === p && styles.chipTextActive,
                      ]}
                    >
                      {t(PLATFORM_META[p].short)}
                    </Text>
                  </Pressable>
                ))}
              </View>
              <View style={styles.twoCol}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.inputLabel}>{t(copy.amountPaid)}</Text>
                  <TextInput
                    value={editCostYuan}
                    onChangeText={setEditCostYuan}
                    keyboardType="decimal-pad"
                    placeholder={t(copy.costExample)}
                    placeholderTextColor={COLORS.textMuted}
                    style={styles.input}
                  />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.inputLabel}>
                    {t(copy.purchaseDateLabel)}
                  </Text>
                  <DatePickerField
                    value={editPurchaseDateStr}
                    onChange={setEditPurchaseDateStr}
                    title={t(copy.purchaseDateLabel)}
                  />
                </View>
              </View>
              <View style={styles.twoCol}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.inputLabel}>{t(copy.rawFloatLabel)}</Text>
                  <TextInput
                    value={editWearRaw}
                    onChangeText={setEditWearRaw}
                    keyboardType="decimal-pad"
                    placeholder="0.12345678"
                    placeholderTextColor={COLORS.textMuted}
                    style={styles.input}
                  />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.inputLabel}>{t(copy.seedLabel)}</Text>
                  <TextInput
                    value={editSeedStr}
                    onChangeText={setEditSeedStr}
                    keyboardType="number-pad"
                    placeholder="0 - 1000"
                    placeholderTextColor={COLORS.textMuted}
                    style={styles.input}
                  />
                </View>
              </View>
              <Text style={styles.inputLabel}>{t(copy.phaseLabel)}</Text>
              <TextInput
                value={editPhaseTag}
                onChangeText={setEditPhaseTag}
                placeholder="Phase 2 / Tier 1"
                placeholderTextColor={COLORS.textMuted}
                style={styles.input}
              />
              <Text style={styles.inputLabel}>{t(copy.notesLabel)}</Text>
              <TextInput
                value={editNotes}
                onChangeText={setEditNotes}
                placeholder={t(copy.optionalNotes)}
                placeholderTextColor={COLORS.textMuted}
                style={styles.input}
              />
              <View style={styles.modalActions}>
                <Pressable
                  style={styles.cancelBtn}
                  onPress={() => setShowCostModal(false)}
                >
                  <Text style={styles.cancelBtnText}>{t(copy.cancel)}</Text>
                </Pressable>
                <Pressable style={styles.saveBtn} onPress={handleSaveCost}>
                  <Text style={styles.saveBtnText}>{t(copy.saveChanges)}</Text>
                </Pressable>
              </View>
            </ScrollView>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      {/* Asset Purpose Override */}
      <BatchPurposeModal
        visible={showPurposeModal}
        onClose={() => setShowPurposeModal(false)}
        selectedCount={1}
        currentPurpose={currentPurpose}
        onSelect={handleSelectPurpose}
      />

      {/* Manual Status Override */}
      <AssetStatusModal
        visible={showStatusModal}
        onClose={() => setShowStatusModal(false)}
        editStatus={editStatus}
        onChangeEditStatus={setEditStatus}
        editCooldownDays={editCooldownDays}
        onChangeCooldownDays={setEditCooldownDays}
        onSave={handleSaveStatus}
      />

      {/* Unified Add / Edit Order Modal (Rental, Sell, Edit Rental, Edit Settlement) */}
      <ManualRentalModal
        visible={orderModalOpen}
        onClose={closeOrderModal}
        fixedAssetId={asset.id}
        defaultOrderKind={orderModalKind}
        defaultPlatform={
          asset.purchasePlatform === 'C5' ||
          asset.purchasePlatform === 'ECO' ||
          asset.purchasePlatform === 'BUFF' ||
          asset.purchasePlatform === 'UUYP'
            ? asset.purchasePlatform
            : 'UUYP'
        }
        defaultStatus="COMPLETED"
        editingRental={editingRental}
        editingTrade={editingTrade}
        editingSettlementAsset={editingSettlementAsset}
      />

      {/* Manual Floor Price Override */}
      <ManualFloorModal
        visible={showFloorModal}
        onClose={() => setShowFloorModal(false)}
        editFloorYuan={editFloorYuan}
        onChangeFloorYuan={setEditFloorYuan}
        onSave={handleSaveManualFloor}
      />

      {/* Merge Duplicate Same-Name Asset */}
      <MergeDuplicateModal
        visible={showMergeModal}
        onClose={() => setShowMergeModal(false)}
        sourceAssetId={asset.id}
        duplicateCandidates={duplicateCandidates}
        dictionaryMap={dictionaryMap}
        rentalsByAsset={rentalsByAsset}
        onMerge={mergeAssets}
        onMergedNavigate={(destinationId) =>
          router.replace(`/asset/${destinationId}`)
        }
      />

      {/* Bind Inventory Stickers / Charms */}
      <AttachStickerModal
        visible={showStickerModal}
        onClose={() => setShowStickerModal(false)}
        stickerSearch={stickerSearch}
        onChangeSearch={setStickerSearch}
        onlyStickersFilter={onlyStickersFilter}
        onChangeOnlyStickersFilter={setOnlyStickersFilter}
        stickerGroups={stickerGroups}
        dictionaryMap={dictionaryMap}
        selectedStickerQty={selectedStickerQty}
        onAdjustStickerQty={adjustStickerQty}
        stickerSelection={stickerSelection}
        onConfirmBind={handleConfirmBindStickers}
      />
    </View>
  );
}

const createStyles = (COLORS: ThemeColors, isDark: boolean) =>
  StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: COLORS.bg,
  },
  container: {
    flex: 1,
    backgroundColor: COLORS.bg,
  },
  content: {
    paddingHorizontal: SPACING.lg,
    paddingTop: SPACING.sm,
    paddingBottom: 48,
  },
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
  },
  headerIconBtn: {
    padding: 4,
  },
  notFoundWrap: {
    flex: 1,
    backgroundColor: COLORS.bg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  notFoundText: {
    color: COLORS.textSecondary,
    fontSize: 14,
  },

  /* Hero section — borderless Stock Events layout */
  heroSection: {
    gap: 10,
    paddingTop: 4,
    paddingBottom: 20,
  },
  heroTitle: {
    color: COLORS.textPrimary,
    fontSize: 23,
    fontWeight: '800',
    lineHeight: 29,
    letterSpacing: -0.4,
  },
  heroSubTitle: {
    color: COLORS.textMuted,
    fontSize: 12,
    marginTop: -6,
  },
  heroPriceBlock: {
    gap: 4,
    marginTop: 2,
  },
  heroPrice: {
    color: COLORS.textPrimary,
    fontSize: 34,
    fontWeight: '800',
    letterSpacing: -0.9,
    fontVariant: ['tabular-nums'],
  },
  heroDeltaRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 6,
  },
  heroDeltaPrimary: {
    fontSize: 13.5,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  heroDeltaSecondary: {
    fontSize: 12.5,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  heroDeltaContext: {
    color: COLORS.textMuted,
    fontSize: 12,
    fontVariant: ['tabular-nums'],
  },
  orphanBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: COLORS.redSoft,
    paddingHorizontal: SPACING.md,
    paddingVertical: 9,
    borderRadius: RADIUS.md,
  },
  orphanBannerText: {
    color: COLORS.red,
    fontSize: 12,
    fontWeight: '600',
    flex: 1,
  },
  rangeRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 4,
    marginTop: 8,
  },
  rangePill: {
    flex: 1,
    alignItems: 'center',
    paddingVertical: 7,
    borderRadius: RADIUS.pill,
  },
  rangePillText: {
    color: COLORS.textSecondary,
    fontSize: 12,
    fontWeight: '600',
  },
  emptyChartBox: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    paddingVertical: 14,
    paddingHorizontal: 14,
    borderRadius: RADIUS.md,
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.border,
    marginTop: 4,
  },
  emptyChartTextWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flex: 1,
    minWidth: 140,
  },
  emptyChartHint: {
    color: COLORS.textMuted,
    fontSize: 12.5,
    flexShrink: 1,
  },
  emptyChartBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: RADIUS.pill,
    backgroundColor: COLORS.surfaceElevated,
    borderWidth: 1,
    borderColor: COLORS.borderActive,
  },
  emptyChartBtnText: {
    color: COLORS.textPrimary,
    fontSize: 12,
    fontWeight: '600',
  },
  actionBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginTop: 8,
  },
  primaryPillBtn: {
    flex: 1,
    minHeight: 46,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: RADIUS.pill,
    backgroundColor: COLORS.green,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  primaryPillText: {
    color: isDark ? '#06121E' : COLORS.onColorText,
    fontSize: 14,
    fontWeight: '700',
    textAlign: 'center',
  },
  secondaryPillBtn: {
    flex: 1,
    minHeight: 46,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: RADIUS.pill,
    backgroundColor: COLORS.surfaceElevated,
    borderWidth: 1,
    borderColor: COLORS.border,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  secondaryPillText: {
    color: COLORS.textPrimary,
    fontSize: 14,
    fontWeight: '600',
    textAlign: 'center',
  },

  /* Borderless Stock Events Sections */
  sectionDivider: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: COLORS.border,
    marginVertical: 6,
  },
  section: {
    paddingVertical: 18,
    gap: 14,
  },
  sectionHeading: {
    color: COLORS.textPrimary,
    fontSize: 20,
    fontWeight: '800',
    letterSpacing: -0.3,
  },
  subSectionTitle: {
    color: COLORS.textSecondary,
    fontSize: 13,
    fontWeight: '700',
    marginBottom: 4,
  },

  /* Your Position */
  positionBody: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 16,
  },
  positionRows: {
    flex: 1,
    minWidth: 0,
  },
  kvRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    paddingVertical: 9,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: COLORS.border,
  },
  kvRowLast: {
    borderBottomWidth: 0,
  },
  kvLabel: {
    color: COLORS.textSecondary,
    fontSize: 13,
    flexShrink: 1,
  },
  kvSubNote: {
    color: COLORS.textMuted,
    fontSize: 10.5,
    marginTop: 2,
  },
  kvValueRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    flexShrink: 0,
  },
  kvValue: {
    color: COLORS.textPrimary,
    fontSize: 13,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
    flexShrink: 0,
  },
  rangesWrap: {
    gap: 12,
    marginTop: 4,
  },
  rangeStatBlock: {
    gap: 6,
  },
  rangeStatTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  rangeStatLabel: {
    color: COLORS.textSecondary,
    fontSize: 12.5,
  },
  rangeStatNums: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  rangeStatBound: {
    color: COLORS.textPrimary,
    fontSize: 12.5,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  rangeStatDash: {
    color: COLORS.textMuted,
    fontSize: 12,
  },
  rangeStatTrack: {
    height: 3,
    borderRadius: 2,
    backgroundColor: isDark
      ? 'rgba(255,255,255,0.12)'
      : 'rgba(9,9,11,0.12)',
    position: 'relative',
  },
  rangeStatMarker: {
    position: 'absolute',
    top: -3,
    width: 9,
    height: 9,
    marginLeft: -4.5,
    borderRadius: 5,
    backgroundColor: COLORS.green,
    borderWidth: 1.5,
    borderColor: COLORS.bg,
  },

  /* Rental Yield */
  yieldHeroRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  yieldHeroLeft: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 8,
  },
  yieldHeroValue: {
    color: COLORS.textPrimary,
    fontSize: 30,
    fontWeight: '800',
    letterSpacing: -0.6,
    fontVariant: ['tabular-nums'],
  },
  yieldHeroCaption: {
    color: COLORS.textMuted,
    fontSize: 13,
    fontWeight: '500',
  },
  yieldStatusPill: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 6,
  },
  yieldStatusText: {
    fontSize: 11.5,
    fontWeight: '700',
  },
  viewToggleRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 8,
  },
  viewTogglePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: RADIUS.pill,
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  viewTogglePillActive: {
    backgroundColor: COLORS.amberSoft,
    borderColor: COLORS.amber,
  },
  viewToggleText: {
    color: COLORS.textSecondary,
    fontSize: 12.5,
    fontWeight: '600',
  },
  viewToggleTextActive: {
    color: COLORS.amber,
    fontWeight: '700',
  },
  emptyYieldText: {
    color: COLORS.textMuted,
    fontSize: 12.5,
    paddingVertical: 4,
  },
  yieldMetricsGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    rowGap: 14,
    marginTop: 4,
  },
  yieldMetricCell: {
    width: '50%',
    paddingRight: 10,
    gap: 2,
  },
  yieldMetricVal: {
    color: COLORS.textPrimary,
    fontSize: 17,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  yieldMetricLabel: {
    color: COLORS.textMuted,
    fontSize: 12,
  },

  /* Timeline (List view inside Rental Yield) */
  timelineBlock: {
    gap: 2,
  },
  timelineHint: {
    color: COLORS.textMuted,
    fontSize: 11.5,
    marginBottom: 4,
  },
  timelineItem: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: SPACING.md,
    paddingVertical: 11,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: COLORS.border,
  },
  timelineDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
    marginTop: 6,
  },
  timelineContent: {
    flex: 1,
    minWidth: 0,
  },
  timelineRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    gap: 8,
  },
  timelineTitleWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 6,
    flex: 1,
    minWidth: 0,
  },
  timelineTitle: {
    color: COLORS.textPrimary,
    fontSize: 13.5,
    fontWeight: '600',
    flexShrink: 1,
  },
  subleaseTag: {
    paddingHorizontal: 5,
    paddingVertical: 1,
    borderRadius: 4,
    backgroundColor: COLORS.accentSoft,
    borderWidth: 1,
    borderColor: COLORS.borderActive,
  },
  subleaseTagText: {
    color: COLORS.textSecondary,
    fontSize: 9.5,
    fontWeight: '700',
  },
  timelineMoney: {
    color: COLORS.green,
    fontSize: 13.5,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
    flexShrink: 0,
  },
  timelineCost: {
    color: COLORS.textSecondary,
    fontSize: 13.5,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
    flexShrink: 0,
  },
  timelineSub: {
    color: COLORS.textMuted,
    fontSize: 11.5,
    marginTop: 3,
    fontVariant: ['tabular-nums'],
  },
  expandTimelineBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    paddingVertical: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: COLORS.border,
  },
  expandTimelineText: {
    color: COLORS.textSecondary,
    fontSize: 12.5,
    fontWeight: '600',
  },

  /* Holding Efficiency */
  triTrack: {
    height: 7,
    borderRadius: RADIUS.pill,
    overflow: 'hidden',
    flexDirection: 'row',
    gap: 3,
  },
  triSeg: {
    height: '100%',
    borderRadius: RADIUS.pill,
  },
  triLegend: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    columnGap: 10,
    rowGap: 4,
  },
  triLegendText: {
    fontSize: 12,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  holdTotalSub: {
    color: COLORS.textMuted,
    fontSize: 12,
  },

  /* Details / About */
  wearSection: {
    marginBottom: 2,
  },
  detailsList: {
    gap: 0,
  },
  detailRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 16,
    paddingVertical: 11,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: COLORS.border,
  },
  detailLabel: {
    color: COLORS.textSecondary,
    fontSize: 13,
    flexShrink: 0,
  },
  detailValue: {
    color: COLORS.textPrimary,
    fontSize: 13,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
    textAlign: 'right',
    flex: 1,
    minWidth: 0,
  },
  detailNoteValue: {
    fontWeight: '400',
    color: COLORS.textSecondary,
  },
  stickersBlock: {
    marginTop: 8,
  },
  stickerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.sm,
    paddingVertical: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: COLORS.border,
  },
  detachBtn: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: RADIUS.pill,
    backgroundColor: COLORS.surfaceElevated,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  detachBtnText: {
    color: COLORS.textSecondary,
    fontSize: 11.5,
    fontWeight: '600',
  },

  /* Action Sheet & Modals */
  sheetBackdrop: {
    flex: 1,
    backgroundColor: COLORS.overlay,
    justifyContent: 'flex-end',
  },
  sheetCard: {
    backgroundColor: COLORS.surface,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderTopWidth: 1,
    borderColor: COLORS.border,
    paddingHorizontal: SPACING.lg,
    paddingTop: 10,
    paddingBottom: 28,
  },
  grabber: {
    alignSelf: 'center',
    width: 36,
    height: 4,
    borderRadius: 2,
    backgroundColor: COLORS.borderActive,
    marginBottom: 12,
  },
  sheetTitle: {
    color: COLORS.textPrimary,
    fontSize: 15,
    fontWeight: '700',
    marginBottom: 8,
  },
  sheetItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 14,
  },
  sheetDivider: {
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: COLORS.border,
  },
  sheetItemText: {
    color: COLORS.textPrimary,
    fontSize: 14.5,
    fontWeight: '500',
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: COLORS.overlay,
    justifyContent: 'flex-end',
  },
  modalCard: {
    backgroundColor: COLORS.surface,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderTopWidth: 1,
    borderColor: COLORS.border,
    paddingHorizontal: SPACING.lg,
    paddingTop: SPACING.lg,
    paddingBottom: 28,
    maxHeight: '88%',
  },
  modalScrollContent: {
    gap: 10,
  },
  modalTitle: {
    color: COLORS.textPrimary,
    fontSize: 17,
    fontWeight: '700',
    marginBottom: 4,
  },
  inputLabel: {
    color: COLORS.textSecondary,
    fontSize: 12,
    fontWeight: '600',
    marginBottom: 4,
  },
  chipRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginBottom: 4,
  },
  chip: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: RADIUS.pill,
    backgroundColor: COLORS.bg,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  chipActive: {
    backgroundColor: COLORS.accentSoft,
    borderColor: COLORS.accent,
  },
  chipText: {
    color: COLORS.textSecondary,
    fontSize: 12,
    fontWeight: '600',
  },
  chipTextActive: {
    color: COLORS.textPrimary,
    fontWeight: '700',
  },
  twoCol: {
    flexDirection: 'row',
    gap: 10,
  },
  input: {
    backgroundColor: COLORS.bg,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: RADIUS.sm,
    paddingHorizontal: 11,
    paddingVertical: 9,
    color: COLORS.textPrimary,
    fontSize: 13.5,
    fontVariant: ['tabular-nums'],
  },
  modalActions: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 10,
  },
  cancelBtn: {
    flex: 1,
    paddingVertical: 12,
    borderRadius: RADIUS.pill,
    backgroundColor: COLORS.surfaceElevated,
    borderWidth: 1,
    borderColor: COLORS.border,
    alignItems: 'center',
  },
  cancelBtnText: {
    color: COLORS.textSecondary,
    fontSize: 14,
    fontWeight: '600',
  },
  saveBtn: {
    flex: 1,
    paddingVertical: 12,
    borderRadius: RADIUS.pill,
    backgroundColor: COLORS.accent,
    alignItems: 'center',
  },
  saveBtnText: {
    color: COLORS.accentText,
    fontSize: 14,
    fontWeight: '700',
  },
});
