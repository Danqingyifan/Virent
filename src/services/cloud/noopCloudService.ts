import type {
  CloudBackupSyncStatus,
  CloudCapability,
  CloudService,
  CloudServiceStatus,
  MarketRentalYieldRankItem,
  SkinLiquidityInsight,
} from './types';

export class NoopCloudService implements CloudService {
  getStatus(): CloudServiceStatus {
    return {
      enabled: false,
      providerName: 'local-only',
      capabilities: [],
      endpoint: null,
    };
  }

  hasCapability(_capability: CloudCapability): boolean {
    return false;
  }

  async fetchRentalYieldRanking(_params?: {
    limit?: number;
    category?: string;
  }): Promise<MarketRentalYieldRankItem[]> {
    return [];
  }

  async fetchSkinLiquidityInsight(
    _canonicalId: string,
  ): Promise<SkinLiquidityInsight | null> {
    return null;
  }

  async getBackupSyncStatus(): Promise<CloudBackupSyncStatus> {
    return {
      supported: false,
      lastSyncedAt: null,
      revision: null,
    };
  }
}

export const noopCloudService = new NoopCloudService();
