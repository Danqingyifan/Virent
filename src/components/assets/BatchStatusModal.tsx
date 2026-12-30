import React from 'react';
import { Ionicons } from '@expo/vector-icons';
import {
  KeyboardAvoidingView,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { holdingsMessages as copy } from '@/i18n/messages/holdings';
import { useTranslation } from '@/i18n/useTranslation';
import { useTheme, useThemedStyles } from '@/theme/ThemeProvider';
import { RADIUS, SPACING, type ThemeColors } from '@/theme/tokens';

export type BatchAssetStatusChoice = 'IN_INVENTORY' | 'LISTED' | 'COOLDOWN';

interface BatchStatusModalProps {
  visible: boolean;
  onClose: () => void;
  selectedCount: number;
  batchStatusValue: BatchAssetStatusChoice;
  onChangeStatus: (status: BatchAssetStatusChoice) => void;
  batchCooldownDays: string;
  onChangeCooldownDays: (days: string) => void;
  onApply: () => void;
}

export function BatchStatusModal({
  visible,
  onClose,
  selectedCount,
  batchStatusValue,
  onChangeStatus,
  batchCooldownDays,
  onChangeCooldownDays,
  onApply,
}: BatchStatusModalProps) {
  const { colors: COLORS } = useTheme();
  const styles = useThemedStyles(createStyles);
  const { t } = useTranslation();

  return (
    <Modal
      visible={visible}
      animationType="slide"
      transparent
      onRequestClose={onClose}
    >
      <KeyboardAvoidingView style={styles.modalBackdrop} behavior="padding">
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} />
        <View style={styles.modalCard}>
          <View style={styles.grabber} />
          <View style={styles.modalHeader}>
            <Text style={styles.modalTitle} numberOfLines={1}>
              {t(copy.batchStatusModalTitle, selectedCount)}
            </Text>
            <Pressable style={styles.closeBtn} hitSlop={8} onPress={onClose}>
              <Ionicons name="close" size={18} color={COLORS.textSecondary} />
            </Pressable>
          </View>
          <View style={styles.batchModalBody}>
            <Text style={styles.batchModalHint}>{t(copy.batchStatusModalHint)}</Text>
            <View style={styles.batchStatusRow}>
              {(
                [
                  { key: 'IN_INVENTORY', label: copy.inInventory },
                  { key: 'LISTED', label: copy.listed },
                  { key: 'COOLDOWN', label: copy.cooldown },
                ] as const
              ).map((item) => (
                <Pressable
                  key={item.key}
                  onPress={() => onChangeStatus(item.key)}
                  style={[
                    styles.batchStatusChip,
                    batchStatusValue === item.key && styles.batchStatusChipActive,
                  ]}
                >
                  <Text
                    numberOfLines={1}
                    style={[
                      styles.batchStatusChipText,
                      batchStatusValue === item.key &&
                        styles.batchStatusChipTextActive,
                    ]}
                  >
                    {t(item.label)}
                  </Text>
                </Pressable>
              ))}
            </View>
            {batchStatusValue === 'COOLDOWN' ? (
              <View style={styles.batchCooldownRow}>
                <Text style={styles.batchModalHint}>
                  {t(copy.batchCooldownDaysLabel)}
                </Text>
                <TextInput
                  value={batchCooldownDays}
                  onChangeText={onChangeCooldownDays}
                  keyboardType="decimal-pad"
                  style={styles.batchCooldownInput}
                />
              </View>
            ) : null}
            <Pressable style={styles.batchPrimaryBtn} onPress={onApply}>
              <Text style={styles.batchPrimaryBtnText}>
                {t(copy.batchStatusApply)}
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
      borderTopLeftRadius: 24,
      borderTopRightRadius: 24,
      maxHeight: '88%',
      borderTopWidth: 1,
      borderColor: COLORS.border,
      paddingTop: 10,
    },
    grabber: {
      alignSelf: 'center',
      width: 36,
      height: 4,
      borderRadius: 2,
      backgroundColor: COLORS.borderActive,
      marginBottom: 8,
    },
    modalHeader: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      paddingHorizontal: SPACING.lg,
      paddingBottom: SPACING.md,
      borderBottomWidth: 1,
      borderBottomColor: COLORS.border,
      gap: 10,
    },
    modalTitle: {
      flex: 1,
      color: COLORS.textPrimary,
      fontSize: 16,
      fontWeight: '700',
    },
    closeBtn: {
      width: 30,
      height: 30,
      borderRadius: RADIUS.pill,
      backgroundColor: COLORS.surfaceElevated,
      borderWidth: 1,
      borderColor: COLORS.border,
      alignItems: 'center',
      justifyContent: 'center',
    },
    batchModalBody: {
      padding: SPACING.lg,
      paddingBottom: 28,
      gap: 12,
    },
    batchModalHint: {
      color: COLORS.textSecondary,
      fontSize: 12,
      lineHeight: 17,
    },
    batchStatusRow: {
      flexDirection: 'row',
      gap: 8,
    },
    batchStatusChip: {
      flex: 1,
      paddingVertical: 10,
      borderRadius: RADIUS.sm,
      borderWidth: 1,
      borderColor: COLORS.border,
      backgroundColor: COLORS.surfaceSoft,
      alignItems: 'center',
    },
    batchStatusChipActive: {
      borderColor: COLORS.accent,
      backgroundColor: COLORS.accentSoft,
    },
    batchStatusChipText: {
      color: COLORS.textSecondary,
      fontSize: 12,
      fontWeight: '600',
    },
    batchStatusChipTextActive: {
      color: COLORS.accent,
    },
    batchCooldownRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 10,
    },
    batchCooldownInput: {
      width: 90,
      backgroundColor: COLORS.bg,
      borderWidth: 1,
      borderColor: COLORS.border,
      borderRadius: RADIUS.sm,
      paddingHorizontal: 10,
      paddingVertical: 8,
      color: COLORS.textPrimary,
      fontSize: 13,
      textAlign: 'right',
      fontVariant: ['tabular-nums'],
    },
    batchPrimaryBtn: {
      backgroundColor: COLORS.accent,
      borderRadius: RADIUS.sm,
      paddingVertical: 12,
      alignItems: 'center',
      marginTop: 4,
    },
    batchPrimaryBtnText: {
      color: COLORS.accentText,
      fontSize: 13,
      fontWeight: '700',
    },
  });
