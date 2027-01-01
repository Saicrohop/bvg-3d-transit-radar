// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { I18nProvider, type Locale } from '../i18n'
import type { JourneyItem } from './journeyFormat'
import { contrastRatio } from './modes'
import { directJourneyFixture, u2S25Item } from './testFixtures'
import { TripView } from './TripView'
import type { PathStop } from './types'

const path = (...stops: [name: string, time: string][]): PathStop[] => stops.map(([stop_name, time]) => ({
  stop_id: stop_name, stop_name, lat: null, lon: null, arrival_time: time, departure_time: time,
}))
const MISSED = {
  service_date: '2026-12-11', departure_time: '20:14:00', arrival_time: '20:15:00',
  from_stop_id: 'de:transfer-b', from_stop_name: 'S Potsdamer Platz', from_platform_code: null,
  lines: [{ route_short_name: 'S2', route_mode: 's_bahn' as const, route_color: null }],
}
/** 11 December 2026, in winter time: U2 19:57 to 20:03, S25 20:09 to 20:10. */
const item = u2S25Item(
  { if_missed: MISSED },
  { path_stops: path(['S Potsdamer Platz', '20:09:18'], ['S+U Alexanderplatz', '20:10:54']) },
  {
    path_stops: path(
      ['U Nollendorfplatz', '19:57:00'], ['U Bülowstr.', '19:58:30'], ['U Gleisdreieck', '20:00:30'],
      ['U Mendelssohn-Bartholdy-Park', '20:02:00'], ['S+U Potsdamer Platz', '20:03:30'],
    ),
  },
)
const [journey] = directJourneyFixture.direct_journeys
const direct = (change: Partial<typeof journey> = {}): JourneyItem => ({ kind: 'direct', journey: { ...journey, ...change } })
const NOTICE = {
  en: 'Countdown by the timetable. We do not use your location or confirm that the service is on time.',
  de: 'Countdown nach Fahrplan. Wir nutzen deinen Standort nicht und können nicht bestätigen, ob die Fahrt pünktlich ist.',
  pt: 'Contagem pelo horário programado. Não usamos sua localização nem confirmamos se o trem está no horário.',
}

function show(shown: JourneyItem, now: string, { locale = 'en' as Locale, stop = null as string | null } = {}) {
  vi.setSystemTime(new Date(now))
  const onEnd = vi.fn()
  const { container } = render(
    <I18nProvider locale={locale}><TripView item={shown} stop={stop} onEnd={onEnd} /></I18nProvider>,
  )
  return { container, onEnd }
}
const texts = () => screen.getByRole('status')
const step = () => [...texts().children].map((child) => child.textContent)
const count = () => document.querySelector('.planner-trip-count')?.textContent ?? null
const stopsLeft = () => document.querySelector('.planner-trip-stops')?.textContent ?? null
const missed = () => document.querySelector('.planner-trip-missed')?.textContent ?? null
const panel = () => document.querySelector<HTMLElement>('.planner-trip')!

beforeEach(() => {
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: vi.fn() })
  vi.useFakeTimers()
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('TripView', () => {
  it.each([
    ['en', 'allow about 7 min (estimate) · 20:09 Potsdamer Platz · → Oranienburg'],
    ['de', 'etwa 7 min einplanen (Schätzung) · 20:09 Potsdamer Platz · → Oranienburg'],
    ['pt', 'reserve cerca de 7 min (estimativa) · 20:09 Potsdamer Platz · → Oranienburg'],
  ] as const)('tells at an estimated change the time as an estimate (%s)', (locale, sentence) => {
    const { suggestion } = item
    const estimated = {
      ...suggestion.transfers[0], pathway_traversal_seconds: null, estimated_transfer_seconds: 420,
    }
    show({ ...item, suggestion: { ...suggestion, transfers: [estimated] } }, '2026-12-11T19:05:00Z', { locale })

    expect(step()[1]).toBe(sentence)
  })

  it('rounds the time of an estimated change up to whole minutes', () => {
    const { suggestion } = item
    const estimated = {
      ...suggestion.transfers[0], pathway_traversal_seconds: null, estimated_transfer_seconds: 437,
    }
    show({ ...item, suggestion: { ...suggestion, transfers: [estimated] } }, '2026-12-11T19:05:00Z')

    expect(step()[1]).toContain('allow about 8 min (estimate) · ')
  })

  it.each([
    ['en', '2026-12-11T18:51:00Z', '6 min', ['Take the U2', '19:57 Nollendorfplatz · Platform 2 · → Potsdamer Platz'], null],
    ['de', '2026-12-11T18:51:00Z', '6 min', ['Nimm die U2', '19:57 Nollendorfplatz · Gleis 2 · → Potsdamer Platz'], null],
    ['pt', '2026-12-11T18:51:00Z', '6 min', ['Pegue a linha U2', '19:57 Nollendorfplatz · Plataforma 2 · → Potsdamer Platz'], null],
    ['en', '2026-12-11T18:58:00Z', '5 min', ['Get off at Potsdamer Platz', '20:03 Potsdamer Platz · Platform 3 (U2)'], 'By the timetable, 4 stops to go'],
    ['de', '2026-12-11T18:58:00Z', '5 min', ['Steig aus: Potsdamer Platz', '20:03 Potsdamer Platz · Gleis 3 (U2)'], 'Laut Fahrplan noch 4 Halte'],
    ['pt', '2026-12-11T19:02:00Z', '1 min', ['Desça em Potsdamer Platz', '20:03 Potsdamer Platz · Plataforma 3 (U2)'], 'Pelo horário, falta 1 parada'],
    ['en', '2026-12-11T19:05:00Z', '4 min', ['Change to the S25', 'about 4 min walk · 20:09 Potsdamer Platz · → Oranienburg'], null],
    ['de', '2026-12-11T19:05:00Z', '4 min', ['Steig um in die S25', 'ca. 4 min Fußweg · 20:09 Potsdamer Platz · → Oranienburg'], null],
    ['pt', '2026-12-11T19:05:00Z', '4 min', ['Troque para a linha S25', 'cerca de 4 min a pé · 20:09 Potsdamer Platz · → Oranienburg'], null],
    ['en', '2026-12-11T19:11:00Z', null, ['Alexanderplatz', 'The arrival was scheduled for 20:10'], null],
    ['de', '2026-12-11T19:11:00Z', null, ['Alexanderplatz', 'Die Ankunft war für 20:10 geplant'], null],
    ['pt', '2026-12-11T19:11:00Z', null, ['Alexanderplatz', 'A chegada estava programada para as 20:10'], null],
  ] as const)('says in %s at %s what to do', (locale, now, number, words, stops) => {
    show(item, now, { locale })
    expect(count()).toBe(number)
    expect(step()).toEqual(words)
    expect(stopsLeft()).toBe(stops)
    expect(screen.getByText(NOTICE[locale])).toBeTruthy()
  })

  it.each([
    ['en', 'Now', 'End'], ['de', 'Jetzt', 'Beenden'], ['pt', 'Agora', 'Encerrar'],
  ] as const)('says "now" in %s in the minute of the departure', (locale, word, end) => {
    show(item, '2026-12-11T18:56:01Z', { locale })
    expect(count()).toBe(word)
    expect(screen.getByRole('button', { name: end })).toBeTruthy()
  })

  // The number, the sentence and the marker of the ribbon tell the same step.
  it.each([
    ['the first departure', '2026-12-11T18:57:00Z', 'Take the U2', 'planner-ribbon-ride', 0],
    ['the first departure', '2026-12-11T18:57:59Z', 'Take the U2', 'planner-ribbon-ride', 0],
    ['the change', '2026-12-11T19:09:18Z', 'Change to the S25', 'planner-ribbon-wait', 100],
    ['the change', '2026-12-11T19:09:59Z', 'Change to the S25', 'planner-ribbon-wait', 100],
  ])('keeps line and platform for the whole minute of %s (%s)', (_, now, title, part, left) => {
    show(item, now)
    expect(count()).toBe('Now')
    expect(step()[0]).toBe(title)
    const mark = document.querySelector<HTMLElement>('.planner-trip-marker')!
    expect(mark.parentElement!.className).toBe(part)
    expect(Number.parseFloat(mark.style.left)).toBe(left)
  })

  it('says "now" in the last minute before the arrival of a ride', () => {
    show(item, '2026-12-11T19:03:10Z')
    expect(step()[0]).toBe('Get off at Potsdamer Platz')
    expect(count()).toBe('Now')
  })

  it.each([
    ['today', '2026-12-11T17:56:00Z', 'en', 'Today19:57', '19:57 Nollendorfplatz'],
    ['tomorrow', '2026-12-10T17:56:00Z', 'de', 'Morgen19:57', '19:57 (Fr., 11. Dez.) Nollendorfplatz'],
    ['another day', '2026-12-08T17:56:00Z', 'pt', 'sex., 11 de dez.19:57', '19:57 (sex., 11 de dez.) Nollendorfplatz'],
  ] as const)('shows day and time more than 60 minutes ahead: %s', (_, now, locale, number, sentence) => {
    show(item, now, { locale })
    expect(count()).toBe(number)
    expect(step()[1]).toContain(sentence)
  })

  it('counts from 60 minutes on', () => {
    show(item, '2026-12-11T17:57:00Z')
    expect(count()).toBe('60 min')
  })

  it.each([
    ['en', 'bus', '100', 'Take bus 100'],
    ['de', 'bus', '100', 'Nimm den Bus 100'],
    ['pt', 'bus', '100', 'Pegue o ônibus 100'],
    ['en', 'regional', 'RE1', 'Take the RE1'],
    ['de', 'regional', 'RE1', 'Nimm den Zug RE1'],
    ['pt', 'regional', 'RE1', 'Pegue o trem RE1'],
    ['en', 'bus', null, 'Board: Bus'],
    ['de', 'regional', null, 'Einsteigen: Regionalzug'],
    ['pt', 'bus', null, 'Embarque: Ônibus'],
    ['en', 'tram', 'M10', 'Take the M10'],
  ] as const)('names in %s what to take: %s %s', (locale, route_mode, route_short_name, title) => {
    show(direct({ route_mode, route_short_name }), '2026-11-03T06:55:00Z', { locale })
    expect(step()[0]).toBe(title)
  })

  it.each([
    ['en', 'bus', '100', 'Change to bus 100'],
    ['de', 'bus', '100', 'Steig um in den Bus 100'],
    ['pt', 'bus', '100', 'Troque para o ônibus 100'],
    ['en', 'regional', 'RE1', 'Change to the RE1'],
    ['de', 'regional', 'RE1', 'Steig um in den Zug RE1'],
    ['pt', 'regional', 'RE1', 'Troque para o trem RE1'],
    ['en', 'regional', null, 'Change to: Regional train'],
    ['de', 'bus', null, 'Umsteigen: Bus'],
    ['pt', 'regional', null, 'Troque para: Trem regional'],
  ] as const)('names in %s what to change to: %s %s', (locale, route_mode, route_short_name, title) => {
    show(u2S25Item({}, { route_mode, route_short_name }), '2026-12-11T19:05:00Z', { locale })
    expect(step()[0]).toBe(title)
  })

  it('names in full the stop to board at when it is another one of the station', () => {
    show(item, '2026-12-11T18:51:00Z', { stop: 'U Nollendorfplatz (Berlin)' })
    expect(step()[1]).toBe('19:57, from U Nollendorfplatz (Berlin) · Platform 2 · → Potsdamer Platz')
  })

  it('claims no minutes on foot and no stops that the timetable does not have', () => {
    show(u2S25Item({ pathway_traversal_seconds: null }), '2026-12-11T19:05:00Z')
    expect(step()[1]).toBe('20:09 Potsdamer Platz · → Oranienburg')
    cleanup()
    show(u2S25Item(), '2026-12-11T19:00:00Z')
    expect(stopsLeft()).toBeNull()
  })

  it.each([
    ['2026-12-11T18:51:00Z', null],
    ['2026-12-11T19:00:00Z', null],
    ['2026-12-11T19:05:00Z', 'If you miss the S25: S2 at 20:14, arrives 20:15'],
    ['2026-12-11T19:10:00Z', null],
    ['2026-12-11T19:11:00Z', null],
  ])('says only during the change what to do if it is missed (%s)', (now, text) => {
    show(item, now)
    expect(missed()).toBe(text)
  })

  it('counts the day of a missed connection from today', () => {
    const night = { ...MISSED, departure_time: '24:14:00', arrival_time: '24:15:00' }
    show(u2S25Item({ if_missed: night }), '2026-12-11T19:05:00Z')
    expect(missed()).toBe('If you miss the S25: S2 at 00:14 +1, arrives 00:15 +1')
  })

  it('marks no day for a missed connection once today is its day, whatever day was searched for', () => {
    const night = u2S25Item(
      { if_missed: { ...MISSED, departure_time: '24:14:00', arrival_time: '24:15:00' } },
      { departure_time: '24:09:00', arrival_time: '24:10:00', path_stops: [] },
      { departure_time: '23:57:00', arrival_time: '24:03:00', path_stops: [] },
    )
    // 00:05 in Berlin.
    show({ ...night, searchedServiceDate: '2026-12-12' }, '2026-12-11T23:05:00Z')
    expect(missed()).toBe('If you miss the S25: S2 at 00:14, arrives 00:15')
  })

  it('shows the day of times that are not today, on both sides of midnight', () => {
    const night = direct({ departure_time: '23:52:00', arrival_time: '24:10:00' })
    show(night, '2026-11-03T22:50:00Z')
    expect(document.querySelector('.planner-trip-ends')?.textContent).toMatch(/^23:5200:10 \(Wed,? 4 Nov\)$/)
    cleanup()
    show(night, '2026-11-03T23:05:00Z')
    expect(document.querySelector('.planner-trip-ends')?.textContent).toMatch(/^23:52 \(Tue,? 3 Nov\)00:10$/)
    expect(step()[1]).toBe('00:10 Alexanderplatz · Platform 2')
  })

  it('changes nothing that is announced when the day changes within a step', () => {
    show(direct({ departure_time: '23:52:00', arrival_time: '24:10:00' }), '2026-11-03T22:59:30Z')
    const before = texts().textContent
    expect(before).toMatch(/00:10 \(Wed,? 4 Nov\)/)

    act(() => { vi.advanceTimersByTime(60_000) })

    expect(document.querySelector('.planner-trip-ends')?.textContent).toMatch(/00:10$/)
    expect(texts().textContent).toBe(before)
  })

  it('goes on by itself, and tells a screen reader the step but not the minutes or the stops', () => {
    show(item, '2026-12-11T18:51:00Z')
    const region = texts()
    const before = region.textContent
    act(() => { vi.advanceTimersByTime(60_000) })
    expect(count()).toBe('5 min')
    expect(region.textContent).toBe(before)

    act(() => { vi.advanceTimersByTime(6 * 60_000 + 5_000) })
    expect(texts()).toBe(region)
    expect(step()[0]).toBe('Get off at Potsdamer Platz')
    const ride = region.textContent
    act(() => { vi.advanceTimersByTime(60_000) })
    expect(stopsLeft()).toBe('By the timetable, 3 stops to go')
    expect(region.textContent).toBe(ride)
    expect(region.contains(document.querySelector('.planner-trip-count'))).toBe(false)
  })

  it('wears the darkened colour of the line of the step, which white text can be read on', () => {
    const yellow = u2S25Item({}, { route_mode: 'tram', route_short_name: 'M1', route_color: '#FFD800' })
    const colors = ['2026-12-11T18:51:00Z', '2026-12-11T19:05:00Z', '2026-12-11T19:11:00Z'].map((now) => {
      show(yellow, now)
      const color = panel().style.getPropertyValue('--trip-line')
      cleanup()
      return color
    })
    expect(colors[0]).not.toBe(colors[1])
    expect(colors[2]).toBe(colors[1])
    for (const color of colors) expect(contrastRatio(color, '#ffffff')).toBeGreaterThanOrEqual(4.5)
  })

  it('draws the ribbon in white', () => {
    show(item, '2026-12-11T19:03:57Z')
    const rides = [...document.querySelectorAll<HTMLElement>('.planner-ribbon-ride')]
    expect(rides.map((ride) => ride.textContent)).toEqual(['U2', 'S25'])
    expect(rides.map((ride) => ride.style.backgroundColor)).toEqual(['rgb(255, 255, 255)', 'rgb(255, 255, 255)'])
  })

  // The blocks have smallest widths, so a share of the whole time could lie in another block.
  it.each([
    ['on the first ride', '2026-12-11T19:00:15Z', 'planner-ribbon-ride', 'U2', 50],
    ['on the walk', '2026-12-11T19:05:28Z', 'planner-ribbon-walk', '', 50],
    ['in the wait', '2026-12-11T19:08:22Z', 'planner-ribbon-wait', '', 50],
    ['on the second ride', '2026-12-11T19:10:06Z', 'planner-ribbon-ride', 'S25', 50],
  ])('marks the place inside the running part of the ribbon: %s', (_, now, kind, text, left) => {
    show(item, now)
    const marks = document.querySelectorAll<HTMLElement>('.planner-trip-marker')
    expect(marks).toHaveLength(1)
    const part = marks[0].parentElement!
    expect([part.className, part.textContent]).toEqual([kind, text])
    expect(Number.parseFloat(marks[0].style.left)).toBeCloseTo(left)
    expect(marks[0].getAttribute('aria-hidden')).toBe('true')
  })

  it('starts with the focus on the title, and ends with its button or Escape', () => {
    const { onEnd } = show(item, '2026-12-11T18:51:00Z')
    expect(document.activeElement).toBe(screen.getByRole('heading', { level: 2, name: 'Take the U2' }))

    fireEvent.click(screen.getByRole('button', { name: 'End' }))
    expect(onEnd).toHaveBeenCalledTimes(1)
    fireEvent.keyDown(document.body, { key: 'Enter' })
    expect(onEnd).toHaveBeenCalledTimes(1)
    fireEvent.keyDown(document.body, { key: 'Escape' })
    expect(onEnd).toHaveBeenCalledTimes(2)
  })
})
