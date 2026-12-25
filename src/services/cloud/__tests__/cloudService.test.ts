import { afterEach, describe, expect, it } from 'vitest';
import {
  type CloudService,
  getCloudService,
  noopCloudService,
  registerCloudService,
  resetCloudService,
} from '../index';

describe('CloudService Open Core boundary', () => {
  afterEach(() => {
    resetCloudService();
  });

  it('defaults to local-only NoopCloudService', async () => {
    const service = getCloudService();
    expect(service).toBe(noopCloudService);
    expect(service.getStatus()).toEqual({
      enabled: false,
      providerName: 'local-only',
      capabilities: [],
      endpoint: null,
    });
    expect(service.hasCapability('MARKET_RENTAL_RANKING')).toBe(false);
    expect(service.hasCapability('SKIN_LIQUIDITY_INSIGHT')).toBe(false);
    expect(service.hasCapability('ENCRYPTED_CLOUD_SYNC')).toBe(false);
    expect(await service.fetchRentalYieldRanking({ limit: 10 })).toEqual([]);
    expect(await service.fetchSkinLiquidityInsight('ak47-redline-ft')).toBeNull();
    expect(await service.getBackupSyncStatus()).toEqual({
      supported: false,
      lastSyncedAt: null,
      revision: null,
    });
  });

  it('allows registering a custom CloudService provider and resetting back', async () => {
    const mockProvider: CloudService = {
      getStatus: () => ({
        enabled: true,
        providerName: 'mock-cloud',
        capabilities: ['MARKET_RENTAL_RANKING'],
        endpoint: 'https://cloud.example.com',
      }),
      hasCapability: (capability) => capability === 'MARKET_RENTAL_RANKING',
      fetchRentalYieldRanking: async () => [
        {
          canonicalId: 'ak47-redline-ft',
          marketHashName: 'AK-47 | Redline (Field-Tested)',
          cnName: 'AK-47 | 红线 (久经沙场)',
          floorPriceCents: 18500,
          estimatedDailyRentCents: 20,
          annualizedGrossYield: 0.3946,
          liquidityScore: 92,
          updatedAt: 1700000000,
        },
      ],
      fetchSkinLiquidityInsight: async () => null,
      getBackupSyncStatus: async () => ({
        supported: true,
        lastSyncedAt: 1700000000,
        revision: 'rev-1',
      }),
    };

    registerCloudService(mockProvider);
    expect(getCloudService()).toBe(mockProvider);
    expect(getCloudService().hasCapability('MARKET_RENTAL_RANKING')).toBe(true);
    expect(await getCloudService().fetchRentalYieldRanking()).toHaveLength(1);
    expect(await getCloudService().getBackupSyncStatus()).toEqual({
      supported: true,
      lastSyncedAt: 1700000000,
      revision: 'rev-1',
    });

    resetCloudService();
    expect(getCloudService()).toBe(noopCloudService);
  });
});
