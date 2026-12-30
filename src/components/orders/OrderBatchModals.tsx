import React from 'react';
import { Ionicons } from '@expo/vector-icons';
import {
  KeyboardAvoidingView,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';
import { DatePickerField } from '@/components/DatePickerField';
import { formatCents } from '@/engine/finance';
import type { TradeOrderGroup } from '@/engine/orderGrouping';
import { orderMessages as copy } from '@/i18n/messages/orders';
import { useTranslation } from '@/i18n/useTranslation';
import { useTheme, useThemedStyles } from '@/theme/ThemeProvider';
import { RADIUS, SPACING, type ThemeColors } from '@/theme/tokens';
import type { AssetRecord, TradeOrderRecord } from '@/types/domain';

const FEE_PRESETS = [0, 5, 10, 20] as const;
const SELL_FEE_PRESETS = [0, 1, 2, 2.5] as const;

export type DateRangePresetKey = 'ALL' | '30D' | '90D' | 'THIS_YEAR' | 'LAST_YEAR';

interface DateRangeFilterModalProps {
  visible: boolean;
  onClose: () => void;
  draftStartStr: string;
  onChangeDraftStart: (value: string) => void;
  draftEndStr: string;
  onChangeDraftEnd: (value: string) => void;
  onApplyPreset: (preset: DateRangePresetKey) => void;
  onReset: () => void;
  onApply: () => void;
}

export function DateRangeFilterModal({
  visible,
  onClose,
  draftStartStr,
  onChangeDraftStart,
  draftEndStr,
  onChangeDraftEnd,
  onApplyPreset,
  onReset,
  onApply,
}: DateRangeFilterModalProps) {
  const { t } = useTranslation();
  const { colors } = useTheme();
  const styles = useThemedStyles(createStyles);

  return (
    <Modal
      visible={visible}
      transparent
      animationType="slide"
      onRequestClose={onClose}
    >
      <View style={styles.modalBackdrop}>
        <View style={styles.modalCard}>
          <View style={styles.modalHeader}>
            <Text style={styles.modalTitle}>{t(copy.dateRangeTitle)}</Text>
            <Pressable hitSlop={8} onPress={onClose}>
              <Ionicons name="close" size={22} color={colors.textSecondary} />
            </Pressable>
          </View>
          <View style={styles.presetRow}>
            {(
              [
                { key: 'ALL', label: copy.dateRangeAll },
                { key: '30D', label: copy.dateRange30d },
                { key: '90D', label: copy.dateRange90d },
                { key: 'THIS_YEAR', label: copy.dateRangeThisYear },
                { key: 'LAST_YEAR', label: copy.dateRangeLastYear },
              ] as const
            ).map((p) => (
              <Pressable
                key={p.key}
                style={styles.presetChip}
                onPress={() => onApplyPreset(p.key)}
              >
                <Text style={styles.presetChipText}>{t(p.label)}</Text>
              </Pressable>
            ))}
          </View>
          <View style={styles.dateInputRow}>
            <View style={{ flex: 1, gap: 4 }}>
              <Text style={styles.subMeta}>{t(copy.dateRangeStart)}</Text>
              <DatePickerField
                value={draftStartStr}
                onChange={onChangeDraftStart}
                title={t(copy.dateRangeStart)}
                allowClear
              />
            </View>
            <View style={{ flex: 1, gap: 4 }}>
              <Text style={styles.subMeta}>{t(copy.dateRangeEnd)}</Text>
              <DatePickerField
                value={draftEndStr}
                onChange={onChangeDraftEnd}
                title={t(copy.dateRangeEnd)}
                allowClear
              />
            </View>
          </View>
          <View style={styles.modalBtnRow}>
            <Pressable
              style={[styles.modalCloseBtn, { flex: 1, marginTop: 0 }]}
              onPress={onReset}
            >
              <Text style={styles.actionText}>{t(copy.dateRangeReset)}</Text>
            </Pressable>
            <Pressable
              style={[styles.modalPrimaryBtn, { flex: 1 }]}
              onPress={onApply}
            >
              <Text style={styles.modalPrimaryBtnText}>{t(copy.dateRangeApply)}</Text>
            </Pressable>
          </View>
        </View>
      </View>
    </Modal>
  );
}

interface BatchRentalFeeModalProps {
  visible: boolean;
  onClose: () => void;
  selectedCount: number;
  selectedGrossRentCents: number;
  batchBaseFeePct: string;
  onChangeBatchBaseFeePct: (value: string) => void;
  selectedC5SubleasedCount: number;
  batchApplyC5Sublease: boolean;
  onChangeBatchApplyC5Sublease: (value: boolean) => void;
  batchC5SubleasePct: string;
  onChangeBatchC5SubleasePct: (value: string) => void;
  batchFeePreview: { totalFee: number; totalNet: number };
  onApply: () => void;
}

export function BatchRentalFeeModal({
  visible,
  onClose,
  selectedCount,
  selectedGrossRentCents,
  batchBaseFeePct,
  onChangeBatchBaseFeePct,
  selectedC5SubleasedCount,
  batchApplyC5Sublease,
  onChangeBatchApplyC5Sublease,
  batchC5SubleasePct,
  onChangeBatchC5SubleasePct,
  batchFeePreview,
  onApply,
}: BatchRentalFeeModalProps) {
  const { t } = useTranslation();
  const { colors } = useTheme();
  const styles = useThemedStyles(createStyles);

  return (
    <Modal
      visible={visible}
      transparent
      animationType="slide"
      onRequestClose={onClose}
    >
      <KeyboardAvoidingView style={styles.modalBackdrop} behavior="padding">
        <View style={styles.modalCard}>
          <View style={styles.modalHeader}>
            <Text style={styles.modalTitle} numberOfLines={2}>
              {t(copy.batchFeeModalTitle, selectedCount)}
            </Text>
            <Pressable hitSlop={8} onPress={onClose}>
              <Ionicons name="close" size={22} color={colors.textSecondary} />
            </Pressable>
          </View>
          <Text style={styles.subMeta}>
            {t(copy.batchFeeGrossSummary, formatCents(selectedGrossRentCents))}
          </Text>
          <Text style={styles.fieldLabel}>{t(copy.batchFeeBaseRateLabel)}</Text>
          <View style={styles.presetRow}>
            {FEE_PRESETS.map((pct) => {
              const active =
                Math.abs((Number.parseFloat(batchBaseFeePct) || 0) - pct) < 0.01;
              return (
                <Pressable
                  key={pct}
                  style={[styles.presetChip, active && styles.presetChipActive]}
                  onPress={() => onChangeBatchBaseFeePct(String(pct))}
                >
                  <Text
                    style={[
                      styles.presetChipText,
                      active && styles.presetChipTextActive,
                    ]}
                  >
                    {pct}%
                  </Text>
                </Pressable>
              );
            })}
          </View>
          <TextInput
            value={batchBaseFeePct}
            onChangeText={onChangeBatchBaseFeePct}
            keyboardType="decimal-pad"
            placeholder="0"
            placeholderTextColor={colors.textMuted}
            style={styles.modalInput}
          />
          {selectedC5SubleasedCount > 0 ? (
            <View style={styles.c5StackBox}>
              <View style={styles.c5StackSwitchRow}>
                <Text style={[styles.subTitle, { flex: 1 }]}>
                  {t(copy.batchFeeC5StackLabel, selectedC5SubleasedCount)}
                </Text>
                <Switch
                  value={batchApplyC5Sublease}
                  onValueChange={onChangeBatchApplyC5Sublease}
                  trackColor={{ false: colors.border, true: colors.green }}
                  thumbColor={colors.onColorText}
                />
              </View>
              {batchApplyC5Sublease ? (
                <View style={styles.c5RewardInputRow}>
                  <Text style={[styles.subMeta, { flex: 1 }]}>
                    {t(copy.batchFeeC5RewardRateLabel)}
                  </Text>
                  <TextInput
                    value={batchC5SubleasePct}
                    onChangeText={onChangeBatchC5SubleasePct}
                    keyboardType="decimal-pad"
                    style={[styles.modalInput, { width: 80, textAlign: 'right' }]}
                  />
                </View>
              ) : null}
            </View>
          ) : null}
          <View style={styles.previewBox}>
            <Text style={styles.previewText}>
              {t(
                copy.batchFeePreview,
                formatCents(batchFeePreview.totalFee),
                formatCents(batchFeePreview.totalNet),
              )}
            </Text>
            <Text style={styles.subMeta}>{t(copy.batchFeeLockHint)}</Text>
          </View>
          <Pressable style={styles.modalPrimaryBtn} onPress={onApply}>
            <Text style={styles.modalPrimaryBtnText}>{t(copy.batchFeeApply)}</Text>
          </Pressable>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

interface BatchOrderDetailModalProps {
  inspectingBatch: TradeOrderGroup | null;
  onClose: () => void;
  assetsById: Map<string, AssetRecord>;
  onOpenAsset: (assetId: string) => void;
  onEditSubOrder: (order: TradeOrderRecord) => void;
}

export function BatchOrderDetailModal({
  inspectingBatch,
  onClose,
  assetsById,
  onOpenAsset,
  onEditSubOrder,
}: BatchOrderDetailModalProps) {
  const { t } = useTranslation();
  const { colors } = useTheme();
  const styles = useThemedStyles(createStyles);

  return (
    <Modal
      visible={inspectingBatch !== null}
      transparent
      animationType="slide"
      onRequestClose={onClose}
    >
      <View style={styles.modalBackdrop}>
        <View style={styles.modalCard}>
          <View style={styles.modalHeader}>
            <Text style={styles.modalTitle} numberOfLines={2}>
              {inspectingBatch
                ? t(copy.batchModalTitle, inspectingBatch.orders.length)
                : ''}
            </Text>
            <Pressable hitSlop={8} onPress={onClose}>
              <Ionicons name="close" size={22} color={colors.textSecondary} />
            </Pressable>
          </View>
          {inspectingBatch ? (
            <ScrollView contentContainerStyle={styles.modalList}>
              {inspectingBatch.orders.map((sub, idx) => {
                const linked = sub.assetId ? assetsById.get(sub.assetId) : undefined;
                const statusMsg =
                  sub.matchConfidence === 'PENDING_CONFIRM'
                    ? copy.awaitingMatch
                    : !linked
                      ? copy.missingAsset
                      : sub.direction === 'BUY'
                        ? null
                        : linked.status === 'SETTLED'
                          ? copy.assetClosed
                          : copy.assetOpen;
                return (
                  <Pressable
                    key={sub.id}
                    style={styles.subRow}
                    onPress={() => {
                      if (!linked) return;
                      onClose();
                      onOpenAsset(linked.id);
                    }}
                  >
                    <View style={{ flex: 1 }}>
                      <Text style={styles.subTitle}>
                        #{idx + 1} · {formatCents(sub.netAmountCents)}
                      </Text>
                      <Text style={styles.subMeta} numberOfLines={1}>
                        {t(
                          copy.subOrderBreakdown,
                          formatCents(sub.grossAmountCents),
                          formatCents(sub.feeCents),
                        )}{' '}
                        · {sub.externalOrderId}
                        {statusMsg ? ` · ${t(statusMsg)}` : ''}
                      </Text>
                    </View>
                    <Pressable
                      hitSlop={8}
                      style={styles.editBtn}
                      onPress={() => {
                        onClose();
                        onEditSubOrder(sub);
                      }}
                    >
                      <Ionicons name="create-outline" size={15} color={colors.textSecondary} />
                    </Pressable>
                    {linked ? (
                      <Ionicons name="chevron-forward" size={16} color={colors.textMuted} />
                    ) : null}
                  </Pressable>
                );
              })}
            </ScrollView>
          ) : null}
          <Pressable style={styles.modalCloseBtn} onPress={onClose}>
            <Text style={styles.actionText}>{t(copy.close)}</Text>
          </Pressable>
        </View>
      </View>
    </Modal>
  );
}

interface BatchSellFeeModalProps {
  visible: boolean;
  onClose: () => void;
  selectedCount: number;
  selectedSellGrossCents: number;
  batchSellFeePct: string;
  onChangeBatchSellFeePct: (value: string) => void;
  batchSellFeePreview: { totalFee: number; totalNet: number };
  onApply: () => void;
}

export function BatchSellFeeModal({
  visible,
  onClose,
  selectedCount,
  selectedSellGrossCents,
  batchSellFeePct,
  onChangeBatchSellFeePct,
  batchSellFeePreview,
  onApply,
}: BatchSellFeeModalProps) {
  const { t } = useTranslation();
  const { colors } = useTheme();
  const styles = useThemedStyles(createStyles);

  return (
    <Modal
      visible={visible}
      transparent
      animationType="slide"
      onRequestClose={onClose}
    >
      <KeyboardAvoidingView style={styles.modalBackdrop} behavior="padding">
        <View style={styles.modalCard}>
          <View style={styles.modalHeader}>
            <Text style={styles.modalTitle} numberOfLines={2}>
              {t(copy.batchSellFeeModalTitle, selectedCount)}
            </Text>
            <Pressable hitSlop={8} onPress={onClose}>
              <Ionicons name="close" size={22} color={colors.textSecondary} />
            </Pressable>
          </View>
          <Text style={styles.subMeta}>
            {t(copy.batchSellFeeGrossSummary, formatCents(selectedSellGrossCents))}
          </Text>
          <Text style={styles.fieldLabel}>{t(copy.batchSellFeeRateLabel)}</Text>
          <View style={styles.presetRow}>
            {SELL_FEE_PRESETS.map((pct) => {
              const active =
                Math.abs((Number.parseFloat(batchSellFeePct) || 0) - pct) < 0.01;
              return (
                <Pressable
                  key={pct}
                  style={[styles.presetChip, active && styles.presetChipActive]}
                  onPress={() => onChangeBatchSellFeePct(String(pct))}
                >
                  <Text
                    style={[
                      styles.presetChipText,
                      active && styles.presetChipTextActive,
                    ]}
                  >
                    {pct}%
                  </Text>
                </Pressable>
              );
            })}
          </View>
          <TextInput
            value={batchSellFeePct}
            onChangeText={onChangeBatchSellFeePct}
            keyboardType="decimal-pad"
            placeholder="2"
            placeholderTextColor={colors.textMuted}
            style={styles.modalInput}
          />
          <View style={styles.previewBox}>
            <Text style={styles.previewText}>
              {t(
                copy.batchSellFeePreview,
                formatCents(batchSellFeePreview.totalFee),
                formatCents(batchSellFeePreview.totalNet),
              )}
            </Text>
            <Text style={styles.subMeta}>{t(copy.batchSellFeeLockHint)}</Text>
          </View>
          <Pressable style={styles.modalPrimaryBtn} onPress={onApply}>
            <Text style={styles.modalPrimaryBtnText}>{t(copy.batchFeeApply)}</Text>
          </Pressable>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const createStyles = (COLORS: ThemeColors) =>
  StyleSheet.create({
    modalBackdrop: {
      flex: 1,
      backgroundColor: COLORS.overlay,
      justifyContent: 'flex-end',
    },
  modalCard: {
    backgroundColor: COLORS.surface,
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    borderTopWidth: 1,
    borderColor: COLORS.border,
    maxHeight: '75%',
    padding: SPACING.lg,
    gap: SPACING.sm,
  },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  modalTitle: {
    color: COLORS.textPrimary,
    fontSize: 16,
    fontWeight: '700',
    flex: 1,
  },
  modalList: {
    gap: 2,
    paddingVertical: SPACING.xs,
  },
  subRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.border,
    gap: SPACING.sm,
  },
  subTitle: {
    color: COLORS.textPrimary,
    fontSize: 13,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  subMeta: {
    color: COLORS.textMuted,
    fontSize: 11,
    marginTop: 2,
    fontVariant: ['tabular-nums'],
  },
  actionText: {
    color: COLORS.textPrimary,
    fontSize: 13,
    fontWeight: '700',
  },
  modalCloseBtn: {
    backgroundColor: COLORS.surfaceElevated,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: RADIUS.md,
    paddingVertical: 12,
    alignItems: 'center',
    marginTop: SPACING.xs,
  },
  presetRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  presetChip: {
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: RADIUS.sm,
    backgroundColor: COLORS.surfaceSoft,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  presetChipActive: {
    borderColor: COLORS.accent,
    backgroundColor: COLORS.accentSoft,
  },
  presetChipText: {
    color: COLORS.textSecondary,
    fontSize: 12,
    fontWeight: '600',
  },
  presetChipTextActive: {
    color: COLORS.accent,
  },
  dateInputRow: {
    flexDirection: 'row',
    gap: 8,
  },
  modalInput: {
    backgroundColor: COLORS.bg,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: RADIUS.sm,
    paddingHorizontal: 11,
    paddingVertical: 9,
    color: COLORS.textPrimary,
    fontSize: 13,
    fontVariant: ['tabular-nums'],
  },
  modalBtnRow: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 4,
  },
  modalPrimaryBtn: {
    backgroundColor: COLORS.accent,
    borderRadius: RADIUS.md,
    paddingVertical: 12,
    alignItems: 'center',
  },
  modalPrimaryBtnText: {
    color: COLORS.accentText,
    fontSize: 13,
    fontWeight: '700',
  },
  fieldLabel: {
    color: COLORS.textSecondary,
    fontSize: 12,
    marginTop: 2,
  },
  c5StackBox: {
    backgroundColor: COLORS.surfaceSoft,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: RADIUS.sm,
    padding: 10,
    gap: 8,
  },
  c5StackSwitchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  c5RewardInputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  previewBox: {
    backgroundColor: COLORS.surfaceSoft,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: RADIUS.sm,
    padding: 10,
    gap: 4,
  },
  previewText: {
    color: COLORS.textPrimary,
    fontSize: 13,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  editBtn: {
    padding: 6,
    borderRadius: RADIUS.sm,
    backgroundColor: COLORS.surfaceElevated,
  },
});
