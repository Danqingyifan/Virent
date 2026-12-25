import { primarySyncAccountId } from '@/engine/orderSyncIdentity';
import type { TradingPlatformCode } from '@/types/domain';
import type { VirentWebViewProfileNativeModule } from '../../../modules/virent-webview-profile';

/**
 * Maps a platform account ID to its Android WebView persistent profile name.
 * The original/legacy primary account maps to "" (Android's Default profile)
 * so existing logged-in sessions remain intact without forcing re-login.
 */
export function getWebViewProfileName(
  platform: TradingPlatformCode,
  accountId?: string | null,
): string {
  const clean = accountId?.trim();
  if (!clean || clean === primarySyncAccountId(platform)) {
    return '';
  }
  return `virent_${clean.replace(/[^a-zA-Z0-9_-]/g, '_')}`;
}

function getVirentWebViewProfileModule(): VirentWebViewProfileNativeModule | null {
  try {
    // Lazy require keeps this module safe in Node/Vitest, Expo Web, and Expo Go.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const rn = require('react-native') as { Platform?: { OS?: string } };
    if (rn.Platform?.OS !== 'android') {
      return null;
    }
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const core = require('expo-modules-core') as {
      requireOptionalNativeModule?: <T>(name: string) => T | null;
    };
    return (
      core.requireOptionalNativeModule?.<VirentWebViewProfileNativeModule>(
        'VirentWebViewProfile',
      ) ?? null
    );
  } catch {
    return null;
  }
}

export function isWebViewMultiProfileSupported(): boolean {
  const mod = getVirentWebViewProfileModule();
  if (!mod) return false;
  try {
    return Boolean(mod.isMultiProfileSupported());
  } catch {
    return false;
  }
}

export function prepareNextWebViewProfile(profileName: string): boolean {
  const mod = getVirentWebViewProfileModule();
  if (!mod) return false;
  try {
    return Boolean(mod.prepareNextProfile(profileName.trim()));
  } catch {
    return false;
  }
}

export function clearPendingWebViewProfileIfMatches(profileName: string): boolean {
  const mod = getVirentWebViewProfileModule();
  if (!mod) return false;
  try {
    if (typeof mod.clearPendingProfileIfMatches === 'function') {
      return Boolean(mod.clearPendingProfileIfMatches(profileName.trim()));
    }
    return false;
  } catch {
    return false;
  }
}

export function getLastBoundWebViewProfile(): string {
  const mod = getVirentWebViewProfileModule();
  if (!mod) return 'Default';
  try {
    return mod.getLastBoundProfile() || 'Default';
  } catch {
    return 'Default';
  }
}

export function getLastWebViewProfileBindError(): string {
  const mod = getVirentWebViewProfileModule();
  if (!mod || typeof mod.getLastBindError !== 'function') return '';
  try {
    return mod.getLastBindError() || '';
  } catch {
    return '';
  }
}

export async function deleteWebViewProfile(profileName: string): Promise<boolean> {
  const clean = profileName.trim();
  if (!clean) return false;
  const mod = getVirentWebViewProfileModule();
  if (!mod) return false;
  try {
    return Boolean(await mod.deleteProfile(clean));
  } catch {
    return false;
  }
}

export async function listWebViewProfiles(): Promise<string[]> {
  const mod = getVirentWebViewProfileModule();
  if (!mod) return [];
  try {
    const result = await mod.listProfiles();
    return Array.isArray(result) ? result : [];
  } catch {
    return [];
  }
}
