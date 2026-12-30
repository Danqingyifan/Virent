import type { MarketSyncResult } from '@/adapters/market/marketService';
import type { LiveUsdCnyRateResult } from '@/adapters/market/fxRate';
import type {
  HistorySyncProgress,
  HistorySyncResult,
  IntradaySyncResult,
} from '@/adapters/market/historySyncService';
import type {
  ItemIntradayPricePoint,
  ItemPriceHistoryPoint,
} from '@/db/repositories/priceHistoryRepo';
import type { MultiSteamSyncResult } from '@/adapters/steam/inventory';
import type { ValveCatalogInfo } from '@/adapters/steam/valveCatalog';
import type {
  AddManualBuyInput,
  AddManualRentalInput,
  AddWithdrawalInput,
  CashflowRebuildResult,
  IgnoredEntryRecord,
  PendingConfirmOrderItem,
} from '@/db/repositories/portfolioRepo';
import type {
  BackupExportProgress,
  BackupRestoreProgress,
  BackupRestoreReport,
} from '@/engine/backupService';
import type { PlatformSubAccount } from '@/engine/platformSubAccounts';
import type {
  PlatformSyncBatch,
  PlatformSyncReport,
} from '@/engine/syncIngestor';
import type { AppLanguage, Message } from '@/i18n/language';
import type { ThemePreference } from '@/theme/themePreference';
import type {
  AssetHoldingPurpose,
  AssetRecord,
  CashflowRecord,
  DisplayCurrency,
  FeeConfig,
  ItemDictionaryRecord,
  PlatformAccountRecord,
  PlatformCode,
  PortfolioDailyNavRecord,
  PortfolioSummary,
  PriceSnapshotRecord,
  RentalOrderRecord,
  SettledType,
  SteamAccountEntry,
  TradeOrderRecord,
  TradingPlatformCode,
  ValuationPlatform,
  WithdrawalRecord,
} from '@/types/domain';

export interface PortfolioStoreState {
  isReady: boolean;
  initError: string | null;
  lastRefreshedAt: number;
  dictionary: ItemDictionaryRecord[];
  dictionaryMap: Record<string, ItemDictionaryRecord>;
  valveCatalogInfo: ValveCatalogInfo | null;
  accounts: PlatformAccountRecord[];
  assets: AssetRecord[];
  tradeOrders: TradeOrderRecord[];
  rentalOrders: RentalOrderRecord[];
  rentalsByAsset: Record<string, RentalOrderRecord[]>;
  cashflows: CashflowRecord[];
  prices: Record<string, PriceSnapshotRecord>;
  dailyNavs: PortfolioDailyNavRecord[];
  itemPriceHistory: Record<string, ItemPriceHistoryPoint[]>;
  itemIntradayPrices: Record<string, ItemIntradayPricePoint[]>;
  feeConfig: FeeConfig;
  appLanguage: AppLanguage;
  themePreference: ThemePreference;
  displayCurrency: DisplayCurrency;
  usdCnyRate: number;
  usdCnyRateUpdatedAt: number | null;
  isRefreshingFxRate: boolean;
  primaryValuationPlatform: ValuationPlatform;
  steamAccounts: SteamAccountEntry[];
  steamImportNewItems: boolean;
  platformSubAccounts: PlatformSubAccount[];
  withdrawals: WithdrawalRecord[];
  isDemoMode: boolean;
  isSyncingPrices: boolean;
  isSyncingHistory: boolean;
  isSyncingIntraday: boolean;
  historySyncProgress: HistorySyncProgress | null;
  isSyncingSteam: boolean;
  lastPriceSyncInfo: Message | null;
  lastHistorySyncInfo: Message | null;
  lastSteamSyncInfo: Message | null;
  lastPlatformSyncInfo: Message | null;
  pendingConfirmOrders: PendingConfirmOrderItem[];
  ignoredEntries: IgnoredEntryRecord[];
  summary: PortfolioSummary | null;
  portfolioXirr: number | null;

  initialize: () => Promise<void>;
  refresh: () => void;
  setAppLanguage: (language: AppLanguage) => void;
  setThemePreference: (preference: ThemePreference) => void;
  setDisplayCurrency: (currency: DisplayCurrency) => void;
  setUsdCnyRate: (rate: number) => void;
  refreshUsdCnyRate: () => Promise<LiveUsdCnyRateResult>;
  setPrimaryValuationPlatform: (platform: ValuationPlatform) => void;
  setSteamImportNewItems: (enabled: boolean) => void;
  syncLivePrices: (force?: boolean) => Promise<MarketSyncResult>;
  syncPriceHistory: (force?: boolean) => Promise<HistorySyncResult>;
  syncItemPriceHistory: (canonicalId: string) => Promise<HistorySyncResult>;
  syncIntradayPrices: (force?: boolean) => Promise<IntradaySyncResult>;
  syncItemIntradayPrices: (
    canonicalId: string,
    force?: boolean,
  ) => Promise<IntradaySyncResult>;
  runBackgroundAutoSync: (options?: {
    reason?: 'BOOT' | 'FOREGROUND';
  }) => Promise<void>;
  stopHistorySync: () => void;
  addSteamAccount: (steamId64: string, label: string) => void;
  updateSteamAccount: (
    oldSteamId64: string,
    newSteamId64: string,
    newLabel: string,
  ) => void;
  removeSteamAccount: (steamId64: string) => void;
  syncAllSteamInventories: (
    targetSteamId64?: string,
  ) => Promise<MultiSteamSyncResult>;
  ingestSyncBatch: (
    batch: PlatformSyncBatch,
    subAccountId?: string,
  ) => PlatformSyncReport;
  addSubAccount: (
    platform: TradingPlatformCode,
    label: string,
  ) => PlatformSubAccount;
  renameSubAccount: (subAccountId: string, label: string) => void;
  removeSubAccount: (subAccountId: string) => void;
  updateSubAccountWallet: (params: {
    subAccountId: string;
    availableBalanceCents: number;
    pendingRentCents: number;
    frozenBalanceCents: number;
  }) => void;
  confirmPendingMatch: (
    orderType: 'RENTAL' | 'TRADE',
    orderId: string,
    targetAssetId: string,
  ) => void;
  createAndConfirmPendingMatch: (
    orderType: 'RENTAL' | 'TRADE',
    orderId: string,
  ) => void;
  undoSale: (assetId: string) => void;
  dismissPendingMatch: (
    orderType: 'RENTAL' | 'TRADE',
    orderId: string,
  ) => void;
  batchDismissPendingMatches: (
    items: { orderType: 'RENTAL' | 'TRADE'; orderId: string }[],
  ) => number;
  batchArchiveOrphanPending: () => number;
  batchDismissOrphanSells: () => number;
  autoBindUniquePending: () => number;
  restoreIgnoredEntry: (
    entry: Pick<IgnoredEntryRecord, 'kind' | 'key' | 'platform' | 'externalId'>,
  ) => void;
  batchRestoreIgnoredEntries: (
    entries: Pick<IgnoredEntryRecord, 'kind' | 'key' | 'platform' | 'externalId'>[],
  ) => number;
  clearIgnoredEntries: () => void;
  exportEncryptedBackupAsync: (
    passphrase: string,
    onProgress?: (info: BackupExportProgress) => void,
  ) => Promise<string>;
  restoreEncryptedBackupAsync: (
    rawJson: string,
    passphrase: string,
    onProgress?: (info: BackupRestoreProgress) => void,
  ) => Promise<BackupRestoreReport>;
  rebuildCashflowLedger: () => CashflowRebuildResult;
  generateCsvExport: () => string;
  generateExcelExport: () => Uint8Array;
  updateFeeConfig: (partial: Partial<FeeConfig>) => void;
  recalculateOrderFees: (params: {
    rentalFeeRates: Partial<Record<TradingPlatformCode, number>>;
    sellFeeRates: Partial<Record<TradingPlatformCode, number>>;
    withdrawFeeRates?: Partial<Record<TradingPlatformCode, number>>;
    c5SubleaseRewardRate?: number;
  }) => { rentalsUpdated: number; sellsUpdated: number };
  batchUpdateRentalFees: (params: {
    rentalIds: string[];
    baseFeeRate: number;
    c5SubleaseRewardRate?: number;
  }) => number;
  batchUpdateSellFees: (params: {
    tradeOrderIds: string[];
    sellFeeRate: number;
  }) => number;
  updateTradeOrder: (params: {
    tradeOrderId: string;
    assetId?: string;
    settledType?: SettledType;
    tradeTime?: number;
    platform?: PlatformCode;
    direction?: TradeOrderRecord['direction'];
    grossAmountCents?: number;
    feeCents?: number;
    netAmountCents?: number;
    lockFee?: boolean;
  }) => void;
  updateAssetSettlement: (params: {
    assetId: string;
    settledTime: number;
    settledType: SettledType;
    platform: PlatformCode;
    grossAmountCents: number;
    feeCents: number;
    settledNetCents: number;
  }) => void;
  updateRentalDetails: (params: {
    rentalId: string;
    assetId?: string;
    platform?: TradingPlatformCode;
    status?: RentalOrderRecord['status'];
    grossRentCents?: number;
    compensationCents?: number;
    platformFeeCents: number;
    isSubleased?: boolean;
    subleaseRewardCents?: number;
    startTime?: number;
    leaseDays?: number;
    lockFee?: boolean;
  }) => void;
  batchDeleteOrders: (params: {
    tradeOrderIds?: string[];
    rentalOrderIds?: string[];
  }) => number;
  addManualBuy: (input: AddManualBuyInput) => string;
  updateAssetCost: (params: {
    assetId: string;
    purchaseCostCents: number;
    purchaseTime: number;
    purchasePlatform: PlatformCode;
    notes: string | null;
    paintWearRaw?: string | null;
    paintSeed?: number | null;
    phaseTag?: string | null;
  }) => void;
  updateAssetStatus: (params: {
    assetId: string;
    status: Exclude<AssetRecord['status'], 'SETTLED'>;
    cooldownUntil: number | null;
  }) => void;
  batchUpdateAssetsStatus: (params: {
    assetIds: string[];
    status: Exclude<AssetRecord['status'], 'SETTLED'>;
    cooldownUntil: number | null;
  }) => number;
  updateAssetPurpose: (
    assetId: string,
    holdingPurpose: AssetHoldingPurpose,
  ) => void;
  batchUpdateAssetsPurpose: (
    assetIds: string[],
    holdingPurpose: AssetHoldingPurpose,
  ) => number;
  batchSettleAssetsZero: (assetIds: string[]) => number;
  batchRemoveAssets: (assetIds: string[], reason?: string) => number;
  addRental: (input: AddManualRentalInput) => string;
  deleteRentalOrder: (rentalId: string) => void;
  deleteTradeOrder: (tradeOrderId: string) => void;
  addWithdrawal: (input: AddWithdrawalInput) => WithdrawalRecord;
  deleteWithdrawal: (withdrawalId: string) => void;
  setManualFloorPrice: (canonicalId: string, sellFloorCents: number) => void;
  removeAsset: (assetId: string, reason?: string) => void;
  attachStickers: (
    targetAssetId: string,
    stickerAssetIds: string[],
  ) => { attachedCount: number; addedCostCents: number };
  detachSticker: (targetAssetId: string, stickerRecordId: string) => void;
  mergeAssets: (sourceAssetId: string, targetAssetId: string) => void;
  settleAssetById: (params: {
    assetId: string;
    settledType: SettledType;
    settledNetCents: number;
    grossAmountCents?: number;
    feeCents?: number;
    settledTime: number;
    platform: PlatformCode;
  }) => void;
  resetWithDemo: () => void;
  clearAllData: () => void;
}

export type PortfolioSet = (
  partial:
    | Partial<PortfolioStoreState>
    | ((state: PortfolioStoreState) => Partial<PortfolioStoreState>),
) => void;

export type PortfolioGet = () => PortfolioStoreState;
