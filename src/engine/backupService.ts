import { ensureDatabaseInitialized, getDb, getSqliteDb } from '@/db/client';
import { backfillSubleaseFeeSplitIfNeeded } from '@/db/migrations';
import {
  appSettings,
  assets,
  cashflowLedger,
  itemDictionary,
  itemIntradayPrices,
  itemPriceHistory,
  platformAccounts,
  portfolioDailyNav,
  priceSnapshots,
  rentalOrders,
  tradeOrders,
} from '@/db/schema';
import {
  invalidateItemPriceHistoryCache,
  loadFullPortfolioState,
} from '@/db/repositories/portfolioRepo';
import {
  decryptBackupPayload,
  decryptBackupPayloadAsync,
  encryptBackupPayload,
  encryptBackupPayloadAsync,
  EncryptedBackupEnvelope,
} from '@/engine/backupCrypto';
import { computeAssetMetrics } from '@/engine/finance';
import { itemDisplayName } from '@/i18n/itemName';
import type { AppLanguage } from '@/i18n/language';
import { localizeStoredNote } from '@/i18n/storedText';
import type {
  AssetStatus,
  CashflowType,
  PlatformCode,
} from '@/types/domain';
import {
  buildXlsxWorkbookBytes,
  type XlsxCellInput,
  type XlsxSheetSpec,
} from '@/utils/xlsxWriter';

const EXPORT_STATUS_LABELS: Record<AssetStatus, [string, string]> = {
  RENTING: ['租赁生息中', 'Rented'],
  COOLDOWN: ['冷却保护期', 'Cooldown'],
  LISTED: ['上架待租', 'Listed'],
  IN_INVENTORY: ['在库闲置', 'In Stock'],
  SETTLED: ['已平仓', 'Closed'],
};

const EXPORT_CASHFLOW_LABELS: Record<CashflowType, [string, string]> = {
  PURCHASE_OUT: ['购入支出', 'Purchase'],
  RENT_IN: ['租金收入', 'Rental Income'],
  COMPENSATION_IN: ['赔偿收入', 'Compensation'],
  SELL_IN: ['卖出回款', 'Sale Proceeds'],
  BUYOUT_IN: ['买断回款', 'Buyout Proceeds'],
  WITHDRAW_FEE_OUT: ['提现手续费', 'Withdrawal Fee'],
};

const EXPORT_PLATFORM_LABELS: Record<PlatformCode, [string, string]> = {
  BUFF: ['网易 BUFF', 'BUFF'],
  UUYP: ['悠悠有品', 'UUYP'],
  C5: ['C5GAME', 'C5GAME'],
  ECO: ['ECOSteam', 'ECOSteam'],
  STEAM: ['Steam 库存', 'Steam'],
  OFFLINE: ['线下交易', 'Offline'],
  MANUAL: ['手动录入', 'Manual'],
};

function formatExportStatus(status: AssetStatus, language: AppLanguage): string {
  const pair = EXPORT_STATUS_LABELS[status];
  return pair ? (language === 'en' ? pair[1] : pair[0]) : status;
}

function formatExportCashflowType(
  flowType: CashflowType,
  language: AppLanguage,
): string {
  const pair = EXPORT_CASHFLOW_LABELS[flowType];
  return pair ? (language === 'en' ? pair[1] : pair[0]) : flowType;
}

function formatExportPlatform(
  platform: PlatformCode | null,
  language: AppLanguage,
): string {
  if (!platform) return language === 'en' ? 'Unlinked' : '未关联成本';
  const pair = EXPORT_PLATFORM_LABELS[platform];
  return pair ? (language === 'en' ? pair[1] : pair[0]) : platform;
}

export interface PortfolioBackupPayload {
  schemaVersion: 1;
  exportedAt: number;
  tables: {
    itemDictionary: (typeof itemDictionary.$inferSelect)[];
    platformAccounts: (typeof platformAccounts.$inferSelect)[];
    assets: (typeof assets.$inferSelect)[];
    tradeOrders: (typeof tradeOrders.$inferSelect)[];
    rentalOrders: (typeof rentalOrders.$inferSelect)[];
    cashflowLedger: (typeof cashflowLedger.$inferSelect)[];
    priceSnapshots: (typeof priceSnapshots.$inferSelect)[];
    portfolioDailyNav: (typeof portfolioDailyNav.$inferSelect)[];
    itemPriceHistory?: (typeof itemPriceHistory.$inferSelect)[];
    appSettings: (typeof appSettings.$inferSelect)[];
  };
}

export interface BackupRestoreReport {
  assetsRestored: number;
  tradeOrdersRestored: number;
  rentalOrdersRestored: number;
  cashflowsRestored: number;
  exportedAt: number;
}

/**
 * Reads all SQLite ledger tables and strictly strips `secureCredKey`
 * so hardware SecureStore references / sensitive secrets never leak into backups.
 */
export function buildSanitizedBackupPayload(): PortfolioBackupPayload {
  ensureDatabaseInitialized();
  const db = getDb();

  const rawAccounts = db.select().from(platformAccounts).all();
  const sanitizedAccounts = rawAccounts.map((acc) => ({
    ...acc,
    secureCredKey: null,
    isConnected: 0,
  }));

  return {
    schemaVersion: 1,
    exportedAt: Math.floor(Date.now() / 1000),
    tables: {
      itemDictionary: db.select().from(itemDictionary).all(),
      platformAccounts: sanitizedAccounts,
      assets: db.select().from(assets).all(),
      tradeOrders: db.select().from(tradeOrders).all(),
      rentalOrders: db.select().from(rentalOrders).all(),
      cashflowLedger: db.select().from(cashflowLedger).all(),
      priceSnapshots: db.select().from(priceSnapshots).all(),
      portfolioDailyNav: db.select().from(portfolioDailyNav).all(),
      itemPriceHistory: db.select().from(itemPriceHistory).all(),
      appSettings: db.select().from(appSettings).all(),
    },
  };
}

export type BackupExportStage =
  | 'READING'
  | 'DERIVING_KEY'
  | 'ENCRYPTING'
  | 'SAVING';

export interface BackupExportProgress {
  stage: BackupExportStage;
  /** Overall export progress percentage (0..100 integer). */
  percent: number;
}

export function exportEncryptedBackupJson(passphrase: string): string {
  const payload = buildSanitizedBackupPayload();
  const envelope = encryptBackupPayload(JSON.stringify(payload), passphrase);
  return JSON.stringify(envelope, null, 2);
}

export async function exportEncryptedBackupJsonAsync(
  passphrase: string,
  onProgress?: (info: BackupExportProgress) => void,
): Promise<string> {
  if (passphrase.trim().length < 4) {
    throw new Error('备份加密密码至少需要 4 位字符');
  }

  onProgress?.({ stage: 'READING', percent: 5 });
  await new Promise<void>((resolve) => setTimeout(resolve, 0));

  const payload = buildSanitizedBackupPayload();
  const plaintext = JSON.stringify(payload);

  onProgress?.({ stage: 'DERIVING_KEY', percent: 10 });
  await new Promise<void>((resolve) => setTimeout(resolve, 0));

  const envelope = await encryptBackupPayloadAsync(plaintext, passphrase, {
    onProgress: ({ stage, progress }) => {
      if (stage === 'DERIVING_KEY') {
        const percent = Math.round(10 + Math.min(1, Math.max(0, progress)) * 68);
        onProgress?.({ stage: 'DERIVING_KEY', percent });
      } else {
        const percent = Math.round(78 + Math.min(1, Math.max(0, progress)) * 14);
        onProgress?.({ stage: 'ENCRYPTING', percent });
      }
    },
  });

  return JSON.stringify(envelope, null, 2);
}

export type BackupRestoreStage =
  | 'PARSING'
  | 'DERIVING_KEY'
  | 'DECRYPTING'
  | 'WRITING_DB';

export interface BackupRestoreProgress {
  stage: BackupRestoreStage;
  /** Overall restore progress percentage (0..100 integer). */
  percent: number;
}

function parseAndValidateBackupEnvelope(
  rawJson: string,
): EncryptedBackupEnvelope {
  try {
    return JSON.parse(rawJson.trim()) as EncryptedBackupEnvelope;
  } catch {
    throw new Error('备份文件不是有效的 JSON 格式');
  }
}

function parseAndValidateBackupPayload(
  plaintext: string,
): PortfolioBackupPayload {
  let payload: PortfolioBackupPayload;
  try {
    payload = JSON.parse(plaintext) as PortfolioBackupPayload;
  } catch {
    throw new Error('解密后的账本数据结构损坏');
  }

  if (
    !payload ||
    payload.schemaVersion !== 1 ||
    !payload.tables ||
    !Array.isArray(payload.tables.itemDictionary) ||
    !Array.isArray(payload.tables.platformAccounts) ||
    !Array.isArray(payload.tables.assets) ||
    !Array.isArray(payload.tables.tradeOrders) ||
    !Array.isArray(payload.tables.rentalOrders) ||
    !Array.isArray(payload.tables.cashflowLedger) ||
    !Array.isArray(payload.tables.priceSnapshots) ||
    !Array.isArray(payload.tables.portfolioDailyNav) ||
    !Array.isArray(payload.tables.appSettings) ||
    (payload.tables.itemPriceHistory !== undefined &&
      !Array.isArray(payload.tables.itemPriceHistory))
  ) {
    throw new Error('不支持的备份结构版本');
  }

  return payload;
}

function applyRestoredPayloadToDb(
  payload: PortfolioBackupPayload,
): BackupRestoreReport {
  const db = getDb();
  const sqliteDb = getSqliteDb();
  const t = payload.tables;

  sqliteDb.withTransactionSync(() => {
    // Delete child tables first to respect foreign key constraints
    db.delete(cashflowLedger).run();
    db.delete(rentalOrders).run();
    db.delete(tradeOrders).run();
    db.delete(assets).run();
    db.delete(priceSnapshots).run();
    db.delete(itemIntradayPrices).run();
    db.delete(itemPriceHistory).run();
    db.delete(portfolioDailyNav).run();
    db.delete(platformAccounts).run();
    db.delete(itemDictionary).run();
    db.delete(appSettings).run();

    // Insert parent tables first
    for (const row of t.itemDictionary) {
      db.insert(itemDictionary).values(row).run();
    }
    for (const row of t.platformAccounts) {
      db.insert(platformAccounts)
        .values({ ...row, secureCredKey: null, isConnected: 0 })
        .run();
    }
    for (const row of t.assets) {
      db.insert(assets)
        .values({ ...row, holdingPurpose: row.holdingPurpose ?? 'APPRECIATION' })
        .run();
    }
    for (const row of t.tradeOrders) {
      db.insert(tradeOrders).values(row).run();
    }
    for (const row of t.rentalOrders) {
      db.insert(rentalOrders)
        .values({
          ...row,
          isSubleased: row.isSubleased ?? 0,
          subleaseRewardCents: row.subleaseRewardCents ?? 0,
        })
        .run();
    }
    for (const row of t.cashflowLedger) {
      db.insert(cashflowLedger).values(row).run();
    }
    for (const row of t.priceSnapshots) {
      db.insert(priceSnapshots).values(row).run();
    }
    for (const row of t.portfolioDailyNav) {
      db.insert(portfolioDailyNav).values(row).run();
    }
    if (Array.isArray(t.itemPriceHistory)) {
      for (const row of t.itemPriceHistory) {
        db.insert(itemPriceHistory).values(row).run();
      }
    }
    for (const row of t.appSettings) {
      db.insert(appSettings).values(row).run();
    }
    backfillSubleaseFeeSplitIfNeeded(sqliteDb);
  });
  invalidateItemPriceHistoryCache();

  return {
    assetsRestored: t.assets.length,
    tradeOrdersRestored: t.tradeOrders.length,
    rentalOrdersRestored: t.rentalOrders.length,
    cashflowsRestored: t.cashflowLedger.length,
    exportedAt: payload.exportedAt,
  };
}

export function restoreEncryptedBackupJson(
  rawJson: string,
  passphrase: string,
): BackupRestoreReport {
  ensureDatabaseInitialized();
  const envelope = parseAndValidateBackupEnvelope(rawJson);
  const plaintext = decryptBackupPayload(envelope, passphrase);
  const payload = parseAndValidateBackupPayload(plaintext);
  return applyRestoredPayloadToDb(payload);
}

export async function restoreEncryptedBackupJsonAsync(
  rawJson: string,
  passphrase: string,
  onProgress?: (info: BackupRestoreProgress) => void,
): Promise<BackupRestoreReport> {
  ensureDatabaseInitialized();
  const envelope = parseAndValidateBackupEnvelope(rawJson);

  onProgress?.({ stage: 'PARSING', percent: 5 });
  await new Promise<void>((resolve) => setTimeout(resolve, 0));

  onProgress?.({ stage: 'DERIVING_KEY', percent: 10 });
  await new Promise<void>((resolve) => setTimeout(resolve, 0));

  const plaintext = await decryptBackupPayloadAsync(envelope, passphrase, {
    onProgress: ({ stage, progress }) => {
      const clamped = Math.min(1, Math.max(0, progress));
      if (stage === 'DERIVING_KEY') {
        onProgress?.({
          stage: 'DERIVING_KEY',
          percent: Math.round(10 + clamped * 64),
        });
      } else if (stage === 'VERIFYING') {
        onProgress?.({
          stage: 'DECRYPTING',
          percent: Math.round(74 + clamped * 6),
        });
      } else {
        onProgress?.({
          stage: 'DECRYPTING',
          percent: Math.round(80 + clamped * 8),
        });
      }
    },
  });

  const payload = parseAndValidateBackupPayload(plaintext);

  onProgress?.({ stage: 'WRITING_DB', percent: 90 });
  await new Promise<void>((resolve) => setTimeout(resolve, 0));

  return applyRestoredPayloadToDb(payload);
}

function escapeCsvCell(value: string | number | null | undefined): string {
  const str = value === null || value === undefined ? '' : String(value);
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function csvRow(cells: (string | number | null | undefined)[]): string {
  return cells.map(escapeCsvCell).join(',');
}

function formatIsoDate(unixSec: number): string {
  const d = new Date(unixSec * 1000);
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

function centsToYuanFixed(cents: number): string {
  return (cents / 100).toFixed(2);
}

/**
 * Generates an Excel-ready UTF-8 BOM CSV ledger with holdings & cashflow sections.
 */
export function exportPortfolioCsv(
  nowSec: number = Math.floor(Date.now() / 1000),
  language: AppLanguage = 'zh-CN',
): string {
  const snap = loadFullPortfolioState();
  const dictMap = new Map(snap.dictionary.map((d) => [d.canonicalId, d]));
  const assetNameMap = new Map<string, string>();
  const rentalsByAsset: Record<string, typeof snap.rentalOrders> = {};

  for (const r of snap.rentalOrders) {
    if (
      !r.assetId ||
      r.matchConfidence === 'IGNORED' ||
      r.matchConfidence === 'PENDING_CONFIRM'
    ) {
      continue;
    }
    if (!rentalsByAsset[r.assetId]) rentalsByAsset[r.assetId] = [];
    rentalsByAsset[r.assetId].push(r);
  }

  const isEn = language === 'en';
  const lines: string[] = [];
  lines.push(csvRow([isEn ? '[Holdings]' : '【持仓单品资产明细】']));
  lines.push(
    csvRow(
      isEn
        ? [
            'Name',
            'Market Hash Name',
            'Float',
            'Pattern Seed',
            'Status',
            'Purchase Platform',
            'Purchase Date',
            'Purchase Cost (CNY)',
            'Current Valuation (CNY)',
            'Cumulative Net Rent (CNY)',
            'Principal PnL (CNY)',
            'Realized Rental APR (%)',
            'Comprehensive APR (%)',
            'Payback (%)',
          ]
        : [
            '中文名称',
            '英文标准名',
            '磨损值',
            '模板编号',
            '当前状态',
            '购入平台',
            '购入日期',
            '购入成本(元)',
            '当前估值(元)',
            '累计净租金(元)',
            '本金浮盈亏(元)',
            '纯租金真实年化(%)',
            '综合年化(%)',
            '回本进度(%)',
          ],
    ),
  );

  for (const asset of snap.assets) {
    const dict = dictMap.get(asset.canonicalId);
    const displayName = itemDisplayName(language, dict, asset.canonicalId);
    assetNameMap.set(asset.id, displayName);

    const metrics = computeAssetMetrics(
      asset,
      rentalsByAsset[asset.id] ?? [],
      snap.prices[asset.canonicalId],
      snap.feeConfig,
      nowSec,
      snap.primaryValuationPlatform,
    );

    lines.push(
      csvRow([
        displayName,
        dict?.marketHashName ?? asset.canonicalId,
        asset.paintWearRaw ?? '',
        asset.paintSeed ?? '',
        formatExportStatus(asset.status, language),
        formatExportPlatform(asset.purchasePlatform, language),
        formatIsoDate(asset.purchaseTime),
        centsToYuanFixed(asset.purchaseCostCents),
        centsToYuanFixed(metrics.marketFloorValueCents),
        centsToYuanFixed(metrics.netRentEarnedCents),
        metrics.principalPnlCents !== null
          ? centsToYuanFixed(metrics.principalPnlCents)
          : '',
        metrics.realizedRentalApr !== null
          ? (metrics.realizedRentalApr * 100).toFixed(2)
          : '',
        metrics.comprehensiveApr !== null
          ? (metrics.comprehensiveApr * 100).toFixed(2)
          : '',
        metrics.paybackRatio !== null
          ? (metrics.paybackRatio * 100).toFixed(1)
          : '',
      ]),
    );
  }

  lines.push('');
  lines.push(csvRow([isEn ? '[Cashflows]' : '【现金流与租售流水台账】']));
  lines.push(
    csvRow(
      isEn
        ? ['Date', 'Type', 'Amount (CNY)', 'Item', 'Notes']
        : ['日期', '流水类型', '金额(元)', '关联单品', '备注'],
    ),
  );

  const sortedCashflows = [...snap.cashflows].sort(
    (a, b) => b.flowTime - a.flowTime,
  );
  for (const cf of sortedCashflows) {
    lines.push(
      csvRow([
        formatIsoDate(cf.flowTime),
        formatExportCashflowType(cf.flowType, language),
        centsToYuanFixed(cf.amountCents),
        cf.assetId ? (assetNameMap.get(cf.assetId) ?? cf.assetId) : '',
        localizeStoredNote(language, cf.notes),
      ]),
    );
  }

  return `\uFEFF${lines.join('\r\n')}\r\n`;
}

function centsToYuanNum(cents: number): number {
  return Math.round(cents) / 100;
}

/**
 * Generates a real multi-sheet `.xlsx` Excel workbook (`Holdings`, `Cashflows`, `Summary`)
 * with styled frozen header rows, auto-fitted column widths, and native numeric cells.
 */
export function exportPortfolioXlsx(
  nowSec: number = Math.floor(Date.now() / 1000),
  language: AppLanguage = 'zh-CN',
): Uint8Array {
  const snap = loadFullPortfolioState();
  const dictMap = new Map(snap.dictionary.map((d) => [d.canonicalId, d]));
  const assetNameMap = new Map<string, string>();
  const rentalsByAsset: Record<string, typeof snap.rentalOrders> = {};

  for (const r of snap.rentalOrders) {
    if (
      !r.assetId ||
      r.matchConfidence === 'IGNORED' ||
      r.matchConfidence === 'PENDING_CONFIRM'
    ) {
      continue;
    }
    if (!rentalsByAsset[r.assetId]) rentalsByAsset[r.assetId] = [];
    rentalsByAsset[r.assetId].push(r);
  }

  const isEn = language === 'en';
  const holdingHeaders = isEn
    ? [
        'Name',
        'Market Hash Name',
        'Float',
        'Pattern Seed',
        'Status',
        'Purchase Platform',
        'Purchase Date',
        'Purchase Cost (CNY)',
        'Current Valuation (CNY)',
        'Cumulative Net Rent (CNY)',
        'Principal PnL (CNY)',
        'Realized Rental APR (%)',
        'Comprehensive APR (%)',
        'Payback (%)',
      ]
    : [
        '中文名称',
        '英文标准名',
        '磨损值',
        '模板编号',
        '当前状态',
        '购入平台',
        '购入日期',
        '购入成本(元)',
        '当前估值(元)',
        '累计净租金(元)',
        '本金浮盈亏(元)',
        '纯租金真实年化(%)',
        '综合年化(%)',
        '回本进度(%)',
      ];

  const holdingRows: XlsxCellInput[][] = [];
  let activeCount = 0;
  let settledCount = 0;
  let activeCostCents = 0;
  let activeMarketValueCents = 0;
  let totalNetRentCents = 0;

  for (const asset of snap.assets) {
    const dict = dictMap.get(asset.canonicalId);
    const displayName = itemDisplayName(language, dict, asset.canonicalId);
    assetNameMap.set(asset.id, displayName);

    const metrics = computeAssetMetrics(
      asset,
      rentalsByAsset[asset.id] ?? [],
      snap.prices[asset.canonicalId],
      snap.feeConfig,
      nowSec,
      snap.primaryValuationPlatform,
    );

    totalNetRentCents += metrics.netRentEarnedCents;
    if (asset.status === 'SETTLED') {
      settledCount += 1;
    } else {
      activeCount += 1;
      activeCostCents += asset.purchaseCostCents;
      activeMarketValueCents += metrics.marketFloorValueCents;
    }

    holdingRows.push([
      displayName,
      dict?.marketHashName ?? asset.canonicalId,
      asset.paintWearRaw ?? '',
      asset.paintSeed !== null && asset.paintSeed !== undefined
        ? { value: asset.paintSeed, style: 'integer' }
        : '',
      formatExportStatus(asset.status, language),
      formatExportPlatform(asset.purchasePlatform, language),
      formatIsoDate(asset.purchaseTime),
      { value: centsToYuanNum(asset.purchaseCostCents), style: 'currency' },
      { value: centsToYuanNum(metrics.marketFloorValueCents), style: 'currency' },
      { value: centsToYuanNum(metrics.netRentEarnedCents), style: 'currency' },
      metrics.principalPnlCents !== null
        ? { value: centsToYuanNum(metrics.principalPnlCents), style: 'currency' }
        : '',
      metrics.realizedRentalApr !== null
        ? { value: Number((metrics.realizedRentalApr * 100).toFixed(2)), style: 'percent2' }
        : '',
      metrics.comprehensiveApr !== null
        ? { value: Number((metrics.comprehensiveApr * 100).toFixed(2)), style: 'percent2' }
        : '',
      metrics.paybackRatio !== null
        ? { value: Number((metrics.paybackRatio * 100).toFixed(1)), style: 'percent1' }
        : '',
    ]);
  }

  const cashflowHeaders = isEn
    ? ['Date', 'Type', 'Amount (CNY)', 'Item', 'Notes']
    : ['日期', '流水类型', '金额(元)', '关联单品', '备注'];

  const sortedCashflows = [...snap.cashflows].sort(
    (a, b) => b.flowTime - a.flowTime,
  );
  const cashflowRows: XlsxCellInput[][] = sortedCashflows.map((cf) => [
    formatIsoDate(cf.flowTime),
    formatExportCashflowType(cf.flowType, language),
    { value: centsToYuanNum(cf.amountCents), style: 'currency' },
    cf.assetId ? (assetNameMap.get(cf.assetId) ?? cf.assetId) : '',
    localizeStoredNote(language, cf.notes),
  ]);

  const summarySheet: XlsxSheetSpec = {
    name: isEn ? 'Summary' : '资产总览',
    headers: isEn ? ['Metric', 'Value'] : ['统计项', '数值'],
    rows: [
      [isEn ? 'Export Date' : '导出日期', formatIsoDate(nowSec)],
      [
        isEn ? 'Active Holdings' : '在持饰品数',
        { value: activeCount, style: 'integer' },
      ],
      [
        isEn ? 'Settled Positions' : '已平仓饰品数',
        { value: settledCount, style: 'integer' },
      ],
      [
        isEn ? 'Active Purchase Cost (CNY)' : '在持购入总成本(元)',
        { value: centsToYuanNum(activeCostCents), style: 'currency' },
      ],
      [
        isEn ? 'Active Market Valuation (CNY)' : '在持当前总估值(元)',
        { value: centsToYuanNum(activeMarketValueCents), style: 'currency' },
      ],
      [
        isEn ? 'Cumulative Net Rent (CNY)' : '累计净租金收益(元)',
        { value: centsToYuanNum(totalNetRentCents), style: 'currency' },
      ],
      [
        isEn ? 'Cashflow Records' : '现金流流水笔数',
        { value: sortedCashflows.length, style: 'integer' },
      ],
    ],
    freezeHeader: true,
    minColWidth: 18,
  };

  return buildXlsxWorkbookBytes(
    [
      {
        name: isEn ? 'Holdings' : '持仓明细',
        headers: holdingHeaders,
        rows: holdingRows,
        freezeHeader: true,
      },
      {
        name: isEn ? 'Cashflows' : '现金流台账',
        headers: cashflowHeaders,
        rows: cashflowRows,
        freezeHeader: true,
      },
      summarySheet,
    ],
    nowSec * 1000,
  );
}
