export interface NativeHoldingsWidgetRow {
  id: string;
  title: string;
  subtitle: string;
  valueText: string;
  pnlText: string;
  pnlColor: string;
}

export interface NativeHoldingsWidgetPayload {
  emptyText: string;
  holdings: NativeHoldingsWidgetRow[];
}

interface VirentHoldingsWidgetNativeModule {
  updateHoldingsWidget(payloadJson: string): boolean;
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
 * Pushes the latest 1M holdings rows directly to the pure native Android
 * ListView widget. Returns `false` when the native module is absent (web,
 * Vitest, Expo Go, or older APK without the module).
 */
export function updateNativeHoldingsWidget(
  payload: NativeHoldingsWidgetPayload,
): boolean {
  const mod = getOptionalNativeModule();
  if (!mod || typeof mod.updateHoldingsWidget !== 'function') {
    return false;
  }
  try {
    return Boolean(mod.updateHoldingsWidget(JSON.stringify(payload)));
  } catch {
    return false;
  }
}
