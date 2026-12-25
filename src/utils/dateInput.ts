/**
 * Shared YYYY-MM-DD / YYYY/M/D date input parsers for UI forms and filters.
 */

export function parseDateInputToSec(dateStr: string): number | null {
  const m = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/.exec(dateStr.trim());
  if (!m) return null;
  const y = Number(m[1]);
  const mon = Number(m[2]);
  const d = Number(m[3]);
  if (mon < 1 || mon > 12 || d < 1 || d > 31) return null;
  const dt = new Date(y, mon - 1, d, 12, 0, 0);
  if (
    dt.getFullYear() !== y ||
    dt.getMonth() !== mon - 1 ||
    dt.getDate() !== d
  ) {
    return null;
  }
  return Math.floor(dt.getTime() / 1000);
}

/**
 * Parses a YYYY-MM-DD string into local start-of-day (00:00:00) or end-of-day (23:59:59).
 * Returns `null` for empty input and `NaN` for invalid non-empty syntax.
 */
export function parseDateBoundarySec(
  raw: string,
  endOfDay: boolean,
): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(trimmed);
  if (!m) return Number.NaN;
  const y = Number(m[1]);
  const mon = Number(m[2]);
  const d = Number(m[3]);
  if (mon < 1 || mon > 12 || d < 1 || d > 31) return Number.NaN;
  const dt = endOfDay
    ? new Date(y, mon - 1, d, 23, 59, 59, 999)
    : new Date(y, mon - 1, d, 0, 0, 0, 0);
  if (!Number.isFinite(dt.getTime())) return Number.NaN;
  return Math.floor(dt.getTime() / 1000);
}

/**
 * Parses YYYY-MM-DD / YYYY/M/D into 12:00 CST (04:00 UTC), falling back to `fallbackSec` (or now).
 */
export function parseDateToSecCst(
  dateStr: string,
  fallbackSec?: number,
): number {
  const m = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/.exec(dateStr.trim());
  const fallback = fallbackSec ?? Math.floor(Date.now() / 1000);
  if (!m) return fallback;
  const ms = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 4, 0, 0);
  return Number.isFinite(ms) ? Math.floor(ms / 1000) : fallback;
}

/**
 * Strict nullable variant of `parseDateToSecCst` for manual order forms.
 */
export function parseDateInputToCstSec(dateStr: string): number | null {
  const m = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/.exec(dateStr.trim());
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const ms = Date.UTC(year, month - 1, day, 4, 0, 0);
  return Number.isFinite(ms) ? Math.floor(ms / 1000) : null;
}

/**
 * Formats calendar date parts (1-indexed month/day) as YYYY-MM-DD.
 */
export function formatDateYmd(
  year: number,
  month1To12: number,
  day: number,
): string {
  return `${year}-${String(month1To12).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/**
 * Parses a YYYY-MM-DD or YYYY/M/D string into validated calendar parts.
 */
export function parseYmdParts(
  dateStr: string,
): { year: number; month: number; day: number } | null {
  const m = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/.exec(dateStr.trim());
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const dt = new Date(year, month - 1, day);
  if (
    dt.getFullYear() !== year ||
    dt.getMonth() !== month - 1 ||
    dt.getDate() !== day
  ) {
    return null;
  }
  return { year, month, day };
}

/**
 * Builds a Monday-first calendar grid padded with `null` to complete 7-day rows.
 */
export function buildCalendarMonthCells(
  year: number,
  month1To12: number,
): (number | null)[] {
  const firstDayJs = new Date(year, month1To12 - 1, 1).getDay(); // 0=Sun..6=Sat
  const leadingNulls = (firstDayJs + 6) % 7; // 0=Mon..6=Sun
  const daysInMonth = new Date(year, month1To12, 0).getDate();
  const cells: (number | null)[] = [];
  for (let i = 0; i < leadingNulls; i++) cells.push(null);
  for (let d = 1; d <= daysInMonth; d++) cells.push(d);
  while (cells.length % 7 !== 0) cells.push(null);
  return cells;
}
