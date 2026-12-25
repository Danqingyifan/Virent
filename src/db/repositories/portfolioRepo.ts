/**
 * Public facade barrel for SQLite portfolio repositories.
 * Stage 3 decomposed the former monolithic file into 9 strictly acyclic
 * domain repositories while preserving 100% backward compatibility.
 */
export {
  getLockedRentalFeeIds,
  getLockedTradeFeeIds,
  getSteamImportNewItemsSetting,
  loadAppSetting,
  runInSyncTransaction,
  saveAppSetting,
} from '@/db/repositories/repoShared';

export {
  rebuildCashflowLedgerFromOrders,
  type CashflowRebuildResult,
} from '@/db/repositories/cashflowRepo';

export {
  addIgnoredExternalOrderKeys,
  batchRestoreIgnoredRecycleBinEntries,
  clearAllIgnoredRecycleBinEntries,
  getIgnoredExternalOrderKeys,
  getIgnoredRecycleBinEntries,
  getIgnoredSteamAssetIds,
  restoreIgnoredRecycleBinEntry,
  saveDeletedAssetSnapshot,
  type DeletedAssetSnapshot,
  type IgnoredEntryRecord,
} from '@/db/repositories/recycleBinRepo';

export {
  addDepositRecord,
  addWithdrawalRecord,
  deleteDepositRecord,
  deleteWithdrawalRecord,
  findOrCreateDictionaryForSync,
  loadFullPortfolioState,
  markSteamAccountSynced,
  recalculatePrimarySnapshotPlatform,
  recordTodayNavSnapshot,
  saveSteamAccounts,
  selectBestPlatformQuote,
  setManualMarketFloorPrice,
  updatePlatformSyncCursor,
  updatePlatformWalletBalance,
  upsertDictionaryEntryIfMissing,
  upsertPriceSnapshots,
  type AddDepositInput,
  type AddWithdrawalInput,
  type FullPortfolioSnapshot,
} from '@/db/repositories/settingsAndWalletRepo';

export {
  attachStickersToAsset,
  batchDeleteAssetsFromLedger,
  batchSettleAssetsZero,
  batchUpdateAssetHoldingPurpose,
  batchUpdateAssetManualStatus,
  createManualAsset,
  createUnlinkedSteamAsset,
  deleteAssetFromLedger,
  detachStickerFromAsset,
  mergeDuplicateAsset,
  recalculateAssetStatusFromDb,
  settleAsset,
  undoAssetSale,
  updateAssetCostAndNotes,
  updateAssetHoldingPurpose,
  updateAssetManualStatus,
  updateAssetSteamSyncState,
  type CreateManualAssetInput,
} from '@/db/repositories/assetRepo';

export {
  addManualBuyOrder,
  addManualHistoricalSellOrder,
  addManualRentalOrder,
  batchDeleteOrders,
  batchUpdateRentalOrderFees,
  batchUpdateSellOrderFees,
  deleteRentalOrderById,
  deleteTradeOrderById,
  recalculateSyncedRentalFees,
  recalculateSyncedSellFees,
  updateAssetSettlementDetails,
  updateRentalOrderDetails,
  updateRentalOrderFee,
  updateTradeOrderDetails,
  type AddManualBuyInput,
  type AddManualHistoricalSellInput,
  type AddManualRentalInput,
} from '@/db/repositories/orderMutationsRepo';

export {
  claimLegacySyncOrder,
  upsertSyncedBuyOrderAndAsset,
  upsertSyncedRentalOrder,
  upsertSyncedSellOrBuyoutOrder,
} from '@/db/repositories/syncUpsertRepo';

export {
  autoBindUniquePendingOrders,
  batchArchiveOrphanPendingOrders,
  batchDismissOrphanSellOrders,
  batchDismissPendingOrders,
  confirmPendingOrderMatch,
  createAssetAndConfirmPendingOrder,
  dismissPendingOrder,
  getPendingConfirmationOrders,
  type PendingConfirmOrderItem,
} from '@/db/repositories/pendingQueueRepo';

export {
  getItemPriceHistoryCoverage,
  invalidateItemPriceHistoryCache,
  loadAllItemPriceHistory,
  upsertItemPriceHistory,
  type ItemPriceHistoryCoverage,
  type ItemPriceHistoryPoint,
} from '@/db/repositories/priceHistoryRepo';

export {
  reconcileLedger,
  repairLegacySettlements,
  type LedgerReconcileReport,
} from '@/db/repositories/reconcileRepo';
