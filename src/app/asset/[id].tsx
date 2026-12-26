import React, { useMemo, useState } from 'react';
import {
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
import { useLocalSearchParams, useRouter } from 'expo-router';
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
import {
  formatCents,
  formatPercent,
  yuanToCents,
} from '@/engine/finance';
import { canMergeDuplicateHoldings } from '@/engine/itemIdentity';
import { isSaneBuyBid } from '@/engine/valuationBid';
import { itemDisplayName } from '@/i18n/itemName';
import { detailMessages as copy } from '@/i18n/messages/detail';
import { holdingsMessages as holdingsCopy } from '@/i18n/messages/holdings';
import { localizeErrorMessage, localizeStoredNote } from '@/i18n/storedText';
import { useTranslation } from '@/i18n/useTranslation';
import { usePortfolioStore } from '@/stores/usePortfolioStore';
import { useShallow } from 'zustand/react/shallow';
import {
  COLORS,
  formatCountdown,
  formatShortDate,
  HOLDING_PURPOSE_META,
  PLATFORM_META,
  RADIUS,
  SETTLED_META,
  SPACING,
  STATUS_META,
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
  ValuationPlatform,
} from '@/types/domain';
import { parseDateInputToSec } from '@/utils/dateInput';

const COST_PLATFORMS: PlatformCode[] = ['BUFF', 'UUYP', 'C5', 'ECO', 'OFFLINE'];

export default function AssetDetailScreen() {
  const { language, t } = useTranslation();
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const {
    assets,
    dictionaryMap,
    rentalsByAsset,
    tradeOrders,
    prices,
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
  } = usePortfolioStore(
    useShallow((s) => ({
      assets: s.assets,
      dictionaryMap: s.dictionaryMap,
      rentalsByAsset: s.rentalsByAsset,
      tradeOrders: s.tradeOrders,
      prices: s.prices,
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
  const rentals = asset ? rentalsByAsset[asset.id] ?? [] : [];
  const priceSnap = asset ? prices[asset.canonicalId] : undefined;

  // Overflow action sheet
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

  if (!asset || !metrics) {
    return (
      <View style={styles.notFoundWrap}>
        <Text style={styles.notFoundText}>{t(copy.notFound)}</Text>
      </View>
    );
  }

  const statusInfo = STATUS_META[asset.status];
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
      t(copy.removeDetails, itemDisplayName(language, dict, asset.canonicalId)),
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
        t(
          holdingsCopy.personalRemoveSingleBody,
          itemDisplayName(language, dict, asset.canonicalId),
        ),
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

  const currentPurpose = getAssetHoldingPurpose(asset);
  const purposeMeta = HOLDING_PURPOSE_META[currentPurpose];

  const totalDays = Math.max(metrics.holdingDays, 0.1);
  const rentPct = (metrics.rentingDays / totalDays) * 100;
  const cdPct = (metrics.cooldownDays / totalDays) * 100;
  const idlePct = Math.max(0, 100 - rentPct - cdPct);
  const paybackPct = Math.min(100, Math.max(0, (metrics.paybackRatio ?? 0) * 100));
  const pnlPositive = (metrics.totalPnlCents ?? 0) >= 0;

  const quotePlatforms: ValuationPlatform[] = ['BUFF', 'UUYP', 'C5'];

  const metaParts: string[] = [];
  if (asset.paintWearRaw) {
    metaParts.push(asset.paintWearRaw);
  } else if (asset.paintWear !== null) {
    metaParts.push(asset.paintWear.toFixed(8));
  } else {
    metaParts.push(t(copy.noFloat));
  }
  if (asset.paintSeed !== null) metaParts.push(`#${asset.paintSeed}`);
  if (asset.phaseTag) metaParts.push(asset.phaseTag);
  metaParts.push(formatShortDate(asset.purchaseTime));

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>
      {/* Hero Card: Showcase + Wear Bar + Valuation + Minimal 2+1 Actions */}
      <View style={styles.heroCard}>
        <View style={styles.heroTopRow}>
          <View style={styles.heroThumbStage}>
            <ItemThumbnail dict={dict} width={92} height={64} borderless />
          </View>
          <View style={styles.heroTitleCol}>
            <View style={styles.badgeRow}>
              <View style={[styles.badge, { backgroundColor: statusInfo.bg }]}>
                <Text style={[styles.badgeText, { color: statusInfo.color }]}>
                  {t(statusInfo.label)}
                  {asset.status === 'RENTING' && metrics.activeRental
                    ? ` · ${formatCountdown(metrics.activeRental.expectedEndTime, lastRefreshedAt, t)}`
                    : asset.status === 'COOLDOWN' && asset.cooldownUntil
                      ? ` · ${formatCountdown(asset.cooldownUntil, lastRefreshedAt, t)}`
                      : asset.status === 'SETTLED' && asset.settledType
                        ? ` · ${t(SETTLED_META[asset.settledType])}`
                        : ''}
                </Text>
              </View>
              <Pressable
                style={[styles.purposeBadge, { backgroundColor: purposeMeta.bg }]}
                onPress={() => setShowPurposeModal(true)}
                hitSlop={6}
              >
                <Text
                  style={[styles.purposeBadgeText, { color: purposeMeta.color }]}
                >
                  {t(purposeMeta.label)}
                </Text>
                <Ionicons
                  name="chevron-down"
                  size={10}
                  color={purposeMeta.color}
                />
              </Pressable>
            </View>
            <Text style={styles.title} numberOfLines={2}>
              {itemDisplayName(language, dict, asset.canonicalId)}
            </Text>
            {dict?.marketHashName ? (
              <Text style={styles.engName} numberOfLines={1}>
                {dict.marketHashName}
              </Text>
            ) : null}
          </View>
        </View>

        {asset.paintWear !== null ? (
          <View style={styles.heroWearBlock}>
            <WearBar wear={asset.paintWear} height={3} />
          </View>
        ) : null}
        <Text style={styles.heroMetaLine} numberOfLines={1}>
          {metaParts.join(' · ')}
        </Text>
        {asset.notes ? (
          <Text style={styles.notesText} numberOfLines={2}>
            {t(copy.notes, localizeStoredNote(language, asset.notes))}
          </Text>
        ) : null}

        {isUnlinked ? (
          <Pressable style={styles.orphanBanner} onPress={openCostModal}>
            <Ionicons name="alert-circle" size={16} color={COLORS.red} />
            <Text style={styles.orphanBannerText}>{t(copy.unlinkedRental)}</Text>
            <Ionicons name="chevron-forward" size={14} color={COLORS.red} />
          </Pressable>
        ) : null}

        <View style={styles.hairline} />

        {/* Valuation Hero Strip */}
        <View style={styles.valuationRow}>
          <View style={styles.valuationLeft}>
            <Text style={styles.valuationCaption}>
              {asset.status === 'SETTLED' ? t(copy.netProceeds) : t(copy.marketAndSale)}
            </Text>
            <Text style={styles.valuationBig}>
              {formatCents(metrics.effectiveValueCents)}
            </Text>
            {asset.status !== 'SETTLED' ? (
              <Text style={styles.valuationSub}>
                {metrics.liquidationNetValueCents > 0
                  ? t(copy.quickSaleEstimate, formatCents(metrics.liquidationNetValueCents))
                  : t(copy.quickSaleUnavailable)}
              </Text>
            ) : null}
          </View>

          <View style={styles.valuationRight}>
            <Text style={styles.valuationCaption}>{t(copy.totalPnl)}</Text>
            <Text
              style={[
                styles.pnlBig,
                {
                  color:
                    metrics.totalPnlCents === null
                      ? COLORS.textMuted
                      : pnlPositive
                        ? COLORS.green
                        : COLORS.red,
                },
              ]}
            >
              {metrics.totalPnlCents !== null
                ? formatCents(metrics.totalPnlCents, { showSign: true })
                : '--'}
            </Text>
            <Text style={styles.valuationSub}>
              {t(copy.comprehensiveApr)}{' '}
              {formatPercent(metrics.comprehensiveApr, { showSign: true })}
            </Text>
          </View>
        </View>

        {/* Minimal 2+1 Action Bar */}
        <View style={styles.actionBar}>
          <Pressable style={styles.primaryActionBtn} onPress={openCreateRental}>
            <Ionicons name="add" size={17} color={COLORS.bg} />
            <Text style={styles.primaryActionText} numberOfLines={2}>
              {t(copy.addRental)}
            </Text>
          </Pressable>

          <Pressable
            style={styles.secondaryActionBtn}
            onPress={asset.status === 'SETTLED' ? openEditSettlement : openCreateSell}
          >
            <Ionicons
              name={asset.status === 'SETTLED' ? 'create-outline' : 'checkmark-done-outline'}
              size={15}
              color={COLORS.textPrimary}
            />
            <Text style={styles.secondaryActionText} numberOfLines={2}>
              {asset.status === 'SETTLED'
                ? language === 'en'
                  ? 'Edit sale'
                  : '编辑平仓'
                : t(copy.settle)}
            </Text>
          </Pressable>

          <Pressable
            accessibilityRole="button"
            accessibilityLabel={language === 'en' ? 'More actions' : '更多操作'}
            style={styles.moreIconBtn}
            onPress={() => setShowActionsSheet(true)}
          >
            <Ionicons
              name="ellipsis-horizontal"
              size={18}
              color={COLORS.textPrimary}
            />
          </Pressable>
        </View>
      </View>

      {/* Compact Single-Row Quote Strip */}
      <Pressable
        style={styles.quoteStripCard}
        onPress={() => {
          if (asset.status === 'SETTLED') return;
          setEditFloorYuan((metrics.marketFloorValueCents / 100).toFixed(2));
          setShowFloorModal(true);
        }}
      >
        {quotePlatforms.map((p, idx) => {
          const q = priceSnap?.platformPrices[p];
          const validBidCents = isSaneBuyBid(q?.buyBidCents, q?.sellFloorCents)
            ? q.buyBidCents
            : null;
          return (
            <View
              key={p}
              style={[styles.quoteCol, idx > 0 && styles.quoteColDivider]}
            >
              <View style={styles.quoteLabelRow}>
                <View
                  style={[
                    styles.quoteDot,
                    { backgroundColor: PLATFORM_META[p].color },
                  ]}
                />
                <Text style={styles.quotePlatform}>
                  {t(PLATFORM_META[p].short)}
                </Text>
              </View>
              <Text style={styles.quoteFloor} numberOfLines={1}>
                {q?.sellFloorCents ? formatCents(q.sellFloorCents) : '--'}
              </Text>
              <View style={styles.quoteBidGroup}>
                <Text style={styles.quoteBidLabel}>{t(copy.bidLabel)}</Text>
                <Text style={styles.quoteBidValue} numberOfLines={1}>
                  {validBidCents ? formatCents(validBidCents) : '--'}
                </Text>
              </View>
            </View>
          );
        })}
      </Pressable>

      {/* Attached Stickers / Charms Card */}
      {attachedStickers.length > 0 ? (
        <View style={styles.card}>
          <Text style={styles.sectionTitle}>
            {t(
              copy.boundStickersTitle,
              attachedStickers.length,
              formatCents(attachedStickersTotalCents),
            )}
          </Text>
          {attachedStickers.map((stk) => (
            <View key={stk.id} style={styles.stickerRow}>
              <ItemThumbnail dict={dictionaryMap[stk.canonicalId]} size={38} />
              <View style={{ flex: 1 }}>
                <Text style={styles.timelineTitle} numberOfLines={1}>
                  {stk.name}
                </Text>
                <Text style={styles.timelineSub}>
                  +{formatCents(stk.costCents)} · {formatShortDate(stk.attachedAt)}
                </Text>
              </View>
              <Pressable
                style={styles.detachBtn}
                onPress={() => handleDetachSticker(stk)}
              >
                <Text style={styles.detachBtnText}>{t(copy.detachSticker)}</Text>
              </Pressable>
            </View>
          ))}
        </View>
      ) : null}

      {/* Focused 2x3 Financial Breakdown */}
      <View style={styles.card}>
        <Text style={styles.sectionTitle}>{t(copy.financials)}</Text>
        <View style={styles.finGrid}>
          <View style={styles.finCell}>
            <Text style={styles.finLabel}>{t(copy.purchaseCost)}</Text>
            <Text style={styles.finVal}>
              {isUnlinked ? t(copy.missingCost) : formatCents(asset.purchaseCostCents)}
            </Text>
          </View>
          <View style={styles.finCell}>
            <Text style={styles.finLabel}>{t(copy.principalPnl)}</Text>
            <Text
              style={[
                styles.finVal,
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
                ? formatCents(metrics.principalPnlCents, { showSign: true })
                : '--'}
            </Text>
          </View>
          <View style={styles.finCell}>
            <Text style={styles.finLabel}>{t(copy.comprehensiveApr)}</Text>
            <Text
              style={[
                styles.finVal,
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
            {metrics.isShortSample ? (
              <Text style={styles.finSub}>{t(copy.shortHolding)}</Text>
            ) : null}
          </View>
          <View style={styles.finCell}>
            <Text style={styles.finLabel}>{t(copy.rentalApr)}</Text>
            <Text style={styles.finVal}>
              {formatPercent(metrics.realizedRentalApr)}
            </Text>
          </View>
          <View style={styles.finCell}>
            <Text style={styles.finLabel}>{t(copy.netRent)}</Text>
            <Text style={[styles.finVal, { color: COLORS.green }]}>
              {formatCents(metrics.netRentEarnedCents)}
            </Text>
            <Text style={styles.finSub}>
              {t(copy.rentalCount, metrics.rentalCount)}
            </Text>
          </View>
          <View style={styles.finCell}>
            <Text style={styles.finLabel}>{t(copy.payback)}</Text>
            <Text style={styles.finVal}>{formatPercent(metrics.paybackRatio)}</Text>
            <View style={styles.paybackTrack}>
              <View
                style={[styles.paybackFill, { width: `${paybackPct}%` }]}
              />
            </View>
            <Text style={styles.finSub}>
              {metrics.daysToPayback !== null
                ? t(copy.paybackEstimate, metrics.daysToPayback)
                : metrics.paybackRatio !== null && metrics.paybackRatio >= 1
                  ? t(copy.paidBack)
                  : '--'}
            </Text>
          </View>
        </View>
      </View>

      {/* 3-Segment Holding Period Breakdown */}
      <View style={styles.card}>
        <View style={styles.sectionHeader}>
          <Text style={styles.sectionTitle}>{t(copy.holdingBreakdown)}</Text>
          <Text style={styles.occBadge}>
            {t(copy.occupancy, (metrics.occupancyRate * 100).toFixed(1))}
          </Text>
        </View>
        <Text style={styles.holdTotalSub}>
          {t(copy.daysHeld, metrics.holdingDays.toFixed(1))}
        </Text>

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
              { flex: Math.max(idlePct, 1), backgroundColor: COLORS.borderActive },
            ]}
          />
        </View>

        <View style={styles.triLegend}>
          <Text style={[styles.triLegendText, { color: COLORS.green }]}>
            {t(copy.rentedDays, metrics.rentingDays.toFixed(1), rentPct.toFixed(0))}
          </Text>
          <Text style={[styles.triLegendText, { color: COLORS.amber }]}>
            {t(copy.cooldownDays, metrics.cooldownDays.toFixed(1), cdPct.toFixed(0))}
          </Text>
          <Text style={[styles.triLegendText, { color: COLORS.textSecondary }]}>
            {t(copy.idleDays, metrics.idleDays.toFixed(1), idlePct.toFixed(0))}
          </Text>
        </View>
      </View>

      {/* Lifecycle Timeline */}
      <View style={styles.card}>
        <Text style={styles.sectionTitle}>{t(copy.timeline)}</Text>

        {asset.status === 'SETTLED' && asset.settledTime ? (
          <Pressable style={styles.timelineItem} onPress={openEditSettlement}>
            <View style={[styles.timelineDot, { backgroundColor: COLORS.amber }]} />
            <View style={styles.timelineContent}>
              <Text style={styles.timelineTitle}>
                {t(copy.settlementPrefix)}
                {asset.settledType ? t(SETTLED_META[asset.settledType]) : t(copy.closed)}
              </Text>
              <Text style={styles.timelineSub}>
                {t(
                  copy.settlementSummary,
                  formatShortDate(asset.settledTime),
                  formatCents(asset.settledNetCents ?? 0),
                )}{' '}
                {t(copy.editSettlementHint)}
              </Text>
            </View>
            <Ionicons name="chevron-forward" size={14} color={COLORS.textMuted} />
          </Pressable>
        ) : null}

        {rentals.map((r) => {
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
                      r.status === 'ACTIVE' ? COLORS.green : COLORS.textSecondary,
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
                    : ''}{' '}
                  {t(copy.editFeeHint)}
                </Text>
              </View>
            </Pressable>
          );
        })}

        <Pressable style={styles.timelineItem} onPress={openCostModal}>
          <View style={[styles.timelineDot, { backgroundColor: COLORS.textMuted }]} />
          <View style={styles.timelineContent}>
            <View style={styles.timelineRow}>
              <Text style={styles.timelineTitle}>
                {t(copy.purchasePrefix)}
                {asset.purchasePlatform
                  ? t(PLATFORM_META[asset.purchasePlatform].short)
                  : t(copy.missingCost)}
                )
              </Text>
              <Text style={styles.timelineCost}>
                {isUnlinked ? t(copy.missingCost) : formatCents(-asset.purchaseCostCents)}
              </Text>
            </View>
            <Text style={styles.timelineSub}>
              {t(copy.purchaseSource, formatShortDate(asset.purchaseTime), asset.costSource)}
            </Text>
          </View>
        </Pressable>
      </View>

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
            <Text style={styles.sheetTitle}>
              {itemDisplayName(language, dict, asset.canonicalId)}
            </Text>

            <Pressable
              style={styles.sheetItem}
              onPress={() => {
                setShowActionsSheet(false);
                openCostModal();
              }}
            >
              <Ionicons name="create-outline" size={18} color={COLORS.textPrimary} />
              <Text style={styles.sheetItemText}>{t(copy.editCostAndTraits)}</Text>
            </Pressable>

            <Pressable
              style={[styles.sheetItem, styles.sheetDivider]}
              onPress={() => {
                setShowActionsSheet(false);
                setShowPurposeModal(true);
              }}
            >
              <Ionicons name="pricetag-outline" size={18} color={purposeMeta.color} />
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
                  <Ionicons name="swap-horizontal-outline" size={18} color={COLORS.textPrimary} />
                  <Text style={styles.sheetItemText}>{t(copy.adjustStatus)}</Text>
                </Pressable>
                <Pressable
                  style={[styles.sheetItem, styles.sheetDivider]}
                  onPress={() => {
                    setShowActionsSheet(false);
                    setEditFloorYuan((metrics.marketFloorValueCents / 100).toFixed(2));
                    setShowFloorModal(true);
                  }}
                >
                  <Ionicons name="pricetag-outline" size={18} color={COLORS.textPrimary} />
                  <Text style={styles.sheetItemText}>{t(copy.editPrice)}</Text>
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
                <Ionicons name="arrow-undo-outline" size={18} color={COLORS.amber} />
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
                <Ionicons name="sparkles-outline" size={18} color={COLORS.textPrimary} />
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
                <Ionicons name="git-merge-outline" size={18} color={COLORS.textPrimary} />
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
                  <Text style={styles.inputLabel}>{t(copy.purchaseDateLabel)}</Text>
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

      {/* Manual Status Override */}
      <BatchPurposeModal
        visible={showPurposeModal}
        onClose={() => setShowPurposeModal(false)}
        selectedCount={1}
        currentPurpose={currentPurpose}
        onSelect={handleSelectPurpose}
      />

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
        defaultPlatform={asset.purchasePlatform === 'C5' || asset.purchasePlatform === 'ECO' || asset.purchasePlatform === 'BUFF' || asset.purchasePlatform === 'UUYP' ? asset.purchasePlatform : 'UUYP'}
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
        onMergedNavigate={(destinationId) => router.replace(`/asset/${destinationId}`)}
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
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: COLORS.bg,
  },
  content: {
    padding: SPACING.lg,
    gap: SPACING.md,
    paddingBottom: 40,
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
  heroCard: {
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    borderColor: COLORS.border,
    padding: SPACING.lg,
    gap: SPACING.md,
  },
  heroTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.md,
  },
  heroThumbStage: {
    width: 96,
    height: 70,
    borderRadius: RADIUS.md,
    backgroundColor: COLORS.bg,
    borderWidth: 1,
    borderColor: COLORS.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  heroTitleCol: {
    flex: 1,
    gap: 4,
  },
  badgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
  },
  badge: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
  },
  badgeText: {
    fontSize: 10.5,
    fontWeight: '700',
  },
  purposeBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: 6,
  },
  purposeBadgeText: {
    fontSize: 10.5,
    fontWeight: '700',
  },
  title: {
    color: COLORS.textPrimary,
    fontSize: 16,
    fontWeight: '700',
    lineHeight: 21,
  },
  engName: {
    color: COLORS.textMuted,
    fontSize: 11,
  },
  heroWearBlock: {
    marginTop: -2,
  },
  heroMetaLine: {
    color: COLORS.textSecondary,
    fontSize: 11.5,
    fontVariant: ['tabular-nums'],
    marginTop: -6,
  },
  notesText: {
    color: COLORS.textMuted,
    fontSize: 11.5,
    marginTop: -6,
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
  hairline: {
    height: 1,
    backgroundColor: COLORS.border,
  },
  valuationRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    justifyContent: 'space-between',
    gap: SPACING.md,
  },
  valuationLeft: {
    gap: 2,
  },
  valuationRight: {
    alignItems: 'flex-end',
    gap: 2,
  },
  valuationCaption: {
    color: COLORS.textMuted,
    fontSize: 11,
  },
  valuationBig: {
    color: COLORS.textPrimary,
    fontSize: 28,
    fontWeight: '800',
    letterSpacing: -0.6,
    fontVariant: ['tabular-nums'],
  },
  pnlBig: {
    fontSize: 18,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
  valuationSub: {
    color: COLORS.textSecondary,
    fontSize: 11,
    fontVariant: ['tabular-nums'],
  },
  actionBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  primaryActionBtn: {
    flex: 1,
    minWidth: 0,
    minHeight: 42,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: RADIUS.md,
    backgroundColor: COLORS.accent,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
  },
  primaryActionText: {
    color: COLORS.bg,
    fontSize: 13,
    fontWeight: '700',
    textAlign: 'center',
    flexShrink: 1,
  },
  secondaryActionBtn: {
    flex: 1,
    minWidth: 0,
    minHeight: 42,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: RADIUS.md,
    backgroundColor: COLORS.surfaceElevated,
    borderWidth: 1,
    borderColor: COLORS.border,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
  },
  secondaryActionText: {
    color: COLORS.textPrimary,
    fontSize: 13,
    fontWeight: '600',
    textAlign: 'center',
    flexShrink: 1,
  },
  moreIconBtn: {
    width: 42,
    height: 42,
    borderRadius: RADIUS.md,
    backgroundColor: COLORS.surfaceElevated,
    borderWidth: 1,
    borderColor: COLORS.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  quoteStripCard: {
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    borderColor: COLORS.border,
    flexDirection: 'row',
    paddingVertical: 13,
  },
  quoteCol: {
    flex: 1,
    alignItems: 'center',
    gap: 3,
    paddingHorizontal: 6,
  },
  quoteColDivider: {
    borderLeftWidth: 1,
    borderLeftColor: COLORS.border,
  },
  quoteLabelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  quoteDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  quotePlatform: {
    color: COLORS.textSecondary,
    fontSize: 11,
    fontWeight: '600',
  },
  quoteFloor: {
    color: COLORS.textPrimary,
    fontSize: 14,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  quoteBidGroup: {
    alignItems: 'center',
    marginTop: 2,
    gap: 1,
  },
  quoteBidLabel: {
    color: COLORS.textMuted,
    fontSize: 10,
  },
  quoteBidValue: {
    color: COLORS.textSecondary,
    fontSize: 11,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  card: {
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    borderColor: COLORS.border,
    padding: SPACING.lg,
  },
  sectionHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  sectionTitle: {
    color: COLORS.textPrimary,
    fontSize: 14,
    fontWeight: '700',
    marginBottom: SPACING.sm,
  },
  finGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    rowGap: SPACING.md,
  },
  finCell: {
    width: '50%',
    paddingRight: 10,
  },
  finLabel: {
    color: COLORS.textMuted,
    fontSize: 11,
    marginBottom: 3,
  },
  finVal: {
    color: COLORS.textPrimary,
    fontSize: 16,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  finSub: {
    color: COLORS.textSecondary,
    fontSize: 11,
    marginTop: 2,
    fontVariant: ['tabular-nums'],
  },
  paybackTrack: {
    height: 3,
    backgroundColor: COLORS.border,
    borderRadius: 2,
    marginTop: 6,
    overflow: 'hidden',
  },
  paybackFill: {
    height: '100%',
    backgroundColor: COLORS.green,
    borderRadius: 2,
  },
  occBadge: {
    color: COLORS.green,
    fontSize: 12,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  holdTotalSub: {
    color: COLORS.textSecondary,
    fontSize: 12,
    marginBottom: SPACING.sm,
  },
  triTrack: {
    height: 6,
    borderRadius: RADIUS.pill,
    overflow: 'hidden',
    flexDirection: 'row',
    gap: 2,
    marginBottom: SPACING.sm,
  },
  triSeg: {
    height: '100%',
  },
  triLegend: {
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  triLegendText: {
    fontSize: 11,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  timelineItem: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: SPACING.md,
    paddingVertical: 11,
    borderTopWidth: 1,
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
    fontSize: 13,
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
    fontSize: 13,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
    flexShrink: 0,
  },
  timelineCost: {
    color: COLORS.textSecondary,
    fontSize: 13,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
    flexShrink: 0,
  },
  timelineSub: {
    color: COLORS.textMuted,
    fontSize: 11,
    marginTop: 3,
    fontVariant: ['tabular-nums'],
  },
  stickerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.sm,
    paddingVertical: SPACING.sm,
    borderTopWidth: 1,
    borderTopColor: COLORS.border,
  },
  detachBtn: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: RADIUS.sm,
    backgroundColor: COLORS.surfaceElevated,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  detachBtnText: {
    color: COLORS.textSecondary,
    fontSize: 11,
    fontWeight: '600',
  },
  sheetBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.68)',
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
    color: COLORS.textSecondary,
    fontSize: 13,
    fontWeight: '600',
    marginBottom: 6,
  },
  sheetItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 15,
  },
  sheetDivider: {
    borderTopWidth: 1,
    borderTopColor: COLORS.border,
  },
  sheetItemText: {
    color: COLORS.textPrimary,
    fontSize: 14.5,
    fontWeight: '500',
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.72)',
    justifyContent: 'flex-end',
  },
  modalCard: {
    backgroundColor: COLORS.surface,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    maxHeight: '88%',
    padding: SPACING.lg,
    borderTopWidth: 1,
    borderColor: COLORS.border,
  },
  modalScrollContent: {
    gap: SPACING.sm,
  },
  modalTitle: {
    color: COLORS.textPrimary,
    fontSize: 16,
    fontWeight: '700',
    marginBottom: 4,
  },
  inputLabel: {
    color: COLORS.textSecondary,
    fontSize: 12,
    marginTop: 4,
  },
  input: {
    backgroundColor: COLORS.bg,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: RADIUS.md,
    paddingHorizontal: 12,
    paddingVertical: 10,
    color: COLORS.textPrimary,
    fontSize: 14,
  },
  chipRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  chip: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: RADIUS.sm,
    backgroundColor: COLORS.bg,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  chipActive: {
    borderColor: COLORS.accent,
    backgroundColor: COLORS.accent,
  },
  chipText: {
    color: COLORS.textSecondary,
    fontSize: 12,
    fontWeight: '600',
  },
  chipTextActive: {
    color: COLORS.bg,
    fontWeight: '700',
  },
  twoCol: {
    flexDirection: 'row',
    gap: SPACING.md,
  },
  modalActions: {
    flexDirection: 'row',
    gap: SPACING.md,
    marginTop: SPACING.md,
  },
  cancelBtn: {
    flex: 1,
    paddingVertical: 13,
    borderRadius: RADIUS.md,
    backgroundColor: COLORS.surfaceElevated,
    borderWidth: 1,
    borderColor: COLORS.border,
    alignItems: 'center',
  },
  cancelBtnText: {
    color: COLORS.textSecondary,
    fontWeight: '600',
  },
  saveBtn: {
    flex: 1,
    paddingVertical: 13,
    borderRadius: RADIUS.md,
    backgroundColor: COLORS.accent,
    alignItems: 'center',
  },
  saveBtnText: {
    color: COLORS.bg,
    fontWeight: '700',
  },
});
