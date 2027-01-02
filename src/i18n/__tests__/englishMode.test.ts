import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  __resetTestMemoryDatabase,
  testSqliteAdapter,
} from '@/db/__tests__/mockExpoSqlite';
import { resetDatabaseInitFlagForTests } from '@/db/client';
import { createManualAsset, upsertDictionaryEntryIfMissing } from '@/db/repositories/portfolioRepo';
import { exportPortfolioCsv } from '@/engine/backupService';
import { assetCardMessages } from '@/i18n/messages/assetCard';
import { chartsMessages } from '@/i18n/messages/charts';
import { dashboardMessages } from '@/i18n/messages/dashboard';
import { dashboardEditorMessages } from '@/i18n/messages/dashboardEditor';
import { detailMessages } from '@/i18n/messages/detail';
import { holdingsMessages } from '@/i18n/messages/holdings';
import { logsMessages } from '@/i18n/messages/logs';
import { navigationMessages } from '@/i18n/messages/navigation';
import { orderMessages } from '@/i18n/messages/orders';
import { rentalMessages } from '@/i18n/messages/rental';
import { screenshotMessages } from '@/i18n/messages/screenshot';
import { settingsMessages } from '@/i18n/messages/settings';
import { syncMessages } from '@/i18n/messages/sync';
import { syncFeedbackMessages } from '@/i18n/messages/syncFeedback';
import { webSyncMessages } from '@/i18n/messages/webSync';
import {
  localizeAccountLabel,
  localizeErrorMessage,
  localizeStoredNote,
} from '@/i18n/storedText';

vi.mock('expo-constants', () => ({
  default: { expoConfig: { version: '0.3.0' } },
}));

vi.mock('expo-updates', () => ({
  runtimeVersion: '0.3.0',
  channel: 'preview',
  isEnabled: true,
  isEmbeddedLaunch: true,
  updateId: null,
  createdAt: new Date('2026-12-25T08:00:00Z'),
  checkForUpdateAsync: vi.fn().mockResolvedValue({ isAvailable: false }),
  fetchUpdateAsync: vi.fn(),
  reloadAsync: vi.fn(),
}));

vi.mock('react-native', () => ({
  Platform: { OS: 'android' },
}));

const CJK_RE = /[\u4e00-\u9fff]/;

function collectEnglishLeaks(
  namespace: string,
  node: unknown,
  path: string[] = [],
): string[] {
  if (
    Array.isArray(node) &&
    node.length === 2 &&
    typeof node[0] === 'string' &&
    typeof node[1] === 'string'
  ) {
    if (CJK_RE.test(node[1])) {
      return [`${namespace}.${path.join('.')}: ${node[1]}`];
    }
    return [];
  }
  if (node && typeof node === 'object') {
    const leaks: string[] = [];
    for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
      leaks.push(...collectEnglishLeaks(namespace, v, [...path, k]));
    }
    return leaks;
  }
  return [];
}

describe('English mode localization completeness', () => {
  beforeEach(() => {
    __resetTestMemoryDatabase();
    resetDatabaseInitFlagForTests();
    void testSqliteAdapter;
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('has zero Chinese characters in the English slot of every message catalog', () => {
    const catalogs: Record<string, unknown> = {
      assetCardMessages,
      chartsMessages,
      dashboardMessages,
      dashboardEditorMessages,
      detailMessages,
      holdingsMessages,
      logsMessages,
      navigationMessages,
      orderMessages,
      rentalMessages,
      screenshotMessages,
      settingsMessages,
      syncMessages,
      syncFeedbackMessages,
      webSyncMessages,
    };

    const leaks = Object.entries(catalogs).flatMap(([name, catalog]) =>
      collectEnglishLeaks(name, catalog),
    );
    expect(leaks).toEqual([]);
  });

  it('translates known system notes and Recycle Bin reasons while preserving custom text', () => {
    expect(localizeStoredNote('en', '移出账本')).toBe('Removed from ledger');
    expect(localizeStoredNote('en', '自用移出账本')).toBe('Moved to personal use');
    expect(localizeStoredNote('en', '撤回交易自动清理')).toBe(
      'Auto-cleaned after reversed trade',
    );
    expect(localizeStoredNote('en', '由 BUFF 买单自动建档')).toBe(
      'Auto-created from BUFF buy order',
    );
    expect(
      localizeStoredNote('en', '由 UUYP 租单自动创建，待同步买单或补录成本'),
    ).toBe('Auto-created from UUYP rental; sync buy order or add cost');
    expect(localizeStoredNote('en', '手动建档买入 (C5)')).toBe('Manual buy (C5)');
    expect(localizeStoredNote('en', 'C5 同步租金 (8天)')).toBe('C5 synced rent (8d)');
    expect(localizeStoredNote('en', 'ECO 同步租金 (10天)')).toBe('ECO synced rent (10d)');
    expect(localizeStoredNote('en', 'C5 同步赔偿收入')).toBe('C5 synced compensation');
    expect(localizeStoredNote('en', 'C5 租金 (8天) · 赔付')).toBe('C5 rent (8d) · compensation');
    expect(localizeStoredNote('en', '赔偿收入')).toBe('Compensation income');
    expect(localizeStoredNote('en', '补录历史卖单附带购入成本')).toBe(
      'Purchase cost from historical sale',
    );
    expect(localizeStoredNote('en', '手动补录历史卖单 (SOLD)')).toBe(
      'Manual historical sale (Sold)',
    );
    expect(localizeStoredNote('en', '平仓结算 (BOUGHT_OUT)')).toBe(
      'Settled (Bought out)',
    );
    expect(
      localizeStoredNote('en', '由 Steam [主号] 公开库存扫描导入，待补录购入成本'),
    ).toBe('Imported via Steam [Primary] inventory scan; cost pending');
    expect(
      localizeStoredNote('en', '由 Steam 公开库存自动扫描导入，待补录购入成本'),
    ).toBe('Imported via Steam public inventory scan; cost pending');
    expect(localizeStoredNote('en', 'UUYP 提现手续费 (支付宝)')).toBe(
      'UUYP withdrawal fee (Alipay)',
    );
    expect(localizeStoredNote('en', '自定义备注保留原样')).toBe('自定义备注保留原样');
    expect(localizeStoredNote('zh-CN', '自用移出账本')).toBe('自用移出账本');
  });

  it('translates default auto-generated account labels while preserving custom labels', () => {
    expect(localizeAccountLabel('en', '账号 1')).toBe('Account 1');
    expect(localizeAccountLabel('en', '账号 12')).toBe('Account 12');
    expect(localizeAccountLabel('en', '主号')).toBe('Primary');
    expect(localizeAccountLabel('en', '演示账号 (BUFF)')).toBe('Demo (BUFF)');
    expect(localizeAccountLabel('en', 'My Main')).toBe('My Main');
    expect(localizeAccountLabel('zh-CN', '账号 1')).toBe('账号 1');
  });

  it('maps known Chinese backend/domain errors to English', () => {
    expect(
      localizeErrorMessage('en', new Error('未找到对应的平台账号')),
    ).toBe('Platform account not found.');
    expect(
      localizeErrorMessage('en', new Error('SteamDT 行情请求失败 (HTTP 502)')),
    ).toBe('SteamDT quote request failed (HTTP 502).');
    expect(
      localizeErrorMessage('en', new Error('CSQAQ 批量异常')),
    ).toBe('CSQAQ 批量异常');
    expect(
      localizeErrorMessage('zh-CN', new Error('未找到对应的平台账号')),
    ).toBe('未找到对应的平台账号');

    const vlmAndDomainMessages = [
      '请先填写接口地址与模型名称',
      '请先填写 API Key',
      '请先填写视觉模型 API Key',
      '连接成功（128 ms），模型「gpt-4o」已就绪',
      '鉴权失败（HTTP 401），请检查 API Key 是否正确',
      '接口地址或模型名不存在（HTTP 404）：not found',
      '接口返回 HTTP 500：server error',
      '连接超时（12 秒），请检查网络或电脑端防火墙/内网穿透',
      '无法连接到该地址（Network request failed）。若连接自己电脑，请确认手机与电脑在同一 Wi-Fi 或已开启 Tailscale/内网穿透',
      '请选择饰品或输入饰品名称',
      '买入金额必须大于 0 元',
      'CSQAQ 接口拒绝访问，请检查 ApiToken 或在 CSQAQ 官网绑定当前公网 IP 白名单',
      'CSQAQ IP 白名单受限（IP blocked），请先在 CSQAQ 官网绑定当前公网 IP',
      'SteamDT 返回异常: invalid key',
      'SteamDT 分时K线请求失败 (HTTP 503)',
      'SteamDT 分时K线异常: rate limit',
      '采集当前页失败: SyntaxError',
    ];
    for (const zhMsg of vlmAndDomainMessages) {
      const translated = localizeErrorMessage('en', zhMsg);
      expect(CJK_RE.test(translated), `English leak for: ${zhMsg} -> ${translated}`).toBe(false);
    }
  });

  it('formats embedded runtime version badge and OTA status message in English', async () => {
    vi.stubGlobal('__DEV__', false);
    const { checkAndApplyOtaUpdate, getAppRuntimeVersionInfo } = await import(
      '@/utils/appVersionInfo'
    );
    const info = getAppRuntimeVersionInfo('en');
    expect(info.compactBadge).toContain('APK embedded');
    expect(CJK_RE.test(info.compactBadge)).toBe(false);

    const ota = await checkAndApplyOtaUpdate('en');
    expect(ota.status).toBe('UP_TO_DATE');
    expect(CJK_RE.test(ota.message)).toBe(false);
  });

  it('exports English headers, names, and notes in CSV when language is en', () => {
    const canonId = upsertDictionaryEntryIfMissing({
      canonicalId: 'ak47-vulcan-ft',
      marketHashName: 'AK-47 | Vulcan (Field-Tested)',
      cnName: 'AK-47 | 火神 (久经沙场)',
      weaponType: 'RIFLE',
      exterior: 'FT',
      iconUrl: null,
    });
    createManualAsset({
      canonicalId: canonId,
      purchasePlatform: 'BUFF',
      purchaseCostCents: 150000,
      purchaseTime: 1_750_000_000,
      initialStatus: 'IN_INVENTORY',
    });

    const csvEn = exportPortfolioCsv(1_750_086_400, 'en');
    expect(csvEn).toContain('[Holdings]');
    expect(csvEn).toContain('[Cashflows]');
    expect(csvEn).toContain('AK-47 | Vulcan (Field-Tested)');
    expect(csvEn).toContain('Manual buy (BUFF)');
    expect(CJK_RE.test(csvEn)).toBe(false);

    const csvZh = exportPortfolioCsv(1_750_086_400);
    expect(csvZh).toContain('【持仓单品资产明细】');
    expect(csvZh).toContain('AK-47 | 火神 (久经沙场)');
  });
});
