import React, { createContext, useContext, useMemo } from 'react';
import { de } from './messages/de';
import { en } from './messages/en';
import { pt } from './messages/pt';

export type Locale = 'en' | 'de' | 'pt';
export type MessageKey = keyof typeof en;
export type TranslateParams = Record<string, string | number>;
export type Translator = (key: MessageKey, params?: TranslateParams) => string;

const DICTIONARIES: Record<Locale, Partial<Record<MessageKey, string>>> = { en, de, pt };

export function resolveLocale(tag: string | undefined): Locale {
  const language = tag?.toLowerCase().split(/[-_]/)[0];
  if (language === 'de') return 'de';
  if (language === 'pt') return 'pt';
  return 'en';
}

export function createTranslator(locale: Locale): Translator {
  return (key, params) => {
    // Resolved on every call so a missing entry always falls back to English.
    const template = DICTIONARIES[locale][key] ?? en[key];
    if (!params) return template;
    return template.replace(/\{(\w+)\}/g, (match, name: string) =>
      name in params ? String(params[name]) : match,
    );
  };
}

export type I18nValue = { t: Translator; locale: Locale };

const I18nContext = createContext<I18nValue>({ t: createTranslator('en'), locale: 'en' });

export function I18nProvider({ locale, children }: { locale?: Locale; children: React.ReactNode }) {
  const resolved = locale ?? resolveLocale(Intl.DateTimeFormat().resolvedOptions().locale);
  const value = useMemo(() => ({ t: createTranslator(resolved), locale: resolved }), [resolved]);
  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nValue {
  return useContext(I18nContext);
}
