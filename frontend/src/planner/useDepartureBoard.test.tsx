// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react'
import { StrictMode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { DepartureChoice } from './departureText'
import { PlannerApiError, type PlannerClient } from './plannerClient'
import { boardFixture, boardRowFixture } from './testFixtures'
import type { DepartureBoardResponse, Station } from './types'
import { useDepartureBoard } from './useDepartureBoard'

// 08:00 in Berlin.
const NOW = new Date('2026-11-03T07:00:00Z')
const at = (time: string) => new Date(`2026-11-03T${time}+01:00`)

const station = (station_id: string): Station => ({ station_id, name: station_id, child_stop_ids: [], lines: [] })
const [A, B] = [station('de:a'), station('de:b')]
const leave = (time: string, serviceDate = '2026-11-03'): DepartureChoice => ({ kind: 'at', serviceDate, time })

const HASH = boardFixture.snapshot.schedule_hash
const board = (...times: string[]): DepartureBoardResponse => ({
  ...boardFixture,
  rows: times.map((departure_time) => ({
    ...boardRowFixture, headsign: departure_time,
    departures: [{ service_date: '2026-11-03', departure_time, trip_id: departure_time }],
  })),
})
const NONE = board()
const from = (schedule_hash: string, answer = board('08:02:00')): DepartureBoardResponse => (
  { ...answer, snapshot: { ...answer.snapshot, schedule_hash } }
)
const failure = (code = 'network_unavailable', status = 0) => new PlannerApiError(code, 'no', status)

type Ask = PlannerClient['getDepartures']
type Props = Parameters<typeof useDepartureBoard>[0]

function deferred() {
  let resolve!: (value: DepartureBoardResponse) => void
  let reject!: (error: unknown) => void
  const promise = new Promise<DepartureBoardResponse>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms))
const settle = () => wait(0)

async function setup(ask: ReturnType<typeof vi.fn<Ask>>, changes: Partial<Props> = {}, strict = false) {
  const reload = vi.fn()
  let props: Props = {
    client: { getDepartures: ask }, station: A, departure: { kind: 'now' }, active: true, now: new Date(),
    reload, scheduleHash: HASH, ...changes,
  }
  const hook = renderHook((next: Props) => useDepartureBoard(next), {
    initialProps: props, wrapper: strict ? StrictMode : undefined,
  })
  await settle()
  const update = async (next: Partial<Props>) => {
    props = { ...props, ...next }
    hook.rerender(props)
    await settle()
  }
  return {
    reload,
    update,
    unmount: hook.unmount,
    current: () => hook.result.current,
    retry: () => act(async () => hook.result.current.retry()),
    /** The clock moves without any timer running, as in a sleep, and then the screen learns the time. */
    wakeAt: async (now: Date) => {
      vi.setSystemTime(now)
      await update({ now })
    },
  }
}

function hide(hidden: boolean) {
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue(hidden ? 'hidden' : 'visible')
  return act(async () => void document.dispatchEvent(new Event('visibilitychange')))
}

const bodies = (ask: ReturnType<typeof vi.fn<Ask>>) => ask.mock.calls.map(([body]) => body)
const signalOf = (ask: ReturnType<typeof vi.fn<Ask>>, call: number) => ask.mock.calls[call][1]!

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(NOW)
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('asking for a board', () => {
  it('asks once and gives the answer', async () => {
    const slow = deferred()
    const ask = vi.fn<Ask>(() => slow.promise)
    const { current, reload } = await setup(ask)

    expect(ask).toHaveBeenCalledExactlyOnceWith(
      { station_id: 'de:a', service_date: '2026-11-03', departure_after: '08:00:00' }, expect.any(AbortSignal),
    )
    expect(current()).toMatchObject({ board: null, loading: true, error: null })

    const answer = board('08:02:00')
    await act(async () => slow.resolve(answer))

    expect(current()).toMatchObject({ board: answer, loading: false, error: null })
    expect(reload).not.toHaveBeenCalled()
  })

  it.each([
    ['2026-11-03T07:07:42Z', '2026-11-03', '08:07:00'],
    // The nights the clock changes; the last two in October are both 02:30 on the clock.
    ['2026-10-24T22:10:00Z', '2026-10-24', '24:10:00'],
    ['2026-10-25T00:30:00Z', '2026-10-25', '01:30:00'],
    ['2026-10-25T01:30:00Z', '2026-10-25', '02:30:00'],
    ['2027-03-28T00:30:00Z', '2027-03-28', '02:30:00'],
    ['2027-03-28T01:30:00Z', '2027-03-28', '03:30:00'],
  ])('resolves "now" at %s when it asks, not from what the screen knows', async (now, service_date, departure_after) => {
    vi.setSystemTime(new Date(now))
    const ask = vi.fn<Ask>().mockResolvedValue(NONE)
    await setup(ask, { now: new Date(Date.parse(now) - 60_000) })

    expect(bodies(ask)).toEqual([{ station_id: 'de:a', service_date, departure_after }])
  })

  it('sends a chosen time as time of a service day', async () => {
    const ask = vi.fn<Ask>().mockResolvedValue(NONE)
    await setup(ask, { departure: leave('00:30', '2026-10-25') })

    expect(bodies(ask)).toEqual([{ station_id: 'de:a', service_date: '2026-10-24', departure_after: '24:30:00' }])
  })

  it('does not send a request twice when mounted twice by StrictMode, and still refreshes', async () => {
    const ask = vi.fn<Ask>().mockResolvedValueOnce(board('08:02:00')).mockResolvedValue(board('08:12:00'))
    const { current } = await setup(ask, {}, true)

    expect(ask).toHaveBeenCalledOnce()
    expect(signalOf(ask, 0).aborted).toBe(false)

    await wait(180_000)
    expect(ask).toHaveBeenCalledTimes(2)
    expect(current().board).toEqual(board('08:12:00'))
  })

  it('aborts the request when it is unmounted, and asks for nothing more', async () => {
    const ask = vi.fn<Ask>(() => new Promise(() => {}))
    const { unmount } = await setup(ask)

    unmount()
    expect(signalOf(ask, 0).aborted).toBe(true)
    await wait(3_600_000)
    expect(ask).toHaveBeenCalledOnce()
  })
})

describe('another station or time', () => {
  it('asks for another station at once and ignores the older answer', async () => {
    const [first, second] = [deferred(), deferred()]
    const ask = vi.fn<Ask>().mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise)
    const { update, current } = await setup(ask)

    await update({ station: B })
    expect(bodies(ask).map((body) => body.station_id)).toEqual(['de:a', 'de:b'])
    expect(signalOf(ask, 0).aborted).toBe(true)

    await act(async () => second.resolve(board('08:12:00')))
    await act(async () => first.resolve(board('08:02:00')))
    expect(current()).toMatchObject({ board: board('08:12:00'), loading: false, error: null })
  })

  it('ignores the first answer of a station that is chosen again after another', async () => {
    const [first, second, again] = [deferred(), deferred(), deferred()]
    const ask = vi.fn<Ask>().mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise)
      .mockReturnValueOnce(again.promise)
    const { update, current, reload } = await setup(ask)
    await update({ station: B })
    await update({ station: A })
    expect(bodies(ask).map((body) => body.station_id)).toEqual(['de:a', 'de:b', 'de:a'])
    expect([0, 1, 2].map((call) => signalOf(ask, call).aborted)).toEqual([true, true, false])

    await act(async () => first.resolve(from('ffffffff')))
    expect(current()).toMatchObject({ board: null, loading: true, error: null })
    expect(reload).not.toHaveBeenCalled()

    await act(async () => again.resolve(board('08:12:00')))
    await act(async () => second.resolve(board('08:20:00')))
    expect(current()).toMatchObject({ board: board('08:12:00'), loading: false, error: null })
  })

  it('never gives the board of the station before', async () => {
    const seen: (DepartureBoardResponse | null)[] = []
    const ask = vi.fn<Ask>().mockResolvedValueOnce(board('08:02:00')).mockImplementation(() => new Promise(() => {}))
    const props = {
      client: { getDepartures: ask }, departure: { kind: 'now' } as DepartureChoice, active: true, now: NOW,
      reload: vi.fn(), scheduleHash: HASH,
    }
    const { rerender, result } = renderHook(({ at: place }: { at: Station }) => {
      const state = useDepartureBoard({ ...props, station: place })
      if (place === B) seen.push(state.board)
      return state
    }, { initialProps: { at: A } })
    await settle()
    expect(result.current.board).not.toBeNull()

    rerender({ at: B })

    expect(result.current).toMatchObject({ board: null, loading: true })
    // The render that finds the change is thrown away by React.
    expect(seen.slice(1).every((one) => one === null)).toBe(true)
  })

  it('waits half a second after the last change of the time', async () => {
    const ask = vi.fn<Ask>().mockResolvedValue(board('08:02:00'))
    const { update, current } = await setup(ask)

    await update({ departure: leave('09:00') })
    expect(current()).toMatchObject({ board: null, loading: true })
    await wait(499)
    await update({ departure: leave('10:00') })
    await wait(499)
    expect(ask).toHaveBeenCalledOnce()
    await wait(1)

    expect(bodies(ask).slice(1).map((body) => body.departure_after)).toEqual(['10:00:00'])
    expect(current()).toMatchObject({ board: board('08:02:00'), loading: false })
  })

  it('waits as well for "now" again, and asks for the moment after the wait', async () => {
    const ask = vi.fn<Ask>().mockResolvedValue(NONE)
    const { update } = await setup(ask, { departure: leave('09:00') })

    vi.setSystemTime(new Date(at('08:03:00').getTime() - 200))
    await update({ departure: { kind: 'now' } })
    await wait(500)

    expect(bodies(ask).slice(1).map((body) => body.departure_after)).toEqual(['08:03:00'])
  })

  it('stops the request of the time before at once, and drops an error of it', async () => {
    const slow = deferred()
    const ask = vi.fn<Ask>().mockReturnValueOnce(slow.promise).mockResolvedValue(NONE)
    const { update, current } = await setup(ask)

    await update({ departure: leave('09:00') })
    expect(signalOf(ask, 0).aborted).toBe(true)
    await act(async () => slow.reject(failure()))

    expect(current()).toMatchObject({ loading: true, error: null })
  })

  it.each([
    ['answer', (slow: ReturnType<typeof deferred>) => slow.resolve(from('ffffffff'))],
    ['failure', (slow: ReturnType<typeof deferred>) => slow.reject(failure('stop_not_found', 404))],
  ])('ignores a late %s also when the time is the same again', async (_, end) => {
    const slow = deferred()
    const ask = vi.fn<Ask>().mockReturnValueOnce(slow.promise).mockResolvedValue(board('08:12:00'))
    const { update, current, reload } = await setup(ask)
    await update({ departure: leave('09:00') })
    await update({ departure: { kind: 'now' } })

    await act(async () => end(slow))
    expect(current()).toMatchObject({ board: null, loading: true, error: null })
    expect(reload).not.toHaveBeenCalled()

    await wait(500)
    expect(ask).toHaveBeenCalledTimes(2)
    expect(current().board).toEqual(board('08:12:00'))
  })

  it('does not send a request early when tried again during the wait', async () => {
    const ask = vi.fn<Ask>().mockResolvedValue(NONE)
    const { update, retry } = await setup(ask)
    await update({ departure: leave('09:00') })

    await retry()
    expect(ask).toHaveBeenCalledOnce()
    await wait(500)
    expect(ask).toHaveBeenCalledTimes(2)
  })

  it('does not wait for another station that comes with another time', async () => {
    const ask = vi.fn<Ask>().mockResolvedValue(NONE)
    const { update } = await setup(ask)
    await update({ departure: leave('09:00') })

    await update({ station: B })
    expect(bodies(ask).slice(1)).toEqual([
      { station_id: 'de:b', service_date: '2026-11-03', departure_after: '09:00:00' },
    ])
    await wait(1_000)
    expect(ask).toHaveBeenCalledTimes(2)
  })

  it('does not ask again for the same station and time in other objects', async () => {
    const ask = vi.fn<Ask>().mockResolvedValue(board('08:02:00'))
    const { update, current } = await setup(ask, { departure: leave('09:00') })

    await update({ station: { ...A }, departure: leave('09:00'), client: { getDepartures: ask }, reload: vi.fn() })
    await wait(1_000)

    expect(ask).toHaveBeenCalledOnce()
    expect(current().board).not.toBeNull()
  })
})

describe('refreshing "now"', () => {
  it('asks again when the first departure has left, without a tick of the screen', async () => {
    const next = deferred()
    const ask = vi.fn<Ask>().mockResolvedValueOnce(board('08:12:00', '08:02:00')).mockReturnValueOnce(next.promise)
    const { current } = await setup(ask)

    // Through its whole minute it is still shown as leaving now.
    await wait(179_999)
    expect(ask).toHaveBeenCalledOnce()
    await wait(1)
    expect(bodies(ask).map((body) => body.departure_after)).toEqual(['08:00:00', '08:03:00'])
    // The person is not told; the board stays.
    expect(current()).toMatchObject({ board: board('08:12:00', '08:02:00'), loading: false, error: null })

    await act(async () => next.resolve(board('08:12:00')))
    expect(current().board).toEqual(board('08:12:00'))
  })

  it('asks at most once in 60 seconds, however often the screen ticks', async () => {
    const minutes = Array.from({ length: 30 }, (_, i) => `08:${String(i).padStart(2, '0')}:00`)
    const sent: number[] = []
    const ask = vi.fn<Ask>(async () => {
      sent.push(Date.now())
      return board(...minutes.filter((time) => at(time).getTime() >= Date.now() - 59_999))
    })
    vi.setSystemTime(at('08:00:40'))
    const { update } = await setup(ask)

    for (let second = 0; second < 240; second += 1) {
      await wait(1_000)
      await update({ now: new Date() })
    }

    // The departure of 08:00 has left after 20 seconds.
    expect(sent.map((time) => (time - sent[0]) / 1_000)).toEqual([0, 60, 120, 180, 240])
  })

  it('sends no second request while one runs', async () => {
    const slow = deferred()
    const ask = vi.fn<Ask>().mockResolvedValueOnce(board('08:02:00')).mockReturnValue(slow.promise)
    const { update, retry } = await setup(ask)

    await wait(180_000)
    for (let i = 0; i < 10; i += 1) {
      await wait(30_000)
      await update({ now: new Date() })
    }
    await hide(true)
    await hide(false)
    await retry()

    expect(ask).toHaveBeenCalledTimes(2)
    expect(signalOf(ask, 1).aborted).toBe(false)
  })

  it.each([
    ['is not active', (update: (next: Partial<Props>) => Promise<void>, on: boolean) => update({ active: on })],
    ['is on a hidden page', async (_: unknown, on: boolean) => { await hide(!on); await settle() }],
  ])('keeps the board and asks for nothing while it %s, and once afterwards', async (_, turn) => {
    const ask = vi.fn<Ask>().mockResolvedValueOnce(board('08:02:00', '08:12:00')).mockResolvedValue(board('10:12:00'))
    const { update, current } = await setup(ask)

    await turn(update, false)
    await wait(2 * 3_600_000)
    expect(ask).toHaveBeenCalledOnce()
    expect(current().board).toEqual(board('08:02:00', '08:12:00'))

    await turn(update, true)
    await wait(30_000)
    expect(bodies(ask).map((body) => body.departure_after)).toEqual(['08:00:00', '10:00:00'])
  })

  it.each([
    ['not active', { active: false }, (update: (next: Partial<Props>) => Promise<void>) => update({ active: true })],
    ['on a hidden page', {}, async () => { await hide(false); await settle() }],
  ])('asks once when it is opened %s, and on return only if a departure has left', async (_, changes, comeBack) => {
    for (const [away, requests] of [[120_000, 1], [180_000, 2]]) {
      if (!('active' in changes)) await hide(true)
      vi.setSystemTime(NOW)
      const ask = vi.fn<Ask>().mockResolvedValueOnce(board('08:02:00')).mockResolvedValue(board('08:12:00'))
      const { update, current, unmount } = await setup(ask, changes)
      expect(ask).toHaveBeenCalledOnce()
      expect(current()).toMatchObject({ board: board('08:02:00'), loading: false })

      await wait(away)
      expect(ask).toHaveBeenCalledOnce()
      await comeBack(update)

      expect(ask).toHaveBeenCalledTimes(requests)
      unmount()
    }
  })

  it('asks for nothing on return while all that was shown is still to come', async () => {
    const ask = vi.fn<Ask>().mockResolvedValue(board('08:30:00'))
    await setup(ask)

    await hide(true)
    await wait(600_000)
    await hide(false)
    await settle()

    expect(ask).toHaveBeenCalledOnce()
  })

  it('asks once after a sleep over midnight, for the new day', async () => {
    const ask = vi.fn<Ask>().mockResolvedValueOnce(board('08:02:00', '08:04:00', '08:06:00'))
      .mockResolvedValue({ ...NONE, rows: [{
        ...boardRowFixture, departures: [{ service_date: '2026-11-04', departure_time: '06:40:00', trip_id: 'x' }],
      }] })
    const { wakeAt, update } = await setup(ask)

    await wakeAt(new Date('2026-11-04T05:30:20Z'))
    await update({ now: new Date() })
    await wait(300_000)

    expect(bodies(ask).slice(1)).toEqual([
      { station_id: 'de:a', service_date: '2026-11-04', departure_after: '06:30:00' },
    ])
  })

  it('asks again when a sleep came between the request and its answer', async () => {
    const slow = deferred()
    const ask = vi.fn<Ask>().mockReturnValueOnce(slow.promise).mockResolvedValue(board('10:12:00'))
    const { wakeAt, current } = await setup(ask)
    await wakeAt(at('10:00:00'))

    await act(async () => slow.resolve(board('08:02:00')))
    await settle()

    expect(ask).toHaveBeenCalledTimes(2)
    expect(current().board).toEqual(board('10:12:00'))
  })

  it('never asks again by itself for a chosen time', async () => {
    const ask = vi.fn<Ask>().mockResolvedValue(board('08:02:00'))
    const { update, wakeAt } = await setup(ask, { departure: leave('08:00') })

    await wait(3_600_000)
    await hide(true)
    await hide(false)
    await update({ active: false })
    await update({ active: true })
    await wakeAt(at('20:00:00'))

    expect(ask).toHaveBeenCalledOnce()
  })
})

describe('a board without rows', () => {
  it('asks again after five minutes', async () => {
    const ask = vi.fn<Ask>().mockResolvedValue(NONE)
    await setup(ask)

    await wait(299_999)
    expect(ask).toHaveBeenCalledOnce()
    await wait(1)
    expect(ask).toHaveBeenCalledTimes(2)
    await wait(300_000)
    expect(ask).toHaveBeenCalledTimes(3)
  })

  it('does so only while it is active and visible, and then at once if the time is over', async () => {
    const ask = vi.fn<Ask>().mockResolvedValue(NONE)
    const { update } = await setup(ask)

    await update({ active: false })
    await wait(600_000)
    await hide(true)
    await update({ active: true })
    await wait(600_000)
    expect(ask).toHaveBeenCalledOnce()

    await hide(false)
    await settle()
    expect(ask).toHaveBeenCalledTimes(2)
  })

  it('does not for a chosen time', async () => {
    const ask = vi.fn<Ask>().mockResolvedValue(NONE)
    await setup(ask, { departure: leave('08:00') })

    await wait(3_600_000)
    expect(ask).toHaveBeenCalledOnce()
  })
})

describe('failures', () => {
  it.each([
    ['network_unavailable', { key: 'plannerUnavailable', withCoverageDate: false, retryable: true }],
    ['service_date_out_of_coverage', { key: 'outOfCoverage', withCoverageDate: true, retryable: false }],
    // What an older planner without this address gives.
    ['request_failed', { key: 'searchFailed', withCoverageDate: false, retryable: true }],
  ])('says what went wrong at the start (%s), and leaves the next try to the person', async (code, error) => {
    const ask = vi.fn<Ask>().mockRejectedValueOnce(failure(code)).mockResolvedValue(board('08:12:00'))
    const { current, retry, reload } = await setup(ask)

    expect(current()).toMatchObject({ board: null, loading: false, error })
    expect(reload).not.toHaveBeenCalled()
    await wait(600_000)
    expect(ask).toHaveBeenCalledOnce()

    await retry()
    expect(ask).toHaveBeenCalledTimes(2)
    expect(current()).toMatchObject({ board: board('08:12:00'), loading: false, error: null })
  })

  it('keeps the board after a failed refresh, and tries again only every 60 seconds', async () => {
    const ask = vi.fn<Ask>().mockResolvedValueOnce(board('08:02:00')).mockRejectedValue(failure())
    const { current, update } = await setup(ask)

    await wait(180_000)
    expect(ask).toHaveBeenCalledTimes(2)
    expect(current()).toMatchObject({
      board: board('08:02:00'), loading: false, error: { key: 'plannerUnavailable', retryable: true },
    })

    for (let second = 1; second < 60; second += 1) {
      await wait(1_000)
      await update({ now: new Date() })
    }
    expect(ask).toHaveBeenCalledTimes(2)

    ask.mockResolvedValue(board('08:12:00'))
    await wait(1_000)
    expect(ask).toHaveBeenCalledTimes(3)
    expect(current()).toMatchObject({ board: board('08:12:00'), error: null })
  })

  it('asks at once on retry, says that it is loading, and keeps the board', async () => {
    const slow = deferred()
    const ask = vi.fn<Ask>().mockResolvedValueOnce(board('08:02:00')).mockRejectedValueOnce(failure())
      .mockReturnValueOnce(slow.promise)
    const { current, retry } = await setup(ask)
    await wait(180_000)

    await retry()
    await retry()
    expect(ask).toHaveBeenCalledTimes(3)
    expect(current()).toMatchObject({ board: board('08:02:00'), loading: true, error: null })

    await act(async () => slow.reject(failure()))
    expect(current()).toMatchObject({ board: board('08:02:00'), loading: false, error: { key: 'plannerUnavailable' } })
    // Counted from the retry.
    await wait(59_999)
    expect(ask).toHaveBeenCalledTimes(3)
    await wait(1)
    expect(ask).toHaveBeenCalledTimes(4)
  })

  it('waits for the running refresh when the person tries again meanwhile', async () => {
    const slow = deferred()
    const ask = vi.fn<Ask>().mockResolvedValueOnce(board('08:02:00')).mockRejectedValueOnce(failure())
      .mockReturnValueOnce(slow.promise)
    const { current, retry } = await setup(ask)
    await wait(240_000)
    expect(current()).toMatchObject({ loading: false, error: { key: 'plannerUnavailable' } })

    await retry()
    expect(ask).toHaveBeenCalledTimes(3)
    expect(current()).toMatchObject({ loading: true, error: null })
    await act(async () => slow.resolve(board('08:12:00')))
    expect(current()).toMatchObject({ board: board('08:12:00'), loading: false, error: null })
  })
})

describe('the station list', () => {
  it('is loaded again once for each other schedule that answers', async () => {
    const ask = vi.fn<Ask>().mockResolvedValue(from('ffffffff', NONE))
    const { reload, update, current } = await setup(ask)

    expect(current().board).not.toBeNull()
    expect(reload).toHaveBeenCalledOnce()
    await wait(300_000)
    await update({ station: B })
    expect(ask).toHaveBeenCalledTimes(3)
    expect(reload).toHaveBeenCalledOnce()

    ask.mockResolvedValue(from('eeeeeeee', NONE))
    await update({ station: A })
    expect(reload).toHaveBeenCalledTimes(2)
  })

  it('is loaded again once when the planner does not know the station', async () => {
    const ask = vi.fn<Ask>().mockRejectedValue(failure('stop_not_found', 404))
    const { reload, retry, update, current } = await setup(ask)

    expect(current().error).toEqual({ key: 'searchFailed', withCoverageDate: false, retryable: true })
    expect(reload).toHaveBeenCalledOnce()
    await retry()
    expect(reload).toHaveBeenCalledOnce()

    // Also missing in the schedule of the new list.
    await update({ scheduleHash: 'ffffffff' })
    await retry()
    expect(reload).toHaveBeenCalledTimes(2)
  })

  it('is compared as it is when the answer comes', async () => {
    const slow = deferred()
    const { reload, update } = await setup(vi.fn<Ask>(() => slow.promise))

    await update({ scheduleHash: 'ffffffff' })
    await act(async () => slow.resolve(from('ffffffff')))

    expect(reload).not.toHaveBeenCalled()
  })
})
