import type { ExteriorCode, WeaponType } from '@/types/domain';

export interface ItemTypeTagHint {
  category?: string;
  internal_name?: string;
}

const EXTERIOR_PATTERNS: { re: RegExp; code: ExteriorCode }[] = [
  { re: /\(Factory New\)/i, code: 'FN' },
  { re: /\(Minimal Wear\)/i, code: 'MW' },
  { re: /\(Field-Tested\)/i, code: 'FT' },
  { re: /\(Well-Worn\)/i, code: 'WW' },
  { re: /\(Battle-Scarred\)/i, code: 'BS' },
];

export function inferExterior(marketHashName: string): ExteriorCode | null {
  for (const { re, code } of EXTERIOR_PATTERNS) {
    if (re.test(marketHashName)) return code;
  }
  return null;
}

export function inferWeaponType(
  marketHashName: string,
  tags?: ItemTypeTagHint[],
): WeaponType {
  const typeTag = tags?.find((t) => t.category === 'Type')?.internal_name ?? '';
  if (
    typeTag === 'CSGO_Type_Knife' ||
    /Knife|Bayonet|Karambit|Shadow Daggers/i.test(marketHashName)
  ) {
    return 'KNIFE';
  }
  if (
    typeTag === 'Type_Hands' ||
    /Gloves|Hand Wraps/i.test(marketHashName)
  ) {
    return 'GLOVES';
  }
  if (
    typeTag === 'CSGO_Type_Pistol' ||
    /USP-S|Glock-18|Desert Eagle|P250|Five-SeveN|Tec-9|CZ75-Auto|Dual Berettas|R8 Revolver|P2000/i.test(
      marketHashName,
    )
  ) {
    return 'PISTOL';
  }
  if (
    typeTag === 'CSGO_Type_Rifle' ||
    typeTag === 'CSGO_Type_SniperRifle' ||
    /AK-47|M4A1-S|M4A4|AWP|AUG|SG 553|FAMAS|Galil AR|SSG 08|SCAR-20|G3SG1/i.test(
      marketHashName,
    )
  ) {
    return 'RIFLE';
  }
  return 'OTHER';
}

export function slugifyCanonicalId(marketHashName: string): string {
  const clean = marketHashName
    .replace(/★|™/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return clean || `skin-${Date.now()}`;
}
