import { translatorFor } from '@/i18n/language';
import { usePortfolioStore } from '@/stores/usePortfolioStore';

export function useTranslation() {
  const language = usePortfolioStore((state) => state.appLanguage);
  return { language, t: translatorFor(language) };
}
