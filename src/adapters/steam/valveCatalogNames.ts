import type { ItemDictionaryRecord, ValvePresentation } from '@/types/domain';

const wearNames = [
  ['Factory New', '崭新出厂'],
  ['Minimal Wear', '略有磨损'],
  ['Field-Tested', '久经沙场'],
  ['Well-Worn', '破损不堪'],
  ['Battle-Scarred', '战痕累累'],
];

export interface ValveCatalogRow {
  nameEn: string;
  nameZh: string;
  imageId: number;
}

interface CatalogIndex {
  byName: Map<string, ValveCatalogRow | null>;
  modelsWithFinishes: Set<string>;
}

function parseName(name: string) {
  let text = name.normalize('NFKC').trim();
  const suffix = /\(([^()]*)\)$/.exec(text);
  const wear = wearNames.find((names) => names.some(
    (entry) => entry.toLowerCase() === suffix?.[1].toLowerCase(),
  ));
  if (wear && suffix) text = text.slice(0, suffix.index).trimEnd();

  const statTrak = /^(?:★\s*)?stattraktm\s*|\((?:★\s*)?stattraktm\)/i;
  const souvenir = /^(?:★\s*)?(?:souvenir\s+|纪念品\s*)|\(\s*纪念品\s*\)/i;
  const quality = statTrak.test(text) ? 'STATTRAK' : souvenir.test(text) ? 'SOUVENIR' : null;
  const key = text.replace(statTrak, '').replace(souvenir, '')
    .replace(/^★\s*|\(\s*★\s*\)/g, '').replace(/\s/g, '').toLowerCase();
  return { key, quality, wear };
}

export function indexValveCatalog(rows: ValveCatalogRow[]): CatalogIndex {
  const byName = new Map<string, ValveCatalogRow | null>();
  const modelsWithFinishes = new Set<string>();
  for (const row of rows) {
    for (const name of [row.nameEn, row.nameZh]) {
      const { key } = parseName(name);
      if (!key) continue;
      const separator = key.indexOf('|');
      if (separator > 0) modelsWithFinishes.add(key.slice(0, separator));
      const existing = byName.get(key);
      if (existing === undefined) byName.set(key, row);
      else if (existing !== row) byName.set(key, null);
    }
  }
  return { byName, modelsWithFinishes };
}

export function findValvePresentation(
  item: Pick<ItemDictionaryRecord, 'marketHashName' | 'cnName'>,
  index: CatalogIndex,
  catalogId: string,
): ValvePresentation | undefined {
  const name = item.marketHashName.trim() || item.cnName.trim();
  const { key, quality, wear } = parseName(name);
  const row = index.byName.get(key);
  if (!row) return undefined;

  // An exact English Steam name can identify a vanilla knife or glove.
  // A bare model shared with painted items is otherwise ambiguous.
  const exactVanilla = row.nameEn.startsWith('★ ') && name === row.nameEn;
  if (index.modelsWithFinishes.has(key) && !exactVanilla) return undefined;

  const enPrefix = quality === 'STATTRAK' ? 'StatTrak™ ' : quality === 'SOUVENIR' ? 'Souvenir ' : '';
  const zhPrefix = quality === 'SOUVENIR' ? '纪念品 ' : enPrefix;
  const nameEn = row.nameEn.startsWith('★ ')
    ? `★ ${enPrefix}${row.nameEn.slice(2)}`
    : enPrefix + row.nameEn;
  return {
    catalogId,
    imageId: row.imageId,
    nameEn: nameEn + (wear ? ` (${wear[0]})` : ''),
    nameZh: zhPrefix + row.nameZh + (wear ? ` (${wear[1]})` : ''),
  };
}

export function isValveIconUrl(url: string | null | undefined): url is string {
  return typeof url === 'string'
    && /^https:\/\/community(?:\.fastly|\.akamai)?\.steamstatic\.com\/economy\/image\/[\w/-]+$/.test(url);
}
