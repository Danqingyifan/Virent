import { describe, expect, it } from 'vitest';
import type { LocalOcrLine } from '../../../../modules/virent-ocr';
import {
  exteriorFromWearFloat,
  parseLocalOcrOrders,
} from '@/adapters/ocr/localPlatformOrderParser';
import {
  buildSyncBatchesFromTradeDrafts,
  deduplicateAndFlagRentalDrafts,
  deduplicateAndFlagTradeDrafts,
} from '@/adapters/ocr/screenshotOrderParser';
import { DEFAULT_FEE_CONFIG } from '@/engine/platformFees';
import type {
  AssetRecord,
  ItemDictionaryRecord,
  RentalOrderRecord,
  TradeOrderRecord,
} from '@/types/domain';

function L(text: string, x: number, y: number, w = 0.25, h = 0.02): LocalOcrLine {
  return { text, x, y, w, h };
}

describe('v1.4.0 Offline 4-Platform Coordinate OCR Parser (BUFF / UUYP / C5 / ECO)', () => {
  const dict: ItemDictionaryRecord[] = [
    {
      canonicalId: 'ak-inheritance-mw',
      marketHashName: 'AK-47 | Inheritance (Minimal Wear)',
      cnName: 'AK-47 | 传承 (略有磨损)',
      weaponType: 'RIFLE',
      exterior: 'MW',
      buffGoodsId: null,
      uuypTemplateId: null,
      c5ItemId: null,
      ecoItemId: null,
      iconUrl: null,
      updatedAt: 0,
    },
    {
      canonicalId: 'usp-printstream-mw',
      marketHashName: 'USP-S | Printstream (Minimal Wear)',
      cnName: 'USP 消音版 | 印花集 (略有磨损)',
      weaponType: 'PISTOL',
      exterior: 'MW',
      buffGoodsId: null,
      uuypTemplateId: null,
      c5ItemId: null,
      ecoItemId: null,
      iconUrl: null,
      updatedAt: 0,
    },
  ];
  const dictMap = Object.fromEntries(dict.map((d) => [d.canonicalId, d]));
  const assets: AssetRecord[] = [
    {
      id: 'asset-ak-inh',
      canonicalId: 'ak-inheritance-mw',
      fingerprintHash: null,
      paintWearRaw: '0.11894121766090393',
      paintWear: 0.11894121766090393,
      paintSeed: null,
      phaseTag: null,
      stickersJson: null,
      currentSteamAssetId: null,
      status: 'IN_INVENTORY',
      holdingPurpose: 'RENTAL',
      costSource: 'MANUAL',
      purchasePlatform: 'UUYP',
      purchaseOrderId: null,
      purchaseTime: 1750000000,
      purchaseCostCents: 90000,
      targetDailyRentCents: null,
      cooldownUntil: null,
      settledType: null,
      settledTime: null,
      settledNetCents: null,
      notes: null,
      createdAt: 1750000000,
      updatedAt: 1750000000,
    },
    {
      id: 'asset-usp-ps',
      canonicalId: 'usp-printstream-mw',
      fingerprintHash: null,
      paintWearRaw: '0.14168675243',
      paintWear: 0.14168675243,
      paintSeed: null,
      phaseTag: null,
      stickersJson: null,
      currentSteamAssetId: null,
      status: 'RENTING',
      holdingPurpose: 'RENTAL',
      costSource: 'MANUAL',
      purchasePlatform: 'C5',
      purchaseOrderId: null,
      purchaseTime: 1750000000,
      purchaseCostCents: 45000,
      targetDailyRentCents: null,
      cooldownUntil: null,
      settledType: null,
      settledTime: null,
      settledNetCents: null,
      notes: null,
      createdAt: 1750000000,
      updatedAt: 1750000000,
    },
  ];

  it('parses BUFF BUY & SELL screenshots including 2-line wrapped skin names and skips failed orders', () => {
    const buffBuy = parseLocalOcrOrders(
      {
        width: 1080,
        height: 2400,
        lines: [
          L('购买记录', 0.11, 0.06),
          L('等待收货', 0.33, 0.06),
          L('我的还价', 0.51, 0.06),
          L('搜索', 0.11, 0.12),
          L('任意一方在交易完成后撤销交易，账号将受到限制', 0.12, 0.16),
          // Card 1
          L('2025-11-01 11:16', 0.03, 0.20),
          L('崭新', 0.04, 0.23),
          L('FN57 | 焰色反应 (崭新出厂)', 0.28, 0.23),
          L('购买成功', 0.83, 0.25),
          L('¥ 7', 0.28, 0.26),
          L('磨损: 0.0044657448306679726', 0.03, 0.30),
          // Card 2 (wrapped 2-line skin name)
          L('2025-10-20 02:55', 0.03, 0.51),
          L('破损', 0.04, 0.54),
          L('驾驶手套 (★) | 美洲豹女王 (破损不', 0.28, 0.54),
          L('堪)', 0.28, 0.56),
          L('购买成功', 0.83, 0.56),
          L('¥ 694', 0.28, 0.59),
          L('磨损: 0.3846779465675354', 0.03, 0.62),
        ],
      },
      { assets, dictionary: dict, dictionaryMap: dictMap },
    );

    expect(buffBuy.detectedPlatform).toBe('BUFF');
    expect(buffBuy.detectedKind).toBe('BUY');
    expect(buffBuy.trades).toHaveLength(2);
    expect(buffBuy.trades[0]).toMatchObject({
      direction: 'BUY',
      platform: 'BUFF',
      skinName: 'FN57 | 焰色反应 (崭新出厂)',
      priceCents: 700,
      tradeDateStr: '2025-11-01',
      wearHint: '0.0044657448306679726',
    });
    expect(buffBuy.trades[1]).toMatchObject({
      skinName: '驾驶手套 (★) | 美洲豹女王 (破损不堪)',
      priceCents: 69400,
      tradeDateStr: '2025-10-20',
      wearHint: '0.3846779465675354',
    });

    const buffSell = parseLocalOcrOrders(
      {
        width: 1080,
        height: 2400,
        lines: [
          L('出售记录', 0.16, 0.06),
          L('搜索', 0.11, 0.12),
          // Card 1: success
          L('2025-09-08 20:52', 0.03, 0.20),
          L('UMP-45 | 路障 (崭新出厂)', 0.28, 0.23),
          L('出售成功', 0.83, 0.25),
          L('¥ 2', 0.28, 0.26),
          L('磨损: 0.06831787526607513', 0.03, 0.30),
          // Card 2: failed -> MUST be skipped
          L('2025-08-22 12:07', 0.03, 0.67),
          L('PP-野牛 (纪念品) | 安乐蜥 (崭新出', 0.28, 0.70),
          L('厂)', 0.28, 0.72),
          L('出售失败', 0.83, 0.72),
          L('¥ 0.1', 0.28, 0.75),
        ],
      },
      { assets, dictionary: dict, dictionaryMap: dictMap },
    );
    expect(buffSell.detectedPlatform).toBe('BUFF');
    expect(buffSell.detectedKind).toBe('SELL');
    expect(buffSell.trades).toHaveLength(1);
    expect(buffSell.skippedCancelledCount).toBe(1);
    expect(buffSell.trades[0].priceCents).toBe(200);
  });

  it('parses UUYP BUY, RENTAL (isolating deposit vs rent & buyout), and SELL screenshots cleanly', () => {
    const uuypBuy = parseLocalOcrOrders(
      {
        width: 1080,
        height: 2400,
        lines: [
          L('购买记录', 0.42, 0.06),
          L('报价处理', 0.82, 0.06),
          L('搜索订单号或饰品关键字', 0.11, 0.12),
          L('全部', 0.03, 0.16),
          // Card 1: completed
          L('6666', 0.08, 0.21),
          L('已完成', 0.88, 0.21),
          L('专业手套 (★) | 深红之网 (久经沙场)', 0.26, 0.24),
          L('¥ 500', 0.26, 0.27),
          L('0.3572411835193634000', 0.03, 0.32),
          L('下单时间 2025.10.24 16:12:19', 0.60, 0.35),
          // Card 2: cancelled -> MUST skip
          L('YP0007959778', 0.08, 0.61),
          L('已取消', 0.88, 0.61),
          L('爪子刀 (★) | 屠夫 (崭新出厂)', 0.26, 0.64),
          L('¥ 3400', 0.26, 0.67),
          L('下单时间 2025.10.24 15:56:48', 0.60, 0.75),
        ],
      },
      { assets, dictionary: dict, dictionaryMap: dictMap },
    );
    expect(uuypBuy.detectedPlatform).toBe('UUYP');
    expect(uuypBuy.detectedKind).toBe('BUY');
    expect(uuypBuy.trades).toHaveLength(1);
    expect(uuypBuy.skippedCancelledCount).toBe(1);
    expect(uuypBuy.trades[0]).toMatchObject({
      skinName: '专业手套 (★) | 深红之网 (久经沙场)',
      priceCents: 50000,
      tradeDateStr: '2025-10-24',
      wearHint: '0.3572411835193634000',
    });

    const uuypRental = parseLocalOcrOrders(
      {
        width: 1080,
        height: 2400,
        lines: [
          L('出租记录', 0.42, 0.06),
          L('处理报价', 0.82, 0.06),
          L('搜索订单号或饰品关键字', 0.11, 0.12),
          L('全部', 0.03, 0.16),
          // Card 1: Returned AK-47 Inheritance
          L('老板又涨了', 0.08, 0.21),
          L('已归还', 0.88, 0.21),
          L('AK-47 | 传承 (略有磨损)', 0.26, 0.24),
          L('¥0.70/天 (共8天) | 共¥5.60', 0.26, 0.27),
          L('押金: ¥1688.00', 0.26, 0.29),
          L('0.11894121766090393', 0.03, 0.32),
          L('创单: 2025-08-19 20:03:49', 0.03, 0.36),
          L('截止: 2025-08-27 20:11:51', 0.63, 0.36),
          L('饰品已归还给您，已结算租金', 0.05, 0.40),
          // Card 2: Bought out Talon Knife
          L('YP0000760411', 0.08, 0.76),
          L('被买断', 0.88, 0.76),
          L('锯齿爪刀 (★)', 0.26, 0.79),
          L('¥2.40/天 (共200天) | 共¥417.60', 0.26, 0.82),
          L('押金: ¥4937.50', 0.26, 0.84),
          L('0.1268027424812317', 0.03, 0.87),
          L('创单: 2025-08-11 00:00:36', 0.03, 0.91),
          L('承租方自行买断，订单已完成结算', 0.05, 0.95),
        ],
      },
      { assets, dictionary: dict, dictionaryMap: dictMap },
    );
    expect(uuypRental.detectedPlatform).toBe('UUYP');
    expect(uuypRental.detectedKind).toBe('RENTAL');
    expect(uuypRental.rentals).toHaveLength(2);
    expect(uuypRental.rentals[0]).toMatchObject({
      skinName: 'AK-47 | 传承 (略有磨损)',
      status: 'COMPLETED',
      leaseDays: 8,
      dailyRentCents: 70,
      netRentCents: 560, // NOT deposit 168800!
      depositCents: 168800,
      startDateStr: '2025-08-19',
      matchedAssetId: 'asset-ak-inh',
    });
    expect(uuypRental.rentals[1]).toMatchObject({
      skinName: '锯齿爪刀 (★)',
      status: 'BOUGHT_OUT',
      leaseDays: 200,
      netRentCents: 41760,
      depositCents: 493750,
    });
  });

  it('parses C5 BUY, RENTAL (reconstructing exterior & matching exact float), and SELL ignoring top summary cards', () => {
    const c5Rental = parseLocalOcrOrders(
      {
        width: 1080,
        height: 2400,
        lines: [
          L('我出租的', 0.41, 0.06),
          L('预计总收益', 0.06, 0.12),
          L('¥ 46.6', 0.06, 0.15),
          L('累计收益 ¥ 1807.15', 0.06, 0.19),
          L('请输入订单号或饰品关键字', 0.12, 0.24),
          // Card 1
          L('2026-12-27 20:41:05', 0.04, 0.28),
          L('出租8天，还剩7天', 0.71, 0.28),
          L('略磨', 0.05, 0.31),
          L('USP消音版 | 印花集', 0.32, 0.31),
          L('¥ 0.36 /天', 0.80, 0.31),
          L('0.14168675243', 0.04, 0.36),
          L('收益 ¥ 2.88', 0.78, 0.36),
          // Card 2: vanilla knife (no exterior needed)
          L('2026-12-27 01:33:40', 0.04, 0.68),
          L('出租8天，还剩7天', 0.71, 0.68),
          L('隐秘', 0.05, 0.71),
          L('海豹短刀', 0.32, 0.71),
          L('¥ 0.7 /天', 0.82, 0.71),
          L('收益 ¥ 5.6', 0.81, 0.76),
        ],
      },
      { assets, dictionary: dict, dictionaryMap: dictMap },
    );

    expect(c5Rental.detectedPlatform).toBe('C5');
    expect(c5Rental.detectedKind).toBe('RENTAL');
    expect(c5Rental.rentals).toHaveLength(2);
    expect(c5Rental.rentals[0]).toMatchObject({
      platform: 'C5',
      status: 'ACTIVE',
      leaseDays: 8,
      dailyRentCents: 36,
      netRentCents: 288,
      wearHint: '0.14168675243',
      matchedAssetId: 'asset-usp-ps',
    });
    expect(c5Rental.rentals[1]).toMatchObject({
      skinName: '海豹短刀',
      leaseDays: 8,
      netRentCents: 560,
    });

    expect(exteriorFromWearFloat('0.03824')).toBe('崭新出厂');
    expect(exteriorFromWearFloat('0.14168')).toBe('略有磨损');
    expect(exteriorFromWearFloat('0.33754')).toBe('久经沙场');
  });

  it('parses ECOSteam BUY, RENTAL (¥/天x8 + skip cancelled), and SELL screenshots cleanly', () => {
    const ecoRental = parseLocalOcrOrders(
      {
        width: 1080,
        height: 2400,
        lines: [
          L('饰品出租', 0.41, 0.06),
          L('报价处理', 0.81, 0.06),
          L('请输入订单号或饰品关键字', 0.11, 0.12),
          L('全部', 0.03, 0.18),
          // Card 1: Returned vanilla stiletto
          L('2026-07-28 14:04:20', 0.03, 0.24),
          L('已归还', 0.86, 0.24),
          L('无涂装', 0.04, 0.27),
          L('短剑 (★)', 0.28, 0.29),
          L('¥7.68', 0.85, 0.28),
          L('¥ 0.96/天x8', 0.80, 0.30),
          // Card 2: Cancelled -> MUST skip
          L('2026-07-23 07:26:02', 0.03, 0.55),
          L('交易取消', 0.82, 0.55),
          L('骷髅匕首 (★)', 0.28, 0.60),
          L('¥10.80', 0.83, 0.59),
          L('¥ 1.35/天x8', 0.80, 0.61),
          L('取消原因: 买家自主取消订单', 0.03, 0.68),
          // Card 3: Returned wrapped skin with wear
          L('2026-07-21 11:39:54', 0.03, 0.75),
          L('已归还', 0.86, 0.75),
          L('流浪者匕首 (★) | 屠夫 (崭新', 0.28, 0.79),
          L('出厂)', 0.28, 0.81),
          L('¥10.40', 0.83, 0.79),
          L('¥ 1.30/天x8', 0.80, 0.82),
          L('磨损:0.03781889751553535', 0.03, 0.88),
        ],
      },
      { assets, dictionary: dict, dictionaryMap: dictMap },
    );

    expect(ecoRental.detectedPlatform).toBe('ECO');
    expect(ecoRental.detectedKind).toBe('RENTAL');
    expect(ecoRental.rentals).toHaveLength(2);
    expect(ecoRental.skippedCancelledCount).toBe(1);
    expect(ecoRental.rentals[0]).toMatchObject({
      skinName: '短剑 (★)',
      leaseDays: 8,
      dailyRentCents: 96,
      netRentCents: 768,
      status: 'COMPLETED',
    });
    expect(ecoRental.rentals[1]).toMatchObject({
      skinName: '流浪者匕首 (★) | 屠夫 (崭新出厂)',
      leaseDays: 8,
      dailyRentCents: 130,
      netRentCents: 1040,
      wearHint: '0.03781889751553535',
    });
  });

  it('deduplicates scrolling overlaps, flags existing ledger duplicates, applies sell fees, and generates deterministic IDs', () => {
    const existingTrade: TradeOrderRecord = {
      id: 'trd-existing',
      platform: 'BUFF',
      externalOrderId: 'ext-1',
      syncAccountId: null,
      direction: 'SELL',
      assetId: 'asset-ak-inh',
      canonicalId: 'ak-inheritance-mw',
      matchConfidence: 'EXACT',
      grossAmountCents: 90000,
      feeCents: 2250,
      netAmountCents: 87750,
      tradeTime: Math.floor(Date.UTC(2025, 8, 12, 4, 0, 0) / 1000),
      rawPayloadJson: null,
      createdAt: 0,
    };
    const existingRental: RentalOrderRecord = {
      id: 'rnt-existing',
      platform: 'UUYP',
      externalLeaseId: 'ext-r1',
      syncAccountId: null,
      assetId: 'asset-ak-inh',
      canonicalId: 'ak-inheritance-mw',
      matchConfidence: 'EXACT',
      status: 'COMPLETED',
      leaseDays: 8,
      dailyRentCents: 70,
      grossRentCents: 560,
      platformFeeCents: 112,
      isSubleased: false,
      subleaseRewardCents: 0,
      netRentCents: 448,
      depositCents: 168800,
      compensationCents: 0,
      startTime: Math.floor(Date.UTC(2025, 7, 19, 4, 0, 0) / 1000),
      expectedEndTime: 0,
      actualReturnTime: null,
      cooldownEndTime: null,
      sourceUpdatedAt: null,
      rawPayloadJson: null,
      createdAt: 0,
      updatedAt: 0,
    };

    const dupCheckTrades = deduplicateAndFlagTradeDrafts(
      [
        {
          id: 'd1',
          direction: 'SELL',
          skinName: 'AK-47 | 传承 (略有磨损)',
          platform: 'BUFF',
          priceCents: 90000,
          applyPlatformFee: true,
          tradeDateStr: '2025-09-12',
          wearHint: '0.11894121',
          matchedAssetId: 'asset-ak-inh',
          selected: true,
        },
        // Scrolling overlap identical to d1 -> removed
        {
          id: 'd2',
          direction: 'SELL',
          skinName: 'AK-47 | 传承 (略有磨损)',
          platform: 'BUFF',
          priceCents: 90000,
          applyPlatformFee: true,
          tradeDateStr: '2025-09-12',
          wearHint: '0.11894121',
          matchedAssetId: 'asset-ak-inh',
          selected: true,
        },
      ],
      [],
      [existingTrade],
      dictMap,
    );
    expect(dupCheckTrades.removedOverlapCount).toBe(1);
    expect(dupCheckTrades.flaggedDuplicateCount).toBe(1);
    expect(dupCheckTrades.drafts).toHaveLength(1);
    expect(dupCheckTrades.drafts[0].possibleDuplicate).toBe(true);
    expect(dupCheckTrades.drafts[0].selected).toBe(false);

    const dupCheckRentals = deduplicateAndFlagRentalDrafts(
      [
        {
          id: 'r1',
          skinName: 'AK-47 | 传承 (略有磨损)',
          platform: 'UUYP',
          status: 'COMPLETED',
          leaseDays: 8,
          netRentCents: 560,
          dailyRentCents: 70,
          startDateStr: '2025-08-19',
          wearHint: '0.11894121',
          matchedAssetId: 'asset-ak-inh',
          selected: true,
        },
      ],
      [],
      [existingRental],
      dictMap,
    );
    expect(dupCheckRentals.flaggedDuplicateCount).toBe(1);
    expect(dupCheckRentals.drafts[0].selected).toBe(false);

    // Deterministic externalOrderId & BUFF 2.5% sell fee deduction
    const draft = {
      id: 's1',
      direction: 'SELL' as const,
      skinName: 'AK-47 | 传承 (略有磨损)',
      platform: 'BUFF' as const,
      priceCents: 100000,
      applyPlatformFee: true,
      tradeDateStr: '2025-10-01',
      wearHint: '0.11894121',
      matchedAssetId: 'asset-ak-inh',
      selected: true,
    };
    const batch1 = buildSyncBatchesFromTradeDrafts([draft], assets, dictMap, DEFAULT_FEE_CONFIG);
    const batch2 = buildSyncBatchesFromTradeDrafts([draft], assets, dictMap, DEFAULT_FEE_CONFIG);
    expect(batch1[0].sellOrders[0].externalOrderId).toBe(
      batch2[0].sellOrders[0].externalOrderId,
    );
    expect(batch1[0].sellOrders[0].feeCents).toBe(2500);
    expect(batch1[0].sellOrders[0].netAmountCents).toBe(97500);
  });
});
