import React, { useState } from 'react';
import { ActivityIndicator, Alert, Pressable, Text, View } from 'react-native';
import { router } from 'expo-router';
import { useShallow } from 'zustand/react/shallow';
import { loadValveCatalog } from '@/adapters/steam/valveCatalog';
import {
  IconBadge,
  SettingsNavRow,
  useSettingsStyles,
} from '@/components/settings/settingsShared';
import { settingsMessages as copy } from '@/i18n/messages/settings';
import { useTranslation } from '@/i18n/useTranslation';
import { usePortfolioStore } from '@/stores/usePortfolioStore';
import { useTheme } from '@/theme/ThemeProvider';

interface SettingsSystemPageProps {
  showValveCatalog: boolean;
}

export function SettingsSystemPage({ showValveCatalog }: SettingsSystemPageProps) {
  const { t } = useTranslation();
  const { colors } = useTheme();
  const styles = useSettingsStyles();
  const { canSetLanguage, valveCatalogInfo, refreshPortfolio } =
    usePortfolioStore(
      useShallow((s) => ({
        canSetLanguage: s.isReady,
        valveCatalogInfo: s.valveCatalogInfo,
        refreshPortfolio: s.refresh,
      })),
    );
  const [isPreparingValveCatalog, setIsPreparingValveCatalog] = useState(false);

  const retryValveCatalog = async () => {
    setIsPreparingValveCatalog(true);
    try {
      await loadValveCatalog();
    } catch {
      Alert.alert(t(copy.valveCatalogUnavailable), t(copy.valveCatalogRetryHint));
    } finally {
      refreshPortfolio();
      setIsPreparingValveCatalog(false);
    }
  };

  return (
    <>
      <Text style={styles.groupLabel}>{t(copy.systemToolsHub)}</Text>
      <View style={styles.groupCard}>
        {showValveCatalog ? (
          <>
            <View style={styles.navRow}>
              <IconBadge name="images-outline" />
              <View style={{ flex: 1 }}>
                <Text style={styles.versionTitle}>{t(copy.valveCatalog)}</Text>
                <Text style={styles.subMeta}>
                  {isPreparingValveCatalog || !canSetLanguage
                    ? t(copy.valveCatalogPreparing)
                    : valveCatalogInfo?.isBundledVersion
                      ? t(
                          copy.valveCatalogReady,
                          valveCatalogInfo.itemCount,
                          valveCatalogInfo.buildId,
                        )
                      : valveCatalogInfo
                        ? t(
                            copy.valveCatalogPrevious,
                            valveCatalogInfo.buildId,
                          )
                        : t(copy.valveCatalogUnavailable)}
                </Text>
              </View>
              {isPreparingValveCatalog ? (
                <ActivityIndicator size="small" color={colors.textPrimary} />
              ) : canSetLanguage && !valveCatalogInfo?.isBundledVersion ? (
                <Pressable
                  accessibilityRole="button"
                  onPress={() => void retryValveCatalog()}
                  style={styles.miniAction}
                >
                  <Text style={styles.miniActionText}>
                    {t(copy.valveCatalogRetry)}
                  </Text>
                </Pressable>
              ) : null}
            </View>
            <View style={styles.divider} />
          </>
        ) : null}
        <SettingsNavRow
          icon="terminal-outline"
          title={t(copy.diagnostics)}
          onPress={() => router.push('/logs')}
        />
      </View>
    </>
  );
}
