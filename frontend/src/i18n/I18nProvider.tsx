import { useLayoutEffect, useMemo, useState, type ReactNode } from 'react'

import {
  I18nContext,
  createTranslator,
  readStoredLocale,
  resolveLocale,
  storeLocale,
  type I18nValue,
  type Locale,
} from './core'

export function I18nProvider({ locale: initialLocale, children }: { locale?: Locale; children: ReactNode }) {
  const [locale, setActiveLocale] = useState<Locale>(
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
        setActiveLocale(next)
      },
    }),
    [locale],
  )

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>
}
