import { getPlatformSpec } from '@/adapters/platforms/registry';
import { sanitizePaintSeed, sanitizePaintWear } from '@/engine/fingerprint';
import type { RentalOrderRecord } from '@/types/domain';

export interface StoredRentalTraits {
  marketHashName?: string;
  cnName?: string;
  paintWearRaw: string | null;
  paintWear: number | null;
  paintSeed: number | null;
  steamAssetId: string | null;
  originalSteamAssetId: string | null;
}

export function parseStoredRentalTraits(
  order: RentalOrderRecord,
): StoredRentalTraits | undefined {
  if (!order.rawPayloadJson) return undefined;
  const spec = getPlatformSpec(order.platform);
  if (!spec?.parseLeaseOrders) return undefined;
  try {
    const raw = JSON.parse(order.rawPayloadJson);
    const parsed = spec.parseLeaseOrders([raw]);
    const match =
      parsed.find((c) => c.externalLeaseId === order.externalLeaseId) ??
      (parsed.length === 1 ? parsed[0] : undefined);
    if (!match) return undefined;
    const wear = sanitizePaintWear(match.paintWearRaw);
    const seed = sanitizePaintSeed(match.paintSeed, wear.num);
    return {
      marketHashName: match.marketHashName,
      cnName: match.cnName,
      paintWearRaw: wear.raw,
      paintWear: wear.num,
      paintSeed: seed,
      steamAssetId: match.steamAssetId ?? null,
      originalSteamAssetId: match.originalSteamAssetId ?? null,
    };
  } catch {
    return undefined;
  }
}
