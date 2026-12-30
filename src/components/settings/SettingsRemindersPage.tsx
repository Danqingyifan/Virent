import React from 'react';
import { Alert, Pressable, Switch, Text, View } from 'react-native';
import { useShallow } from 'zustand/react/shallow';
import { useSettingsStyles } from '@/components/settings/settingsShared';
import { settingsMessages as copy } from '@/i18n/messages/settings';
import { useTranslation } from '@/i18n/useTranslation';
import { usePortfolioStore } from '@/stores/usePortfolioStore';
import { useTheme } from '@/theme/ThemeProvider';
import {
  type LocalReminderConfig,
  requestAndEnableLocalReminders,
  saveLocalReminderConfig,
  sendTestLocalReminder,
  syncLocalReminderNotifications,
} from '@/utils/localReminders';

const REMINDER_HOURS = [9, 10, 12, 20] as const;

interface SettingsRemindersPageProps {
  reminderConfig: LocalReminderConfig;
  onReminderConfigChange: (next: LocalReminderConfig) => void;
}

export function SettingsRemindersPage({
  reminderConfig,
  onReminderConfigChange,
}: SettingsRemindersPageProps) {
  const { language, t } = useTranslation();
  const { colors, isDark } = useTheme();
  const styles = useSettingsStyles();
  const { assets, rentalsByAsset, dictionaryMap } = usePortfolioStore(
    useShallow((s) => ({
      assets: s.assets,
      rentalsByAsset: s.rentalsByAsset,
      dictionaryMap: s.dictionaryMap,
    })),
  );

  const handleToggleReminders = async (enabled: boolean) => {
    if (!enabled) {
      const next = { ...reminderConfig, enabled: false };
      onReminderConfigChange(next);
      saveLocalReminderConfig(next);
      await syncLocalReminderNotifications({
        assets,
        rentalsByAsset,
        dictionaryMap,
        language,
        config: next,
      }).catch(() => {});
      return;
    }
    const res = await requestAndEnableLocalReminders({
      config: { ...reminderConfig, enabled: true },
      assets,
      rentalsByAsset,
      dictionaryMap,
      language,
    });
    if (!res.granted) {
      Alert.alert(
        t(copy.reminderPermissionDenied),
        t(copy.reminderPermissionDeniedBody),
      );
      return;
    }
    onReminderConfigChange({ ...reminderConfig, enabled: true });
    Alert.alert(
      t(copy.reminderScheduled),
      t(copy.reminderScheduledBody, res.scheduledCount),
    );
  };

  const updateReminderPrefs = async (partial: Partial<LocalReminderConfig>) => {
    const next: LocalReminderConfig = { ...reminderConfig, ...partial };
    onReminderConfigChange(next);
    saveLocalReminderConfig(next);
    if (next.enabled) {
      await syncLocalReminderNotifications({
        assets,
        rentalsByAsset,
        dictionaryMap,
        language,
        config: next,
      }).catch(() => {});
    }
  };

  const handleSendTestReminder = async () => {
    const res = await sendTestLocalReminder(language);
    if (res.sent) {
      Alert.alert(t(copy.testReminderSent), t(copy.testReminderSentBody));
    } else if (res.reason === 'DENIED') {
      Alert.alert(
        t(copy.reminderPermissionDenied),
        t(copy.reminderPermissionDeniedBody),
      );
    } else {
      Alert.alert(t(copy.reminderUnsupported));
    }
  };

  return (
    <>
      <Text style={styles.groupLabel}>{t(copy.remindersTitle)}</Text>
      <View style={styles.sectionCard}>
        <Text style={styles.subMeta}>{t(copy.remindersHint)}</Text>
        <View style={styles.switchRow}>
          <Text style={[styles.subTitle, styles.switchLabel]}>
            {t(copy.remindersEnable)}
          </Text>
          <Switch
            value={reminderConfig.enabled}
            onValueChange={(v) => void handleToggleReminders(v)}
            trackColor={{
              false: isDark ? colors.border : colors.borderActive,
              true: colors.green,
            }}
            thumbColor={colors.onColorText}
          />
        </View>
        <Text style={styles.fieldLabel}>{t(copy.reminderTime)}</Text>
        <View style={styles.segRow}>
          {REMINDER_HOURS.map((hr) => (
            <Pressable
              key={hr}
              onPress={() => void updateReminderPrefs({ reminderHour: hr })}
              style={[
                styles.segPill,
                reminderConfig.reminderHour === hr && styles.segPillActive,
              ]}
            >
              <Text
                style={[
                  styles.segText,
                  reminderConfig.reminderHour === hr && styles.segTextActive,
                ]}
              >
                {String(hr).padStart(2, '0')}:00
              </Text>
            </Pressable>
          ))}
        </View>
        <Text style={styles.fieldLabel}>{t(copy.reminderLead)}</Text>
        <View style={styles.segRow}>
          {([0, 1] as const).map((days) => (
            <Pressable
              key={days}
              onPress={() =>
                void updateReminderPrefs({ notifyDaysBefore: days })
              }
              style={[
                styles.segPill,
                reminderConfig.notifyDaysBefore === days && styles.segPillActive,
              ]}
            >
              <Text
                style={[
                  styles.segText,
                  reminderConfig.notifyDaysBefore === days &&
                    styles.segTextActive,
                ]}
              >
                {days === 0 ? t(copy.leadSameDay) : t(copy.leadOneDay)}
              </Text>
            </Pressable>
          ))}
        </View>
        <Pressable
          style={styles.ghostBtn}
          onPress={() => void handleSendTestReminder()}
        >
          <Text style={styles.ghostBtnText}>{t(copy.sendTestReminder)}</Text>
        </Pressable>
      </View>
    </>
  );
}
