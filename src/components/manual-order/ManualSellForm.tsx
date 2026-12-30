import React from 'react';
import { Pressable, Text, TextInput, View } from 'react-native';
import { DatePickerField } from '@/components/DatePickerField';
import { ManualAssetPicker } from '@/components/manual-order/ManualAssetPicker';
import { formatCents } from '@/engine/finance';
import { rentalMessages as copy } from '@/i18n/messages/rental';
import { useTranslation } from '@/i18n/useTranslation';
import { useTheme } from '@/theme/ThemeProvider';
import { PLATFORM_META, SETTLED_META } from '@/theme/tokens';
import type {
  AssetRecord,
  ItemDictionaryRecord,
  PlatformCode,
  SettledType,
} from '@/types/domain';
import {
  SETTLE_TYPES,
  TRADE_PLATFORMS,
  useManualOrderStyles,
} from './manualOrderStyles';

interface ManualSellFormProps {
  showAssetPicker: boolean;
  isEditing: boolean;
  activeAssets: AssetRecord[];
  dictionaryMap: Record<string, ItemDictionaryRecord>;
  assetSearch: string;
  onChangeAssetSearch: (value: string) => void;
  filteredSellAssets: AssetRecord[];
  activeSellAsset: AssetRecord | undefined;
  onSelectAssetId: (id: string) => void;
  sellType: SettledType;
  onChangeSellType: (type: SettledType) => void;
  sellPlatform: PlatformCode;
  onChangeSellPlatform: (platform: PlatformCode) => void;
  sellGrossYuan: string;
  onChangeSellGrossYuan: (value: string) => void;
  sellFeeYuan: string;
  onChangeSellFeeYuan: (value: string) => void;
  sellGrossCents: number;
  activeSellFeeRate: number;
  sellDateStr: string;
  onChangeSellDateStr: (value: string) => void;
  sellNetPreviewCents: number;
}

export function ManualSellForm({
  showAssetPicker,
  isEditing,
  activeAssets,
  dictionaryMap,
  assetSearch,
  onChangeAssetSearch,
  filteredSellAssets,
  activeSellAsset,
  onSelectAssetId,
  sellType,
  onChangeSellType,
  sellPlatform,
  onChangeSellPlatform,
  sellGrossYuan,
  onChangeSellGrossYuan,
  sellFeeYuan,
  onChangeSellFeeYuan,
  sellGrossCents,
  activeSellFeeRate,
  sellDateStr,
  onChangeSellDateStr,
  sellNetPreviewCents,
}: ManualSellFormProps) {
  const { t } = useTranslation();
  const { colors } = useTheme();
  const styles = useManualOrderStyles();

  return (
    <>
      {showAssetPicker ? (
        <ManualAssetPicker
          label={isEditing ? t(copy.selectHoldingLabel) : t(copy.itemCount, activeAssets.length)}
          assets={filteredSellAssets}
          dictionaryMap={dictionaryMap}
          selectedAsset={activeSellAsset}
          onSelectAsset={onSelectAssetId}
          search={assetSearch}
          onChangeSearch={onChangeAssetSearch}
          emptyText={t(copy.noActiveHoldings)}
        />
      ) : null}

      <Text style={styles.label}>{t(copy.settlementType)}</Text>
      <View style={styles.chipRow}>
        {SETTLE_TYPES.map((st) => (
          <Pressable
            key={st}
            onPress={() => onChangeSellType(st)}
            style={[styles.chip, sellType === st && styles.chipActive]}
          >
            <Text
              style={[styles.chipText, sellType === st && styles.chipTextActive]}
            >
              {t(SETTLED_META[st])}
            </Text>
          </Pressable>
        ))}
      </View>

      <Text style={styles.label}>{t(copy.sellPlatform)}</Text>
      <View style={styles.chipRow}>
        {TRADE_PLATFORMS.map((p) => (
          <Pressable
            key={p}
            onPress={() => onChangeSellPlatform(p)}
            style={[styles.chip, sellPlatform === p && styles.chipActive]}
          >
            <Text
              style={[
                styles.chipText,
                sellPlatform === p && styles.chipTextActive,
              ]}
            >
              {t(PLATFORM_META[p].short)}
            </Text>
          </Pressable>
        ))}
      </View>

      <View style={styles.twoCol}>
        <View style={{ flex: 1 }}>
          <Text style={styles.label}>{t(copy.grossSellPrice)}</Text>
          <TextInput
            value={sellGrossYuan}
            onChangeText={onChangeSellGrossYuan}
            keyboardType="decimal-pad"
            placeholder={t(copy.grossSellExample)}
            placeholderTextColor={colors.textMuted}
            style={styles.input}
          />
        </View>
        <View style={{ flex: 1 }}>
          <Text style={styles.label}>{t(copy.sellFeeLabel)}</Text>
          <TextInput
            value={sellFeeYuan}
            onChangeText={onChangeSellFeeYuan}
            keyboardType="decimal-pad"
            placeholder="0.00"
            placeholderTextColor={colors.textMuted}
            style={styles.input}
          />
        </View>
      </View>
      <View style={[styles.chipRow, { marginTop: 8 }]}>
        <Pressable
          onPress={() => onChangeSellFeeYuan('0')}
          style={[
            styles.miniChip,
            sellFeeYuan.trim() === '0' && styles.miniChipActive,
          ]}
        >
          <Text
            style={[
              styles.miniChipText,
              sellFeeYuan.trim() === '0' && styles.miniChipTextActive,
            ]}
          >
            {t(copy.noFeeBtn)}
          </Text>
        </Pressable>
        <Pressable
          onPress={() => {
            const autoFee = Math.round(sellGrossCents * activeSellFeeRate);
            onChangeSellFeeYuan((autoFee / 100).toFixed(2));
          }}
          style={styles.miniChip}
        >
          <Text style={styles.miniChipText}>
            {t(copy.defaultFeeRateBtn, (activeSellFeeRate * 100).toFixed(1))}
          </Text>
        </Pressable>
      </View>

      <Text style={styles.label}>{t(copy.sellDateLabel)}</Text>
      <DatePickerField
        value={sellDateStr}
        onChange={onChangeSellDateStr}
        title={t(copy.sellDateLabel)}
        style={styles.pickerInputOverride}
      />

      <View style={styles.previewBox}>
        <View style={styles.previewRow}>
          <Text style={styles.previewLabel}>{t(copy.netProceedsPreview)}</Text>
          <Text style={styles.previewAmount}>
            {formatCents(sellNetPreviewCents, { currency: 'CNY' })}
          </Text>
        </View>
      </View>
    </>
  );
}
