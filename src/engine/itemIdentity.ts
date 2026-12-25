import { sanitizePaintSeed, sanitizePaintWear } from '@/engine/fingerprint';
import type { AssetRecord, ItemDictionaryRecord } from '@/types/domain';

type ItemNames = Pick<ItemDictionaryRecord, 'marketHashName' | 'cnName'>;

function normalizeName(name: string) {
  return name
    .normalize('NFKC')
    .toLowerCase()
    .replace(/\(\s*[★☆]\s*\)/g, '')
    .replace(/[★☆]/g, '')
    .replace(/\s+/g, '');
}

export function compatibleItemNames(first: ItemNames, second: ItemNames): boolean {
  const names = (item: ItemNames) => [item.marketHashName, item.cnName].map(normalizeName).filter(Boolean);
  return names(first).some((left) => names(second).some((right) => left === right));
}

export function isFungibleItemName(name: string): boolean {
  return /^(?:sticker|patch|graffiti|music kit|charm|sealed graffiti|印花|布章|涂鸦|音乐盒|挂件)\s*[|｜]|\b(?:case|capsule)(?:\s+\d+)?$|(?:武器箱|胶囊)$/i.test(name);
}

export function canMergeDuplicateHoldings(
  first: AssetRecord,
  second: AssetRecord,
  dictionary: Record<string, ItemDictionaryRecord>,
): boolean {
  if (first.id === second.id || first.status === 'SETTLED' || second.status === 'SETTLED') return false;
  if (first.purchaseOrderId && second.purchaseOrderId && first.purchaseOrderId !== second.purchaseOrderId) return false;
  if (first.purchaseCostCents > 0 && second.purchaseCostCents > 0) return false;
  if (first.currentSteamAssetId && second.currentSteamAssetId && first.currentSteamAssetId !== second.currentSteamAssetId) return false;
  const a = sanitizePaintWear(first.paintWearRaw ?? first.paintWear).num;
  const b = sanitizePaintWear(second.paintWearRaw ?? second.paintWear).num;
  const seedA = sanitizePaintSeed(first.paintSeed, a);
  const seedB = sanitizePaintSeed(second.paintSeed, b);
  if (a !== null && b !== null && Math.abs(a - b) > 0.0001) return false;
  if (seedA !== null && seedB !== null && seedA !== seedB) return false;
  const left = dictionary[first.canonicalId];
  const right = dictionary[second.canonicalId];
  return first.canonicalId === second.canonicalId || Boolean(left && right && compatibleItemNames(left, right));
}
