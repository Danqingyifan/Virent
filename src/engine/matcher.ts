import { AssetRecord, MatchConfidence, RentalOrderRecord } from '@/types/domain';
import {
  computeFingerprintHash,
  hasHighPrecisionFingerprintTraits,
  normalizeWear,
  sanitizePaintSeed,
  sanitizePaintWear,
} from '@/engine/fingerprint';
import { isFungibleItemName } from '@/engine/itemIdentity';

export interface IncomingItemCandidate {
  sourceType: 'BUY' | 'SELL' | 'RENTAL' | 'STEAM_INVENTORY';
  canonicalId: string;
  compatibleCanonicalId?: (canonicalId: string) => boolean;
  marketHashName?: string;
  steamAssetIds?: readonly (string | null | undefined)[];
  linkedSteamAssetIds?: (assetId: string) => ReadonlySet<string> | undefined;
  requirePhysicalEvidence?: boolean;
  paintSeed?: number | null;
  paintWearRaw?: string | null;
  paintWear?: number | null;
  eventTime: number; // Unix seconds (purchase time, lease start time, or scan time)
  leaseStartTime?: number;
  leaseEndTime?: number;
}

export type MatchDecision =
  | {
      kind: 'MATCHED';
      assetId: string;
      confidence: Extract<MatchConfidence, 'EXACT' | 'FUZZY_AUTO'>;
      fingerprintHash: string | null;
    }
  | {
      kind: 'NEEDS_CONFIRMATION';
      candidateAssetIds: string[];
      fingerprintHash: string | null;
    }
  | {
      kind: 'CREATE_NEW_SYNCED';
      fingerprintHash: string | null;
    }
  | {
      kind: 'CREATE_ORPHAN_UNLINKED';
      fingerprintHash: string | null;
    };

const FUZZY_WEAR_TOLERANCE = 0.0001;
// 12-hour tolerance to absorb UTC vs UTC+8 timestamp offsets across platforms
const CAUSAL_CLOCK_SKEW_SEC = 43200;
const OVERLAP_GRACE_SEC = 60;
const SINGLETON_HANDOFF_OVERLAP_MAX_SEC = 48 * 3600;

function hasOverlappingRentalWindow(
  rentals: RentalOrderRecord[],
  leaseStart: number,
  leaseEnd: number,
): boolean {
  for (const r of rentals) {
    const existingStart = r.startTime;
    const existingEnd = r.actualReturnTime ?? r.expectedEndTime;
    if (
      leaseStart < existingEnd - OVERLAP_GRACE_SEC &&
      leaseEnd > existingStart + OVERLAP_GRACE_SEC
    ) {
      return true;
    }
  }
  return false;
}

function isSingletonHandoffOverlap(
  rentals: RentalOrderRecord[],
  leaseStart: number,
  leaseEnd: number,
): boolean {
  const incomingDur = Math.max(1, leaseEnd - leaseStart);
  let sawOverlap = false;
  for (const r of rentals) {
    const existingStart = r.startTime;
    const existingEnd = r.actualReturnTime ?? r.expectedEndTime;
    const overlap = Math.min(leaseEnd, existingEnd) - Math.max(leaseStart, existingStart);
    if (overlap <= OVERLAP_GRACE_SEC) continue;
    sawOverlap = true;
    const existingDur = Math.max(1, existingEnd - existingStart);
    if (
      overlap > SINGLETON_HANDOFF_OVERLAP_MAX_SEC ||
      overlap >= Math.min(incomingDur, existingDur) * 0.5
    ) {
      return false;
    }
  }
  return sawOverlap;
}

/**
 * Three-Tier Cross-Platform Skin Matching Engine (Section 3.3 of TECHNICAL_DESIGN.md).
 * Matches synced orders/inventory items across Steam assetid changes without duplicates.
 */
export function matchIncomingItemToAsset(
  incoming: IncomingItemCandidate,
  candidateAssets: AssetRecord[],
  existingRentalsByAsset: Record<string, RentalOrderRecord[]> = {},
): MatchDecision {
  const cleanWear = sanitizePaintWear(
    incoming.paintWearRaw ?? incoming.paintWear,
  );
  const cleanSeed = sanitizePaintSeed(incoming.paintSeed, cleanWear.num);

  const highPrecision = hasHighPrecisionFingerprintTraits(
    cleanSeed,
    cleanWear.raw,
    10,
  );

  let fingerprintHash: string | null = null;
  if (highPrecision && cleanSeed !== null && cleanWear.raw) {
    fingerprintHash = computeFingerprintHash(
      incoming.canonicalId,
      cleanSeed,
      cleanWear.raw,
    );
  }

  // Tier 2: Fuzzy trait + causal time + singleton inference
  const incomingWear = cleanWear.num;

  const baseCandidates = candidateAssets.filter((asset) => {
    if (asset.canonicalId !== incoming.canonicalId && !incoming.compatibleCanonicalId?.(asset.canonicalId)) return false;
    if (asset.status === 'SETTLED' && incoming.sourceType !== 'RENTAL'
      && (incoming.sourceType !== 'BUY' || asset.costSource !== 'UNLINKED' || asset.settledTime === null)) return false;
    // Only historical orders can be attached to an already-closed position.
    if (
      asset.status === 'SETTLED' &&
      asset.settledTime !== null &&
      incoming.eventTime > asset.settledTime + CAUSAL_CLOCK_SKEW_SEC
    ) {
      return false;
    }

    // Causal constraint: only enforce when purchaseTime is a real known purchase (not UNLINKED scan placeholder)
    if (
      incoming.sourceType !== 'BUY' &&
      asset.costSource !== 'UNLINKED' &&
      incoming.eventTime < asset.purchaseTime - CAUSAL_CLOCK_SKEW_SEC
    ) {
      return false;
    }

    // Wear proximity check when both have valid [0, 1] wear values
    const assetWear = sanitizePaintWear(asset.paintWearRaw ?? asset.paintWear).num;
    if (
      incomingWear !== null &&
      assetWear !== null &&
      Math.abs(assetWear - incomingWear) > FUZZY_WEAR_TOLERANCE
    ) {
      return false;
    }

    // If both have real paintSeed, they must agree
    const assetSeed = sanitizePaintSeed(asset.paintSeed, assetWear);
    if (
      cleanSeed !== null &&
      assetSeed !== null &&
      assetSeed !== cleanSeed
    ) {
      return false;
    }

    return true;
  });

  // Tier 1: exact physical identity takes precedence over estimated rental-window overlap.
  // Matches both stored fingerprintHash and high-precision (seed + 10-digit normalized wear)
  // across compatible canonicalId aliases or temporarily nulled fingerprints; prefers unsettled holdings.
  const incomingNormWear =
    highPrecision && cleanWear.raw ? normalizeWear(cleanWear.raw, 10) : null;
  const exactMatches =
    fingerprintHash !== null
      ? baseCandidates.filter((asset) => {
          if (asset.fingerprintHash === fingerprintHash) return true;
          if (cleanSeed === null || !incomingNormWear) return false;
          const aWear = sanitizePaintWear(asset.paintWearRaw ?? asset.paintWear);
          const aSeed = sanitizePaintSeed(asset.paintSeed, aWear.num);
          if (aSeed !== cleanSeed || !aWear.raw) return false;
          return (
            hasHighPrecisionFingerprintTraits(aSeed, aWear.raw, 10) &&
            normalizeWear(aWear.raw, 10) === incomingNormWear
          );
        })
      : [];
  const exactMatch =
    exactMatches.find((asset) => asset.status !== 'SETTLED') ?? exactMatches[0];
  if (exactMatch) {
    return { kind: 'MATCHED', assetId: exactMatch.id, confidence: 'EXACT', fingerprintHash };
  }

  const sameSteamAsset = baseCandidates.filter((asset) => incoming.steamAssetIds?.some((id) =>
    id && (id === asset.currentSteamAssetId || incoming.linkedSteamAssetIds?.(asset.id)?.has(id)),
  ));
  if (sameSteamAsset.length === 1) {
    return { kind: 'MATCHED', assetId: sameSteamAsset[0].id, confidence: 'EXACT', fingerprintHash };
  }

  if (incoming.sourceType === 'RENTAL' && incomingWear !== null) {
    const hasWearlessBase = baseCandidates.some(
      (asset) => sanitizePaintWear(asset.paintWearRaw ?? asset.paintWear).num === null,
    );
    if (!hasWearlessBase) {
      const wearMatched = baseCandidates.filter((asset) => {
        const w = sanitizePaintWear(asset.paintWearRaw ?? asset.paintWear).num;
        return w !== null && Math.abs(w - incomingWear) <= FUZZY_WEAR_TOLERANCE;
      });
      if (wearMatched.length === 1) {
        return {
          kind: 'MATCHED',
          assetId: wearMatched[0].id,
          confidence: 'FUZZY_AUTO',
          fingerprintHash,
        };
      }
    }
  }

  const fuzzyCandidates = baseCandidates.filter((asset) => {
    // Non-overlapping rental window constraint (only used when Tier 1 cannot uniquely identify the item)
    if (
      incoming.sourceType === 'RENTAL' &&
      incoming.leaseStartTime !== undefined &&
      incoming.leaseEndTime !== undefined
    ) {
      const assetRentals = existingRentalsByAsset[asset.id] ?? [];
      if (
        hasOverlappingRentalWindow(
          assetRentals,
          incoming.leaseStartTime,
          incoming.leaseEndTime,
        )
      ) {
        return false;
      }
    }

    return true;
  });

  if (
    incoming.sourceType === 'RENTAL' &&
    fuzzyCandidates.length === 0 &&
    baseCandidates.length === 1 &&
    incoming.leaseStartTime !== undefined &&
    incoming.leaseEndTime !== undefined
  ) {
    const onlyAsset = baseCandidates[0];
    if (
      isSingletonHandoffOverlap(
        existingRentalsByAsset[onlyAsset.id] ?? [],
        incoming.leaseStartTime,
        incoming.leaseEndTime,
      )
    ) {
      return {
        kind: 'MATCHED',
        assetId: onlyAsset.id,
        confidence: 'FUZZY_AUTO',
        fingerprintHash,
      };
    }
    return {
      kind: 'NEEDS_CONFIRMATION',
      candidateAssetIds: [onlyAsset.id],
      fingerprintHash,
    };
  }

  const fungible = isFungibleItemName(incoming.marketHashName ?? incoming.canonicalId.replaceAll('-', ' '));
  const autoCandidates = fuzzyCandidates.filter((asset) => {
    const assetWear = sanitizePaintWear(asset.paintWearRaw ?? asset.paintWear).num;
    const assetSeed = sanitizePaintSeed(asset.paintSeed, assetWear);
    const hasWearOnBoth = incomingWear !== null && assetWear !== null;
    if (incoming.sourceType === 'BUY' && asset.status === 'SETTLED') return hasWearOnBoth && cleanSeed !== null && cleanSeed === assetSeed;
    if (incoming.sourceType === 'SELL' || incoming.requirePhysicalEvidence) return fungible || hasWearOnBoth;
    return true;
  });

  if (autoCandidates.length === 1 && (fuzzyCandidates.length === 1 || incomingWear !== null)) {
    return {
      kind: 'MATCHED',
      assetId: autoCandidates[0].id,
      confidence: 'FUZZY_AUTO',
      fingerprintHash,
    };
  }

  if (fuzzyCandidates.length > 0) {
    // Fungible / stackable items (cases, stickers, capsules, agents, tools):
    // when neither the incoming order nor any candidate has a real float wear or fingerprint,
    // all copies are identical — auto-match via FIFO (oldest purchase first) instead of prompting.
    const isFungibleStackable =
      autoCandidates.length >= 2 && fungible && incomingWear === null &&
      cleanSeed === null &&
      incoming.sourceType === 'SELL' &&
      autoCandidates.every(
        (a) =>
          a.fingerprintHash === null &&
          sanitizePaintWear(a.paintWearRaw ?? a.paintWear).num === null,
      );

    if (isFungibleStackable) {
      const fifoSorted = [...autoCandidates].sort(
        (a, b) => a.purchaseTime - b.purchaseTime || a.createdAt - b.createdAt,
      );
      return {
        kind: 'MATCHED',
        assetId: fifoSorted[0].id,
        confidence: 'FUZZY_AUTO',
        fingerprintHash: null,
      };
    }

    return {
      kind: 'NEEDS_CONFIRMATION',
      candidateAssetIds: fuzzyCandidates.map((a) => a.id),
      fingerprintHash,
    };
  }

  // Tier 3: Zero candidates matched
  if (incoming.sourceType === 'BUY') {
    return {
      kind: 'CREATE_NEW_SYNCED',
      fingerprintHash,
    };
  }

  return {
    kind: 'CREATE_ORPHAN_UNLINKED',
    fingerprintHash,
  };
}
