import {
  CapturedHttpResponse,
  collectFromCapturedResponses,
  ExplicitCaptureCategory,
  WebViewSyncPlatform,
} from '@/adapters/platforms/webviewBridge';

const PAGE_PARAM_REGEX =
  /^(page|page_num|pagenum|pageno|pageindex|page_index|current|currentpage|pagenumber|p)$/i;

const START_DATE_PARAM_REGEX =
  /^(start|begin|from).*(time|date|day)$|^(start|begin|from)$/i;
const END_DATE_PARAM_REGEX =
  /^(end|to|finish).*(time|date|day)$|^(end|to)$/i;

const ECO_ORDER_API_REGEX =
  /\/api\/(order\/queryselfordergoods|rent\/queryorders|order\/query|rent\/)/i;

/**
 * Given a list of buffered WebView responses and the user's selected category,
 * finds the newest response that actually parsed > 0 items for that category.
 * For ECOSteam, falls back to the newest verified order/rent query endpoint
 * even if the current 30-day window has 0 orders so 2-year historical backfill
 * can still roll backward across earlier 30-day slices.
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

  // ECOSteam fallback: if current 30-day window returned 0 records, still return
  // the order/rent API endpoint so rolling 30-day backfill can fetch older history.
  if (platform === 'ECO') {
    for (let i = responses.length - 1; i >= 0; i--) {
      const candidate = responses[i];
      if (!candidate.url || (candidate.status ?? 200) !== 200) continue;
      if (ECO_ORDER_API_REGEX.test(candidate.url)) {
        return candidate;
      }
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

function formatDateLikeSample(sample: unknown, ms: number, isEnd: boolean): string | number {
  const dt = new Date(ms);
  const y = dt.getFullYear();
  const m = String(dt.getMonth() + 1).padStart(2, '0');
  const d = String(dt.getDate()).padStart(2, '0');
  const suffix = isEnd ? '23:59:59' : '00:00:00';

  if (typeof sample === 'number') {
    // 13-digit ms vs 10-digit sec
    return sample > 1e11 ? Math.floor(ms) : Math.floor(ms / 1000);
  }
  const s = String(sample ?? '').trim();
  if (/^\d{13}$/.test(s)) return String(Math.floor(ms));
  if (/^\d{10}$/.test(s)) return String(Math.floor(ms / 1000));
  if (/^\d{4}\/\d{1,2}\/\d{1,2}\s+\d{1,2}:\d{2}/.test(s)) {
    return `${y}/${m}/${d} ${suffix}`;
  }
  if (/^\d{4}\/\d{1,2}\/\d{1,2}$/.test(s)) {
    return `${y}/${m}/${d}`;
  }
  if (/^\d{4}-\d{1,2}-\d{1,2}[T\s]\d{1,2}:\d{2}/.test(s)) {
    return s.includes('T') ? `${y}-${m}-${d}T${suffix}` : `${y}-${m}-${d} ${suffix}`;
  }
  return `${y}-${m}-${d}`;
}

function mutateJsonDateRange(
  obj: Record<string, unknown>,
  startMs: number,
  endMs: number,
  depth = 0,
): { found: boolean; startKey?: string; endKey?: string } {
  if (depth > 2) return { found: false };
  let startKey: string | undefined;
  let endKey: string | undefined;

  for (const k of Object.keys(obj)) {
    if (!startKey && START_DATE_PARAM_REGEX.test(k)) startKey = k;
    if (!endKey && END_DATE_PARAM_REGEX.test(k)) endKey = k;
  }

  if (startKey && endKey) {
    obj[startKey] = formatDateLikeSample(obj[startKey], startMs, false);
    obj[endKey] = formatDateLikeSample(obj[endKey], endMs, true);
    return { found: true, startKey, endKey };
  }

  for (const v of Object.values(obj)) {
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      const sub = mutateJsonDateRange(v as Record<string, unknown>, startMs, endMs, depth + 1);
      if (sub.found) return sub;
    }
  }
  return { found: false };
}

/**
 * Pure helper (mirrored inside the WebView script) that rewrites a request's
 * date-range parameters (in Query, JSON body, or Form body) to `[startMs, endMs]`
 * while preserving the platform's original date/timestamp format.
 */
export function buildDateWindowRequest(params: {
  url: string;
  reqBody?: string;
  startMs: number;
  endMs: number;
}): { url: string; body?: string; mutated: boolean } {
  const { url, reqBody, startMs, endMs } = params;

  // 1. JSON body
  if (reqBody && reqBody.trim().startsWith('{')) {
    try {
      const obj = JSON.parse(reqBody) as Record<string, unknown>;
      const res = mutateJsonDateRange(obj, startMs, endMs);
      if (res.found) {
        return { url, body: JSON.stringify(obj), mutated: true };
      }
    } catch {
      // fall through
    }
  }

  // 2. Form-urlencoded body
  if (reqBody && reqBody.includes('=')) {
    try {
      const sp = new URLSearchParams(reqBody);
      let sKey = '';
      let eKey = '';
      for (const k of sp.keys()) {
        if (!sKey && START_DATE_PARAM_REGEX.test(k)) sKey = k;
        if (!eKey && END_DATE_PARAM_REGEX.test(k)) eKey = k;
      }
      if (sKey && eKey) {
        sp.set(sKey, String(formatDateLikeSample(sp.get(sKey), startMs, false)));
        sp.set(eKey, String(formatDateLikeSample(sp.get(eKey), endMs, true)));
        return { url, body: sp.toString(), mutated: true };
      }
    } catch {
      // fall through
    }
  }

  // 3. URL query string
  try {
    const parsed = new URL(url, 'https://placeholder.local');
    let sKey = '';
    let eKey = '';
    for (const k of parsed.searchParams.keys()) {
      if (!sKey && START_DATE_PARAM_REGEX.test(k)) sKey = k;
      if (!eKey && END_DATE_PARAM_REGEX.test(k)) eKey = k;
    }
    if (sKey && eKey) {
      parsed.searchParams.set(
        sKey,
        String(formatDateLikeSample(parsed.searchParams.get(sKey), startMs, false)),
      );
      parsed.searchParams.set(
        eKey,
        String(formatDateLikeSample(parsed.searchParams.get(eKey), endMs, true)),
      );
      const finalUrl = url.startsWith('http')
        ? parsed.toString()
        : `${parsed.pathname}${parsed.search}`;
      return { url: finalUrl, body: reqBody, mutated: true };
    }
  } catch {
    // fall through
  }

  return { url, body: reqBody, mutated: false };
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

  // 4. Fallback: append standard page query param (for GET) or PageIndex/page in JSON body (for POST)
  if (method.toUpperCase() === 'POST' && reqBody && reqBody.trim().startsWith('{')) {
    try {
      const jsonObj = JSON.parse(reqBody) as Record<string, unknown>;
      const fallbackKey = platform === 'ECO' ? 'PageIndex' : 'page';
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

  const fallbackParam = platform === 'BUFF' ? 'page_num' : 'page';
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
 *
 * For ECOSteam (which restricts each query to <= 31 days), automatically rolls
 * backward across 30-day windows for up to `ecoLookbackWindows` slices (default 24 = ~2 years).
 */
export function buildAutoPaginateScript(params: {
  platform: WebViewSyncPlatform;
  category: ExplicitCaptureCategory;
  targetUrl: string;
  maxPages?: number;
  delayMs?: number;
  ecoLookbackWindows?: number;
}): string {
  const maxPages = Math.min(100, Math.max(2, params.maxPages ?? 100));
  const delayMs = Math.max(300, params.delayMs ?? 500);
  const ecoLookbackWindows = Math.max(1, Math.min(36, params.ecoLookbackWindows ?? 24));
  const safeTargetUrl = JSON.stringify(params.targetUrl);
  const safePlatform = JSON.stringify(params.platform);
  const safeCategory = JSON.stringify(params.category);

  return `(function(){
    var PLATFORM = ${safePlatform};
    var CAT = ${safeCategory};
    var TARGET_URL = ${safeTargetUrl};
    var MAX_PAGES = ${maxPages};
    var DELAY_MS = ${delayMs};
    var ECO_WINDOWS = ${ecoLookbackWindows};
    window.__CS_AUTO_STOP__ = false;

    var post = function(obj){
      try {
        if (window.ReactNativeWebView && window.ReactNativeWebView.postMessage) {
          window.ReactNativeWebView.postMessage(JSON.stringify(obj));
        }
      } catch (e) {}
    };

    var sleep = function(ms){ return new Promise(function(r){ setTimeout(r, ms); }); };
    var PAGE_RE = /^(page|page_num|pagenum|pageno|pageindex|page_index|current|currentpage|pagenumber|p)$/i;
    var START_DATE_RE = /^(start|begin|from).*(time|date|day)$|^(start|begin|from)$/i;
    var END_DATE_RE = /^(end|to|finish).*(time|date|day)$|^(end|to)$/i;

    var formatDateLike = function(sample, ms, isEnd){
      var dt = new Date(ms);
      var y = dt.getFullYear();
      var m = String(dt.getMonth() + 1).padStart(2, '0');
      var d = String(dt.getDate()).padStart(2, '0');
      var suffix = isEnd ? '23:59:59' : '00:00:00';
      if (typeof sample === 'number') {
        return sample > 1e11 ? Math.floor(ms) : Math.floor(ms / 1000);
      }
      var s = String(sample == null ? '' : sample).trim();
      if (/^\\d{13}$/.test(s)) return String(Math.floor(ms));
      if (/^\\d{10}$/.test(s)) return String(Math.floor(ms / 1000));
      if (/^\\d{4}\\/\\d{1,2}\\/\\d{1,2}\\s+\\d{1,2}:\\d{2}/.test(s)) return y + '/' + m + '/' + d + ' ' + suffix;
      if (/^\\d{4}\\/\\d{1,2}\\/\\d{1,2}$/.test(s)) return y + '/' + m + '/' + d;
      if (/^\\d{4}-\\d{1,2}-\\d{1,2}[T\\s]\\d{1,2}:\\d{2}/.test(s)) {
        return s.indexOf('T') >= 0 ? (y + '-' + m + '-' + d + 'T' + suffix) : (y + '-' + m + '-' + d + ' ' + suffix);
      }
      return y + '-' + m + '-' + d;
    };

    var parseDateSampleMs = function(sample){
      if (typeof sample === 'number' && isFinite(sample) && sample > 0) {
        return sample > 1e11 ? sample : sample * 1000;
      }
      var s = String(sample == null ? '' : sample).trim();
      if (/^\\d{13}$/.test(s)) return Number(s);
      if (/^\\d{10}$/.test(s)) return Number(s) * 1000;
      var m = /^(\\d{4})[-\\/](\\d{1,2})[-\\/](\\d{1,2})/.exec(s);
      if (m) return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).getTime();
      return null;
    };

    var mutateJsonDates = function(obj, startMs, endMs, depth){
      if (!obj || typeof obj !== 'object' || depth > 2) return null;
      var ks = Object.keys(obj);
      var sKey = null, eKey = null;
      for (var i = 0; i < ks.length; i++) {
        if (!sKey && START_DATE_RE.test(ks[i])) sKey = ks[i];
        if (!eKey && END_DATE_RE.test(ks[i])) eKey = ks[i];
      }
      if (sKey && eKey) {
        var origStartMs = parseDateSampleMs(obj[sKey]);
        var origEndMs = parseDateSampleMs(obj[eKey]);
        obj[sKey] = formatDateLike(obj[sKey], startMs, false);
        obj[eKey] = formatDateLike(obj[eKey], endMs, true);
        return { origStartMs: origStartMs, origEndMs: origEndMs };
      }
      for (var j = 0; j < ks.length; j++) {
        var v = obj[ks[j]];
        if (v && typeof v === 'object' && !Array.isArray(v)) {
          var sub = mutateJsonDates(v, startMs, endMs, depth + 1);
          if (sub) return sub;
        }
      }
      return null;
    };

    var applyDateWindow = function(baseUrl, baseBody, startMs, endMs){
      if (baseBody && typeof baseBody === 'string' && baseBody.trim().indexOf('{') === 0) {
        try {
          var parsed = JSON.parse(baseBody);
          var hit = mutateJsonDates(parsed, startMs, endMs, 0);
          if (hit) return { url: baseUrl, body: JSON.stringify(parsed), mutated: true, origStartMs: hit.origStartMs, origEndMs: hit.origEndMs };
        } catch (e) {}
      }
      if (baseBody && typeof baseBody === 'string' && baseBody.indexOf('=') >= 0) {
        try {
          var sp = new URLSearchParams(baseBody);
          var sKey = null, eKey = null;
          sp.forEach(function(_, k){
            if (!sKey && START_DATE_RE.test(k)) sKey = k;
            if (!eKey && END_DATE_RE.test(k)) eKey = k;
          });
          if (sKey && eKey) {
            var origS = parseDateSampleMs(sp.get(sKey));
            var origE = parseDateSampleMs(sp.get(eKey));
            sp.set(sKey, String(formatDateLike(sp.get(sKey), startMs, false)));
            sp.set(eKey, String(formatDateLike(sp.get(eKey), endMs, true)));
            return { url: baseUrl, body: sp.toString(), mutated: true, origStartMs: origS, origEndMs: origE };
          }
        } catch (e) {}
      }
      try {
        var u = new URL(baseUrl, window.location.origin);
        var qsKey = null, qeKey = null;
        u.searchParams.forEach(function(_, k){
          if (!qsKey && START_DATE_RE.test(k)) qsKey = k;
          if (!qeKey && END_DATE_RE.test(k)) qeKey = k;
        });
        if (qsKey && qeKey) {
          var origQ = parseDateSampleMs(u.searchParams.get(qsKey));
          var origQE = parseDateSampleMs(u.searchParams.get(qeKey));
          u.searchParams.set(qsKey, String(formatDateLike(u.searchParams.get(qsKey), startMs, false)));
          u.searchParams.set(qeKey, String(formatDateLike(u.searchParams.get(qeKey), endMs, true)));
          return { url: u.toString(), body: baseBody, mutated: true, origStartMs: origQ, origEndMs: origQE };
        }
      } catch (e) {}
      return { url: baseUrl, body: baseBody, mutated: false, origStartMs: null, origEndMs: null };
    };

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
        return String(it.orderId || it.OrderId || it.orderNo || it.OrderNo || it.id || it.Id || it.leaseOrderNo || JSON.stringify(it).slice(0, 80));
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
          parsed[PLATFORM === 'ECO' ? 'PageIndex' : 'page'] = nextPage;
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
      var qKey = PLATFORM === 'BUFF' ? 'page_num' : 'page';
      return { url: baseUrl + sep + qKey + '=' + nextPage, body: baseBody, currentPage: 1 };
    };

    async function fetchWindowPages(winUrl, baseMethod, baseHeaders, winBody, startPage, initialPrevSig, initialTotal, pageSizeFallback, onChunk){
      var seenPages = new Set(initialPrevSig ? [initialPrevSig] : []);
      var detectedTotal = initialTotal || null;
      var fetched = 0;

      for (var p = startPage; p <= MAX_PAGES; p++) {
        if (window.__CS_AUTO_STOP__) return { fetched: fetched, totalPages: detectedTotal, reason: 'STOPPED' };
        if (detectedTotal && p > detectedTotal) break;

        await sleep(DELAY_MS);
        if (window.__CS_AUTO_STOP__) return { fetched: fetched, totalPages: detectedTotal, reason: 'STOPPED' };

        var nextReq = buildReqForPage(winUrl, baseMethod, winBody, p);
        var fetchOpts = {
          method: baseMethod,
          credentials: 'include',
          headers: baseHeaders
        };
        if (baseMethod !== 'GET' && baseMethod !== 'HEAD' && nextReq.body != null) {
          fetchOpts.body = nextReq.body;
        }

        var res;
        try {
          res = await fetch(nextReq.url, fetchOpts);
        } catch (netErr) {
          return { fetched: fetched, totalPages: detectedTotal, reason: 'NET_ERROR', error: String(netErr) };
        }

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

        if (!baseEntry && PLATFORM === 'BUFF') {
          var buffUrl = CAT === 'BUY'
            ? '/api/market/buy_order/history?game=csgo&page_size=20&page_num=1'
            : (CAT === 'SELL' ? '/api/market/sell_order/history?game=csgo&page_size=20&page_num=1' : '');
          if (buffUrl) {
            baseEntry = { url: buffUrl, method: 'GET', reqHeaders: {}, reqBody: null, payload: null };
          }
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

        // Pass 2 (ECOSteam only): roll backward in 30-day slices across 2 years (24 slices)
        // ONLY when the captured request originally included explicit non-empty start/end dates.
        if (PLATFORM === 'ECO') {
          var DAY_MS = 86400000;
          var probeWin = applyDateWindow(baseEntry.url, baseBody, Date.now() - 30 * DAY_MS, Date.now());
          if (probeWin.mutated && probeWin.origStartMs !== null && probeWin.origEndMs !== null) {
            var anchorMs = probeWin.origStartMs;
            var cursorEndMs = anchorMs - DAY_MS;

            for (var w = 1; w <= ECO_WINDOWS; w++) {
              if (window.__CS_AUTO_STOP__) {
                post({ type: 'AUTO_PAGE_DONE', platform: PLATFORM, category: CAT, pagesFetched: totalPagesFetched, reason: 'STOPPED' });
                return;
              }
              var winStartMs = cursorEndMs - 29 * DAY_MS;
              var shifted = applyDateWindow(baseEntry.url, baseBody, winStartMs, cursorEndMs);
              var resWin = await fetchWindowPages(
                shifted.url,
                baseMethod,
                baseHeaders,
                shifted.body,
                1,
                '',
                null,
                0,
                function(_pNum, _tP, resp){
                  totalPagesFetched++;
                  post({
                    type: 'AUTO_PAGE_CHUNK',
                    platform: PLATFORM,
                    category: CAT,
                    page: w,
                    totalPages: ECO_WINDOWS,
                    response: resp
                  });
                }
              );
              if (resWin.reason !== 'COMPLETED') {
                post({ type: 'AUTO_PAGE_DONE', platform: PLATFORM, category: CAT, pagesFetched: totalPagesFetched, reason: resWin.reason, error: resWin.error });
                return;
              }
              cursorEndMs = winStartMs - DAY_MS;
            }
          }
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
  return `(function(){ window.__CS_AUTO_STOP__ = true; true; })();`;
}
