import { useI18n, type Locale } from '../i18n'

// Each language is named in itself, so it is recognisable whatever language is active.
const LANGUAGES: { locale: Locale; name: string }[] = [
  { locale: 'en', name: 'English' },
  { locale: 'de', name: 'Deutsch' },
  { locale: 'pt', name: 'Português' },
]

export function LanguageSelector() {
  const { t, locale, setLocale } = useI18n()

  return (
    <div className="site-language" role="group" aria-label={t('language')}>
      {LANGUAGES.map(language => (
        <button
          key={language.locale}
          type="button"
          className="site-language__option"
          lang={language.locale}
          aria-label={language.name}
          aria-pressed={language.locale === locale}
          onClick={() => setLocale(language.locale)}
        >
          {language.locale.toUpperCase()}
        </button>
      ))}
    </div>
  )
}
