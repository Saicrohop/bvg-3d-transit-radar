// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { I18nProvider, countText, createTranslator, resolveLocale, useI18n, type Locale } from './index'
import { de } from './messages/de'
import { en } from './messages/en'
import { pt } from './messages/pt'

const STORAGE_KEY = 'berlin-pulse-locale'

const JARGON = /snapshot|tripupdate|websocket|\bglbs?\b|\bdeck\b|gtfs|\butc\b|rollup|wgs84|json|telemetr|\bUSB\b/i

const NOTICES = {
  en: 'A departure is scheduled, but we cannot confirm the service is running.',
  de: 'Eine Abfahrt ist geplant, aber wir können nicht bestätigen, dass der Betrieb läuft.',
  pt: 'Há previsão de passagem, mas não conseguimos confirmar se o serviço está operando.',
} as const

function Probe({ next = 'de' }: { next?: Locale }) {
  const { t, locale, setLocale } = useI18n()
  return (
    <button type="button" onClick={() => setLocale(next)}>
      {`${locale}:${t('from')}`}
    </button>
  )
}

const text = () => screen.getByRole('button').textContent

const useBrowserLanguage = (tag: string) =>
  vi.spyOn(navigator, 'language', 'get').mockReturnValue(tag)

// Node's own global shadows jsdom's storage, so each test gets an in-memory one.
function memoryStorage() {
  const entries = new Map<string, string>()
  return {
    get length() {
      return entries.size
    },
    getItem: (key: string) => entries.get(key) ?? null,
    setItem: (key: string, value: string) => void entries.set(key, value),
  }
}

beforeEach(() => {
  vi.stubGlobal('localStorage', memoryStorage())
  document.documentElement.lang = ''
  useBrowserLanguage('en-US')
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('resolveLocale', () => {
  it('maps browser tags to supported locales', () => {
    expect(resolveLocale('de-AT')).toBe('de')
    expect(resolveLocale('pt-BR')).toBe('pt')
    expect(resolveLocale('pt')).toBe('pt')
    expect(resolveLocale('fr')).toBe('en')
    expect(resolveLocale(undefined)).toBe('en')
  })
})

describe('messages', () => {
  it('keeps the approved schedule notice in every language', () => {
    expect(createTranslator('en')('scheduleNotice')).toBe(NOTICES.en)
    expect(createTranslator('de')('scheduleNotice')).toBe(NOTICES.de)
    expect(createTranslator('pt')('scheduleNotice')).toBe(NOTICES.pt)
  })

  it('has the same keys and {placeholders} in every language', () => {
    const names = (value: string) => (value.match(/\{\w+\}/g) ?? []).sort().join(',')
    for (const dictionary of [de, pt]) {
      expect(Object.keys(dictionary).sort()).toEqual(Object.keys(en).sort())
      for (const key of Object.keys(en) as (keyof typeof en)[]) {
        expect([key, names(dictionary[key])]).toEqual([key, names(en[key])])
      }
    }
  })

  it('never shows technical wording to a passenger', () => {
    for (const dictionary of [en, de, pt]) {
      expect(Object.values(dictionary).filter(text => JARGON.test(text))).toEqual([])
    }
  })

  it('has a singular and a plural for every counted text, and writes the number locally', () => {
    const keys = Object.keys(en)
    const counted = keys.filter(key => key.endsWith('Many')).map(key => key.slice(0, -4))
    expect(counted.length).toBeGreaterThan(0)
    expect(keys.filter(key => key.endsWith('One')).map(key => key.slice(0, -3)).sort()).toEqual([...counted].sort())

    const trips = (locale: Locale, count: number) => countText(createTranslator(locale), locale, 'tripsFound', count)
    expect([0, 1, 1234].map(count => trips('en', count))).toEqual(['0 trips found', '1 trip found', '1,234 trips found'])
    expect([0, 1, 1234].map(count => trips('de', count))).toEqual(['0 Fahrten gefunden', '1 Fahrt gefunden', '1.234 Fahrten gefunden'])
    expect([0, 1, 1234].map(count => trips('pt', count)))
      .toEqual(['0 viagens encontradas', '1 viagem encontrada', '1.234 viagens encontradas'])
  })

  it('interpolates parameters and keeps unknown placeholders', () => {
    expect(createTranslator('en')('durationMinutes', { minutes: 5 })).toBe('5 min')
    expect(createTranslator('en')('durationMinutes', {})).toBe('{minutes} min')
  })

  it('writes minutes in one way across the German planner', () => {
    const t = createTranslator('de')
    expect(t('leavesInMany', { count: 2 })).toBe('Abfahrt in 2 min')
    expect(t('durationMinutes', { minutes: 5 })).toBe('5 min')
    expect(t('walkMinutes', { minutes: 5 })).toBe('ca. 5 min Fußweg')
    expect(t('pathwayWalk', { minutes: 5 })).toBe('Fußweg etwa 5 min (Fahrplandaten)')
    expect(t('scheduledGap', { minutes: 5 })).toBe('geplante Wartezeit 5 min')
    expect(t('ifMissedLater', { lines: 'U2', departure: '08:12', arrival: '08:28', minutes: 10 }))
      .toBe('Falls du diese Verbindung verpasst: U2 um 08:12, Ankunft 08:28 (10 min später)')
  })

  it('marks an estimated change in the approved words', () => {
    const words = (locale: Locale) => (['estimatedChange', 'estimatedChangeShort', 'hasEstimatedChange'] as const)
      .map((key) => createTranslator(locale)(key, { minutes: 7 }))

    expect(words('en')).toEqual([
      'allow about 7 min to change (our estimate)', 'allow about 7 min (estimate)', 'estimated change',
    ])
    expect(words('de')).toEqual([
      'plane etwa 7 min zum Umsteigen ein (unsere Schätzung)', 'etwa 7 min einplanen (Schätzung)', 'Umstieg geschätzt',
    ])
    expect(words('pt')).toEqual([
      'reserve cerca de 7 min para a troca (estimativa nossa)', 'reserve cerca de 7 min (estimativa)', 'troca estimada',
    ])
  })

  it('falls back to English when a key is missing at run time', () => {
    const original = de.from
    delete (de as Partial<typeof de>).from
    try {
      expect(createTranslator('de')('from')).toBe(en.from)
    } finally {
      de.from = original
    }
  })
})

describe('I18nProvider', () => {
  const renderProbe = (props: { locale?: Locale; next?: Locale } = {}) =>
    render(
      <I18nProvider locale={props.locale}>
        <Probe next={props.next} />
      </I18nProvider>,
    )

  it('follows the browser language when nothing was chosen, without storing it', () => {
    useBrowserLanguage('pt-BR')
    renderProbe()
    expect(text()).toBe(`pt:${pt.from}`)
    expect(document.documentElement.lang).toBe('pt')
    expect(localStorage.length).toBe(0)
  })

  it('changes the text, stores only the language and updates the document language', () => {
    renderProbe()
    expect(document.documentElement.lang).toBe('en')
    fireEvent.click(screen.getByRole('button'))
    expect(text()).toBe(`de:${de.from}`)
    expect(document.documentElement.lang).toBe('de')
    expect(localStorage.length).toBe(1)
    expect(localStorage.getItem(STORAGE_KEY)).toBe('de')
  })

  it('prefers the stored choice over the browser language', () => {
    localStorage.setItem(STORAGE_KEY, 'de')
    useBrowserLanguage('pt-BR')
    renderProbe()
    expect(text()).toBe(`de:${de.from}`)
  })

  it('ignores an invalid stored value', () => {
    localStorage.setItem(STORAGE_KEY, 'fr')
    useBrowserLanguage('pt-BR')
    renderProbe()
    expect(text()).toBe(`pt:${pt.from}`)
  })

  it('still works and switches when storage throws', () => {
    const blocked = () => {
      throw new Error('blocked')
    }
    const getItem = vi.fn(blocked)
    const setItem = vi.fn(blocked)
    vi.stubGlobal('localStorage', { getItem, setItem })
    useBrowserLanguage('pt-BR')
    renderProbe()
    expect(text()).toBe(`pt:${pt.from}`)
    fireEvent.click(screen.getByRole('button'))
    expect(text()).toBe(`de:${de.from}`)
    expect(getItem).toHaveBeenCalled()
    expect(setItem).toHaveBeenCalled()
  })

  it('starts in the given locale and still allows changing it', () => {
    localStorage.setItem(STORAGE_KEY, 'en')
    renderProbe({ locale: 'de', next: 'pt' })
    expect(text()).toBe(`de:${de.from}`)
    fireEvent.click(screen.getByRole('button'))
    expect(text()).toBe(`pt:${pt.from}`)
  })

  it('works in English without a provider, where changing is a no-op', () => {
    render(<Probe />)
    fireEvent.click(screen.getByRole('button'))
    expect(text()).toBe(`en:${en.from}`)
    expect(localStorage.length).toBe(0)
  })
})
