import type { AppLanguage } from '@/i18n/language';
import type { ItemDictionaryRecord } from '@/types/domain';

export function itemDisplayName(
  language: AppLanguage,
  item: ItemDictionaryRecord | undefined,
  fallback: string,
): string {
  if (!item) return fallback;
  return language === 'en'
    ? item.valvePresentation?.nameEn || item.marketHashName || item.cnName || fallback
    : item.valvePresentation?.nameZh || item.cnName || item.marketHashName || fallback;
}
