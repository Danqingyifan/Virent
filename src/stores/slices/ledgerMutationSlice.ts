import {
  addManualBuyOrder,
  addManualRentalOrder,
  addWithdrawalRecord,
  attachStickersToAsset,
  batchDeleteAssetsFromLedger,
  batchDeleteOrders,
  batchSettleAssetsZero,
  batchUpdateAssetHoldingPurpose,
  batchUpdateAssetManualStatus,
  deleteAssetFromLedger,
  deleteRentalOrderById,
  deleteTradeOrderById,
  deleteWithdrawalRecord,
  detachStickerFromAsset,
  mergeDuplicateAsset,
  setManualMarketFloorPrice,
  settleAsset,
  undoAssetSale,
  updateAssetCostAndNotes,
  updateAssetHoldingPurpose,
  updateAssetManualStatus,
  updateAssetSettlementDetails,
  updateRentalOrderDetails,
  updateTradeOrderDetails,
} from '@/db/repositories/portfolioRepo';
import type {
  PortfolioGet,
  PortfolioStoreState,
} from '@/stores/portfolioStoreTypes';

type LedgerMutationSlice = Pick<
  PortfolioStoreState,
  | 'updateTradeOrder'
  | 'updateAssetSettlement'
  | 'updateRentalDetails'
  | 'batchDeleteOrders'
  | 'addManualBuy'
  | 'updateAssetCost'
  | 'updateAssetStatus'
  | 'updateAssetPurpose'
  | 'batchUpdateAssetsStatus'
  | 'batchUpdateAssetsPurpose'
  | 'batchSettleAssetsZero'
  | 'batchRemoveAssets'
  | 'addRental'
  | 'deleteRentalOrder'
  | 'deleteTradeOrder'
  | 'addWithdrawal'
  | 'deleteWithdrawal'
  | 'setManualFloorPrice'
  | 'removeAsset'
  | 'attachStickers'
  | 'detachSticker'
  | 'mergeAssets'
  | 'settleAssetById'
  | 'undoSale'
>;

export function createLedgerMutationSlice(
  get: PortfolioGet,
): LedgerMutationSlice {
  return {
    updateTradeOrder: (params) => {
      updateTradeOrderDetails(params);
      get().refresh();
    },

    updateAssetSettlement: (params) => {
      updateAssetSettlementDetails(params);
      get().refresh();
    },

    updateRentalDetails: (params) => {
      updateRentalOrderDetails(params);
      get().refresh();
    },

    batchDeleteOrders: (params) => {
      const count = batchDeleteOrders(params);
      if (count > 0) get().refresh();
      return count;
    },

    addManualBuy: (input) => {
      const id = addManualBuyOrder(input);
      get().refresh();
      return id;
    },

    updateAssetCost: (params) => {
      updateAssetCostAndNotes(params);
      get().refresh();
    },

    updateAssetStatus: (params) => {
      updateAssetManualStatus(params);
      get().refresh();
    },

    updateAssetPurpose: (assetId, holdingPurpose) => {
      updateAssetHoldingPurpose(assetId, holdingPurpose);
      get().refresh();
    },

    batchUpdateAssetsStatus: (params) => {
      const count = batchUpdateAssetManualStatus(params);
      if (count > 0) get().refresh();
      return count;
    },

    batchUpdateAssetsPurpose: (assetIds, holdingPurpose) => {
      const count = batchUpdateAssetHoldingPurpose(assetIds, holdingPurpose);
      if (count > 0) get().refresh();
      return count;
    },

    batchSettleAssetsZero: (assetIds) => {
      const count = batchSettleAssetsZero({ assetIds });
      if (count > 0) get().refresh();
      return count;
    },

    batchRemoveAssets: (assetIds, reason) => {
      const count = batchDeleteAssetsFromLedger(assetIds, reason);
      if (count > 0) get().refresh();
      return count;
    },

    addRental: (input) => {
      const id = addManualRentalOrder(input);
      get().refresh();
      return id;
    },

    deleteRentalOrder: (rentalId) => {
      deleteRentalOrderById(rentalId);
      get().refresh();
    },

    deleteTradeOrder: (tradeOrderId) => {
      deleteTradeOrderById(tradeOrderId);
      get().refresh();
    },

    addWithdrawal: (input) => {
      const rec = addWithdrawalRecord(input);
      get().refresh();
      return rec;
    },

    deleteWithdrawal: (withdrawalId) => {
      deleteWithdrawalRecord(withdrawalId);
      get().refresh();
    },

    setManualFloorPrice: (canonicalId, sellFloorCents) => {
      setManualMarketFloorPrice({ canonicalId, sellFloorCents });
      get().refresh();
    },

    removeAsset: (assetId, reason) => {
      deleteAssetFromLedger(assetId, reason);
      get().refresh();
    },

    attachStickers: (targetAssetId, stickerAssetIds) => {
      const res = attachStickersToAsset({ targetAssetId, stickerAssetIds });
      get().refresh();
      return res;
    },

    detachSticker: (targetAssetId, stickerRecordId) => {
      detachStickerFromAsset({ targetAssetId, stickerRecordId });
      get().refresh();
    },

    mergeAssets: (sourceAssetId, targetAssetId) => {
      mergeDuplicateAsset({ sourceAssetId, targetAssetId });
      get().refresh();
    },

    settleAssetById: (params) => {
      settleAsset(params);
      get().refresh();
    },

    undoSale: (assetId) => {
      undoAssetSale(assetId);
      get().refresh();
    },
  };
}
