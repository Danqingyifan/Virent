import React, { useState } from 'react';
import {
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import type {
  BackupExportProgress,
  BackupRestoreProgress,
  BackupRestoreReport,
} from '@/engine/backupService';
import type { SavedBackupFileInfo } from '@/utils/fileExport';
import { settingsMessages as copy } from '@/i18n/messages/settings';
import { useTranslation } from '@/i18n/useTranslation';
import { useTheme, useThemedStyles } from '@/theme/ThemeProvider';
import { RADIUS, SPACING, type ThemeColors } from '@/theme/tokens';

function formatByteSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(1)} KB`;
  return `${(kb / 1024).toFixed(2)} MB`;
}

interface ExportBackupModalProps {
  visible: boolean;
  onClose: () => void;
  exportPassphrase: string;
  onChangePassphrase: (value: string) => void;
  isExporting: boolean;
  exportProgress: BackupExportProgress | null;
  savedFile: SavedBackupFileInfo | null;
  publicSavedPath: string | null;
  isSavingToFolder: boolean;
  exportedCipherJson: string;
  onExport: () => void;
  onShareAgain: () => void;
  onSaveToFolder: () => void;
  onResetExport: () => void;
}

export function ExportBackupModal({
  visible,
  onClose,
  exportPassphrase,
  onChangePassphrase,
  isExporting,
  exportProgress,
  savedFile,
  publicSavedPath,
  isSavingToFolder,
  exportedCipherJson,
  onExport,
  onShareAgain,
  onSaveToFolder,
  onResetExport,
}: ExportBackupModalProps) {
  const { t } = useTranslation();
  const { colors } = useTheme();
  const styles = useThemedStyles(createStyles);

  const percent = Math.max(0, Math.min(100, exportProgress?.percent ?? 0));
  const stageText = (() => {
    switch (exportProgress?.stage) {
      case 'READING':
        return t(copy.backupStageReading);
      case 'DERIVING_KEY':
        return t(copy.backupStageDeriving);
      case 'ENCRYPTING':
        return t(copy.backupStageEncrypting);
      case 'SAVING':
      default:
        return t(copy.backupStageSaving);
    }
  })();

  const isReady = !isExporting && savedFile !== null;

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={() => {
        if (!isExporting) onClose();
      }}
    >
      <KeyboardAvoidingView style={styles.modalBackdrop} behavior="padding">
        <View style={styles.modalCard}>
          <Text style={styles.modalTitle}>{t(copy.createBackup)}</Text>

          {isExporting ? (
            <View style={styles.progressBox}>
              <View style={styles.progressHeader}>
                <Text style={styles.progressStage} numberOfLines={1}>
                  {stageText}
                </Text>
                <Text style={styles.progressPercent}>{percent}%</Text>
              </View>
              <View style={styles.progressTrack}>
                <View style={[styles.progressFill, { width: `${percent}%` }]} />
              </View>
              <Text style={styles.subMeta}>{t(copy.backupGeneratingHint)}</Text>
            </View>
          ) : isReady ? (
            <View style={styles.readyWrap}>
              <View style={styles.readyHeader}>
                <Ionicons
                  name="checkmark-circle"
                  size={18}
                  color={colors.green}
                />
                <Text style={styles.readyTitle}>{t(copy.backupReadyTitle)}</Text>
              </View>
              <View style={styles.fileMetaCard}>
                <Text style={styles.fileMetaName} numberOfLines={2}>
                  {savedFile.filename}
                </Text>
                <Text style={styles.fileMetaSize}>
                  {formatByteSize(savedFile.byteSize)}
                </Text>
              </View>

              <Pressable
                style={[styles.primaryBtn, styles.btnWithIcon]}
                onPress={onShareAgain}
              >
                <Ionicons
                  name="share-outline"
                  size={16}
                  color={colors.accentText}
                />
                <Text style={styles.primaryBtnText}>
                  {t(copy.backupShareNowBtn)}
                </Text>
              </Pressable>

              {Platform.OS !== 'web' ? (
                <Pressable
                  style={[
                    styles.ghostBtn,
                    styles.btnWithIcon,
                    isSavingToFolder && styles.btnDisabled,
                  ]}
                  disabled={isSavingToFolder}
                  onPress={onSaveToFolder}
                >
                  <Ionicons
                    name="folder-open-outline"
                    size={16}
                    color={colors.textPrimary}
                  />
                  <Text style={styles.ghostBtnText}>
                    {isSavingToFolder
                      ? t(copy.backupSavingToFolder)
                      : t(copy.backupSaveToFolderBtn)}
                  </Text>
                </Pressable>
              ) : null}

              {publicSavedPath ? (
                <View style={[styles.locationCard, styles.locationCardSuccess]}>
                  <Text
                    style={[styles.locationTitle, { color: colors.green }]}
                  >
                    {t(copy.backupSavedPublicTitle)}
                  </Text>
                  <Text selectable style={styles.locationPath}>
                    {publicSavedPath}
                  </Text>
                </View>
              ) : savedFile.storageKind === 'WEB_DOWNLOAD' ? (
                <View style={styles.locationCard}>
                  <Text style={styles.subMeta}>{t(copy.backupSavedWebHint)}</Text>
                  <Text selectable style={styles.locationPath}>
                    {savedFile.filename}
                  </Text>
                </View>
              ) : savedFile.storageKind === 'APP_DOCUMENTS' ? (
                <View style={styles.locationCard}>
                  <Text style={styles.locationTitle}>
                    {t(copy.backupSavedLocationTitle)}
                  </Text>
                  <Text selectable style={styles.locationPath}>
                    {savedFile.displayPath}
                  </Text>
                  <Text style={styles.subMeta}>
                    {t(copy.backupSavedPrivateHint)}
                  </Text>
                </View>
              ) : exportedCipherJson ? (
                <TextInput
                  value={
                    exportedCipherJson.length > 400
                      ? `${exportedCipherJson.slice(0, 400)}…`
                      : exportedCipherJson
                  }
                  editable={false}
                  multiline
                  style={[styles.input, { maxHeight: 90, fontSize: 11 }]}
                />
              ) : null}

              <View style={styles.inlineRow}>
                <Pressable
                  style={[styles.ghostBtn, { flex: 1 }]}
                  onPress={onResetExport}
                >
                  <Text style={styles.ghostBtnText}>
                    {t(copy.backupRegenerate)}
                  </Text>
                </Pressable>
                <Pressable
                  style={[styles.ghostBtn, { flex: 1 }]}
                  onPress={onClose}
                >
                  <Text style={styles.ghostBtnText}>{t(copy.close)}</Text>
                </Pressable>
              </View>
            </View>
          ) : (
            <>
              <Text style={styles.subMeta}>{t(copy.backupPassphraseHint)}</Text>
              <TextInput
                value={exportPassphrase}
                onChangeText={onChangePassphrase}
                placeholder={t(copy.backupPassphrase)}
                placeholderTextColor={colors.textMuted}
                secureTextEntry
                style={styles.input}
              />
              <View style={styles.inlineRow}>
                <Pressable
                  style={[styles.ghostBtn, { flex: 1 }]}
                  onPress={onClose}
                >
                  <Text style={styles.ghostBtnText}>{t(copy.close)}</Text>
                </Pressable>
                <Pressable
                  style={[styles.primaryBtn, { flex: 1 }]}
                  onPress={onExport}
                >
                  <Text style={styles.primaryBtnText}>
                    {t(copy.backupGenerateBtn)}
                  </Text>
                </Pressable>
              </View>
            </>
          )}
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

interface RestoreBackupModalProps {
  visible: boolean;
  onClose: () => void;
  pickedBackupFile: { name: string; byteSize: number } | null;
  isPickingFile: boolean;
  restorePassphrase: string;
  onChangePassphrase: (value: string) => void;
  restoreCipherJson: string;
  onChangeCipherJson: (value: string) => void;
  isRestoring: boolean;
  restoreProgress: BackupRestoreProgress | null;
  restoreReport: BackupRestoreReport | null;
  onPickFile: () => void;
  onClearPickedFile: () => void;
  onRestore: () => void;
}

export function RestoreBackupModal({
  visible,
  onClose,
  pickedBackupFile,
  isPickingFile,
  restorePassphrase,
  onChangePassphrase,
  restoreCipherJson,
  onChangeCipherJson,
  isRestoring,
  restoreProgress,
  restoreReport,
  onPickFile,
  onClearPickedFile,
  onRestore,
}: RestoreBackupModalProps) {
  const { t } = useTranslation();
  const { colors } = useTheme();
  const styles = useThemedStyles(createStyles);
  const [showManualPaste, setShowManualPaste] = useState(false);

  const percent = Math.max(0, Math.min(100, restoreProgress?.percent ?? 0));
  const stageText = (() => {
    switch (restoreProgress?.stage) {
      case 'PARSING':
        return t(copy.restoreStageParsing);
      case 'DERIVING_KEY':
        return t(copy.restoreStageDeriving);
      case 'DECRYPTING':
        return t(copy.restoreStageDecrypting);
      case 'WRITING_DB':
      default:
        return t(copy.restoreStageWriting);
    }
  })();

  const isDone = !isRestoring && restoreReport !== null;
  const shouldShowPasteInput =
    pickedBackupFile === null &&
    (showManualPaste || restoreCipherJson.length > 0);

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={() => {
        if (!isRestoring) onClose();
      }}
    >
      <KeyboardAvoidingView style={styles.modalBackdrop} behavior="padding">
        <View style={styles.modalCard}>
          <Text style={styles.modalTitle}>{t(copy.restoreBackup)}</Text>

          {isRestoring ? (
            <View style={styles.progressBox}>
              <View style={styles.progressHeader}>
                <Text style={styles.progressStage} numberOfLines={1}>
                  {stageText}
                </Text>
                <Text style={styles.progressPercent}>{percent}%</Text>
              </View>
              <View style={styles.progressTrack}>
                <View style={[styles.progressFill, { width: `${percent}%` }]} />
              </View>
              <Text style={styles.subMeta}>{t(copy.restoreProgressHint)}</Text>
            </View>
          ) : isDone ? (
            <View style={styles.readyWrap}>
              <View style={styles.readyHeader}>
                <Ionicons
                  name="checkmark-circle"
                  size={18}
                  color={colors.green}
                />
                <Text style={styles.readyTitle}>{t(copy.restoreSuccess)}</Text>
              </View>
              <View style={[styles.locationCard, styles.locationCardSuccess]}>
                <Text style={styles.locationTitle}>
                  {t(
                    copy.restoreCounts,
                    restoreReport.assetsRestored,
                    restoreReport.tradeOrdersRestored,
                    restoreReport.rentalOrdersRestored,
                  )}
                </Text>
                <Text style={styles.subMeta}>
                  {t(copy.restoreSummaryHint)}
                </Text>
              </View>
              <Pressable style={styles.primaryBtn} onPress={onClose}>
                <Text style={styles.primaryBtnText}>
                  {t(copy.restoreDoneBtn)}
                </Text>
              </Pressable>
            </View>
          ) : (
            <>
              {pickedBackupFile ? (
                <View style={styles.pickedWrap}>
                  <View style={[styles.fileMetaCard, styles.pickedFileCard]}>
                    <Ionicons
                      name="document-text-outline"
                      size={18}
                      color={colors.green}
                    />
                    <View style={styles.pickedFileText}>
                      <Text style={styles.fileMetaName} numberOfLines={2}>
                        {pickedBackupFile.name}
                      </Text>
                      <Text style={styles.fileMetaSize}>
                        {formatByteSize(pickedBackupFile.byteSize)}
                      </Text>
                    </View>
                    <Pressable
                      onPress={onClearPickedFile}
                      hitSlop={8}
                      accessibilityRole="button"
                      accessibilityLabel={t(copy.clearPickedFile)}
                    >
                      <Ionicons
                        name="close-circle"
                        size={18}
                        color={colors.textMuted}
                      />
                    </Pressable>
                  </View>
                  <Pressable
                    style={[
                      styles.ghostBtn,
                      styles.btnWithIcon,
                      isPickingFile && styles.btnDisabled,
                    ]}
                    disabled={isPickingFile}
                    onPress={onPickFile}
                  >
                    <Ionicons
                      name="swap-horizontal-outline"
                      size={15}
                      color={colors.textPrimary}
                    />
                    <Text style={styles.ghostBtnText}>
                      {isPickingFile
                        ? t(copy.pickingBackupFile)
                        : t(copy.changeBackupFile)}
                    </Text>
                  </Pressable>
                  <Text style={styles.subMeta}>
                    {t(copy.backupFileReadyHint)}
                  </Text>
                </View>
              ) : (
                <Pressable
                  style={[
                    styles.ghostBtn,
                    styles.btnWithIcon,
                    isPickingFile && styles.btnDisabled,
                  ]}
                  disabled={isPickingFile}
                  onPress={onPickFile}
                >
                  <Ionicons
                    name="folder-open-outline"
                    size={16}
                    color={colors.textPrimary}
                  />
                  <Text style={styles.ghostBtnText}>
                    {isPickingFile
                      ? t(copy.pickingBackupFile)
                      : t(copy.pickBackupFile)}
                  </Text>
                </Pressable>
              )}

              <TextInput
                value={restorePassphrase}
                onChangeText={onChangePassphrase}
                placeholder={t(copy.restorePassphrase)}
                placeholderTextColor={colors.textMuted}
                secureTextEntry
                style={styles.input}
              />

              {pickedBackupFile === null ? (
                <Pressable
                  onPress={() => setShowManualPaste((prev) => !prev)}
                  style={styles.pasteToggleBtn}
                  accessibilityRole="button"
                >
                  <Text style={styles.pasteToggleText}>
                    {shouldShowPasteInput
                      ? t(copy.hidePasteBackup)
                      : t(copy.pasteBackupToggle)}
                  </Text>
                </Pressable>
              ) : null}

              {shouldShowPasteInput ? (
                <TextInput
                  value={restoreCipherJson}
                  onChangeText={onChangeCipherJson}
                  placeholder={t(copy.pasteBackup)}
                  placeholderTextColor={colors.textMuted}
                  multiline
                  style={[
                    styles.input,
                    { minHeight: 96, textAlignVertical: 'top' },
                  ]}
                />
              ) : null}

              <View style={styles.inlineRow}>
                <Pressable
                  style={[styles.ghostBtn, { flex: 1 }]}
                  onPress={onClose}
                >
                  <Text style={styles.ghostBtnText}>{t(copy.cancel)}</Text>
                </Pressable>
                <Pressable
                  style={[styles.primaryBtn, { flex: 1 }]}
                  onPress={onRestore}
                >
                  <Text style={styles.primaryBtnText}>
                    {t(copy.restoreNow)}
                  </Text>
                </Pressable>
              </View>
            </>
          )}
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const createStyles = (COLORS: ThemeColors, isDark: boolean) =>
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
  subMeta: { color: COLORS.textMuted, fontSize: 11, marginTop: 2, lineHeight: 16 },
  inlineRow: { flexDirection: 'row', gap: 8, alignItems: 'center' },
  btnWithIcon: { flexDirection: 'row', gap: 6 },
  btnDisabled: { opacity: 0.55 },
  progressBox: {
    gap: 10,
    paddingVertical: 6,
  },
  progressHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  progressStage: {
    flex: 1,
    color: COLORS.textPrimary,
    fontSize: 13,
    fontWeight: '500',
  },
  progressPercent: {
    color: COLORS.textPrimary,
    fontSize: 13,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  progressTrack: {
    height: 6,
    borderRadius: 3,
    backgroundColor: COLORS.bg,
    borderWidth: 1,
    borderColor: COLORS.border,
    overflow: 'hidden',
  },
  progressFill: {
    height: '100%',
    borderRadius: 3,
    backgroundColor: COLORS.accent,
  },
  readyWrap: {
    gap: 10,
  },
  readyHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  readyTitle: {
    color: COLORS.green,
    fontSize: 14,
    fontWeight: '700',
  },
  fileMetaCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    backgroundColor: COLORS.bg,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: RADIUS.sm,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  fileMetaName: {
    flex: 1,
    color: COLORS.textPrimary,
    fontSize: 12,
    fontWeight: '600',
  },
  fileMetaSize: {
    color: COLORS.textSecondary,
    fontSize: 11,
    fontVariant: ['tabular-nums'],
  },
  pickedWrap: {
    gap: 8,
  },
  pickedFileCard: {
    borderColor: isDark
      ? 'rgba(16, 185, 129, 0.38)'
      : 'rgba(5, 150, 105, 0.35)',
    backgroundColor: isDark
      ? 'rgba(16, 185, 129, 0.08)'
      : 'rgba(5, 150, 105, 0.08)',
  },
  pickedFileText: {
    flex: 1,
    gap: 2,
  },
  pasteToggleBtn: {
    alignSelf: 'flex-start',
    paddingVertical: 2,
  },
  pasteToggleText: {
    color: COLORS.textSecondary,
    fontSize: 12,
    textDecorationLine: 'underline',
  },
  locationCard: {
    backgroundColor: COLORS.bg,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: RADIUS.sm,
    paddingHorizontal: 10,
    paddingVertical: 8,
    gap: 4,
  },
  locationCardSuccess: {
    borderColor: isDark
      ? 'rgba(16, 185, 129, 0.38)'
      : 'rgba(5, 150, 105, 0.35)',
    backgroundColor: isDark
      ? 'rgba(16, 185, 129, 0.08)'
      : 'rgba(5, 150, 105, 0.08)',
  },
  locationTitle: {
    color: COLORS.textPrimary,
    fontSize: 12,
    fontWeight: '600',
  },
  locationPath: {
    color: COLORS.textSecondary,
    fontSize: 11,
    fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace',
    lineHeight: 15,
  },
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
