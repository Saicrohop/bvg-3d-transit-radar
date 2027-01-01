// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { addJourney, EMPTY_FAVORITES, FAVORITES_KEY, type JourneyDraft } from './favorites'
import { useFavorites } from './useFavorites'

const draft: JourneyDraft = {
  name: 'Casa → Trabalho',
  origin: { stationId: 'a', name: 'A' },
  destination: { stationId: 'b', name: 'B' },
  lines: [{ agencyId: null, mode: 'u_bahn', shortName: 'U2', directionId: null, headsign: null }],
  time: '08:00',
  days: [1],
}

/** What another tab does: writes to the same storage, without telling this one. */
const writeElsewhere = (name: string) =>
  localStorage.setItem(FAVORITES_KEY, JSON.stringify(addJourney(EMPTY_FAVORITES, { ...draft, name })))

const storageEvent = (key: string | null) =>
  act(() => {
    window.dispatchEvent(new StorageEvent('storage', { key }))
  })

const names = (favorites: { journeys: { name: string }[] }) => favorites.journeys.map((j) => j.name)

// Node has its own `localStorage` global, which hides the one of jsdom.
function memoryStorage() {
  const items = new Map<string, string>()
  return {
    getItem: vi.fn((key: string) => items.get(key) ?? null),
    setItem: vi.fn((key: string, value: string) => void items.set(key, value)),
    clear: () => items.clear(),
  }
}

let storage: ReturnType<typeof memoryStorage>

beforeEach(() => {
  storage = memoryStorage()
  vi.stubGlobal('localStorage', storage)
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('useFavorites', () => {
  it('starts with what is stored', () => {
    writeElsewhere('Stored')
    const { result } = renderHook(() => useFavorites())
    expect(names(result.current.favorites)).toEqual(['Stored'])
  })

  it('saves a change and keeps the same update function', () => {
    const { result } = renderHook(() => useFavorites())
    const { update } = result.current
    let saved = false
    act(() => {
      saved = update((current) => addJourney(current, draft))
    })
    expect(saved).toBe(true)
    expect(names(result.current.favorites)).toEqual([draft.name])
    expect(localStorage.getItem(FAVORITES_KEY)).toBe(JSON.stringify(result.current.favorites))
    expect(result.current.update).toBe(update)
  })

  it('does not erase what another tab saved', () => {
    const { result } = renderHook(() => useFavorites())
    writeElsewhere('Other tab')
    act(() => {
      result.current.update((current) => addJourney(current, draft))
    })
    expect(names(result.current.favorites)).toEqual(['Other tab', draft.name])
  })

  it('follows a change made in another tab', () => {
    const { result } = renderHook(() => useFavorites())
    writeElsewhere('Other tab')
    storageEvent('berlin-pulse-locale')
    expect(names(result.current.favorites)).toEqual([])
    storageEvent(FAVORITES_KEY)
    expect(names(result.current.favorites)).toEqual(['Other tab'])
    localStorage.clear()
    storageEvent(null)
    expect(result.current.favorites).toEqual(EMPTY_FAVORITES)
  })

  it('reports a failed save and keeps what it had', () => {
    writeElsewhere('Stored')
    const { result } = renderHook(() => useFavorites())
    const before = result.current.favorites
    storage.setItem.mockImplementation(() => {
      throw new Error('full')
    })
    let saved = true
    act(() => {
      saved = result.current.update((current) => addJourney(current, draft))
    })
    expect(saved).toBe(false)
    expect(result.current.favorites).toBe(before)
  })

  it('lets an error of the change function through, without calling it a failed save', () => {
    const { result } = renderHook(() => useFavorites())
    const broken = () => {
      throw new TypeError('bug in the change')
    }

    expect(() => result.current.update(broken)).toThrow('bug in the change')
    expect(storage.setItem).not.toHaveBeenCalled()
  })

  it('is empty, and saves nothing, when storage cannot be read', () => {
    storage.getItem.mockImplementation(() => {
      throw new Error('blocked')
    })
    const { result } = renderHook(() => useFavorites())
    expect(result.current.favorites).toEqual(EMPTY_FAVORITES)
    let saved = true
    act(() => {
      saved = result.current.update((current) => addJourney(current, draft))
    })
    expect(saved).toBe(false)
    expect(storage.setItem).not.toHaveBeenCalled()
  })
})
