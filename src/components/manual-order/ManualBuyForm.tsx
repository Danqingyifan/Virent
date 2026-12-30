import React from 'react';
import { Ionicons } from '@expo/vector-icons';
import { Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import { DatePickerField } from '@/components/DatePickerField';
import { ManualAssetPicker } from '@/components/manual-order/ManualAssetPicker';
import { rentalMessages as copy } from '@/i18n/messages/rental';
import { useTranslation } from '@/i18n/useTranslation';
import { useTheme } from '@/theme/ThemeProvider';
import { PLATFORM_META } from '@/theme/tokens';
import type {
  AssetHoldingPurpose,
  AssetRecord,
  AssetStatus,
  ExteriorCode,
  ItemDictionaryRecord,
  PlatformCode,
} from '@/types/domain';
import {
  EXTERIOR_OPTIONS,
  INIT_STATUSES,
  type PickedSkin,
  type SkinCandidateOption,
  TRADE_PLATFORMS,
  useManualOrderStyles,
} from './manualOrderStyles';

interface ManualBuyFormProps {
  isEditing: boolean;
  assets: AssetRecord[];
  dictionaryMap: Record<string, ItemDictionaryRecord>;
  effectiveBuyMode: 'NEW' | 'EXISTING';
  onChangeBuyMode: (mode: 'NEW' | 'EXISTING') => void;
  skinQuery: string;
  onChangeSkinQuery: (value: string) => void;
  pickedSkin: PickedSkin | null;
  onPickSkin: (skin: PickedSkin | null) => void;
  skinCandidates: SkinCandidateOption[];
  hasExteriorSuffix: (text: string) => boolean;
  exterior: ExteriorCode;
  onChangeExterior: (code: ExteriorCode) => void;
  assetSearch: string;
  onChangeAssetSearch: (value: string) => void;
  sortedBuyCandidates: AssetRecord[];
  activeAsset: AssetRecord | undefined;
  onSelectAssetId: (id: string) => void;
  buyPlatform: PlatformCode;
  onChangeBuyPlatform: (platform: PlatformCode) => void;
  buyCostYuan: string;
  onChangeBuyCostYuan: (value: string) => void;
  buyDateStr: string;
  onChangeBuyDateStr: (value: string) => void;
  buyInitStatus: Exclude<AssetStatus, 'SETTLED'>;
  onChangeBuyInitStatus: (status: Exclude<AssetStatus, 'SETTLED'>) => void;
  buyPurpose: AssetHoldingPurpose;
  onChangeBuyPurpose: (purpose: AssetHoldingPurpose) => void;
  buyWearRaw: string;
  onChangeBuyWearRaw: (value: string) => void;
  buySeedStr: string;
  onChangeBuySeedStr: (value: string) => void;
  buyNotes: string;
  onChangeBuyNotes: (value: string) => void;
}

export function ManualBuyForm({
  isEditing,
  assets,
  dictionaryMap,
  effectiveBuyMode,
  onChangeBuyMode,
  skinQuery,
  onChangeSkinQuery,
  pickedSkin,
  onPickSkin,
  skinCandidates,
  hasExteriorSuffix,
  exterior,
  onChangeExterior,
  assetSearch,
  onChangeAssetSearch,
  sortedBuyCandidates,
  activeAsset,
  onSelectAssetId,
  buyPlatform,
  onChangeBuyPlatform,
  buyCostYuan,
  onChangeBuyCostYuan,
  buyDateStr,
  onChangeBuyDateStr,
  buyInitStatus,
  onChangeBuyInitStatus,
  buyPurpose,
  onChangeBuyPurpose,
  buyWearRaw,
  onChangeBuyWearRaw,
  buySeedStr,
  onChangeBuySeedStr,
  buyNotes,
  onChangeBuyNotes,
}: ManualBuyFormProps) {
  const { language, t } = useTranslation();
  const { colors, statusMeta } = useTheme();
  const styles = useManualOrderStyles();
  const trimmed = skinQuery.trim();

  return (
    <>
      {!isEditing && assets.length > 0 ? (
        <View style={styles.chipRow}>
          <Pressable
            style={[styles.chip, effectiveBuyMode === 'NEW' && styles.chipActive]}
            onPress={() => onChangeBuyMode('NEW')}
          >
            <Text
              style={[
                styles.chipText,
                effectiveBuyMode === 'NEW' && styles.chipTextActive,
              ]}
            >
              {t(copy.buyModeNew)}
            </Text>
          </Pressable>
          <Pressable
            style={[
              styles.chip,
              effectiveBuyMode === 'EXISTING' && styles.chipActive,
            ]}
            onPress={() => onChangeBuyMode('EXISTING')}
          >
            <Text
              style={[
                styles.chipText,
                effectiveBuyMode === 'EXISTING' && styles.chipTextActive,
              ]}
            >
              {t(copy.buyModeExisting)}
            </Text>
          </Pressable>
        </View>
      ) : null}

      {!isEditing && effectiveBuyMode === 'NEW' ? (
        <View style={styles.section}>
          <Text style={styles.label}>{t(copy.skinSearchLabel)}</Text>
          <TextInput
            value={skinQuery}
            onChangeText={(val) => {
              onChangeSkinQuery(val);
              onPickSkin(null);
            }}
            placeholder={t(copy.skinSearchPlaceholder)}
            placeholderTextColor={colors.textMuted}
            style={styles.input}
            autoCapitalize="none"
            autoCorrect={false}
          />
          {pickedSkin ? (
            <View style={styles.selectedBanner}>
              <Text style={styles.selectedBannerText} numberOfLines={1}>
                {t(
                  copy.selectedItemLabel,
                  language === 'en' ? pickedSkin.marketHashName : pickedSkin.cnName,
                )}
              </Text>
              <Pressable hitSlop={8} onPress={() => onPickSkin(null)}>
                <Ionicons name="close-circle" size={16} color={colors.textSecondary} />
              </Pressable>
            </View>
          ) : trimmed.length === 0 ? (
            <Text style={styles.helperText}>{t(copy.skinSearchEmptyHint)}</Text>
          ) : (
            <ScrollView
              horizontal
              nestedScrollEnabled
              keyboardShouldPersistTaps="handled"
              showsHorizontalScrollIndicator={false}
              style={styles.assetScroll}
            >
              {skinCandidates.map((item) => (
                <Pressable
                  key={item.key}
                  onPress={() => {
                    onPickSkin(item.skin);
                    if (!item.skin.needsExteriorPicker) onChangeExterior('NONE');
                  }}
                  style={styles.assetChip}
                >
                  <Text style={styles.assetChipName} numberOfLines={1}>
                    {item.label}
                  </Text>
                  <Text style={styles.assetChipMeta} numberOfLines={1}>
                    {t(item.source === 'VALVE' ? copy.valveBadge : copy.localBadge)}{' '}
                    · {item.sub}
                  </Text>
                </Pressable>
              ))}
              {trimmed.length > 0 ? (
                <Pressable
                  onPress={() =>
                    onPickSkin({
                      marketHashName: trimmed,
                      cnName: trimmed,
                      needsExteriorPicker: !hasExteriorSuffix(trimmed),
                    })
                  }
                  style={[styles.assetChip, { borderColor: colors.borderActive }]}
                >
                  <Text
                    style={styles.assetChipName}
                    numberOfLines={1}
                  >
                    {t(copy.customItemChip, trimmed)}
                  </Text>
                </Pressable>
              ) : null}
            </ScrollView>
          )}
          {pickedSkin?.needsExteriorPicker ||
          (!pickedSkin && trimmed.length > 0 && !hasExteriorSuffix(trimmed)) ? (
            <View>
              <Text style={styles.label}>{t(copy.exteriorLabel)}</Text>
              <View style={styles.chipRow}>
                {EXTERIOR_OPTIONS.map((opt) => (
                  <Pressable
                    key={opt.code}
                    onPress={() => onChangeExterior(opt.code)}
                    style={[
                      styles.miniChip,
                      exterior === opt.code && styles.miniChipActive,
                    ]}
                  >
                    <Text
                      style={[
                        styles.miniChipText,
                        exterior === opt.code && styles.miniChipTextActive,
                      ]}
                    >
                      {t(opt.label)}
                    </Text>
                  </Pressable>
                ))}
              </View>
            </View>
          ) : null}
        </View>
      ) : (
        <ManualAssetPicker
          label={isEditing ? t(copy.selectHoldingLabel) : t(copy.itemCount, assets.length)}
          assets={sortedBuyCandidates}
          dictionaryMap={dictionaryMap}
          selectedAsset={activeAsset}
          onSelectAsset={onSelectAssetId}
          search={assetSearch}
          onChangeSearch={onChangeAssetSearch}
          emptyText={t(copy.noItems)}
          showMissingCost
        />
      )}

      <Text style={styles.label}>{t(copy.buyPlatform)}</Text>
      <View style={styles.chipRow}>
        {TRADE_PLATFORMS.map((p) => (
          <Pressable
            key={p}
            onPress={() => onChangeBuyPlatform(p)}
            style={[styles.chip, buyPlatform === p && styles.chipActive]}
          >
            <Text
              style={[
                styles.chipText,
                buyPlatform === p && styles.chipTextActive,
              ]}
            >
              {t(PLATFORM_META[p].short)}
            </Text>
          </Pressable>
        ))}
      </View>

      <View style={styles.twoCol}>
        <View style={{ flex: 1 }}>
          <Text style={styles.label}>{t(copy.buyCostLabel)}</Text>
          <TextInput
            value={buyCostYuan}
            onChangeText={onChangeBuyCostYuan}
            keyboardType="decimal-pad"
            placeholder={t(copy.buyCostExample)}
            placeholderTextColor={colors.textMuted}
            style={styles.input}
          />
        </View>
        <View style={{ flex: 1 }}>
          <Text style={styles.label}>{t(copy.buyDateLabel)}</Text>
          <DatePickerField
            value={buyDateStr}
            onChange={onChangeBuyDateStr}
            title={t(copy.buyDateLabel)}
            style={styles.pickerInputOverride}
          />
        </View>
      </View>

      {!isEditing && effectiveBuyMode === 'NEW' ? (
        <>
          <Text style={styles.label}>{t(copy.holdingPurposeLabel)}</Text>
          <View style={styles.chipRow}>
            {(
              [
                { value: 'RENTAL', label: copy.purposeRental },
                { value: 'APPRECIATION', label: copy.purposeAppreciation },
              ] as const
            ).map((item) => (
              <Pressable
                key={item.value}
                onPress={() => onChangeBuyPurpose(item.value)}
                style={[styles.chip, buyPurpose === item.value && styles.chipActive]}
              >
                <Text
                  style={[
                    styles.chipText,
                    buyPurpose === item.value && styles.chipTextActive,
                  ]}
                >
                  {t(item.label)}
                </Text>
              </Pressable>
            ))}
          </View>
          <Text style={styles.label}>{t(copy.initialStatusLabel)}</Text>
          <View style={styles.chipRow}>
            {INIT_STATUSES.map((st) => (
              <Pressable
                key={st}
                onPress={() => onChangeBuyInitStatus(st)}
                style={[styles.chip, buyInitStatus === st && styles.chipActive]}
              >
                <Text
                  style={[
                    styles.chipText,
                    buyInitStatus === st && styles.chipTextActive,
                  ]}
                >
                  {t(statusMeta[st].label)}
                </Text>
              </Pressable>
            ))}
          </View>
          <View style={styles.twoCol}>
            <View style={{ flex: 1 }}>
              <Text style={styles.label}>{t(copy.floatOptional)}</Text>
              <TextInput
                value={buyWearRaw}
                onChangeText={onChangeBuyWearRaw}
                keyboardType="decimal-pad"
                placeholder="0.123456"
                placeholderTextColor={colors.textMuted}
                style={styles.input}
              />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.label}>{t(copy.seedOptional)}</Text>
              <TextInput
                value={buySeedStr}
                onChangeText={onChangeBuySeedStr}
                keyboardType="number-pad"
                placeholder="0 - 1000"
                placeholderTextColor={colors.textMuted}
                style={styles.input}
              />
            </View>
          </View>
        </>
      ) : null}

      {!isEditing ? (
        <>
          <Text style={styles.label}>{t(copy.notesOptional)}</Text>
          <TextInput
            value={buyNotes}
            onChangeText={onChangeBuyNotes}
            placeholder={t(copy.notesExample)}
            placeholderTextColor={colors.textMuted}
            style={styles.input}
          />
        </>
      ) : null}
    </>
  );
}
