import type {
  AssetComputedMetrics,
  AssetRecord,
  TodoAlert,
} from '@/types/domain';

const SECONDS_PER_DAY = 86400;

/**
 * Operational reminder rules derived from active holdings and their latest
 * rental/cooldown timers. Kept separate from financial math formulas.
 */
export function buildPortfolioTodoAlerts(
  assets: readonly AssetRecord[],
  metricsByAssetId: Record<string, AssetComputedMetrics>,
  nowSec: number,
): TodoAlert[] {
  const todoAlerts: TodoAlert[] = [];

  for (const asset of assets) {
    if (asset.status === 'SETTLED') continue;
    const metrics = metricsByAssetId[asset.id];

    // Alert 1: Missing/unlinked purchase cost
    if (asset.costSource === 'UNLINKED' || asset.purchaseCostCents <= 0) {
      todoAlerts.push({
        id: `unlinked-${asset.id}`,
        kind: 'UNLINKED_COST',
        assetId: asset.id,
        canonicalId: asset.canonicalId,
        severity: 'danger',
      });
    }

    // Alert 2: Cooldown expiring within 24h or ready to relist
    if (asset.status === 'COOLDOWN' && asset.cooldownUntil !== null) {
      const remainSec = asset.cooldownUntil - nowSec;
      if (remainSec <= SECONDS_PER_DAY) {
        const hours = Math.max(0, Math.ceil(remainSec / 3600));
        todoAlerts.push({
          id: `cd-${asset.id}`,
          kind: 'COOLDOWN_READY',
          assetId: asset.id,
          canonicalId: asset.canonicalId,
          hoursRemaining: hours,
          severity: 'warning',
        });
      }
    }

    // Alert 3: Active rental expiring within 24h
    if (asset.status === 'RENTING' && metrics?.activeRental) {
      const remainSec = metrics.activeRental.expectedEndTime - nowSec;
      if (remainSec <= SECONDS_PER_DAY) {
        const hours = Math.max(0, Math.ceil(remainSec / 3600));
        todoAlerts.push({
          id: `rent-${asset.id}`,
          kind: 'RENTAL_EXPIRING',
          assetId: asset.id,
          canonicalId: asset.canonicalId,
          hoursRemaining: hours,
          severity: 'info',
        });
      }
    }
  }

  return todoAlerts;
}
