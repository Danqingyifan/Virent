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
import { DatePickerField } from '@/components/DatePickerField';
import { getWithdrawFeeRateForPlatform } from '@/engine/finance';
import { settingsMessages as copy } from '@/i18n/messages/settings';
import { useTranslation } from '@/i18n/useTranslation';
import { useTheme, useThemedStyles } from '@/theme/ThemeProvider';
import {
  PLATFORM_META,
  RADIUS,
  SPACING,
  type ThemeColors,
} from '@/theme/tokens';
import type { FeeConfig, TradingPlatformCode } from '@/types/domain';

const TRADING_PLATFORMS: TradingPlatformCode[] = ['BUFF', 'UUYP', 'C5', 'ECO'];

interface WithdrawalModalProps {
  visible: boolean;
  onClose: () => void;
  feeConfig: FeeConfig;
  wdPlatform: TradingPlatformCode;
  onChangePlatform: (platform: TradingPlatformCode) => void;
  wdGrossInput: string;
  onChangeGrossInput: (value: string) => void;
  wdFeeInput: string;
  onChangeFeeInput: (value: string) => void;
  wdChannel: string;
  onChangeChannel: (value: string) => void;
  wdDateStr: string;
  onChangeDateStr: (value: string) => void;
  wdNotes: string;
  onChangeNotes: (value: string) => void;
  onSave: () => void;
}

export function WithdrawalModal({
  visible,
  onClose,
  feeConfig,
  wdPlatform,
  onChangePlatform,
  wdGrossInput,
  onChangeGrossInput,
  wdFeeInput,
  onChangeFeeInput,
  wdChannel,
  onChangeChannel,
  wdDateStr,
  onChangeDateStr,
  wdNotes,
  onChangeNotes,
  onSave,
}: WithdrawalModalProps) {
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
          <Text style={styles.modalTitle}>{t(copy.newWithdrawal)}</Text>
          <View style={styles.segRow}>
            {TRADING_PLATFORMS.map((p) => (
              <Pressable
                key={p}
                onPress={() => onChangePlatform(p)}
                style={[
                  styles.segPill,
                  wdPlatform === p && styles.segPillActive,
                ]}
              >
                <Text
                  style={[
                    styles.segText,
                    wdPlatform === p && styles.segTextActive,
                  ]}
                >
                  {t(PLATFORM_META[p].short)}
                </Text>
              </Pressable>
            ))}
          </View>
          <View style={styles.inlineRow}>
            <TextInput
              value={wdGrossInput}
              onChangeText={onChangeGrossInput}
              placeholder={t(copy.withdrawAmount)}
              placeholderTextColor={colors.textMuted}
              keyboardType="decimal-pad"
              style={[styles.input, { flex: 1 }]}
            />
            <TextInput
              value={wdFeeInput}
              onChangeText={onChangeFeeInput}
              placeholder={t(
                copy.withdrawFeeHintAuto,
                (getWithdrawFeeRateForPlatform(feeConfig, wdPlatform) * 100).toFixed(1),
              )}
              placeholderTextColor={colors.textMuted}
              keyboardType="decimal-pad"
              style={[styles.input, { flex: 1 }]}
            />
          </View>
          <View style={styles.inlineRow}>
            <TextInput
              value={wdChannel}
              onChangeText={onChangeChannel}
              placeholder={t(copy.withdrawChannel)}
              placeholderTextColor={colors.textMuted}
              style={[styles.input, { flex: 1 }]}
            />
            <DatePickerField
              value={wdDateStr}
              onChange={onChangeDateStr}
              style={{ flex: 1 }}
            />
          </View>
          <TextInput
            value={wdNotes}
            onChangeText={onChangeNotes}
            placeholder={t(copy.notes)}
            placeholderTextColor={colors.textMuted}
            style={styles.input}
          />
          <View style={styles.inlineRow}>
            <Pressable style={[styles.ghostBtn, { flex: 1 }]} onPress={onClose}>
              <Text style={styles.ghostBtnText}>{t(copy.cancel)}</Text>
            </Pressable>
            <Pressable style={[styles.primaryBtn, { flex: 1 }]} onPress={onSave}>
              <Text style={styles.primaryBtnText}>{t(copy.saveWithdrawal)}</Text>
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
  segRow: { flexDirection: 'row', gap: 6 },
  segPill: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: RADIUS.sm,
    backgroundColor: COLORS.surfaceElevated,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  segPillActive: {
    backgroundColor: COLORS.accent,
    borderColor: COLORS.accent,
  },
  segText: { color: COLORS.textSecondary, fontSize: 11, fontWeight: '600' },
  segTextActive: { color: COLORS.accentText },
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
