import { beforeEach, describe, expect, it } from 'vitest';
import {
  decryptBackupPayload,
  decryptBackupPayloadAsync,
  encryptBackupPayload,
  encryptBackupPayloadAsync,
  pbkdf2Sha256,
  pbkdf2Sha256Async,
  type BackupDecryptStage,
  type BackupEncryptStage,
} from '@/engine/backupCrypto';
import {
  buildSanitizedBackupPayload,
  exportEncryptedBackupJson,
  exportEncryptedBackupJsonAsync,
  exportPortfolioCsv,
  exportPortfolioXlsx,
  restoreEncryptedBackupJson,
  restoreEncryptedBackupJsonAsync,
  type BackupExportProgress,
  type BackupRestoreProgress,
} from '@/engine/backupService';
import { computeCrc32 } from '@/utils/xlsxWriter';
import { utf8ToBytes } from '@/infra/crypto/sha256';
import { ensureDatabaseInitialized, getDb } from '@/db/client';
import { rentalOrders } from '@/db/schema';
import { loadFullPortfolioState } from '@/db/repositories/portfolioRepo';
import { clearAllPortfolioData, seedDemoPortfolio } from '@/db/seed';

describe('Milestone 4: Encrypted Backup Crypto & CSV Export', () => {
  beforeEach(() => {
    ensureDatabaseInitialized();
    seedDemoPortfolio();
  });

  it('encrypts and decrypts UTF-8 payload, rejects wrong passphrase and tampered ciphertext', () => {
    const sample = JSON.stringify({ note: 'CS租账通端侧加密测试', amount: 12345 });
    const envelope = encryptBackupPayload(sample, 'my-secret-2026', 2000);

    expect(envelope.format).toBe('CS_RENT_LEDGER_BACKUP');
    expect(decryptBackupPayload(envelope, 'my-secret-2026')).toBe(sample);

    // Wrong passphrase must fail MAC verification
    expect(() => decryptBackupPayload(envelope, 'wrong-pass')).toThrow(
      '密码错误或备份文件已损坏',
    );

    // 1-char ciphertext tamper must fail MAC verification
    const tamperedChar = envelope.ciphertextB64[0] === 'A' ? 'B' : 'A';
    const tampered = {
      ...envelope,
      ciphertextB64: tamperedChar + envelope.ciphertextB64.slice(1),
    };
    expect(() => decryptBackupPayload(tampered, 'my-secret-2026')).toThrow(
      '密码错误或备份文件已损坏',
    );
  });

  it('strips secureCredKey from backups and performs lossless SQLite export -> clear -> restore', () => {
    const before = loadFullPortfolioState();
    expect(before.assets.length).toBeGreaterThanOrEqual(10);

    // Security red line: backup payload must never include secureCredKey references
    const sanitized = buildSanitizedBackupPayload();
    for (const acc of sanitized.tables.platformAccounts) {
      expect(acc.secureCredKey).toBeNull();
    }

    const encryptedJson = exportEncryptedBackupJson('cs2-backup-pass');
    expect(encryptedJson).not.toContain('cred_');

    clearAllPortfolioData();
    const afterClear = loadFullPortfolioState();
    expect(afterClear.assets).toHaveLength(0);
    expect(afterClear.rentalOrders).toHaveLength(0);

    const report = restoreEncryptedBackupJson(encryptedJson, 'cs2-backup-pass');
    expect(report.assetsRestored).toBe(before.assets.length);
    expect(report.rentalOrdersRestored).toBe(before.rentalOrders.length);
    expect(report.tradeOrdersRestored).toBe(before.tradeOrders.length);
    expect(report.cashflowsRestored).toBe(before.cashflows.length);

    const afterRestore = loadFullPortfolioState();
    expect(afterRestore.assets).toHaveLength(before.assets.length);
    expect(afterRestore.rentalOrders).toHaveLength(before.rentalOrders.length);
    expect(afterRestore.cashflows).toHaveLength(before.cashflows.length);
    expect(afterRestore.dailyNavs).toHaveLength(before.dailyNavs.length);
  });

  it('matches pbkdf2Sha256 output bit-for-bit in pbkdf2Sha256Async and reports progress', async () => {
    const salt = utf8ToBytes('virent-test-salt-16');
    const syncKey = pbkdf2Sha256('test-pass-2026', salt, 1200, 64);
    const fractions: number[] = [];
    const asyncKey = await pbkdf2Sha256Async(
      'test-pass-2026',
      salt,
      1200,
      64,
      (f) => fractions.push(f),
      300,
    );

    expect(Array.from(asyncKey)).toEqual(Array.from(syncKey));
    expect(fractions.length).toBeGreaterThanOrEqual(2);
    expect(fractions[fractions.length - 1]).toBe(1);
    for (let i = 1; i < fractions.length; i++) {
      expect(fractions[i]).toBeGreaterThanOrEqual(fractions[i - 1]);
    }
  });

  it('encrypts asynchronously with stage progress and restores losslessly', async () => {
    const before = loadFullPortfolioState();
    const stages: BackupEncryptStage[] = [];
    const envelope = await encryptBackupPayloadAsync(
      JSON.stringify({ msg: '异步加密测试' }),
      'async-pass',
      {
        iterations: 1500,
        onProgress: ({ stage }) => {
          if (stages[stages.length - 1] !== stage) stages.push(stage);
        },
      },
    );
    expect(stages).toEqual(['DERIVING_KEY', 'ENCRYPTING']);
    expect(decryptBackupPayload(envelope, 'async-pass')).toBe(
      JSON.stringify({ msg: '异步加密测试' }),
    );

    const events: BackupExportProgress[] = [];
    const encryptedJson = await exportEncryptedBackupJsonAsync(
      'cs2-async-backup',
      (info) => events.push(info),
    );
    expect(encryptedJson).not.toContain('cred_');
    expect(events.some((e) => e.stage === 'READING')).toBe(true);
    expect(events.some((e) => e.stage === 'DERIVING_KEY')).toBe(true);
    expect(events.some((e) => e.stage === 'ENCRYPTING')).toBe(true);
    expect(events[events.length - 1]?.percent).toBeGreaterThanOrEqual(90);
    for (let i = 1; i < events.length; i++) {
      expect(events[i].percent).toBeGreaterThanOrEqual(events[i - 1].percent);
    }

    clearAllPortfolioData();
    const report = restoreEncryptedBackupJson(encryptedJson, 'cs2-async-backup');
    expect(report.assetsRestored).toBe(before.assets.length);
    expect(report.rentalOrdersRestored).toBe(before.rentalOrders.length);
  });

  it('decrypts asynchronously with stage progress, rejects wrong/tampered inputs, and restores losslessly', async () => {
    const sample = JSON.stringify({ msg: '异步解密测试' });
    const envelope = encryptBackupPayload(sample, 'async-dec-pass', 1500);
    const stages: BackupDecryptStage[] = [];
    const decrypted = await decryptBackupPayloadAsync(
      envelope,
      'async-dec-pass',
      {
        onProgress: ({ stage }) => {
          if (stages[stages.length - 1] !== stage) stages.push(stage);
        },
      },
    );
    expect(decrypted).toBe(sample);
    expect(stages).toEqual(['DERIVING_KEY', 'VERIFYING', 'DECRYPTING']);

    await expect(
      decryptBackupPayloadAsync(envelope, 'wrong-pass'),
    ).rejects.toThrow('密码错误或备份文件已损坏');

    const tamperedChar = envelope.ciphertextB64[0] === 'A' ? 'B' : 'A';
    const tampered = {
      ...envelope,
      ciphertextB64: tamperedChar + envelope.ciphertextB64.slice(1),
    };
    await expect(
      decryptBackupPayloadAsync(tampered, 'async-dec-pass'),
    ).rejects.toThrow('密码错误或备份文件已损坏');

    const before = loadFullPortfolioState();
    const encryptedJson = exportEncryptedBackupJson('cs2-async-restore');
    clearAllPortfolioData();
    expect(loadFullPortfolioState().assets).toHaveLength(0);

    const events: BackupRestoreProgress[] = [];
    const report = await restoreEncryptedBackupJsonAsync(
      encryptedJson,
      'cs2-async-restore',
      (info) => events.push(info),
    );
    expect(report.assetsRestored).toBe(before.assets.length);
    expect(report.tradeOrdersRestored).toBe(before.tradeOrders.length);
    expect(report.rentalOrdersRestored).toBe(before.rentalOrders.length);
    expect(report.cashflowsRestored).toBe(before.cashflows.length);
    expect(events.some((e) => e.stage === 'PARSING')).toBe(true);
    expect(events.some((e) => e.stage === 'DERIVING_KEY')).toBe(true);
    expect(events.some((e) => e.stage === 'DECRYPTING')).toBe(true);
    expect(events.some((e) => e.stage === 'WRITING_DB')).toBe(true);
    for (let i = 1; i < events.length; i++) {
      expect(events[i].percent).toBeGreaterThanOrEqual(events[i - 1].percent);
    }

    const after = loadFullPortfolioState();
    expect(after.assets).toHaveLength(before.assets.length);
    expect(after.rentalOrders).toHaveLength(before.rentalOrders.length);
    expect(after.cashflows).toHaveLength(before.cashflows.length);
  });

  it('round-trips a large (>150KB) payload cleanly with the optimized Base64 codec', () => {
    const largePayload = JSON.stringify({
      blob: 'VirentCS2-'.repeat(16000), // ~160 KB
    });
    expect(largePayload.length).toBeGreaterThan(150_000);
    const envelope = encryptBackupPayload(largePayload, 'large-pass', 1000);
    expect(decryptBackupPayload(envelope, 'large-pass')).toBe(largePayload);
  });

  it('exports Excel-ready UTF-8 BOM CSV containing holdings and cashflow sections', () => {
    const csv = exportPortfolioCsv();
    expect(csv.startsWith('\uFEFF')).toBe(true);
    expect(csv).toContain('【持仓单品资产明细】');
    expect(csv).toContain('【现金流与租售流水台账】');
    expect(csv).toContain('购入成本(元)');
    expect(csv).toContain('纯租金真实年化(%)');
    expect(csv).toContain('购入支出');
    expect(csv).toContain('租金收入');
    expect(csv).not.toContain('PURCHASE_OUT');
    expect(csv).not.toContain('RENT_IN');
    expect(csv).not.toContain('RENTING');
  });

  it('excludes IGNORED and PENDING_CONFIRM rentals from exported CSV cumulative net rent', () => {
    const nowSec = Math.floor(Date.now() / 1000);
    const db = getDb();
    db.insert(rentalOrders)
      .values([
        {
          id: 'csv-ignored-rent',
          platform: 'UUYP',
          externalLeaseId: 'EXT-CSV-IGN',
          assetId: 'demo-asset-bfk',
          canonicalId: 'bfk-doppler-fn',
          matchConfidence: 'IGNORED',
          status: 'COMPLETED',
          leaseDays: 10,
          dailyRentCents: 10000,
          grossRentCents: 100000,
          platformFeeCents: 0,
          netRentCents: 100000,
          depositCents: 0,
          compensationCents: 0,
          startTime: nowSec - 20 * 86400,
          expectedEndTime: nowSec - 10 * 86400,
          actualReturnTime: nowSec - 10 * 86400,
          cooldownEndTime: null,
          rawPayloadJson: null,
          createdAt: nowSec - 20 * 86400,
          updatedAt: nowSec - 10 * 86400,
        },
        {
          id: 'csv-pending-rent',
          platform: 'UUYP',
          externalLeaseId: 'EXT-CSV-PEND',
          assetId: 'demo-asset-bfk',
          canonicalId: 'bfk-doppler-fn',
          matchConfidence: 'PENDING_CONFIRM',
          status: 'COMPLETED',
          leaseDays: 10,
          dailyRentCents: 5000,
          grossRentCents: 50000,
          platformFeeCents: 0,
          netRentCents: 50000,
          depositCents: 0,
          compensationCents: 0,
          startTime: nowSec - 15 * 86400,
          expectedEndTime: nowSec - 5 * 86400,
          actualReturnTime: nowSec - 5 * 86400,
          cooldownEndTime: null,
          rawPayloadJson: null,
          createdAt: nowSec - 15 * 86400,
          updatedAt: nowSec - 5 * 86400,
        },
      ])
      .run();

    const csv = exportPortfolioCsv(nowSec);
    const bfkRow = csv
      .split(/\r?\n/)
      .find((line) => line.includes('Butterfly Knife | Doppler'));
    expect(bfkRow).toBeDefined();

    const snap = loadFullPortfolioState();
    const expectedBfkRentCents = snap.rentalOrders
      .filter(
        (r) =>
          r.assetId === 'demo-asset-bfk' &&
          r.matchConfidence !== 'IGNORED' &&
          r.matchConfidence !== 'PENDING_CONFIRM',
      )
      .reduce((sum, r) => sum + r.netRentCents + r.compensationCents, 0);
    const cols = (bfkRow as string).split(',');
    // Column index 9 is Cumulative Net Rent (CNY)
    expect(cols[9]).toBe((expectedBfkRentCents / 100).toFixed(2));
  });

  it('exports a valid multi-sheet .xlsx workbook (ZIP CRC32 + OOXML sheets) in both zh-CN and en', () => {
    const unzipStore = (buf: Uint8Array): Map<string, string> => {
      const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
      const decoder = new TextDecoder('utf-8');
      const eocdOffset = buf.byteLength - 22;
      expect(view.getUint32(eocdOffset, true)).toBe(0x06054b50);
      const entryCount = view.getUint16(eocdOffset + 10, true);
      const cdOffset = view.getUint32(eocdOffset + 16, true);

      const files = new Map<string, string>();
      let pos = cdOffset;
      for (let i = 0; i < entryCount; i++) {
        expect(view.getUint32(pos, true)).toBe(0x02014b50);
        const crc = view.getUint32(pos + 16, true);
        const size = view.getUint32(pos + 24, true);
        const nameLen = view.getUint16(pos + 28, true);
        const localOffset = view.getUint32(pos + 42, true);
        const name = decoder.decode(buf.subarray(pos + 46, pos + 46 + nameLen));
        pos += 46 + nameLen;

        expect(view.getUint32(localOffset, true)).toBe(0x04034b50);
        const localNameLen = view.getUint16(localOffset + 26, true);
        const dataStart = localOffset + 30 + localNameLen;
        const payload = buf.subarray(dataStart, dataStart + size);
        expect(computeCrc32(payload)).toBe(crc);
        files.set(name, decoder.decode(payload));
      }
      return files;
    };

    const nowSec = Math.floor(Date.now() / 1000);
    const zhBytes = exportPortfolioXlsx(nowSec, 'zh-CN');
    const zhFiles = unzipStore(zhBytes);
    expect(zhFiles.has('[Content_Types].xml')).toBe(true);
    expect(zhFiles.has('_rels/.rels')).toBe(true);
    expect(zhFiles.has('xl/styles.xml')).toBe(true);
    expect(zhFiles.get('xl/workbook.xml')).toContain('name="持仓明细"');
    expect(zhFiles.get('xl/workbook.xml')).toContain('name="现金流台账"');
    expect(zhFiles.get('xl/workbook.xml')).toContain('name="资产总览"');
    expect(zhFiles.get('xl/worksheets/sheet1.xml')).toContain('Butterfly Knife | Doppler');
    expect(zhFiles.get('xl/worksheets/sheet1.xml')).toContain('state="frozen"');
    expect(zhFiles.get('xl/worksheets/sheet1.xml')).toContain('租赁生息中');
    expect(zhFiles.get('xl/worksheets/sheet1.xml')).not.toContain('RENTING');
    expect(zhFiles.get('xl/worksheets/sheet2.xml')).toContain('租金收入');
    expect(zhFiles.get('xl/worksheets/sheet2.xml')).not.toContain('RENT_IN');

    const enBytes = exportPortfolioXlsx(nowSec, 'en');
    const enFiles = unzipStore(enBytes);
    expect(enFiles.get('xl/workbook.xml')).toContain('name="Holdings"');
    expect(enFiles.get('xl/workbook.xml')).toContain('name="Cashflows"');
    expect(enFiles.get('xl/workbook.xml')).toContain('name="Summary"');
    expect(enFiles.get('xl/worksheets/sheet1.xml')).toContain('Rented');
    expect(enFiles.get('xl/worksheets/sheet1.xml')).not.toContain('RENTING');
    expect(enFiles.get('xl/worksheets/sheet2.xml')).toContain('Rental Income');
    expect(enFiles.get('xl/worksheets/sheet2.xml')).not.toContain('RENT_IN');
    expect(/[\u4e00-\u9fff]/.test(enFiles.get('xl/worksheets/sheet1.xml') ?? '')).toBe(false);
    expect(/[\u4e00-\u9fff]/.test(enFiles.get('xl/worksheets/sheet2.xml') ?? '')).toBe(false);
    expect(/[\u4e00-\u9fff]/.test(enFiles.get('xl/worksheets/sheet3.xml') ?? '')).toBe(false);
  });
});
