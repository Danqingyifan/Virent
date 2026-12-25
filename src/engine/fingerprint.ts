// CS2 wear float normalization & physical fingerprint hashing engine.
import {
  bytesToUtf8,
  sha256Bytes,
  sha256Hex,
  utf8ToBytes,
} from '@/infra/crypto/sha256';

export { bytesToUtf8, sha256Bytes, sha256Hex, utf8ToBytes };

/**
 * Expands a positive decimal or scientific notation string (e.g., "1.5e-5") into
 * a plain decimal string without floating-point rounding drift.
 */
function expandDecimalString(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  const sciMatch = trimmed.match(/^(?:(\d+)(?:\.(\d+))?|\.(\d+))[eE]([+-]?\d+)$/);
  if (sciMatch) {
    const intPart = sciMatch[1] ?? '0';
    const fracPart = sciMatch[2] ?? sciMatch[3] ?? '';
    const exp = Number.parseInt(sciMatch[4], 10);
    if (!Number.isFinite(exp) || Math.abs(exp) > 64) return null;
    const allDigits = intPart + fracPart;
    const decimalPos = intPart.length + exp;

    if (decimalPos <= 0) {
      return `0.${'0'.repeat(-decimalPos)}${allDigits}`;
    }
    if (decimalPos >= allDigits.length) {
      return `${allDigits}${'0'.repeat(decimalPos - allDigits.length)}.0`;
    }
    return `${allDigits.slice(0, decimalPos)}.${allDigits.slice(decimalPos)}`;
  }

  if (/^\.\d+$/.test(trimmed)) {
    return `0${trimmed}`;
  }
  if (/^\d+(\.\d+)?$/.test(trimmed)) {
    return trimmed;
  }
  return null;
}

/**
 * Truncates CS2 float wear string to `digits` decimal places WITHOUT rounding,
 * eliminating float32 vs float64 serialization drift across BUFF/UUYP/Steam.
 */
export function normalizeWear(
  rawWear: string | number | null | undefined,
  digits = 10,
): string | null {
  if (rawWear === null || rawWear === undefined) return null;
  const rawStr = typeof rawWear === 'number' ? rawWear.toString() : rawWear;
  const expanded = expandDecimalString(rawStr);
  if (!expanded) return null;

  const num = Number(expanded);
  if (!Number.isFinite(num) || num < 0 || num > 1) return null;

  const [rawInt, rawFrac = ''] = expanded.split('.');
  const cleanInt = rawInt.replace(/^0+(?=\d)/, '') || '0';
  const truncatedFrac = rawFrac.slice(0, digits).padEnd(digits, '0');
  return `${cleanInt}.${truncatedFrac}`;
}

export function countWearFractionDigits(
  rawWear: string | null | undefined,
): number {
  if (!rawWear) return 0;
  const expanded = expandDecimalString(rawWear);
  if (!expanded) return 0;
  const parts = expanded.split('.');
  return parts[1]?.length ?? 0;
}

export function hasHighPrecisionFingerprintTraits(
  paintSeed: number | null | undefined,
  rawWear: string | null | undefined,
  minFractionDigits = 10,
): boolean {
  if (paintSeed === null || paintSeed === undefined) return false;
  if (!Number.isInteger(paintSeed) || paintSeed < 0 || paintSeed > 1000) {
    return false;
  }
  return countWearFractionDigits(rawWear) >= minFractionDigits;
}

export function computeFingerprintHash(
  canonicalId: string,
  paintSeed: number,
  rawWear: string,
): string {
  const normalized = normalizeWear(rawWear, 10);
  if (!normalized) {
    throw new Error(`Invalid wear value for fingerprint: ${rawWear}`);
  }
  return sha256Hex(`${canonicalId}:${paintSeed}:${normalized}`);
}

/**
 * Sanitizes CS2 float wear values from trading platforms.
 * Non-wear items (Agents, Stickers, Music Kits, Cases, Charms) often arrive with
 * sentinel values like "-1" or "-1.00000000000000"; any value outside [0, 1] is null.
 */
export function sanitizePaintWear(
  rawWear: string | number | null | undefined,
): { raw: string | null; num: number | null } {
  if (rawWear === null || rawWear === undefined) {
    return { raw: null, num: null };
  }
  const str = String(rawWear).trim();
  if (!str) return { raw: null, num: null };
  const num = Number(str);
  if (!Number.isFinite(num) || num < 0 || num > 1) {
    return { raw: null, num: null };
  }
  return { raw: str, num };
}

/**
 * Sanitizes CS2 paintSeed (0..1000). For non-wear items (wearNum === null),
 * platforms typically emit placeholder paintSeed = 0, which should be treated as null.
 */
export function sanitizePaintSeed(
  rawSeed: number | string | null | undefined,
  wearNum: number | null,
): number | null {
  if (rawSeed === null || rawSeed === undefined || rawSeed === '') return null;
  const num = typeof rawSeed === 'number' ? rawSeed : Number.parseInt(String(rawSeed), 10);
  if (!Number.isInteger(num) || num < 0 || num > 1000) return null;
  if (wearNum === null && num === 0) return null;
  return num;
}
