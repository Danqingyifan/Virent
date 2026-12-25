import { beforeEach, describe, expect, it } from 'vitest';
import type { UnifiedTradeOrderDTO } from '@/adapters/platforms/types';
import { reconcileSteamInventory } from '@/adapters/steam/inventory';
import { resetDatabaseInitFlagForTests } from '@/db/client';
import {
  attachStickersToAsset,
  detachStickerFromAsset,
  getIgnoredRecycleBinEntries,
  getIgnoredSteamAssetIds,
  loadFullPortfolioState,
  updateAssetCostAndNotes,
  updateAssetSteamSyncState,
} from '@/db/repositories/portfolioRepo';
import { __resetTestMemoryDatabase } from '@/db/__tests__/mockExpoSqlite';
import { ingestPlatformSyncBatch } from '@/engine/syncIngestor';
import {
  classifyHoldingCategory,
  isStickerOrAttachmentItem,
  matchesHoldingCategory,
  parseAttachedStickers,
} from '@/types/domain';

const NOW = 1_795_000_000;
const DAY = 86400;

const RIFLE_NAME = 'AK-47 | Redline (Field-Tested)';
const RIFLE_CN = 'AK-47 | 红线 (久经沙场)';
const STICKER_NAME = 'Sticker | Katowice 2019 (Holo)';
const STICKER_CN = '印花 | 卡托维兹 2019（全息）';

function makeBuy(overrides: Partial<UnifiedTradeOrderDTO>): UnifiedTradeOrderDTO {
  return {
    platform: 'BUFF',
    externalOrderId: 'buy-1',
    direction: 'BUY',
    marketHashName: RIFLE_NAME,
    cnName: RIFLE_CN,
    paintWearRaw: '0.1684219034',
    paintSeed: 512,
    grossAmountCents: 50000,
    feeCents: 0,
    netAmountCents: 50000,
    tradeTime: NOW - 30 * DAY,
    rawPayloadJson: '{}',
    ...overrides,
  };
}

function sumPurchaseOutCents(): number {
  return loadFullPortfolioState()
    .cashflows.filter((cf) => cf.flowType === 'PURCHASE_OUT')
    .reduce((sum, cf) => sum + cf.amountCents, 0);
}

describe('inventory sticker binding onto weapons', () => {
  beforeEach(() => {
    __resetTestMemoryDatabase();
    resetDatabaseInitFlagForTests();
  });

  it('detects sticker, charm, patch, and name tag dictionary entries', () => {
    expect(isStickerOrAttachmentItem({ marketHashName: STICKER_NAME, cnName: STICKER_CN, weaponType: 'OTHER' })).toBe(true);
    expect(isStickerOrAttachmentItem({ marketHashName: 'Charm | Lil Ava', cnName: '挂件 | 小艾娃', weaponType: 'OTHER' })).toBe(true);
    expect(isStickerOrAttachmentItem({ marketHashName: 'Name Tag', cnName: '改名卡', weaponType: 'OTHER' })).toBe(true);
    expect(isStickerOrAttachmentItem({ marketHashName: RIFLE_NAME, cnName: RIFLE_CN, weaponType: 'RIFLE' })).toBe(false);
  });

  it('binds 2 synced stickers to an active rifle, prevents re-sync resurrection, and preserves XIRR cashflows', () => {
    const stickerBuys = [
      makeBuy({
        externalOrderId: 'stk-buy-1',
        marketHashName: STICKER_NAME,
        cnName: STICKER_CN,
        paintWearRaw: null,
        paintSeed: null,
        grossAmountCents: 1200,
        netAmountCents: 1200,
        tradeTime: NOW - 20 * DAY,
      }),
      makeBuy({
        externalOrderId: 'stk-buy-2',
        marketHashName: STICKER_NAME,
        cnName: STICKER_CN,
        paintWearRaw: null,
        paintSeed: null,
        grossAmountCents: 1800,
        netAmountCents: 1800,
        tradeTime: NOW - 10 * DAY,
      }),
    ];
    const batch = {
      platform: 'BUFF' as const,
      buyOrders: [makeBuy({ externalOrderId: 'rifle-buy-1' }), ...stickerBuys],
      sellOrders: [],
      rentalOrders: [],
      wallet: null,
    };

    ingestPlatformSyncBatch(batch, NOW);
    const before = loadFullPortfolioState();
    expect(before.assets).toHaveLength(3);
    expect(sumPurchaseOutCents()).toBe(-53000);

    const rifle = before.assets.find((a) => a.purchaseCostCents === 50000)!;
    const stickers = before.assets.filter((a) => a.id !== rifle.id);

    const res = attachStickersToAsset({
      targetAssetId: rifle.id,
      stickerAssetIds: stickers.map((s) => s.id),
      nowSec: NOW,
    });
    expect(res).toEqual({ attachedCount: 2, addedCostCents: 3000 });

    const after = loadFullPortfolioState();
    expect(after.assets).toHaveLength(1);
    expect(after.assets[0].purchaseCostCents).toBe(53000);
    expect(sumPurchaseOutCents()).toBe(-53000);
    const parsed = parseAttachedStickers(after.assets[0].stickersJson);
    expect(parsed).toHaveLength(2);
    expect(parsed.reduce((s, p) => s + p.costCents, 0)).toBe(3000);

    // Re-syncing the original sticker BUY orders must NEVER resurrect them
    const replay = ingestPlatformSyncBatch(batch, NOW + 60);
    expect(replay.buysImported).toBe(0);
    expect(loadFullPortfolioState().assets).toHaveLength(1);
    expect(sumPurchaseOutCents()).toBe(-53000);
  });

  it('binds a sticker onto an already SETTLED rifle without altering sold status or net proceeds', () => {
    ingestPlatformSyncBatch(
      {
        platform: 'BUFF',
        buyOrders: [
          makeBuy({ externalOrderId: 'sold-rifle-buy', grossAmountCents: 50000, netAmountCents: 50000 }),
          makeBuy({
            externalOrderId: 'sold-stk-buy',
            marketHashName: STICKER_NAME,
            cnName: STICKER_CN,
            paintWearRaw: null,
            paintSeed: null,
            grossAmountCents: 2500,
            netAmountCents: 2500,
            tradeTime: NOW - 20 * DAY,
          }),
        ],
        sellOrders: [
          makeBuy({
            externalOrderId: 'sold-rifle-sell',
            direction: 'SELL',
            grossAmountCents: 60000,
            netAmountCents: 60000,
            tradeTime: NOW - 5 * DAY,
          }),
        ],
        rentalOrders: [],
        wallet: null,
      },
      NOW,
    );

    const before = loadFullPortfolioState();
    const soldRifle = before.assets.find((a) => a.status === 'SETTLED')!;
    const sticker = before.assets.find((a) => a.status !== 'SETTLED')!;
    expect(soldRifle.settledNetCents).toBe(60000);

    attachStickersToAsset({
      targetAssetId: soldRifle.id,
      stickerAssetIds: [sticker.id],
      nowSec: NOW,
    });

    const after = loadFullPortfolioState();
    expect(after.assets).toHaveLength(1);
    expect(after.assets[0]).toMatchObject({
      id: soldRifle.id,
      status: 'SETTLED',
      settledNetCents: 60000,
      purchaseCostCents: 52500,
    });
    expect(sumPurchaseOutCents()).toBe(-52500);
  });

  it('detaches a bound sticker losslessly both directly and after weapon cost edits', () => {
    ingestPlatformSyncBatch(
      {
        platform: 'BUFF',
        buyOrders: [
          makeBuy({ externalOrderId: 'd-rifle', grossAmountCents: 50000, netAmountCents: 50000 }),
          makeBuy({
            externalOrderId: 'd-stk',
            marketHashName: STICKER_NAME,
            cnName: STICKER_CN,
            paintWearRaw: null,
            paintSeed: null,
            grossAmountCents: 2000,
            netAmountCents: 2000,
            tradeTime: NOW - 15 * DAY,
          }),
        ],
        sellOrders: [],
        rentalOrders: [],
        wallet: null,
      },
      NOW,
    );

    const initial = loadFullPortfolioState();
    const rifle = initial.assets.find((a) => a.purchaseCostCents === 50000)!;
    const sticker = initial.assets.find((a) => a.purchaseCostCents === 2000)!;

    attachStickersToAsset({
      targetAssetId: rifle.id,
      stickerAssetIds: [sticker.id],
      nowSec: NOW,
    });
    const recId = parseAttachedStickers(
      loadFullPortfolioState().assets[0].stickersJson,
    )[0].id;

    // Direct detach restores exact cost, asset, and cashflow
    const detached1 = detachStickerFromAsset({
      targetAssetId: rifle.id,
      stickerRecordId: recId,
      nowSec: NOW + 10,
    });
    expect(detached1.deductedCostCents).toBe(2000);
    const afterDirect = loadFullPortfolioState();
    expect(afterDirect.assets).toHaveLength(2);
    expect(afterDirect.assets.find((a) => a.id === rifle.id)?.purchaseCostCents).toBe(50000);
    expect(afterDirect.assets.find((a) => a.id === detached1.restoredAssetId)).toMatchObject({
      status: 'IN_INVENTORY',
      purchaseCostCents: 2000,
    });
    expect(sumPurchaseOutCents()).toBe(-52000);

    // Re-attach, edit weapon cost (which replaces PURCHASE_OUT rows), then detach
    attachStickersToAsset({
      targetAssetId: rifle.id,
      stickerAssetIds: [detached1.restoredAssetId],
      nowSec: NOW + 20,
    });
    const recId2 = parseAttachedStickers(
      loadFullPortfolioState().assets.find((a) => a.id === rifle.id)!.stickersJson,
    )[0].id;
    updateAssetCostAndNotes({
      assetId: rifle.id,
      purchaseCostCents: 53000,
      purchaseTime: NOW - 30 * DAY,
      purchasePlatform: 'BUFF',
      notes: 'edited after attach',
    });
    expect(sumPurchaseOutCents()).toBe(-53000);

    const detached2 = detachStickerFromAsset({
      targetAssetId: rifle.id,
      stickerRecordId: recId2,
      nowSec: NOW + 30,
    });
    const afterEdit = loadFullPortfolioState();
    expect(afterEdit.assets.find((a) => a.id === rifle.id)?.purchaseCostCents).toBe(51000);
    expect(afterEdit.assets.find((a) => a.id === detached2.restoredAssetId)?.purchaseCostCents).toBe(2000);
    expect(sumPurchaseOutCents()).toBe(-53000);
  });

  it('isolates Steam-scanned attached stickers from the Recycle Bin and prevents Steam rescan duplication', () => {
    ingestPlatformSyncBatch(
      {
        platform: 'BUFF',
        buyOrders: [
          makeBuy({ externalOrderId: 'iso-rifle', grossAmountCents: 50000, netAmountCents: 50000 }),
          makeBuy({
            externalOrderId: 'iso-stk',
            marketHashName: STICKER_NAME,
            cnName: STICKER_CN,
            paintWearRaw: null,
            paintSeed: null,
            grossAmountCents: 1500,
            netAmountCents: 1500,
            tradeTime: NOW - 15 * DAY,
          }),
        ],
        sellOrders: [],
        rentalOrders: [],
        wallet: null,
      },
      NOW,
    );

    const before = loadFullPortfolioState();
    const rifle = before.assets.find((a) => a.purchaseCostCents === 50000)!;
    const sticker = before.assets.find((a) => a.purchaseCostCents === 1500)!;

    updateAssetSteamSyncState({
      assetId: sticker.id,
      currentSteamAssetId: 'steam-stk-999',
      status: 'IN_INVENTORY',
      cooldownUntil: null,
    });

    attachStickersToAsset({
      targetAssetId: rifle.id,
      stickerAssetIds: [sticker.id],
      nowSec: NOW,
    });

    // Must NEVER enter the Recycle Bin blacklist
    expect(getIgnoredSteamAssetIds().has('steam-stk-999')).toBe(false);
    expect(getIgnoredRecycleBinEntries()).toEqual([]);

    const steamItems = [
      {
        steamAssetId: 'steam-stk-999',
        marketHashName: STICKER_NAME,
        cnName: STICKER_CN,
        weaponType: 'OTHER' as const,
        exterior: 'NONE' as const,
        iconUrl: null,
        tradable: true,
        cooldownUntil: null,
      },
    ];

    // Even if Steam still reports steam-stk-999 and importNewUnlinked is on, no duplicate is created
    reconcileSteamInventory('76561198000000001', steamItems, NOW + 60, {
      importNewUnlinked: true,
    });
    expect(loadFullPortfolioState().assets).toHaveLength(1);

    // Detaching restores the original Steam asset ID without duplicating on subsequent scan
    const recId = parseAttachedStickers(
      loadFullPortfolioState().assets[0].stickersJson,
    )[0].id;
    const detached = detachStickerFromAsset({
      targetAssetId: rifle.id,
      stickerRecordId: recId,
      nowSec: NOW + 120,
    });
    const afterDetach = loadFullPortfolioState();
    expect(afterDetach.assets).toHaveLength(2);
    expect(
      afterDetach.assets.find((a) => a.id === detached.restoredAssetId)?.currentSteamAssetId,
    ).toBe('steam-stk-999');

    reconcileSteamInventory('76561198000000001', steamItems, NOW + 180, {
      importNewUnlinked: true,
    });
    expect(loadFullPortfolioState().assets).toHaveLength(2);
  });
});

describe('holding category classifier', () => {
  it('classifies knives, gloves, guns, stickers/charms, cases/capsules, and guards edge cases', () => {
    expect(
      classifyHoldingCategory({
        marketHashName: '★ Butterfly Knife | Case Hardened (Minimal Wear)',
        cnName: '蝴蝶刀（★） | 表面淬火 (略有磨损)',
        weaponType: 'KNIFE',
      }),
    ).toBe('KNIFE_GLOVES');
    expect(
      classifyHoldingCategory({
        marketHashName: '★ Sport Gloves | Vice (Field-Tested)',
        cnName: '运动手套（★） | 迈阿密风云 (久经沙场)',
        weaponType: 'GLOVES',
      }),
    ).toBe('KNIFE_GLOVES');
    expect(
      classifyHoldingCategory({
        marketHashName: '海豹短刀（★）',
        cnName: '海豹短刀（★）',
        weaponType: 'OTHER',
      }),
    ).toBe('KNIFE_GLOVES');

    expect(
      classifyHoldingCategory({
        marketHashName: 'AK-47 | Case Hardened (Field-Tested)',
        cnName: 'AK-47 | 表面淬火 (久经沙场)',
        weaponType: 'RIFLE',
      }),
    ).toBe('GUNS');
    expect(
      classifyHoldingCategory({
        marketHashName: 'MP9 | Starlight Protector (Minimal Wear)',
        cnName: 'MP9 | 星使 (略有磨损)',
        weaponType: 'OTHER',
      }),
    ).toBe('GUNS');
    expect(
      classifyHoldingCategory({
        marketHashName: 'M249 | System Lock (Minimal Wear)',
        cnName: 'M249 | 系统锁定 (略有磨损)',
        weaponType: 'OTHER',
      }),
    ).toBe('GUNS');
    expect(
      classifyHoldingCategory({
        marketHashName: 'XM1014 | Seasons (Factory New)',
        cnName: 'XM1014 | 季节 (崭新出厂)',
        weaponType: 'OTHER',
      }),
    ).toBe('GUNS');
    expect(
      classifyHoldingCategory({
        marketHashName: '格洛克 18 型 | 忍瞳 (久经沙场)',
        cnName: '格洛克 18 型 | 忍瞳 (久经沙场)',
        weaponType: 'OTHER',
      }),
    ).toBe('GUNS');

    expect(
      classifyHoldingCategory({
        marketHashName: 'Sticker | Vitality (Holo)',
        cnName: '印花 | Vitality（全息）',
        weaponType: 'OTHER',
      }),
    ).toBe('STICKER_CHARM');
    expect(
      classifyHoldingCategory({
        marketHashName: 'Charm | Lil Ava',
        cnName: '挂件 | 小艾娃',
        weaponType: 'OTHER',
      }),
    ).toBe('STICKER_CHARM');

    expect(
      classifyHoldingCategory({
        marketHashName: 'Dreams & Nightmares Case',
        cnName: '梦魇武器箱',
        weaponType: 'OTHER',
      }),
    ).toBe('CASE_CAPSULE');
    expect(
      classifyHoldingCategory({
        marketHashName: '封装的毁灭之手终端机',
        cnName: '封装的毁灭之手终端机',
        weaponType: 'OTHER',
      }),
    ).toBe('CASE_CAPSULE');
    expect(
      classifyHoldingCategory({
        marketHashName: 'Paris 2023 Legends Sticker Capsule',
        cnName: '2023年巴黎锦标赛传奇组印花胶囊',
        weaponType: 'OTHER',
      }),
    ).toBe('CASE_CAPSULE');

    const knife = {
      marketHashName: '★ Karambit | Case Hardened (Field-Tested)',
      cnName: '爪子刀（★） | 表面淬火 (久经沙场)',
      weaponType: 'KNIFE' as const,
    };
    const gun = {
      marketHashName: 'USP-S | Printstream (Minimal Wear)',
      cnName: 'USP消音版 | 印花集 (略有磨损)',
      weaponType: 'PISTOL' as const,
    };
    const sticker = {
      marketHashName: 'Sticker | Vitality (Holo)',
      cnName: '印花 | Vitality（全息）',
      weaponType: 'OTHER' as const,
    };
    const kase = {
      marketHashName: 'Dreams & Nightmares Case',
      cnName: '梦魇武器箱',
      weaponType: 'OTHER' as const,
    };
    expect(matchesHoldingCategory('SKIN_GEAR', knife)).toBe(true);
    expect(matchesHoldingCategory('SKIN_GEAR', gun)).toBe(true);
    expect(classifyHoldingCategory(gun)).toBe('GUNS');
    expect(isStickerOrAttachmentItem(gun)).toBe(false);
    expect(isStickerOrAttachmentItem({
      marketHashName: 'Sticker | Printstream (Holo)',
      cnName: '印花 | 印花集（全息）',
      weaponType: 'OTHER',
    })).toBe(true);
    expect(matchesHoldingCategory('SKIN_GEAR', sticker)).toBe(false);
    expect(matchesHoldingCategory('SKIN_GEAR', kase)).toBe(false);
  });
});
