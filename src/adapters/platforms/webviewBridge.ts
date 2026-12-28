import {
  EcoPreviewAssetTrait,
  extractEcoPreviewAssetMap,
  parseEcoLeaseOrders,
} from '@/adapters/platforms/eco';
import { PLATFORM_REGISTRY } from '@/adapters/platforms/registry';
import {
  UnifiedRentalOrderDTO,
  UnifiedTradeOrderDTO,
  WalletBalanceDTO,
} from '@/adapters/platforms/types';
import { TradingPlatformCode } from '@/types/domain';
import { isStaleRentalSnapshot } from '@/engine/rentalSync';

export type WebViewSyncPlatform = TradingPlatformCode;

export type CapturedCategory = 'BUY' | 'SELL' | 'LEASE' | 'WALLET' | 'AUTO';
export type ExplicitCaptureCategory = Exclude<CapturedCategory, 'AUTO'>;

export interface ParsedSyncChunk {
  buyOrders: UnifiedTradeOrderDTO[];
  sellOrders: UnifiedTradeOrderDTO[];
  rentalOrders: UnifiedRentalOrderDTO[];
  wallet: WalletBalanceDTO | null;
}

export interface CapturedHttpResponse {
  url?: string;
  method?: string;
  status?: number;
  ts?: number;
  payload: unknown;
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

export interface PlatformSyncStep {
  category: ExplicitCaptureCategory;
  url: string;
  autoPaginate: boolean;
}

export const PLATFORM_SYNC_STEPS: Record<
  WebViewSyncPlatform,
  readonly PlatformSyncStep[]
> = {
  BUFF: [
    {
      category: 'BUY',
      url: 'https://buff.163.com/market/buy_order/history?game=csgo',
      autoPaginate: true,
    },
    {
      category: 'SELL',
      url: 'https://buff.163.com/market/sell_order/history?game=csgo',
      autoPaginate: true,
    },
    {
      category: 'WALLET',
      url: 'https://buff.163.com/user-center/asset/withdraw/',
      autoPaginate: false,
    },
  ],
  UUYP: [
    { category: 'BUY', url: 'https://www.youpin898.com/', autoPaginate: true },
    { category: 'SELL', url: 'https://www.youpin898.com/', autoPaginate: true },
    { category: 'LEASE', url: 'https://www.youpin898.com/', autoPaginate: true },
    {
      category: 'WALLET',
      url: 'https://www.youpin898.com/mine?menu=wallet',
      autoPaginate: false,
    },
  ],
  C5: [
    {
      category: 'BUY',
      url: 'https://www.c5game.com/user/order/buy',
      autoPaginate: true,
    },
    {
      category: 'SELL',
      url: 'https://www.c5game.com/user/sell?actag=2',
      autoPaginate: true,
    },
    {
      category: 'LEASE',
      url: 'https://www.c5game.com/user/rent?actag=2',
      autoPaginate: true,
    },
    {
      category: 'WALLET',
      url: 'https://www.c5game.com/user/user/',
      autoPaginate: false,
    },
  ],
  ECO: [
    {
      category: 'BUY',
      url: 'https://www.ecosteam.cn/html/person/buyorder.html',
      autoPaginate: true,
    },
    {
      category: 'SELL',
      url: 'https://www.ecosteam.cn/html/person/sellorder.html',
      autoPaginate: true,
    },
    {
      category: 'LEASE',
      url: 'https://www.ecosteam.cn/html/person/rentrecordlist.html',
      autoPaginate: true,
    },
    {
      category: 'WALLET',
      url: 'https://www.ecosteam.cn/html/person/person.html',
      autoPaginate: false,
    },
  ],
};

const isC5LesseeUrl = (rawUrl?: string): boolean => {
  if (!rawUrl) return false;
  const low = rawUrl.toLowerCase();
  return (
    /[?&]renttype=1(?:&|$)/i.test(low) ||
    low.includes('/rent/lessee/settle')
  );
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
 * Records the latest 25 JSON API responses on the user's current page without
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
 * Strictly READ-ONLY current-page collector script.
 * Sends the buffered JSON responses from the user's current page to React Native
 * tagged with the user's explicit category (BUY / SELL / LEASE / WALLET).
 */
export function buildCollectCurrentPageScript(
  platform: WebViewSyncPlatform,
  category: ExplicitCaptureCategory,
  autoPaginate = false,
): string {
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
    var PLATFORM = '${platform}';
    var CAT = '${category}';
    var AUTO_PAGINATE = ${autoPaginate ? 'true' : 'false'};

    async function collect(){
      try {
        if (PLATFORM === 'BUFF') {
          var apiMap = {
            BUY: '/api/market/buy_order/history?game=csgo&page_size=20&page_num=1',
            SELL: '/api/market/sell_order/history?game=csgo&page_size=20&page_num=1',
            WALLET: '/api/asset/get_brief_asset'
          };
          var directUrl = apiMap[CAT];
          if (directUrl) {
            try {
              var res = await fetch(directUrl, { credentials: 'include' });
              if (res && res.ok) {
                var json = await res.json();
                if (json && typeof json === 'object') {
                  buf.push({ url: directUrl, ts: Date.now(), payload: json });
                }
              }
            } catch (e) {}
          }
        }
        var uuypAuth = null;
        if (PLATFORM === 'UUYP') {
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
          uuypAuth = { headers: hdrs, cookie: document.cookie || '' };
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
          uuypAuth: uuypAuth,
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
  const isWalletUrl =
    platform === 'BUFF'
      ? lowerUrl.includes('get_brief_asset') || lowerUrl.includes('user/info')
      : platform === 'UUYP'
        ? lowerUrl.includes('wallet') || lowerUrl.includes('getuserinfo')
        : lowerUrl.includes('wallet') || lowerUrl.includes('balance');
  const isBuyUrl =
    platform === 'BUFF'
      ? lowerUrl.includes('buy_order')
      : platform === 'UUYP'
        ? lowerUrl.includes('buy') || lowerUrl.includes('purchase')
        : lowerUrl.includes('buy');
  const isSellUrl =
    platform === 'BUFF'
      ? lowerUrl.includes('sell_order')
      : lowerUrl.includes('sell');
  const isLeaseUrl = lowerUrl.includes('lease') || lowerUrl.includes('rent');

  if (category === 'WALLET' || (category === 'AUTO' && isWalletUrl)) {
    return { ...empty, wallet: spec.parseWallet(payload) };
  }
  if (category === 'LEASE' || (category === 'AUTO' && isLeaseUrl)) {
    if (!spec.parseLeaseOrders) return empty;
    if (platform === 'C5' && isC5LesseeUrl(url)) return empty;
    return { ...empty, rentalOrders: spec.parseLeaseOrders(payload) };
  }
  if (category === 'SELL' || (category === 'AUTO' && isSellUrl)) {
    return { ...empty, sellOrders: spec.parseSellOrders(payload) };
  }
  if (category === 'BUY' || (category === 'AUTO' && isBuyUrl)) {
    return { ...empty, buyOrders: spec.parseBuyOrders(payload) };
  }

  const wallet = spec.parseWallet(payload);
  if (wallet) return { ...empty, wallet };
  if (spec.parseLeaseOrders && !(platform === 'C5' && isC5LesseeUrl(url))) {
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
  const buyMap = new Map<string, UnifiedTradeOrderDTO>();
  const sellMap = new Map<string, UnifiedTradeOrderDTO>();
  const rentalMap = new Map<string, UnifiedRentalOrderDTO>();
  let wallet: WalletBalanceDTO | null = null;
  const matchedUrls: string[] = [];

  // Build ECO PreviewAssets trait map (AssetId -> PaintWear / PaintSeed) when available
  let ecoPreviewMap: Record<string, EcoPreviewAssetTrait> = {};
  if (platform === 'ECO' && category === 'LEASE') {
    for (const r of responses) {
      if ((r.url ?? '').toLowerCase().includes('querypreviewassets')) {
        ecoPreviewMap = { ...ecoPreviewMap, ...extractEcoPreviewAssetMap(r.payload) };
      }
    }
  }

  // Process newest responses first so the user's current page wins
  for (let i = responses.length - 1; i >= 0; i--) {
    const entry = responses[i];
    if (!entry || entry.payload === undefined || entry.payload === null) continue;
    const parsed =
      platform === 'ECO' && category === 'LEASE'
        ? {
            buyOrders: [],
            sellOrders: [],
            rentalOrders: parseEcoLeaseOrders(entry.payload, ecoPreviewMap),
            wallet: null,
          }
        : classifyCapturedPayload(platform, category, entry.url, entry.payload);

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
 * for the requested platform & category (distinguishing "0 orders" from "API still loading").
 */
export function isConfirmedEmptyOrderResponse(
  platform: WebViewSyncPlatform,
  category: ExplicitCaptureCategory,
  responses: readonly { url?: string; status?: number; payload: unknown }[],
): boolean {
  if (category === 'WALLET') return false;
  return responses.some((r) => {
    if ((r.status ?? 200) !== 200 || !r.payload || typeof r.payload !== 'object') {
      return false;
    }
    const lowUrl = (r.url ?? '').toLowerCase();
    if (!lowUrl) return false;
    const p = r.payload as Record<string, unknown>;

    if (platform === 'BUFF') {
      const urlOk =
        (category === 'BUY' && lowUrl.includes('/market/buy_order/history')) ||
        (category === 'SELL' && lowUrl.includes('/market/sell_order/history'));
      if (!urlOk || String(p.code ?? '').toUpperCase() !== 'OK') return false;
      const d = p.data as Record<string, unknown> | undefined;
      return Boolean(d && Array.isArray(d.items) && d.items.length === 0);
    }

    if (platform === 'UUYP') {
      const urlOk =
        (category === 'BUY' && lowUrl.includes('/buy/list')) ||
        (category === 'SELL' && lowUrl.includes('/sell/list')) ||
        (category === 'LEASE' && lowUrl.includes('/lease/out/list'));
      if (!urlOk || (p.code !== 0 && p.Code !== 0)) return false;
      const d = (p.data ?? p.Data) as Record<string, unknown> | undefined;
      if (!d || typeof d !== 'object') return false;
      return (
        (Array.isArray(d.orderDataList) && d.orderDataList.length === 0) ||
        (Array.isArray(d.orderList) && d.orderList.length === 0)
      );
    }

    if (platform === 'C5') {
      // Strictly match the real C5 order-history endpoints so auxiliary empty lists
      // (e.g. wait-deliver / on-sale / offer counts) never falsely abort a sync step.
      const urlOk =
        (category === 'BUY' && lowUrl.includes('/purchase/orders/list')) ||
        (category === 'SELL' && lowUrl.includes('/sell/orders/list')) ||
        (category === 'LEASE' &&
          lowUrl.includes('/lessee/v1/list') &&
          /[?&]renttype=2(?:&|$)/i.test(lowUrl));
      if (!urlOk || p.success !== true) return false;
      const d = p.data as Record<string, unknown> | undefined;
      if (!d || typeof d !== 'object') return false;
      return (
        (Array.isArray(d.list) && d.list.length === 0) ||
        (Array.isArray(d.items) && d.items.length === 0) ||
        (Array.isArray(d.records) && d.records.length === 0)
      );
    }

    if (platform === 'ECO') {
      const urlOk =
        ((category === 'BUY' || category === 'SELL') &&
          lowUrl.includes('/order/getmyorderslist')) ||
        (category === 'LEASE' && lowUrl.includes('/rent/queryorders'));
      const codeVal = p.ResultCode ?? p.Code ?? p.code;
      const nestedStatus = (p.StatusData as Record<string, unknown> | undefined)?.ResultCode;
      if (!urlOk || (codeVal !== 0 && codeVal !== '0' && nestedStatus !== 0 && nestedStatus !== '0')) {
        return false;
      }
      const rootData = (p.StatusData ?? p) as Record<string, unknown>;
      const d = (rootData.ResultData ?? rootData.Data ?? rootData.data) as Record<string, unknown> | undefined;
      if (!d || typeof d !== 'object') return false;
      return (
        (Array.isArray(d.List) && d.List.length === 0) ||
        (Array.isArray(d.PageResult) && d.PageResult.length === 0) ||
        (Array.isArray(d.list) && d.list.length === 0)
      );
    }

    return false;
  });
}
