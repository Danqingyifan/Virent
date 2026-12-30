import React, { useMemo, useState } from 'react';
import {
  Alert,
  KeyboardAvoidingView,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { searchValveCatalog } from '@/adapters/steam/valveCatalog';
import { usePortfolioStore } from '@/stores/usePortfolioStore';
import { useShallow } from 'zustand/react/shallow';
import type {
  AssetHoldingPurpose,
  AssetRecord,
  AssetStatus,
  ExteriorCode,
  PlatformCode,
  RentalOrderRecord,
  RentalStatus,
  SettledType,
  TradeOrderRecord,
  TradingPlatformCode,
} from '@/types/domain';
import {
  getC5SubleaseRewardRate,
  getRentalFeeRateForPlatform,
  getSellFeeRateForPlatform,
  yuanToCents,
} from '@/engine/finance';
import { useTheme, useThemedStyles } from '@/theme/ThemeProvider';
import { RADIUS, SPACING, type ThemeColors } from '@/theme/tokens';
import { rentalMessages as copy } from '@/i18n/messages/rental';
import { localizeErrorMessage } from '@/i18n/storedText';
import { useTranslation } from '@/i18n/useTranslation';
import { itemDisplayName } from '@/i18n/itemName';
import { parseDateInputToCstSec as parseDateInputToUnixSec } from '@/utils/dateInput';
import { ManualBuyForm } from '@/components/manual-order/ManualBuyForm';
import { ManualSellForm } from '@/components/manual-order/ManualSellForm';
import { ManualRentalForm } from '@/components/manual-order/ManualRentalForm';
import type {
  ManualOrderKind,
  PickedSkin,
} from '@/components/manual-order/manualOrderStyles';
import {
  type RentAmountField,
  syncRentalAmounts,
} from '@/components/manual-order/rentalFormMath';

export type { ManualOrderKind };

function formatDateInput(unixSec: number): string {
  const d = new Date(unixSec * 1000);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function hasExteriorSuffix(text: string): boolean {
  const lower = text.toLowerCase();
  return (
    lower.includes('factory new') ||
    lower.includes('minimal wear') ||
    lower.includes('field-tested') ||
    lower.includes('well-worn') ||
    lower.includes('battle-scarred') ||
    lower.includes('崭新出厂') ||
    lower.includes('略有磨损') ||
    lower.includes('久经沙场') ||
    lower.includes('破损不堪') ||
    lower.includes('战痕累累')
  );
}

export interface ManualRentalModalProps {
  visible: boolean;
  onClose: () => void;
  /** Lock initial/default asset (e.g. from Asset Detail screen). */
  fixedAssetId?: string;
  defaultOrderKind?: ManualOrderKind;
  defaultPlatform?: TradingPlatformCode;
  defaultStatus?: RentalStatus;
  /** When set, opens the unified editor in edit mode for this rental order. */
  editingRental?: RentalOrderRecord | null;
  /** When set, opens the unified editor in edit mode for this trade order. */
  editingTrade?: TradeOrderRecord | null;
  /** Fallback settlement editor when an asset is SETTLED with no trade_orders row. */
  editingSettlementAsset?: AssetRecord | null;
}

export function ManualRentalModal(props: ManualRentalModalProps) {
  const { visible, onClose, editingRental, editingTrade, editingSettlementAsset } = props;
  const sessionKey = editingRental
    ? `edit-rental-${editingRental.id}-${editingRental.updatedAt}`
    : editingTrade
      ? `edit-trade-${editingTrade.id}`
      : editingSettlementAsset
        ? `edit-settle-${editingSettlementAsset.id}-${editingSettlementAsset.updatedAt}`
        : `create-${props.defaultOrderKind ?? 'RENTAL'}-${props.fixedAssetId ?? 'any'}`;

  return (
    <Modal
      visible={visible}
      transparent
      animationType="slide"
      onRequestClose={onClose}
    >
      {visible ? <ManualOrderModalBody key={sessionKey} {...props} /> : null}
    </Modal>
  );
}

function ManualOrderModalBody({
  onClose,
  fixedAssetId,
  defaultOrderKind = 'RENTAL',
  defaultPlatform = 'UUYP',
  defaultStatus = 'COMPLETED',
  editingRental = null,
  editingTrade = null,
  editingSettlementAsset = null,
}: ManualRentalModalProps) {
  const { colors: COLORS } = useTheme();
  const styles = useThemedStyles(createStyles);
  const { language, t } = useTranslation();
  const {
    assets,
    dictionary,
    dictionaryMap,
    summary,
    feeConfig,
    addRental,
    addManualBuy,
    settleAssetById,
    updateRentalDetails,
    updateTradeOrder,
    updateAssetSettlement,
    deleteRentalOrder,
    deleteTradeOrder,
  } = usePortfolioStore(
    useShallow((s) => ({
      assets: s.assets,
      dictionary: s.dictionary,
      dictionaryMap: s.dictionaryMap,
      summary: s.summary,
      feeConfig: s.feeConfig,
      addRental: s.addRental,
      addManualBuy: s.addManualBuy,
      settleAssetById: s.settleAssetById,
      updateRentalDetails: s.updateRentalDetails,
      updateTradeOrder: s.updateTradeOrder,
      updateAssetSettlement: s.updateAssetSettlement,
      deleteRentalOrder: s.deleteRentalOrder,
      deleteTradeOrder: s.deleteTradeOrder,
    })),
  );

  const isEditingRental = Boolean(editingRental);
  const isEditingTrade = Boolean(editingTrade);
  const isEditingSettlementOnly = Boolean(!editingTrade && editingSettlementAsset);
  const isEditing = isEditingRental || isEditingTrade || isEditingSettlementOnly;

  const initialOrderKind: ManualOrderKind = editingRental
    ? 'RENTAL'
    : editingTrade
      ? editingTrade.direction === 'BUY'
        ? 'BUY'
        : 'SELL'
      : editingSettlementAsset
        ? 'SELL'
        : defaultOrderKind;

  const [orderKind, setOrderKind] = useState<ManualOrderKind>(initialOrderKind);
  const [selectedAssetId, setSelectedAssetId] = useState<string>(() => {
    if (editingRental?.assetId) return editingRental.assetId;
    if (editingTrade?.assetId) return editingTrade.assetId;
    if (editingSettlementAsset?.id) return editingSettlementAsset.id;
    return fixedAssetId ?? assets[0]?.id ?? '';
  });
  const [assetSearch, setAssetSearch] = useState('');

  // Skin catalog search state (for creating new holding on BUY)
  const [skinQuery, setSkinQuery] = useState('');
  const [pickedSkin, setPickedSkin] = useState<PickedSkin | null>(null);
  const [exterior, setExterior] = useState<ExteriorCode>('NONE');

  // Rental form state
  const [platform, setPlatform] = useState<TradingPlatformCode>(() => {
    const p = editingRental?.platform;
    return p === 'BUFF' || p === 'UUYP' || p === 'C5' || p === 'ECO'
      ? p
      : defaultPlatform;
  });
  const [status, setStatus] = useState<RentalStatus>(
    () =>
      editingRental
        ? editingRental.status === 'ACTIVE'
          ? 'ACTIVE'
          : 'COMPLETED'
        : defaultStatus,
  );
  const [rentDays, setRentDays] = useState(() =>
    editingRental ? String(Math.max(1, editingRental.leaseDays)) : '8',
  );
  const [dailyRentYuan, setDailyRentYuan] = useState(() => {
    if (!editingRental) return '';
    const days = Math.max(1, editingRental.leaseDays);
    return (editingRental.grossRentCents / 100 / days).toFixed(2);
  });
  const [totalGrossYuan, setTotalGrossYuan] = useState(() =>
    editingRental ? (editingRental.grossRentCents / 100).toFixed(2) : '',
  );
  const [lastEditedRentField, setLastEditedRentField] = useState<RentAmountField>(
    () => (editingRental ? 'TOTAL' : 'DAILY'),
  );
  const [feePctStr, setFeePctStr] = useState(() => {
    if (editingRental) {
      if (editingRental.grossRentCents <= 0) return '0';
      const pct = (editingRental.platformFeeCents / editingRental.grossRentCents) * 100;
      return String(Number(pct.toFixed(2)));
    }
    return String(
      Number((getRentalFeeRateForPlatform(feeConfig, defaultPlatform) * 100).toFixed(2)),
    );
  });
  const [feeManuallyEdited, setFeeManuallyEdited] = useState(() => Boolean(editingRental));
  const [isSubleased, setIsSubleased] = useState(() => Boolean(editingRental?.isSubleased));
  const [subleaseRewardPctStr, setSubleaseRewardPctStr] = useState(() => {
    if (editingRental?.isSubleased && editingRental.grossRentCents > 0) {
      const rewardCents = editingRental.subleaseRewardCents ?? 0;
      const pct = (rewardCents / editingRental.grossRentCents) * 100;
      return String(Number(pct.toFixed(2)));
    }
    return String(Number((getC5SubleaseRewardRate(feeConfig) * 100).toFixed(2)));
  });
  const [compYuan, setCompYuan] = useState(() =>
    editingRental ? (editingRental.compensationCents / 100).toFixed(2) : '0',
  );
  const [startDateStr, setStartDateStr] = useState(() => {
    if (editingRental) return formatDateInput(editingRental.startTime);
    return formatDateInput(
      Math.floor(Date.now() / 1000) - (defaultStatus === 'COMPLETED' ? 8 * 86400 : 0),
    );
  });

  // Buy form state
  const isEditingBuy = Boolean(editingTrade && editingTrade.direction === 'BUY');
  const [buyMode, setBuyMode] = useState<'NEW' | 'EXISTING'>(() =>
    isEditingBuy ? 'EXISTING' : 'NEW',
  );
  const [buyPlatform, setBuyPlatform] = useState<PlatformCode>(
    () => (isEditingBuy && editingTrade ? editingTrade.platform : defaultPlatform),
  );
  const [buyCostYuan, setBuyCostYuan] = useState(() =>
    isEditingBuy && editingTrade
      ? (editingTrade.grossAmountCents / 100).toFixed(2)
      : '',
  );
  const [buyDateStr, setBuyDateStr] = useState(() =>
    isEditingBuy && editingTrade
      ? formatDateInput(editingTrade.tradeTime)
      : formatDateInput(Math.floor(Date.now() / 1000)),
  );
  const [buyInitStatus, setBuyInitStatus] =
    useState<Exclude<AssetStatus, 'SETTLED'>>('IN_INVENTORY');
  const [buyPurpose, setBuyPurpose] = useState<AssetHoldingPurpose>('APPRECIATION');
  const [buyWearRaw, setBuyWearRaw] = useState('');
  const [buySeedStr, setBuySeedStr] = useState('');
  const [buyNotes, setBuyNotes] = useState('');

  // Sell form state
  const isEditingSell = Boolean(
    (editingTrade && editingTrade.direction !== 'BUY') || editingSettlementAsset,
  );
  const activeAssets = useMemo(
    () => assets.filter((a) => a.status !== 'SETTLED'),
    [assets],
  );
  const sellCandidatePool = useMemo(() => {
    if (isEditingSell) {
      return assets;
    }
    if (fixedAssetId) {
      const target = assets.find((a) => a.id === fixedAssetId);
      if (target && target.status === 'SETTLED') return [target];
    }
    return activeAssets;
  }, [activeAssets, assets, fixedAssetId, isEditingSell]);

  const [sellPlatform, setSellPlatform] = useState<PlatformCode>(() => {
    if (editingTrade && editingTrade.direction !== 'BUY') return editingTrade.platform;
    if (editingSettlementAsset?.purchasePlatform) return editingSettlementAsset.purchasePlatform;
    return defaultPlatform;
  });
  const [sellType, setSellType] = useState<SettledType>(() => {
    if (editingSettlementAsset?.settledType) return editingSettlementAsset.settledType;
    if (editingTrade && editingTrade.direction === 'BUYOUT') return 'BOUGHT_OUT';
    if (editingTrade && editingTrade.direction !== 'BUY' && editingTrade.assetId) {
      const linked = assets.find((a) => a.id === editingTrade.assetId);
      if (linked?.settledType) return linked.settledType;
    }
    return 'SOLD';
  });
  const [sellGrossYuan, setSellGrossYuan] = useState(() => {
    if (editingTrade && editingTrade.direction !== 'BUY') {
      return (editingTrade.grossAmountCents / 100).toFixed(2);
    }
    if (editingSettlementAsset) {
      return ((editingSettlementAsset.settledNetCents ?? 0) / 100).toFixed(2);
    }
    if (fixedAssetId && initialOrderKind === 'SELL') {
      const floor = summary?.metricsByAssetId[fixedAssetId]?.marketFloorValueCents;
      if (floor && floor > 0) return (floor / 100).toFixed(2);
    }
    return '';
  });
  const [sellFeeYuan, setSellFeeYuan] = useState(() => {
    if (editingTrade && editingTrade.direction !== 'BUY') {
      return (editingTrade.feeCents / 100).toFixed(2);
    }
    return '0';
  });
  const [sellDateStr, setSellDateStr] = useState(() => {
    if (editingTrade && editingTrade.direction !== 'BUY') {
      return formatDateInput(editingTrade.tradeTime);
    }
    if (editingSettlementAsset?.settledTime) {
      return formatDateInput(editingSettlementAsset.settledTime);
    }
    return formatDateInput(Math.floor(Date.now() / 1000));
  });

  // Filtered candidate pools
  const sortedBuyCandidates = useMemo(() => {
    const q = assetSearch.trim().toLowerCase();
    const list = q
      ? assets.filter((a) => {
          const dict = dictionaryMap[a.canonicalId];
          const hay = `${dict?.cnName ?? ''} ${dict?.marketHashName ?? ''} ${a.paintWearRaw ?? ''} ${a.paintSeed ?? ''}`.toLowerCase();
          return hay.includes(q);
        })
      : [...assets];
    return list.sort((a, b) => {
      if (a.id === selectedAssetId) return -1;
      if (b.id === selectedAssetId) return 1;
      const aUnlinked = a.costSource === 'UNLINKED' || a.purchaseCostCents <= 0 ? 0 : 1;
      const bUnlinked = b.costSource === 'UNLINKED' || b.purchaseCostCents <= 0 ? 0 : 1;
      return aUnlinked - bUnlinked;
    });
  }, [assetSearch, assets, dictionaryMap, selectedAssetId]);

  const filteredRentalAssets = useMemo(() => {
    const q = assetSearch.trim().toLowerCase();
    const list = q
      ? assets.filter((a) => {
          const dict = dictionaryMap[a.canonicalId];
          const hay = `${dict?.cnName ?? ''} ${dict?.marketHashName ?? ''} ${a.paintWearRaw ?? ''} ${a.paintSeed ?? ''}`.toLowerCase();
          return hay.includes(q);
        })
      : [...assets];
    return list.sort((a, b) => {
      if (a.id === selectedAssetId) return -1;
      if (b.id === selectedAssetId) return 1;
      const aSame = editingRental && a.canonicalId === editingRental.canonicalId ? 0 : 1;
      const bSame = editingRental && b.canonicalId === editingRental.canonicalId ? 0 : 1;
      return aSame - bSame;
    });
  }, [assetSearch, assets, dictionaryMap, editingRental, selectedAssetId]);

  const filteredSellAssets = useMemo(() => {
    const q = assetSearch.trim().toLowerCase();
    const list = q
      ? sellCandidatePool.filter((a) => {
          const dict = dictionaryMap[a.canonicalId];
          const hay = `${dict?.cnName ?? ''} ${dict?.marketHashName ?? ''} ${a.paintWearRaw ?? ''} ${a.paintSeed ?? ''}`.toLowerCase();
          return hay.includes(q);
        })
      : [...sellCandidatePool];
    return list.sort((a, b) => {
      if (a.id === selectedAssetId) return -1;
      if (b.id === selectedAssetId) return 1;
      return 0;
    });
  }, [assetSearch, dictionaryMap, sellCandidatePool, selectedAssetId]);

  const skinCandidates = useMemo(() => {
    const q = skinQuery.trim().toLowerCase();
    if (!q) return [];
    const results: {
      key: string;
      source: 'LOCAL' | 'VALVE';
      label: string;
      sub: string;
      skin: PickedSkin;
    }[] = [];
    const seenEn = new Set<string>();

    const localMatches = dictionary.filter(
      (d) =>
        d.cnName.toLowerCase().includes(q) ||
        d.marketHashName.toLowerCase().includes(q),
    );
    for (const d of localMatches.slice(0, 8)) {
      seenEn.add(d.marketHashName.toLowerCase());
      results.push({
        key: `local-${d.canonicalId}`,
        source: 'LOCAL',
        label: itemDisplayName(language, d, d.canonicalId),
        sub: d.marketHashName,
        skin: {
          canonicalId: d.canonicalId,
          marketHashName: d.marketHashName,
          cnName: d.cnName,
          needsExteriorPicker: false,
        },
      });
    }
    for (const row of searchValveCatalog(q, 10)) {
      if (seenEn.has(row.nameEn.toLowerCase())) continue;
      seenEn.add(row.nameEn.toLowerCase());
      const zh = row.nameZh || row.nameEn;
      results.push({
        key: `valve-${row.nameEn}`,
        source: 'VALVE',
        label: language === 'en' ? row.nameEn : zh,
        sub: language === 'en' ? zh : row.nameEn,
        skin: {
          marketHashName: row.nameEn,
          cnName: zh,
          needsExteriorPicker: !hasExteriorSuffix(row.nameEn),
        },
      });
    }
    return results;
  }, [dictionary, language, skinQuery]);

  const activeAssetId = isEditing
    ? selectedAssetId
    : (fixedAssetId ?? (selectedAssetId || assets[0]?.id || ''));
  const activeAsset = useMemo(
    () => assets.find((a) => a.id === activeAssetId),
    [assets, activeAssetId],
  );
  const effectiveBuyMode = isEditingBuy ? 'EXISTING' : assets.length === 0 ? 'NEW' : buyMode;
  const activeSellAsset = useMemo(() => {
    if (selectedAssetId) {
      const hit = sellCandidatePool.find((a) => a.id === selectedAssetId);
      if (hit) return hit;
    }
    return sellCandidatePool[0] ?? undefined;
  }, [selectedAssetId, sellCandidatePool]);

  const handleChangeRentDays = (nextDays: string) => {
    setRentDays(nextDays);
    const synced = syncRentalAmounts({
      editedField: 'DAYS',
      lastEditedRentField,
      daysStr: nextDays,
      dailyStr: dailyRentYuan,
      totalStr: totalGrossYuan,
    });
    setDailyRentYuan(synced.dailyStr);
    setTotalGrossYuan(synced.totalStr);
    setLastEditedRentField(synced.lastEditedRentField);
  };

  const handleChangeDailyRent = (nextDaily: string) => {
    const synced = syncRentalAmounts({
      editedField: 'DAILY',
      lastEditedRentField,
      daysStr: rentDays,
      dailyStr: nextDaily,
      totalStr: totalGrossYuan,
    });
    setDailyRentYuan(synced.dailyStr);
    setTotalGrossYuan(synced.totalStr);
    setLastEditedRentField(synced.lastEditedRentField);
  };

  const handleChangeTotalGross = (nextTotal: string) => {
    const synced = syncRentalAmounts({
      editedField: 'TOTAL',
      lastEditedRentField,
      daysStr: rentDays,
      dailyStr: dailyRentYuan,
      totalStr: nextTotal,
    });
    setDailyRentYuan(synced.dailyStr);
    setTotalGrossYuan(synced.totalStr);
    setLastEditedRentField(synced.lastEditedRentField);
  };

  const handleChangeRentalPlatform = (nextPlatform: TradingPlatformCode) => {
    setPlatform(nextPlatform);
    if (!feeManuallyEdited) {
      setFeePctStr(
        String(
          Number((getRentalFeeRateForPlatform(feeConfig, nextPlatform) * 100).toFixed(2)),
        ),
      );
    }
  };

  const handleChangeFeePct = (nextFee: string) => {
    setFeeManuallyEdited(true);
    setFeePctStr(nextFee);
  };

  const parsedFeeRate = Math.max(0, Math.min(0.8, (Number(feePctStr) || 0) / 100));
  const parsedSubleaseRewardRate = isSubleased
    ? Math.max(0, Math.min(0.5, (Number(subleaseRewardPctStr) || 0) / 100))
    : 0;
  const previewGrossCents = useMemo(() => {
    const totalCents = yuanToCents(totalGrossYuan);
    if (totalCents > 0) return totalCents;
    const days = Number.parseInt(rentDays, 10) || 0;
    const dailyCents = yuanToCents(dailyRentYuan);
    return days > 0 && dailyCents > 0 ? days * dailyCents : 0;
  }, [rentDays, dailyRentYuan, totalGrossYuan]);
  const previewFeeCents = Math.round(previewGrossCents * parsedFeeRate);
  const previewSubleaseRewardCents = isSubleased
    ? Math.min(
        Math.max(0, previewGrossCents - previewFeeCents),
        Math.round(previewGrossCents * parsedSubleaseRewardRate),
      )
    : 0;
  const previewNetCents = Math.max(
    0,
    previewGrossCents - previewFeeCents - previewSubleaseRewardCents,
  );

  const sellGrossCents = yuanToCents(sellGrossYuan);
  const activeSellFeeRate = getSellFeeRateForPlatform(feeConfig, sellPlatform);
  const sellFeeCents = Math.max(0, yuanToCents(sellFeeYuan || '0'));
  const sellNetPreviewCents = Math.max(0, sellGrossCents - sellFeeCents);

  const handleSaveRental = () => {
    const days = Number.parseInt(rentDays, 10);
    if (!Number.isInteger(days) || days <= 0) {
      Alert.alert(t(copy.missingDuration), t(copy.invalidDuration));
      return;
    }
    const parsedStart = parseDateInputToUnixSec(startDateStr);
    if (parsedStart === null) {
      Alert.alert(t(copy.invalidDate), t(copy.dateHint));
      return;
    }
    const compCents = Math.max(0, yuanToCents(compYuan));
    if (previewGrossCents <= 0) {
      Alert.alert(t(copy.missingGrossRent), t(copy.grossRentPositive));
      return;
    }

    try {
      if (editingRental) {
        updateRentalDetails({
          rentalId: editingRental.id,
          assetId: activeAsset?.id,
          platform,
          status,
          startTime: parsedStart,
          leaseDays: days,
          grossRentCents: previewGrossCents,
          platformFeeCents: previewFeeCents,
          isSubleased,
          subleaseRewardCents: previewSubleaseRewardCents,
          compensationCents: compCents,
          lockFee: true,
        });
      } else {
        if (!activeAsset) {
          Alert.alert(t(copy.chooseItem), t(copy.noItemsAlert));
          return;
        }
        const depositCents =
          summary?.metricsByAssetId[activeAsset.id]?.marketFloorValueCents ??
          activeAsset.purchaseCostCents;
        addRental({
          assetId: activeAsset.id,
          platform,
          status,
          leaseDays: days,
          dailyRentCents: Math.max(1, Math.round(previewGrossCents / days)),
          grossRentOverrideCents: previewGrossCents,
          platformFeeRate: parsedFeeRate,
          isSubleased,
          subleaseRewardRate: parsedSubleaseRewardRate,
          subleaseRewardCents: previewSubleaseRewardCents,
          depositCents,
          compensationCents: compCents,
          startTime: parsedStart,
        });
      }
      onClose();
    } catch (err) {
      Alert.alert(
        t(copy.saveFailed),
        localizeErrorMessage(language, err),
      );
    }
  };

  const handleSaveBuy = () => {
    const costCents = yuanToCents(buyCostYuan);
    if (costCents <= 0) {
      Alert.alert(t(copy.missingCost), t(copy.missingCostBody));
      return;
    }
    const parsedTime = parseDateInputToUnixSec(buyDateStr);
    if (parsedTime === null) {
      Alert.alert(t(copy.invalidDate), t(copy.dateHint));
      return;
    }

    try {
      if (editingTrade && editingTrade.direction === 'BUY') {
        updateTradeOrder({
          tradeOrderId: editingTrade.id,
          assetId: activeAsset?.id,
          platform: buyPlatform,
          tradeTime: parsedTime,
          grossAmountCents: costCents,
          feeCents: editingTrade.feeCents,
        });
      } else if (effectiveBuyMode === 'EXISTING') {
        if (!activeAsset) {
          Alert.alert(t(copy.chooseItem), t(copy.noItemsAlert));
          return;
        }
        addManualBuy({
          targetAssetId: activeAsset.id,
          purchasePlatform: buyPlatform,
          purchaseCostCents: costCents,
          purchaseTime: parsedTime,
          notes: buyNotes.trim() || null,
        });
      } else {
        const parsedSeed = buySeedStr.trim()
          ? Number.parseInt(buySeedStr.trim(), 10)
          : null;
        if (
          parsedSeed !== null &&
          (!Number.isInteger(parsedSeed) || parsedSeed < 0 || parsedSeed > 1000)
        ) {
          Alert.alert(t(copy.invalidDate), t(copy.invalidSeed));
          return;
        }
        const resolvedSkin =
          pickedSkin ??
          (skinQuery.trim()
            ? {
                marketHashName: skinQuery.trim(),
                cnName: skinQuery.trim(),
                needsExteriorPicker: !hasExteriorSuffix(skinQuery.trim()),
              }
            : null);
        if (!resolvedSkin) {
          Alert.alert(t(copy.missingSkin), t(copy.missingSkinBody));
          return;
        }
        addManualBuy({
          canonicalId: resolvedSkin.canonicalId,
          marketHashName: resolvedSkin.marketHashName,
          cnName: resolvedSkin.cnName,
          exterior: resolvedSkin.needsExteriorPicker ? exterior : null,
          purchasePlatform: buyPlatform,
          purchaseCostCents: costCents,
          purchaseTime: parsedTime,
          initialStatus: buyInitStatus,
          holdingPurpose: buyPurpose,
          paintWearRaw: buyWearRaw.trim() || null,
          paintSeed: parsedSeed,
          notes: buyNotes.trim() || null,
        });
      }
      onClose();
    } catch (err) {
      Alert.alert(
        t(copy.saveFailed),
        localizeErrorMessage(language, err),
      );
    }
  };

  const handleSaveSell = () => {
    const grossCents = yuanToCents(sellGrossYuan);
    if (grossCents < 0 || sellGrossYuan.trim() === '') {
      Alert.alert(t(copy.missingSellPrice), t(copy.missingSellPriceBody));
      return;
    }
    const feeCents = Math.max(0, yuanToCents(sellFeeYuan || '0'));
    if (feeCents > grossCents) {
      Alert.alert(t(copy.missingSellPrice), t(copy.feeExceedsPrice));
      return;
    }
    const parsedTime = parseDateInputToUnixSec(sellDateStr);
    if (parsedTime === null) {
      Alert.alert(t(copy.invalidDate), t(copy.dateHint));
      return;
    }
    const netCents = Math.max(0, grossCents - feeCents);

    try {
      if (editingTrade && editingTrade.direction !== 'BUY') {
        updateTradeOrder({
          tradeOrderId: editingTrade.id,
          assetId: activeSellAsset?.id,
          settledType: sellType,
          direction: sellType === 'BOUGHT_OUT' ? 'BUYOUT' : 'SELL',
          platform: sellPlatform,
          tradeTime: parsedTime,
          grossAmountCents: grossCents,
          feeCents,
          netAmountCents: netCents,
          lockFee: true,
        });
      } else if (editingSettlementAsset) {
        updateAssetSettlement({
          assetId: editingSettlementAsset.id,
          settledTime: parsedTime,
          settledType: sellType,
          platform: sellPlatform,
          grossAmountCents: grossCents,
          feeCents,
          settledNetCents: netCents,
        });
      } else {
        if (!activeSellAsset) {
          Alert.alert(t(copy.chooseItem), t(copy.noActiveHoldings));
          return;
        }
        settleAssetById({
          assetId: activeSellAsset.id,
          settledType: sellType,
          grossAmountCents: grossCents,
          feeCents,
          settledNetCents: netCents,
          settledTime: parsedTime,
          platform: sellPlatform,
        });
      }
      onClose();
    } catch (err) {
      Alert.alert(
        t(copy.saveFailed),
        localizeErrorMessage(language, err),
      );
    }
  };

  const handleDeleteCurrent = () => {
    if (editingRental) {
      Alert.alert(t(copy.deleteConfirmTitle), t(copy.deleteRentalConfirmBody), [
        { text: t(copy.cancel), style: 'cancel' },
        {
          text: t(copy.deleteThisRental),
          style: 'destructive',
          onPress: () => {
            deleteRentalOrder(editingRental.id);
            onClose();
          },
        },
      ]);
      return;
    }
    if (editingTrade) {
      Alert.alert(t(copy.deleteConfirmTitle), t(copy.deleteOrderConfirmBody), [
        { text: t(copy.cancel), style: 'cancel' },
        {
          text: t(copy.deleteThisOrder),
          style: 'destructive',
          onPress: () => {
            deleteTradeOrder(editingTrade.id);
            onClose();
          },
        },
      ]);
    }
  };

  const modalTitle = editingRental
    ? t(copy.editRentalTitle)
    : editingTrade
      ? editingTrade.direction === 'BUY'
        ? t(copy.editBuyTitle)
        : t(copy.editSellTitle)
      : editingSettlementAsset
        ? t(copy.editSellTitle)
        : fixedAssetId
          ? initialOrderKind === 'SELL'
            ? t(copy.kindSell)
            : t(copy.title)
          : t(copy.modalTitleAll);

  const handleSubmit =
    orderKind === 'BUY'
      ? handleSaveBuy
      : orderKind === 'SELL'
        ? handleSaveSell
        : handleSaveRental;

  const submitLabel = isEditing
    ? t(copy.saveChanges)
    : orderKind === 'BUY'
      ? t(copy.saveBuyBtn)
      : orderKind === 'SELL'
        ? t(copy.saveSellBtn)
        : t(copy.confirm);

  const showAssetPickerInForm = isEditing ? !isEditingSettlementOnly : !fixedAssetId;
  const showKindSwitcher = !isEditing && !fixedAssetId;

  return (
    <KeyboardAvoidingView style={styles.backdrop} behavior="padding">
      <View style={styles.card}>
        <View style={styles.grabber} />
        <View style={styles.headerRow}>
          <Text style={styles.title}>{modalTitle}</Text>
          <Pressable style={styles.closeBtn} onPress={onClose} hitSlop={8}>
            <Ionicons name="close" size={18} color={COLORS.textSecondary} />
          </Pressable>
        </View>

        {showKindSwitcher ? (
          <View style={styles.kindSwitcher}>
            {(['BUY', 'SELL', 'RENTAL'] as ManualOrderKind[]).map((kind) => {
              const active = orderKind === kind;
              const label =
                kind === 'BUY'
                  ? copy.kindBuy
                  : kind === 'SELL'
                    ? copy.kindSell
                    : copy.kindRental;
              return (
                <Pressable
                  key={kind}
                  onPress={() => setOrderKind(kind)}
                  style={[styles.kindTab, active && styles.kindTabActive]}
                >
                  <Text
                    style={[
                      styles.kindTabText,
                      active && styles.kindTabTextActive,
                    ]}
                  >
                    {t(label)}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        ) : null}

        <ScrollView
          style={styles.scrollArea}
          contentContainerStyle={styles.scrollContent}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          {orderKind === 'BUY' ? (
            <ManualBuyForm
              isEditing={isEditingBuy}
              assets={assets}
              dictionaryMap={dictionaryMap}
              effectiveBuyMode={effectiveBuyMode}
              onChangeBuyMode={setBuyMode}
              skinQuery={skinQuery}
              onChangeSkinQuery={setSkinQuery}
              pickedSkin={pickedSkin}
              onPickSkin={setPickedSkin}
              skinCandidates={skinCandidates}
              hasExteriorSuffix={hasExteriorSuffix}
              exterior={exterior}
              onChangeExterior={setExterior}
              assetSearch={assetSearch}
              onChangeAssetSearch={setAssetSearch}
              sortedBuyCandidates={sortedBuyCandidates}
              activeAsset={activeAsset}
              onSelectAssetId={setSelectedAssetId}
              buyPlatform={buyPlatform}
              onChangeBuyPlatform={setBuyPlatform}
              buyCostYuan={buyCostYuan}
              onChangeBuyCostYuan={setBuyCostYuan}
              buyDateStr={buyDateStr}
              onChangeBuyDateStr={setBuyDateStr}
              buyInitStatus={buyInitStatus}
              onChangeBuyInitStatus={setBuyInitStatus}
              buyPurpose={buyPurpose}
              onChangeBuyPurpose={setBuyPurpose}
              buyWearRaw={buyWearRaw}
              onChangeBuyWearRaw={setBuyWearRaw}
              buySeedStr={buySeedStr}
              onChangeBuySeedStr={setBuySeedStr}
              buyNotes={buyNotes}
              onChangeBuyNotes={setBuyNotes}
            />
          ) : orderKind === 'SELL' ? (
            <ManualSellForm
              showAssetPicker={showAssetPickerInForm}
              isEditing={isEditingSell}
              activeAssets={sellCandidatePool}
              dictionaryMap={dictionaryMap}
              assetSearch={assetSearch}
              onChangeAssetSearch={setAssetSearch}
              filteredSellAssets={filteredSellAssets}
              activeSellAsset={activeSellAsset}
              onSelectAssetId={setSelectedAssetId}
              sellType={sellType}
              onChangeSellType={setSellType}
              sellPlatform={sellPlatform}
              onChangeSellPlatform={setSellPlatform}
              sellGrossYuan={sellGrossYuan}
              onChangeSellGrossYuan={setSellGrossYuan}
              sellFeeYuan={sellFeeYuan}
              onChangeSellFeeYuan={setSellFeeYuan}
              sellGrossCents={sellGrossCents}
              activeSellFeeRate={activeSellFeeRate}
              sellDateStr={sellDateStr}
              onChangeSellDateStr={setSellDateStr}
              sellNetPreviewCents={sellNetPreviewCents}
            />
          ) : (
            <ManualRentalForm
              showAssetPicker={showAssetPickerInForm}
              isEditing={isEditingRental}
              assets={assets}
              dictionaryMap={dictionaryMap}
              assetSearch={assetSearch}
              onChangeAssetSearch={setAssetSearch}
              filteredRentalAssets={filteredRentalAssets}
              activeAsset={activeAsset}
              onSelectAssetId={setSelectedAssetId}
              platform={platform}
              onChangePlatform={handleChangeRentalPlatform}
              status={status}
              onChangeStatus={setStatus}
              rentDays={rentDays}
              onChangeRentDays={handleChangeRentDays}
              dailyRentYuan={dailyRentYuan}
              onChangeDailyRentYuan={handleChangeDailyRent}
              totalGrossYuan={totalGrossYuan}
              onChangeTotalGrossYuan={handleChangeTotalGross}
              startDateStr={startDateStr}
              onChangeStartDateStr={setStartDateStr}
              feePctStr={feePctStr}
              onChangeFeePctStr={handleChangeFeePct}
              isSubleased={isSubleased}
              onChangeIsSubleased={(next) => {
                setIsSubleased(next);
                if (next && subleaseRewardPctStr.trim() === '') {
                  setSubleaseRewardPctStr(
                    String(
                      Number(
                        (getC5SubleaseRewardRate(feeConfig) * 100).toFixed(2),
                      ),
                    ),
                  );
                }
              }}
              subleaseRewardPctStr={subleaseRewardPctStr}
              onChangeSubleaseRewardPctStr={setSubleaseRewardPctStr}
              compYuan={compYuan}
              onChangeCompYuan={setCompYuan}
              previewGrossCents={previewGrossCents}
              previewFeeCents={previewFeeCents}
              previewSubleaseRewardCents={previewSubleaseRewardCents}
              previewNetCents={previewNetCents}
            />
          )}
        </ScrollView>

        <View style={styles.actions}>
          <Pressable style={styles.cancelBtn} onPress={onClose}>
            <Text style={styles.cancelText}>{t(copy.cancel)}</Text>
          </Pressable>
          <Pressable style={styles.saveBtn} onPress={handleSubmit}>
            <Text style={styles.saveText}>{submitLabel}</Text>
          </Pressable>
        </View>

        {editingRental || editingTrade ? (
          <Pressable style={styles.deleteBtn} onPress={handleDeleteCurrent}>
            <Text style={styles.deleteText}>
              {editingRental ? t(copy.deleteThisRental) : t(copy.deleteThisOrder)}
            </Text>
          </Pressable>
        ) : null}
      </View>
    </KeyboardAvoidingView>
  );
}

const createStyles = (COLORS: ThemeColors) =>
  StyleSheet.create({
    backdrop: {
      flex: 1,
      backgroundColor: COLORS.overlay,
      justifyContent: 'flex-end',
    },
    card: {
      backgroundColor: COLORS.surface,
      borderTopLeftRadius: 24,
      borderTopRightRadius: 24,
      paddingHorizontal: SPACING.lg,
      paddingTop: 10,
      paddingBottom: SPACING.lg,
      maxHeight: '90%',
      borderTopWidth: 1,
      borderColor: COLORS.border,
    },
    grabber: {
      alignSelf: 'center',
      width: 36,
      height: 4,
      borderRadius: 2,
      backgroundColor: COLORS.borderActive,
      marginBottom: 12,
    },
    headerRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      marginBottom: SPACING.md,
    },
    title: {
      fontSize: 17,
      fontWeight: '700',
      color: COLORS.textPrimary,
      letterSpacing: -0.2,
    },
    closeBtn: {
      width: 32,
      height: 32,
      borderRadius: RADIUS.pill,
      backgroundColor: COLORS.surfaceElevated,
      borderWidth: 1,
      borderColor: COLORS.border,
      alignItems: 'center',
      justifyContent: 'center',
    },
    kindSwitcher: {
      flexDirection: 'row',
      backgroundColor: COLORS.bg,
      borderRadius: RADIUS.md,
      borderWidth: 1,
      borderColor: COLORS.border,
      padding: 3,
      gap: 3,
      marginBottom: SPACING.md,
    },
    kindTab: {
      flex: 1,
      paddingVertical: 8,
      borderRadius: RADIUS.sm,
      alignItems: 'center',
      justifyContent: 'center',
    },
    kindTabActive: {
      backgroundColor: COLORS.accent,
    },
    kindTabText: {
      fontSize: 13,
      fontWeight: '600',
      color: COLORS.textMuted,
    },
    kindTabTextActive: {
      color: COLORS.accentText,
      fontWeight: '700',
    },
    scrollArea: {
      maxHeight: 520,
    },
    scrollContent: {
      paddingBottom: SPACING.sm,
    },
    actions: {
      flexDirection: 'row',
      gap: 8,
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
    cancelText: {
      color: COLORS.textSecondary,
      fontWeight: '600',
      fontSize: 14,
    },
    saveBtn: {
      flex: 2,
      paddingVertical: 13,
      borderRadius: RADIUS.md,
      backgroundColor: COLORS.accent,
      alignItems: 'center',
    },
    saveText: {
      color: COLORS.accentText,
      fontWeight: '700',
      fontSize: 14,
    },
    deleteBtn: {
      marginTop: 8,
      paddingVertical: 11,
      borderRadius: RADIUS.md,
      backgroundColor: COLORS.redSoft,
      alignItems: 'center',
      justifyContent: 'center',
    },
    deleteText: {
      color: COLORS.red,
      fontSize: 13,
      fontWeight: '700',
    },
  });
