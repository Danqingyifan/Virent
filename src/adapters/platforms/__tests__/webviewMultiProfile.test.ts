import { beforeEach, describe, expect, it } from 'vitest';
import { getWebViewProfileName } from '@/adapters/platforms/webviewProfile';
import { resetDatabaseInitFlagForTests } from '@/db/client';
import {
  loadAppSetting,
  loadFullPortfolioState,
  saveAppSetting,
  saveSteamAccounts,
} from '@/db/repositories/portfolioRepo';
import { clearAllPortfolioData, ensureBasePlatformAccounts } from '@/db/seed';
import { __resetTestMemoryDatabase } from '@/db/__tests__/mockExpoSqlite';
import { primarySyncAccountId } from '@/engine/orderSyncIdentity';
import {
  addPlatformSubAccount,
  loadPlatformSubAccounts,
  recoverOrphanedWebViewProfiles,
  removePlatformSubAccount,
  renamePlatformSubAccount,
  updateSubAccountWalletAndRollup,
} from '@/engine/platformSubAccounts';

// eslint-disable-next-line @typescript-eslint/no-require-imports
const fs = require('node:fs') as {
  readFileSync: (filePath: string, encoding: 'utf8') => string;
};
// eslint-disable-next-line @typescript-eslint/no-require-imports
const path = require('node:path') as {
  resolve: (...segments: string[]) => string;
  join: (...segments: string[]) => string;
};
// eslint-disable-next-line @typescript-eslint/no-require-imports
const withWebViewMultiProfile = require('../../../../plugins/withWebViewMultiProfile.js') as {
  PATCH_MARKER: string;
  patchRncWebViewJava: (src: string) => string;
  patchRncWebViewClientJava: (src: string) => string;
  patchRncWebViewManagerImplKt: (src: string) => string;
};

describe('WebView multi-profile naming', () => {
  it('maps primary and missing accounts to empty string (Default profile)', () => {
    expect(getWebViewProfileName('C5')).toBe('');
    expect(getWebViewProfileName('C5', '')).toBe('');
    expect(getWebViewProfileName('C5', '   ')).toBe('');
    expect(getWebViewProfileName('C5', primarySyncAccountId('C5'))).toBe('');
    expect(getWebViewProfileName('BUFF', primarySyncAccountId('BUFF'))).toBe('');
  });

  it('maps additional accounts to unique sanitized persistent profile names', () => {
    const a = getWebViewProfileName('C5', 'acct-c5-aaa111');
    const b = getWebViewProfileName('C5', 'acct-c5-bbb222');
    const special = getWebViewProfileName('UUYP', 'acct:uuyp/123 test');
    expect(a).toBe('virent_acct-c5-aaa111');
    expect(b).toBe('virent_acct-c5-bbb222');
    expect(a).not.toBe(b);
    expect(special).toBe('virent_acct_uuyp_123_test');
  });
});

describe('withWebViewMultiProfile config plugin transforms', () => {
  const webviewSrcDir = path.resolve(
    process.cwd(),
    'node_modules/react-native-webview/android/src/main/java/com/reactnativecommunity/webview',
  );

  it('patches real react-native-webview RNCWebView.java idempotently', () => {
    const raw = fs.readFileSync(path.join(webviewSrcDir, 'RNCWebView.java'), 'utf8');
    const once = withWebViewMultiProfile.patchRncWebViewJava(raw);
    expect(once).toContain(withWebViewMultiProfile.PATCH_MARKER);
    expect(once).toContain('import androidx.webkit.ProfileStore;');
    expect(once).toContain('ProfileStore.getInstance().getOrCreateProfile(virentProfile);');
    expect(once).toContain('WebViewCompat.setProfile(this, virentProfile);');
    expect(withWebViewMultiProfile.patchRncWebViewJava(once)).toBe(once);
  });

  it('patches real react-native-webview RNCWebViewClient.java idempotently', () => {
    const raw = fs.readFileSync(path.join(webviewSrcDir, 'RNCWebViewClient.java'), 'utf8');
    const once = withWebViewMultiProfile.patchRncWebViewClientJava(raw);
    expect(once).toContain(withWebViewMultiProfile.PATCH_MARKER);
    expect(once).toContain('import androidx.webkit.WebViewCompat;');
    expect(once).toContain('import androidx.webkit.WebViewFeature;');
    expect(once).toContain('WebViewCompat.getProfile(webView).getCookieManager()');
    expect(withWebViewMultiProfile.patchRncWebViewClientJava(once)).toBe(once);
  });

  it('patches real react-native-webview RNCWebViewManagerImpl.kt idempotently', () => {
    const raw = fs.readFileSync(path.join(webviewSrcDir, 'RNCWebViewManagerImpl.kt'), 'utf8');
    const once = withWebViewMultiProfile.patchRncWebViewManagerImplKt(raw);
    expect(once).toContain(withWebViewMultiProfile.PATCH_MARKER);
    expect(once).toContain('androidx.webkit.WebViewCompat.getProfile(webView).cookieManager');
    expect(once).toContain('androidx.webkit.WebViewCompat.getProfile(view).cookieManager');
    expect(withWebViewMultiProfile.patchRncWebViewManagerImplKt(once)).toBe(once);
  });

  it('throws descriptive errors when source anchors are missing', () => {
    expect(() => withWebViewMultiProfile.patchRncWebViewJava('class Empty {}')).toThrow();
    expect(() => withWebViewMultiProfile.patchRncWebViewClientJava('class Empty {}')).toThrow();
    expect(() => withWebViewMultiProfile.patchRncWebViewManagerImplKt('class Empty {}')).toThrow();
  });
});

describe('peer-level platform accounts lifecycle', () => {
  beforeEach(() => {
    __resetTestMemoryDatabase();
    resetDatabaseInitFlagForTests();
    ensureBasePlatformAccounts();
  });

  it('starts empty on a fresh DB and supports peer add, rename, wallet rollup, and deleting the last account', () => {
    expect(loadPlatformSubAccounts()).toEqual([]);

    const first = addPlatformSubAccount('C5', '账号 1');
    expect(first.platform).toBe('C5');
    expect(first.label).toBe('账号 1');

    // Rename the first peer account
    const renamedFirst = renamePlatformSubAccount(first.id, '  尾号1111  ');
    expect(renamedFirst.label).toBe('尾号1111');
    expect(() => renamePlatformSubAccount(first.id, '   ')).toThrow();

    // Add a second peer account (always non-incognito)
    const second = addPlatformSubAccount('C5', '尾号2222', true);
    expect(second.useIncognito).toBe(false);
    expect(second.id).toMatch(/^acct-c5-/);

    // Update both wallets and verify aggregate platform balance rollup
    updateSubAccountWalletAndRollup({
      subAccountId: first.id,
      availableBalanceCents: 12000,
      pendingRentCents: 300,
      frozenBalanceCents: 0,
    });
    updateSubAccountWalletAndRollup({
      subAccountId: second.id,
      availableBalanceCents: 8000,
      pendingRentCents: 200,
      frozenBalanceCents: 500,
    });
    const beforeRemove = loadFullPortfolioState().accounts.find((a) => a.platform === 'C5');
    expect(beforeRemove?.availableBalanceCents).toBe(20000);
    expect(beforeRemove?.pendingRentCents).toBe(500);
    expect(beforeRemove?.frozenBalanceCents).toBe(500);

    // Remove first account
    const removed = removePlatformSubAccount(first.id);
    expect(removed?.id).toBe(first.id);
    expect(loadPlatformSubAccounts().filter((a) => a.platform === 'C5')).toHaveLength(1);
    const afterFirstRemove = loadFullPortfolioState().accounts.find((a) => a.platform === 'C5');
    expect(afterFirstRemove?.availableBalanceCents).toBe(8000);
    expect(afterFirstRemove?.pendingRentCents).toBe(200);
    expect(afterFirstRemove?.frozenBalanceCents).toBe(500);

    // Removing the last remaining account is now allowed and rolls balance back to 0
    removePlatformSubAccount(second.id);
    expect(loadPlatformSubAccounts().filter((a) => a.platform === 'C5')).toHaveLength(0);
    const afterLastRemove = loadFullPortfolioState().accounts.find((a) => a.platform === 'C5');
    expect(afterLastRemove?.availableBalanceCents).toBe(0);
    expect(afterLastRemove?.pendingRentCents).toBe(0);
    expect(afterLastRemove?.frozenBalanceCents).toBe(0);
  });

  it('preserves platform web accounts and Steam accounts when clearing the ledger while wiping balances and ledger metadata', () => {
    const c5Primary = addPlatformSubAccount('C5', 'C5 主号');
    const c5Second = addPlatformSubAccount('C5', '小号2');
    updateSubAccountWalletAndRollup({
      subAccountId: c5Second.id,
      availableBalanceCents: 18500,
      pendingRentCents: 600,
      frozenBalanceCents: 100,
      syncedAt: 1766000000,
      fetchedAt: 1766000000,
    });
    const uuypPrimary = addPlatformSubAccount('UUYP', '悠悠主号备注');

    saveSteamAccounts([
      {
        steamId64: '76561198000000001',
        label: '主力库',
        lastSyncedAt: 1766000000,
        lastScannedCount: 42,
      },
    ]);
    saveAppSetting('fee_locked_trade_ids', JSON.stringify(['ord-1']));
    saveAppSetting('deleted_asset_snapshots_json', JSON.stringify({ 'asset:x': {} }));

    clearAllPortfolioData(1766000500);

    const afterSubs = loadPlatformSubAccounts();
    const afterC5 = afterSubs.filter((a) => a.platform === 'C5');
    expect(afterC5).toHaveLength(2);
    expect(afterC5.find((a) => a.id === c5Primary.id)?.label).toBe('C5 主号');
    expect(afterC5.find((a) => a.id === c5Second.id)).toEqual({
      id: c5Second.id,
      platform: 'C5',
      label: '小号2',
      useIncognito: false,
      availableBalanceCents: 0,
      pendingRentCents: 0,
      frozenBalanceCents: 0,
      lastSyncedAt: null,
    });
    expect(afterSubs.find((a) => a.id === uuypPrimary.id)?.label).toBe('悠悠主号备注');

    const state = loadFullPortfolioState();
    expect(state.steamAccounts).toEqual([
      {
        steamId64: '76561198000000001',
        label: '主力库',
        lastSyncedAt: null,
        lastScannedCount: 0,
      },
    ]);
    expect(loadAppSetting('fee_locked_trade_ids')).toBeNull();
    expect(loadAppSetting('deleted_asset_snapshots_json')).toBeNull();
  });

  it('re-links orphaned native Android WebView profiles idempotently without duplicating existing accounts', () => {
    const firstPass = recoverOrphanedWebViewProfiles([
      'Default',
      'virent_acct-c5-abc123',
      'virent_acct-uuyp-xyz789',
      'virent_ignored-random',
    ]);
    const c5After = firstPass.filter((a) => a.platform === 'C5');
    const uuypAfter = firstPass.filter((a) => a.platform === 'UUYP');
    expect(c5After.map((a) => a.id)).toContain('acct-c5-abc123');
    expect(c5After.find((a) => a.id === 'acct-c5-abc123')?.label).toBe('账号 1');
    expect(uuypAfter.map((a) => a.id)).toContain('acct-uuyp-xyz789');
    expect(uuypAfter.find((a) => a.id === 'acct-uuyp-xyz789')?.label).toBe('账号 1');

    // Calling again is a strict no-op (no duplicate entries)
    const secondPass = recoverOrphanedWebViewProfiles([
      'Default',
      'virent_acct-c5-abc123',
      'virent_acct-uuyp-xyz789',
    ]);
    expect(secondPass.length).toBe(firstPass.length);
  });
});
