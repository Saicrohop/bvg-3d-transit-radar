// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

const runtime = vi.hoisted(() => ({
  chunkFails: false, construct: vi.fn(), remove: vi.fn(), setData: vi.fn(), listeners: new Map<string, () => void>(),
}))
vi.mock('maplibre-gl', () => ({ default: {
  Map: class {
    constructor(options: unknown) { runtime.construct(options) }
    on(event: string, callback: () => void) { runtime.listeners.set(event, callback); return this }
    getSource() { return { setData: runtime.setData } }
    addSource() {}
    addLayer() {}
    fitBounds() {}
    jumpTo() {}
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

import { I18nProvider } from '../i18n'
import { DARK_CARTO_STYLE_URL, LIGHT_CARTO_STYLE_URL } from '../map/mapStyle'
import type { JourneyItem } from './journeyFormat'
import { JourneyMapPane } from './JourneyMapPane'
import { locatedJourneyFixture } from './testFixtures'

const FAILED = 'The map could not be loaded. The stops are still listed.'
const journey = locatedJourneyFixture.direct_journeys[0]
const item = (): JourneyItem => ({ kind: 'direct', journey })
const first = item()
const second = item()
const unlocated: JourneyItem = {
  kind: 'direct',
  journey: { ...journey, path_stops: journey.path_stops.map((s) => ({ ...s, lat: null, lon: null })) },
}

const view = (chosen: JourneyItem | null, active = true, keep = false) => (
  <I18nProvider locale="en"><JourneyMapPane item={chosen} active={active} keep={keep} /></I18nProvider>
)
// The lazy import needs real macrotasks to settle.
const settle = () => act(async () => { await vi.dynamicImportSettled() })
const map = () => screen.queryByRole('group', { name: 'Map of the journey' })
const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }))

// Transform the chunk once, so that no test races its first (cold) import.
beforeAll(async () => { await import('../map/JourneyMap') })
beforeEach(() => {
  vi.resetAllMocks()
  runtime.chunkFails = false
  runtime.listeners.clear()
})
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals() })

describe('JourneyMapPane', () => {
  it.each([
    ['without a journey', null],
    ['for a journey without coordinates', unlocated],
  ])('renders nothing %s', async (_, chosen) => {
    const { container } = render(view(chosen))
    await settle()

    expect(container.innerHTML).toBe('')
    expect(runtime.construct).not.toHaveBeenCalled()
  })

  it('keeps the room of the map while its code loads', async () => {
    const { container } = render(view(first))
    expect(container.querySelector('.planner-map')?.childNodes).toHaveLength(0)
    expect(map()).toBeNull()

    await settle()
    expect(container.querySelectorAll('.planner-map')).toHaveLength(1)
    expect(map()).toBeTruthy()
    expect(runtime.construct).toHaveBeenCalledOnce()
  })

  it.each([[false, LIGHT_CARTO_STYLE_URL], [true, DARK_CARTO_STYLE_URL]])(
    'starts the map in the scheme of the system (dark %s)',
    async (dark, url) => {
      vi.stubGlobal('matchMedia', (query: string) => ({
        matches: dark && query === '(prefers-color-scheme: dark)', addEventListener() {}, removeEventListener() {},
      }))
      render(view(first))
      await settle()

      expect(runtime.construct).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ style: url }))
    },
  )

  it('gives another journey to the same map', async () => {
    const rendered = render(view(first))
    await settle()
    act(() => runtime.listeners.get('style.load')?.())

    rendered.rerender(view(second))
    await settle()

    expect(runtime.setData).toHaveBeenCalledOnce()
    expect(runtime.construct).toHaveBeenCalledOnce()
    expect(runtime.remove).not.toHaveBeenCalled()
  })

  it('keeps one map between journeys, without a route in between', async () => {
    const rendered = render(view(null, true, true))
    await settle()
    // Before the first journey there is nothing to show.
    expect(rendered.container.innerHTML).toBe('')

    rendered.rerender(view(first, true, true))
    await settle()
    act(() => runtime.listeners.get('style.load')?.())
    rendered.rerender(view(null, true, true))
    expect(map()).toBeTruthy()
    expect(runtime.setData).toHaveBeenLastCalledWith({ type: 'FeatureCollection', features: [] })
    rendered.rerender(view(second, true, true))

    expect(runtime.setData).toHaveBeenCalledTimes(2)
    expect(runtime.construct).toHaveBeenCalledOnce()
    expect(runtime.remove).not.toHaveBeenCalled()
  })

  it('takes a kept map away for a journey without places, and once it is not to be kept', async () => {
    const rendered = render(view(first, true, true))
    await settle()
    rendered.rerender(view(unlocated, true, true))
    expect(rendered.container.innerHTML).toBe('')

    rendered.rerender(view(first, true, true))
    await settle()
    rendered.rerender(view(null))
    expect(rendered.container.innerHTML).toBe('')
    // Forgotten: a new screen starts without one.
    rendered.rerender(view(null, true, true))
    expect(rendered.container.innerHTML).toBe('')
  })

  it('tries a map whose code did not load again for the next journey, also after none', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const rendered = render(view(first, true, true))
    click('Hide map')
    rendered.rerender(view(null, true, true))
    runtime.chunkFails = true
    click('Show map')
    await settle()
    expect(map()).toBeNull()
    // There are no stops to speak of.
    expect(screen.queryByText(FAILED)).toBeNull()

    runtime.chunkFails = false
    rendered.rerender(view(second, true, true))
    await settle()
    expect(map()).toBeTruthy()
  })

  it('unmounts the map while inactive and mounts it again', async () => {
    const rendered = render(view(first))
    await settle()
    rendered.rerender(view(first, false))
    expect(map()).toBeNull()
    expect(runtime.remove).toHaveBeenCalledOnce()

    rendered.rerender(view(first))
    await settle()
    expect(runtime.construct).toHaveBeenCalledTimes(2)
  })

  it('hides the map and remembers the choice for later journeys', async () => {
    const rendered = render(view(first))
    await settle()
    click('Hide map')
    expect(map()).toBeNull()
    expect(runtime.remove).toHaveBeenCalledOnce()

    rendered.rerender(view(null))
    rendered.rerender(view(second, false))
    rendered.rerender(view(second))
    await settle()
    expect(map()).toBeNull()

    click('Show map')
    await settle()
    expect(map()).toBeTruthy()
    expect(runtime.construct).toHaveBeenCalledTimes(2)
  })

  it.each([
    ['the next journey', (rendered: ReturnType<typeof render>) => rendered.rerender(view(second))],
    ['Hide and Show', () => { click('Hide map'); click('Show map') }],
  ])('says when the map cannot be loaded and tries again after %s', async (_, retry) => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    runtime.chunkFails = true
    const rendered = render(view(first))
    await settle()
    expect(screen.getByRole('status').textContent).toBe(FAILED)

    // A plain re-render (the clock ticking) does not retry.
    runtime.chunkFails = false
    rendered.rerender(view(first))
    await settle()
    expect(screen.getByRole('status').textContent).toBe(FAILED)

    retry(rendered)
    await settle()
    expect(screen.queryByText(FAILED)).toBeNull()
    expect(runtime.construct).toHaveBeenCalledOnce()
  })
})
