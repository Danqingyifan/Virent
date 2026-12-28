import {
  PlatformAuthMode,
  PlatformCode,
  RentalStatus,
  TradeDirection,
  TradingPlatformCode,
} from '@/types/domain';

export interface WebViewShortcut {
  key: string;
  label: string;
  url: string;
}

export type WebViewSyncPlatform = TradingPlatformCode;
export type CapturedCategory = 'BUY' | 'SELL' | 'LEASE' | 'WALLET' | 'AUTO';
export type ExplicitCaptureCategory = Exclude<CapturedCategory, 'AUTO'>;

export interface CapturedHttpResponse {
  url?: string;
  method?: string;
  status?: number;
  ts?: number;
  payload: unknown;
}

export interface WebViewSessionAuth {
  headers?: Record<string, string>;
  cookie?: string;
}

export interface PlatformSyncStep {
  category: ExplicitCaptureCategory;
  url: string;
  autoPaginate: boolean;
  /** When true, skips WebView navigation for this step (used when native session fetcher handles it). */
  skipNavigation?: boolean;
}

export interface PlatformNativeFetchOptions {
  maxPages?: number;
  delayMs?: number;
  onProgress?: (page: number, fetchedItems: number) => void;
  shouldStop?: () => boolean;
  onComplete?: () => void;
}

export interface UnifiedTradeOrderDTO {
  platform: TradingPlatformCode;
  externalOrderId: string;
  direction: TradeDirection;
  marketHashName: string;
  cnName?: string;
  platformGoodsId?: string;
  steamAssetId?: string | null;
  originalSteamAssetId?: string | null;
  paintWearRaw?: string | null;
  paintSeed?: number | null;
  phaseTag?: string | null;
  grossAmountCents: number;
  feeCents: number;
  netAmountCents: number;
  tradeTime: number;
  rawPayloadJson: string;
}

export interface UnifiedRentalOrderDTO {
  platform: TradingPlatformCode;
  externalLeaseId: string;
  status: RentalStatus;
  marketHashName: string;
  cnName?: string;
  platformGoodsId?: string;
  steamAssetId?: string | null;
  originalSteamAssetId?: string | null;
  paintWearRaw?: string | null;
  paintSeed?: number | null;
  leaseDays: number;
  dailyRentCents: number;
  grossRentCents: number;
  platformFeeCents: number;
  isSubleased?: boolean;
  subleaseRewardCents?: number;
  netRentCents: number;
  depositCents: number;
  compensationCents: number;
  startTime: number;
  expectedEndTime: number;
  actualReturnTime?: number | null;
  cooldownEndTime?: number | null;
  sourceUpdatedAt?: number | null;
  rawPayloadJson: string;
}

export interface WalletBalanceDTO {
  platform: TradingPlatformCode;
  availableBalanceCents: number;
  frozenBalanceCents: number;
  pendingRentCents: number;
  fetchedAt: number;
}

/**
 * MVP Read-Only Platform Adapter Contract.
 * Strictly prohibits mutating/trading actions in Phase 1 to avoid fund risk & bot bans.
 */
export interface IPlatformReadAdapter {
  readonly platform: TradingPlatformCode;
  readonly authMode: PlatformAuthMode;
  readonly officialDomainWhitelist: readonly string[];

  fetchBuyOrders(sinceTimestampSec: number): Promise<UnifiedTradeOrderDTO[]>;
  fetchSellOrders(sinceTimestampSec: number): Promise<UnifiedTradeOrderDTO[]>;
  fetchRentalOrders(sinceTimestampSec: number): Promise<UnifiedRentalOrderDTO[]>;
  fetchWalletBalance(): Promise<WalletBalanceDTO>;
}

/**
 * Reserved v2.0 Write-Operation Platform Adapter Contract.
 * Separated from IPlatformReadAdapter so unified rent listing/delisting can be
 * added in v2.0 with mandatory safety price-guard thresholds without refactoring MVP.
 */
export interface RentListingParams {
  assetId: string;
  steamAssetId: string;
  shortLeaseDailyRentCents: number;
  longLeaseDailyRentCents?: number;
  depositCents: number;
  allowBuyout: boolean;
  buyoutPriceCents?: number;
  /** Safety guard: reject listing if deposit/buyout is >30% below market floor */
  marketFloorGuardCents: number;
}

export interface PlatformListingResult {
  platform: TradingPlatformCode;
  externalListingId: string;
  listedAt: number;
}

export interface IPlatformTradeAdapter {
  readonly platform: TradingPlatformCode;

  listForRent(params: RentListingParams): Promise<PlatformListingResult>;
  updateRentPrice(
    externalListingId: string,
    newDailyRentCents: number,
    newDepositCents?: number,
  ): Promise<void>;
  delistItem(externalListingId: string): Promise<void>;
}

export interface SteamInventoryItemDTO {
  steamAssetId: string;
  marketHashName: string;
  paintWearRaw?: string | null;
  paintSeed?: number | null;
  tradable: boolean;
  cooldownUntil: number | null;
}

export interface ISteamInventoryAdapter {
  readonly platform: Extract<PlatformCode, 'STEAM'>;
  fetchOwnerInventory(steamId64: string): Promise<SteamInventoryItemDTO[]>;
}
