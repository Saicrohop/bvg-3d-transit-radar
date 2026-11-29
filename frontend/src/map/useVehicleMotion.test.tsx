// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createEstimatedVehiclePosition } from '../test/estimatedVehiclePositionFixture'
import { useVehicleMotion } from './useVehicleMotion'

const first = createEstimatedVehiclePosition({ longitude: 13, latitude: 52 })
const next = { ...first, longitude: 13.015, latitude: 52.015 }

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] })
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible')
})
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks() })

describe('bounded vehicle-motion clock', () => {
  it('slides for 15 seconds, reaches the accepted target, then stops its clock', () => {
    const view = renderHook(({ vehicles }) => useVehicleMotion(vehicles, false), { initialProps: { vehicles: [first] } })
    expect(view.result.current).toEqual([first])
    expect(vi.getTimerCount()).toBe(0)
    view.rerender({ vehicles: [next] })
    expect(view.result.current[0].longitude).toBe(first.longitude)
    act(() => vi.advanceTimersByTime(15_000 / 2))
    expect(view.result.current[0].longitude).toBeCloseTo((first.longitude + next.longitude) / 2)
    act(() => vi.advanceTimersByTime(15_000 / 2))
    expect(view.result.current).toEqual([next])
    expect(vi.getTimerCount()).toBe(0)
    view.unmount()
  })

  it('shows accepted poses without a clock in reduced motion and never replays them when re-enabled', () => {
    const view = renderHook(({ vehicles, reducedMotion }) => useVehicleMotion(vehicles, reducedMotion), {
      initialProps: { vehicles: [first], reducedMotion: true },
    })
    expect(view.result.current).toEqual([first])
    expect(vi.getTimerCount()).toBe(0)
    view.rerender({ vehicles: [next], reducedMotion: true })
    expect(view.result.current).toEqual([next])
    expect(vi.getTimerCount()).toBe(0)

    view.rerender({ vehicles: [next], reducedMotion: false })
    expect(view.result.current).toEqual([next])
    expect(vi.getTimerCount()).toBe(0)
    const later = { ...next, longitude: 13.03, latitude: 52.03 }
    view.rerender({ vehicles: [later], reducedMotion: false })
    act(() => vi.advanceTimersByTime(5000))
    expect(view.result.current[0].longitude).toBeGreaterThan(next.longitude)
    expect(view.result.current[0].longitude).toBeLessThan(later.longitude)
    expect(vi.getTimerCount()).toBe(1)

    view.rerender({ vehicles: [later], reducedMotion: true })
    expect(view.result.current).toEqual([later])
    expect(vi.getTimerCount()).toBe(0)
    view.rerender({ vehicles: [later], reducedMotion: false })
    act(() => vi.advanceTimersByTime(30_000))
    expect(view.result.current).toEqual([later])
    expect(vi.getTimerCount()).toBe(0)
  })

  it('stays clock-free until the map is ready and resumes from the latest accepted snapshot', () => {
    const view = renderHook(({ vehicles, enabled }) => useVehicleMotion(vehicles, false, enabled), {
      initialProps: { vehicles: [first], enabled: false },
    })
    expect(vi.getTimerCount()).toBe(0)
    view.rerender({ vehicles: [next], enabled: false })
    expect(view.result.current).toEqual([next])
    expect(vi.getTimerCount()).toBe(0)
    act(() => vi.advanceTimersByTime(30_000))

    view.rerender({ vehicles: [next], enabled: true })
    expect(view.result.current).toEqual([next])
    expect(vi.getTimerCount()).toBe(0)
    const later = { ...next, longitude: 13.03, latitude: 52.03 }
    view.rerender({ vehicles: [later], enabled: true })
    act(() => vi.advanceTimersByTime(5000))
    expect(view.result.current[0].longitude).toBeGreaterThan(next.longitude)
    expect(view.result.current[0].longitude).toBeLessThan(later.longitude)
    expect(vi.getTimerCount()).toBe(1)

    view.rerender({ vehicles: [later], enabled: false })
    expect(view.result.current).toEqual([later])
    expect(vi.getTimerCount()).toBe(0)
    view.rerender({ vehicles: [later], enabled: true })
    expect(view.result.current).toEqual([later])
    expect(vi.getTimerCount()).toBe(0)
  })

  it('cancels motion while hidden and resumes at the latest snapshot without replaying hidden updates', () => {
    const visibility = vi.spyOn(document, 'visibilityState', 'get')
    const view = renderHook(({ vehicles }) => useVehicleMotion(vehicles, false), { initialProps: { vehicles: [first] } })
    view.rerender({ vehicles: [next] })
    act(() => vi.advanceTimersByTime(4000))
    expect(vi.getTimerCount()).toBe(1)

    act(() => {
      visibility.mockReturnValue('hidden')
      document.dispatchEvent(new Event('visibilitychange'))
    })
    expect(vi.getTimerCount()).toBe(0)
    const hiddenUpdate = { ...next, longitude: 13.03, latitude: 52.03 }
    const latest = { ...next, longitude: 13.045, latitude: 52.045 }
    view.rerender({ vehicles: [hiddenUpdate] })
    view.rerender({ vehicles: [latest] })
    expect(view.result.current).toEqual([latest])
    expect(vi.getTimerCount()).toBe(0)
    act(() => vi.advanceTimersByTime(60_000))

    act(() => {
      visibility.mockReturnValue('visible')
      document.dispatchEvent(new Event('visibilitychange'))
    })
    expect(view.result.current).toEqual([latest])
    expect(vi.getTimerCount()).toBe(0)
    act(() => vi.advanceTimersByTime(5000))
    expect(view.result.current).toEqual([latest])
    expect(vi.getTimerCount()).toBe(0)

    const afterResume = { ...latest, longitude: 13.06, latitude: 52.06 }
    view.rerender({ vehicles: [afterResume] })
    expect(view.result.current).toEqual([latest])
    expect(vi.getTimerCount()).toBe(1)
    act(() => vi.advanceTimersByTime(7500))
    expect(view.result.current[0].longitude).toBeCloseTo((latest.longitude + afterResume.longitude) / 2)
  })

  it('starts hidden without scheduling a clock or replaying the first snapshots on visibility', () => {
    const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
    const view = renderHook(({ vehicles }) => useVehicleMotion(vehicles, false), { initialProps: { vehicles: [first] } })
    view.rerender({ vehicles: [next] })
    expect(view.result.current).toEqual([next])
    expect(vi.getTimerCount()).toBe(0)
    act(() => {
      visibility.mockReturnValue('visible')
      document.dispatchEvent(new Event('visibilitychange'))
    })
    expect(view.result.current).toEqual([next])
    expect(vi.getTimerCount()).toBe(0)
  })

  it('clears authoritative empties immediately and cancels motion before a removed trip returns', () => {
    const view = renderHook(({ vehicles }) => useVehicleMotion(vehicles, false), { initialProps: { vehicles: [first] } })
    view.rerender({ vehicles: [next] })
    act(() => vi.advanceTimersByTime(5000))
    expect(vi.getTimerCount()).toBe(1)

    const empty: typeof first[] = []
    view.rerender({ vehicles: empty })
    expect(view.result.current).toBe(empty)
    expect(vi.getTimerCount()).toBe(0)
    act(() => vi.advanceTimersByTime(30_000))
    expect(view.result.current).toBe(empty)
    expect(vi.getTimerCount()).toBe(0)
    view.rerender({ vehicles: [next] })
    expect(view.result.current).toEqual([next])
    expect(vi.getTimerCount()).toBe(0)
  })

  it('cancels the pending tick on unmount and cannot restart it afterward', () => {
    const clock = vi.spyOn(performance, 'now')
    const view = renderHook(({ vehicles }) => useVehicleMotion(vehicles, false), { initialProps: { vehicles: [first] } })
    view.rerender({ vehicles: [next] })
    act(() => vi.advanceTimersByTime(5000))
    expect(vi.getTimerCount()).toBe(1)

    view.unmount()
    expect(vi.getTimerCount()).toBe(0)
    clock.mockClear()
    act(() => vi.advanceTimersByTime(60_000))
    expect(clock).not.toHaveBeenCalled()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('does not run a recurring clock for empty, unchanged or metadata-only idle snapshots', () => {
    const clock = vi.spyOn(performance, 'now')
    const view = renderHook(({ vehicles }) => useVehicleMotion(vehicles, false), { initialProps: { vehicles: [] as typeof first[] } })
    const snapshots = [[], [first], [{ ...first }], [{ ...first, delay_seconds: 60, trip_headsign: 'Metadata only' }]]

    for (const vehicles of snapshots) {
      view.rerender({ vehicles })
      expect(view.result.current).toEqual(vehicles)
      expect(vi.getTimerCount()).toBe(0)
      clock.mockClear()
      act(() => vi.advanceTimersByTime(60_000))
      expect(clock).not.toHaveBeenCalled()
      expect(view.result.current).toEqual(vehicles)
      expect(vi.getTimerCount()).toBe(0)
    }
  })

  it('runs at no more than 20 Hz with one pending tick and stops sampling after arrival', () => {
    const schedule = vi.spyOn(globalThis, 'setTimeout')
    const clock = vi.spyOn(performance, 'now')
    const view = renderHook(({ vehicles }) => useVehicleMotion(vehicles, false), { initialProps: { vehicles: [first] } })
    expect(schedule).not.toHaveBeenCalled()
    view.rerender({ vehicles: [next] })
    expect(schedule).toHaveBeenCalledTimes(1)
    expect(vi.getTimerCount()).toBe(1)
    const displayed = view.result.current

    act(() => vi.advanceTimersByTime(49))
    expect(view.result.current).toBe(displayed)
    expect(schedule).toHaveBeenCalledTimes(1)
    act(() => vi.advanceTimersByTime(1))
    expect(view.result.current[0].longitude).toBeGreaterThan(first.longitude)
    expect(schedule).toHaveBeenCalledTimes(2)
    for (let tick = 2; tick <= 20; tick += 1) {
      act(() => vi.advanceTimersByTime(50))
      expect(schedule).toHaveBeenCalledTimes(tick + 1)
      expect(vi.getTimerCount()).toBe(1)
    }

    act(() => vi.advanceTimersByTime(14_000))
    expect(view.result.current).toEqual([next])
    expect(schedule).toHaveBeenCalledTimes(15_000 / 50)
    expect(vi.getTimerCount()).toBe(0)
    clock.mockClear()
    act(() => vi.advanceTimersByTime(60_000))
    expect(clock).not.toHaveBeenCalled()
    expect(schedule).toHaveBeenCalledTimes(15_000 / 50)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('never accumulates pending timers when snapshots retarget faster than the frame interval', () => {
    const view = renderHook(({ vehicles }) => useVehicleMotion(vehicles, false), { initialProps: { vehicles: [first] } })
    let latest = next
    for (let snapshot = 1; snapshot <= 12; snapshot += 1) {
      latest = { ...next, longitude: next.longitude + snapshot / 1000, latitude: next.latitude + snapshot / 1000 }
      view.rerender({ vehicles: [latest] })
      expect(vi.getTimerCount()).toBe(1)
      act(() => vi.advanceTimersByTime(25))
      expect(vi.getTimerCount()).toBe(1)
    }

    act(() => vi.advanceTimersByTime(15_000))
    expect(view.result.current).toEqual([latest])
    expect(vi.getTimerCount()).toBe(0)
  })
})
