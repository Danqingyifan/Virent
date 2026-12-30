import React from 'react';
import {
  KeyboardAvoidingView,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { ItemThumbnail } from '@/components/ItemThumbnail';
import { formatCents } from '@/engine/finance';
import { detailMessages as copy } from '@/i18n/messages/detail';
import { useTranslation } from '@/i18n/useTranslation';
import { useTheme, useThemedStyles } from '@/theme/ThemeProvider';
import { RADIUS, SPACING, type ThemeColors } from '@/theme/tokens';
import type { AssetRecord, ItemDictionaryRecord } from '@/types/domain';

export interface StickerGroupOption {
  canonicalId: string;
  displayName: string;
  items: AssetRecord[];
  avgCostCents: number;
}

interface AttachStickerModalProps {
  visible: boolean;
  onClose: () => void;
  stickerSearch: string;
  onChangeSearch: (value: string) => void;
  onlyStickersFilter: boolean;
  onChangeOnlyStickersFilter: (value: boolean) => void;
  stickerGroups: StickerGroupOption[];
  dictionaryMap: Record<string, ItemDictionaryRecord>;
  selectedStickerQty: Record<string, number>;
  onAdjustStickerQty: (canonicalId: string, max: number, delta: number) => void;
  stickerSelection: { count: number; costCents: number };
  onConfirmBind: () => void;
}

export function AttachStickerModal({
  visible,
  onClose,
  stickerSearch,
  onChangeSearch,
  onlyStickersFilter,
  onChangeOnlyStickersFilter,
  stickerGroups,
  dictionaryMap,
  selectedStickerQty,
  onAdjustStickerQty,
  stickerSelection,
  onConfirmBind,
}: AttachStickerModalProps) {
  const { colors: COLORS } = useTheme();
  const styles = useThemedStyles(createStyles);
  const { t } = useTranslation();

  return (
    <Modal
      visible={visible}
      transparent
      animationType="slide"
      onRequestClose={onClose}
    >
      <KeyboardAvoidingView style={styles.modalBackdrop} behavior="padding">
        <View style={styles.modalCard}>
          <Text style={styles.modalTitle}>{t(copy.bindStickerModalTitle)}</Text>
          <Text style={styles.timelineSub}>{t(copy.bindStickerModalHint)}</Text>
          <TextInput
            value={stickerSearch}
            onChangeText={onChangeSearch}
            placeholder={t(copy.bindStickerSearch)}
            placeholderTextColor={COLORS.textMuted}
            style={styles.input}
          />
          <View style={styles.chipRow}>
            <Pressable
              onPress={() => onChangeOnlyStickersFilter(true)}
              style={[styles.chip, onlyStickersFilter && styles.chipActive]}
            >
              <Text
                style={[
                  styles.chipText,
                  onlyStickersFilter && styles.chipTextActive,
                ]}
              >
                {t(copy.bindStickerOnlyStickers)}
              </Text>
            </Pressable>
            <Pressable
              onPress={() => onChangeOnlyStickersFilter(false)}
              style={[styles.chip, !onlyStickersFilter && styles.chipActive]}
            >
              <Text
                style={[
                  styles.chipText,
                  !onlyStickersFilter && styles.chipTextActive,
                ]}
              >
                {t(copy.bindStickerAllItems)}
              </Text>
            </Pressable>
          </View>

          <ScrollView
            style={{ maxHeight: 300 }}
            keyboardShouldPersistTaps="handled"
          >
            {stickerGroups.length === 0 ? (
              <Text style={styles.stickerEmptyText}>
                {t(copy.bindStickerEmpty)}
              </Text>
            ) : (
              stickerGroups.map((g) => {
                const qty = Math.min(
                  g.items.length,
                  Math.max(0, selectedStickerQty[g.canonicalId] ?? 0),
                );
                return (
                  <Pressable
                    key={g.canonicalId}
                    style={[
                      styles.stickerOptionRow,
                      qty > 0 && styles.stickerOptionRowActive,
                    ]}
                    onPress={() => {
                      if (g.items.length === 1) {
                        onAdjustStickerQty(g.canonicalId, 1, qty === 0 ? 1 : -1);
                      } else if (qty < g.items.length) {
                        onAdjustStickerQty(g.canonicalId, g.items.length, 1);
                      }
                    }}
                  >
                    <ItemThumbnail dict={dictionaryMap[g.canonicalId]} size={44} />
                    <View style={{ flex: 1 }}>
                      <Text style={styles.timelineTitle} numberOfLines={1}>
                        {g.displayName}
                      </Text>
                      <Text style={styles.timelineSub}>
                        {t(
                          copy.bindStickerStock,
                          g.items.length,
                          formatCents(g.avgCostCents),
                        )}
                      </Text>
                    </View>
                    <View style={styles.stepperRow}>
                      <Pressable
                        style={[
                          styles.stepperBtn,
                          qty === 0 && { opacity: 0.4 },
                        ]}
                        disabled={qty === 0}
                        onPress={() =>
                          onAdjustStickerQty(g.canonicalId, g.items.length, -1)
                        }
                      >
                        <Text style={styles.stepperBtnText}>-</Text>
                      </Pressable>
                      <Text style={styles.stepperVal}>{qty}</Text>
                      <Pressable
                        style={[
                          styles.stepperBtn,
                          qty >= g.items.length && { opacity: 0.4 },
                        ]}
                        disabled={qty >= g.items.length}
                        onPress={() =>
                          onAdjustStickerQty(g.canonicalId, g.items.length, 1)
                        }
                      >
                        <Text style={styles.stepperBtnText}>+</Text>
                      </Pressable>
                    </View>
                  </Pressable>
                );
              })
            )}
          </ScrollView>

          <Text style={styles.stickerSummaryText}>
            {t(
              copy.bindStickerSelectedSummary,
              stickerSelection.count,
              formatCents(stickerSelection.costCents),
            )}
          </Text>

          <View style={styles.modalActions}>
            <Pressable style={styles.cancelBtn} onPress={onClose}>
              <Text style={styles.cancelBtnText}>{t(copy.cancel)}</Text>
            </Pressable>
            <Pressable
              style={[
                styles.saveBtn,
                stickerSelection.count === 0 && { opacity: 0.45 },
              ]}
              disabled={stickerSelection.count === 0}
              onPress={onConfirmBind}
            >
              <Text style={styles.saveBtnText}>
                {t(copy.confirmBindStickers)}
              </Text>
            </Pressable>
          </View>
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
      padding: SPACING.lg,
      gap: SPACING.sm,
      borderTopWidth: 1,
      borderColor: COLORS.border,
    },
    modalTitle: {
      color: COLORS.textPrimary,
      fontSize: 16,
      fontWeight: '700',
      marginBottom: 4,
    },
    timelineTitle: {
      color: COLORS.textPrimary,
      fontSize: 13,
      fontWeight: '600',
    },
    timelineSub: {
      color: COLORS.textMuted,
      fontSize: 11,
      marginTop: 2,
    },
    input: {
      backgroundColor: COLORS.surfaceSoft,
      borderWidth: 1,
      borderColor: COLORS.border,
      borderRadius: RADIUS.sm,
      paddingHorizontal: 12,
      paddingVertical: 10,
      color: COLORS.textPrimary,
      fontSize: 14,
    },
    chipRow: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 8,
    },
    chip: {
      paddingHorizontal: 12,
      paddingVertical: 6,
      borderRadius: RADIUS.sm,
      backgroundColor: COLORS.surfaceSoft,
      borderWidth: 1,
      borderColor: COLORS.border,
    },
    chipActive: {
      borderColor: COLORS.accent,
      backgroundColor: COLORS.accentSoft,
    },
    chipText: {
      color: COLORS.textSecondary,
      fontSize: 12,
      fontWeight: '600',
    },
    chipTextActive: {
      color: COLORS.accent,
    },
    modalActions: {
      flexDirection: 'row',
      gap: SPACING.md,
      marginTop: SPACING.md,
    },
    cancelBtn: {
      flex: 1,
      paddingVertical: 12,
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
      paddingVertical: 12,
      borderRadius: RADIUS.md,
      backgroundColor: COLORS.accent,
      alignItems: 'center',
    },
    saveBtnText: {
      color: COLORS.accentText,
      fontWeight: '700',
    },
    stickerEmptyText: {
      color: COLORS.textMuted,
      fontSize: 12,
      textAlign: 'center',
      paddingVertical: SPACING.lg,
    },
    stickerOptionRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: SPACING.sm,
      paddingVertical: 10,
      paddingHorizontal: 10,
      borderRadius: RADIUS.sm,
      borderWidth: 1,
      borderColor: COLORS.border,
      backgroundColor: COLORS.surfaceSoft,
      marginBottom: 8,
    },
    stickerOptionRowActive: {
      borderColor: COLORS.accent,
      backgroundColor: COLORS.accentSoft,
    },
    stepperRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
    },
    stepperBtn: {
      width: 26,
      height: 26,
      borderRadius: 6,
      borderWidth: 1,
      borderColor: COLORS.border,
      backgroundColor: COLORS.surface,
      alignItems: 'center',
      justifyContent: 'center',
    },
    stepperBtnText: {
      color: COLORS.textPrimary,
      fontSize: 14,
      fontWeight: '700',
    },
    stepperVal: {
      color: COLORS.textPrimary,
      fontSize: 13,
      fontWeight: '700',
      minWidth: 16,
      textAlign: 'center',
      fontVariant: ['tabular-nums'],
    },
    stickerSummaryText: {
      color: COLORS.textSecondary,
      fontSize: 12,
      fontWeight: '600',
      textAlign: 'right',
      fontVariant: ['tabular-nums'],
    },
  });
