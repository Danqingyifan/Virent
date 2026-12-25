import { describe, expect, it } from 'vitest';
import {
  computeFingerprintHash,
  countWearFractionDigits,
  hasHighPrecisionFingerprintTraits,
  normalizeWear,
  sanitizePaintSeed,
  sanitizePaintWear,
  sha256Hex,
} from '@/engine/fingerprint';

describe('fingerprint engine', () => {
  it('computes standard FIPS 180-4 SHA-256 hex digest accurately', () => {
    expect(sha256Hex('')).toBe(
      'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
    );
    expect(sha256Hex('abc')).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    );
  });

  it('truncates 14+ digit float strings to 10 digits without rounding drift', () => {
    // 11th digit is 9 — truncation must keep ...9102, NOT round up to ...9103
    expect(normalizeWear('0.15234891029999', 10)).toBe('0.1523489102');
    expect(normalizeWear('0.1523489102', 10)).toBe('0.1523489102');
    expect(normalizeWear('0.00012', 10)).toBe('0.0001200000');
    expect(normalizeWear('1.5e-5', 10)).toBe('0.0000150000');
    expect(normalizeWear('-0.1', 10)).toBeNull();
    expect(normalizeWear('1.2', 10)).toBeNull();
  });

  it('validates high-precision fingerprint trait criteria', () => {
    expect(countWearFractionDigits('0.15234891023487')).toBe(14);
    expect(countWearFractionDigits('0.1523')).toBe(4);
    expect(hasHighPrecisionFingerprintTraits(661, '0.15234891023487')).toBe(true);
    expect(hasHighPrecisionFingerprintTraits(661, '0.152348')).toBe(false);
    expect(hasHighPrecisionFingerprintTraits(null, '0.15234891023487')).toBe(false);
  });

  it('produces identical fingerprint across BUFF float32 and Steam float64 strings', () => {
    const steamHash = computeFingerprintHash(
      'ak47-vulcan-mw',
      412,
      '0.0894123456891234',
    );
    const uuypHash = computeFingerprintHash(
      'ak47-vulcan-mw',
      412,
      '0.089412345611',
    );
    expect(steamHash).toBe(uuypHash);

    const diffSeedHash = computeFingerprintHash(
      'ak47-vulcan-mw',
      413,
      '0.089412345611',
    );
    expect(diffSeedHash).not.toBe(steamHash);
  });

  it('sanitizes negative sentinel wears (-1.00000000000000) and placeholder seed 0 for non-wear items', () => {
    expect(sanitizePaintWear('-1.00000000000000')).toEqual({ raw: null, num: null });
    expect(sanitizePaintWear(-1)).toEqual({ raw: null, num: null });
    expect(sanitizePaintWear('1.5')).toEqual({ raw: null, num: null });
    expect(sanitizePaintWear('0.03125')).toEqual({ raw: '0.03125', num: 0.03125 });

    expect(sanitizePaintSeed(0, null)).toBeNull();
    expect(sanitizePaintSeed(0, 0.03125)).toBe(0);
    expect(sanitizePaintSeed(512, 0.03125)).toBe(512);
  });
});
