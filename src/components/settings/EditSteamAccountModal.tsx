import React from 'react';
import {
  KeyboardAvoidingView,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { settingsMessages as copy } from '@/i18n/messages/settings';
import { useTranslation } from '@/i18n/useTranslation';
import { useThemedStyles } from '@/theme/ThemeProvider';
import { RADIUS, SPACING, type ThemeColors } from '@/theme/tokens';

interface EditSteamAccountModalProps {
  visible: boolean;
  onClose: () => void;
  editSteamLabel: string;
  onChangeLabel: (value: string) => void;
  editSteamId64: string;
  onChangeSteamId64: (value: string) => void;
  onSave: () => void;
}

export function EditSteamAccountModal({
  visible,
  onClose,
  editSteamLabel,
  onChangeLabel,
  editSteamId64,
  onChangeSteamId64,
  onSave,
}: EditSteamAccountModalProps) {
  const { t } = useTranslation();
  const styles = useThemedStyles(createStyles);

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={onClose}
    >
      <KeyboardAvoidingView style={styles.modalBackdrop} behavior="padding">
        <View style={styles.modalCard}>
          <Text style={styles.modalTitle}>{t(copy.editSteam)}</Text>
          <Text style={styles.fieldLabel}>{t(copy.accountLabel)}</Text>
          <TextInput
            value={editSteamLabel}
            onChangeText={onChangeLabel}
            style={styles.input}
          />
          <Text style={styles.fieldLabel}>{t(copy.steamIdHint)}</Text>
          <TextInput
            value={editSteamId64}
            onChangeText={onChangeSteamId64}
            keyboardType="number-pad"
            style={styles.input}
          />
          <View style={styles.inlineRow}>
            <Pressable style={[styles.ghostBtn, { flex: 1 }]} onPress={onClose}>
              <Text style={styles.ghostBtnText}>{t(copy.cancel)}</Text>
            </Pressable>
            <Pressable style={[styles.primaryBtn, { flex: 1 }]} onPress={onSave}>
              <Text style={styles.primaryBtnText}>{t(copy.save)}</Text>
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
      justifyContent: 'center',
      padding: SPACING.lg,
    },
  modalCard: {
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    borderColor: COLORS.border,
    padding: SPACING.lg,
    gap: 12,
  },
  modalTitle: {
    color: COLORS.textPrimary,
    fontSize: 16,
    fontWeight: '700',
  },
  fieldLabel: { color: COLORS.textSecondary, fontSize: 12, marginTop: 2 },
  inlineRow: { flexDirection: 'row', gap: 8, alignItems: 'center' },
  input: {
    backgroundColor: COLORS.bg,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: RADIUS.sm,
    paddingHorizontal: 11,
    paddingVertical: 9,
    color: COLORS.textPrimary,
    fontSize: 13,
  },
  primaryBtn: {
    backgroundColor: COLORS.accent,
    borderRadius: RADIUS.sm,
    paddingVertical: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryBtnText: {
    color: COLORS.accentText,
    fontSize: 13,
    fontWeight: '700',
  },
  ghostBtn: {
    backgroundColor: COLORS.surfaceElevated,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: RADIUS.sm,
    paddingVertical: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  ghostBtnText: {
    color: COLORS.textPrimary,
    fontSize: 13,
    fontWeight: '600',
  },
});
