import { describe, expect, it } from 'vitest';
import {
  aggregatePortfolioBuckets,
  resolveAssetStatus,
} from '@/engine/stateMachine';
import {
  AssetRecord,
  PlatformAccountRecord,
  PriceSnapshotRecord,
  RentalOrderRecord,
} from '@/types/domain';

const DAY = 86400;
const NOW = 1_750_000_000;

function makeRental(overrides: Partial<RentalOrderRecord>): RentalOrderRecord {
  return {
    id: 'r-1',
    platform: 'UUYP',
    externalLeaseId: 'uu-1',
    assetId: 'a-1',
    canonicalId: 'bfk-doppler-fn',
    matchConfidence: 'EXACT',
    status: 'ACTIVE',
    leaseDays: 8,
    dailyRentCents: 1500,
    grossRentCents: 12000,
    platformFeeCents: 1200,
    netRentCents: 10800,
    depositCents: 1200000,
    compensationCents: 0,
    startTime: NOW - 8 * DAY,
    expectedEndTime: NOW,
    actualReturnTime: null,
    cooldownEndTime: null,
    rawPayloadJson: null,
    createdAt: NOW - 8 * DAY,
    updatedAt: NOW - 8 * DAY,
    ...overrides,
  };
}

describe('five-state lifecycle state machine & anti-double-counting', () => {
  it('overrides stale RENTING status with COOLDOWN when Steam confirms fresh return', () => {
    const staleActiveRental = makeRental({ status: 'ACTIVE', startTime: NOW - 8 * DAY });
    const result = resolveAssetStatus(
      {
        currentStatus: 'RENTING',
        settledType: null,
        existingCooldownUntil: null,
        isListed: false,
        rentals: [staleActiveRental],
        steamScan: {
          inOwnerInventory: true,
          steamCooldownUntil: NOW + 7 * DAY,
        },
      },
      NOW,
    );

    expect(result.status).toBe('COOLDOWN');
    expect(result.cooldownUntil).toBe(NOW + 7 * DAY);
  });

  it('auto-unlocks expired COOLDOWN to IN_INVENTORY', () => {
    const result = resolveAssetStatus(
      {
        currentStatus: 'COOLDOWN',
        settledType: null,
        existingCooldownUntil: NOW - 60,
        isListed: false,
        rentals: [],
      },
      NOW,
    );

    expect(result.status).toBe('IN_INVENTORY');
    expect(result.cooldownUntil).toBeNull();
  });

  it('prioritizes SETTLED over any other status', () => {
    const result = resolveAssetStatus(
      {
        currentStatus: 'RENTING',
        settledType: 'BOUGHT_OUT',
        existingCooldownUntil: NOW + 5 * DAY,
        isListed: true,
        rentals: [makeRental({ status: 'BOUGHT_OUT' })],
      },
      NOW,
    );

    expect(result.status).toBe('SETTLED');
  });

  it('does not force SETTLED purely from synced rental statuses when settledType is null', () => {
    const result = resolveAssetStatus(
      {
        currentStatus: 'IN_INVENTORY',
        settledType: null,
        existingCooldownUntil: null,
        isListed: false,
        rentals: [
          makeRental({ id: 'r-old', status: 'COMPENSATED', startTime: NOW - 30 * DAY }),
          makeRental({ id: 'r-bought', status: 'BOUGHT_OUT', startTime: NOW - 20 * DAY }),
          makeRental({ id: 'r-active', status: 'ACTIVE', startTime: NOW - 2 * DAY }),
        ],
      },
      NOW,
    );

    expect(result.status).toBe('RENTING');
    expect(result.cooldownUntil).toBeNull();
  });

  it('aggregates unsettled cards once each and excludes SETTLED from active NAV', () => {
    const baseAsset: AssetRecord = {
      id: 'a-1',
      canonicalId: 'bfk-doppler-fn',
      fingerprintHash: null,
      paintWearRaw: '0.0123',
      paintWear: 0.0123,
      paintSeed: 100,
      phaseTag: 'Phase 2',
      stickersJson: null,
      currentSteamAssetId: null,
      status: 'RENTING',
      costSource: 'SYNCED',
      purchasePlatform: 'BUFF',
      purchaseOrderId: null,
      purchaseTime: NOW - 60 * DAY,
      purchaseCostCents: 800000,
      targetDailyRentCents: 1100,
      cooldownUntil: null,
      settledType: null,
      settledTime: null,
      settledNetCents: null,
      notes: null,
      createdAt: NOW - 60 * DAY,
      updatedAt: NOW,
    };

    const assets: AssetRecord[] = [
      baseAsset,
      { ...baseAsset, id: 'a-1' }, // duplicate ID guard check
      { ...baseAsset, id: 'a-2', status: 'COOLDOWN', cooldownUntil: NOW + 3 * DAY },
      {
        ...baseAsset,
        id: 'a-3',
        status: 'SETTLED',
        settledType: 'SOLD',
        settledTime: NOW - 2 * DAY,
        settledNetCents: 850000,
      },
    ];

    const priceMap: Record<string, PriceSnapshotRecord> = {
      'bfk-doppler-fn': {
        canonicalId: 'bfk-doppler-fn',
        primaryPlatform: 'BUFF',
        sellFloorCents: 820000,
        buyBidCents: 800000,
        platformPrices: {},
        providerSource: 'SEED',
        fetchedAt: NOW,
      },
    };

    const accounts: PlatformAccountRecord[] = [
      {
        id: 'UUYP',
        platform: 'UUYP',
        authMode: 'WEBVIEW',
        secureCredKey: null,
        displayAccountName: 'Demo',
        isConnected: true,
        availableBalanceCents: 50000,
        frozenBalanceCents: 10000,
        pendingRentCents: 12000,
        lastSyncOrderTime: NOW,
        lastSyncedAt: NOW,
        updatedAt: NOW,
      },
    ];

    const buckets = aggregatePortfolioBuckets(assets, priceMap, accounts, 0.025, 0.01);

    expect(buckets.activeCount).toBe(2);
    expect(buckets.settledCount).toBe(1);
    expect(buckets.rentingCents).toBe(820000);
    expect(buckets.cooldownCents).toBe(820000);
    expect(buckets.activeItemsFloorCents).toBe(1640000);
    expect(buckets.cashTotalCents).toBe(62000);
  });
});
