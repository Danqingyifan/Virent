import { logDiag } from '@/utils/diagLogger';

export type VaultSecretKey =
  | 'cred_steamdt_api_key'
  | 'cred_csqaq_api_token'
  | 'cred_steam_id64'
  | 'cred_vlm_api_key';

const memoryFallback = new Map<string, string>();

function isWebBrowser(): boolean {
  return typeof window !== 'undefined' && typeof document !== 'undefined';
}

function isNodeTestRuntime(): boolean {
  return (
    typeof process !== 'undefined' &&
    typeof process.versions?.node === 'string' &&
    !isWebBrowser()
  );
}

function getNativeSecureStore(): typeof import('expo-secure-store') {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  return require('expo-secure-store') as typeof import('expo-secure-store');
}

/**
 * Hardware-backed credential vault (Android Keystore / iOS Keychain).
 * Sensitive keys/tokens never touch plain SQLite tables or exported backups.
 */
export async function saveVaultSecret(
  key: VaultSecretKey,
  value: string,
): Promise<void> {
  const trimmed = value.trim();
  if (!trimmed) {
    await deleteVaultSecret(key);
    return;
  }
  if (isWebBrowser() || isNodeTestRuntime()) {
    memoryFallback.set(key, trimmed);
    return;
  }
  const SecureStore = getNativeSecureStore();
  try {
    await SecureStore.setItemAsync(key, trimmed, {
      keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
    });
  } catch (err) {
    logDiag(
      'ERROR',
      'SYSTEM',
      `安全密钥写入失败 (${key}): ${err instanceof Error ? err.message : String(err)}`,
    );
    throw err;
  }
}

export async function getVaultSecret(
  key: VaultSecretKey,
): Promise<string | null> {
  if (isWebBrowser() || isNodeTestRuntime()) {
    return memoryFallback.get(key) ?? null;
  }
  const SecureStore = getNativeSecureStore();
  try {
    return await SecureStore.getItemAsync(key);
  } catch (err) {
    logDiag(
      'WARN',
      'SYSTEM',
      `安全密钥读取异常 (${key})，已降级为空: ${err instanceof Error ? err.message : String(err)}`,
    );
    return null;
  }
}

async function deleteVaultSecret(key: VaultSecretKey): Promise<void> {
  if (isWebBrowser() || isNodeTestRuntime()) {
    memoryFallback.delete(key);
    return;
  }
  const SecureStore = getNativeSecureStore();
  try {
    await SecureStore.deleteItemAsync(key);
  } catch (err) {
    logDiag(
      'WARN',
      'SYSTEM',
      `安全密钥删除异常 (${key}): ${err instanceof Error ? err.message : String(err)}`,
    );
  }
}
