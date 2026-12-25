import { beforeEach, describe, expect, it } from 'vitest';
import {
  parseSteamCooldownUntil,
  parseSteamInventoryResponse,
  reconcileMultiSteamInventories,
  reconcileSteamInventory,
  SteamInventoryAdapter,
  SteamInventoryRawResponse,
} from '@/adapters/steam/inventory';
import { clearDiagLogs, getDiagLogs } from '@/utils/diagLogger';
import { __resetTestMemoryDatabase } from '@/db/__tests__/mockExpoSqlite';
import { resetDatabaseInitFlagForTests } from '@/db/client';
import { usePortfolioStore } from '@/stores/usePortfolioStore';

describe('Milestone 2: Steam Public Inventory & Cooldown Reconciliation', () => {
  beforeEach(() => {
    __resetTestMemoryDatabase();
    resetDatabaseInitFlagForTests();
    usePortfolioStore.setState({
      isReady: false,
      initError: null,
      assets: [],
      summary: null,
      portfolioXirr: null,
    });
  });

  it('parses Steam trade cooldown timestamps from ISO cache_expiration, EN, and ZH descriptions', () => {
    expect(
      parseSteamCooldownUntil({
        classid: '1',
        instanceid: '0',
        tradable: 0,
        cache_expiration: '2026-12-21T08:00:00Z',
      }),
    ).toBe(Math.floor(Date.parse('2026-12-21T08:00:00Z') / 1000));

    expect(
      parseSteamCooldownUntil({
        classid: '2',
        instanceid: '0',
        tradable: 0,
        owner_descriptions: [
          { value: 'Tradable After Dec 21, 2026 (8:00:00) GMT' },
        ],
      }),
    ).toBe(Math.floor(Date.parse('Dec 21, 2026 8:00:00 GMT') / 1000));

    expect(
      parseSteamCooldownUntil({
        classid: '3',
        instanceid: '0',
        tradable: 0,
        owner_descriptions: [
          { value: '此物品将在 2026 年 12 月 21 日 (8:00:00) GMT 后可交易' },
        ],
      }),
    ).toBe(Math.floor(Date.UTC(2026, 11, 21, 8, 0, 0) / 1000));
  });

  it('filters out medals/storage units and keeps knives, gloves, and weapon skins', () => {
    const raw: SteamInventoryRawResponse = {
      success: 1,
      assets: [
        { assetid: '1001', classid: 'c1', instanceid: '0' },
        { assetid: '1002', classid: 'c2', instanceid: '0' },
        { assetid: '1003', classid: 'c3', instanceid: '0' },
      ],
      descriptions: [
        {
          classid: 'c1',
          instanceid: '0',
          market_hash_name: '★ Butterfly Knife | Doppler (Factory New)',
          market_name: '★ 蝴蝶刀 | 多普勒 (崭新出厂)',
          tradable: 0,
          cache_expiration: '2026-12-22T08:00:00Z',
          icon_url: 'icon-bfk',
          tags: [{ category: 'Type', internal_name: 'CSGO_Type_Knife' }],
        },
        {
          classid: 'c2',
          instanceid: '0',
          market_hash_name: '2026 Service Medal',
          market_name: '2026 年服役勋章',
          tradable: 0,
          tags: [{ category: 'Type', internal_name: 'CSGO_Type_Collectible' }],
        },
        {
          classid: 'c3',
          instanceid: '0',
          market_hash_name: 'AK-47 | Redline (Field-Tested)',
          market_name: 'AK-47 | 红线 (久经沙场)',
          tradable: 1,
          icon_url: 'icon-redline',
          tags: [{ category: 'Type', internal_name: 'CSGO_Type_Rifle' }],
        },
      ],
    };

    const parsed = parseSteamInventoryResponse(raw);
    expect(parsed).toHaveLength(2);
    expect(parsed[0].weaponType).toBe('KNIFE');
    expect(parsed[0].exterior).toBe('FN');
    expect(parsed[0].tradable).toBe(false);
    expect(parsed[0].cooldownUntil).toBe(
      Math.floor(Date.parse('2026-12-22T08:00:00Z') / 1000),
    );
    expect(parsed[1].marketHashName).toBe('AK-47 | Redline (Field-Tested)');
    expect(parsed[1].tradable).toBe(true);
    expect(parsed[1].cooldownUntil).toBeNull();
  });

  it('reconciles returned RENTING skin to COOLDOWN and creates UNLINKED card for unknown real skins', async () => {
    await usePortfolioStore.getState().initialize();
    const nowSec = Math.floor(Date.now() / 1000);
    const futureCooldown = nowSec + 7 * 86400;

    // Demo Butterfly Knife is currently RENTING; simulate tenant returning it into Steam inventory
    // plus a brand-new skin not in the initial 20-item seed dictionary (AK-47 | Redline)
    const result = reconcileSteamInventory(
      '76561198012345678',
      [
        {
          steamAssetId: 'steam-bfk-returned-999',
          marketHashName: '★ Butterfly Knife | Doppler (Factory New)',
          cnName: '★ 蝴蝶刀 | 多普勒 (崭新出厂)',
          weaponType: 'KNIFE',
          exterior: 'FN',
          iconUrl: null,
          tradable: false,
          cooldownUntil: futureCooldown,
        },
        {
          steamAssetId: 'steam-new-redline-777',
          marketHashName: 'AK-47 | Redline (Field-Tested)',
          cnName: 'AK-47 | 红线 (久经沙场)',
          weaponType: 'RIFLE',
          exterior: 'FT',
          iconUrl: 'https://example.com/redline.png',
          tradable: true,
          cooldownUntil: null,
        },
      ],
      nowSec,
    );

    expect(result.totalScanned).toBe(2);
    expect(result.matchedUpdated).toBe(1);
    expect(result.newUnlinkedCreated).toBe(1);
    expect(result.cooldownCount).toBe(1);

    usePortfolioStore.getState().refresh();
    const state = usePortfolioStore.getState();

    // Butterfly Knife switched from RENTING -> COOLDOWN without creating a duplicate card!
    const bfk = state.assets.find((a) => a.id === 'demo-asset-bfk');
    expect(bfk?.status).toBe('COOLDOWN');
    expect(bfk?.cooldownUntil).toBe(futureCooldown);
    expect(bfk?.currentSteamAssetId).toBe('steam-bfk-returned-999');

    // Unknown AK-47 | Redline was auto-added to item_dictionary and assets (UNLINKED)
    const redlineDict = state.dictionary.find(
      (d) => d.marketHashName === 'AK-47 | Redline (Field-Tested)',
    );
    expect(redlineDict).toBeDefined();
    const redlineAsset = state.assets.find(
      (a) => a.currentSteamAssetId === 'steam-new-redline-777',
    );
    expect(redlineAsset?.costSource).toBe('UNLINKED');
    expect(redlineAsset?.status).toBe('IN_INVENTORY');
  });

  it('supports 3 bound Steam accounts, unified multi-account reconciliation, and demo-mode switching', async () => {
    await usePortfolioStore.getState().initialize();
    expect(usePortfolioStore.getState().isDemoMode).toBe(true);

    // Clear demo data -> flips isDemoMode to false
    usePortfolioStore.getState().clearAllData();
    expect(usePortfolioStore.getState().isDemoMode).toBe(false);
    expect(usePortfolioStore.getState().assets).toHaveLength(0);

    // Add 3 Steam accounts
    usePortfolioStore.getState().addSteamAccount('76561198000000001', '主号');
    usePortfolioStore.getState().addSteamAccount('76561198000000002', '租赁小号1');
    usePortfolioStore.getState().addSteamAccount('76561198000000003', '仓库小号2');
    expect(usePortfolioStore.getState().steamAccounts).toHaveLength(3);

    const nowSec = Math.floor(Date.now() / 1000);
    const result = reconcileMultiSteamInventories(
      [
        {
          steamId64: '76561198000000001',
          label: '主号',
          items: [
            {
              steamAssetId: 'acc1-item-1',
              marketHashName: 'AK-47 | Vulcan (Minimal Wear)',
              cnName: 'AK-47 | 火神 (略有磨损)',
              weaponType: 'RIFLE',
              exterior: 'MW',
              iconUrl: null,
              tradable: true,
              cooldownUntil: null,
            },
          ],
        },
        {
          steamId64: '76561198000000002',
          label: '租赁小号1',
          items: [
            {
              steamAssetId: 'acc2-item-1',
              marketHashName: 'AWP | Asiimov (Field-Tested)',
              cnName: 'AWP | 二西莫夫 (久经沙场)',
              weaponType: 'RIFLE',
              exterior: 'FT',
              iconUrl: null,
              tradable: false,
              cooldownUntil: nowSec + 5 * 86400,
            },
          ],
        },
        {
          steamId64: '76561198000000003',
          label: '仓库小号2',
          items: [],
        },
      ],
      nowSec,
    );

    expect(result.totalScanned).toBe(2);
    expect(result.newUnlinkedCreated).toBe(2);
    expect(result.cooldownCount).toBe(1);

    usePortfolioStore.getState().refresh();
    const state = usePortfolioStore.getState();
    expect(state.assets).toHaveLength(2);
    const acc2Asset = state.assets.find((a) => a.currentSteamAssetId === 'acc2-item-1');
    expect(acc2Asset?.notes).toContain('租赁小号1');
    expect(acc2Asset?.status).toBe('COOLDOWN');

    // Remove 1 account -> 2 remain
    usePortfolioStore.getState().removeSteamAccount('76561198000000003');
    expect(usePortfolioStore.getState().steamAccounts).toHaveLength(2);
  });

  it('converts Expo Fetch request has been canceled error into Chinese Steam hint and logs to diagLogger', async () => {
    clearDiagLogs();
    const adapter = new SteamInventoryAdapter({
      timeoutMs: 20000,
      fetchImpl: async () => {
        throw new Error('Fetch request has been canceled');
      },
    });

    await expect(
      adapter.fetchOwnerInventory('76561198000000001'),
    ).rejects.toThrow('连接 Steam 社区超时或被中断');

    const steamErrors = getDiagLogs().filter(
      (l) => l.scope === 'STEAM' && l.level === 'ERROR',
    );
    expect(steamErrors.length).toBeGreaterThanOrEqual(1);
    expect(steamErrors[0].message).toContain('Fetch request has been canceled');
  });
});
