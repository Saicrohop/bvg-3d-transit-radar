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

  /** Expects one more request after each delay, and none before it. */
  async function expectRetries(client: ReturnType<typeof setup>, delays: number[]) {
    let calls = client.getStations.mock.calls.length
    for (const delay of delays) {
      await wait(delay - 1)
      expect(client.getStations).toHaveBeenCalledTimes(calls)
      await wait(1)
      expect(client.getStations).toHaveBeenCalledTimes(++calls)
    }
  }
  const LISTED_DELAYS = [2_000, 4_000, 8_000, 16_000, 30_000, 30_000]

  it('without a list, retries after 2, 4, 8, 16, 30 and 30 seconds and then every 30 seconds until one loads', async () => {
    const client = setup()
    const { result } = renderHook(() => useStations(client))
    await wait(0)

    await expectRetries(client, [...LISTED_DELAYS, ...Array<number>(20).fill(30_000)])
    expect(result.current).toMatchObject({ list: null, error: 'plannerUnavailable' })

    client.getStations.mockResolvedValue(list('a'))
    await wait(30_000)
    expect(result.current).toMatchObject({ list: list('a'), error: null })
    expect(client.getStations).toHaveBeenCalledTimes(28)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('stops the endless retries when it is unmounted', async () => {
    const client = setup()
    const { unmount } = renderHook(() => useStations(client))
    await wait(3 * 60_000)
    const calls = client.getStations.mock.calls.length
    unmount()

    expect(vi.getTimerCount()).toBe(0)
    await wait(5 * 60_000)
    await show('visible')
    expect(client.getStations).toHaveBeenCalledTimes(calls)
  })

  it('with a list, a failed reload retries after the listed delays and then stops', async () => {
    const client = setup()
    client.getStations.mockResolvedValueOnce(list('a'))
    const { result } = renderHook(() => useStations(client))
    await wait(0)
    await act(async () => result.current.reload())
    expect(client.getStations).toHaveBeenCalledTimes(2)

    await expectRetries(client, LISTED_DELAYS)
    await wait(5 * 60_000)
    expect(client.getStations).toHaveBeenCalledTimes(8)
    expect(result.current.list).toEqual(list('a'))
  })

  it('without a list, retries at once when the tab is shown, keeping the error and a single timer', async () => {
    const client = setup()
    const { result } = renderHook(() => useStations(client))
    const errors: unknown[] = []
    await wait(31_000)
    expect(client.getStations).toHaveBeenCalledTimes(5)

    await show('hidden')
    expect(client.getStations).toHaveBeenCalledTimes(5)
    let reject: (error: Error) => void = () => {}
    client.getStations.mockImplementationOnce(() => new Promise((_, fail) => { reject = fail }))
    await show('visible')
    expect(client.getStations).toHaveBeenCalledTimes(6)
    errors.push(result.current.error)
    // Shown again while that request is running: no second one.
    await show('hidden')
    await show('visible')
    await wait(60_000)
    expect(client.getStations).toHaveBeenCalledTimes(6)
    await act(async () => reject(failure()))
    errors.push(result.current.error)

    expect(errors).toEqual(['plannerUnavailable', 'plannerUnavailable'])
    expect(vi.getTimerCount()).toBe(1)
    await expectRetries(client, [30_000])
  })

  it('leaves a single timer after "Try again" during a scheduled wait', async () => {
    const client = setup()
    const { result } = renderHook(() => useStations(client))
    await wait(2_000 + 4_000 + 1_000)
    expect(client.getStations).toHaveBeenCalledTimes(3)

    await act(async () => result.current.reload())
    expect(client.getStations).toHaveBeenCalledTimes(4)
    expect(vi.getTimerCount()).toBe(1)
    await expectRetries(client, LISTED_DELAYS)
  })

  it('does not start a second request on "Try again" while one is running', async () => {
    const client = setup()
    let resolve: (value: StationListResponse) => void = () => {}
    const { result } = renderHook(() => useStations(client))
    await wait(0)
    client.getStations.mockImplementation(() => new Promise((done) => { resolve = done }))
    await wait(2_000)
    await act(async () => result.current.reload())

    expect(client.getStations).toHaveBeenCalledTimes(2)
    expect(result.current.error).toBeNull()
    await act(async () => resolve(list('a')))
    expect(result.current).toMatchObject({ list: list('a'), error: null })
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
