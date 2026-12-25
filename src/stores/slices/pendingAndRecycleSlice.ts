import {
  autoBindUniquePendingOrders,
  batchArchiveOrphanPendingOrders,
  batchDismissOrphanSellOrders,
  batchDismissPendingOrders,
  batchRestoreIgnoredRecycleBinEntries,
  clearAllIgnoredRecycleBinEntries,
  confirmPendingOrderMatch,
  createAssetAndConfirmPendingOrder,
  dismissPendingOrder,
  rebuildCashflowLedgerFromOrders,
  repairLegacySettlements,
  restoreIgnoredRecycleBinEntry,
} from '@/db/repositories/portfolioRepo';
import {
  exportEncryptedBackupJson,
  exportEncryptedBackupJsonAsync,
  exportPortfolioCsv,
  restoreEncryptedBackupJson,
  restoreEncryptedBackupJsonAsync,
} from '@/engine/backupService';
import type {
  PortfolioGet,
  PortfolioStoreState,
} from '@/stores/portfolioStoreTypes';

type PendingAndRecycleSlice = Pick<
  PortfolioStoreState,
  | 'confirmPendingMatch'
  | 'createAndConfirmPendingMatch'
  | 'dismissPendingMatch'
  | 'batchDismissPendingMatches'
  | 'batchArchiveOrphanPending'
  | 'batchDismissOrphanSells'
  | 'autoBindUniquePending'
  | 'restoreIgnoredEntry'
  | 'batchRestoreIgnoredEntries'
  | 'clearIgnoredEntries'
  | 'exportEncryptedBackup'
  | 'exportEncryptedBackupAsync'
  | 'restoreEncryptedBackup'
  | 'restoreEncryptedBackupAsync'
  | 'rebuildCashflowLedger'
  | 'generateCsvExport'
>;

export function createPendingAndRecycleSlice(
  get: PortfolioGet,
): PendingAndRecycleSlice {
  return {
    confirmPendingMatch: (orderType, orderId, targetAssetId) => {
      confirmPendingOrderMatch({ orderType, orderId, targetAssetId });
      get().refresh();
    },

    createAndConfirmPendingMatch: (orderType, orderId) => {
      createAssetAndConfirmPendingOrder({ orderType, orderId });
      get().refresh();
    },

    dismissPendingMatch: (orderType, orderId) => {
      dismissPendingOrder({ orderType, orderId });
      get().refresh();
    },

    batchDismissPendingMatches: (items) => {
      const count = batchDismissPendingOrders(items);
      if (count > 0) get().refresh();
      return count;
    },

    batchArchiveOrphanPending: () => {
      const count = batchArchiveOrphanPendingOrders();
      if (count > 0) get().refresh();
      return count;
    },

    batchDismissOrphanSells: () => {
      const count = batchDismissOrphanSellOrders();
      if (count > 0) get().refresh();
      return count;
    },

    autoBindUniquePending: () => {
      const count = autoBindUniquePendingOrders();
      if (count > 0) get().refresh();
      return count;
    },

    restoreIgnoredEntry: (entry) => {
      restoreIgnoredRecycleBinEntry(entry);
      get().refresh();
    },

    batchRestoreIgnoredEntries: (entries) => {
      const count = batchRestoreIgnoredRecycleBinEntries(entries);
      if (count > 0) get().refresh();
      return count;
    },

    clearIgnoredEntries: () => {
      clearAllIgnoredRecycleBinEntries();
      get().refresh();
    },

    exportEncryptedBackup: (passphrase) => {
      return exportEncryptedBackupJson(passphrase);
    },

    exportEncryptedBackupAsync: (passphrase, onProgress) => {
      return exportEncryptedBackupJsonAsync(passphrase, onProgress);
    },

    restoreEncryptedBackup: (rawJson, passphrase) => {
      const report = restoreEncryptedBackupJson(rawJson, passphrase);
      repairLegacySettlements();
      rebuildCashflowLedgerFromOrders();
      get().refresh();
      return report;
    },

    restoreEncryptedBackupAsync: async (rawJson, passphrase, onProgress) => {
      const report = await restoreEncryptedBackupJsonAsync(
        rawJson,
        passphrase,
        onProgress,
      );
      onProgress?.({ stage: 'WRITING_DB', percent: 96 });
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      repairLegacySettlements();
      rebuildCashflowLedgerFromOrders();
      get().refresh();
      onProgress?.({ stage: 'WRITING_DB', percent: 100 });
      return report;
    },

    rebuildCashflowLedger: () => {
      const report = rebuildCashflowLedgerFromOrders();
      get().refresh();
      return report;
    },

    generateCsvExport: () => {
      return exportPortfolioCsv(undefined, get().appLanguage);
    },
  };
}
