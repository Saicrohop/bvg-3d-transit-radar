// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { I18nProvider } from '../i18n'
import { JourneyActions } from './JourneyActions'
import type { JourneyItem } from './journeyFormat'
import { directItem, u2S25Item } from './testFixtures'

const writeText = vi.fn<(text: string) => Promise<void>>()
const createObjectURL = vi.fn<(blob: Blob) => string>()
const revokeObjectURL = vi.fn<(url: string) => void>()
const setItem = vi.fn()
/** The links that were clicked. */
let clicked: { href: string; download: string }[]

const clipboard = (value: unknown) => Object.defineProperty(navigator, 'clipboard', { configurable: true, value })

beforeEach(() => {
  writeText.mockResolvedValue()
  createObjectURL.mockReturnValue('blob:journey')
  clicked = []
  clipboard({ writeText })
  Object.assign(URL, { createObjectURL, revokeObjectURL })
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    clicked.push({ href: this.getAttribute('href')!, download: this.download })
  })
  vi.stubGlobal('localStorage', { getItem: () => null, setItem })
  vi.stubGlobal('sessionStorage', { getItem: () => null, setItem })
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.resetAllMocks()
  Reflect.deleteProperty(navigator, 'clipboard')
  Reflect.deleteProperty(URL, 'createObjectURL')
  Reflect.deleteProperty(URL, 'revokeObjectURL')
})

const view = (item: JourneyItem, onStart?: () => void) => (
  <I18nProvider locale="en">
    <JourneyActions item={item} stop={null} onStart={onStart}>
      {(others) => (
        <>
          <button type="button">Save journey</button>
          {others}
        </>
      )}
    </JourneyActions>
  </I18nProvider>
)

const click = (name: string) => act(async () => { fireEvent.click(screen.getByRole('button', { name })) })
const message = () => screen.getByRole('status').textContent
const names = () => screen.getAllByRole('button').map((one) => one.textContent)

const read = (blob: Blob) => new Promise<string>((resolve) => {
  const reader = new FileReader()
  reader.onload = () => resolve(reader.result as string)
  reader.readAsText(blob)
})

describe('JourneyActions', () => {
  it('offers the start, what it is given, copying and the calendar', () => {
    const onStart = vi.fn()
    render(view(u2S25Item(), onStart))

    expect(names()).toEqual(['Start journey', 'Save journey', 'Copy', 'Calendar'])
    fireEvent.click(screen.getByRole('button', { name: 'Start journey' }))
    expect(onStart).toHaveBeenCalledOnce()
  })

  it('has no start for a journey that cannot be followed', () => {
    render(view(u2S25Item()))

    expect(names()).toEqual(['Save journey', 'Copy', 'Calendar'])
  })

  it('copies the text of the journey and says so, until another journey opens', async () => {
    const rendered = render(view(u2S25Item()))
    expect(message()).toBe('')

    await click('Copy')

    expect(writeText).toHaveBeenCalledOnce()
    expect(writeText.mock.calls[0][0]).toMatch(/^Nollendorfplatz → Alexanderplatz\n11 December 2026, 19:57 – 20:10\n/)
    expect(message()).toBe('Journey copied.')
    rendered.rerender(view(directItem))
    expect(message()).toBe('')
  })

  it.each([
    ['is missing', () => clipboard(undefined)],
    ['refuses', () => writeText.mockRejectedValue(new DOMException('no', 'NotAllowedError'))],
  ])('says that it could not copy when the clipboard %s', async (_, arrange) => {
    arrange()
    render(view(u2S25Item()))

    await click('Copy')

    expect(message()).toBe('Could not copy.')
  })

  // A screen reader says a text again only when it arrives as a new one.
  it.each([
    ['is missing', () => clipboard(undefined)],
    ['refuses', () => writeText.mockRejectedValue(new DOMException('no', 'NotAllowedError'))],
    ['takes it', () => {}],
  ])('announces each attempt when the clipboard %s', async (_, arrange) => {
    arrange()
    render(view(u2S25Item()))
    await click('Copy')
    const first = screen.getByRole('status').firstElementChild

    await click('Copy')

    expect(first).not.toBeNull()
    expect(screen.getByRole('status').firstElementChild).not.toBe(first)
  })

  it('hands over a calendar file and frees it a minute later', async () => {
    vi.useFakeTimers()
    vi.spyOn(crypto, 'randomUUID').mockReturnValue('00000000-0000-4000-8000-000000000001')
    render(view(u2S25Item()))

    fireEvent.click(screen.getByRole('button', { name: 'Calendar' }))

    expect(clicked).toEqual([{ href: 'blob:journey', download: 'berlin-pulse-2026-12-11-1957.ics' }])
    const [blob] = createObjectURL.mock.calls[0]
    expect(blob.type).toBe('text/calendar;charset=utf-8')
    // Not at once: the browser may not have taken the file yet.
    act(() => { vi.advanceTimersByTime(59_000) })
    expect(revokeObjectURL).not.toHaveBeenCalled()
    act(() => { vi.advanceTimersByTime(1_000) })
    expect(revokeObjectURL).toHaveBeenCalledExactlyOnceWith('blob:journey')
    vi.useRealTimers()
    expect(await read(blob)).toContain('UID:00000000-0000-4000-8000-000000000001\r\n')
    expect(setItem).not.toHaveBeenCalled()
  })

  it('keeps the file for the download when another card takes its place', () => {
    vi.useFakeTimers()
    const { unmount } = render(view(u2S25Item()))
    fireEvent.click(screen.getByRole('button', { name: 'Calendar' }))

    unmount()

    expect(revokeObjectURL).not.toHaveBeenCalled()
    vi.advanceTimersByTime(60_000)
    expect(revokeObjectURL).toHaveBeenCalledExactlyOnceWith('blob:journey')
  })

  // Browsers give `randomUUID` only to secure pages, and the site may be open over plain http.
  it('makes the calendar file without crypto.randomUUID', async () => {
    vi.stubGlobal('crypto', {})
    render(view(u2S25Item()))

    await click('Calendar')

    expect(clicked).toHaveLength(1)
    expect(await read(createObjectURL.mock.calls[0][0])).toMatch(/\r\nUID:[\w-]+\r\n/)
  })

  it('writes nothing to storage when it copies', async () => {
    render(view(u2S25Item()))

    await click('Copy')

    expect(setItem).not.toHaveBeenCalled()
  })
})
