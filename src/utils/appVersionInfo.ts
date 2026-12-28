import Constants from 'expo-constants';
import * as Updates from 'expo-updates';
import { Platform } from 'react-native';
import type { AppLanguage } from '@/i18n/language';

export interface AppRuntimeVersionInfo {
  appVersion: string;
  channel: string;
  isOta: boolean;
  updateShortId: string | null;
  createdAtLabel: string | null;
  /** Compact one-line badge text for footers & headers */
  compactBadge: string;
  /** Whether manual checkForUpdateAsync is supported in this runtime */
  canCheckOta: boolean;
}

function formatMonthDayTime(date: Date | null | undefined): string | null {
  if (!date || !(date instanceof Date) || Number.isNaN(date.getTime())) {
    return null;
  }
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  const dd = String(date.getDate()).padStart(2, '0');
  const hh = String(date.getHours()).padStart(2, '0');
  const min = String(date.getMinutes()).padStart(2, '0');
  return `${mm}-${dd} ${hh}:${min}`;
}

export function isPreviewOrDevBuild(): boolean {
  if (__DEV__) return true;
  const channel = (Updates.channel ?? '').toLowerCase();
  if (channel === 'preview' || channel === 'development' || channel === 'dev') {
    return true;
  }
  const androidPkg = Constants.expoConfig?.android?.package ?? '';
  const iosBundle = Constants.expoConfig?.ios?.bundleIdentifier ?? '';
  return (
    androidPkg.endsWith('.preview') ||
    androidPkg.endsWith('.dev') ||
    iosBundle.endsWith('.preview') ||
    iosBundle.endsWith('.dev')
  );
}

export function getAppRuntimeVersionInfo(
  language: AppLanguage = 'zh-CN',
): AppRuntimeVersionInfo {
  const appVersion =
    Constants.expoConfig?.version ||
    '1.4.10';
  const channel = Updates.channel || (__DEV__ ? 'dev' : 'local');
  const isOta = Boolean(Updates.isEnabled && !Updates.isEmbeddedLaunch && Updates.updateId);
  const updateShortId = Updates.updateId ? Updates.updateId.slice(0, 8) : null;
  const createdAtLabel = formatMonthDayTime(Updates.createdAt);
  const canCheckOta = Platform.OS !== 'web' && !__DEV__ && Updates.isEnabled;

  let compactBadge = `v${appVersion}`;
  if (__DEV__) {
    compactBadge = `v${appVersion} · DEV`;
  } else if (isOta && updateShortId) {
    compactBadge = `v${appVersion} · ${channel} · OTA #${updateShortId}${
      createdAtLabel ? ` (${createdAtLabel})` : ''
    }`;
  } else if (Updates.isEnabled) {
    const embeddedLabel = language === 'en' ? 'APK embedded' : 'APK内置';
    compactBadge = `v${appVersion} · ${channel} · ${embeddedLabel}${
      createdAtLabel ? ` (${createdAtLabel})` : ''
    }`;
  }

  return {
    appVersion,
    channel,
    isOta,
    updateShortId,
    createdAtLabel,
    compactBadge,
    canCheckOta,
  };
}

export async function checkHasAvailableOtaUpdate(): Promise<boolean> {
  if (Platform.OS === 'web' || __DEV__ || !Updates.isEnabled) {
    return false;
  }
  try {
    const check = await Updates.checkForUpdateAsync();
    return Boolean(check.isAvailable);
  } catch {
    return false;
  }
}

export async function applyAvailableOtaUpdate(
  isAlreadyPending: boolean,
  language: AppLanguage = 'zh-CN',
): Promise<{
  status: 'UPDATED' | 'UP_TO_DATE';
  message: string;
}> {
  if (isAlreadyPending) {
    await Updates.reloadAsync();
    return {
      status: 'UPDATED',
      message:
        language === 'en'
          ? 'Applying update…'
          : '正在应用新版本...',
    };
  }

  const fetched = await Updates.fetchUpdateAsync();
  if (fetched.isNew) {
    await Updates.reloadAsync();
    return {
      status: 'UPDATED',
      message:
        language === 'en'
          ? 'Update downloaded. Restarting app…'
          : '已下载新版本并正在重启应用...',
    };
  }

  return {
    status: 'UP_TO_DATE',
    message:
      language === 'en'
        ? 'You are already on the latest version.'
        : '当前已是最新版本。',
  };
}

export async function checkAndApplyOtaUpdate(
  language: AppLanguage = 'zh-CN',
): Promise<{
  status: 'UPDATED' | 'UP_TO_DATE' | 'UNSUPPORTED';
  message: string;
}> {
  if (Platform.OS === 'web' || __DEV__ || !Updates.isEnabled) {
    return {
      status: 'UNSUPPORTED',
      message:
        language === 'en'
          ? 'OTA update checks are only available in installed Android/iOS APK builds, not dev or web mode.'
          : '当前为开发/网页模式，仅独立安装的 APK 支持 OTA 热更新检查。',
    };
  }

  const check = await Updates.checkForUpdateAsync();
  if (!check.isAvailable) {
    return {
      status: 'UP_TO_DATE',
      message:
        language === 'en'
          ? 'You are already on the latest OTA update.'
          : '当前已是最新热更新版本，无需更新。',
    };
  }

  const fetched = await Updates.fetchUpdateAsync();
  if (fetched.isNew) {
    await Updates.reloadAsync();
    return {
      status: 'UPDATED',
      message:
        language === 'en'
          ? 'Update downloaded. Restarting app…'
          : '已下载新版本并正在重启应用...',
    };
  }

  return {
    status: 'UP_TO_DATE',
    message:
      language === 'en'
        ? 'You are already on the latest version.'
        : '当前已是最新版本。',
  };
}
