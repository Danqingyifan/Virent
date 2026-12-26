const fs = require('node:fs');
const path = require('node:path');

/**
 * @returns {Record<string, string>}
 */
function loadLocalEnvOverrides() {
  const envPath = path.join(__dirname, '.env.local');
  if (!fs.existsSync(envPath)) {
    return {};
  }

  /** @type {Record<string, string>} */
  const parsed = {};
  const content = fs.readFileSync(envPath, 'utf8');
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eqIndex = line.indexOf('=');
    if (eqIndex <= 0) continue;
    const key = line.slice(0, eqIndex).trim();
    let value = line.slice(eqIndex + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    parsed[key] = value;
  }
  return parsed;
}

/**
 * @param {import('expo/config').ConfigContext} ctx
 * @returns {import('expo/config').ExpoConfig}
 */
module.exports = ({ config }) => {
  const localEnv = loadLocalEnvOverrides();
  const expoOwner = process.env.EXPO_OWNER ?? localEnv.EXPO_OWNER;
  const easProjectId = process.env.EAS_PROJECT_ID ?? localEnv.EAS_PROJECT_ID;
  const updatesUrl =
    process.env.EXPO_UPDATES_URL ??
    localEnv.EXPO_UPDATES_URL ??
    (easProjectId ? `https://u.expo.dev/${easProjectId}` : undefined);

  if (process.env.EAS_BUILD === 'true' && !easProjectId) {
    console.warn(
      '[Virent][app.config.js] EAS_PROJECT_ID is missing during EAS_BUILD — OTA updates.url and extra.eas.projectId will be omitted.',
    );
  }

  const appVariant = process.env.APP_VARIANT ?? 'production';
  const isPreview = appVariant === 'preview';
  const isDev = appVariant === 'development';

  const baseConfig = {
    ...config,
    name: config.name ?? 'Virent',
    slug: config.slug ?? 'cs-investment',
    ...(expoOwner ? { owner: expoOwner } : {}),
    ...(updatesUrl ? { updates: { url: updatesUrl } } : {}),
    extra: {
      ...(config.extra ?? {}),
      ...(easProjectId ? { eas: { projectId: easProjectId } } : {}),
    },
  };

  if (!isPreview && !isDev) {
    return baseConfig;
  }

  const suffix = isDev ? 'dev' : 'preview';
  const nameSuffix = isDev ? ' Dev' : ' Preview';

  return {
    ...baseConfig,
    name: `${baseConfig.name}${nameSuffix}`,
    scheme: `${baseConfig.scheme ?? 'csinvestment'}-${suffix}`,
    ios: {
      ...(baseConfig.ios ?? {}),
      bundleIdentifier: `${baseConfig.ios?.bundleIdentifier ?? 'com.csinvestment.app'}.${suffix}`,
    },
    android: {
      ...(baseConfig.android ?? {}),
      package: `${baseConfig.android?.package ?? 'com.csinvestment.app'}.${suffix}`,
    },
  };
};
