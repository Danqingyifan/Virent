export type DiagLevel = 'INFO' | 'WARN' | 'ERROR';
export type DiagScope = 'WEBVIEW' | 'STEAM' | 'MARKET' | 'API' | 'SYNC' | 'SYSTEM';

export interface DiagLogEntry {
  id: string;
  ts: number; // Unix ms
  level: DiagLevel;
  scope: DiagScope;
  message: string;
  detail?: string;
}

const MAX_LOGS = 200;
const SENSITIVE_KEY_RE =
  /(token|authorization|cookie|secret|password|passwd|passphrase|apikey|api_key|session|deviceuk|^uk$|privatekey|private_key|phone|mobile|idcard|id_card|realname|real_name|email)/i;

function redactSensitiveString(text: string): string {
  return text
    .replace(/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{6,}/gi, '$1 ***')
    .replace(/(Cookie|Authorization)\s*:\s*[^\r\n]+/gi, '$1: [REDACTED]')
    .replace(
      /([?&](?:api[_-]?key|token|access_token|auth|session|cookie|uk)=)[^&\s]+/gi,
      '$1***',
    );
}

let logSeq = 0;
let logBuffer: DiagLogEntry[] = [];
const listeners = new Set<() => void>();

export interface DiagSinkStatus {
  metroOrigin: string | null;
  syncedCount: number;
  lastSyncError: string | null;
}

let cachedMetroOrigin: string | null | undefined = undefined;
let sinkSyncedCount = 0;
let sinkLastError: string | null = null;
let pendingFlushQueue: DiagLogEntry[] = [];
let flushTimer: ReturnType<typeof setTimeout> | null = null;

function isDevBuild(): boolean {
  const g = globalThis as { __DEV__?: boolean };
  return g.__DEV__ !== false;
}

const HTTPS_TUNNEL_HOST_RE =
  /(\.on\.expo\.app|\.exp\.direct|\.expo\.app|\.expo\.dev|\.trycloudflare\.com|\.ngrok-free\.app|\.ngrok\.io)$/i;

function extractHttpOrigin(urlStr: string): string | null {
  const m = /^(https?:\/\/[^/?#]+)/i.exec(urlStr.trim());
  return m ? m[1] : null;
}

export function normalizeMetroHostUriToOrigin(hostUri: string): string | null {
  const trimmed = hostUri.trim();
  if (!trimmed) return null;
  if (/^https?:\/\//i.test(trimmed)) {
    return extractHttpOrigin(trimmed);
  }
  const hostPort = trimmed.replace(/\/.*$/, '');
  if (!hostPort) return null;
  const hostname = hostPort.replace(/:\d+$/, '');
  const isHttps =
    HTTPS_TUNNEL_HOST_RE.test(hostname) || hostPort.endsWith(':443');
  if (isHttps) {
    const cleanHost = hostPort.endsWith(':80')
      ? hostPort.slice(0, -3)
      : hostPort;
    return `https://${cleanHost}`;
  }
  return `http://${hostPort}`;
}

/**
 * Resolves the reachable Expo Metro dev server origin on Web, LAN, or `--tunnel`
 * so dev diagnostic logs stream straight into the PC's `logs/device-diag.log`.
 */
export function resolveMetroDevOrigin(): string | null {
  if (isVitestRuntime() || !isDevBuild()) return null;
  if (cachedMetroOrigin !== undefined) return cachedMetroOrigin;

  // 1. Web browser
  if (
    typeof window !== 'undefined' &&
    typeof window.location?.origin === 'string' &&
    /^https?:\/\//i.test(window.location.origin)
  ) {
    cachedMetroOrigin = window.location.origin;
    return cachedMetroOrigin;
  }

  // 2. Native Expo Go / Dev Client (LAN or --tunnel)
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const rn = require('react-native') as {
      NativeModules?: { SourceCode?: { scriptURL?: string } };
    };
    const scriptUrl = rn.NativeModules?.SourceCode?.scriptURL;
    if (typeof scriptUrl === 'string' && /^https?:\/\//i.test(scriptUrl)) {
      const origin = extractHttpOrigin(scriptUrl);
      if (origin) {
        cachedMetroOrigin = origin;
        return cachedMetroOrigin;
      }
    }
  } catch {
    // Ignore when not in React Native runtime
  }

  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const constantsMod = require('expo-constants') as {
      default?: {
        expoConfig?: { hostUri?: string };
        expoGoConfig?: { debuggerHost?: string };
        manifest2?: {
          extra?: {
            expoClient?: { hostUri?: string };
            expoGo?: { debuggerHost?: string };
          };
          launchAsset?: { url?: string };
        };
        linkingUri?: string;
      };
      expoConfig?: { hostUri?: string };
      expoGoConfig?: { debuggerHost?: string };
      manifest2?: {
        extra?: {
          expoClient?: { hostUri?: string };
          expoGo?: { debuggerHost?: string };
        };
        launchAsset?: { url?: string };
      };
      linkingUri?: string;
    };
    const c = constantsMod.default ?? constantsMod;
    const candidates = [
      c.expoConfig?.hostUri,
      constantsMod.expoConfig?.hostUri,
      c.expoGoConfig?.debuggerHost,
      constantsMod.expoGoConfig?.debuggerHost,
      c.manifest2?.extra?.expoClient?.hostUri,
      c.manifest2?.extra?.expoGo?.debuggerHost,
      c.manifest2?.launchAsset?.url,
      c.linkingUri,
    ];
    for (const cand of candidates) {
      if (typeof cand !== 'string' || !cand.trim()) continue;
      const cleaned = cand.trim().replace(/^exps?:\/\//i, '');
      const origin = normalizeMetroHostUriToOrigin(cleaned);
      if (origin) {
        cachedMetroOrigin = origin;
        return cachedMetroOrigin;
      }
    }
  } catch {
    // Ignore
  }

  cachedMetroOrigin = null;
  return null;
}

function flushDiagQueueToPc(): void {
  if (flushTimer) {
    clearTimeout(flushTimer);
    flushTimer = null;
  }
  if (pendingFlushQueue.length === 0) return;

  const origin = resolveMetroDevOrigin();
  if (!origin || typeof fetch !== 'function') {
    pendingFlushQueue = [];
    return;
  }

  const batch = pendingFlushQueue;
  pendingFlushQueue = [];

  void fetch(`${origin}/__cs_diag_log`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ entries: batch }),
  })
    .then((res) => {
      if (res.ok) {
        sinkSyncedCount += batch.length;
        sinkLastError = null;
        notifyListeners();
      } else {
        sinkLastError = `HTTP ${res.status}`;
        notifyListeners();
      }
    })
    .catch((err) => {
      sinkLastError = err instanceof Error ? err.message : String(err);
      notifyListeners();
    });
}

function enqueueForPcFile(entry: DiagLogEntry): void {
  const origin = resolveMetroDevOrigin();
  if (!origin || typeof fetch !== 'function') return;

  pendingFlushQueue.push(entry);
  if (entry.level === 'ERROR' || pendingFlushQueue.length >= 10) {
    flushDiagQueueToPc();
    return;
  }
  if (!flushTimer) {
    flushTimer = setTimeout(flushDiagQueueToPc, 50);
  }
}

export function getDiagSinkStatus(): DiagSinkStatus {
  return {
    metroOrigin: resolveMetroDevOrigin(),
    syncedCount: sinkSyncedCount,
    lastSyncError: sinkLastError,
  };
}

function notifyListeners(): void {
  for (const listener of listeners) {
    try {
      listener();
    } catch {
      // Ignore subscriber errors
    }
  }
}

function isVitestRuntime(): boolean {
  return (
    typeof process !== 'undefined' &&
    typeof process.env === 'object' &&
    Boolean(process.env?.VITEST)
  );
}

/**
 * Recursively redacts sensitive credential/PII fields while keeping all
 * order/item/wear/seed/price/status schema fields intact for debugging.
 */
export function redactSensitiveData(value: unknown, depth = 0): unknown {
  if (depth > 9) return '[MAX_DEPTH]';
  if (value === null || value === undefined) return value;
  if (typeof value !== 'object') return value;

  if (Array.isArray(value)) {
    return value.map((item) => redactSensitiveData(item, depth + 1));
  }

  const out: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
    if (SENSITIVE_KEY_RE.test(key)) {
      out[key] = '[REDACTED]';
    } else {
      out[key] = redactSensitiveData(val, depth + 1);
    }
  }
  return out;
}

function trimArraysForSample(value: unknown, depth = 0): unknown {
  if (depth > 9) return '[MAX_DEPTH]';
  if (value === null || value === undefined) return value;
  if (typeof value !== 'object') return value;

  if (Array.isArray(value)) {
    const sample = value
      .slice(0, 2)
      .map((item) => trimArraysForSample(item, depth + 1));
    if (value.length > 2) {
      sample.push(`__truncated__: +${value.length - 2} more items`);
    }
    return sample;
  }

  const out: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
    out[key] = trimArraysForSample(val, depth + 1);
  }
  return out;
}

/**
 * Produces a compact, redacted 2-item JSON schema sample suitable for
 * streaming to PC Metro console and viewing in-app.
 */
export function summarizePayloadForLog(
  payload: unknown,
  maxChars = 3500,
): string {
  if (typeof payload === 'string') {
    const safeText = redactSensitiveString(payload);
    return safeText.length > maxChars
      ? `${safeText.slice(0, maxChars)}\n... [truncated ${safeText.length - maxChars} chars]`
      : safeText;
  }
  try {
    const safe = trimArraysForSample(redactSensitiveData(payload));
    const pretty = JSON.stringify(safe, null, 2);
    if (!pretty) return '';
    return pretty.length > maxChars
      ? `${pretty.slice(0, maxChars)}\n... [truncated ${pretty.length - maxChars} chars]`
      : pretty;
  } catch (err) {
    return `[Unserializable payload: ${String(err)}]`;
  }
}

export function formatDiagTime(tsMs: number): string {
  const d = new Date(tsMs);
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const ss = String(d.getSeconds()).padStart(2, '0');
  const ms = String(d.getMilliseconds()).padStart(3, '0');
  return `${hh}:${mm}:${ss}.${ms}`;
}

/**
 * Records a structured diagnostic log entry into the in-memory ring buffer
 * and streams a readable `[CS_DIAG]` line to the Metro/console output.
 */
export function logDiag(
  level: DiagLevel,
  scope: DiagScope,
  message: string,
  detailObjOrString?: unknown,
): DiagLogEntry {
  const detail =
    detailObjOrString !== undefined && detailObjOrString !== null
      ? summarizePayloadForLog(detailObjOrString)
      : undefined;

  const entry: DiagLogEntry = {
    id: `diag-${Date.now()}-${++logSeq}`,
    ts: Date.now(),
    level,
    scope,
    message,
    detail,
  };

  logBuffer = [entry, ...logBuffer];
  if (logBuffer.length > MAX_LOGS) {
    logBuffer = logBuffer.slice(0, MAX_LOGS);
  }
  notifyListeners();
  enqueueForPcFile(entry);

  if (typeof __DEV__ !== 'undefined' && __DEV__ && !isVitestRuntime()) {
    const prefix = `[CS_DIAG][${formatDiagTime(entry.ts)}][${scope}][${level}] ${message}`;
    const output = detail ? `${prefix}\n${detail}` : prefix;
    if (level === 'ERROR') {
      console.error(output);
    } else if (level === 'WARN') {
      console.warn(output);
    } else {
      console.log(output);
    }
  }

  return entry;
}

export function getDiagLogs(): DiagLogEntry[] {
  return logBuffer;
}

export function clearDiagLogs(): void {
  logBuffer = [];
  pendingFlushQueue = [];
  sinkSyncedCount = 0;
  notifyListeners();

  const origin = resolveMetroDevOrigin();
  if (origin && typeof fetch === 'function') {
    void fetch(`${origin}/__cs_diag_log`, { method: 'DELETE' }).catch(() => {});
  }
}

export function subscribeDiagLogs(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function formatDiagLogsForExport(
  filter: DiagScope | 'ALL' | 'ERRORS' | 'API_MARKET' = 'ALL',
): string {
  const filtered = logBuffer.filter((entry) => {
    if (filter === 'ALL') return true;
    if (filter === 'ERRORS') return entry.level === 'ERROR' || entry.level === 'WARN';
    if (filter === 'API_MARKET') return entry.scope === 'API' || entry.scope === 'MARKET';
    return entry.scope === filter;
  });

  const header = `=== Virent 端侧诊断日志 (共 ${filtered.length} 条, 导出时间 ${new Date().toISOString()}) ===\n\n`;
  const body = filtered
    .map((e) => {
      const line = `[${formatDiagTime(e.ts)}][${e.scope}][${e.level}] ${e.message}`;
      return e.detail ? `${line}\n${e.detail}\n` : `${line}\n`;
    })
    .join('\n');

  return header + body;
}
