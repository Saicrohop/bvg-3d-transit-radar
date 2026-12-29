import { createContext, useContext } from 'react'

import { de } from './messages/de'
import { en, type MessageKey } from './messages/en'
import { pt } from './messages/pt'

export type { MessageKey }
export type Locale = 'en' | 'de' | 'pt'
export type TranslateParams = Record<string, string | number>
export type Translator = (key: MessageKey, params?: TranslateParams) => string
export type I18nValue = { t: Translator; locale: Locale; setLocale(locale: Locale): void }

// The language is the only thing the site stores in the browser.
const STORAGE_KEY = 'berlin-pulse-locale'

const DICTIONARIES: Record<Locale, Partial<Record<MessageKey, string>>> = { en, de, pt }

export function resolveLocale(tag?: string): Locale {
  const language = tag?.toLowerCase().split(/[-_]/)[0]
  if (language === 'de') return 'de'
  if (language === 'pt') return 'pt'
  return 'en'
}

/** Language tag for dates: plain `en` would put the month first, as in the US. */
export function dateLocale(locale: Locale): string {
  return locale === 'en' ? 'en-GB' : locale
}

export function createTranslator(locale: Locale): Translator {
  return (key, params) => {
    // Resolved on every call so a missing entry always falls back to English.
    const template: string = DICTIONARIES[locale][key] ?? en[key]
    if (!params) return template
    return template.replace(/\{(\w+)\}/g, (match, name: string) =>
      name in params ? String(params[name]) : match,
    )
  }
}

// Storage can be blocked by the browser; the site then works without remembering the choice.
export function readStoredLocale(): Locale | undefined {
  try {
    const stored = localStorage.getItem(STORAGE_KEY)
    return stored === 'en' || stored === 'de' || stored === 'pt' ? stored : undefined
  } catch {
    return undefined
  }
}

export function storeLocale(locale: Locale): void {
  try {
    localStorage.setItem(STORAGE_KEY, locale)
  } catch {
    // The choice still applies until the page is closed.
  }
}

// Without a provider the site is in English and cannot change language.
export const I18nContext = createContext<I18nValue>({
  t: createTranslator('en'),
  locale: 'en',
  setLocale: () => {},
})

export function useI18n(): I18nValue {
  return useContext(I18nContext)
}

/** Keys that exist as `<key>One` and `<key>Many`. */
export type CountKey = {
  [Key in MessageKey]: Key extends `${infer Base}Many` ? (`${Base}One` extends MessageKey ? Base : never) : never
}[MessageKey]

/**
 * A text for a whole number, with the number itself as `{count}` in local notation.
 * English, German and Portuguese all use the singular for exactly 1; Intl.PluralRules
 * would also choose it for 0 in Portuguese ("0 viagem"), which is not what people write.
 */
export function countText(t: Translator, locale: Locale, key: CountKey, count: number): string {
  return t(`${key}${count === 1 ? 'One' : 'Many'}`, { count: new Intl.NumberFormat(locale).format(count) })
}
