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

/**
 * Builds an O(N) equivalence-class resolver over `canonicalId`s so callers
 * can group compatible items (same normalized marketHashName or cnName) in O(1)
 * amortized time instead of O(N^2) pairwise `compatibleItemNames` scans.
 */
export function createItemIdentityGroupResolver(
  dictionary: Record<string, ItemDictionaryRecord>,
): (canonicalId: string) => string {
  const parent = new Map<string, string>();
  const find = (id: string): string => {
    let cur = id;
    while (parent.has(cur) && parent.get(cur) !== cur) {
      cur = parent.get(cur)!;
    }
    let walk = id;
    while (parent.has(walk) && parent.get(walk) !== cur) {
      const next = parent.get(walk)!;
      parent.set(walk, cur);
      walk = next;
    }
    return cur;
  };
  const union = (a: string, b: string) => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent.set(rb, ra);
  };

  const nameToCanonical = new Map<string, string>();
  for (const [canonicalId, entry] of Object.entries(dictionary)) {
    parent.set(canonicalId, canonicalId);
    const keys = [entry.marketHashName, entry.cnName]
      .map((s) => (s ? normalizeName(s) : ''))
      .filter(Boolean);
    for (const k of keys) {
      const existing = nameToCanonical.get(k);
      if (existing) {
        union(existing, canonicalId);
      } else {
        nameToCanonical.set(k, canonicalId);
      }
    }
  }

  const resolvedCache = new Map<string, string>();
  return (canonicalId: string): string => {
    const cached = resolvedCache.get(canonicalId);
    if (cached !== undefined) return cached;
    const root = parent.has(canonicalId) ? find(canonicalId) : canonicalId;
    resolvedCache.set(canonicalId, root);
    return root;
  };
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
