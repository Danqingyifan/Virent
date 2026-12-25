import { noopCloudService } from './noopCloudService';
import type { CloudService } from './types';

export type {
  CloudBackupSyncStatus,
  CloudCapability,
  CloudService,
  CloudServiceStatus,
  MarketRentalYieldRankItem,
  SkinLiquidityInsight,
} from './types';
export { NoopCloudService, noopCloudService } from './noopCloudService';

let activeCloudService: CloudService = noopCloudService;

export function getCloudService(): CloudService {
  return activeCloudService;
}

export function registerCloudService(service: CloudService): void {
  activeCloudService = service;
}

export function resetCloudService(): void {
  activeCloudService = noopCloudService;
}
