const MIN_VALID_UNIX_SEC = 946684800; // 2000-01-01T00:00:00Z

export function toCents(raw: unknown): number {
  if (raw === null || raw === undefined || raw === '') return 0;
  const num =
    typeof raw === 'number'
      ? raw
      : Number(String(raw).replace(/[¥￥,\s]/g, ''));
  if (!Number.isFinite(num) || num < 0) return 0;
  return Math.round(num * 100);
}

/**
 * Parses values that may arrive as integer fen (cents) or decimal yuan strings/numbers.
 */
export function toCentsFromFenOrYuan(raw: unknown): number {
  if (raw === null || raw === undefined || raw === '') return 0;
  if (typeof raw === 'string' && raw.includes('.')) {
    return toCents(raw);
  }
  const num =
    typeof raw === 'number'
      ? raw
      : Number(String(raw).replace(/[¥￥,\s]/g, ''));
  if (!Number.isFinite(num) || num < 0) return 0;
  if (!Number.isInteger(num)) {
    return Math.round(num * 100);
  }
  return Math.round(num);
}

/**
 * Converts numeric/string Unix timestamps (sec or ms) or date strings into Unix seconds.
 * Bare `YYYY-MM-DD HH:mm(:ss)` strings are interpreted as CST (+08:00), and .NET zero
 * dates (`0001-...`) fall back cleanly to `fallbackSec`.
 */
export function toUnixSec(
  raw: unknown,
  fallbackSec: number,
  options?: { minValidSec?: number },
): number {
  const minValid = options?.minValidSec ?? 1;
  if (raw === null || raw === undefined || raw === '') return fallbackSec;

  const normalizeNum = (val: number): number | null => {
    if (!Number.isFinite(val) || val <= 0) return null;
    const sec = val > 1e12 ? Math.floor(val / 1000) : Math.floor(val);
    return sec >= minValid ? sec : null;
  };

  if (typeof raw === 'number') {
    return normalizeNum(raw) ?? fallbackSec;
  }
  const asNum = Number(raw);
  if (Number.isFinite(asNum) && asNum > 0) {
    return normalizeNum(asNum) ?? fallbackSec;
  }
  const str = String(raw).trim();
  if (!str || str.startsWith('0001-')) return fallbackSec;

  const hasTz = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(str);
  let normalized = str;
  const dtMatch = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[\sT](\d{1,2}):(\d{2})(?::(\d{2}))?(?:\.\d+)?)?/.exec(str);
  if (dtMatch && !hasTz) {
    const [, y, m, d, hh, mm, ss] = dtMatch;
    const pad = (v: string) => v.padStart(2, '0');
    normalized = hh !== undefined
      ? `${y}-${pad(m)}-${pad(d)}T${pad(hh)}:${mm}:${ss ?? '00'}+08:00`
      : `${y}-${pad(m)}-${pad(d)}T00:00:00+08:00`;
  } else if (/^\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}/.test(str)) {
    normalized = str.replace(/\s+/, 'T');
  }
  const parsed = Date.parse(normalized);
  if (Number.isFinite(parsed) && parsed > 0) {
    const sec = Math.floor(parsed / 1000);
    return sec >= minValid ? sec : fallbackSec;
  }
  return fallbackSec;
}

export const DEFAULT_MIN_VALID_UNIX_SEC = MIN_VALID_UNIX_SEC;

/**
 * Recursively locates the first non-empty array of record objects across priority
 * wrapper keys, falling back to any nested object array if none match.
 */
export function extractRecordList(
  rawJson: unknown,
  priorityKeys: readonly string[],
  depth = 0,
  maxDepth = 3,
): Record<string, unknown>[] {
  if (!rawJson || typeof rawJson !== 'object' || depth > maxDepth) return [];
  if (Array.isArray(rawJson)) {
    return rawJson.filter(
      (x): x is Record<string, unknown> => Boolean(x && typeof x === 'object'),
    );
  }
  const rec = rawJson as Record<string, unknown>;
  for (const k of priorityKeys) {
    const val = rec[k];
    if (Array.isArray(val) && val.length > 0 && typeof val[0] === 'object') {
      return val.filter(
        (x): x is Record<string, unknown> => Boolean(x && typeof x === 'object'),
      );
    }
  }
  for (const k of priorityKeys) {
    const val = rec[k];
    if (val && typeof val === 'object' && !Array.isArray(val)) {
      const nested = extractRecordList(val, priorityKeys, depth + 1, maxDepth);
      if (nested.length > 0) return nested;
    }
  }
  for (const val of Object.values(rec)) {
    if (Array.isArray(val) && val.length > 0 && typeof val[0] === 'object') {
      return val.filter(
        (x): x is Record<string, unknown> => Boolean(x && typeof x === 'object'),
      );
    }
  }
  return [];
}

export function readSteamAssetId(value: unknown): string | null {
  if (typeof value === 'string' && /^[1-9]\d*$/.test(value)) return value;
  if (typeof value === 'number' && Number.isSafeInteger(value) && value > 0) {
    return String(value);
  }
  return null;
}
