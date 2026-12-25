/**
 * C5GAME-specific rental sublease payload inspection helpers.
 * Kept in the platform adapter layer so adapters never depend on `engine/finance`.
 */
export function isC5SubleasedOrderObject(
  item: Record<string, unknown>,
  asset?: Record<string, unknown> | null,
): boolean {
  const statusName = String(
    item.statusName ?? item.leaseStatusName ?? asset?.statusName ?? '',
  );
  const statusCode = String(asset?.status ?? item.status ?? '').toLowerCase();
  const subleaseStatusRaw = asset?.subleaseStatus ?? item.subleaseStatus;
  const subleaseStatusNum =
    subleaseStatusRaw !== undefined && subleaseStatusRaw !== null && subleaseStatusRaw !== ''
      ? Number(subleaseStatusRaw)
      : NaN;
  return (
    Number(item.status) === 21 ||
    statusName.includes('已转交') ||
    statusName.includes('已转租') ||
    statusCode === 'forwarded' ||
    subleaseStatusNum === 4
  );
}

export function isC5SubleasedRentalPayload(
  rawPayloadJson?: string | null,
  externalLeaseId?: string | null,
): boolean {
  if (!rawPayloadJson) return false;
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawPayloadJson);
  } catch {
    return false;
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return false;
  }
  const obj = parsed as Record<string, unknown>;
  if (isC5SubleasedOrderObject(obj)) return true;

  if (Array.isArray(obj.orderAssetList)) {
    const assets = obj.orderAssetList.filter(
      (oa): oa is Record<string, unknown> =>
        oa !== null && typeof oa === 'object' && !Array.isArray(oa),
    );
    if (assets.length > 0) {
      if (externalLeaseId && externalLeaseId.includes('_')) {
        const suffix = externalLeaseId.slice(externalLeaseId.lastIndexOf('_') + 1);
        const byAssetId = assets.find((oa) => String(oa.orderAssetId) === suffix);
        if (byAssetId) {
          return isC5SubleasedOrderObject(obj, byAssetId);
        }
        const asIdx = Number(suffix);
        if (Number.isInteger(asIdx) && asIdx >= 0 && asIdx < assets.length) {
          return isC5SubleasedOrderObject(obj, assets[asIdx]);
        }
      }
      return assets.some((oa) => isC5SubleasedOrderObject(obj, oa));
    }
  }

  return false;
}
