/**
 * Public facade barrel for financial calculation helpers.
 * Stage 4 separated C5 payload semantics (`c5Sublease.ts`), shared platform
 * fee policy (`platformFees.ts`), operational alerts (`portfolioAlerts.ts`),
 * and pure financial math (`src/engine/finance/*`).
 */
export {
  isC5SubleasedOrderObject,
  isC5SubleasedRentalPayload,
} from '@/adapters/platforms/c5Sublease';

export {
  DEFAULT_C5_SUBLEASE_REWARD_RATE,
  DEFAULT_FEE_CONFIG,
  DEFAULT_RENTAL_FEE_RATES,
  DEFAULT_SELL_FEE_RATES,
  DEFAULT_WITHDRAW_FEE_RATES,
  getC5SubleaseRewardRate,
  getEffectiveRentalFeeRate,
  getRentalFeeRateForPlatform,
  getSellFeeRateForPlatform,
  getWithdrawFeeRateForPlatform,
} from '@/engine/platformFees';

export { buildPortfolioTodoAlerts } from '@/engine/portfolioAlerts';

export {
  DEFAULT_USD_CNY_RATE,
  MAX_USD_CNY_RATE,
  MIN_USD_CNY_RATE,
  formatCents,
  formatPercent,
  getActiveDisplayCurrency,
  resetActiveDisplayCurrency,
  sanitizeDisplayCurrency,
  sanitizeUsdCnyRate,
  setActiveDisplayCurrency,
  yuanToCents,
} from '@/engine/finance/formatters';

export {
  computeAssetMetrics,
  mergeTimeIntervalsToDays,
} from '@/engine/finance/assetMetrics';

export {
  computeEstimatedNetExternalCapitalCents,
  computePortfolioSummary,
} from '@/engine/finance/portfolioSummary';

export {
  buildAssetPositionGroups,
  type HoldingSortKey,
} from '@/engine/finance/positionGrouping';
