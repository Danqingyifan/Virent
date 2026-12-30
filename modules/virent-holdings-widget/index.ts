export type NativeWidgetThemePreference = 'system' | 'light' | 'dark';

export interface NativeHoldingsWidgetRow {
  id: string;
  title: string;
  subtitle: string;
  valueText: string;
  pnlText: string;
  pnlColor: string;
  pnlTone?: 'up' | 'down' | 'flat';
}

export interface NativeHoldingsWidgetPayload {
  emptyText: string;
  themePreference?: NativeWidgetThemePreference;
  holdings: NativeHoldingsWidgetRow[];
}

interface VirentHoldingsWidgetNativeModule {
  updateHoldingsWidget(payloadJson: string): Promise<boolean> | boolean;
}

function getOptionalNativeModule(): VirentHoldingsWidgetNativeModule | null {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const core = require('expo-modules-core') as {
      requireOptionalNativeModule?: <T>(name: string) => T | null;
    };
    return (
      core.requireOptionalNativeModule?.<VirentHoldingsWidgetNativeModule>(
        'VirentHoldingsWidget',
      ) ?? null
    );
  } catch {
    return null;
  }
}

/**
 * Pushes the latest holdings rows directly to the pure native Android
 * ListView widget off the JS thread. Returns `false` when the native module
 * is absent (web, Vitest, Expo Go, or older APK without the module).
 */
export async function updateNativeHoldingsWidget(
  payload: NativeHoldingsWidgetPayload,
): Promise<boolean> {
  const mod = getOptionalNativeModule();
  if (!mod || typeof mod.updateHoldingsWidget !== 'function') {
    return false;
  }
  try {
    return Boolean(
      await Promise.resolve(mod.updateHoldingsWidget(JSON.stringify(payload))),
    );
  } catch {
    return false;
  }
}
