// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { useNow } from './useNow'

let visibility: DocumentVisibilityState

const show = (state: DocumentVisibilityState) =>
  act(() => {
    visibility = state
    document.dispatchEvent(new Event('visibilitychange'))
  })

const wait = (ms: number) => act(() => vi.advanceTimersByTime(ms))

beforeEach(() => {
  vi.useFakeTimers({ now: 0 })
  visibility = 'visible'
  vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibility)
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('useNow', () => {
  it('updates every 30 seconds', () => {
    const { result } = renderHook(() => useNow())
    wait(29_999)
    expect(result.current.getTime()).toBe(0)
    wait(1)
    expect(result.current.getTime()).toBe(30_000)
  })

  it('stops while the tab is hidden and catches up when shown', () => {
    const { result } = renderHook(() => useNow())
    show('hidden')
    expect(vi.getTimerCount()).toBe(0)
    wait(90_000)
    expect(result.current.getTime()).toBe(0)

    show('visible')
    expect(result.current.getTime()).toBe(90_000)
    wait(30_000)
    expect(result.current.getTime()).toBe(120_000)
  })

  it('leaves no timer after it is unmounted', () => {
    const { unmount } = renderHook(() => useNow())
    unmount()
    expect(vi.getTimerCount()).toBe(0)
  })
})
