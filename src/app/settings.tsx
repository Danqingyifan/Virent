import React, { useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Stack, useLocalSearchParams } from 'expo-router';
import { useShallow } from 'zustand/react/shallow';
import { SettingsAboutPage } from '@/components/settings/SettingsAboutPage';
import { SettingsAccountsPage } from '@/components/settings/SettingsAccountsPage';
import { SettingsBackupPage } from '@/components/settings/SettingsBackupPage';
import { SettingsFeesPage } from '@/components/settings/SettingsFeesPage';
import { SettingsMaintenancePage } from '@/components/settings/SettingsMaintenancePage';
import { SettingsRemindersPage } from '@/components/settings/SettingsRemindersPage';
import { SettingsSystemPage } from '@/components/settings/SettingsSystemPage';
import { SettingsWithdrawalsPage } from '@/components/settings/SettingsWithdrawalsPage';
import {
  IconBadge,
  SettingsNavRow,
  useSettingsStyles,
  VALUATION_PLATFORMS,
} from '@/components/settings/settingsShared';
import { auditLedgerIntegrity } from '@/engine/ledgerAudit';
import { useFocusedBackHandler } from '@/hooks/useFocusedBackHandler';
import { LANGUAGE_OPTIONS, type AppLanguage } from '@/i18n/language';
import { settingsMessages as copy } from '@/i18n/messages/settings';
import { localizeErrorMessage } from '@/i18n/storedText';
import { useTranslation } from '@/i18n/useTranslation';
import { usePortfolioStore } from '@/stores/usePortfolioStore';
import { useTheme } from '@/theme/ThemeProvider';
import {
  THEME_OPTIONS,
  type ThemePreference,
} from '@/theme/themePreference';
import { formatShortDate, PLATFORM_META } from '@/theme/tokens';
import type { DisplayCurrency } from '@/types/domain';
import {
  checkAndApplyOtaUpdate,
  getAppRuntimeVersionInfo,
  isPreviewOrDevBuild,
} from '@/utils/appVersionInfo';
import {
  loadLocalReminderConfig,
  type LocalReminderConfig,
} from '@/utils/localReminders';

type SettingsPage =
  | 'HOME'
  | 'ACCOUNTS'
  | 'FEES'
  | 'WITHDRAWALS'
  | 'REMINDERS'
  | 'BACKUP'
  | 'MAINTENANCE'
  | 'SYSTEM'
  | 'ABOUT';

export default function SettingsScreen() {
  const { language, t } = useTranslation();
  const { colors: COLORS } = useTheme();
  const styles = useSettingsStyles();
  const routeParams = useLocalSearchParams<{ section?: string }>();
  const {
    canSetLanguage,
    themePreference,
    displayCurrency,
    usdCnyRate,
    usdCnyRateUpdatedAt,
    isRefreshingFxRate,
    primaryValuationPlatform,
    withdrawals,
    cashflows,
    assets,
    tradeOrders,
    rentalOrders,
    prices,
    pendingConfirmOrders,
    lastRefreshedAt,
    dictionaryMap,
    setAppLanguage,
    setThemePreference,
    setDisplayCurrency,
    setUsdCnyRate,
    refreshUsdCnyRate,
    setPrimaryValuationPlatform,
  } = usePortfolioStore(
    useShallow((s) => ({
      canSetLanguage: s.isReady,
      themePreference: s.themePreference,
      displayCurrency: s.displayCurrency,
      usdCnyRate: s.usdCnyRate,
      usdCnyRateUpdatedAt: s.usdCnyRateUpdatedAt,
      isRefreshingFxRate: s.isRefreshingFxRate,
      primaryValuationPlatform: s.primaryValuationPlatform,
      withdrawals: s.withdrawals,
      cashflows: s.cashflows,
      assets: s.assets,
      tradeOrders: s.tradeOrders,
      rentalOrders: s.rentalOrders,
      prices: s.prices,
      pendingConfirmOrders: s.pendingConfirmOrders,
      lastRefreshedAt: s.lastRefreshedAt,
      dictionaryMap: s.dictionaryMap,
      setAppLanguage: s.setAppLanguage,
      setThemePreference: s.setThemePreference,
      setDisplayCurrency: s.setDisplayCurrency,
      setUsdCnyRate: s.setUsdCnyRate,
      refreshUsdCnyRate: s.refreshUsdCnyRate,
      setPrimaryValuationPlatform: s.setPrimaryValuationPlatform,
    })),
  );

  const [activePage, setActivePage] = useState<SettingsPage>(() =>
    routeParams.section === 'INTEGRITY' ? 'MAINTENANCE' : 'HOME',
  );
  const [isRecycleDragging, setIsRecycleDragging] = useState(false);
  const recycleBackRef = useRef<(() => boolean) | null>(null);
  const [isCheckingOta, setIsCheckingOta] = useState(false);
  const [fxRateInput, setFxRateInput] = useState(() => String(usdCnyRate));
  const [prevUsdCnyRate, setPrevUsdCnyRate] = useState(usdCnyRate);
  if (prevUsdCnyRate !== usdCnyRate) {
    setPrevUsdCnyRate(usdCnyRate);
    setFxRateInput(String(usdCnyRate));
  }
  const [reminderConfig, setReminderConfig] = useState<LocalReminderConfig>(() =>
    loadLocalReminderConfig(),
  );

  const showValveCatalog =
    process.env.EXPO_OS === 'android' || process.env.EXPO_OS === 'ios';
  const showSystemAndAbout = isPreviewOrDevBuild();
  const versionInfo = getAppRuntimeVersionInfo(language);

  useFocusedBackHandler(activePage !== 'HOME', () => {
    if (recycleBackRef.current?.()) {
      return true;
    }
    setIsRecycleDragging(false);
    setActivePage('HOME');
    return true;
  });

  const integrityReport = useMemo(
    () =>
      auditLedgerIntegrity({
        assets,
        tradeOrders,
        rentalOrders,
        cashflows,
        prices,
        withdrawals,
        dictionaryMap,
        pendingConfirmCount: pendingConfirmOrders.length,
        nowSec: lastRefreshedAt,
      }),
    [
      assets,
      tradeOrders,
      rentalOrders,
      cashflows,
      prices,
      withdrawals,
      dictionaryMap,
      pendingConfirmOrders.length,
      lastRefreshedAt,
    ],
  );

  const selectLanguage = (nextLanguage: AppLanguage) => {
    try {
      setAppLanguage(nextLanguage);
    } catch (err) {
      Alert.alert(
        t(copy.languageSaveFailed),
        localizeErrorMessage(nextLanguage, err),
      );
    }
  };

  const selectTheme = (nextTheme: ThemePreference) => {
    try {
      setThemePreference(nextTheme);
    } catch (err) {
      Alert.alert(
        t(copy.themeSaveFailed),
        localizeErrorMessage(language, err),
      );
    }
  };

  const handleSaveFxRate = () => {
    try {
      const parsed = Number.parseFloat(fxRateInput.trim());
      setUsdCnyRate(parsed);
      Alert.alert(
        t(copy.fxRateSavedTitle),
        t(copy.fxRateSavedBody, parsed.toFixed(4).replace(/\.?0+$/, '')),
      );
    } catch (err) {
      Alert.alert(
        t(copy.fxRateFailedTitle),
        localizeErrorMessage(language, err),
      );
    }
  };

  const handleRefreshFxRate = async () => {
    try {
      const res = await refreshUsdCnyRate();
      Alert.alert(
        t(copy.fxRateSavedTitle),
        t(copy.fxRateSavedBody, res.rate.toFixed(4).replace(/\.?0+$/, '')),
      );
    } catch (err) {
      Alert.alert(
        t(copy.fxRateFailedTitle),
        localizeErrorMessage(language, err),
      );
    }
  };

  const activeTitle =
    activePage === 'ACCOUNTS'
      ? t(copy.accountsApisHub)
      : activePage === 'FEES'
        ? t(copy.feesShortTitle)
        : activePage === 'WITHDRAWALS'
          ? t(copy.withdrawalsHub)
          : activePage === 'REMINDERS'
            ? t(copy.remindersHub)
            : activePage === 'BACKUP'
              ? t(copy.backupExportHub)
              : activePage === 'MAINTENANCE'
                ? t(copy.maintenanceHub)
                : activePage === 'SYSTEM'
                  ? t(copy.systemToolsHub)
                  : activePage === 'ABOUT'
                    ? t(copy.aboutVirentHub)
                    : t(copy.title);

  const integrityAlertText = !integrityReport.cashflowDrift.isConsistent
    ? t(copy.integrityDriftBadge)
    : integrityReport.totalIssueCount > 0
      ? t(copy.integrityIssuesBadge, integrityReport.totalIssueCount)
      : undefined;

  const integrityAlertColor =
    integrityReport.healthStatus === 'DRIFT' ? COLORS.red : COLORS.amber;

  const headerLeftBack =
    activePage !== 'HOME'
      ? () => (
          <Pressable
            hitSlop={10}
            onPress={() => {
              if (recycleBackRef.current?.()) return;
              setIsRecycleDragging(false);
              setActivePage('HOME');
            }}
            style={styles.headerBackBtn}
            accessibilityRole="button"
            accessibilityLabel={t(copy.title)}
          >
            <Ionicons name="chevron-back" size={22} color={COLORS.textPrimary} />
          </Pressable>
        )
      : undefined;

  return (
    <View style={styles.container}>
      <Stack.Screen
        options={{
          title: activeTitle,
          headerLeft: headerLeftBack,
        }}
      />
      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
        scrollEnabled={!isRecycleDragging}
      >
        {activePage === 'HOME' ? (
          <>
            {/* Group 1: Preferences */}
            <Text style={styles.groupLabel}>{t(copy.preferencesGroup)}</Text>
            <View style={styles.groupCard}>
              <View style={styles.inlineControlRow}>
                <IconBadge name="language-outline" />
                <Text style={styles.rowTitle} numberOfLines={2}>
                  {t(copy.language)}
                </Text>
                <View
                  style={styles.segRow}
                  accessibilityRole="radiogroup"
                  accessibilityLabel={t(copy.language)}
                >
                  {LANGUAGE_OPTIONS.map((option) => {
                    const selected = option.code === language;
                    return (
                      <Pressable
                        key={option.code}
                        accessibilityRole="radio"
                        accessibilityLabel={option.label}
                        accessibilityLanguage={option.code}
                        aria-checked={selected}
                        aria-disabled={!canSetLanguage}
                        disabled={!canSetLanguage}
                        onPress={() => selectLanguage(option.code)}
                        style={[
                          styles.segPill,
                          selected && styles.segPillActive,
                        ]}
                      >
                        <Text
                          style={[
                            styles.segText,
                            selected && styles.segTextActive,
                          ]}
                        >
                          {option.label}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              </View>
              <View style={styles.divider} />
              <View style={styles.inlineControlRow}>
                <IconBadge name="contrast-outline" />
                <Text style={styles.rowTitle} numberOfLines={2}>
                  {t(copy.theme)}
                </Text>
                <View
                  style={styles.segRow}
                  accessibilityRole="radiogroup"
                  accessibilityLabel={t(copy.theme)}
                >
                  {THEME_OPTIONS.map((opt) => {
                    const selected = themePreference === opt;
                    const label =
                      opt === 'system'
                        ? t(copy.themeSystem)
                        : opt === 'light'
                          ? t(copy.themeLight)
                          : t(copy.themeDark);
                    return (
                      <Pressable
                        key={opt}
                        accessibilityRole="radio"
                        accessibilityLabel={label}
                        aria-checked={selected}
                        aria-disabled={!canSetLanguage}
                        disabled={!canSetLanguage}
                        onPress={() => selectTheme(opt)}
                        style={[
                          styles.segPill,
                          selected && styles.segPillActive,
                        ]}
                      >
                        <Text
                          style={[
                            styles.segText,
                            selected && styles.segTextActive,
                          ]}
                        >
                          {label}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              </View>
              <View style={styles.divider} />
              <View style={styles.inlineControlRow}>
                <IconBadge name="cash-outline" />
                <Text style={styles.rowTitle} numberOfLines={2}>
                  {t(copy.displayCurrency)}
                </Text>
                <View
                  style={styles.segRow}
                  accessibilityRole="radiogroup"
                  accessibilityLabel={t(copy.displayCurrency)}
                >
                  {(
                    [
                      { code: 'CNY', label: 'CNY ¥' },
                      { code: 'USD', label: 'USD $' },
                    ] as { code: DisplayCurrency; label: string }[]
                  ).map((opt) => {
                    const selected = displayCurrency === opt.code;
                    return (
                      <Pressable
                        key={opt.code}
                        accessibilityRole="radio"
                        aria-checked={selected}
                        onPress={() => setDisplayCurrency(opt.code)}
                        style={[
                          styles.segPill,
                          selected && styles.segPillActive,
                        ]}
                      >
                        <Text
                          style={[
                            styles.segText,
                            selected && styles.segTextActive,
                          ]}
                        >
                          {opt.label}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              </View>
              {displayCurrency === 'USD' ? (
                <>
                  <View style={styles.divider} />
                  <View style={styles.fxRateBlock}>
                    <View style={styles.fxRateHeaderRow}>
                      <Text style={styles.fxRateLabel}>
                        {t(copy.usdCnyRateLabel)}
                      </Text>
                      {usdCnyRateUpdatedAt ? (
                        <Text style={styles.fxRateUpdatedText}>
                          {t(copy.usdCnyRateUpdated, formatShortDate(usdCnyRateUpdatedAt))}
                        </Text>
                      ) : null}
                    </View>
                    <View style={styles.fxRateControlRow}>
                      <View style={styles.fxRateInputWrap}>
                        <TextInput
                          value={fxRateInput}
                          onChangeText={setFxRateInput}
                          keyboardType="decimal-pad"
                          style={styles.fxRateInput}
                          selectTextOnFocus
                        />
                        <Text style={styles.fxRateUnit}>CNY</Text>
                      </View>
                      <View style={styles.fxRateActions}>
                        <Pressable
                          onPress={handleSaveFxRate}
                          style={styles.miniAction}
                        >
                          <Text style={styles.miniActionText}>
                            {t(copy.saveRate)}
                          </Text>
                        </Pressable>
                        <Pressable
                          disabled={isRefreshingFxRate}
                          onPress={() => void handleRefreshFxRate()}
                          style={[
                            styles.miniAction,
                            isRefreshingFxRate && { opacity: 0.5 },
                          ]}
                        >
                          <Text style={styles.miniActionText}>
                            {isRefreshingFxRate
                              ? t(copy.refreshingRate)
                              : t(copy.refreshRate)}
                          </Text>
                        </Pressable>
                      </View>
                    </View>
                    <Text style={styles.subMeta}>
                      {t(copy.usdCnyRateHint)}
                    </Text>
                  </View>
                </>
              ) : null}
              <View style={styles.divider} />
              <View style={styles.inlineControlRow}>
                <IconBadge name="pricetag-outline" />
                <Text style={styles.rowTitle} numberOfLines={2}>
                  {t(copy.valuationShort)}
                </Text>
                <View style={styles.segRow}>
                  {VALUATION_PLATFORMS.map((vp) => (
                    <Pressable
                      key={vp}
                      onPress={() => setPrimaryValuationPlatform(vp)}
                      style={[
                        styles.segPill,
                        primaryValuationPlatform === vp && styles.segPillActive,
                      ]}
                    >
                      <Text
                        style={[
                          styles.segText,
                          primaryValuationPlatform === vp && styles.segTextActive,
                        ]}
                      >
                        {t(PLATFORM_META[vp].short)}
                      </Text>
                    </Pressable>
                  ))}
                </View>
              </View>
              <View style={styles.divider} />
              <SettingsNavRow
                icon="notifications-outline"
                title={t(copy.remindersHub)}
                summary={
                  reminderConfig.enabled
                    ? t(
                        copy.remindersSummaryOn,
                        String(reminderConfig.reminderHour).padStart(2, '0'),
                      )
                    : t(copy.remindersSummaryOff)
                }
                onPress={() => setActivePage('REMINDERS')}
              />
            </View>

            {/* Group 2: Ledger & Trading */}
            <Text style={styles.groupLabel}>{t(copy.ledgerTradingGroup)}</Text>
            <View style={styles.groupCard}>
              <SettingsNavRow
                icon="key-outline"
                title={t(copy.accountsApisHub)}
                onPress={() => setActivePage('ACCOUNTS')}
              />
              <View style={styles.divider} />
              <SettingsNavRow
                icon="calculator-outline"
                title={t(copy.feesShortTitle)}
                onPress={() => setActivePage('FEES')}
              />
              <View style={styles.divider} />
              <SettingsNavRow
                icon="wallet-outline"
                title={t(copy.withdrawalsHub)}
                onPress={() => setActivePage('WITHDRAWALS')}
              />
            </View>

            {/* Group 3: Data & Safety */}
            <Text style={styles.groupLabel}>{t(copy.dataSafetyGroup)}</Text>
            <View style={styles.groupCard}>
              <SettingsNavRow
                icon="shield-checkmark-outline"
                title={t(copy.backupExportHub)}
                onPress={() => setActivePage('BACKUP')}
              />
              <View style={styles.divider} />
              <SettingsNavRow
                icon={
                  integrityReport.healthStatus === 'HEALTHY'
                    ? 'checkmark-done-circle-outline'
                    : integrityReport.healthStatus === 'DRIFT'
                      ? 'warning-outline'
                      : 'alert-circle-outline'
                }
                title={t(copy.maintenanceHub)}
                summary={integrityAlertText}
                summaryColor={integrityAlertText ? integrityAlertColor : undefined}
                onPress={() => setActivePage('MAINTENANCE')}
              />
            </View>

            {/* Group 4: About & Updates (Diagnostics strictly Preview/Dev only) */}
            <Text style={styles.groupLabel}>{t(copy.aboutGroup)}</Text>
            <View style={styles.groupCard}>
              {showSystemAndAbout ? (
                <>
                  <SettingsNavRow
                    icon="terminal-outline"
                    title={t(copy.systemToolsHub)}
                    onPress={() => setActivePage('SYSTEM')}
                  />
                  <View style={styles.divider} />
                </>
              ) : null}
              <Pressable
                disabled={isCheckingOta}
                style={({ pressed }) => [
                  styles.navRow,
                  pressed && styles.pressedRow,
                ]}
                onPress={async () => {
                  setIsCheckingOta(true);
                  try {
                    const res = await checkAndApplyOtaUpdate(language);
                    if (res.status !== 'UPDATED') {
                      Alert.alert(t(copy.otaCheckTitle), res.message);
                    }
                  } catch (err) {
                    Alert.alert(
                      t(copy.otaCheckFailed),
                      localizeErrorMessage(language, err),
                    );
                  } finally {
                    setIsCheckingOta(false);
                  }
                }}
              >
                <IconBadge name="cloud-download-outline" />
                <Text style={styles.rowTitle} numberOfLines={2}>
                  {t(copy.checkOta)}
                </Text>
                {isCheckingOta ? (
                  <ActivityIndicator size="small" color={COLORS.textMuted} />
                ) : (
                  <Text style={styles.versionRightText} numberOfLines={1}>
                    {showSystemAndAbout
                      ? `v${versionInfo.appVersion} · ${versionInfo.channel}`
                      : `v${versionInfo.appVersion}`}
                  </Text>
                )}
              </Pressable>
              <View style={styles.divider} />
              <SettingsNavRow
                icon="information-circle-outline"
                title={t(copy.aboutVirentHub)}
                onPress={() => setActivePage('ABOUT')}
              />
            </View>
          </>
        ) : null}

        {activePage === 'ACCOUNTS' ? <SettingsAccountsPage /> : null}

        {activePage === 'FEES' ? <SettingsFeesPage /> : null}

        {activePage === 'WITHDRAWALS' ? <SettingsWithdrawalsPage /> : null}

        {activePage === 'REMINDERS' ? (
          <SettingsRemindersPage
            reminderConfig={reminderConfig}
            onReminderConfigChange={setReminderConfig}
          />
        ) : null}

        {activePage === 'BACKUP' ? <SettingsBackupPage /> : null}

        {activePage === 'MAINTENANCE' ? (
          <SettingsMaintenancePage
            integrityReport={integrityReport}
            onDraggingChange={setIsRecycleDragging}
            backHandlerRef={recycleBackRef}
          />
        ) : null}

        {showSystemAndAbout && activePage === 'SYSTEM' ? (
          <SettingsSystemPage showValveCatalog={showValveCatalog} />
        ) : null}

        {activePage === 'ABOUT' ? (
          <SettingsAboutPage
            versionInfo={versionInfo}
            isPreviewOrDev={showSystemAndAbout}
          />
        ) : null}
      </ScrollView>
    </View>
  );
}
