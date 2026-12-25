import { describe, expect, it } from 'vitest';
import {
  findValvePresentation,
  indexValveCatalog,
  isValveIconUrl,
} from '@/adapters/steam/valveCatalogNames';

const catalog = indexValveCatalog([
  { nameEn: '★ Classic Knife', nameZh: '海豹短刀（★）', imageId: 1 },
  { nameEn: '★ Classic Knife | Blue Steel', nameZh: '海豹短刀（★） | 蓝钢', imageId: 2 },
  { nameEn: '★ Classic Knife | Fade', nameZh: '海豹短刀（★） | 渐变之色', imageId: 3 },
  { nameEn: 'Sticker | Mahjong Zhong', nameZh: '印花 | 麻将·百中', imageId: 4 },
  { nameEn: 'AK-47', nameZh: 'AK-47', imageId: 5 },
  { nameEn: 'AK-47 | Inheritance', nameZh: 'AK-47 | 传承', imageId: 6 },
]);

describe('Valve catalog display matching', () => {
  it('matches an imported Chinese order to the exact painted item without ownership data', () => {
    expect(findValvePresentation({
      marketHashName: '海豹短刀（★）｜蓝钢 (略有磨损)',
      cnName: '海豹短刀',
    }, catalog, 'build')).toEqual({
      catalogId: 'build',
      nameEn: '★ Classic Knife | Blue Steel (Minimal Wear)',
      nameZh: '海豹短刀（★） | 蓝钢 (略有磨损)',
      imageId: 2,
    });
  });

  it('keeps StatTrak and the recorded wear qualifier while sharing a finish image', () => {
    expect(findValvePresentation({
      marketHashName: '★ StatTrak™ Classic Knife | Blue Steel (Battle-Scarred)',
      cnName: '',
    }, catalog, 'build')).toMatchObject({
      nameEn: '★ StatTrak™ Classic Knife | Blue Steel (Battle-Scarred)',
      nameZh: 'StatTrak™ 海豹短刀（★） | 蓝钢 (战痕累累)',
      imageId: 2,
    });
  });

  it('leaves ambiguous bare models and unknown paints without a catalog match', () => {
    for (const marketHashName of ['海豹短刀（★）', 'AK-47', '★ Classic Knife | Missing Paint (Factory New)']) {
      expect(findValvePresentation({ marketHashName, cnName: '' }, catalog, 'build')).toBeUndefined();
    }
    expect(findValvePresentation({
      marketHashName: '★ Classic Knife', cnName: '',
    }, catalog, 'build')?.imageId).toBe(1);
  });

  it('allows only Steam economy images as a fallback for old holdings', () => {
    expect(isValveIconUrl('https://community.fastly.steamstatic.com/economy/image/abc_12-34')).toBe(true);
    expect(isValveIconUrl('https://g.fp.ps.netease.com/market/file/abc')).toBe(false);
    expect(isValveIconUrl('https://community.steamstatic.com.invalid/economy/image/abc')).toBe(false);
  });
});
