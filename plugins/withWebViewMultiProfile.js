const fs = require('fs');
const path = require('path');
const { withDangerousMod } = require('expo/config-plugins');

const PATCH_MARKER = '// VIRENT_MULTI_PROFILE_PATCH';

function detectEol(src) {
  return src.includes('\r\n') ? '\r\n' : '\n';
}

function patchRncWebViewJava(src) {
  if (typeof src !== 'string') {
    throw new Error('patchRncWebViewJava: expected string source');
  }
  if (src.includes(PATCH_MARKER)) {
    return src;
  }

  const eol = detectEol(src);
  const importAnchor = 'import androidx.webkit.WebViewFeature;';
  if (!src.includes(importAnchor)) {
    throw new Error('patchRncWebViewJava: missing import anchor androidx.webkit.WebViewFeature');
  }

  let out = src;
  if (!out.includes('import androidx.webkit.ProfileStore;')) {
    out = out.replace(
      importAnchor,
      `${importAnchor}${eol}import androidx.webkit.ProfileStore;`,
    );
  }

  const ctorRegex = /public RNCWebView\(ThemedReactContext reactContext\)\s*\{\r?\n([ \t]*)super\(reactContext\);/;
  if (!ctorRegex.test(out)) {
    throw new Error('patchRncWebViewJava: missing constructor super(reactContext) anchor');
  }

  out = out.replace(ctorRegex, (match, indent) => {
    const snippet = [
      `${indent}${PATCH_MARKER}`,
      `${indent}String virentProfile = System.getProperty("virent.webview.pendingProfile", "");`,
      `${indent}System.setProperty("virent.webview.pendingProfile", "");`,
      `${indent}if (virentProfile != null && !virentProfile.isEmpty() && WebViewFeature.isFeatureSupported(WebViewFeature.MULTI_PROFILE)) {`,
      `${indent}    try {`,
      `${indent}        ProfileStore.getInstance().getOrCreateProfile(virentProfile);`,
      `${indent}        WebViewCompat.setProfile(this, virentProfile);`,
      `${indent}        System.setProperty("virent.webview.lastBoundProfile", virentProfile);`,
      `${indent}        System.setProperty("virent.webview.lastBindError", "");`,
      `${indent}    } catch (Throwable err) {`,
      `${indent}        System.setProperty("virent.webview.lastBoundProfile", "Default");`,
      `${indent}        System.setProperty("virent.webview.lastBindError", String.valueOf(err));`,
      `${indent}    }`,
      `${indent}} else {`,
      `${indent}    System.setProperty("virent.webview.lastBoundProfile", "Default");`,
      `${indent}    System.setProperty("virent.webview.lastBindError", "");`,
      `${indent}}`,
    ].join(eol);
    return `${match}${eol}${snippet}`;
  });

  return out;
}

function patchRncWebViewClientJava(src) {
  if (typeof src !== 'string') {
    throw new Error('patchRncWebViewClientJava: expected string source');
  }
  if (src.includes(PATCH_MARKER)) {
    return src;
  }

  const eol = detectEol(src);
  const importAnchor = 'import android.webkit.CookieManager;';
  if (!src.includes(importAnchor)) {
    throw new Error('patchRncWebViewClientJava: missing import anchor android.webkit.CookieManager');
  }

  let out = src;
  const extraImports = [];
  if (!out.includes('import androidx.webkit.WebViewCompat;')) {
    extraImports.push('import androidx.webkit.WebViewCompat;');
  }
  if (!out.includes('import androidx.webkit.WebViewFeature;')) {
    extraImports.push('import androidx.webkit.WebViewFeature;');
  }
  if (extraImports.length > 0) {
    out = out.replace(importAnchor, `${importAnchor}${eol}${extraImports.join(eol)}`);
  }

  const cookieFlushRegex =
    /([ \t]*)String cookies = CookieManager\.getInstance\(\)\.getCookie\(url\);\r?\n[ \t]*if \(cookies != null\) \{\r?\n[ \t]*CookieManager\.getInstance\(\)\.flush\(\);\r?\n[ \t]*\}/;
  if (!cookieFlushRegex.test(out)) {
    throw new Error('patchRncWebViewClientJava: missing CookieManager flush anchor');
  }

  out = out.replace(cookieFlushRegex, (_match, indent) =>
    [
      `${indent}${PATCH_MARKER}`,
      `${indent}CookieManager activeCookieManager = CookieManager.getInstance();`,
      `${indent}if (WebViewFeature.isFeatureSupported(WebViewFeature.MULTI_PROFILE)) {`,
      `${indent}    try {`,
      `${indent}        activeCookieManager = WebViewCompat.getProfile(webView).getCookieManager();`,
      `${indent}    } catch (Throwable ignored) {}`,
      `${indent}}`,
      `${indent}String cookies = activeCookieManager.getCookie(url);`,
      `${indent}if (cookies != null) {`,
      `${indent}    activeCookieManager.flush();`,
      `${indent}}`,
    ].join(eol),
  );

  return out;
}

function patchRncWebViewManagerImplKt(src) {
  if (typeof src !== 'string') {
    throw new Error('patchRncWebViewManagerImplKt: expected string source');
  }
  if (src.includes(PATCH_MARKER)) {
    return src;
  }

  const eol = detectEol(src);
  const downloadCookieRegex = /([ \t]*)val cookie = CookieManager\.getInstance\(\)\.getCookie\(baseUrl\)/;
  if (!downloadCookieRegex.test(src)) {
    throw new Error('patchRncWebViewManagerImplKt: missing DownloadListener CookieManager anchor');
  }

  const thirdPartyCookieRegex =
    /([ \t]*)CookieManager\.getInstance\(\)\.setAcceptThirdPartyCookies\(view, enabled\)/;
  if (!thirdPartyCookieRegex.test(src)) {
    throw new Error('patchRncWebViewManagerImplKt: missing setAcceptThirdPartyCookies anchor');
  }

  const incognitoCookieRegex =
    /([ \t]*)CookieManager\.getInstance\(\)\.removeAllCookies\(null\);?/;

  let out = src.replace(downloadCookieRegex, (_match, indent) =>
    [
      `${indent}${PATCH_MARKER}`,
      `${indent}val activeCookieManager = if (WebViewFeature.isFeatureSupported(WebViewFeature.MULTI_PROFILE)) {`,
      `${indent}    try { androidx.webkit.WebViewCompat.getProfile(webView).cookieManager } catch (_: Throwable) { CookieManager.getInstance() }`,
      `${indent}} else {`,
      `${indent}    CookieManager.getInstance()`,
      `${indent}}`,
      `${indent}val cookie = activeCookieManager.getCookie(baseUrl)`,
    ].join(eol),
  );

  out = out.replace(thirdPartyCookieRegex, (_match, indent) =>
    [
      `${indent}${PATCH_MARKER}`,
      `${indent}val activeCookieManager = if (WebViewFeature.isFeatureSupported(WebViewFeature.MULTI_PROFILE)) {`,
      `${indent}    try { androidx.webkit.WebViewCompat.getProfile(view).cookieManager } catch (_: Throwable) { CookieManager.getInstance() }`,
      `${indent}} else {`,
      `${indent}    CookieManager.getInstance()`,
      `${indent}}`,
      `${indent}activeCookieManager.setAcceptThirdPartyCookies(view, enabled)`,
    ].join(eol),
  );

  if (incognitoCookieRegex.test(out)) {
    out = out.replace(incognitoCookieRegex, (_match, indent) =>
      [
        `${indent}${PATCH_MARKER}`,
        `${indent}val activeCookieManager = if (WebViewFeature.isFeatureSupported(WebViewFeature.MULTI_PROFILE)) {`,
        `${indent}    try { androidx.webkit.WebViewCompat.getProfile(view).cookieManager } catch (_: Throwable) { CookieManager.getInstance() }`,
        `${indent}} else {`,
        `${indent}    CookieManager.getInstance()`,
        `${indent}}`,
        `${indent}activeCookieManager.removeAllCookies(null)`,
      ].join(eol),
    );
  }

  return out;
}

function patchFile(filePath, transformFn) {
  if (!fs.existsSync(filePath)) {
    throw new Error(`withWebViewMultiProfile: target file not found: ${filePath}`);
  }
  const original = fs.readFileSync(filePath, 'utf8');
  const updated = transformFn(original);
  if (updated !== original) {
    fs.writeFileSync(filePath, updated, 'utf8');
  }
}

function withWebViewMultiProfile(config) {
  return withDangerousMod(config, [
    'android',
    async (modConfig) => {
      const projectRoot = modConfig.modRequest.projectRoot;
      const webviewDir = path.join(
        projectRoot,
        'node_modules',
        'react-native-webview',
        'android',
        'src',
        'main',
        'java',
        'com',
        'reactnativecommunity',
        'webview',
      );
      patchFile(path.join(webviewDir, 'RNCWebView.java'), patchRncWebViewJava);
      patchFile(path.join(webviewDir, 'RNCWebViewClient.java'), patchRncWebViewClientJava);
      patchFile(path.join(webviewDir, 'RNCWebViewManagerImpl.kt'), patchRncWebViewManagerImplKt);
      return modConfig;
    },
  ]);
}

withWebViewMultiProfile.PATCH_MARKER = PATCH_MARKER;
withWebViewMultiProfile.patchRncWebViewJava = patchRncWebViewJava;
withWebViewMultiProfile.patchRncWebViewClientJava = patchRncWebViewClientJava;
withWebViewMultiProfile.patchRncWebViewManagerImplKt = patchRncWebViewManagerImplKt;

module.exports = withWebViewMultiProfile;
