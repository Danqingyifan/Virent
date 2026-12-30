import React from 'react';
import { Pressable, Switch, Text, TextInput, View } from 'react-native';
import { DatePickerField } from '@/components/DatePickerField';
import { ManualAssetPicker } from '@/components/manual-order/ManualAssetPicker';
import { formatCents, yuanToCents } from '@/engine/finance';
import { rentalMessages as copy } from '@/i18n/messages/rental';
import { useTranslation } from '@/i18n/useTranslation';
import { useTheme } from '@/theme/ThemeProvider';
import { PLATFORM_META } from '@/theme/tokens';
import type {
  AssetRecord,
  ItemDictionaryRecord,
  RentalStatus,
  TradingPlatformCode,
} from '@/types/domain';
import {
  FEE_RATE_PRESETS,
  LEASE_PLATFORMS,
  LEASE_STATUSES,
  QUICK_DAYS,
  SUBLEASE_REWARD_PRESETS,
  useManualOrderStyles,
} from './manualOrderStyles';

interface ManualRentalFormProps {
  showAssetPicker: boolean;
  isEditing: boolean;
  assets: AssetRecord[];
  dictionaryMap: Record<string, ItemDictionaryRecord>;
  assetSearch: string;
  onChangeAssetSearch: (value: string) => void;
  filteredRentalAssets: AssetRecord[];
  activeAsset: AssetRecord | undefined;
  onSelectAssetId: (id: string) => void;
  platform: TradingPlatformCode;
  onChangePlatform: (platform: TradingPlatformCode) => void;
  status: RentalStatus;
  onChangeStatus: (status: RentalStatus) => void;
  rentDays: string;
  onChangeRentDays: (value: string) => void;
  dailyRentYuan: string;
  onChangeDailyRentYuan: (value: string) => void;
  totalGrossYuan: string;
  onChangeTotalGrossYuan: (value: string) => void;
  startDateStr: string;
  onChangeStartDateStr: (value: string) => void;
  feePctStr: string;
  onChangeFeePctStr: (value: string) => void;
  isSubleased: boolean;
  onChangeIsSubleased: (value: boolean) => void;
  subleaseRewardPctStr: string;
  onChangeSubleaseRewardPctStr: (value: string) => void;
  compYuan: string;
  onChangeCompYuan: (value: string) => void;
  previewGrossCents: number;
  previewFeeCents: number;
  previewSubleaseRewardCents: number;
  previewNetCents: number;
}

export function ManualRentalForm({
  showAssetPicker,
  isEditing,
  assets,
  dictionaryMap,
  assetSearch,
  onChangeAssetSearch,
  filteredRentalAssets,
  activeAsset,
  onSelectAssetId,
  platform,
  onChangePlatform,
  status,
  onChangeStatus,
  rentDays,
  onChangeRentDays,
  dailyRentYuan,
  onChangeDailyRentYuan,
  totalGrossYuan,
  onChangeTotalGrossYuan,
  startDateStr,
  onChangeStartDateStr,
  feePctStr,
  onChangeFeePctStr,
  isSubleased,
  onChangeIsSubleased,
  subleaseRewardPctStr,
  onChangeSubleaseRewardPctStr,
  compYuan,
  onChangeCompYuan,
  previewGrossCents,
  previewFeeCents,
  previewSubleaseRewardCents,
  previewNetCents,
}: ManualRentalFormProps) {
  const { t } = useTranslation();
  const { colors } = useTheme();
  const styles = useManualOrderStyles();

  return (
    <>
      {showAssetPicker ? (
        <ManualAssetPicker
          label={isEditing ? t(copy.selectHoldingLabel) : t(copy.itemCount, assets.length)}
          assets={filteredRentalAssets}
          dictionaryMap={dictionaryMap}
          selectedAsset={activeAsset}
          onSelectAsset={onSelectAssetId}
          search={assetSearch}
          onChangeSearch={onChangeAssetSearch}
          emptyText={t(copy.noItems)}
        />
      ) : null}

      <Text style={styles.label}>{t(copy.platform)}</Text>
      <View style={styles.chipRow}>
        {LEASE_PLATFORMS.map((p) => (
          <Pressable
            key={p}
            onPress={() => onChangePlatform(p)}
            style={[styles.chip, platform === p && styles.chipActive]}
          >
            <Text
              style={[styles.chipText, platform === p && styles.chipTextActive]}
            >
              {t(PLATFORM_META[p].short)}
            </Text>
          </Pressable>
        ))}
      </View>

      <Text style={styles.label}>{t(copy.status)}</Text>
      <View style={styles.chipRow}>
        {LEASE_STATUSES.map((s) => (
          <Pressable
            key={s.key}
            onPress={() => onChangeStatus(s.key)}
            style={[styles.chip, status === s.key && styles.chipActive]}
          >
            <Text
              style={[
                styles.chipText,
                status === s.key && styles.chipTextActive,
              ]}
            >
              {t(s.label)}
            </Text>
          </Pressable>
        ))}
      </View>

      <Text style={styles.label}>{t(copy.duration)}</Text>
      <View style={styles.twoCol}>
        <TextInput
          value={rentDays}
          onChangeText={onChangeRentDays}
          keyboardType="number-pad"
          placeholder={t(copy.durationExample)}
          placeholderTextColor={colors.textMuted}
          style={[styles.input, { flex: 1 }]}
        />
        <View style={[styles.chipRow, { alignItems: 'center' }]}>
          {QUICK_DAYS.map((d) => {
            const active = rentDays.trim() === d;
            return (
              <Pressable
                key={d}
                onPress={() => onChangeRentDays(d)}
                style={[styles.chip, active && styles.chipActive]}
              >
                <Text
                  style={[styles.chipText, active && styles.chipTextActive]}
                >
                  {t(copy.quickDays, d)}
                </Text>
              </Pressable>
            );
          })}
        </View>
      </View>

      <View style={styles.twoCol}>
        <View style={{ flex: 1 }}>
          <Text style={styles.label}>{t(copy.grossDailyRent)}</Text>
          <TextInput
            value={dailyRentYuan}
            onChangeText={onChangeDailyRentYuan}
            keyboardType="decimal-pad"
            placeholder={t(copy.dailyRentExample)}
            placeholderTextColor={colors.textMuted}
            style={styles.input}
          />
        </View>
        <View style={{ flex: 1 }}>
          <Text style={styles.label}>{t(copy.grossTotalRent)}</Text>
          <TextInput
            value={totalGrossYuan}
            onChangeText={onChangeTotalGrossYuan}
            keyboardType="decimal-pad"
            placeholder={t(copy.netRentExample)}
            placeholderTextColor={colors.textMuted}
            style={styles.input}
          />
        </View>
      </View>
      <Text style={styles.helperText}>{t(copy.grossRentHint)}</Text>

      <Text style={styles.label}>{t(copy.startDate)}</Text>
      <DatePickerField
        value={startDateStr}
        onChange={onChangeStartDateStr}
        title={t(copy.startDate)}
        style={styles.pickerInputOverride}
      />

      <View style={styles.twoCol}>
        <View style={{ flex: 1 }}>
          <Text style={styles.label}>{t(copy.platformFee)}</Text>
          <TextInput
            value={feePctStr}
            onChangeText={onChangeFeePctStr}
            keyboardType="decimal-pad"
            placeholder="0"
            placeholderTextColor={colors.textMuted}
            style={styles.input}
          />
        </View>
        <View style={{ flex: 1 }}>
          <Text style={styles.label}>{t(copy.compensation)}</Text>
          <TextInput
            value={compYuan}
            onChangeText={onChangeCompYuan}
            keyboardType="decimal-pad"
            placeholder="0"
            placeholderTextColor={colors.textMuted}
            style={styles.input}
          />
        </View>
      </View>

      <View style={[styles.chipRow, { marginTop: 8 }]}>
        {FEE_RATE_PRESETS.map((pct) => {
          const active =
            Math.abs((Number.parseFloat(feePctStr) || 0) - Number(pct)) < 0.01;
          return (
            <Pressable
              key={pct}
              onPress={() => onChangeFeePctStr(pct)}
              style={[styles.miniChip, active && styles.miniChipActive]}
            >
              <Text
                style={[
                  styles.miniChipText,
                  active && styles.miniChipTextActive,
                ]}
              >
                {pct}%
              </Text>
            </Pressable>
          );
        })}
      </View>

      <View style={styles.subleaseBox}>
        <View style={styles.subleaseHeaderRow}>
          <View style={{ flex: 1 }}>
            <Text style={styles.subleaseTitle}>
              {t(copy.subleasedAfterRentalLabel)}
            </Text>
            <Text style={styles.subleaseHint}>
              {t(copy.subleasedAfterRentalHint)}
            </Text>
          </View>
          <Switch
            value={isSubleased}
            onValueChange={onChangeIsSubleased}
            trackColor={{ false: colors.border, true: colors.green }}
            thumbColor={colors.onColorText}
          />
        </View>
        {isSubleased ? (
          <View style={styles.subleaseRewardRow}>
            <Text style={styles.label}>{t(copy.subleaseRewardPctLabel)}</Text>
            <View style={styles.twoCol}>
              <TextInput
                value={subleaseRewardPctStr}
                onChangeText={onChangeSubleaseRewardPctStr}
                keyboardType="decimal-pad"
                placeholder="5"
                placeholderTextColor={colors.textMuted}
                style={[styles.input, { flex: 1 }]}
              />
              <View style={[styles.chipRow, { alignItems: 'center' }]}>
                {SUBLEASE_REWARD_PRESETS.map((pct) => {
                  const active =
                    Math.abs(
                      (Number.parseFloat(subleaseRewardPctStr) || 0) - Number(pct),
                    ) < 0.01;
                  return (
                    <Pressable
                      key={pct}
                      onPress={() => onChangeSubleaseRewardPctStr(pct)}
                      style={[styles.miniChip, active && styles.miniChipActive]}
                    >
                      <Text
                        style={[
                          styles.miniChipText,
                          active && styles.miniChipTextActive,
                        ]}
                      >
                        {pct}%
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>
          </View>
        ) : null}
      </View>

      <View style={styles.previewBox}>
        <View style={styles.previewRow}>
          <Text style={styles.previewLabel}>{t(copy.netRentPreview)}</Text>
          <Text style={styles.previewAmount}>
            {formatCents(previewNetCents + Math.max(0, yuanToCents(compYuan)), {
              currency: 'CNY',
            })}
          </Text>
        </View>
        {previewGrossCents > 0 ? (
          <Text style={styles.previewSub}>
            {isSubleased && previewSubleaseRewardCents > 0
              ? t(
                  copy.feeAndSubleaseDeductionPreview,
                  formatCents(previewGrossCents, { currency: 'CNY' }),
                  formatCents(previewFeeCents, { currency: 'CNY' }),
                  formatCents(previewSubleaseRewardCents, { currency: 'CNY' }),
                )
              : t(
                  copy.feeDeductionPreview,
                  formatCents(previewGrossCents, { currency: 'CNY' }),
                  formatCents(previewFeeCents, { currency: 'CNY' }),
                )}
          </Text>
        ) : null}
        {isEditing ? (
          <Text style={styles.previewSub}>{t(copy.lockFeeHint)}</Text>
        ) : null}
      </View>
    </>
  );
}
