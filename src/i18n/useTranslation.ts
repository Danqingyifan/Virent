import { useShallow } from 'zustand/react/shallow';
import { translatorFor } from '@/i18n/language';
import { usePortfolioStore } from '@/stores/usePortfolioStore';

export function useTranslation() {
  const { language, displayCurrency, usdCnyRate } = usePortfolioStore(
    useShallow((state) => ({
      language: state.appLanguage,
      displayCurrency: state.displayCurrency,
      usdCnyRate: state.usdCnyRate,
    })),
  );
  return { language, t: translatorFor(language), displayCurrency, usdCnyRate };
}
