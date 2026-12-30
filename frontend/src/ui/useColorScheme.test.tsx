// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { useColorScheme } from './useColorScheme'

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

function stubMatchMedia(dark: boolean) {
  let listener: (() => void) | null = null
  const media = {
    matches: dark,
    addEventListener: (_type: string, next: () => void) => { listener = next },
    removeEventListener: vi.fn(),
  }
  const matchMedia = vi.fn(() => media)
  vi.stubGlobal('matchMedia', matchMedia)
  return {
    media,
    matchMedia,
    change: (next: boolean) => act(() => { media.matches = next; listener?.() }),
  }
}

describe('useColorScheme', () => {
  it('follows the system while the page is open', () => {
    const system = stubMatchMedia(false)
    const { result, unmount } = renderHook(() => useColorScheme())
    expect(system.matchMedia).toHaveBeenCalledWith('(prefers-color-scheme: dark)')
    expect(result.current).toBe('light')
    system.change(true)
    expect(result.current).toBe('dark')
    unmount()
    expect(system.media.removeEventListener).toHaveBeenCalled()
  })

  it('is light without matchMedia', () => {
    vi.stubGlobal('matchMedia', undefined)
    expect(renderHook(() => useColorScheme()).result.current).toBe('light')
  })
})
