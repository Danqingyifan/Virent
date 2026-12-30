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
import { formatCents } from '@/engine/finance';
import { itemDisplayName } from '@/i18n/itemName';
import { syncMessages as copy } from '@/i18n/messages/sync';
import { localizeAccountLabel } from '@/i18n/storedText';
import { useTranslation } from '@/i18n/useTranslation';
import { useTheme, useThemedStyles } from '@/theme/ThemeProvider';
import {
  formatShortDate,
  PLATFORM_META,
  RADIUS,
  SPACING,
  type ThemeColors,
} from '@/theme/tokens';
import type { PendingConfirmOrderItem } from '@/db/repositories/portfolioRepo';
import type { PlatformSubAccount } from '@/engine/platformSubAccounts';
import type {
  AssetRecord,
  ItemDictionaryRecord,
  RentalOrderRecord,
  TradingPlatformCode,
} from '@/types/domain';

interface WalletCalibrationModalProps {
  editingPlatform: TradingPlatformCode | null;
  editingSubAccount: PlatformSubAccount | null;
  onClose: () => void;
  availInput: string;
  onChangeAvail: (value: string) => void;
  onSave: () => void;
}

export function WalletCalibrationModal({
  editingPlatform,
  editingSubAccount,
  onClose,
  availInput,
  onChangeAvail,
  onSave,
}: WalletCalibrationModalProps) {
  const { language, t } = useTranslation();
  const styles = useThemedStyles(createStyles);

  return (
    <Modal
      visible={editingPlatform !== null}
      transparent
      animationType="fade"
      onRequestClose={onClose}
    >
      <KeyboardAvoidingView style={styles.modalBackdrop} behavior="padding">
        <View style={styles.modalCard}>
          <Text style={styles.modalTitle}>
            {t(
              copy.reconcileWallet,
              editingPlatform ? t(PLATFORM_META[editingPlatform].name) : '',
            )}
            {editingSubAccount
              ? ` · ${localizeAccountLabel(language, editingSubAccount.label)}`
              : ''}
          </Text>
          <Text style={styles.fieldLabel}>{t(copy.totalWalletBalance)}</Text>
          <TextInput
            value={availInput}
            onChangeText={onChangeAvail}
            keyboardType="decimal-pad"
            style={styles.input}
          />
          <View style={styles.modalBtns}>
            <Pressable style={[styles.ghostBtn, { flex: 1 }]} onPress={onClose}>
              <Text style={styles.ghostBtnText}>{t(copy.cancel)}</Text>
            </Pressable>
            <Pressable style={[styles.primaryBtn, { flex: 1 }]} onPress={onSave}>
              <Text style={styles.primaryBtnText}>{t(copy.saveWallet)}</Text>
            </Pressable>
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

interface AddPlatformAccountModalProps {
  addingSubPlatform: TradingPlatformCode | null;
  onClose: () => void;
  newSubLabel: string;
  onChangeLabel: (value: string) => void;
  onConfirm: () => void;
}

export function AddPlatformAccountModal({
  addingSubPlatform,
  onClose,
  newSubLabel,
  onChangeLabel,
  onConfirm,
}: AddPlatformAccountModalProps) {
  const { t } = useTranslation();
  const { colors } = useTheme();
  const styles = useThemedStyles(createStyles);

  return (
    <Modal
      visible={addingSubPlatform !== null}
      transparent
      animationType="fade"
      onRequestClose={onClose}
    >
      <KeyboardAvoidingView style={styles.modalBackdrop} behavior="padding">
        <View style={styles.modalCard}>
          <Text style={styles.modalTitle}>
            {t(
              copy.addPlatformAccountTitle,
              addingSubPlatform ? t(PLATFORM_META[addingSubPlatform].name) : '',
            )}
          </Text>
          <Text style={styles.fieldLabel}>{t(copy.accountLabelField)}</Text>
          <TextInput
            value={newSubLabel}
            onChangeText={onChangeLabel}
            placeholder={t(copy.accountLabelPlaceholder)}
            placeholderTextColor={colors.textMuted}
            style={styles.input}
          />
          <Text style={styles.platformSub}>{t(copy.accountIsolationHint)}</Text>
          <View style={styles.modalBtns}>
            <Pressable style={[styles.ghostBtn, { flex: 1 }]} onPress={onClose}>
              <Text style={styles.ghostBtnText}>{t(copy.cancel)}</Text>
            </Pressable>
            <Pressable style={[styles.primaryBtn, { flex: 1 }]} onPress={onConfirm}>
              <Text style={styles.primaryBtnText}>{t(copy.confirmAdd)}</Text>
            </Pressable>
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

interface RenamePlatformAccountModalProps {
  visible: boolean;
  onClose: () => void;
  renameSubLabel: string;
  onChangeLabel: (value: string) => void;
  onConfirm: () => void;
}

export function RenamePlatformAccountModal({
  visible,
  onClose,
  renameSubLabel,
  onChangeLabel,
  onConfirm,
}: RenamePlatformAccountModalProps) {
  const { t } = useTranslation();
  const { colors } = useTheme();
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
          <Text style={styles.modalTitle}>{t(copy.renameAccountTitle)}</Text>
          <Text style={styles.fieldLabel}>{t(copy.accountLabelField)}</Text>
          <TextInput
            value={renameSubLabel}
            onChangeText={onChangeLabel}
            placeholder={t(copy.accountLabelPlaceholder)}
            placeholderTextColor={colors.textMuted}
            style={styles.input}
          />
          <View style={styles.modalBtns}>
            <Pressable style={[styles.ghostBtn, { flex: 1 }]} onPress={onClose}>
              <Text style={styles.ghostBtnText}>{t(copy.cancel)}</Text>
            </Pressable>
            <Pressable style={[styles.primaryBtn, { flex: 1 }]} onPress={onConfirm}>
              <Text style={styles.primaryBtnText}>{t(copy.saveLabel)}</Text>
            </Pressable>
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

interface PendingMatchPickerModalProps {
  resolvingOrder: PendingConfirmOrderItem | null;
  onClose: () => void;
  candidateAssets: AssetRecord[];
  dictionaryMap: Record<string, ItemDictionaryRecord>;
  rentalsByAsset: Record<string, RentalOrderRecord[]>;
  onBindAsset: (assetId: string) => void;
  onCreateAndConfirm: () => void;
  onDismiss: () => void;
}

export function PendingMatchPickerModal({
  resolvingOrder,
  onClose,
  candidateAssets,
  dictionaryMap,
  rentalsByAsset,
  onBindAsset,
  onCreateAndConfirm,
  onDismiss,
}: PendingMatchPickerModalProps) {
  const { language, t } = useTranslation();
  const { colors, statusMeta } = useTheme();
  const styles = useThemedStyles(createStyles);

  return (
    <Modal
      visible={resolvingOrder !== null}
      transparent
      animationType="slide"
      onRequestClose={onClose}
    >
      <View style={styles.modalBackdrop}>
        <View style={styles.modalCard}>
          <Text style={styles.modalTitle}>{t(copy.selectHolding)}</Text>
          {resolvingOrder ? (
            <Text style={styles.platformSub}>
              {t(resolvingOrder.summaryText)} ·{' '}
              {t(PLATFORM_META[resolvingOrder.platform].short)} ·{' '}
              {formatCents(resolvingOrder.amountCents)} ·{' '}
              {formatShortDate(resolvingOrder.eventTime)}
              {resolvingOrder.paintWearRaw
                ? `${t(copy.floatInfo, resolvingOrder.paintWearRaw.slice(0, 8))}${resolvingOrder.paintSeed !== null && resolvingOrder.paintSeed !== undefined ? ` #${resolvingOrder.paintSeed}` : ''}`
                : ''}
            </Text>
          ) : null}

          <ScrollView style={{ maxHeight: 280 }}>
            {candidateAssets.map((a, index) => {
              const cn = itemDisplayName(
                language,
                dictionaryMap[a.canonicalId],
                a.canonicalId,
              );
              const rentCount = (rentalsByAsset[a.id] ?? []).length;
              return (
                <Pressable
                  key={a.id}
                  style={styles.candidateRow}
                  onPress={() => onBindAsset(a.id)}
                >
                  <View style={{ flex: 1 }}>
                    <Text style={styles.platformName} numberOfLines={1}>
                      #{index + 1} {cn} · {t(statusMeta[a.status].label)}
                    </Text>
                    <Text style={styles.platformSub}>
                      {t(
                        copy.candidateDetails,
                        a.purchaseCostCents > 0
                          ? formatCents(a.purchaseCostCents)
                          : t(copy.costMissing),
                        rentCount,
                        formatShortDate(a.purchaseTime),
                      )}
                      {a.paintWearRaw
                        ? t(copy.floatInfo, a.paintWearRaw.slice(0, 8))
                        : ''}
                    </Text>
                  </View>
                  <Text style={styles.bindHint}>{t(copy.match)}</Text>
                </Pressable>
              );
            })}
          </ScrollView>

          <View style={styles.modalBtns}>
            <Pressable
              style={[styles.ghostBtn, { flex: 1 }]}
              onPress={onCreateAndConfirm}
            >
              <Text style={styles.ghostBtnText}>
                {t(
                  resolvingOrder?.tradeDirection &&
                    resolvingOrder.tradeDirection !== 'BUY'
                    ? copy.createSold
                    : copy.createHolding,
                )}
              </Text>
            </Pressable>
            <Pressable
              style={[styles.ghostBtn, { paddingHorizontal: 14 }]}
              onPress={onDismiss}
            >
              <Text style={[styles.ghostBtnText, { color: colors.red }]}>
                {t(copy.ignore)}
              </Text>
            </Pressable>
          </View>
          <Pressable style={styles.ghostBtn} onPress={onClose}>
            <Text style={styles.ghostBtnText}>{t(copy.close)}</Text>
          </Pressable>
        </View>
      </View>
    </Modal>
  );
}

const createStyles = (COLORS: ThemeColors) =>
  StyleSheet.create({
  platformName: {
    color: COLORS.textPrimary,
    fontSize: 14,
    fontWeight: '600',
  },
  platformSub: {
    color: COLORS.textMuted,
    fontSize: 11,
    marginTop: 2,
  },
  bindHint: {
    color: COLORS.textPrimary,
    fontSize: 12,
    fontWeight: '600',
  },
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
    gap: 10,
  },
  modalTitle: {
    color: COLORS.textPrimary,
    fontSize: 16,
    fontWeight: '700',
  },
  fieldLabel: { color: COLORS.textSecondary, fontSize: 12, marginTop: 2 },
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
  modalBtns: { flexDirection: 'row', gap: 8, marginTop: 6 },
  primaryBtn: {
    backgroundColor: COLORS.accent,
    borderRadius: RADIUS.sm,
    paddingVertical: 10,
    alignItems: 'center',
  },
  primaryBtnText: { color: COLORS.accentText, fontSize: 13, fontWeight: '700' },
  ghostBtn: {
    backgroundColor: COLORS.surfaceElevated,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: RADIUS.sm,
    paddingVertical: 10,
    alignItems: 'center',
  },
  ghostBtnText: { color: COLORS.textPrimary, fontSize: 13, fontWeight: '600' },
  candidateRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.border,
  },
});
