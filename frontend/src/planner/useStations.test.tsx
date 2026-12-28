// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { PlannerApiError } from './plannerClient'
import type { StationListResponse } from './types'
import { useStations } from './useStations'

const list = (hash: string): StationListResponse => ({
  snapshot: {
    schedule_hash: hash,
    downloaded_at: '2026-12-01T00:00:00Z',
    calendar_min_date: '2026-12-01',
    calendar_max_date: '2027-12-01',
  },
  stations: [],
})

const failure = (code = 'network_unavailable') => new PlannerApiError(code, 'failed', 0)

const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms))

let visibility: DocumentVisibilityState

const show = (state: DocumentVisibilityState) =>
  act(async () => {
    visibility = state
    document.dispatchEvent(new Event('visibilitychange'))
  })

function setup() {
  const client = { getStations: vi.fn<() => Promise<StationListResponse>>() }
  client.getStations.mockRejectedValue(failure())
  return client
}

beforeEach(() => {
  vi.useFakeTimers()
  visibility = 'visible'
  vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibility)
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('useStations', () => {
  it('shows the list on its own once a late planner answers', async () => {
    const client = setup()
    client.getStations
      .mockRejectedValueOnce(failure())
      .mockRejectedValueOnce(failure())
      .mockResolvedValue(list('a'))
    const { result } = renderHook(() => useStations(client))
    await wait(0)
    expect(result.current).toMatchObject({ list: null, error: 'plannerUnavailable' })

    await wait(2_000 + 4_000)

    expect(result.current).toMatchObject({ list: list('a'), error: null })
    await wait(60_000)
    expect(client.getStations).toHaveBeenCalledTimes(3)
  })

  it('keeps the error while an automatic retry is in flight, and clears it on success', async () => {
    const client = setup()
    let resolve: (value: StationListResponse) => void = () => {}
    const { result } = renderHook(() => useStations(client))
    await wait(0)
    client.getStations.mockImplementation(() => new Promise((done) => { resolve = done }))
    await wait(2_000)

    expect(client.getStations).toHaveBeenCalledTimes(2)
    expect(result.current.error).toBe('plannerUnavailable')

    await act(async () => resolve(list('a')))
    expect(result.current).toMatchObject({ list: list('a'), error: null })
  })

  it.each([
    ['snapshot_unavailable', 'scheduleUnavailable'],
    ['internal_error', 'stationsUnavailable'],
  ])('reports %s as %s', async (code, key) => {
    const client = setup()
    client.getStations.mockRejectedValue(failure(code))
    const { result } = renderHook(() => useStations(client))
    await wait(0)

    expect(result.current.error).toBe(key)
  })

  it('retries after 2, 4, 8, 16, 30 and 30 seconds, then stops', async () => {
    const client = setup()
    renderHook(() => useStations(client))
    await wait(0)

    let calls = 1
    for (const delay of [2_000, 4_000, 8_000, 16_000, 30_000, 30_000]) {
      await wait(delay - 1)
      expect(client.getStations).toHaveBeenCalledTimes(calls)
      await wait(1)
      expect(client.getStations).toHaveBeenCalledTimes(++calls)
    }
    await wait(5 * 60_000)
    expect(client.getStations).toHaveBeenCalledTimes(7)
  })

  it('starts the sequence again on reload', async () => {
    const client = setup()
    const { result } = renderHook(() => useStations(client))
    await wait(2_000)
    expect(client.getStations).toHaveBeenCalledTimes(2)

    await act(async () => result.current.reload())
    expect(client.getStations).toHaveBeenCalledTimes(3)
    await wait(2_000)

    expect(client.getStations).toHaveBeenCalledTimes(4)
  })

  it('does nothing after it is unmounted', async () => {
    const client = setup()
    let resolve: (value: StationListResponse) => void = () => {}
    const { unmount } = renderHook(() => useStations(client))
    await wait(0)
    client.getStations.mockImplementation(() => new Promise((done) => { resolve = done }))
    await wait(2_000)
    unmount()
    resolve(list('late'))
    await wait(11 * 60_000)
    await show('visible')

    expect(client.getStations).toHaveBeenCalledTimes(2)
  })

  it('reloads when the tab is shown again after 10 minutes, keeping the old list meanwhile', async () => {
    const client = setup()
    client.getStations.mockResolvedValueOnce(list('a'))
    const { result } = renderHook(() => useStations(client))
    await wait(0)

    await wait(10 * 60_000 - 1)
    await show('visible')
    expect(client.getStations).toHaveBeenCalledTimes(1)
    await wait(1)
    await show('hidden')
    expect(client.getStations).toHaveBeenCalledTimes(1)
    await show('visible')

    expect(client.getStations).toHaveBeenCalledTimes(2)
    expect(result.current).toMatchObject({ list: list('a'), error: 'plannerUnavailable' })
  })
})
