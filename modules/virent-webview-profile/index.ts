export interface VirentWebViewProfileNativeModule {
  isMultiProfileSupported(): boolean;
  prepareNextProfile(profileName: string | null): boolean;
  getLastBoundProfile(): string;
  deleteProfile(profileName: string): Promise<boolean>;
  listProfiles(): Promise<string[]>;
}

export function getOptionalVirentWebViewProfileModule(): VirentWebViewProfileNativeModule | null {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const core = require('expo-modules-core') as {
      requireOptionalNativeModule?: <T>(name: string) => T | null;
    };
    return core.requireOptionalNativeModule?.<VirentWebViewProfileNativeModule>('VirentWebViewProfile') ?? null;
  } catch {
    return null;
  }
}
