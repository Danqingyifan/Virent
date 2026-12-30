import React from 'react';
import { Alert, Pressable, Text, View } from 'react-native';
import { router } from 'expo-router';
import { useShallow } from 'zustand/react/shallow';
import { LedgerIntegritySection } from '@/components/settings/LedgerIntegritySection';
import { RecycleBinCard } from '@/components/settings/RecycleBinCard';
import { useSettingsStyles } from '@/components/settings/settingsShared';
import { formatCents } from '@/engine/finance';
import type { LedgerIntegrityReport } from '@/engine/ledgerAudit';
import { settingsMessages as copy } from '@/i18n/messages/settings';
import { useTranslation } from '@/i18n/useTranslation';
import { usePortfolioStore } from '@/stores/usePortfolioStore';
import { useTheme } from '@/theme/ThemeProvider';

interface SettingsMaintenancePageProps {
  integrityReport: LedgerIntegrityReport;
  onDraggingChange: (dragging: boolean) => void;
  backHandlerRef: React.MutableRefObject<(() => boolean) | null>;
}

export function SettingsMaintenancePage({
  integrityReport,
  onDraggingChange,
  backHandlerRef,
}: SettingsMaintenancePageProps) {
  const { t } = useTranslation();
  const { colors } = useTheme();
  const styles = useSettingsStyles();
  const {
    dictionaryMap,
    ignoredEntries,
    rebuildCashflowLedger,
    restoreIgnoredEntry,
    batchRestoreIgnoredEntries,
    clearIgnoredEntries,
    resetWithDemo,
    clearAllData,
  } = usePortfolioStore(
    useShallow((s) => ({
      dictionaryMap: s.dictionaryMap,
      ignoredEntries: s.ignoredEntries,
      rebuildCashflowLedger: s.rebuildCashflowLedger,
      restoreIgnoredEntry: s.restoreIgnoredEntry,
      batchRestoreIgnoredEntries: s.batchRestoreIgnoredEntries,
      clearIgnoredEntries: s.clearIgnoredEntries,
      resetWithDemo: s.resetWithDemo,
      clearAllData: s.clearAllData,
    })),
  );

  const handleRebuildCashflows = () => {
    const res = rebuildCashflowLedger();
    Alert.alert(
      t(copy.integrityRebuiltTitle),
      t(
        copy.integrityRebuiltBody,
        res.rebuiltCount,
        res.previousCount,
        formatCents(res.diffCents, { showSign: true }),
      ),
    );
  };

  return (
    <>
      <Text style={styles.groupLabel}>{t(copy.integrityTitle)}</Text>
      <LedgerIntegritySection
        standalone
        integrityReport={integrityReport}
        dictionaryMap={dictionaryMap}
        onOpenAsset={(assetId) => router.push(`/asset/${assetId}`)}
        onOpenAssetsTab={() => router.push('/assets')}
        onOpenSyncTab={() => router.push('/sync')}
        onRebuildCashflows={handleRebuildCashflows}
      />

      <Text style={styles.groupLabel}>
        {t(copy.recycleBinTitle)} · {t(copy.recycleBinCount, ignoredEntries.length)}
      </Text>
      <RecycleBinCard
        ignoredEntries={ignoredEntries}
        dictionaryMap={dictionaryMap}
        onRestoreEntry={restoreIgnoredEntry}
        onBatchRestoreEntries={batchRestoreIgnoredEntries}
        onClearAll={clearIgnoredEntries}
        onDraggingChange={onDraggingChange}
        backHandlerRef={backHandlerRef}
      />

      <Text style={[styles.groupLabel, { color: colors.red }]}>
        {t(copy.dangerZoneGroup)}
      </Text>
      <View style={styles.dangerCard}>
        <Text style={styles.subMeta}>{t(copy.dangerZoneHint)}</Text>
        <View style={styles.inlineRow}>
          <Pressable
            style={[styles.ghostBtn, { flex: 1 }]}
            onPress={() =>
              Alert.alert(t(copy.restoreDemoTitle), t(copy.restoreDemoBody), [
                { text: t(copy.cancel), style: 'cancel' },
                {
                  text: t(copy.confirmRestore),
                  onPress: () => resetWithDemo(),
                },
              ])
            }
          >
            <Text style={styles.ghostBtnText}>{t(copy.restoreDemo)}</Text>
          </Pressable>
          <Pressable
            style={[styles.dangerBtn, { flex: 1 }]}
            onPress={() =>
              Alert.alert(t(copy.clearLedgerTitle), t(copy.clearLedgerBody), [
                { text: t(copy.cancel), style: 'cancel' },
                {
                  text: t(copy.confirmClear),
                  style: 'destructive',
                  onPress: () => clearAllData(),
                },
              ])
            }
          >
            <Text style={[styles.ghostBtnText, { color: colors.red }]}>
              {t(copy.clearAll)}
            </Text>
          </Pressable>
        </View>
      </View>
    </>
  );
}
