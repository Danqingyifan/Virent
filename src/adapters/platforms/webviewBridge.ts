import { PLATFORM_REGISTRY } from '@/adapters/platforms/registry';
import {
  CapturedCategory,
  CapturedHttpResponse,
  ExplicitCaptureCategory,
  PlatformSyncStep,
  UnifiedRentalOrderDTO,
  UnifiedTradeOrderDTO,
  WalletBalanceDTO,
  WebViewSessionAuth,
  WebViewSyncPlatform,
} from '@/adapters/platforms/types';
import { isStaleRentalSnapshot } from '@/engine/rentalSync';

export type {
  CapturedCategory,
  CapturedHttpResponse,
  ExplicitCaptureCategory,
  PlatformSyncStep,
  WebViewSessionAuth,
  WebViewSyncPlatform,
};

export interface ParsedSyncChunk {
  buyOrders: UnifiedTradeOrderDTO[];
  sellOrders: UnifiedTradeOrderDTO[];
  rentalOrders: UnifiedRentalOrderDTO[];
  wallet: WalletBalanceDTO | null;
}

export interface WebViewDomHint {
  title?: string;
  hasInitialState?: boolean;
  textSample?: string;
}

export const PLATFORM_HOME_URLS: Record<WebViewSyncPlatform, string> = {
  BUFF: PLATFORM_REGISTRY.BUFF.homeUrl,
  UUYP: PLATFORM_REGISTRY.UUYP.homeUrl,
  C5: PLATFORM_REGISTRY.C5.homeUrl,
  ECO: PLATFORM_REGISTRY.ECO.homeUrl,
};

export const PLATFORM_SYNC_STEPS: Record<
  WebViewSyncPlatform,
  readonly PlatformSyncStep[]
> = {
  BUFF: PLATFORM_REGISTRY.BUFF.syncSteps,
  UUYP: PLATFORM_REGISTRY.UUYP.syncSteps,
  C5: PLATFORM_REGISTRY.C5.syncSteps,
  ECO: PLATFORM_REGISTRY.ECO.syncSteps,
};

/**
 * Enforces strict official hostname suffix whitelist to block third-party
 * phishing redirects or arbitrary script execution outside official domains.
 */
export function isAllowedSyncUrl(
  platform: WebViewSyncPlatform,
  url: string,
): boolean {
  if (!url || url === 'about:blank') return true;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return false;
  }
  const host = parsed.hostname.toLowerCase();
  const whitelist = PLATFORM_REGISTRY[platform].whitelistDomains;

  return whitelist.some((domain) => host === domain || host.endsWith(`.${domain}`));
}

/**
 * Strictly READ-ONLY universal XHR/fetch JSON ring-buffer observer.
 * Records the latest 30 JSON API responses on the user's current page without
 * mutating requests or relying on fragile URL keyword guesses.
 */
export function buildPassiveInterceptorScript(
  platform: WebViewSyncPlatform,
): string {
  return `(function(){
    if (window.__CS_INTERCEPTOR_INSTALLED__) return true;
    window.__CS_INTERCEPTOR_INSTALLED__ = true;
    var PLATFORM = '${platform}';
    window.__CS_RECENT_RESPONSES__ = window.__CS_RECENT_RESPONSES__ || [];
    window.__CS_CAPTURED_HEADERS__ = window.__CS_CAPTURED_HEADERS__ || {};

    var post = function(obj){
      try {
        if (window.ReactNativeWebView && window.ReactNativeWebView.postMessage) {
          window.ReactNativeWebView.postMessage(JSON.stringify(obj));
        }
      } catch (e) {}
    };

    var isNoisyUrl = function(url){
      var u = String(url || '').toLowerCase();
      return u.indexOf('aliyuncs.com') >= 0 ||
             u.indexOf('sobot.com') >= 0 ||
             u.indexOf('qiyukf.com') >= 0 ||
             u.indexOf('bdapi.youpin898.com/api/youpin/track') >= 0 ||
             u.indexOf('/api/homepage/pc/commodity/page') >= 0 ||
             u.indexOf('queryonsalecommoditylist') >= 0 ||
             u.indexOf('querytemplatedetail') >= 0 ||
             u.indexOf('sysconfig/agreement') >= 0 ||
             u.indexOf('openapi/getopenapiswitch') >= 0 ||
             u.indexOf('getviewads') >= 0 ||
             u.indexOf('getcommonmenulist') >= 0 ||
             u.indexOf('getsteamgoodstypefilter') >= 0;
    };

    var isSafeReplayHeader = function(name){
      var k = String(name || '').toLowerCase();
      if (!k) return false;
      if (
        k === 'host' ||
        k === 'origin' ||
        k === 'referer' ||
        k === 'cookie' ||
        k === 'content-length' ||
        k === 'user-agent' ||
        k === 'connection' ||
        k === 'accept-encoding' ||
        k.indexOf('sec-') === 0 ||
        k.indexOf('proxy-') === 0
      ) {
        return false;
      }
      return true;
    };

    var captureHeader = function(name, value, targetObj){
      if (!name || !value) return;
      var k = String(name).toLowerCase();
      if (targetObj && isSafeReplayHeader(k)) {
        targetObj[name] = String(value);
      }
      if (
        k === 'authorization' ||
        k === 'uk' ||
        k === 'deviceid' ||
        k === 'deviceuk' ||
        k === 'app-version' ||
        k === 'apptype' ||
        k === 'platform'
      ) {
        window.__CS_CAPTURED_HEADERS__[name] = String(value);
        if (k === 'authorization') window.__CS_CAPTURED_AUTH__ = String(value);
      }
    };

    var pushCaptured = function(url, method, status, text, reqHeaders, reqBody){
      try {
        if (isNoisyUrl(url)) return;
        if (!text || typeof text !== 'string') return;
        if (text.length < 20 || text.length > 1500000) return;
        var first = text.trim()[0];
        if (first !== '{' && first !== '[') return;
        var json = JSON.parse(text);
        if (!json || typeof json !== 'object') return;
        var buf = window.__CS_RECENT_RESPONSES__;
        buf.push({
          url: String(url || ''),
          method: String(method || 'GET').toUpperCase(),
          status: Number(status || 200),
          ts: Date.now(),
          reqHeaders: reqHeaders || {},
          reqBody: typeof reqBody === 'string' && reqBody.length <= 8000 ? reqBody : null,
          payload: json
        });
        if (buf.length > 30) buf.shift();
        var topKeys = Array.isArray(json) ? ['Array(' + json.length + ')'] : Object.keys(json).slice(0, 8);
        post({
          type: 'INTERCEPT_HIT',
          platform: PLATFORM,
          count: buf.length,
          url: String(url || ''),
          method: String(method || 'GET').toUpperCase(),
          status: Number(status || 200),
          topKeys: topKeys
        });
      } catch (e) {}
    };

    var origFetch = window.fetch;
    if (typeof origFetch === 'function') {
      window.__CS_ORIG_FETCH__ = origFetch;
      window.fetch = function(input, init){
        var reqHeaders = {};
        var reqBody = null;
        try {
          var copyHeaders = function(h){
            if (!h) return;
            if (typeof h.forEach === 'function') {
              h.forEach(function(val, key){ captureHeader(key, val, reqHeaders); });
            } else if (typeof h === 'object') {
              Object.keys(h).forEach(function(key){ captureHeader(key, h[key], reqHeaders); });
            }
          };
          if (input && typeof input === 'object' && input.headers) {
            copyHeaders(input.headers);
          }
          if (init && init.headers) {
            copyHeaders(init.headers);
          }
          if (init && typeof init.body === 'string') {
            reqBody = init.body;
          } else if (init && typeof URLSearchParams !== 'undefined' && init.body instanceof URLSearchParams) {
            reqBody = init.body.toString();
          }
        } catch (e) {}
        var url = typeof input === 'string' ? input : (input && input.url ? input.url : '');
        var method = (init && init.method)
          ? init.method
          : (input && typeof input === 'object' && input.method ? input.method : 'GET');
        return origFetch.apply(this, arguments).then(function(res){
          try {
            if (res && res.ok) {
              var st = res.status;
              res.clone().text().then(function(txt){
                pushCaptured(url, method, st, txt, reqHeaders, reqBody);
              }).catch(function(){});
            }
          } catch (e) {}
          return res;
        });
      };
    }

    var origOpen = XMLHttpRequest.prototype.open;
    var origSetHeader = XMLHttpRequest.prototype.setRequestHeader;
    var origSend = XMLHttpRequest.prototype.send;

    XMLHttpRequest.prototype.open = function(method, url){
      this.__csMethod = typeof method === 'string' ? method : 'GET';
      this.__csUrl = typeof url === 'string' ? url : '';
      this.__csHeaders = {};
      return origOpen.apply(this, arguments);
    };
    XMLHttpRequest.prototype.setRequestHeader = function(name, value){
      captureHeader(name, value, this.__csHeaders);
      return origSetHeader.apply(this, arguments);
    };
    XMLHttpRequest.prototype.send = function(body){
      var xhr = this;
      var reqBody = typeof body === 'string'
        ? body
        : (typeof URLSearchParams !== 'undefined' && body instanceof URLSearchParams ? body.toString() : null);
      xhr.addEventListener('load', function(){
        try {
          if (xhr.status >= 200 && xhr.status < 300) {
            var respText = '';
            if (xhr.responseType === '' || xhr.responseType === 'text') {
              respText = xhr.responseText;
            } else if (xhr.responseType === 'json' && xhr.response && typeof xhr.response === 'object') {
              respText = JSON.stringify(xhr.response);
            }
            if (respText) {
              pushCaptured(xhr.__csUrl, xhr.__csMethod, xhr.status, respText, xhr.__csHeaders, reqBody);
            }
          }
        } catch (e) {}
      });
      return origSend.apply(this, arguments);
    };
    true;
  })();`;
}

/**
 * Strictly READ-ONLY generic current-page collector script driven purely by
 * the platform's declarative `PlatformWebViewSpec` in `PLATFORM_REGISTRY`.
 */
export function buildCollectCurrentPageScript(
  platform: WebViewSyncPlatform,
  category: ExplicitCaptureCategory,
  autoPaginate = false,
): string {
  const spec = PLATFORM_REGISTRY[platform];
  const directUrlJson = JSON.stringify(spec.directSameOriginApi?.[category] ?? '');
  const captureAuth = Boolean(spec.captureSessionAuth);

  return `(function(){
    var post = function(obj){
      if (window.ReactNativeWebView && window.ReactNativeWebView.postMessage) {
        window.ReactNativeWebView.postMessage(JSON.stringify(obj));
      }
    };
    var rawBuf = Array.isArray(window.__CS_RECENT_RESPONSES__) ? window.__CS_RECENT_RESPONSES__.slice() : [];
    var buf = rawBuf.map(function(item){
      return {
        url: item.url,
        method: item.method,
        status: item.status,
        ts: item.ts,
        payload: item.payload
      };
    });
    var PLATFORM = ${JSON.stringify(platform)};
    var CAT = ${JSON.stringify(category)};
    var AUTO_PAGINATE = ${autoPaginate ? 'true' : 'false'};
    var DIRECT_URL = ${directUrlJson};
    var CAPTURE_AUTH = ${captureAuth ? 'true' : 'false'};

    async function collect(){
      try {
        if (DIRECT_URL) {
          try {
            var res = await fetch(DIRECT_URL, { credentials: 'include' });
            if (res && res.ok) {
              var json = await res.json();
              if (json && typeof json === 'object') {
                buf.push({ url: DIRECT_URL, ts: Date.now(), payload: json });
              }
            }
          } catch (e) {}
        }
        var sessionAuth = null;
        if (CAPTURE_AUTH) {
          var hdrs = Object.assign({}, window.__CS_CAPTURED_HEADERS__ || {});
          if (!hdrs.Authorization && !hdrs.authorization) {
            try {
              var lsTok = localStorage.getItem('token') || localStorage.getItem('uu_token') || localStorage.getItem('Authorization') || '';
              if (!lsTok) {
                for (var kIdx = 0; kIdx < localStorage.length; kIdx++) {
                  var kName = localStorage.key(kIdx);
                  var kVal = kName ? localStorage.getItem(kName) : '';
                  if (kVal && (kVal.indexOf('eyJ') === 0 || kVal.indexOf('Bearer eyJ') === 0)) {
                    lsTok = kVal;
                    break;
                  }
                }
              }
              if (lsTok) hdrs.Authorization = lsTok.indexOf('Bearer ') === 0 ? lsTok : ('Bearer ' + lsTok);
            } catch (e) {}
          }
          sessionAuth = { headers: hdrs, cookie: document.cookie || '' };
        }
        var domHint = {
          title: document.title || '',
          hasInitialState: Boolean(window.__INITIAL_STATE__ || window.__NUXT__ || window.__NEXT_DATA__),
          textSample: (document.body && document.body.innerText ? document.body.innerText : '').slice(0, 400)
        };
        post({
          type: 'COLLECT_BATCH',
          platform: PLATFORM,
          category: CAT,
          autoPaginate: AUTO_PAGINATE,
          pageUrl: window.location.href || '',
          responses: buf,
          sessionAuth: sessionAuth,
          domHint: domHint
        });
      } catch (err) {
        post({ type: 'SYNC_ERROR', text: '采集当前页失败: ' + String(err) });
      }
    }
    collect();
    true;
  })();`;
}

export function classifyCapturedPayload(
  platform: WebViewSyncPlatform,
  category: CapturedCategory,
  url: string | undefined,
  payload: unknown,
): ParsedSyncChunk {
  const empty: ParsedSyncChunk = {
    buyOrders: [],
    sellOrders: [],
    rentalOrders: [],
    wallet: null,
  };

  const spec = PLATFORM_REGISTRY[platform];
  const lowerUrl = (url ?? '').toLowerCase();
  const detectedCategory =
    category === 'AUTO' ? (spec.detectUrlCategory?.(lowerUrl) ?? null) : category;

  if (detectedCategory && spec.shouldExcludeResponse?.(detectedCategory, url)) {
    return empty;
  }

  if (detectedCategory === 'WALLET') {
    return { ...empty, wallet: spec.parseWallet(payload) };
  }
  if (detectedCategory === 'LEASE') {
    if (!spec.parseLeaseOrders) return empty;
    return { ...empty, rentalOrders: spec.parseLeaseOrders(payload) };
  }
  if (detectedCategory === 'SELL') {
    return { ...empty, sellOrders: spec.parseSellOrders(payload) };
  }
  if (detectedCategory === 'BUY') {
    return { ...empty, buyOrders: spec.parseBuyOrders(payload) };
  }

  // Fallback for category === 'AUTO' when URL gave no hint
  const wallet = spec.parseWallet(payload);
  if (wallet) return { ...empty, wallet };
  if (spec.parseLeaseOrders && !spec.shouldExcludeResponse?.('LEASE', url)) {
    const leases = spec.parseLeaseOrders(payload);
    if (leases.length > 0) return { ...empty, rentalOrders: leases };
  }
  return { ...empty, buyOrders: spec.parseBuyOrders(payload) };
}

/**
 * Applies ONLY the parser for the user's explicitly selected category across
 * all buffered responses from the current WebView page (newest first),
 * eliminating URL-guessing failures and cross-category misclassification.
 */
export function collectFromCapturedResponses(
  platform: WebViewSyncPlatform,
  category: ExplicitCaptureCategory,
  responses: CapturedHttpResponse[],
): { chunk: ParsedSyncChunk; matchedUrls: string[] } {
  const spec = PLATFORM_REGISTRY[platform];
  if (category === 'LEASE' && spec.parseLeaseBatch) {
    const batch = spec.parseLeaseBatch(responses);
    return {
      chunk: {
        buyOrders: [],
        sellOrders: [],
        rentalOrders: batch.rentalOrders,
        wallet: null,
      },
      matchedUrls: batch.matchedUrls,
    };
  }

  const buyMap = new Map<string, UnifiedTradeOrderDTO>();
  const sellMap = new Map<string, UnifiedTradeOrderDTO>();
  const rentalMap = new Map<string, UnifiedRentalOrderDTO>();
  let wallet: WalletBalanceDTO | null = null;
  const matchedUrls: string[] = [];

  // Process newest responses first so the user's current page wins
  for (let i = responses.length - 1; i >= 0; i--) {
    const entry = responses[i];
    if (!entry || entry.payload === undefined || entry.payload === null) continue;
    const parsed = classifyCapturedPayload(platform, category, entry.url, entry.payload);

    let matched = false;
    for (const o of parsed.buyOrders) {
      if (!buyMap.has(o.externalOrderId)) buyMap.set(o.externalOrderId, o);
      matched = true;
    }
    for (const o of parsed.sellOrders) {
      if (!sellMap.has(o.externalOrderId)) sellMap.set(o.externalOrderId, o);
      matched = true;
    }
    for (const r of parsed.rentalOrders) {
      const previous = rentalMap.get(r.externalLeaseId);
      if (!previous || (isStaleRentalSnapshot(previous, r) && !isStaleRentalSnapshot(r, previous))) {
        rentalMap.set(r.externalLeaseId, r);
      }
      matched = true;
    }
    if (parsed.wallet) {
      const fetchedAt = entry.ts ? Math.floor(entry.ts / 1000) : parsed.wallet.fetchedAt;
      if (!wallet || fetchedAt > wallet.fetchedAt) wallet = { ...parsed.wallet, fetchedAt };
      matched = true;
    }

    if (matched && entry.url) {
      matchedUrls.push(entry.url);
    }
  }

  return {
    chunk: {
      buyOrders: Array.from(buyMap.values()),
      sellOrders: Array.from(sellMap.values()),
      rentalOrders: Array.from(rentalMap.values()),
      wallet,
    },
    matchedUrls,
  };
}

function normalizeHost(host: string): string {
  return host.toLowerCase().replace(/^(?:www|m)\./, '');
}

function normalizePath(pathname: string): string {
  const trimmed = pathname.toLowerCase().replace(/\/+$/, '');
  return trimmed || '/';
}

/**
 * Checks whether a WebView's current/loaded URL matches an expected one-tap sync step URL.
 * Prevents stale `onLoadEnd` events from the previous page from prematurely triggering capture.
 */
export function urlsMatchSyncTarget(
  currentUrl: string | undefined | null,
  targetUrl: string,
): boolean {
  if (!currentUrl || !targetUrl) return false;
  try {
    const cur = new URL(currentUrl);
    const tgt = new URL(targetUrl);
    if (normalizeHost(cur.hostname) !== normalizeHost(tgt.hostname)) {
      return false;
    }
    if (normalizePath(cur.pathname) !== normalizePath(tgt.pathname)) {
      return false;
    }
    for (const [k, v] of tgt.searchParams.entries()) {
      if (cur.searchParams.get(k) !== v) {
        return false;
      }
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * Detects whether captured HTTP responses contain a confirmed successful empty order list
 * for the requested platform & category by delegating to `PLATFORM_REGISTRY[platform]`.
 */
export function isConfirmedEmptyOrderResponse(
  platform: WebViewSyncPlatform,
  category: ExplicitCaptureCategory,
  responses: readonly { url?: string; status?: number; payload: unknown }[],
): boolean {
  if (category === 'WALLET') return false;
  const spec = PLATFORM_REGISTRY[platform];
  if (!spec.isConfirmedEmptyResponse) return false;

  return responses.some((r) => {
    if ((r.status ?? 200) !== 200 || !r.payload || typeof r.payload !== 'object') {
      return false;
    }
    const lowUrl = (r.url ?? '').toLowerCase();
    if (!lowUrl) return false;
    return spec.isConfirmedEmptyResponse!(
      category,
      lowUrl,
      r.payload as Record<string, unknown>,
    );
  });
}
