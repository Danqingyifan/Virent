import { eq } from 'drizzle-orm';
import { ensureDatabaseInitialized, getDb } from '@/db/client';
import { saveAppSetting } from '@/db/repositories/portfolioRepo';
import { appSettings } from '@/db/schema';
import { itemDisplayName } from '@/i18n/itemName';
import type { AppLanguage } from '@/i18n/language';
import type {
  AssetRecord,
  ItemDictionaryRecord,
  RentalOrderRecord,
} from '@/types/domain';

export const LOCAL_REMINDERS_SETTING_KEY = 'local_reminders_config_v1';
export const REMINDER_CHANNEL_ID = 'cs-rental-reminders';
export const REMINDER_SOURCE_TAG = 'cs-rental-reminder';

const DAY_SEC = 86400;
const WINDOW_DAYS = 30;
const MAX_SCHEDULED_REMINDERS = 20;

export interface LocalReminderConfig {
  enabled: boolean;
  reminderHour: number; // 0..23
  notifyDaysBefore: number; // 0 = same day, 1 = day before
}

export const DEFAULT_LOCAL_REMINDER_CONFIG: LocalReminderConfig = {
  enabled: false,
  reminderHour: 10,
  notifyDaysBefore: 0,
};

export interface ScheduledReminderItem {
  id: string;
  kind: 'RENTAL_EXPIRING' | 'COOLDOWN_READY';
  assetId: string;
  triggerSec: number;
  title: string;
  body: string;
}

function isReactNativeRuntime(): boolean {
  return (
    typeof navigator !== 'undefined' && navigator.product === 'ReactNative'
  );
}

export function loadLocalReminderConfig(): LocalReminderConfig {
  try {
    ensureDatabaseInitialized();
    const row = getDb()
      .select()
      .from(appSettings)
      .where(eq(appSettings.key, LOCAL_REMINDERS_SETTING_KEY))
      .get();
    if (!row?.value) return { ...DEFAULT_LOCAL_REMINDER_CONFIG };
    const parsed = JSON.parse(row.value) as Partial<LocalReminderConfig>;
    return {
      enabled: Boolean(parsed.enabled),
      reminderHour:
        typeof parsed.reminderHour === 'number' &&
        Number.isInteger(parsed.reminderHour) &&
        parsed.reminderHour >= 0 &&
        parsed.reminderHour <= 23
          ? parsed.reminderHour
          : DEFAULT_LOCAL_REMINDER_CONFIG.reminderHour,
      notifyDaysBefore:
        typeof parsed.notifyDaysBefore === 'number' &&
        parsed.notifyDaysBefore >= 1
          ? 1
          : 0,
    };
  } catch {
    return { ...DEFAULT_LOCAL_REMINDER_CONFIG };
  }
}

export function saveLocalReminderConfig(config: LocalReminderConfig): void {
  saveAppSetting(LOCAL_REMINDERS_SETTING_KEY, JSON.stringify(config));
}

function timestampAtLocalHour(baseSec: number, hour: number): number {
  const dt = new Date(baseSec * 1000);
  dt.setHours(hour, 0, 0, 0);
  return Math.floor(dt.getTime() / 1000);
}

/**
 * Pure, deterministic schedule builder for local rental-expiry and cooldown-unlock
 * notifications within the next 30 days (capped at 20 items).
 */
export function buildReminderScheduleItems(params: {
  assets: AssetRecord[];
  rentalsByAsset: Record<string, RentalOrderRecord[]>;
  dictionaryMap: Record<string, ItemDictionaryRecord>;
  language: AppLanguage;
  config: LocalReminderConfig;
  nowSec?: number;
}): ScheduledReminderItem[] {
  if (!params.config.enabled) return [];
  const nowSec = params.nowSec ?? Math.floor(Date.now() / 1000);
  const windowEndSec = nowSec + WINDOW_DAYS * DAY_SEC;
  const items: ScheduledReminderItem[] = [];

  for (const asset of params.assets) {
    if (asset.status === 'SETTLED') continue;
    const itemName = itemDisplayName(
      params.language,
      params.dictionaryMap[asset.canonicalId],
      asset.canonicalId,
    );

    const rentals = params.rentalsByAsset[asset.id] ?? [];
    const activeRental = rentals.find(
      (r) => r.status === 'ACTIVE' || r.status === 'RETURNING',
    );

    if (
      activeRental &&
      activeRental.expectedEndTime > nowSec &&
      activeRental.expectedEndTime <= windowEndSec
    ) {
      const targetDaySec =
        activeRental.expectedEndTime - params.config.notifyDaysBefore * DAY_SEC;
      let triggerSec = timestampAtLocalHour(
        targetDaySec,
        params.config.reminderHour,
      );
      if (triggerSec <= nowSec) {
        if (activeRental.expectedEndTime <= nowSec + 300) {
          continue;
        }
        triggerSec = Math.max(nowSec + 300, activeRental.expectedEndTime - 3600);
      }

      const isLeadDay = params.config.notifyDaysBefore > 0;
      items.push({
        id: `rent-${activeRental.id}`,
        kind: 'RENTAL_EXPIRING',
        assetId: asset.id,
        triggerSec,
        title:
          params.language === 'en'
            ? isLeadDay
              ? 'Rental due tomorrow'
              : 'Rental due today'
            : isLeadDay
              ? '租单明日到期'
              : '租单今日到期',
        body:
          params.language === 'en'
            ? isLeadDay
              ? `${itemName} is scheduled to return soon. Check status and plan relisting.`
              : `${itemName} ends its rental term today. Remember to inspect and relist.`
            : isLeadDay
              ? `「${itemName}」租期即将结束，请提前留意归还与续租安排。`
              : `「${itemName}」今日租期到期，请及时确认归还并安排续租。`,
      });
    }

    if (
      asset.status === 'COOLDOWN' &&
      asset.cooldownUntil !== null &&
      asset.cooldownUntil > nowSec &&
      asset.cooldownUntil <= windowEndSec
    ) {
      const dayHourSec = timestampAtLocalHour(
        asset.cooldownUntil,
        params.config.reminderHour,
      );
      const triggerSec =
        dayHourSec > asset.cooldownUntil ? dayHourSec : asset.cooldownUntil;
      items.push({
        id: `cd-${asset.id}`,
        kind: 'COOLDOWN_READY',
        assetId: asset.id,
        triggerSec,
        title:
          params.language === 'en'
            ? 'Trade cooldown ended'
            : '饰品冷却期结束',
        body:
          params.language === 'en'
            ? `${itemName} is now tradable and ready to relist.`
            : `「${itemName}」已解除交易冷却，可重新上架出租或出售。`,
      });
    }
  }

  return items
    .sort((a, b) => a.triggerSec - b.triggerSec)
    .slice(0, MAX_SCHEDULED_REMINDERS);
}

let handlerRegistered = false;

async function loadNotificationsModule() {
  if (!isReactNativeRuntime()) return null;
  const Notifications = await import('expo-notifications');
  if (!handlerRegistered) {
    handlerRegistered = true;
    Notifications.setNotificationHandler({
      handleNotification: async () => ({
        shouldShowBanner: true,
        shouldShowList: true,
        shouldPlaySound: true,
        shouldSetBadge: false,
      }),
    });
  }
  await Notifications.setNotificationChannelAsync(REMINDER_CHANNEL_ID, {
    name: 'Virent · Reminders',
    importance: Notifications.AndroidImportance.DEFAULT,
    sound: 'default',
  }).catch(() => {
    // Non-Android runtimes ignore channel creation
  });
  return Notifications;
}

async function clearManagedReminders(
  Notifications: typeof import('expo-notifications'),
): Promise<void> {
  const existing = await Notifications.getAllScheduledNotificationsAsync();
  await Promise.all(
    existing
      .filter((n) => n.content.data?.source === REMINDER_SOURCE_TAG)
      .map((n) => Notifications.cancelScheduledNotificationAsync(n.identifier)),
  );
}

export async function syncLocalReminderNotifications(params: {
  assets: AssetRecord[];
  rentalsByAsset: Record<string, RentalOrderRecord[]>;
  dictionaryMap: Record<string, ItemDictionaryRecord>;
  language: AppLanguage;
  config?: LocalReminderConfig;
  nowSec?: number;
}): Promise<number> {
  const Notifications = await loadNotificationsModule();
  if (!Notifications) return 0;

  const config = params.config ?? loadLocalReminderConfig();
  await clearManagedReminders(Notifications);

  if (!config.enabled) return 0;

  const perms = await Notifications.getPermissionsAsync();
  if (perms.status !== 'granted') return 0;

  const schedule = buildReminderScheduleItems({
    assets: params.assets,
    rentalsByAsset: params.rentalsByAsset,
    dictionaryMap: params.dictionaryMap,
    language: params.language,
    config,
    nowSec: params.nowSec,
  });

  for (const item of schedule) {
    await Notifications.scheduleNotificationAsync({
      content: {
        title: item.title,
        body: item.body,
        data: {
          source: REMINDER_SOURCE_TAG,
          assetId: item.assetId,
          kind: item.kind,
        },
        sound: 'default',
      },
      trigger: {
        type: Notifications.SchedulableTriggerInputTypes.DATE,
        date: new Date(item.triggerSec * 1000),
        channelId: REMINDER_CHANNEL_ID,
      },
    });
  }

  return schedule.length;
}

export async function requestAndEnableLocalReminders(params: {
  config: LocalReminderConfig;
  assets: AssetRecord[];
  rentalsByAsset: Record<string, RentalOrderRecord[]>;
  dictionaryMap: Record<string, ItemDictionaryRecord>;
  language: AppLanguage;
}): Promise<{ granted: boolean; scheduledCount: number }> {
  const Notifications = await loadNotificationsModule();
  if (!Notifications) {
    saveLocalReminderConfig(params.config);
    return { granted: false, scheduledCount: 0 };
  }

  let perms = await Notifications.getPermissionsAsync();
  if (perms.status !== 'granted') {
    perms = await Notifications.requestPermissionsAsync();
  }
  if (perms.status !== 'granted') {
    return { granted: false, scheduledCount: 0 };
  }

  const nextConfig: LocalReminderConfig = { ...params.config, enabled: true };
  saveLocalReminderConfig(nextConfig);
  const scheduledCount = await syncLocalReminderNotifications({
    assets: params.assets,
    rentalsByAsset: params.rentalsByAsset,
    dictionaryMap: params.dictionaryMap,
    language: params.language,
    config: nextConfig,
  });
  return { granted: true, scheduledCount };
}

export async function sendTestLocalReminder(
  language: AppLanguage,
): Promise<{ sent: boolean; reason?: 'UNSUPPORTED' | 'DENIED' }> {
  const Notifications = await loadNotificationsModule();
  if (!Notifications) return { sent: false, reason: 'UNSUPPORTED' };

  let perms = await Notifications.getPermissionsAsync();
  if (perms.status !== 'granted') {
    perms = await Notifications.requestPermissionsAsync();
  }
  if (perms.status !== 'granted') return { sent: false, reason: 'DENIED' };

  await Notifications.scheduleNotificationAsync({
    content: {
      title:
        language === 'en'
          ? 'Virent · Reminder Test'
          : 'Virent · 提醒测试',
      body:
        language === 'en'
          ? 'Local rental expiry and cooldown notifications are working.'
          : '本地租期到期与冷却结束提醒已正常工作。',
      data: { source: REMINDER_SOURCE_TAG, kind: 'TEST' },
      sound: 'default',
    },
    trigger: {
      type: Notifications.SchedulableTriggerInputTypes.DATE,
      date: new Date(Date.now() + 2000),
      channelId: REMINDER_CHANNEL_ID,
    },
  });
  return { sent: true };
}
