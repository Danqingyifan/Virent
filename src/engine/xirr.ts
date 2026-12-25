import { CashflowRecord } from '@/types/domain';

export interface XirrCashflowPoint {
  amountCents: number;
  timestampSec: number;
}

const SECONDS_PER_YEAR = 365 * 86400;
const NEWTON_MAX_ITER = 100;
const BISECTION_MAX_ITER = 100;
const TOLERANCE = 1e-7;
const MIN_RATE = -0.99;
const MAX_RATE = 10.0;

function npvAndDerivative(
  flows: { amountYuan: number; yearFrac: number }[],
  rate: number,
): { npv: number; derivative: number } {
  const base = 1 + rate;
  if (base <= 0) {
    return { npv: Number.NaN, derivative: Number.NaN };
  }

  let npv = 0;
  let derivative = 0;

  for (const f of flows) {
    const discount = Math.pow(base, f.yearFrac);
    if (!Number.isFinite(discount) || discount === 0) {
      return { npv: Number.NaN, derivative: Number.NaN };
    }
    npv += f.amountYuan / discount;
    if (f.yearFrac !== 0) {
      derivative -= (f.yearFrac * f.amountYuan) / (discount * base);
    }
  }

  return { npv, derivative };
}

function npvOnly(
  flows: { amountYuan: number; yearFrac: number }[],
  rate: number,
): number {
  const base = 1 + rate;
  if (base <= 0) return Number.NaN;
  let npv = 0;
  for (const f of flows) {
    const discount = Math.pow(base, f.yearFrac);
    if (!Number.isFinite(discount) || discount === 0) return Number.NaN;
    npv += f.amountYuan / discount;
  }
  return npv;
}

function solveByBisection(
  flows: { amountYuan: number; yearFrac: number }[],
): number | null {
  // Coarse-to-fine bracket scan across [-0.99, 10.0]
  const grid: number[] = [];
  for (let r = -0.99; r < 0; r += 0.03) grid.push(r);
  for (let r = 0; r <= 2.0; r += 0.05) grid.push(r);
  for (let r = 2.25; r <= MAX_RATE; r += 0.25) grid.push(r);
  if (grid[grid.length - 1] !== MAX_RATE) grid.push(MAX_RATE);

  let low: number | null = null;
  let high: number | null = null;
  let fLow = 0;

  for (let i = 0; i < grid.length - 1; i++) {
    const a = grid[i];
    const b = grid[i + 1];
    const fa = npvOnly(flows, a);
    const fb = npvOnly(flows, b);
    if (!Number.isFinite(fa) || !Number.isFinite(fb)) continue;
    if (Math.abs(fa) < TOLERANCE) return a;
    if (Math.abs(fb) < TOLERANCE) return b;
    if ((fa > 0 && fb < 0) || (fa < 0 && fb > 0)) {
      low = a;
      high = b;
      fLow = fa;
      break;
    }
  }

  if (low === null || high === null) return null;

  let lo: number = low;
  let hi: number = high;

  for (let iter = 0; iter < BISECTION_MAX_ITER; iter++) {
    const mid: number = (lo + hi) / 2;
    const fMid = npvOnly(flows, mid);
    if (!Number.isFinite(fMid)) return null;
    if (Math.abs(fMid) < TOLERANCE || Math.abs(hi - lo) < TOLERANCE) {
      return mid;
    }
    if ((fLow > 0 && fMid > 0) || (fLow < 0 && fMid < 0)) {
      lo = mid;
      fLow = fMid;
    } else {
      hi = mid;
    }
  }

  return (lo + hi) / 2;
}

/**
 * Financial-grade XIRR solver (Section 7.7 of TECHNICAL_DESIGN.md).
 * Primary: Newton-Raphson (r0 = 0.15, max 100 steps, tol = 1e-7).
 * Fallback: Bracketed Bisection on [-0.99, 10.0] to guarantee convergence.
 */
export function calculateXirr(flows: XirrCashflowPoint[]): number | null {
  const nonZero = flows.filter(
    (f) =>
      Number.isFinite(f.amountCents) &&
      Number.isFinite(f.timestampSec) &&
      f.amountCents !== 0,
  );
  if (nonZero.length < 2) return null;

  let hasPos = false;
  let hasNeg = false;
  for (const f of nonZero) {
    if (f.amountCents > 0) hasPos = true;
    if (f.amountCents < 0) hasNeg = true;
  }
  if (!hasPos || !hasNeg) return null;

  const sorted = [...nonZero].sort((a, b) => a.timestampSec - b.timestampSec);
  const t0 = sorted[0].timestampSec;
  const tLast = sorted[sorted.length - 1].timestampSec;
  if (tLast - t0 < 86400) return null;

  const prepared = sorted.map((f) => ({
    amountYuan: f.amountCents / 100,
    yearFrac: (f.timestampSec - t0) / SECONDS_PER_YEAR,
  }));
  const sumAbsYuan = prepared.reduce((sum, f) => sum + Math.abs(f.amountYuan), 0);
  const scaledNpvTol = Math.max(1e-4, sumAbsYuan * 1e-6);

  let rate = 0.15;
  for (let iter = 0; iter < NEWTON_MAX_ITER; iter++) {
    const { npv, derivative } = npvAndDerivative(prepared, rate);
    if (!Number.isFinite(npv) || !Number.isFinite(derivative)) {
      break;
    }
    if (Math.abs(npv) < TOLERANCE) {
      if (rate >= MIN_RATE && rate <= MAX_RATE) return rate;
      break;
    }
    if (Math.abs(derivative) < 1e-12) {
      break;
    }

    let nextRate = rate - npv / derivative;
    if (nextRate <= MIN_RATE) {
      nextRate = (rate + MIN_RATE) / 2;
    } else if (nextRate > MAX_RATE * 2) {
      break;
    }

    if (Math.abs(nextRate - rate) < TOLERANCE) {
      const check = npvOnly(prepared, nextRate);
      if (Number.isFinite(check) && Math.abs(check) < scaledNpvTol) {
        if (nextRate >= MIN_RATE && nextRate <= MAX_RATE) return nextRate;
      }
      break;
    }
    rate = nextRate;
  }

  return solveByBisection(prepared);
}

/**
 * Constructs full XIRR cashflow series from ledger rows + terminal valuation
 * (unsettled skins current valuation + pending rent in transit).
 */
export function buildPortfolioXirrCashflows(
  cashflowRows: CashflowRecord[],
  terminalValueCents: number,
  nowSec: number,
): XirrCashflowPoint[] {
  const points: XirrCashflowPoint[] = cashflowRows.map((row) => ({
    amountCents: row.amountCents,
    timestampSec: row.flowTime,
  }));

  if (terminalValueCents > 0) {
    points.push({
      amountCents: terminalValueCents,
      timestampSec: nowSec,
    });
  }

  return points;
}
