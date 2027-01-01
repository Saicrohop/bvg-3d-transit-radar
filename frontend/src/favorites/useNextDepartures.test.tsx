// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react'
import { StrictMode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { timesOf } from '../planner/journeyFormat'
import { PlannerApiError, type PlannerClient } from '../planner/plannerClient'
import { directJourneyFixture } from '../planner/testFixtures'
import type { JourneySearchResponse, Station } from '../planner/types'
import { NO_OPTIONS, type SearchOptions } from '../planner/useJourneySearch'
import type { FavoriteJourney } from './favorites'
import { useNextDepartures } from './useNextDepartures'

// 08:00 in Berlin.
const NOW = new Date('2026-11-03T07:00:00Z')
const at = (time: string) => new Date(`2026-11-03T${time}+01:00`)

const station = (station_id: string): Station => ({ station_id, name: station_id, child_stop_ids: [], lines: [] })
const STATIONS = ['de:a', 'de:b', 'de:c', 'de:d', 'de:e', 'de:f'].map(station)

const journey = (id: number, origin = 'de:a', destination = STATIONS[id].station_id): FavoriteJourney => ({
  id,
  name: `Journey ${id}`,
  origin: { stationId: origin, name: origin },
  destination: { stationId: destination, name: destination },
  lines: [{ agencyId: null, mode: 'u_bahn', shortName: 'U2', directionId: 1, headsign: null }],
  time: '08:00',
  days: [1],
})
const FIVE = [1, 2, 3, 4, 5].map((id) => journey(id))

const answer = (...departures: string[]): JourneySearchResponse => ({
  ...directJourneyFixture,
  direct_journeys: departures.map((departure_time) => ({
    ...directJourneyFixture.direct_journeys[0], trip_id: departure_time, departure_time, arrival_time: '09:00:00',
  })),
})
const NONE = answer()
const FEWER: SearchOptions = { fewerChanges: true, withoutBus: false }
const WITHOUT_BUS: SearchOptions = { fewerChanges: false, withoutBus: true }

type Plan = PlannerClient['planStationJourneys']
type Deferred = { resolve(response: JourneySearchResponse): void; reject(error: unknown): void }
type Props = Parameters<typeof useNextDepartures>[0]

const never = () => new Promise<JourneySearchResponse>(() => {})
const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms))
const settle = () => wait(0)

async function setup(changes: Partial<Props> = {}, plan = vi.fn<Plan>().mockResolvedValue(answer('08:06:00', '08:16:00')), strict = false) {
  let props: Props = {
    client: { planStationJourneys: plan }, journeys: FIVE, stations: STATIONS, options: NO_OPTIONS, enabled: true, now: NOW,
    scheduleHash: directJourneyFixture.snapshot.schedule_hash, reload: () => {}, ...changes,
  }
  const hook = renderHook((next: Props) => useNextDepartures(next), {
    initialProps: props, wrapper: strict ? StrictMode : undefined,
  })
  await settle()
  return {
    plan,
    unmount: hook.unmount,
    update: async (next: Partial<Props>) => {
      props = { ...props, ...next }
      hook.rerender(props)
      await settle()
    },
    /** The clock moves on, and with it the time the screen knows. */
    tick: async (now: Date) => {
      vi.setSystemTime(now)
      props = { ...props, now }
      hook.rerender(props)
      await settle()
    },
    shown: () => [...hook.result.current].map(([id, item]) => [id, timesOf(item).departure_time]),
  }
}

const destinations = (plan: ReturnType<typeof vi.fn<Plan>>) => plan.mock.calls.map(([body]) => body.destination_station_id)

function hide(hidden: boolean) {
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue(hidden ? 'hidden' : 'visible')
  return act(async () => void document.dispatchEvent(new Event('visibilitychange')))
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(NOW)
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('useNextDepartures', () => {
  it('asks for the first four, one after the other, leaving now', async () => {
    const pending: ((response: JourneySearchResponse) => void)[] = []
    const plan = vi.fn<Plan>(() => new Promise((resolve) => pending.push(resolve)))
    const { shown } = await setup({}, plan)

    for (let asked = 1; asked <= 4; asked += 1) {
      expect(plan).toHaveBeenCalledTimes(asked)
      await act(async () => pending[asked - 1](answer('08:06:00')))
      await settle()
    }

    expect(destinations(plan)).toEqual(['de:b', 'de:c', 'de:d', 'de:e'])
    expect(plan.mock.calls[0]).toEqual([
      {
        origin_station_id: 'de:a', destination_station_id: 'de:b',
        service_date: '2026-11-03', departure_after: '08:00:00', direct_limit: 5,
        estimated_transfers: true,
      },
      expect.any(AbortSignal),
    ])
    expect(shown()).toEqual([1, 2, 3, 4].map((id) => [id, '08:06:00']))
  })

  it('does not send a request twice when mounted twice by StrictMode', async () => {
    const { plan } = await setup({}, vi.fn<Plan>(never), true)

    expect(plan).toHaveBeenCalledOnce()
    expect(plan.mock.calls[0][1]?.aborted).toBe(false)
  })

  it.each([
    ['is not enabled', async (update: (next: Partial<Props>) => Promise<void>, on: boolean) => update({ enabled: on })],
    ['the page is hidden', async (_: unknown, on: boolean) => { await hide(!on); await settle() }],
  ])('aborts while it %s, and then asks only for what is missing', async (_, turn) => {
    const plan = vi.fn<Plan>().mockResolvedValueOnce(answer('08:06:00')).mockImplementation(never)
    const { update, shown } = await setup({}, plan)
    expect(plan).toHaveBeenCalledTimes(2)

    await turn(update, false)
    expect(plan.mock.calls[1][1]?.aborted).toBe(true)
    await wait(10_000)
    expect(plan).toHaveBeenCalledTimes(2)
    expect(shown()).toEqual([[1, '08:06:00']])

    plan.mockResolvedValue(answer('08:07:00'))
    await turn(update, true)

    expect(destinations(plan)).toEqual(['de:b', 'de:c', 'de:c', 'de:d', 'de:e'])
  })

  it('sends nothing while it is not enabled from the start', async () => {
    const { plan } = await setup({ enabled: false })

    expect(plan).not.toHaveBeenCalled()
  })

  it('gives up for good after a request of more than 5 seconds', async () => {
    const plan = vi.fn<Plan>(never)
    const { update, tick, shown } = await setup({}, plan)

    await wait(4_999)
    expect(plan.mock.calls[0][1]?.aborted).toBe(false)
    await wait(1)
    expect(plan.mock.calls[0][1]?.aborted).toBe(true)

    await update({ enabled: false })
    await update({ enabled: true })
    await tick(at('08:30:00'))

    expect(plan).toHaveBeenCalledOnce()
    expect(shown()).toEqual([])
  })

  it.each([
    ['only pauses for 5 minutes after a request sent within 30 s of coming back', 29_999, 2],
    ['gives up for good after a request sent 30 s after coming back', 30_000, 1],
  ])('%s is too slow', async (_, sentAfter, sent) => {
    const plan = vi.fn<Plan>(never)
    const { update, tick } = await setup({ journeys: [FIVE[0]], enabled: false }, plan)
    await update({ enabled: true })
    await update({ enabled: false })
    plan.mockClear()
    // Back, with the journey's station known only later: the request is sent then.
    await update({ enabled: true, stations: null })
    await wait(sentAfter)
    await update({ stations: STATIONS })
    await wait(5_000)
    expect(plan.mock.calls[0][1]?.aborted).toBe(true)

    await tick(new Date(Date.now() + 5 * 60_000 - 1))
    expect(plan).toHaveBeenCalledOnce()
    await tick(new Date(Date.now() + 1))

    expect(plan).toHaveBeenCalledTimes(sent)
  })

  it('only pauses after a slow request sent right after the page is visible again', async () => {
    const plan = vi.fn<Plan>(never)
    const { tick } = await setup({ journeys: [FIVE[0]] }, plan)
    await hide(true)
    expect(plan.mock.calls[0][1]?.aborted).toBe(true)
    await hide(false)
    await wait(5_000)
    expect(plan.mock.calls[1][1]?.aborted).toBe(true)

    await tick(new Date(Date.now() + 5 * 60_000))

    expect(plan).toHaveBeenCalledTimes(3)
  })

  it('gives up for good after a slow request when it was enabled for the first time only later', async () => {
    const plan = vi.fn<Plan>(never)
    const { update, tick } = await setup({ enabled: false }, plan)

    await update({ enabled: true })
    await wait(5_000)
    await tick(at('08:30:00'))

    expect(plan).toHaveBeenCalledOnce()
  })

  it.each([
    ['answer', (old: Deferred) => old.resolve(answer('08:06:00'))],
    ['failure', (old: Deferred) => old.reject(new PlannerApiError('network_unavailable', 'no', 0))],
  ])('ignores the late %s of an aborted request and keeps to one at a time', async (_, settleOld) => {
    const pending: Deferred[] = []
    const plan = vi.fn<Plan>(() => new Promise((resolve, reject) => pending.push({ resolve, reject })))
    const { update, tick, shown } = await setup({ journeys: FIVE.slice(0, 2) }, plan)

    await update({ journeys: [journey(1, 'de:a', 'de:f'), FIVE[1]] })
    expect(destinations(plan)).toEqual(['de:b', 'de:f'])
    expect(plan.mock.calls[0][1]?.aborted).toBe(true)
    await act(async () => settleOld(pending[0]))
    await tick(at('08:01:00'))

    expect(plan).toHaveBeenCalledTimes(2)
    expect(plan.mock.calls[1][1]?.aborted).toBe(false)
    expect(shown()).toEqual([])
    await act(async () => pending[1].resolve(answer('08:20:00')))
    await settle()
    expect(shown()).toEqual([[1, '08:20:00']])
    expect(destinations(plan)).toEqual(['de:b', 'de:f', 'de:c'])
  })

  it('goes on after a failure, and asks for the failed one only 5 minutes later', async () => {
    const plan = vi.fn<Plan>()
      .mockRejectedValueOnce(new PlannerApiError('internal_error', 'x', 500))
      .mockResolvedValue(answer('08:40:00'))
    const { tick, shown } = await setup({}, plan)

    expect(plan).toHaveBeenCalledTimes(4)
    expect(shown().map(([id]) => id)).toEqual([2, 3, 4])
    await tick(at('08:04:59'))
    expect(plan).toHaveBeenCalledTimes(4)
    await tick(at('08:05:00'))

    expect(destinations(plan).slice(4)).toEqual(['de:b'])
  })

  it('stops the round when the planner cannot be reached', async () => {
    const plan = vi.fn<Plan>().mockRejectedValueOnce(new PlannerApiError('network_unavailable', 'no', 0))
      .mockResolvedValue(answer('08:40:00'))
    const { tick, update } = await setup({}, plan)

    await update({ enabled: false })
    await update({ enabled: true })
    await tick(at('08:04:59'))
    expect(plan).toHaveBeenCalledOnce()

    await tick(at('08:05:00'))

    expect(plan).toHaveBeenCalledTimes(5)
  })

  it('shows the next departure of the same answer, and asks again only after the last', async () => {
    const plan = vi.fn<Plan>().mockResolvedValue(answer('08:06:00', '08:16:00'))
    const { tick, shown } = await setup({ journeys: [FIVE[0]] }, plan)

    await tick(at('08:07:00'))
    expect(shown()).toEqual([[1, '08:16:00']])
    expect(plan).toHaveBeenCalledOnce()

    plan.mockResolvedValue(answer('08:26:00'))
    await tick(at('08:17:00'))

    expect(plan).toHaveBeenCalledTimes(2)
    expect(plan.mock.calls[1][0]).toMatchObject({ departure_after: '08:17:00' })
    expect(shown()).toEqual([[1, '08:26:00']])
  })

  it.each([
    ['without a journey', NONE],
    ['with only departed ones', answer('07:00:00')],
  ])('does not repeat an answer %s before 5 minutes', async (_, response) => {
    const plan = vi.fn<Plan>().mockResolvedValue(response)
    const { tick } = await setup({ journeys: [FIVE[0]] }, plan)

    await tick(at('08:04:59'))
    expect(plan).toHaveBeenCalledOnce()
    await tick(at('08:05:00'))

    expect(plan).toHaveBeenCalledTimes(2)
  })

  it('does not stop a running request when the clock ticks or an earlier one runs out', async () => {
    const plan = vi.fn<Plan>().mockResolvedValueOnce(answer('08:00:00')).mockImplementation(never)
    const { tick } = await setup({}, plan)

    await tick(at('08:01:00'))
    await tick(at('08:01:00'))

    expect(plan).toHaveBeenCalledTimes(2)
    expect(plan.mock.calls[1][1]?.aborted).toBe(false)
  })

  it('skips a journey whose station is missing, and waits for the station list', async () => {
    const { plan, update } = await setup({ journeys: [journey(1, 'de:gone'), journey(2)], stations: null })
    expect(plan).not.toHaveBeenCalled()

    await update({ stations: STATIONS })

    expect(destinations(plan)).toEqual(['de:c'])
  })

  it('asks for a journey again when its stations change, not its name or days', async () => {
    const { plan, update, shown } = await setup({ journeys: [FIVE[0]] })

    await update({ journeys: [{ ...FIVE[0], name: 'Office', days: [2] }] })
    expect(plan).toHaveBeenCalledOnce()
    plan.mockImplementation(never)
    await update({ journeys: [journey(1, 'de:a', 'de:f')] })

    expect(destinations(plan)).toEqual(['de:b', 'de:f'])
    // The old answer is for other stations.
    expect(shown()).toEqual([])
  })

  it('asks again with the options when they change, and keeps nothing found without them', async () => {
    const { plan, update, shown } = await setup({ journeys: [FIVE[0]] })
    expect(shown()).toEqual([[1, '08:06:00']])
    const pending: ((response: JourneySearchResponse) => void)[] = []
    plan.mockImplementation(() => new Promise((resolve) => pending.push(resolve)))

    await update({ options: WITHOUT_BUS })
    expect(shown()).toEqual([])
    await wait(500)
    expect(plan.mock.lastCall![0]).toEqual({
      origin_station_id: 'de:a', destination_station_id: 'de:b',
      service_date: '2026-11-03', departure_after: '08:00:00', direct_limit: 5, without_bus: true,
      estimated_transfers: true,
    })
    expect(shown()).toEqual([])

    // Once more while that one is running: its answer is for the other options.
    await update({ options: FEWER })
    expect(plan.mock.calls[1][1]?.aborted).toBe(true)
    await wait(500)
    expect(plan.mock.lastCall![0]).toMatchObject({ fewer_changes: true })
    expect(plan.mock.lastCall![0]).not.toHaveProperty('without_bus')
    await act(async () => pending[0](answer('08:09:00')))
    expect(shown()).toEqual([])
    await act(async () => pending[1](answer('08:12:00')))

    expect(shown()).toEqual([[1, '08:12:00']])
    expect(plan).toHaveBeenCalledTimes(3)
  })

  it('sends one request for quick changes of the options, half a second after the last one', async () => {
    const { plan, update } = await setup({ journeys: [FIVE[0]] })
    plan.mockClear()

    await update({ options: FEWER })
    await wait(400)
    await update({ options: { fewerChanges: true, withoutBus: true } })
    await wait(499)
    expect(plan).not.toHaveBeenCalled()
    await wait(1)

    expect(plan).toHaveBeenCalledOnce()
    expect(plan.mock.calls[0][0]).toMatchObject({ fewer_changes: true, without_bus: true })
  })

  it('shows the answer again at once when an option is switched on and off', async () => {
    const { plan, update, shown } = await setup({ journeys: [FIVE[0]] })
    await update({ options: FEWER })
    expect(shown()).toEqual([])

    await update({ options: NO_OPTIONS })

    expect(shown()).toEqual([[1, '08:06:00']])
    await wait(10_000)
    expect(plan).toHaveBeenCalledOnce()
  })

  it('asks again once when the switches on and off stopped the request', async () => {
    const plan = vi.fn<Plan>().mockImplementationOnce(never).mockResolvedValue(answer('08:06:00'))
    const { update, shown } = await setup({ journeys: [FIVE[0]] }, plan)
    for (const options of [FEWER, NO_OPTIONS, FEWER, NO_OPTIONS]) await update({ options })
    expect(plan.mock.calls[0][1]?.aborted).toBe(true)
    await wait(499)
    expect(plan).toHaveBeenCalledOnce()
    await wait(1)

    expect(plan).toHaveBeenCalledTimes(2)
    expect(plan.mock.calls[1][0]).not.toHaveProperty('fewer_changes')
    expect(shown()).toEqual([[1, '08:06:00']])
  })

  it('only pauses after a slow request behind one that a change of the options stopped', async () => {
    const plan = vi.fn<Plan>(never)
    const { update, tick, shown } = await setup({ journeys: [FIVE[0]] }, plan)
    await update({ options: FEWER })
    await wait(500)
    await wait(5_000)
    expect(plan.mock.calls.map(([, signal]) => signal?.aborted)).toEqual([true, true])

    plan.mockResolvedValue(answer('08:26:00'))
    await tick(new Date(Date.now() + 5 * 60_000 - 1))
    expect(plan).toHaveBeenCalledTimes(2)
    await tick(new Date(Date.now() + 1))

    expect(plan).toHaveBeenCalledTimes(3)
    expect(shown()).toEqual([[1, '08:26:00']])
  })

  it.each<[string, Partial<Props>]>([
    ['another station of the saved journey', { journeys: [journey(1, 'de:a', 'de:f')] }],
    ['its deletion', { journeys: [FIVE[1]] }],
  ])('only pauses after a slow request behind one that was stopped by %s', async (_, change) => {
    const plan = vi.fn<Plan>(never)
    const { update, tick } = await setup({ journeys: [FIVE[0]] }, plan)
    await update(change)
    await wait(5_000)
    expect(plan.mock.calls.map(([, signal]) => signal?.aborted)).toEqual([true, true])

    await tick(new Date(Date.now() + 5 * 60_000 - 1))
    expect(plan).toHaveBeenCalledTimes(2)
    await tick(new Date(Date.now() + 1))

    expect(plan).toHaveBeenCalledTimes(3)
  })

  it('gives up for good after a slow request when an edited journey stopped none', async () => {
    const plan = vi.fn<Plan>().mockResolvedValueOnce(answer('08:06:00')).mockImplementation(never)
    const { update, tick } = await setup({ journeys: [FIVE[0]] }, plan)
    await update({ journeys: [journey(1, 'de:a', 'de:f')] })
    await wait(5_000)
    expect(plan.mock.calls[1][1]?.aborted).toBe(true)

    await tick(at('08:30:00'))

    expect(plan).toHaveBeenCalledTimes(2)
  })

  it('gives up for good after a slow request when the change of the options stopped none', async () => {
    const plan = vi.fn<Plan>().mockResolvedValueOnce(answer('08:06:00')).mockImplementation(never)
    const { update, tick } = await setup({ journeys: [FIVE[0]] }, plan)
    await update({ options: FEWER })
    await wait(500)
    await wait(5_000)
    expect(plan.mock.calls[1][1]?.aborted).toBe(true)

    await tick(at('08:30:00'))

    expect(plan).toHaveBeenCalledTimes(2)
  })

  it.each<[string, (rendered: Awaited<ReturnType<typeof setup>>) => unknown]>([
    ['it is not enabled any more', ({ update }) => update({ enabled: false })],
    ['the page is hidden', () => hide(true)],
    ['it is unmounted', ({ unmount }) => unmount()],
  ])('sends nothing after a change of the options when %s', async (_, leave) => {
    const rendered = await setup({ journeys: [FIVE[0]] })
    await rendered.update({ options: FEWER })
    await wait(400)

    await leave(rendered)
    await wait(10_000)

    expect(rendered.plan).toHaveBeenCalledOnce()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('does not ask again for the same options in another object', async () => {
    const { plan, update } = await setup({ journeys: [FIVE[0]] })

    await update({ options: { ...NO_OPTIONS } })

    expect(plan).toHaveBeenCalledOnce()
  })

  it('marks days from the day on the clock, also when another service day was sent', async () => {
    // 00:10 on the night with 25 hours, which belongs to the service day before.
    const now = new Date('2026-10-24T22:10:00Z')
    vi.setSystemTime(now)
    const plan = vi.fn<Plan>().mockResolvedValue({
      ...directJourneyFixture,
      direct_journeys: [{
        ...directJourneyFixture.direct_journeys[0],
        service_date: '2026-10-24', departure_time: '24:20:00', arrival_time: '24:36:00',
      }],
    })
    const { result } = renderHook(() => useNextDepartures({
      client: { planStationJourneys: plan }, journeys: [FIVE[0]], stations: STATIONS, options: NO_OPTIONS,
      scheduleHash: directJourneyFixture.snapshot.schedule_hash, reload: () => {}, enabled: true, now,
    }))
    await settle()

    expect(plan.mock.calls[0][0]).toMatchObject({ service_date: '2026-10-24', departure_after: '24:10:00' })
    expect(result.current.get(1)).toMatchObject({ searchedServiceDate: '2026-10-25' })
  })

  it('aborts and drops a deleted journey', async () => {
    const plan = vi.fn<Plan>().mockResolvedValueOnce(answer('08:06:00')).mockImplementation(never)
    const { update, shown } = await setup({ journeys: FIVE.slice(0, 2) }, plan)

    await update({ journeys: [] })

    expect(plan.mock.calls[1][1]?.aborted).toBe(true)
    expect(shown()).toEqual([])
  })

  it('aborts the running request when it is unmounted', async () => {
    const { plan, unmount } = await setup({}, vi.fn<Plan>(never))

    unmount()

    expect(plan.mock.calls[0][1]?.aborted).toBe(true)
  })
})

describe('useNextDepartures: a new schedule', () => {
  const from = (schedule_hash: string): JourneySearchResponse => ({
    ...answer('08:06:00'), snapshot: { ...directJourneyFixture.snapshot, schedule_hash },
  })

  it('reloads the station list once for each other schedule that answers', async () => {
    const reload = vi.fn()
    const plan = vi.fn<Plan>()
      .mockResolvedValueOnce(from('new')).mockResolvedValueOnce(from('new'))
      .mockResolvedValueOnce(from('newer')).mockResolvedValueOnce(from('newer'))
    await setup({ reload }, plan)

    expect(plan).toHaveBeenCalledTimes(4)
    expect(reload).toHaveBeenCalledTimes(2)
  })

  it('leaves the list alone while the schedules agree', async () => {
    const reload = vi.fn()
    await setup({ reload })

    expect(reload).not.toHaveBeenCalled()
  })
})
