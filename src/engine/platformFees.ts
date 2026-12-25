import { isC5SubleasedRentalPayload } from '@/adapters/platforms/c5Sublease';
import type {
  FeeConfig,
  PlatformCode,
  TradingPlatformCode,
  ValuationPlatform,
} from '@/types/domain';

export const DEFAULT_SELL_FEE_RATES: Record<TradingPlatformCode, number> = {
  BUFF: 0.025,
  UUYP: 0.02,
  C5: 0.02,
  ECO: 0.02,
};

export const DEFAULT_WITHDRAW_FEE_RATES: Record<TradingPlatformCode, number> = {
  BUFF: 0.01,
  UUYP: 0.01,
  C5: 0.01,
  ECO: 0.01,
};

export const DEFAULT_RENTAL_FEE_RATES: Record<
  'UUYP' | 'C5' | 'ECO' | 'BUFF',
  number
> = {
  UUYP: 0.2,
  C5: 0,
  ECO: 0,
  BUFF: 0,
};

export const DEFAULT_C5_SUBLEASE_REWARD_RATE = 0.05;

export const DEFAULT_FEE_CONFIG: FeeConfig = {
  sellFeeRate: 0.025,
  withdrawFeeRate: 0.01,
  deductWithdrawFeeInApr: true,
  sellFeeRates: { ...DEFAULT_SELL_FEE_RATES },
  withdrawFeeRates: { ...DEFAULT_WITHDRAW_FEE_RATES },
  rentalFeeRates: { ...DEFAULT_RENTAL_FEE_RATES },
  c5SubleaseRewardRate: DEFAULT_C5_SUBLEASE_REWARD_RATE,
};

function isTradingPlatformCode(
  platform: PlatformCode | ValuationPlatform | null | undefined,
): platform is TradingPlatformCode {
  return (
    platform === 'BUFF' ||
    platform === 'UUYP' ||
    platform === 'C5' ||
    platform === 'ECO'
  );
}

export function getSellFeeRateForPlatform(
  feeConfig: FeeConfig,
  platform?: PlatformCode | ValuationPlatform | null,
): number {
  if (platform === 'OFFLINE' || platform === 'MANUAL') {
    return 0;
  }
  if (isTradingPlatformCode(platform)) {
    const configured = feeConfig.sellFeeRates?.[platform];
    if (typeof configured === 'number' && Number.isFinite(configured)) {
      return Math.max(0, Math.min(0.2, configured));
    }
    if (
      feeConfig.sellFeeRates === undefined &&
      Number.isFinite(feeConfig.sellFeeRate) &&
      Math.abs(feeConfig.sellFeeRate - 0.025) > 1e-9
    ) {
      return Math.max(0, Math.min(0.2, feeConfig.sellFeeRate));
    }
    return DEFAULT_SELL_FEE_RATES[platform];
  }
  return Math.max(
    0,
    Math.min(0.2, Number.isFinite(feeConfig.sellFeeRate) ? feeConfig.sellFeeRate : 0.025),
  );
}

export function getWithdrawFeeRateForPlatform(
  feeConfig: FeeConfig,
  platform?: PlatformCode | ValuationPlatform | null,
): number {
  if (platform === 'OFFLINE' || platform === 'MANUAL') {
    return 0;
  }
  if (isTradingPlatformCode(platform)) {
    const configured = feeConfig.withdrawFeeRates?.[platform];
    if (typeof configured === 'number' && Number.isFinite(configured)) {
      return Math.max(0, Math.min(0.1, configured));
    }
    if (
      feeConfig.withdrawFeeRates === undefined &&
      Number.isFinite(feeConfig.withdrawFeeRate) &&
      Math.abs(feeConfig.withdrawFeeRate - 0.01) > 1e-9
    ) {
      return Math.max(0, Math.min(0.1, feeConfig.withdrawFeeRate));
    }
    return DEFAULT_WITHDRAW_FEE_RATES[platform];
  }
  return Math.max(
    0,
    Math.min(
      0.1,
      Number.isFinite(feeConfig.withdrawFeeRate) ? feeConfig.withdrawFeeRate : 0.01,
    ),
  );
}

export function getRentalFeeRateForPlatform(
  feeConfig: FeeConfig,
  platform: 'UUYP' | 'C5' | 'ECO' | 'BUFF',
): number {
  const configured = feeConfig.rentalFeeRates?.[platform];
  if (typeof configured === 'number' && Number.isFinite(configured)) {
    return Math.max(0, Math.min(0.5, configured));
  }
  return DEFAULT_RENTAL_FEE_RATES[platform] ?? 0;
}

export function getC5SubleaseRewardRate(feeConfig: FeeConfig): number {
  const configured = feeConfig.c5SubleaseRewardRate;
  if (typeof configured === 'number' && Number.isFinite(configured)) {
    return Math.max(0, Math.min(0.5, configured));
  }
  return DEFAULT_C5_SUBLEASE_REWARD_RATE;
}

export function getEffectiveRentalFeeRate(
  feeConfig: FeeConfig,
  platform: PlatformCode,
  rawPayloadJson?: string | null,
  externalLeaseId?: string | null,
): number {
  const base = isTradingPlatformCode(platform)
    ? getRentalFeeRateForPlatform(feeConfig, platform)
    : 0;
  const extra =
    platform === 'C5' && isC5SubleasedRentalPayload(rawPayloadJson, externalLeaseId)
      ? getC5SubleaseRewardRate(feeConfig)
      : 0;
  return Math.max(0, Math.min(0.8, base + extra));
}
