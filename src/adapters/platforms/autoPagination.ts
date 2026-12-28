import { PLATFORM_REGISTRY } from '@/adapters/platforms/registry';
import {
  CapturedHttpResponse,
  collectFromCapturedResponses,
  ExplicitCaptureCategory,
  WebViewSyncPlatform,
} from '@/adapters/platforms/webviewBridge';

const PAGE_PARAM_REGEX =
  /^(page|page_num|pagenum|pageno|pageindex|page_index|current|currentpage|pagenumber|p)$/i;

/**
 * Given a list of buffered WebView responses and the user's selected category,
 * finds the newest response that actually parsed > 0 items for that category.
 */
export function findBestPaginatableTarget(
  platform: WebViewSyncPlatform,
  category: ExplicitCaptureCategory,
  responses: CapturedHttpResponse[],
): CapturedHttpResponse | null {
  if (category === 'WALLET') return null;

  for (let i = responses.length - 1; i >= 0; i--) {
    const candidate = responses[i];
    if (!candidate.url || (candidate.status ?? 200) !== 200) continue;
    const { chunk } = collectFromCapturedResponses(platform, category, [candidate]);
    const count =
      category === 'BUY'
        ? chunk.buyOrders.length
        : category === 'SELL'
          ? chunk.sellOrders.length
          : chunk.rentalOrders.length;
    if (count > 0) {
      return candidate;
    }
  }

  return null;
}

export interface NextPageRequest {
  url: string;
  body?: string;
  detectedCurrentPage: number;
  pageKey: string;
  location: 'QUERY' | 'JSON_BODY' | 'FORM_BODY' | 'APPEND_QUERY';
}

function mutateJsonPage(
  obj: Record<string, unknown>,
  targetPage: number,
  depth = 0,
): { found: boolean; currentPage: number; key: string } {
  if (depth > 2) return { found: false, currentPage: 1, key: '' };
  for (const [k, v] of Object.entries(obj)) {
    if (PAGE_PARAM_REGEX.test(k)) {
      const num = Number(v);
      if (Number.isFinite(num) && num >= 0) {
        obj[k] = typeof v === 'string' ? String(targetPage) : targetPage;
        return { found: true, currentPage: Math.max(1, Math.floor(num)), key: k };
      }
    }
  }
  for (const v of Object.values(obj)) {
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      const nested = mutateJsonPage(v as Record<string, unknown>, targetPage, depth + 1);
      if (nested.found) return nested;
    }
  }
  return { found: false, currentPage: 1, key: '' };
}

/**
 * Pure helper (also mirrored inside the WebView auto-pagination script) that builds
 * the request URL and body for `targetPage` from a captured page-1 request.
 */
export function buildNextPageRequest(params: {
  url: string;
  method: string;
  reqBody?: string;
  targetPage: number;
  platform: WebViewSyncPlatform;
}): NextPageRequest {
  const { url, method, reqBody, targetPage, platform } = params;

  // 1. Try URL query string
  try {
    const parsed = new URL(url, 'https://placeholder.local');
    for (const [k, v] of parsed.searchParams.entries()) {
      if (PAGE_PARAM_REGEX.test(k)) {
        const num = Number(v);
        if (Number.isFinite(num) && num >= 0) {
          parsed.searchParams.set(k, String(targetPage));
          const finalUrl = url.startsWith('http')
            ? parsed.toString()
            : `${parsed.pathname}${parsed.search}`;
          return {
            url: finalUrl,
            body: reqBody,
            detectedCurrentPage: Math.max(1, Math.floor(num)),
            pageKey: k,
            location: 'QUERY',
          };
        }
      }
    }
  } catch {
    // fall through
  }

  // 2. Try JSON POST body
  if (reqBody && reqBody.trim().startsWith('{')) {
    try {
      const jsonObj = JSON.parse(reqBody) as Record<string, unknown>;
      const res = mutateJsonPage(jsonObj, targetPage);
      if (res.found) {
        return {
          url,
          body: JSON.stringify(jsonObj),
          detectedCurrentPage: res.currentPage,
          pageKey: res.key,
          location: 'JSON_BODY',
        };
      }
    } catch {
      // fall through
    }
  }

  // 3. Try Form-urlencoded POST body
  if (reqBody && reqBody.includes('=')) {
    try {
      const sp = new URLSearchParams(reqBody);
      for (const [k, v] of sp.entries()) {
        if (PAGE_PARAM_REGEX.test(k)) {
          const num = Number(v);
          if (Number.isFinite(num) && num >= 0) {
            sp.set(k, String(targetPage));
            return {
              url,
              body: sp.toString(),
              detectedCurrentPage: Math.max(1, Math.floor(num)),
              pageKey: k,
              location: 'FORM_BODY',
            };
          }
        }
      }
    } catch {
      // fall through
    }
  }

  // 4. Fallback: append platform's default page query param (GET) or JSON body key (POST)
  const pageDefaults = PLATFORM_REGISTRY[platform].paginationDefaults;
  if (method.toUpperCase() === 'POST' && reqBody && reqBody.trim().startsWith('{')) {
    try {
      const jsonObj = JSON.parse(reqBody) as Record<string, unknown>;
      const fallbackKey = pageDefaults?.jsonBodyKey ?? 'page';
      jsonObj[fallbackKey] = targetPage;
      return {
        url,
        body: JSON.stringify(jsonObj),
        detectedCurrentPage: 1,
        pageKey: fallbackKey,
        location: 'JSON_BODY',
      };
    } catch {
      // fall through
    }
  }

  const fallbackParam = pageDefaults?.queryParam ?? 'page';
  const sep = url.includes('?') ? '&' : '?';
  return {
    url: `${url}${sep}${fallbackParam}=${targetPage}`,
    body: reqBody,
    detectedCurrentPage: 1,
    pageKey: fallbackParam,
    location: 'APPEND_QUERY',
  };
}

/**
 * Builds the strictly READ-ONLY WebView script that replays a verified list API
 * from page 2..maxPages with a gentle human-like delay (500ms) and streams every
 * page immediately back to React Native.
 */
export function buildAutoPaginateScript(params: {
  platform: WebViewSyncPlatform;
  category: ExplicitCaptureCategory;
  targetUrl: string;
  maxPages?: number;
  delayMs?: number;
}): string {
  const maxPages = Math.min(100, Math.max(2, params.maxPages ?? 100));
  const delayMs = Math.max(300, params.delayMs ?? 500);
  const spec = PLATFORM_REGISTRY[params.platform];
  const safeTargetUrl = JSON.stringify(params.targetUrl);
  const safePlatform = JSON.stringify(params.platform);
  const safeCategory = JSON.stringify(params.category);
  const safeFallbackQueryKey = JSON.stringify(spec.paginationDefaults?.queryParam ?? 'page');
  const safeFallbackJsonKey = JSON.stringify(spec.paginationDefaults?.jsonBodyKey ?? 'page');
  const safeDirectFallbackUrl = JSON.stringify(spec.directSameOriginApi?.[params.category] ?? '');

  return `(function(){
    var PLATFORM = ${safePlatform};
    var CAT = ${safeCategory};
    var TARGET_URL = ${safeTargetUrl};
    var FALLBACK_QUERY_KEY = ${safeFallbackQueryKey};
    var FALLBACK_JSON_KEY = ${safeFallbackJsonKey};
    var DIRECT_FALLBACK_URL = ${safeDirectFallbackUrl};
    var MAX_PAGES = ${maxPages};
    var DELAY_MS = ${delayMs};
    var RUN_ID = (window.__CS_AUTO_RUN_ID__ || 0) + 1;
    window.__CS_AUTO_RUN_ID__ = RUN_ID;
    window.__CS_AUTO_STOP__ = false;
    if (window.__CS_AUTO_ABORT__) {
      try { window.__CS_AUTO_ABORT__.abort(); } catch (e) {}
      window.__CS_AUTO_ABORT__ = null;
    }
    var isStopped = function(){
      return Boolean(window.__CS_AUTO_STOP__) || window.__CS_AUTO_RUN_ID__ !== RUN_ID;
    };
    var rawFetch = typeof window.__CS_ORIG_FETCH__ === 'function' ? window.__CS_ORIG_FETCH__ : fetch;

    var post = function(obj){
      try {
        if (window.ReactNativeWebView && window.ReactNativeWebView.postMessage) {
          window.ReactNativeWebView.postMessage(JSON.stringify(obj));
        }
      } catch (e) {}
    };

    var sleep = function(ms){ return new Promise(function(r){ setTimeout(r, ms); }); };
    var PAGE_RE = /^(page|page_num|pagenum|pageno|pageindex|page_index|current|currentpage|pagenumber|p)$/i;

    var extractArray = function(obj, depth){
      if (!obj || typeof obj !== 'object' || depth > 4) return null;
      if (Array.isArray(obj)) return obj;
      var keys = ['PageResult','orderDataList','orderList','list','List','items','Items','orders','records','rows','data','Data','ResultData','StatusData','result','pageData'];
      for (var i = 0; i < keys.length; i++) {
        var v = obj[keys[i]];
        if (Array.isArray(v)) return v;
      }
      for (var j = 0; j < keys.length; j++) {
        var nv = obj[keys[j]];
        if (nv && typeof nv === 'object' && !Array.isArray(nv)) {
          var sub = extractArray(nv, depth + 1);
          if (sub !== null) return sub;
        }
      }
      return null;
    };

    var extractTotalPages = function(obj, pageSizeFallback, depth){
      if (!obj || typeof obj !== 'object' || depth > 3) return null;
      var tp = Number(obj.total_page || obj.totalPage || obj.totalPages || obj.pages || obj.PageCount || obj.pageCount || 0);
      if (isFinite(tp) && tp > 0) return Math.floor(tp);
      var total = Number(obj.total_count || obj.totalCount || obj.TotalCount || obj.TotalRecord || obj.totalRecord || obj.total_record || obj.total || 0);
      var ps = Number(obj.page_size || obj.pageSize || obj.PageSize || obj.limit || pageSizeFallback || 0);
      if (isFinite(total) && total > 0 && isFinite(ps) && ps > 0) {
        return Math.ceil(total / ps);
      }
      var nestedKeys = ['data','Data','StatusData','ResultData','result','pageData'];
      for (var i = 0; i < nestedKeys.length; i++) {
        var nv = obj[nestedKeys[i]];
        if (nv && typeof nv === 'object' && !Array.isArray(nv)) {
          var found = extractTotalPages(nv, pageSizeFallback, depth + 1);
          if (found) return found;
        }
      }
      return null;
    };

    var extractHasNext = function(obj, depth){
      if (!obj || typeof obj !== 'object' || Array.isArray(obj) || depth > 3) return null;
      var keys = ['hasNext', 'HasNext', 'hasMore', 'has_more', 'hasNextPage'];
      for (var i = 0; i < keys.length; i++) {
        var value = obj[keys[i]];
        if (value === true || value === 1 || value === '1' || value === 'true') return true;
        if (value === false || value === 0 || value === '0' || value === 'false') return false;
      }
      var nestedKeys = ['data','Data','StatusData','ResultData','result','pageData','pagination','pageInfo'];
      for (var j = 0; j < nestedKeys.length; j++) {
        var nested = extractHasNext(obj[nestedKeys[j]], depth + 1);
        if (nested !== null) return nested;
      }
      return null;
    };

    var pageSignature = function(arr){
      if (!arr || !arr.length) return '';
      var pick = function(it){
        if (!it || typeof it !== 'object') return String(it);
        return String(it.orderId || it.OrderId || it.orderNo || it.OrderNo || it.OrderNum || it.LeaseNo || it.id || it.Id || it.leaseOrderNo || JSON.stringify(it).slice(0, 80));
      };
      return arr.length + '|' + pick(arr[0]) + '|' + pick(arr[arr.length - 1]);
    };

    var mutateJson = function(obj, nextPage, depth){
      if (!obj || typeof obj !== 'object' || depth > 2) return null;
      var ks = Object.keys(obj);
      for (var i = 0; i < ks.length; i++) {
        var k = ks[i];
        if (PAGE_RE.test(k)) {
          var cur = Number(obj[k]);
          if (isFinite(cur) && cur >= 0) {
            obj[k] = typeof obj[k] === 'string' ? String(nextPage) : nextPage;
            return { currentPage: Math.max(1, Math.floor(cur)), key: k };
          }
        }
      }
      for (var j = 0; j < ks.length; j++) {
        var v = obj[ks[j]];
        if (v && typeof v === 'object' && !Array.isArray(v)) {
          var sub = mutateJson(v, nextPage, depth + 1);
          if (sub) return sub;
        }
      }
      return null;
    };

    var buildReqForPage = function(baseUrl, method, baseBody, nextPage){
      try {
        var u = new URL(baseUrl, window.location.origin);
        var foundKey = null;
        var curPage = 1;
        u.searchParams.forEach(function(val, key){
          if (!foundKey && PAGE_RE.test(key) && isFinite(Number(val))) {
            foundKey = key;
            curPage = Math.max(1, Math.floor(Number(val)));
          }
        });
        if (foundKey) {
          u.searchParams.set(foundKey, String(nextPage));
          return { url: u.toString(), body: baseBody, currentPage: curPage };
        }
      } catch (e) {}

      if (baseBody && typeof baseBody === 'string' && baseBody.trim().indexOf('{') === 0) {
        try {
          var parsed = JSON.parse(baseBody);
          var info = mutateJson(parsed, nextPage, 0);
          if (info) {
            return { url: baseUrl, body: JSON.stringify(parsed), currentPage: info.currentPage };
          }
          parsed[FALLBACK_JSON_KEY] = nextPage;
          return { url: baseUrl, body: JSON.stringify(parsed), currentPage: 1 };
        } catch (e) {}
      }

      if (baseBody && typeof baseBody === 'string' && baseBody.indexOf('=') >= 0) {
        try {
          var sp = new URLSearchParams(baseBody);
          var fKey = null;
          var fCur = 1;
          sp.forEach(function(val, key){
            if (!fKey && PAGE_RE.test(key) && isFinite(Number(val))) {
              fKey = key;
              fCur = Math.max(1, Math.floor(Number(val)));
            }
          });
          if (fKey) {
            sp.set(fKey, String(nextPage));
            return { url: baseUrl, body: sp.toString(), currentPage: fCur };
          }
        } catch (e) {}
      }

      var sep = baseUrl.indexOf('?') >= 0 ? '&' : '?';
      return { url: baseUrl + sep + FALLBACK_QUERY_KEY + '=' + nextPage, body: baseBody, currentPage: 1 };
    };

    async function fetchWindowPages(winUrl, baseMethod, baseHeaders, winBody, startPage, initialPrevSig, initialTotal, pageSizeFallback, onChunk){
      var seenPages = new Set(initialPrevSig ? [initialPrevSig] : []);
      var detectedTotal = initialTotal || null;
      var fetched = 0;

      for (var p = startPage; p <= MAX_PAGES; p++) {
        if (isStopped()) return { fetched: fetched, totalPages: detectedTotal, reason: 'STOPPED' };
        if (detectedTotal && p > detectedTotal) break;

        await sleep(DELAY_MS);
        if (isStopped()) return { fetched: fetched, totalPages: detectedTotal, reason: 'STOPPED' };

        var nextReq = buildReqForPage(winUrl, baseMethod, winBody, p);
        var fetchOpts = {
          method: baseMethod,
          credentials: 'include',
          headers: baseHeaders
        };
        if (baseMethod !== 'GET' && baseMethod !== 'HEAD' && nextReq.body != null) {
          fetchOpts.body = nextReq.body;
        }

        var controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
        var reqTimer = null;
        if (controller) {
          window.__CS_AUTO_ABORT__ = controller;
          fetchOpts.signal = controller.signal;
          reqTimer = setTimeout(function(){ try { controller.abort(); } catch (e) {} }, 15000);
        }

        var res;
        try {
          res = await rawFetch(nextReq.url, fetchOpts);
        } catch (netErr) {
          if (reqTimer) clearTimeout(reqTimer);
          if (window.__CS_AUTO_ABORT__ === controller) window.__CS_AUTO_ABORT__ = null;
          if (isStopped()) return { fetched: fetched, totalPages: detectedTotal, reason: 'STOPPED' };
          return { fetched: fetched, totalPages: detectedTotal, reason: 'NET_ERROR', error: String(netErr) };
        }
        if (reqTimer) clearTimeout(reqTimer);
        if (window.__CS_AUTO_ABORT__ === controller) window.__CS_AUTO_ABORT__ = null;
        if (isStopped()) return { fetched: fetched, totalPages: detectedTotal, reason: 'STOPPED' };

        if (!res || !res.ok) {
          return { fetched: fetched, totalPages: detectedTotal, reason: 'HTTP_' + (res ? res.status : 0) };
        }

        var txt = await res.text();
        var json;
        try { json = JSON.parse(txt); } catch (e) {
          return { fetched: fetched, totalPages: detectedTotal, reason: 'INVALID_RESPONSE' };
        }
        if (!json || typeof json !== 'object' || json.success === false) {
          return { fetched: fetched, totalPages: detectedTotal, reason: 'INVALID_RESPONSE' };
        }
        var hasNext = extractHasNext(json, 0);
        var arr = extractArray(json, 0);
        if (arr === null) return { fetched: fetched, totalPages: detectedTotal, reason: 'INVALID_RESPONSE' };
        if (arr.length === 0) {
          if (hasNext === true || (detectedTotal && p <= detectedTotal)) {
            return { fetched: fetched, totalPages: detectedTotal, reason: 'MISSING_PAGE' };
          }
          break;
        }

        var sig = pageSignature(arr);
        if (seenPages.has(sig)) {
          return { fetched: fetched, totalPages: detectedTotal, reason: 'REPEATED_PAGE' };
        }
        seenPages.add(sig);

        if (!pageSizeFallback) pageSizeFallback = arr.length;
        var tpNow = extractTotalPages(json, pageSizeFallback, 0);
        if (tpNow) detectedTotal = tpNow;
        if (hasNext === true && detectedTotal && p >= detectedTotal) detectedTotal = null;
        fetched++;

        onChunk(p, detectedTotal, {
          url: nextReq.url,
          method: baseMethod,
          status: res.status,
          ts: Date.now(),
          payload: json
        });

        if (hasNext === false) break;
      }
      if (p > MAX_PAGES && (!detectedTotal || detectedTotal > MAX_PAGES)) {
        return { fetched: fetched, totalPages: detectedTotal, reason: 'PAGE_LIMIT' };
      }
      return { fetched: fetched, totalPages: detectedTotal, reason: 'COMPLETED' };
    }

    async function run(){
      try {
        var buf = Array.isArray(window.__CS_RECENT_RESPONSES__) ? window.__CS_RECENT_RESPONSES__ : [];
        var baseEntry = null;
        for (var i = buf.length - 1; i >= 0; i--) {
          if (buf[i] && buf[i].url === TARGET_URL) {
            baseEntry = buf[i];
            break;
          }
        }

        if (!baseEntry && DIRECT_FALLBACK_URL) {
          baseEntry = { url: DIRECT_FALLBACK_URL, method: 'GET', reqHeaders: {}, reqBody: null, payload: null };
        }

        if (!baseEntry) {
          post({ type: 'AUTO_PAGE_DONE', platform: PLATFORM, category: CAT, pagesFetched: 0, reason: 'NO_TARGET' });
          return;
        }

        var baseMethod = String(baseEntry.method || 'GET').toUpperCase();
        var baseHeaders = Object.assign({}, baseEntry.reqHeaders || {});
        var baseBody = baseEntry.reqBody || null;
        var firstArr = extractArray(baseEntry.payload, 0);
        var prevSig = pageSignature(firstArr);
        var probe = buildReqForPage(baseEntry.url, baseMethod, baseBody, 2);
        var startPage = firstArr !== null && probe.currentPage === 1 ? 2 : 1;
        var detectedTotal = startPage === 2 ? extractTotalPages(baseEntry.payload, firstArr.length, 0) : null;
        if (startPage === 2) {
          var capturedHasNext = extractHasNext(baseEntry.payload, 0);
          if (capturedHasNext === false) detectedTotal = 1;
          else if (capturedHasNext === true && detectedTotal === 1) detectedTotal = null;
        }
        var totalPagesFetched = 0;

        // Pass 1: finish current page/window
        var pass1 = await fetchWindowPages(
          baseEntry.url,
          baseMethod,
          baseHeaders,
          baseBody,
          startPage,
          startPage === 2 ? prevSig : '',
          detectedTotal,
          startPage === 2 ? firstArr.length : 0,
          function(pageNum, totalP, resp){
            totalPagesFetched++;
            post({
              type: 'AUTO_PAGE_CHUNK',
              platform: PLATFORM,
              category: CAT,
              page: pageNum,
              totalPages: totalP,
              response: resp
            });
          }
        );

        if (pass1.reason !== 'COMPLETED') {
          post({ type: 'AUTO_PAGE_DONE', platform: PLATFORM, category: CAT, pagesFetched: totalPagesFetched, totalPages: pass1.totalPages, reason: pass1.reason, error: pass1.error });
          return;
        }

        post({ type: 'AUTO_PAGE_DONE', platform: PLATFORM, category: CAT, pagesFetched: totalPagesFetched, totalPages: pass1.totalPages, reason: 'COMPLETED' });
      } catch (err) {
        post({ type: 'AUTO_PAGE_DONE', platform: PLATFORM, category: CAT, pagesFetched: 0, reason: 'ERROR', error: String(err) });
      }
    }

    run();
    true;
  })();`;
}

export function buildStopAutoPaginateScript(): string {
  return `(function(){ window.__CS_AUTO_STOP__ = true; window.__CS_AUTO_RUN_ID__ = (window.__CS_AUTO_RUN_ID__ || 0) + 1; if (window.__CS_AUTO_ABORT__) { try { window.__CS_AUTO_ABORT__.abort(); } catch (e) {} window.__CS_AUTO_ABORT__ = null; } true; })();`;
}
