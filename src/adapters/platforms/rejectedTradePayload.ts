import { getPlatformSpec } from '@/adapters/platforms/registry';

/**
 * Unified stored-payload guard across all trading platforms to filter or repair
 * cancelled and Steam trade-reversed orders even if an outer status stays "completed".
 */
export function isRejectedPlatformTradePayload(
  platform: string,
  rawPayloadJson: string | null,
): boolean {
  const spec = getPlatformSpec(platform);
  return spec ? spec.isRejectedTradePayload(rawPayloadJson) : false;
}
