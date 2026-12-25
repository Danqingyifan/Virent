export const LANGUAGE_SETTING_KEY = 'app_language';

export const LANGUAGE_OPTIONS = [
  { code: 'zh-CN', label: '中文' },
  { code: 'en', label: 'English' },
] as const;

export type AppLanguage = (typeof LANGUAGE_OPTIONS)[number]['code'];
export const DEFAULT_LANGUAGE: AppLanguage = 'zh-CN';

export function readAppLanguage(value: string | undefined): AppLanguage {
  return LANGUAGE_OPTIONS.find(({ code }) => value === code)?.code ?? DEFAULT_LANGUAGE;
}

export type Message = readonly [chinese: string, english: string];

export type Translate = (message: Message, ...values: (string | number)[]) => string;

function makeTranslator(language: AppLanguage): Translate {
  return (message, ...values) => {
    const text = message[language === 'en' ? 1 : 0];
    return values.length === 0
      ? text
      : text.replace(/\{(\d+)\}/g, (placeholder, index: string) =>
          String(values[Number(index)] ?? placeholder),
        );
  };
}

const translators = {
  'zh-CN': makeTranslator('zh-CN'),
  en: makeTranslator('en'),
} satisfies Record<AppLanguage, Translate>;

export function translatorFor(language: AppLanguage): Translate {
  return translators[language];
}

export function inBothLanguages(format: (t: Translate) => string): Message {
  return [format(translators['zh-CN']), format(translators.en)];
}
