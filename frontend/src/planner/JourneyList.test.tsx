// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { I18nProvider, type Locale } from '../i18n'
import type { JourneyItem } from './journeyFormat'
import { JourneyList } from './JourneyList'
import { u2S25Item } from './testFixtures'
import type { JourneySearchResponse, ScheduledJourney, Station, TransferSuggestion } from './types'
import { NO_OPTIONS, type MoreState, type SearchQuery } from './useJourneySearch'

// 2026-12-11 21:45 Berlin (UTC+1)
const NOW = new Date('2026-12-11T20:45:00Z')

const journey = (over: Partial<ScheduledJourney> = {}): ScheduledJourney => ({
  trip_id: 't1',
  route_id: 'r1',
  route_short_name: 'U2',
  trip_headsign: 'Pankow',
  direction_id: 0,
  service_date: '2026-12-11',
  origin_stop_id: 'a',
  origin_stop_name: 'A',
  origin_platform_code: '2',
  destination_stop_id: 'b',
  destination_stop_name: 'B',
  departure_time: '21:48:00',
  arrival_time: '22:04:00',
  duration_seconds: 960,
  route_mode: 'u_bahn',
  route_color: null,
  path_stops: [],
  operation_confirmed: false,
  ...over,
})

const leg = (name: string) => ({
  trip_id: name,
  route_id: name,
  route_short_name: name,
  trip_headsign: null,
  from_stop_id: 'a',
  from_stop_name: 'A',
  to_stop_id: 'b',
  to_stop_name: 'B',
  departure_time: '21:50:00',
  arrival_time: '22:10:00',
  duration_seconds: 1200,
  route_mode: 'u_bahn' as const,
  route_color: null,
  path_stops: [],
})

const suggestion = (legs: string[]): TransferSuggestion => ({
  service_date: '2026-12-11',
  departure_time: '21:50:00',
  arrival_time: '22:40:00',
  duration_seconds: 3000,
  legs: legs.map(leg),
  transfers: [],
  operation_confirmed: false,
})

const response = (over: Partial<JourneySearchResponse> = {}): JourneySearchResponse => ({
  snapshot: {
    schedule_hash: 'abcdef0123456789',
    downloaded_at: '2026-10-18T10:00:00Z',
    calendar_min_date: '2026-10-01',
    calendar_max_date: '2026-12-12',
  },
  operation_confirmed: false,
  operation_message: '',
  direct_journeys: [journey()],
  transfer_suggestion: null,
  ...over,
})

function renderList(r: JourneySearchResponse, {
  locale = 'en' as Locale, now = NOW, time = '21:45', kind = 'at' as 'at' | 'arrive', options = NO_OPTIONS,
  more = undefined as { items: JourneyItem[]; state: MoreState; load(): void } | undefined, alternatives = null as JourneySearchResponse | null, selected = null as JourneyItem | null,
  origin = { station_id: 'a', name: 'A', child_stop_ids: [], lines: [] } as Station, detail = null as ReactNode,
} = {}) {
  const onSelect = vi.fn()
  const onAllowBus = vi.fn()
  const destination: Station = { station_id: 'b', name: 'B', child_stop_ids: [], lines: [] }
  const serviceDate = '2026-12-11'
  const query: SearchQuery = { origin, destination, departure: { kind, serviceDate, time }, options }
  const view = (chosen: JourneyItem | null) => (
    <I18nProvider locale={locale}>
      <JourneyList
        result={{ response: r, origin, destination, query, serviceDate, time }}
        alternatives={alternatives}
        more={more}
        now={now}
        selected={chosen}
        onSelect={onSelect}
        onAllowBus={onAllowBus}
      >
        {detail}
      </JourneyList>
    </I18nProvider>
  )
  return { onSelect, onAllowBus, view, ...render(view(selected)) }
}

const cards = () => screen.queryAllByRole('button')
const labels = () => cards().map((card) => card.getAttribute('aria-label'))

afterEach(cleanup)

describe('JourneyList', () => {
  it('says where to board when it is not at the main stop of the station', () => {
    const origin = { station_id: 'de:3', name: 'S+U Alexanderplatz Bhf (Berlin)', child_stop_ids: [], lines: [], other_station_ids: ['de:5'] }
    const tram = { origin_stop_id: 'de:5::1', origin_stop_name: 'U Alexanderplatz (Berlin) [Tram]' }
    renderList(response({
      direct_journeys: [journey(tram), journey({ trip_id: 't2', origin_stop_id: 'de:3::2', departure_time: '21:49:00' })],
      transfer_suggestion: {
        ...suggestion(['M5', 'U6']),
        legs: [{ ...leg('M5'), from_stop_id: tram.origin_stop_id, from_stop_name: tram.origin_stop_name }, leg('U6')],
      },
    }), { origin })
    expect(screen.getAllByText(/from U Alexanderplatz \[Tram\]/)).toHaveLength(2)
    expect(cards()[0].textContent).toContain('16 min, direct, Platform 2from U Alexanderplatz [Tram]')
    expect(screen.getAllByRole('button', { name: /from U Alexanderplatz \[Tram\], / })).toHaveLength(2)
    expect(cards()[1].textContent).toContain('21:49 – 22:04')
    expect(cards()[1].textContent).not.toContain('from ')
  })

  it('shows the countdown first, then the times, the ribbon and the facts', () => {
    const item = u2S25Item()
    // 19:51 Berlin
    renderList(response({ direct_journeys: [], transfer_suggestion: item.suggestion }), {
      now: new Date('2026-12-11T18:51:00Z'),
    })

    expect(cards()[0].querySelector('.planner-card-headline')?.textContent).toBe('Leaves in 6 min')
    expect(cards()[0].querySelector('.planner-card-times')?.textContent).toBe('19:57 – 20:10')
    expect(cards()[0].querySelector('.planner-card-facts')?.textContent)
      .toBe('13 min, 1 change, about 4 min walk, Platform 2')
    expect(cards()[0].querySelector('.planner-ribbon')?.getAttribute('aria-hidden')).toBe('true')
    expect(labels()).toEqual([
      'U2, S25, 19:57 – 20:10, 13 min, 1 change, about 4 min walk, Platform 2, departs in 6 minutes, scheduled time',
    ])
  })

  it('gives each part of the ribbon its share of the time', () => {
    renderList(response({ direct_journeys: [], transfer_suggestion: u2S25Item().suggestion }))

    const parts = [...cards()[0].querySelector('.planner-ribbon')!.children] as HTMLElement[]
    expect(parts.map((part) => [part.className, part.style.flex, part.textContent])).toEqual([
      ['planner-ribbon-ride', '390 1 0px', 'U2'],
      ['planner-ribbon-walk', '236 1 0px', ''],
      ['planner-ribbon-wait', '112 1 0px', ''],
      ['planner-ribbon-ride', '96 1 0px', 'S25'],
    ])
    expect(parts.map((part) => part.dataset.shape)).toEqual(['square', undefined, undefined, 'round'])
  })

  // A sum of only the known walks would claim less than the walk is.
  it.each([
    ['the only transfer has no walking time', [null]],
    ['one of two transfers has none', [61, null]],
  ])('says no minutes on foot when %s', (_, walks) => {
    const [transfer] = u2S25Item().suggestion.transfers
    renderList(response({
      direct_journeys: [],
      transfer_suggestion: {
        ...suggestion(['U2', 'U6', 'M10'].slice(0, walks.length + 1)),
        transfers: walks.map((seconds) => ({ ...transfer, pathway_traversal_seconds: seconds })),
      },
    }))

    expect(cards()[0].querySelector('.planner-card-facts')?.textContent).not.toContain('walk')
  })

  it('keeps every line of a long journey in the ribbon', () => {
    renderList(response({ direct_journeys: [], transfer_suggestion: suggestion(['U1', 'U2', 'U3', 'U5', 'M10']) }))

    const ribbon = cards()[0].querySelector<HTMLElement>('.planner-ribbon')!
    expect([...ribbon.querySelectorAll('.planner-ribbon-ride')].map((ride) => ride.textContent))
      .toEqual(['U1', 'U2', 'U3', 'U5', 'M10'])
    expect(ribbon.dataset.crowded).toBeDefined()
    expect(labels()[0]).toContain('U1, U2, U3, U5, M10, ')
  })

  it('has the times as the headline when the departure is over an hour away', () => {
    renderList(response({ direct_journeys: [journey({ departure_time: '23:00:00', arrival_time: '23:10:00' })] }))

    expect(cards()[0].querySelector('.planner-card-headline')?.textContent).toBe('23:00 – 23:10')
    expect(cards()[0].querySelector('.planner-card-times')).toBeNull()
    expect(cards()[0].textContent).not.toContain('Leaves')
  })

  it.each([
    ['en', '2 changes, about 3 min walk'],
    ['de', '2 Umstiege, ca. 3 min Fußweg'],
    ['pt', '2 trocas, cerca de 3 min a pé'],
  ] as const)('sums the walks of all transfers, each rounded up (%s)', (locale, text) => {
    const { transfers } = u2S25Item().suggestion
    renderList(response({
      direct_journeys: [],
      transfer_suggestion: {
        ...suggestion(['U2', 'U6', 'M10']),
        transfers: [
          { ...transfers[0], pathway_traversal_seconds: 61 },
          { ...transfers[0], pathway_traversal_seconds: 0 },
        ],
      },
    }), { locale })

    expect(cards()[0].querySelector('.planner-card-facts')?.textContent).toContain(text)
  })

  it.each([
    ['en', '13 min, 2 changes, estimated change, Platform 2'],
    ['de', '13 min, 2 Umstiege, Umstieg geschätzt, Gleis 2'],
    ['pt', '13 min, 2 trocas, troca estimada, Plataforma 2'],
  ] as const)('says once that changes are estimated, without a total on foot (%s)', (locale, facts) => {
    const { transfers } = u2S25Item().suggestion
    const estimated = { ...transfers[0], pathway_traversal_seconds: null, estimated_transfer_seconds: 420 }
    const three = suggestion(['U2', 'U6', 'M10'])
    three.legs[0].from_platform_code = '2'
    renderList(response({
      direct_journeys: [],
      transfer_suggestion: {
        ...three, departure_time: '19:57:00', arrival_time: '20:10:54', duration_seconds: 834,
        transfers: [estimated, estimated],
      },
    }), { locale })

    expect(cards()[0].querySelector('.planner-card-facts')?.textContent).toBe(facts)
    expect(labels()[0]).toContain(`, ${facts}`)
  })

  it.each([
    ['official', { pathway_traversal_seconds: 60, estimated_transfer_seconds: null }, '2 changes, about 5 min walk'],
    ['estimated', { pathway_traversal_seconds: null, estimated_transfer_seconds: 420 }, '2 changes, estimated change'],
  ])('shows no total on foot beside an estimated change, the other one being %s', (_, second, text) => {
    const { transfers } = u2S25Item().suggestion
    renderList(response({
      direct_journeys: [],
      transfer_suggestion: { ...suggestion(['U2', 'U6', 'M10']), transfers: [transfers[0], { ...transfers[0], ...second }] },
    }))

    const facts = cards()[0].querySelector('.planner-card-facts')?.textContent
    expect(facts).toContain(text)
    if (second.estimated_transfer_seconds !== null) expect(facts).not.toContain('walk')
  })

  // The feed has seconds that are not shown: the duration has to match the times beside it.
  it.each([
    ['hidden seconds', '2026-12-11', '08:04:00', '08:20:30', 990, '08:04 – 08:20', 16],
    ['midnight', '2026-12-11', '23:50:40', '24:10:00', 1160, '23:50 – 00:10 +1', 20],
    ['a night trip of the previous service day', '2026-12-10', '24:40:00', '25:00:40', 1240, '00:40 – 01:00', 20],
    ['a night trip that starts on the previous day', '2026-12-10', '23:58:50', '24:05:10', 380, '23:58 – 00:05 +1', 7],
    ['an arrival written without its day', '2026-12-11', '23:50:00', '00:10:00', 1200, '23:50 – 00:10', 20],
  ])('shows and says the duration between the displayed times: %s', (_, service_date, departure_time, arrival_time, duration_seconds, times, minutes) => {
    renderList(response({
      direct_journeys: [journey({ service_date, departure_time, arrival_time, duration_seconds })],
      transfer_suggestion: { ...suggestion(['U2', 'U6']), service_date, departure_time, arrival_time, duration_seconds },
    }))

    expect(cards()).toHaveLength(2)
    for (const card of cards()) {
      expect(card.textContent).toContain(times)
      expect(card.querySelector('.planner-card-facts')?.textContent?.startsWith(`${minutes} min, `)).toBe(true)
      expect(card.getAttribute('aria-label')?.split(', ')).toEqual(expect.arrayContaining([times, `${minutes} min`]))
    }
  })

  it.each([
    ['en', 'departs in 1 minute, scheduled time', 'departs in 2 minutes, scheduled time'],
    ['de', 'Abfahrt in 1 Minute, laut Fahrplan', 'Abfahrt in 2 Minuten, laut Fahrplan'],
    ['pt', 'parte em 1 minuto, horário programado', 'parte em 2 minutos, horário programado'],
  ] as const)('announces one minute in the singular and two in the plural (%s)', (locale, one, two) => {
    renderList(response({
      direct_journeys: [journey({ departure_time: '21:46:00' }), journey({ trip_id: 't2', departure_time: '21:47:00' })],
    }), { locale })

    expect(labels()[0]?.endsWith(one)).toBe(true)
    expect(labels()[1]?.endsWith(two)).toBe(true)
  })

  it('says out loud that a departure happening now is a scheduled one', () => {
    renderList(response({ direct_journeys: [journey({ departure_time: '21:45:00' })] }))

    expect(screen.getByText('Leaves now')).toBeTruthy()
    expect(labels()[0]).toContain('departs now, scheduled time')
  })

  it.each([
    ['direct journeys', response()],
    ['only a transfer', response({ direct_journeys: [], transfer_suggestion: suggestion(['U2', 'S1']) })],
  ])('names the times as scheduled above the results: %s', (_, answer) => {
    const { container } = renderList(answer)
    expect(container.querySelector('.planner-results')?.firstElementChild?.textContent).toBe('Scheduled times')
  })

  it('marks departed journeys and keeps them', () => {
    renderList(response({ direct_journeys: [journey({ departure_time: '21:30:00' })] }))

    expect(screen.getByText('departed (scheduled)')).toBeTruthy()
    expect(cards()[0].classList.contains('planner-card-departed')).toBe(true)
  })

  it('shows no countdown for another day and marks it +1', () => {
    renderList(response({ direct_journeys: [journey({ service_date: '2026-12-12' })] }))

    expect(cards()[0].textContent).toContain('21:48 +1 – 22:04 +1')
    expect(cards()[0].textContent).not.toMatch(/Leaves|departed/)
  })

  it.each([
    ['a single-leg suggestion', suggestion(['U2'])],
    ['no suggestion', null],
  ])('says nothing about transfers next to direct journeys when there is %s', (_, transfer) => {
    const { container } = renderList(response({ transfer_suggestion: transfer }))

    expect(cards()).toHaveLength(1)
    expect(container.textContent).not.toMatch(/transfer/i)
  })

  it('shows one suggestion with a transfer after the direct journeys and selects it', () => {
    const s = suggestion(['U2', 'U6'])
    const { onSelect } = renderList(response({ transfer_suggestion: s }))

    expect(screen.getAllByRole('heading').map((heading) => heading.textContent))
      .toEqual(['Direct journeys', 'One suggestion with a transfer, not a complete list'])
    fireEvent.click(screen.getByRole('button', { name: /^U2, U6/ }))
    expect(onSelect).toHaveBeenCalledExactlyOnceWith(
      { kind: 'transfer', suggestion: s, searchedServiceDate: '2026-12-11' },
    )
  })

  it('selects a direct journey and shows which card is selected', () => {
    const first = journey()
    const second = journey({ trip_id: 't2', departure_time: '21:55:00' })
    const r = response({ direct_journeys: [first, second] })
    const { onSelect } = renderList(r, { selected: { kind: 'direct', journey: second } })

    expect(cards().map((card) => card.getAttribute('aria-expanded'))).toEqual(['false', 'true'])
    fireEvent.click(cards()[0])
    expect(onSelect).toHaveBeenCalledExactlyOnceWith(
      { kind: 'direct', journey: first, searchedServiceDate: '2026-12-11' },
    )
  })

  it('shows the detail inside the open card only, beside its button', () => {
    const [first, second] = [journey(), journey({ trip_id: 't2', departure_time: '21:55:00' })]
    const { onSelect } = renderList(response({ direct_journeys: [first, second] }), {
      selected: { kind: 'direct', journey: second }, detail: <button type="button">Save</button>,
    })
    const detail = screen.getByRole('region', { name: 'Journey details' })
    const [closed, open] = screen.getAllByRole('button', { name: /^U2/ })

    expect(detail.id).toBeTruthy()
    expect(open.getAttribute('aria-controls')).toBe(detail.id)
    expect(open.contains(detail)).toBe(false)
    expect(open.parentElement).toBe(detail.parentElement)
    expect(closed.hasAttribute('aria-controls')).toBe(false)
    // The open card stays open: choosing it again would move the map for nothing. It says so, and keeps the focus.
    expect(open.getAttribute('aria-disabled')).toBe('true')
    expect(closed.hasAttribute('aria-disabled')).toBe(false)
    open.focus()
    expect(document.activeElement).toBe(open)
    fireEvent.click(open)
    expect(onSelect).not.toHaveBeenCalled()
  })

  it('keeps a card in sight that is opened by hand, because the one above it closes', () => {
    const [first, second] = [journey(), journey({ trip_id: 't2', departure_time: '21:55:00' })]
    const shown: unknown[] = []
    Element.prototype.scrollIntoView = function (options) { shown.push([this, options]) }
    try {
      const { rerender, view } = renderList(response({ direct_journeys: [first, second] }), {
        selected: { kind: 'direct', journey: first },
      })
      expect(shown).toEqual([])
      const card = cards()[1]
      fireEvent.click(card)
      rerender(view({ kind: 'direct', journey: second }))

      expect(shown).toEqual([[card, { block: 'nearest' }]])
    } finally {
      delete (Element.prototype as Partial<Element>).scrollIntoView
    }
  })

  it('says so when there is only a suggestion with a transfer', () => {
    renderList(response({ direct_journeys: [], transfer_suggestion: suggestion(['U2', 'U6']) }))

    expect(screen.getByRole('heading').textContent).toBe('No direct journey. With a transfer (not a complete list):')
    expect(cards()).toHaveLength(1)
  })

  it('lists the next journeys with a transfer, and selects the one clicked', () => {
    const first = suggestion(['U2', 'U6'])
    const second = { ...suggestion(['U2', 'S1']), departure_time: '21:58:00', arrival_time: '22:14:00' }
    const { onSelect } = renderList(
      response({ direct_journeys: [], transfer_suggestion: first, later_transfer_suggestions: [second, suggestion(['U2'])] }),
      { selected: { kind: 'transfer', suggestion: first } },
    )

    expect(cards().map((card) => card.getAttribute('aria-expanded'))).toEqual(['true', 'false'])
    expect(cards()[1].textContent).toContain('21:58 – 22:14')
    fireEvent.click(cards()[1])
    expect(onSelect).toHaveBeenCalledExactlyOnceWith(
      { kind: 'transfer', suggestion: second, searchedServiceDate: '2026-12-11' },
    )
  })

  it.each([
    ['next to journeys with a transfer', { direct_journeys: [], transfer_suggestion: suggestion(['U2', 'U6']) }],
    ['next to direct journeys', {}],
  ])('lists the other ways apart, %s', (_, found) => {
    const way = { ...suggestion(['U3', 'U5']), arrival_time: '22:47:00' }
    const r = response(found)
    const { onSelect } = renderList(r, { alternatives: { ...r, other_ways: [way, suggestion(['M19'])] } })

    expect(screen.getAllByRole('heading').at(-1)!.textContent).toBe('Other ways, by other lines')
    expect(cards()).toHaveLength(2)
    expect(cards()[1].textContent).toContain('21:50 – 22:47')
    fireEvent.click(cards()[1])
    expect(onSelect).toHaveBeenCalledExactlyOnceWith(
      { kind: 'transfer', suggestion: way, searchedServiceDate: '2026-12-11' },
    )
  })

  it('has no part for other ways when there are none', () => {
    renderList(response(), { alternatives: response({ other_ways: [] }) })
    expect(screen.queryByText('Other ways, by other lines')).toBeNull()
  })

  it('names the searched time when there is nothing, without claiming there is no route', () => {
    renderList(response({ direct_journeys: [] }), { time: '18:30' })

    expect(screen.getByText(
      'No direct journey after 18:30, and no transfer suggestion arriving within 4 hours. '
        + 'This does not mean there is no route or that a service is cancelled.',
    )).toBeTruthy()
    expect(cards()).toHaveLength(0)
  })

  it('sorts by absolute departure and counts down a night trip of the previous service date', () => {
    // 00:30 Berlin on 2026-12-11: the 2026-12-10 trip at 24:40 leaves before 05:10.
    renderList(
      response({
        direct_journeys: [
          journey({ trip_id: 'early', departure_time: '05:10:00', arrival_time: '05:30:00' }),
          journey({
            trip_id: 'night', service_date: '2026-12-10',
            departure_time: '24:40:00', arrival_time: '25:00:00',
          }),
        ],
      }),
      { now: new Date('2026-12-10T23:30:00Z'), time: '00:30' },
    )

    expect(labels()[0]).toContain('U2, 00:40 – 01:00,')
    expect(labels()[0]).toContain('departs in 10 minutes')
    expect(labels()[1]).toContain('05:10 – 05:30')
  })

  it('names the mode when a line has no short name', () => {
    renderList(response({ direct_journeys: [journey({ route_short_name: null, route_mode: 'tram' })] }), { locale: 'de' })

    expect(cards()[0].querySelector('.planner-ribbon-ride')?.textContent).toBe('Tram')
    expect(labels()[0]?.startsWith('Tram, ')).toBe(true)
  })

  it.each([
    ['de', 'u_bahn', 'Gleis 2'],
    ['de', 's_bahn', 'Gleis 2'],
    ['de', 'regional', 'Gleis 2'],
    ['de', 'bus', 'Steig 2'],
    ['de', 'tram', 'Steig 2'],
    ['de', 'ferry', 'Steig 2'],
    ['de', 'other', 'Steig 2'],
    ['en', 'bus', 'Platform 2'],
    ['pt', 'bus', 'Plataforma 2'],
  ] as const)('uses the %s platform word for %s', (locale, mode, word) => {
    renderList(response({ direct_journeys: [journey({ route_mode: mode })] }), { locale })

    expect(cards()[0].textContent?.endsWith(`, ${word}`)).toBe(true)
  })
})

describe('JourneyList when arriving', () => {
  const early = journey({ trip_id: 'early', departure_time: '21:20:00', arrival_time: '21:36:00' })
  const late = journey({ trip_id: 'late', departure_time: '21:48:00', arrival_time: '22:04:00' })
  const ALL_LEFT = 'The journeys that arrive in time have already left, by the timetable.'
  const loaded = (state: MoreState, items: JourneyItem[] = []) => ({ items, state, load: vi.fn() })

  it('has the latest departure first, and then what was added', () => {
    const added = journey({ trip_id: 'added', departure_time: '21:10:00', arrival_time: '21:26:00' })
    renderList(response({ direct_journeys: [early, late] }), {
      kind: 'arrive', more: loaded('idle', [{ kind: 'direct', journey: added, searchedServiceDate: '2026-12-11' }]),
    })

    expect(labels().slice(0, 3).map((label) => label!.match(/\d\d:\d\d/)![0])).toEqual(['21:48', '21:20', '21:10'])
  })

  it.each([
    ['en', '2026-12-09', 'Tomorrow'],
    ['en', '2026-12-10', 'Today'],
    ['en', '2026-12-11', 'Thu 10 Dec'],
    ['de', '2026-12-10', 'Heute'],
    ['de', '2026-12-11', 'Do., 10. Dez.'],
    ['pt', '2026-12-10', 'Hoje'],
    ['pt', '2026-12-11', 'qui., 10 de dez.'],
  ] as const)('names once the day of what leaves before the searched one, to be seen and to be heard (%s, on %s)', (locale, today, day) => {
    const night = { service_date: '2026-12-10', departure_time: '23:50:00', arrival_time: '24:06:00' }
    renderList(response({
      direct_journeys: [
        journey(night), journey({ ...night, trip_id: 'before', departure_time: '23:02:00', arrival_time: '23:46:00' }),
      ],
    }), { kind: 'arrive', time: '00:30', locale, now: new Date(`${today}T18:00:00Z`) })

    for (const [index, times] of [`${day}, 23:50 – 00:06 +1`, `${day}, 23:02 – 23:46`].entries()) {
      expect(cards()[index].querySelector('.planner-card-head')?.textContent?.endsWith(times)).toBe(true)
      expect(labels()[index]).toContain(`U2, ${times}, `)
    }
  })

  it('names the day beside the countdown too', () => {
    renderList(response({
      direct_journeys: [journey({ service_date: '2026-12-10', departure_time: '23:50:00', arrival_time: '24:06:00' })],
    }), { kind: 'arrive', time: '00:30', now: new Date('2026-12-10T22:20:00Z') })

    expect(cards()[0].querySelector('.planner-card-headline')?.textContent).toBe('Leaves in 30 min')
    expect(cards()[0].querySelector('.planner-card-times')?.textContent).toBe('Today, 23:50 – 00:06 +1')
  })

  it.each([
    ['on the searched day', '2026-12-11', '23:50:00', '24:20:00', '23:50 – 00:20 +1'],
    ['after midnight, in the service day before', '2026-12-10', '24:10:00', '24:26:00', '00:10 – 00:26'],
    ['on the day after', '2026-12-11', '24:10:00', '24:26:00', '00:10 +1 – 00:26 +1'],
  ])('names no day for what leaves %s', (_, service_date, departure_time, arrival_time, times) => {
    renderList(response({ direct_journeys: [journey({ service_date, departure_time, arrival_time })] }), {
      now: new Date('2026-12-10T18:00:00Z'),
    })

    expect(cards()[0].querySelector('.planner-card-head')?.textContent).toBe(times)
  })

  it.each([
    ['en', 'Earlier', 'No earlier journeys found.'],
    ['de', 'Früher', 'Keine früheren Fahrten gefunden.'],
    ['pt', 'Mais cedo', 'Nenhuma viagem mais cedo encontrada.'],
  ] as const)('asks for earlier ones and says when there are none (%s)', (locale, name, none) => {
    const more = loaded('idle')
    renderList(response(), { kind: 'arrive', locale, more })
    fireEvent.click(screen.getByRole('button', { name }))
    expect(more.load).toHaveBeenCalledOnce()
    cleanup()

    renderList(response(), { kind: 'arrive', locale, more: loaded('none') })
    expect(screen.queryByRole('button', { name })).toBeNull()
    expect(screen.getByText(none).getAttribute('role')).toBe('status')
  })

  it('counts the earlier ones for screen readers', () => {
    const items = [early, late].map((one): JourneyItem => ({ kind: 'direct', journey: one }))
    const { rerender, onSelect } = renderList(response(), { kind: 'arrive', more: loaded('idle') })
    fireEvent.click(screen.getByRole('button', { name: 'Earlier' }))
    const query: SearchQuery = {
      departure: { kind: 'arrive', serviceDate: '2026-12-11', time: '22:30' }, options: NO_OPTIONS,
    }
    const place: Station = { station_id: 'a', name: 'A', child_stop_ids: [], lines: [] }
    rerender(
      <I18nProvider locale="en">
        <JourneyList
          result={{ response: response(), origin: place, destination: place, query, serviceDate: '2026-12-11', time: '22:30' }}
          more={loaded('idle', items)} now={NOW} selected={null} onSelect={onSelect} onAllowBus={() => {}}
        />
      </I18nProvider>,
    )

    expect(screen.getByRole('status').textContent).toBe('2 trips found')
  })

  it.each([
    ['en', 'No journey found that arrives by 09:00.'],
    ['de', 'Keine Fahrt gefunden, die bis 09:00 ankommt.'],
    ['pt', 'Nenhuma viagem encontrada que chegue até 09:00.'],
  ] as const)('says that none was found that arrives in time (%s)', (locale, text) => {
    renderList(response({ direct_journeys: [] }), {
      kind: 'arrive', time: '09:00', locale, options: { fewerChanges: true, withoutBus: false }, more: loaded('idle'),
    })

    expect(screen.getByText(text)).toBeTruthy()
    expect(cards()).toHaveLength(0)
  })

  it.each([
    ['en', ALL_LEFT],
    ['de', 'Die Fahrten, die rechtzeitig ankommen, sind laut Fahrplan schon weg.'],
    ['pt', 'As viagens que chegam a tempo já partiram, pelo horário programado.'],
  ] as const)('says above the list when all have left (%s)', (locale, text) => {
    // 21:49 in Berlin: the minute of the last departure is over.
    renderList(response({ direct_journeys: [early, late] }), {
      kind: 'arrive', locale, now: new Date('2026-12-11T20:49:00Z'),
    })

    const notice = screen.getByText(text)
    expect(notice.compareDocumentPosition(cards()[0])).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
    expect(cards().every((card) => card.classList.contains('planner-card-departed'))).toBe(true)
    expect(cards()[0].textContent).not.toMatch(/-\d+ min/)
  })

  it.each([
    ['one is still to leave', { direct_journeys: [early, late] }],
    ['only the suggestion is', {
      direct_journeys: [early], transfer_suggestion: { ...suggestion(['U2', 'U6']), departure_time: '21:50:00' },
    }],
  ])('does not say so while %s', (_, found) => {
    renderList(response(found), { kind: 'arrive' })
    expect(screen.queryByText(ALL_LEFT)).toBeNull()
  })

  it('does not say so of a search by departure', () => {
    renderList(response({ direct_journeys: [early] }))
    expect(screen.queryByText(ALL_LEFT)).toBeNull()
  })
})

describe('JourneyList without buses', () => {
  const options = { fewerChanges: false, withoutBus: true }

  it.each([
    ['en', 'at', 'No journeys without buses found.', 'Allow buses'],
    ['en', 'arrive', 'No journeys without buses found.', 'Allow buses'],
    ['de', 'at', 'Keine Verbindung ohne Bus gefunden.', 'Bus erlauben'],
    ['pt', 'arrive', 'Nenhuma viagem sem ônibus encontrada.', 'Permitir ônibus'],
  ] as const)('names the option as the reason and offers to turn it off (%s, %s)', (locale, kind, text, name) => {
    const { container, onAllowBus } = renderList(response({ direct_journeys: [] }), { locale, kind, options })

    expect(container.querySelector('.planner-message')?.textContent).toBe(text)
    expect(container.querySelectorAll('.planner-message')).toHaveLength(1)
    fireEvent.click(screen.getByRole('button', { name }))
    expect(onAllowBus).toHaveBeenCalledOnce()
  })

  it.each([
    ['en', 'at', 'No later journeys without buses found.'],
    ['en', 'arrive', 'No earlier journeys without buses found.'],
    ['de', 'at', 'Keine späteren Fahrten ohne Bus gefunden.'],
    ['de', 'arrive', 'Keine früheren Fahrten ohne Bus gefunden.'],
    ['pt', 'at', 'Nenhuma viagem mais tarde sem ônibus encontrada.'],
    ['pt', 'arrive', 'Nenhuma viagem mais cedo sem ônibus encontrada.'],
  ] as const)('names the option also when there are no more (%s, %s)', (locale, kind, text) => {
    renderList(response(), { locale, kind, options, more: { items: [], state: 'none', load: vi.fn() } })

    expect(screen.getByText(text).getAttribute('role')).toBe('status')
  })

  it('does not name it when only fewer changes are asked for', () => {
    renderList(response(), {
      options: { fewerChanges: true, withoutBus: false }, more: { items: [], state: 'none', load: vi.fn() },
    })
    expect(screen.getByText('No later journeys found.')).toBeTruthy()
  })

  it('offers nothing of that beside journeys', () => {
    renderList(response(), { options })
    expect(screen.queryByRole('button', { name: 'Allow buses' })).toBeNull()
  })
})
