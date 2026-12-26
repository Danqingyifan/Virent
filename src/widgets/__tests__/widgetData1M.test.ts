import { describe, expect, it } from 'vitest';
import { computePortfolioSummary } from '@/engine/finance';
import { DEFAULT_FEE_CONFIG } from '@/engine/platformFees';
import { toLocalDateKey } from '@/engine/navHistory';
import {
  buildSparklineSvg,
  buildWidgetSnapshotFromState,
} from '@/widgets/widgetData';
import type {
  AssetRecord,
  ItemDictionaryRecord,
  PriceSnapshotRecord,
} from '@/types/domain';
// eslint-disable-next-line @typescript-eslint/no-require-imports
const nativePlugin = require('../../../plugins/withNativeHoldingsWidget') as {
  buildReceiverJavaSource: (pkg: string) => string;
  buildProviderXml: () => string;
};

describe('Desktop holdings widget 1M data & native config plugin', () => {
  const day = 86_400;
  const nowSec = Math.floor(new Date(2026, 11, 25, 12, 0, 0).getTime() / 1000);

  it('uses real 1M K-line deltas for holdings rows and outputs "--" with neutral color when missing', () => {
    const dictionary: ItemDictionaryRecord[] = [
      {
        canonicalId: 'ak-bloodsport-fn',
        marketHashName: 'AK-47 | Bloodsport (Factory New)',
        cnName: 'AK-47 | 血腥运动 (崭新出厂)',
        weaponType: 'RIFLE',
        exterior: 'FN',
        buffGoodsId: null,
        uuypTemplateId: null,
        c5ItemId: null,
        ecoItemId: null,
        iconUrl: null,
        updatedAt: nowSec,
      },
      {
        canonicalId: 'no-kline-case',
        marketHashName: 'Kilowatt Case',
        cnName: '千瓦武器箱',
        weaponType: 'OTHER',
        exterior: null,
        buffGoodsId: null,
        uuypTemplateId: null,
        c5ItemId: null,
        ecoItemId: null,
        iconUrl: null,
        updatedAt: nowSec,
      },
    ];

    const assets: AssetRecord[] = [
      {
        id: 'a1',
        canonicalId: 'ak-bloodsport-fn',
        fingerprintHash: null,
        paintWearRaw: null,
        paintWear: null,
        paintSeed: null,
        phaseTag: null,
        stickersJson: null,
        currentSteamAssetId: null,
        status: 'RENTING',
        holdingPurpose: 'RENTAL',
        costSource: 'MANUAL',
        purchasePlatform: 'C5',
        purchaseOrderId: null,
        purchaseTime: nowSec - 90 * day,
        purchaseCostCents: 200000, // large historical loss vs MAX
        targetDailyRentCents: null,
        cooldownUntil: null,
        settledType: null,
        settledTime: null,
        settledNetCents: null,
        notes: null,
        createdAt: nowSec - 90 * day,
        updatedAt: nowSec,
      },
      {
        id: 'a2',
        canonicalId: 'no-kline-case',
        fingerprintHash: null,
        paintWearRaw: null,
        paintWear: null,
        paintSeed: null,
        phaseTag: null,
        stickersJson: null,
        currentSteamAssetId: null,
        status: 'IN_INVENTORY',
        holdingPurpose: 'APPRECIATION',
        costSource: 'MANUAL',
        purchasePlatform: 'C5',
        purchaseOrderId: null,
        purchaseTime: nowSec - 90 * day,
        purchaseCostCents: 100,
        targetDailyRentCents: null,
        cooldownUntil: null,
        settledType: null,
        settledTime: null,
        settledNetCents: null,
        notes: null,
        createdAt: nowSec - 90 * day,
        updatedAt: nowSec,
      },
    ];

    const prices: Record<string, PriceSnapshotRecord> = {
      'ak-bloodsport-fn': {
        canonicalId: 'ak-bloodsport-fn',
        primaryPlatform: 'C5',
        sellFloorCents: 102800,
        buyBidCents: 98000,
        platformPrices: {
          C5: {
            platform: 'C5',
            sellFloorCents: 102800,
            buyBidCents: 98000,
            updatedAt: nowSec,
          },
        },
        providerSource: 'STEAMDT',
        fetchedAt: nowSec,
      },
      'no-kline-case': {
        canonicalId: 'no-kline-case',
        primaryPlatform: 'C5',
        sellFloorCents: 52,
        buyBidCents: 50,
        platformPrices: {
          C5: {
            platform: 'C5',
            sellFloorCents: 52,
            buyBidCents: 50,
            updatedAt: nowSec,
          },
        },
        providerSource: 'STEAMDT',
        fetchedAt: nowSec,
      },
    };

    const summary = computePortfolioSummary(
      assets,
      {},
      prices,
      [],
      DEFAULT_FEE_CONFIG,
      nowSec,
      'C5',
    );

    const snapshot = buildWidgetSnapshotFromState({
      appLanguage: 'en',
      primaryValuationPlatform: 'C5',
      dictionary,
      assets,
      prices,
      accounts: [],
      dailyNavs: [],
      itemPriceHistory: {
        'ak-bloodsport-fn': [
          { priceDate: toLocalDateKey(nowSec - 30 * day), sellFloorCents: 76990 },
          { priceDate: toLocalDateKey(nowSec - 1 * day), sellFloorCents: 102800 },
        ],
      },
      feeConfig: DEFAULT_FEE_CONFIG,
      summary,
      nowSec,
    });

    const ak = snapshot.holdings.find((r) => r.id === 'ak-bloodsport-fn')!;
    expect(ak.title).toBe('AK-47 | Bloodsport');
    expect(ak.isPositive).toBe(true);
    expect(ak.pnlColor).toBe('#22C55E');
    expect(ak.pnlText).toContain('+¥258.10');
    expect(ak.pnlText).toContain('+33.5%');

    const c = snapshot.holdings.find((r) => r.id === 'no-kline-case')!;
    expect(c.pnlText).toBe('--');
    expect(c.pnlColor).toBe('#71717A');

    // Synced 1W range changes both periodLabel and holdings delta cleanly
    const snapshot1W = buildWidgetSnapshotFromState({
      appLanguage: 'en',
      primaryValuationPlatform: 'C5',
      range: '1W',
      dictionary,
      assets,
      prices,
      accounts: [],
      dailyNavs: [],
      itemPriceHistory: {
        'ak-bloodsport-fn': [
          { priceDate: toLocalDateKey(nowSec - 30 * day), sellFloorCents: 76990 },
          { priceDate: toLocalDateKey(nowSec - 7 * day), sellFloorCents: 100000 },
          { priceDate: toLocalDateKey(nowSec - 1 * day), sellFloorCents: 102800 },
        ],
      },
      feeConfig: DEFAULT_FEE_CONFIG,
      summary,
      nowSec,
    });
    expect(snapshot1W.periodLabel).toBe('1W');
    const ak1W = snapshot1W.holdings.find((r) => r.id === 'ak-bloodsport-fn')!;
    expect(ak1W.pnlText).toContain('+¥28.00');
    expect(ak1W.pnlText).toContain('+2.8%');

    // Edge-to-edge sparkline polygon spans exact 0..width and bottom height
    const svg = buildSparklineSvg([100, 120, 140], '#22C55E', 720, 128);
    expect(svg).toContain('viewBox="0 0 720 128"');
    expect(svg).toContain('points="0,128 0.0,');
    expect(svg).toContain(' 720,128"');
  });

  it('generates native CSHoldingsWidget Java receiver and provider XML pointing to virent_holdings_widget layout', () => {
    const java = nativePlugin.buildReceiverJavaSource('com.csinvestment.app');
    expect(java).toContain('package com.csinvestment.app.widget;');
    expect(java).toContain(
      'public class CSHoldingsWidget extends VirentHoldingsWidgetProvider',
    );

    const xml = nativePlugin.buildProviderXml();
    expect(xml).toContain('android:initialLayout="@layout/virent_holdings_widget"');
    expect(xml).toContain('android:resizeMode="horizontal|vertical"');
  });
});
