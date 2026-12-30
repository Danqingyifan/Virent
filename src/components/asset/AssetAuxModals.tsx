import React from 'react';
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
import { formatCents } from '@/engine/finance';
import { itemDisplayName } from '@/i18n/itemName';
import { detailMessages as copy } from '@/i18n/messages/detail';
import { useTranslation } from '@/i18n/useTranslation';
import { useTheme, useThemedStyles } from '@/theme/ThemeProvider';
import { RADIUS, SPACING, type ThemeColors } from '@/theme/tokens';
import type {
  AssetRecord,
  AssetStatus,
  ItemDictionaryRecord,
  RentalOrderRecord,
} from '@/types/domain';

const MANUAL_STATUSES: Exclude<AssetStatus, 'SETTLED'>[] = [
  'IN_INVENTORY',
  'LISTED',
  'RENTING',
  'COOLDOWN',
];

interface AssetStatusModalProps {
  visible: boolean;
  onClose: () => void;
  editStatus: Exclude<AssetStatus, 'SETTLED'>;
  onChangeEditStatus: (status: Exclude<AssetStatus, 'SETTLED'>) => void;
  editCooldownDays: string;
  onChangeCooldownDays: (value: string) => void;
  onSave: () => void;
}

export function AssetStatusModal({
  visible,
  onClose,
  editStatus,
  onChangeEditStatus,
  editCooldownDays,
  onChangeCooldownDays,
  onSave,
}: AssetStatusModalProps) {
  const { colors: COLORS, statusMeta } = useTheme();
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
          <Text style={styles.modalTitle}>{t(copy.statusModalTitle)}</Text>
          <Text style={styles.timelineSub}>{t(copy.statusModalHint)}</Text>
          <View style={styles.chipRow}>
            {MANUAL_STATUSES.map((st) => (
              <Pressable
                key={st}
                onPress={() => onChangeEditStatus(st)}
                style={[styles.chip, editStatus === st && styles.chipActive]}
              >
                <Text
                  style={[
                    styles.chipText,
                    editStatus === st && styles.chipTextActive,
                  ]}
                >
                  {t(statusMeta[st].label)}
                </Text>
              </Pressable>
            ))}
          </View>
          {editStatus === 'COOLDOWN' ? (
            <>
              <Text style={styles.inputLabel}>{t(copy.cooldownDaysLabel)}</Text>
              <TextInput
                value={editCooldownDays}
                onChangeText={onChangeCooldownDays}
                keyboardType="decimal-pad"
                placeholder="8"
                placeholderTextColor={COLORS.textMuted}
                style={styles.input}
              />
            </>
          ) : null}
          <View style={styles.modalActions}>
            <Pressable style={styles.cancelBtn} onPress={onClose}>
              <Text style={styles.cancelBtnText}>{t(copy.cancel)}</Text>
            </Pressable>
            <Pressable style={styles.saveBtn} onPress={onSave}>
              <Text style={styles.saveBtnText}>{t(copy.saveStatus)}</Text>
            </Pressable>
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

interface ManualFloorModalProps {
  visible: boolean;
  onClose: () => void;
  editFloorYuan: string;
  onChangeFloorYuan: (value: string) => void;
  onSave: () => void;
}

export function ManualFloorModal({
  visible,
  onClose,
  editFloorYuan,
  onChangeFloorYuan,
  onSave,
}: ManualFloorModalProps) {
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
          <Text style={styles.modalTitle}>{t(copy.referencePrice)}</Text>
          <Text style={styles.timelineSub}>{t(copy.referencePriceHint)}</Text>
          <Text style={styles.inputLabel}>{t(copy.floorPrice)}</Text>
          <TextInput
            value={editFloorYuan}
            onChangeText={onChangeFloorYuan}
            keyboardType="decimal-pad"
            placeholder={t(copy.floorPriceExample)}
            placeholderTextColor={COLORS.textMuted}
            style={styles.input}
          />
          <View style={styles.modalActions}>
            <Pressable style={styles.cancelBtn} onPress={onClose}>
              <Text style={styles.cancelBtnText}>{t(copy.cancel)}</Text>
            </Pressable>
            <Pressable style={styles.saveBtn} onPress={onSave}>
              <Text style={styles.saveBtnText}>{t(copy.savePrice)}</Text>
            </Pressable>
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

interface MergeDuplicateModalProps {
  visible: boolean;
  onClose: () => void;
  sourceAssetId: string;
  duplicateCandidates: AssetRecord[];
  dictionaryMap: Record<string, ItemDictionaryRecord>;
  rentalsByAsset: Record<string, RentalOrderRecord[]>;
  onMerge: (sourceId: string, destinationId: string) => void;
  onMergedNavigate: (destinationId: string) => void;
}

export function MergeDuplicateModal({
  visible,
  onClose,
  sourceAssetId,
  duplicateCandidates,
  dictionaryMap,
  rentalsByAsset,
  onMerge,
  onMergedNavigate,
}: MergeDuplicateModalProps) {
  const styles = useThemedStyles(createStyles);
  const { language, t } = useTranslation();

  return (
    <Modal
      visible={visible}
      transparent
      animationType="slide"
      onRequestClose={onClose}
    >
      <View style={styles.modalBackdrop}>
        <View style={styles.modalCard}>
          <Text style={styles.modalTitle}>{t(copy.mergeTitle)}</Text>
          <Text style={styles.timelineSub}>{t(copy.mergeDetails)}</Text>
          <ScrollView style={{ maxHeight: 240 }}>
            {duplicateCandidates.map((sib) => (
              <Pressable
                key={sib.id}
                style={styles.actionBtn}
                onPress={() => {
                  const destination = itemDisplayName(
                    language,
                    dictionaryMap[sib.canonicalId],
                    sib.canonicalId,
                  );
                  Alert.alert(t(copy.mergeConfirm), destination, [
                    { text: t(copy.cancel), style: 'cancel' },
                    {
                      text: t(copy.merge),
                      onPress: () => {
                        try {
                          onMerge(sourceAssetId, sib.id);
                          onClose();
                          onMergedNavigate(sib.id);
                        } catch {
                          Alert.alert(t(copy.correctionFailed));
                        }
                      },
                    },
                  ]);
                }}
              >
                <Text style={styles.actionBtnText}>
                  {t(
                    copy.mergeCandidate,
                    itemDisplayName(
                      language,
                      dictionaryMap[sib.canonicalId],
                      sib.canonicalId,
                    ),
                    formatCents(sib.purchaseCostCents),
                    rentalsByAsset[sib.id]?.length ?? 0,
                  )}
                </Text>
              </Pressable>
            ))}
          </ScrollView>
          <Pressable style={styles.standaloneCancelBtn} onPress={onClose}>
            <Text style={styles.cancelBtnText}>{t(copy.cancel)}</Text>
          </Pressable>
        </View>
      </View>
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
    timelineSub: {
      color: COLORS.textMuted,
      fontSize: 11,
      marginTop: 2,
    },
    inputLabel: {
      color: COLORS.textSecondary,
      fontSize: 12,
      marginTop: 4,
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
    actionBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 5,
      backgroundColor: COLORS.surfaceSoft,
      borderWidth: 1,
      borderColor: COLORS.border,
      paddingHorizontal: 12,
      paddingVertical: 8,
      borderRadius: RADIUS.sm,
    },
    actionBtnText: {
      color: COLORS.accent,
      fontSize: 12,
      fontWeight: '600',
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
    standaloneCancelBtn: {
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
  });
