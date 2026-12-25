import { describe, expect, it } from 'vitest';
import { computeFingerprintHash } from '@/engine/fingerprint';
import { compatibleItemNames } from '@/engine/itemIdentity';
import { matchIncomingItemToAsset } from '@/engine/matcher';
import { AssetRecord, RentalOrderRecord } from '@/types/domain';

const DAY = 86400;
const BASE_TS = 1_750_000_000;

function makeAsset(overrides: Partial<AssetRecord>): AssetRecord {
  return {
    id: 'asset-1',
    canonicalId: 'ak47-vulcan-mw',
    fingerprintHash: null,
    paintWearRaw: '0.08941234567891',
    paintWear: 0.08941234567891,
    paintSeed: 412,
    phaseTag: null,
    stickersJson: null,
    currentSteamAssetId: 'steam-1001',
    status: 'IN_INVENTORY',
    costSource: 'SYNCED',
    purchasePlatform: 'BUFF',
    purchaseOrderId: 'ord-1',
    purchaseTime: BASE_TS - 30 * DAY,
    purchaseCostCents: 215000,
    targetDailyRentCents: 260,
    cooldownUntil: null,
    settledType: null,
    settledTime: null,
    settledNetCents: null,
    notes: null,
    createdAt: BASE_TS - 30 * DAY,
    updatedAt: BASE_TS - 30 * DAY,
    ...overrides,
  };
}

describe('three-tier matcher engine', () => {
  it('Tier 1: matches exact fingerprint across changing Steam assetid', () => {
    const fp = computeFingerprintHash('ak47-vulcan-mw', 412, '0.08941234567891');
    const asset = makeAsset({ id: 'asset-vulcan', fingerprintHash: fp });

    const decision = matchIncomingItemToAsset(
      {
        sourceType: 'RENTAL',
        canonicalId: 'ak47-vulcan-mw',
        paintSeed: 412,
        paintWearRaw: '0.089412345601', // same 10-digit prefix, different tail
        eventTime: BASE_TS - 5 * DAY,
      },
      [asset],
    );

    expect(decision.kind).toBe('MATCHED');
    if (decision.kind === 'MATCHED') {
      expect(decision.assetId).toBe('asset-vulcan');
      expect(decision.confidence).toBe('EXACT');
    }
  });

  it('Tier 2: auto-matches unique singleton candidate when platform truncates wear and omits seed', () => {
    const asset = makeAsset({ id: 'asset-singleton' });

    const decision = matchIncomingItemToAsset(
      {
        sourceType: 'RENTAL',
        canonicalId: 'ak47-vulcan-mw',
        paintSeed: null,
        paintWearRaw: '0.0894',
        paintWear: 0.0894,
        eventTime: BASE_TS - 3 * DAY,
        leaseStartTime: BASE_TS - 3 * DAY,
        leaseEndTime: BASE_TS + 5 * DAY,
      },
      [asset],
    );

    expect(decision.kind).toBe('MATCHED');
    if (decision.kind === 'MATCHED') {
      expect(decision.assetId).toBe('asset-singleton');
      expect(decision.confidence).toBe('FUZZY_AUTO');
    }
  });

  it('Tier 2: asks for user confirmation when >= 2 identical-wear skins match', () => {
    const a1 = makeAsset({ id: 'asset-a', paintWear: 0.08941, paintSeed: 101 });
    const a2 = makeAsset({ id: 'asset-b', paintWear: 0.08943, paintSeed: 202 });

    const decision = matchIncomingItemToAsset(
      {
        sourceType: 'RENTAL',
        canonicalId: 'ak47-vulcan-mw',
        paintSeed: null,
        paintWear: 0.0894,
        eventTime: BASE_TS - 2 * DAY,
      },
      [a1, a2],
    );

    expect(decision.kind).toBe('NEEDS_CONFIRMATION');
    if (decision.kind === 'NEEDS_CONFIRMATION') {
      expect(decision.candidateAssetIds).toEqual(['asset-a', 'asset-b']);
    }
  });

  it('Tier 2: disambiguates two similar skins via non-overlapping rental schedule', () => {
    const a1 = makeAsset({ id: 'asset-busy', paintWear: 0.08941, paintSeed: 101 });
    const a2 = makeAsset({ id: 'asset-free', paintWear: 0.08943, paintSeed: 202 });

    const existingRental: RentalOrderRecord = {
      id: 'rent-1',
      platform: 'UUYP',
      externalLeaseId: 'ext-1',
      assetId: 'asset-busy',
      canonicalId: 'ak47-vulcan-mw',
      matchConfidence: 'EXACT',
      status: 'ACTIVE',
      leaseDays: 8,
      dailyRentCents: 260,
      grossRentCents: 2080,
      platformFeeCents: 208,
      netRentCents: 1872,
      depositCents: 230000,
      compensationCents: 0,
      startTime: BASE_TS - 4 * DAY,
      expectedEndTime: BASE_TS + 4 * DAY,
      actualReturnTime: null,
      cooldownEndTime: null,
      rawPayloadJson: null,
      createdAt: BASE_TS - 4 * DAY,
      updatedAt: BASE_TS - 4 * DAY,
    };

    const decision = matchIncomingItemToAsset(
      {
        sourceType: 'RENTAL',
        canonicalId: 'ak47-vulcan-mw',
        paintSeed: null,
        paintWear: 0.0894,
        eventTime: BASE_TS - 2 * DAY,
        leaseStartTime: BASE_TS - 2 * DAY,
        leaseEndTime: BASE_TS + 6 * DAY,
      },
      [a1, a2],
      { 'asset-busy': [existingRental] },
    );

    expect(decision.kind).toBe('MATCHED');
    if (decision.kind === 'MATCHED') {
      expect(decision.assetId).toBe('asset-free');
    }
  });

  it('Tier 3: creates orphan UNLINKED card when rental has no matching purchase', () => {
    const decision = matchIncomingItemToAsset(
      {
        sourceType: 'RENTAL',
        canonicalId: 'awp-asiimov-ft',
        paintWear: 0.2512,
        eventTime: BASE_TS,
      },
      [],
    );

    expect(decision.kind).toBe('CREATE_ORPHAN_UNLINKED');
  });

  it('Tier 2 FIFO: auto-matches fungible wearless items (cases/stickers) without manual confirmation', () => {
    const newerCase = makeAsset({
      id: 'case-newer',
      canonicalId: 'kilowatt-case',
      fingerprintHash: null,
      paintWearRaw: null,
      paintWear: null,
      paintSeed: null,
      purchaseTime: BASE_TS - 5 * DAY,
    });
    const olderCase = makeAsset({
      id: 'case-older',
      canonicalId: 'kilowatt-case',
      fingerprintHash: null,
      paintWearRaw: null,
      paintWear: null,
      paintSeed: null,
      purchaseTime: BASE_TS - 20 * DAY,
    });

    const decision = matchIncomingItemToAsset(
      {
        sourceType: 'SELL',
        canonicalId: 'kilowatt-case',
        paintSeed: null,
        paintWearRaw: null,
        eventTime: BASE_TS,
      },
      [newerCase, olderCase],
    );

    expect(decision.kind).toBe('MATCHED');
    if (decision.kind === 'MATCHED') {
      expect(decision.assetId).toBe('case-older');
      expect(decision.confidence).toBe('FUZZY_AUTO');
    }
  });

  it('strictly isolates vanilla knives from painted and StatTrak variants', () => {
    const vanilla = { marketHashName: '★ Classic Knife', cnName: '海豹短刀（★）' };
    const blueSteel = {
      marketHashName: '★ Classic Knife | Blue Steel (Minimal Wear)',
      cnName: '海豹短刀（★） | 蓝钢 (略有磨损)',
    };
    const statTrakVanilla = {
      marketHashName: '★ StatTrak™ Classic Knife',
      cnName: '海豹短刀（★ StatTrak™）',
    };
    const chineseOnlyVanilla = { marketHashName: '海豹短刀（★）', cnName: '海豹短刀（★）' };

    expect(compatibleItemNames(vanilla, blueSteel)).toBe(false);
    expect(compatibleItemNames(vanilla, statTrakVanilla)).toBe(false);
    expect(compatibleItemNames(vanilla, chineseOnlyVanilla)).toBe(true);
  });

  it('auto-matches a wearless singleton vanilla knife rental across compatible canonical IDs', () => {
    const vanillaHolding = makeAsset({
      id: 'asset-vanilla',
      canonicalId: 'classic-knife',
      fingerprintHash: null,
      paintWearRaw: null,
      paintWear: null,
      paintSeed: null,
    });
    const blueSteelHolding = makeAsset({
      id: 'asset-blue-steel',
      canonicalId: 'classic-knife-blue-steel-mw',
      fingerprintHash: null,
      paintWearRaw: '0.140660',
      paintWear: 0.14066,
      paintSeed: 28,
    });

    const decision = matchIncomingItemToAsset(
      {
        sourceType: 'RENTAL',
        canonicalId: 'classic-knife-cn',
        marketHashName: '海豹短刀（★）',
        compatibleCanonicalId: (id) => id === 'classic-knife',
        paintWearRaw: null,
        paintSeed: null,
        eventTime: BASE_TS - 2 * DAY,
        leaseStartTime: BASE_TS - 2 * DAY,
        leaseEndTime: BASE_TS + 6 * DAY,
      },
      [blueSteelHolding, vanillaHolding],
    );

    expect(decision.kind).toBe('MATCHED');
    if (decision.kind === 'MATCHED') {
      expect(decision.assetId).toBe('asset-vanilla');
      expect(decision.confidence).toBe('FUZZY_AUTO');
    }
  });

  it('Tier 1: prioritizes exact fingerprint and unique exact wear over estimated rental-window overlap', () => {
    const fp1 = computeFingerprintHash('ak47-inheritance-ft', 367, '0.3375452458858489');
    const g1 = makeAsset({
      id: 'inh-337',
      canonicalId: 'ak47-inheritance-ft',
      fingerprintHash: fp1,
      paintWearRaw: '0.3375452458858489',
      paintWear: 0.3375452458858489,
      paintSeed: 367,
    });
    const g2 = makeAsset({
      id: 'inh-293',
      canonicalId: 'ak47-inheritance-ft',
      fingerprintHash: computeFingerprintHash('ak47-inheritance-ft', 102, '0.2937958836555480'),
      paintWearRaw: '0.2937958836555480',
      paintWear: 0.293795883655548,
      paintSeed: 102,
    });
    const overlappingPrior: RentalOrderRecord = {
      id: 'prior-1',
      platform: 'C5',
      externalLeaseId: 'c5-prior',
      assetId: 'inh-337',
      canonicalId: 'ak47-inheritance-ft',
      matchConfidence: 'EXACT',
      status: 'COMPLETED',
      leaseDays: 8,
      dailyRentCents: 15,
      grossRentCents: 120,
      platformFeeCents: 0,
      netRentCents: 120,
      depositCents: 30000,
      compensationCents: 0,
      startTime: BASE_TS - 4 * DAY,
      expectedEndTime: BASE_TS + 4 * DAY,
      actualReturnTime: BASE_TS + 4 * DAY, // estimated 8d window overlaps next start
      cooldownEndTime: null,
      rawPayloadJson: null,
      createdAt: BASE_TS - 4 * DAY,
      updatedAt: BASE_TS - 4 * DAY,
    };

    const byFingerprint = matchIncomingItemToAsset(
      {
        sourceType: 'RENTAL',
        canonicalId: 'ak47-inheritance-ft',
        paintSeed: 367,
        paintWearRaw: '0.3375452458858489',
        eventTime: BASE_TS,
        leaseStartTime: BASE_TS,
        leaseEndTime: BASE_TS + 8 * DAY,
      },
      [g1, g2],
      { 'inh-337': [overlappingPrior] },
    );
    expect(byFingerprint).toMatchObject({ kind: 'MATCHED', assetId: 'inh-337', confidence: 'EXACT' });

    const byUniqueWear = matchIncomingItemToAsset(
      {
        sourceType: 'RENTAL',
        canonicalId: 'ak47-inheritance-ft',
        paintSeed: null,
        paintWearRaw: '0.337545',
        eventTime: BASE_TS,
        leaseStartTime: BASE_TS,
        leaseEndTime: BASE_TS + 8 * DAY,
      },
      [g1, g2],
      { 'inh-337': [overlappingPrior] },
    );
    expect(byUniqueWear).toMatchObject({ kind: 'MATCHED', assetId: 'inh-337', confidence: 'FUZZY_AUTO' });
  });

  it('auto-matches wearless singleton vanilla knife rental with short handoff overlap (<= 48h)', () => {
    const vanilla = makeAsset({
      id: 'classic-sole',
      canonicalId: 'classic-knife',
      fingerprintHash: null,
      paintWearRaw: null,
      paintWear: null,
      paintSeed: null,
      purchaseTime: BASE_TS - 30 * DAY,
    });
    const priorRental: RentalOrderRecord = {
      id: 'r-prev',
      platform: 'C5',
      externalLeaseId: 'c5-prev',
      assetId: 'classic-sole',
      canonicalId: 'classic-knife',
      matchConfidence: 'FUZZY_AUTO',
      status: 'COMPLETED',
      leaseDays: 8,
      dailyRentCents: 100,
      grossRentCents: 800,
      platformFeeCents: 0,
      netRentCents: 800,
      depositCents: 140000,
      compensationCents: 0,
      startTime: BASE_TS - 8 * DAY,
      expectedEndTime: BASE_TS + 12 * 3600,
      actualReturnTime: BASE_TS + 12 * 3600,
      cooldownEndTime: null,
      rawPayloadJson: null,
      createdAt: BASE_TS - 8 * DAY,
      updatedAt: BASE_TS - 8 * DAY,
    };

    const decision = matchIncomingItemToAsset(
      {
        sourceType: 'RENTAL',
        canonicalId: 'classic-knife',
        marketHashName: '★ Classic Knife',
        paintSeed: null,
        paintWearRaw: null,
        eventTime: BASE_TS,
        leaseStartTime: BASE_TS,
        leaseEndTime: BASE_TS + 8 * DAY,
      },
      [vanilla],
      { 'classic-sole': [priorRental] },
    );

    expect(decision).toMatchObject({
      kind: 'MATCHED',
      assetId: 'classic-sole',
      confidence: 'FUZZY_AUTO',
    });
  });

  it('queues wearless singleton vanilla knife rental for confirmation on multi-day simultaneous overlap', () => {
    const vanilla = makeAsset({
      id: 'classic-sole',
      canonicalId: 'classic-knife',
      fingerprintHash: null,
      paintWearRaw: null,
      paintWear: null,
      paintSeed: null,
      purchaseTime: BASE_TS - 30 * DAY,
    });
    const priorRental: RentalOrderRecord = {
      id: 'r-prev',
      platform: 'C5',
      externalLeaseId: 'c5-prev',
      assetId: 'classic-sole',
      canonicalId: 'classic-knife',
      matchConfidence: 'FUZZY_AUTO',
      status: 'COMPLETED',
      leaseDays: 8,
      dailyRentCents: 100,
      grossRentCents: 800,
      platformFeeCents: 0,
      netRentCents: 800,
      depositCents: 140000,
      compensationCents: 0,
      startTime: BASE_TS - 2 * DAY,
      expectedEndTime: BASE_TS + 6 * DAY,
      actualReturnTime: BASE_TS + 6 * DAY,
      cooldownEndTime: null,
      rawPayloadJson: null,
      createdAt: BASE_TS - 2 * DAY,
      updatedAt: BASE_TS - 2 * DAY,
    };

    const decision = matchIncomingItemToAsset(
      {
        sourceType: 'RENTAL',
        canonicalId: 'classic-knife',
        marketHashName: '★ Classic Knife',
        paintSeed: null,
        paintWearRaw: null,
        eventTime: BASE_TS,
        leaseStartTime: BASE_TS,
        leaseEndTime: BASE_TS + 8 * DAY,
      },
      [vanilla],
      { 'classic-sole': [priorRental] },
    );

    expect(decision).toMatchObject({
      kind: 'NEEDS_CONFIRMATION',
      candidateAssetIds: ['classic-sole'],
    });
  });
});
