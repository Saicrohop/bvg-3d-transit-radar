import { createContext, useContext, useLayoutEffect, useMemo, useState, type ReactNode } from 'react'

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
function readStoredLocale(): Locale | undefined {
  try {
    const stored = localStorage.getItem(STORAGE_KEY)
    return stored === 'en' || stored === 'de' || stored === 'pt' ? stored : undefined
  } catch {
    return undefined
  }
}

function storeLocale(locale: Locale): void {
  try {
    localStorage.setItem(STORAGE_KEY, locale)
  } catch {
    // The choice still applies until the page is closed.
  }
}

// Without a provider the site is in English and cannot change language.
const I18nContext = createContext<I18nValue>({
  t: createTranslator('en'),
  locale: 'en',
  setLocale: () => {},
})

export function I18nProvider({ locale: initialLocale, children }: { locale?: Locale; children: ReactNode }) {
  const [locale, setLocale] = useState<Locale>(
    () => initialLocale ?? readStoredLocale() ?? resolveLocale(navigator.language),
  )

  useLayoutEffect(() => {
    document.documentElement.lang = locale
  }, [locale])

  const value = useMemo<I18nValue>(
    () => ({
      t: createTranslator(locale),
      locale,
      setLocale(next) {
        storeLocale(next)
        setLocale(next)
      },
    }),
    [locale],
  )

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>
}

export function useI18n(): I18nValue {
  return useContext(I18nContext)
}
