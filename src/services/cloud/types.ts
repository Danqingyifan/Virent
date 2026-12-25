export type CloudCapability =
  | 'MARKET_RENTAL_RANKING'
  | 'SKIN_LIQUIDITY_INSIGHT'
  | 'ENCRYPTED_CLOUD_SYNC';

export interface CloudServiceStatus {
  enabled: boolean;
  providerName: string;
  capabilities: CloudCapability[];
  endpoint: string | null;
}

export interface MarketRentalYieldRankItem {
  canonicalId: string;
  marketHashName: string;
  cnName: string;
  floorPriceCents: number;
  estimatedDailyRentCents: number;
  annualizedGrossYield: number;
  liquidityScore: number;
  updatedAt: number;
}

export interface SkinLiquidityInsight {
  canonicalId: string;
  avgDaysToRent: number;
  avgSaleTurnoverDays: number;
  bidFloorSpreadRatio: number;
  sampleSize: number;
  updatedAt: number;
}

export interface CloudBackupSyncStatus {
  supported: boolean;
  lastSyncedAt: number | null;
  revision: string | null;
}

export interface CloudService {
  getStatus(): CloudServiceStatus;
  hasCapability(capability: CloudCapability): boolean;
  fetchRentalYieldRanking(params?: {
    limit?: number;
    category?: string;
  }): Promise<MarketRentalYieldRankItem[]>;
  fetchSkinLiquidityInsight(
    canonicalId: string,
  ): Promise<SkinLiquidityInsight | null>;
  getBackupSyncStatus(): Promise<CloudBackupSyncStatus>;
}
