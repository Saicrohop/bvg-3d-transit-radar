// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

const runtime = vi.hoisted(() => ({ chunkFails: false, construct: vi.fn(), remove: vi.fn() }))
vi.mock('maplibre-gl', () => ({ default: {
  Map: class {
    constructor() { runtime.construct() }
    on() { return this }
    remove = runtime.remove
  },
} }))
// Reading the export is what lazy() does after the chunk arrives: throwing here rejects the load.
vi.mock('../map/JourneyMap', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../map/JourneyMap')>()
  return {
    get JourneyMap() {
      if (runtime.chunkFails) throw new Error('chunk load failed')
      return actual.JourneyMap
    },
  }
})

import { I18nProvider, type Locale } from '../i18n'
import { JourneyDetail } from './JourneyDetail'
import type { JourneyItem } from './journeyFormat'
import { locatedJourneyFixture, twoLegSuggestionFixture } from './testFixtures'

const FAILED = 'The map could not be loaded. The stops are still listed.'
const journey = locatedJourneyFixture.direct_journeys[0]
const item = (): JourneyItem => ({ kind: 'direct', journey })
const first = item()
const second = item()
const unlocated: JourneyItem = {
  kind: 'direct',
  journey: { ...journey, path_stops: journey.path_stops.map((s) => ({ ...s, lat: null, lon: null })) },
}

const view = (chosen: JourneyItem | null, active = true) => (
  <I18nProvider locale="en"><JourneyDetail item={chosen} active={active} /></I18nProvider>
)
// The lazy import needs real macrotasks to settle.
const settle = () => act(async () => { await vi.dynamicImportSettled() })
const stops = () => document.querySelectorAll('.planner-stop-name')
const map = () => screen.queryByRole('group', { name: 'Map of the journey' })
const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }))

// Transform the chunk once, so that no test races its first (cold) import.
beforeAll(async () => { await import('../map/JourneyMap') })
beforeEach(() => {
  vi.resetAllMocks()
  runtime.chunkFails = false
})
afterEach(() => { cleanup(); vi.restoreAllMocks() })

describe('JourneyDetail', () => {
  it('says what comes next if the chosen journey is missed', () => {
    const later: JourneyItem = {
      kind: 'direct', journey: { ...journey, departure_time: '08:12:00', arrival_time: '08:28:30' },
    }
    const missed = (next: JourneyItem | null, locale: Locale = 'en') => (
      <I18nProvider locale={locale}><JourneyDetail item={first} next={next} active={false} /></I18nProvider>
    )
    const { rerender } = render(missed(later))
    expect(screen.getByText('If you miss it: U2 at 08:12, arrives 08:28 (10 min later)')).toBeTruthy()

    rerender(missed({ kind: 'transfer', suggestion: twoLegSuggestionFixture }))
    expect(screen.getByText('If you miss it: U2 + S1 at 08:02, arrives 08:20 (2 min later)')).toBeTruthy()

    rerender(missed({ ...later, journey: { ...later.journey, arrival_time: '08:18:00' } } as JourneyItem))
    expect(screen.getByText('If you miss it: U2 at 08:12, arrives 08:18')).toBeTruthy()

    rerender(missed(null))
    expect(screen.queryByText(/If you miss it/)).toBeNull()
  })

  it.each([
    ['de', 'Falls du diese Verbindung verpasst: U2 um 08:12, Ankunft 08:28 (10 Min. später)'],
    ['pt', 'Se você perder esta viagem: U2, saída 08:12, chegada 08:28 (10 min depois)'],
  ] as const)('says it in %s', (locale, text) => {
    const later: JourneyItem = {
      kind: 'direct', journey: { ...journey, departure_time: '08:12:00', arrival_time: '08:28:30' },
    }
    render(<I18nProvider locale={locale}><JourneyDetail item={first} next={later} active={false} /></I18nProvider>)

    expect(screen.getByText(text)).toBeTruthy()
  })

  it('asks for a choice and mounts no map without one', async () => {
    render(view(null))
    await settle()

    expect(screen.getByText('Choose a journey to see its stops and map.')).toBeTruthy()
    expect(screen.queryByRole('button')).toBeNull()
    expect(runtime.construct).not.toHaveBeenCalled()
  })

  it('shows the map above the stops of the chosen journey', async () => {
    render(view(first))
    await settle()

    expect(map()).toBeTruthy()
    expect(stops().length).toBeGreaterThan(1)
    expect(runtime.construct).toHaveBeenCalledTimes(1)
  })

  it('puts "Hide map" in one row with the other actions, which stay mounted without a journey', async () => {
    const withAction = (chosen: JourneyItem | null) => (
      <I18nProvider locale="en">
        <JourneyDetail item={chosen} active><button type="button">Other</button></JourneyDetail>
      </I18nProvider>
    )
    const { rerender } = render(withAction(null))
    const other = screen.getByRole('button', { name: 'Other' })
    rerender(withAction(first))
    await settle()

    expect(screen.getByRole('button', { name: 'Other' })).toBe(other)
    expect(screen.getByRole('button', { name: 'Hide map' }).parentElement).toBe(other.parentElement)
  })

  it('keeps the room of the map while its code loads, so that the stops do not move', async () => {
    const { container } = render(view(first))

    const room = container.querySelector('.planner-map')
    expect(room?.childNodes).toHaveLength(0)
    expect(room?.nextElementSibling?.className).toBe('planner-journey-stops')
    expect(map()).toBeNull()

    await settle()
    expect(container.querySelectorAll('.planner-map')).toHaveLength(1)
    expect(map()).toBeTruthy()
  })

  it('unmounts the map while inactive and mounts it again, keeping the stops', async () => {
    const rendered = render(view(first))
    await settle()
    rendered.rerender(view(first, false))

    expect(map()).toBeNull()
    expect(runtime.remove).toHaveBeenCalledTimes(1)
    expect(stops().length).toBeGreaterThan(1)

    rendered.rerender(view(first))
    await settle()
    expect(runtime.construct).toHaveBeenCalledTimes(2)
  })

  it('hides the map, keeps the stops, and remembers the choice for later journeys', async () => {
    const rendered = render(view(first))
    await settle()
    click('Hide map')

    expect(map()).toBeNull()
    expect(runtime.remove).toHaveBeenCalledTimes(1)
    expect(stops().length).toBeGreaterThan(1)

    rendered.rerender(view(null))
    rendered.rerender(view(second))
    await settle()
    expect(map()).toBeNull()

    click('Show map')
    await settle()
    expect(map()).toBeTruthy()
    expect(runtime.construct).toHaveBeenCalledTimes(2)
  })

  it('mounts no map and offers no toggle for a journey without coordinates', async () => {
    render(view(unlocated))
    await settle()

    expect(screen.queryByRole('button')).toBeNull()
    expect(stops().length).toBeGreaterThan(1)
    expect(runtime.construct).not.toHaveBeenCalled()
  })

  it.each([
    ['the next journey', (rendered: ReturnType<typeof render>) => rendered.rerender(view(second))],
    ['Hide and Show', () => { click('Hide map'); click('Show map') }],
  ])('keeps the stops when the map chunk fails and tries again after %s', async (_, retry) => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    runtime.chunkFails = true
    const rendered = render(view(first))
    await settle()

    expect(screen.getByRole('status').textContent).toBe(FAILED)
    expect(stops().length).toBeGreaterThan(1)

    // A plain re-render (the clock ticking) does not retry.
    runtime.chunkFails = false
    rendered.rerender(view(first))
    await settle()
    expect(screen.getByRole('status').textContent).toBe(FAILED)

    retry(rendered)
    await settle()
    expect(screen.queryByText(FAILED)).toBeNull()
    expect(runtime.construct).toHaveBeenCalledTimes(1)
  })
})
