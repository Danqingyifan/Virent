import React, { useState } from 'react';
import { Alert, Text, View } from 'react-native';
import { useShallow } from 'zustand/react/shallow';
import {
  ExportBackupModal,
  RestoreBackupModal,
} from '@/components/settings/BackupModals';
import {
  SettingsNavRow,
  settingsStyles as styles,
} from '@/components/settings/settingsShared';
import type {
  BackupExportProgress,
  BackupRestoreProgress,
  BackupRestoreReport,
} from '@/engine/backupService';
import { settingsMessages as copy } from '@/i18n/messages/settings';
import { localizeErrorMessage } from '@/i18n/storedText';
import { useTranslation } from '@/i18n/useTranslation';
import { usePortfolioStore } from '@/stores/usePortfolioStore';
import {
  pickBackupTextFile,
  type PickedBackupFile,
} from '@/utils/backupFilePicker';
import { formatDateYmd } from '@/utils/dateInput';
import {
  saveAndShareBinaryFile,
  saveAndShareTextFile,
  saveBackupFileLocally,
  saveFileToPickedFolder,
  type SavedBackupFileInfo,
  shareLocalFile,
} from '@/utils/fileExport';

export function SettingsBackupPage() {
  const { language, t } = useTranslation();
  const {
    exportEncryptedBackupAsync,
    restoreEncryptedBackupAsync,
    generateCsvExport,
    generateExcelExport,
  } = usePortfolioStore(
    useShallow((s) => ({
      exportEncryptedBackupAsync: s.exportEncryptedBackupAsync,
      restoreEncryptedBackupAsync: s.restoreEncryptedBackupAsync,
      generateCsvExport: s.generateCsvExport,
      generateExcelExport: s.generateExcelExport,
    })),
  );

  // Encrypted backup modals
  const [exportModalOpen, setExportModalOpen] = useState(false);
  const [exportPassphrase, setExportPassphrase] = useState('');
  const [exportedCipherJson, setExportedCipherJson] = useState('');
  const [isExportingBackup, setIsExportingBackup] = useState(false);
  const [backupExportProgress, setBackupExportProgress] =
    useState<BackupExportProgress | null>(null);
  const [savedBackupFile, setSavedBackupFile] =
    useState<SavedBackupFileInfo | null>(null);
  const [publicBackupSavedPath, setPublicBackupSavedPath] = useState<
    string | null
  >(null);
  const [isSavingBackupToFolder, setIsSavingBackupToFolder] = useState(false);
  const [restoreModalOpen, setRestoreModalOpen] = useState(false);
  const [restorePassphrase, setRestorePassphrase] = useState('');
  const [restoreCipherJson, setRestoreCipherJson] = useState('');
  const [pickedBackupFile, setPickedBackupFile] =
    useState<PickedBackupFile | null>(null);
  const [isPickingBackupFile, setIsPickingBackupFile] = useState(false);
  const [isRestoringBackup, setIsRestoringBackup] = useState(false);
  const [backupRestoreProgress, setBackupRestoreProgress] =
    useState<BackupRestoreProgress | null>(null);
  const [backupRestoreReport, setBackupRestoreReport] =
    useState<BackupRestoreReport | null>(null);

  const handleExportExcel = async () => {
    try {
      const xlsxBytes = generateExcelExport();
      const now = new Date();
      const stamp = formatDateYmd(
        now.getFullYear(),
        now.getMonth() + 1,
        now.getDate(),
      );
      await saveAndShareBinaryFile(
        `virent-ledger-${stamp}.xlsx`,
        xlsxBytes,
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      );
    } catch (err) {
      Alert.alert(t(copy.exportFailed), localizeErrorMessage(language, err));
    }
  };

  const handleExportCsv = async () => {
    try {
      const csv = generateCsvExport();
      const now = new Date();
      const stamp = formatDateYmd(
        now.getFullYear(),
        now.getMonth() + 1,
        now.getDate(),
      );
      await saveAndShareTextFile(
        `virent-ledger-${stamp}.csv`,
        csv,
        'text/csv;charset=utf-8',
      );
    } catch (err) {
      Alert.alert(t(copy.exportFailed), localizeErrorMessage(language, err));
    }
  };

  const resetExportBackupState = () => {
    setExportedCipherJson('');
    setBackupExportProgress(null);
    setSavedBackupFile(null);
    setPublicBackupSavedPath(null);
    setIsSavingBackupToFolder(false);
  };

  const handleExportBackup = async () => {
    if (isExportingBackup) return;
    if (exportPassphrase.trim().length < 4) {
      Alert.alert(
        t(copy.exportFailed),
        localizeErrorMessage(language, new Error('备份加密密码至少需要 4 位字符')),
      );
      return;
    }

    setIsExportingBackup(true);
    setBackupExportProgress({ stage: 'READING', percent: 5 });
    setSavedBackupFile(null);
    setPublicBackupSavedPath(null);

    try {
      const encrypted = await exportEncryptedBackupAsync(
        exportPassphrase,
        (info) => setBackupExportProgress(info),
      );
      setBackupExportProgress({ stage: 'SAVING', percent: 95 });
      const now = new Date();
      const stamp = `${formatDateYmd(
        now.getFullYear(),
        now.getMonth() + 1,
        now.getDate(),
      )}-${String(now.getHours()).padStart(2, '0')}${String(
        now.getMinutes(),
      ).padStart(2, '0')}`;
      const filename = `virent-backup-${stamp}.cszbackup.json`;
      const saved = await saveBackupFileLocally(
        filename,
        encrypted,
        'application/json',
      );
      setBackupExportProgress({ stage: 'SAVING', percent: 100 });
      setExportedCipherJson(encrypted);
      setSavedBackupFile(saved);
      setIsExportingBackup(false);

      if (saved.storageKind === 'APP_DOCUMENTS' && saved.fileUri) {
        const res = await shareLocalFile(
          saved.fileUri,
          saved.filename,
          'application/json',
          encrypted,
        );
        if (res === 'UNAVAILABLE') {
          Alert.alert(t(copy.backupReadyTitle), t(copy.backupShareUnavailable));
        }
      }
    } catch (err) {
      setIsExportingBackup(false);
      setBackupExportProgress(null);
      Alert.alert(t(copy.exportFailed), localizeErrorMessage(language, err));
    }
  };

  const handleShareBackupAgain = async () => {
    if (!savedBackupFile) return;
    if (savedBackupFile.fileUri) {
      const res = await shareLocalFile(
        savedBackupFile.fileUri,
        savedBackupFile.filename,
        'application/json',
        exportedCipherJson || undefined,
      );
      if (res === 'UNAVAILABLE') {
        Alert.alert(t(copy.backupReadyTitle), t(copy.backupShareUnavailable));
      }
      return;
    }
    Alert.alert(t(copy.backupReadyTitle), t(copy.backupShareUnavailable));
  };

  const handleSaveBackupToFolder = async () => {
    if (!savedBackupFile || !exportedCipherJson || isSavingBackupToFolder) return;
    setIsSavingBackupToFolder(true);
    try {
      const saved = await saveFileToPickedFolder(
        savedBackupFile.filename,
        exportedCipherJson,
        'application/json',
      );
      if (saved) {
        setPublicBackupSavedPath(saved.displayPath);
      }
    } catch (err) {
      Alert.alert(
        t(copy.backupPublicSaveFailed),
        localizeErrorMessage(language, err),
      );
    } finally {
      setIsSavingBackupToFolder(false);
    }
  };

  const handlePickBackupFile = async () => {
    if (isPickingBackupFile) return;
    setIsPickingBackupFile(true);
    try {
      const picked = await pickBackupTextFile();
      if (!picked) return;
      setPickedBackupFile(picked);
      setRestoreCipherJson('');
    } catch (err) {
      Alert.alert(
        t(copy.pickBackupFailed),
        localizeErrorMessage(language, err),
      );
    } finally {
      setIsPickingBackupFile(false);
    }
  };

  const resetRestoreBackupState = () => {
    setRestorePassphrase('');
    setRestoreCipherJson('');
    setPickedBackupFile(null);
    setIsPickingBackupFile(false);
    setBackupRestoreProgress(null);
    setBackupRestoreReport(null);
  };

  const handleRestoreBackup = async () => {
    if (isRestoringBackup) return;
    const sourceJson = pickedBackupFile?.content ?? restoreCipherJson;
    if (!sourceJson.trim() || !restorePassphrase.trim()) {
      Alert.alert(t(copy.restoreFailed), t(copy.restoreMissingInput));
      return;
    }

    setIsRestoringBackup(true);
    setBackupRestoreProgress({ stage: 'PARSING', percent: 5 });
    setBackupRestoreReport(null);

    try {
      const report = await restoreEncryptedBackupAsync(
        sourceJson,
        restorePassphrase,
        (info) => setBackupRestoreProgress(info),
      );
      setBackupRestoreReport(report);
      setIsRestoringBackup(false);
      setRestorePassphrase('');
      setRestoreCipherJson('');
      setPickedBackupFile(null);
    } catch (err) {
      setIsRestoringBackup(false);
      setBackupRestoreProgress(null);
      Alert.alert(t(copy.restoreFailed), localizeErrorMessage(language, err));
    }
  };

  return (
    <>
      <Text style={styles.groupLabel}>{t(copy.encryptedBackupGroup)}</Text>
      <View style={styles.groupCard}>
        <SettingsNavRow
          icon="shield-checkmark-outline"
          title={t(copy.exportBackup)}
          summary={t(copy.backupPurpose)}
          onPress={() => {
            resetExportBackupState();
            setExportModalOpen(true);
          }}
        />
        <View style={styles.divider} />
        <SettingsNavRow
          icon="cloud-download-outline"
          title={t(copy.restoreBackup)}
          onPress={() => {
            resetRestoreBackupState();
            setRestoreModalOpen(true);
          }}
        />
      </View>

      <Text style={styles.groupLabel}>{t(copy.spreadsheetExportGroup)}</Text>
      <View style={styles.groupCard}>
        <SettingsNavRow
          icon="grid-outline"
          title={t(copy.exportExcel)}
          summary={t(copy.excelFile)}
          onPress={() => void handleExportExcel()}
        />
        <View style={styles.divider} />
        <SettingsNavRow
          icon="document-text-outline"
          title={t(copy.exportCsv)}
          summary={t(copy.csvFile)}
          onPress={() => void handleExportCsv()}
        />
      </View>

      <ExportBackupModal
        visible={exportModalOpen}
        onClose={() => {
          if (!isExportingBackup) setExportModalOpen(false);
        }}
        exportPassphrase={exportPassphrase}
        onChangePassphrase={setExportPassphrase}
        isExporting={isExportingBackup}
        exportProgress={backupExportProgress}
        savedFile={savedBackupFile}
        publicSavedPath={publicBackupSavedPath}
        isSavingToFolder={isSavingBackupToFolder}
        exportedCipherJson={exportedCipherJson}
        onExport={() => void handleExportBackup()}
        onShareAgain={() => void handleShareBackupAgain()}
        onSaveToFolder={() => void handleSaveBackupToFolder()}
        onResetExport={resetExportBackupState}
      />

      <RestoreBackupModal
        visible={restoreModalOpen}
        onClose={() => {
          if (isRestoringBackup) return;
          setRestoreModalOpen(false);
          if (backupRestoreReport) {
            resetRestoreBackupState();
          }
        }}
        pickedBackupFile={
          pickedBackupFile
            ? { name: pickedBackupFile.name, byteSize: pickedBackupFile.byteSize }
            : null
        }
        isPickingFile={isPickingBackupFile}
        restorePassphrase={restorePassphrase}
        onChangePassphrase={setRestorePassphrase}
        restoreCipherJson={restoreCipherJson}
        onChangeCipherJson={setRestoreCipherJson}
        isRestoring={isRestoringBackup}
        restoreProgress={backupRestoreProgress}
        restoreReport={backupRestoreReport}
        onPickFile={() => void handlePickBackupFile()}
        onClearPickedFile={() => setPickedBackupFile(null)}
        onRestore={() => void handleRestoreBackup()}
      />
    </>
  );
}
