// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { StationField } from './StationField'
import type { Station, StationLine, TransitMode } from './types'

const line = (short_name: string, mode: TransitMode): StationLine => ({ short_name, mode, color: null })
const station = (station_id: string, name: string, lines: StationLine[] = []): Station =>
  ({ station_id, name, child_stop_ids: [], lines })

const ALEX = station('de:alex', 'S+U Alexanderplatz Bhf (Berlin)', [line('S5', 's_bahn'), line('U2', 'u_bahn')])
const NOLLENDORF = station('de:nollen', 'U Nollendorfplatz (Berlin)', [line('U1', 'u_bahn')])
const ZOO = station('de:zoo', 'S+U Zoologischer Garten Bhf (Berlin)')
const STATIONS = [ZOO, NOLLENDORF, ALEX]
const NO_STARS = { starred: new Set<string>(), onToggleStar: () => {} }

function Harness({ initial, stations = STATIONS, onSelect = () => {}, ...stars }: {
  initial?: Station
  stations?: Station[] | null
  onSelect?: (station: Station) => void
  starred?: ReadonlySet<string>
  onToggleStar?: (stationId: string) => void
}) {
  const [selected, setSelected] = useState(initial)
  return (
    <StationField
      {...NO_STARS}
      {...stars}
      label="From"
      stations={stations}
      selected={selected}
      onSelect={(next) => {
        onSelect(next)
        setSelected(next)
      }}
    />
  )
}

const input = () => screen.getByRole<HTMLInputElement>('combobox', { name: 'From' })
const options = () => screen.queryAllByRole('option')
const names = () => options().map((option) => option.getAttribute('aria-label'))
const type = (value: string) => fireEvent.change(input(), { target: { value } })
const key = (name: string) => fireEvent.keyDown(input(), { key: name })
const activeOption = () => {
  const id = input().getAttribute('aria-activedescendant')
  return id === null ? null : document.getElementById(id)?.getAttribute('aria-label')
}

afterEach(cleanup)

describe('StationField', () => {
  it.each(['S+U Alex', 'Alex'])('finds a station by its full or short name: %s', (text) => {
    render(<Harness />)
    type(text)

    expect(names()).toEqual(['Alexanderplatz, U2, S5'])
  })

  it('keeps the full name of two stations that would look the same', () => {
    render(<Harness stations={[station('a', 'S Buch (Berlin)'), station('b', 'Buch')]} />)
    fireEvent.click(input())

    expect(names()).toEqual(['S Buch (Berlin)', 'Buch'])
  })

  it('shows the stations on the first click, before anything is typed', () => {
    render(<Harness />)
    expect(input().getAttribute('aria-expanded')).toBe('false')
    expect(screen.queryByRole('listbox')).toBeNull()

    fireEvent.click(input())

    expect(input().getAttribute('aria-expanded')).toBe('true')
    expect(screen.getByRole('listbox').id).toBe(input().getAttribute('aria-controls'))
    expect(names()).toEqual([
      'Alexanderplatz, U2, S5',
      'Nollendorfplatz, U1',
      'Zoologischer Garten',
    ])
  })

  it('filters while typing', () => {
    render(<Harness />)
    fireEvent.click(input())
    type('alexander')

    expect(names()).toEqual(['Alexanderplatz, U2, S5'])
  })

  it('collapses after a choice and shows the station with its lines', () => {
    const onSelect = vi.fn()
    render(<Harness onSelect={onSelect} />)
    fireEvent.click(input())
    type('alexander')
    fireEvent.click(screen.getByRole('option'))

    expect(onSelect).toHaveBeenCalledExactlyOnceWith(ALEX)
    expect(screen.queryByRole('listbox')).toBeNull()
    expect(input().value).toBe('Alexanderplatz')
    const lines = document.getElementById(input().getAttribute('aria-describedby') ?? '')
    expect(lines?.textContent).toBe('U2, S5')
  })

  it('keeps the focus on the field when an option is pressed, so blur does not eat the click', () => {
    render(<Harness />)
    input().focus()
    fireEvent.click(input())

    // fireEvent returns false when the default action (moving focus) was prevented.
    expect(fireEvent.mouseDown(options()[0])).toBe(false)
  })

  it('moves with the arrows, chooses with Enter and reopens', () => {
    const onSelect = vi.fn()
    render(<Harness onSelect={onSelect} />)

    key('ArrowDown')
    expect(activeOption()).toContain('Alexanderplatz')
    key('ArrowDown')
    expect(activeOption()).toContain('Nollendorfplatz')
    expect(screen.getByRole('option', { selected: true }).getAttribute('aria-label')).toContain('Nollendorfplatz')
    key('ArrowUp')
    key('ArrowUp')
    expect(activeOption()).toContain('Zoologischer')
    key('Enter')

    expect(onSelect).toHaveBeenCalledExactlyOnceWith(ZOO)
    expect(input().getAttribute('aria-expanded')).toBe('false')
    expect(input().getAttribute('aria-activedescendant')).toBeNull()

    key('ArrowDown')
    expect(activeOption()).toContain('Zoologischer')
  })

  it('highlights the first match of typed text so Enter chooses a real station', () => {
    const onSelect = vi.fn()
    render(<Harness onSelect={onSelect} />)
    type('nollen')
    expect(activeOption()).toContain('Nollendorfplatz')
    key('Enter')

    expect(onSelect).toHaveBeenCalledExactlyOnceWith(NOLLENDORF)
  })

  it('does not choose anything with Enter when nothing is highlighted', () => {
    const onSelect = vi.fn()
    render(<Harness onSelect={onSelect} />)
    fireEvent.click(input())
    key('Enter')

    expect(onSelect).not.toHaveBeenCalled()
  })

  it('closes with Escape and restores the chosen station', () => {
    const onSelect = vi.fn()
    render(<Harness initial={NOLLENDORF} onSelect={onSelect} />)
    fireEvent.click(input())
    type('alex')
    key('Escape')

    expect(screen.queryByRole('listbox')).toBeNull()
    expect(input().value).toBe('Nollendorfplatz')
    expect(onSelect).not.toHaveBeenCalled()
  })

  it.each([
    ['the chosen station', NOLLENDORF, 'Nollendorfplatz'],
    ['an empty field', undefined, ''],
  ])('restores %s when abandoned text loses the focus', (_, initial, expected) => {
    const onSelect = vi.fn()
    render(<Harness initial={initial} onSelect={onSelect} />)
    input().focus()
    fireEvent.click(input())
    type('xyz')
    expect(screen.getByRole('status').textContent).toBe('No station matches your search.')
    fireEvent.blur(input())

    expect(input().value).toBe(expected)
    expect(screen.queryByRole('listbox')).toBeNull()
    expect(screen.getByRole('status').textContent).toBe('')
    expect(onSelect).not.toHaveBeenCalled()
  })

  it('selects the shown name so that typing replaces it', () => {
    render(<Harness initial={ALEX} />)
    input().focus()
    fireEvent.click(input())

    expect([input().selectionStart, input().selectionEnd]).toEqual([0, 'Alexanderplatz'.length])
    expect(options()).toHaveLength(3)
  })

  it('reads as loading while the first list is on its way', () => {
    render(<Harness stations={null} />)
    fireEvent.click(input())

    expect(input().getAttribute('aria-expanded')).toBe('false')
    expect(screen.getByRole('status').textContent).toBe('Loading stations…')
  })

  it('says the list is unavailable after a failure', () => {
    render(<StationField {...NO_STARS} label="From" stations={null} failed selected={undefined} onSelect={() => {}} />)
    fireEvent.click(input())

    expect(screen.getByRole('status').textContent).toBe('The station list is not available right now.')
  })

  it('highlights the first match of text typed before the list arrived', () => {
    const onSelect = vi.fn()
    const { rerender } = render(<StationField {...NO_STARS} label="From" stations={null} selected={undefined} onSelect={onSelect} />)
    type('nollen')
    rerender(<StationField {...NO_STARS} label="From" stations={STATIONS} selected={undefined} onSelect={onSelect} />)

    expect(activeOption()).toContain('Nollendorfplatz')
    key('Enter')
    expect(onSelect).toHaveBeenCalledExactlyOnceWith(NOLLENDORF)
  })

  it('scrolls the highlighted option into view again when the results change', () => {
    const scrolled = vi.fn()
    Element.prototype.scrollIntoView = scrolled
    try {
      render(<Harness />)
      key('ArrowDown')
      expect(scrolled).toHaveBeenLastCalledWith({ block: 'nearest' })
      scrolled.mockClear()

      // The highlighted position stays the first one, over a different station.
      type('nollen')

      expect(activeOption()).toContain('Nollendorfplatz')
      expect(scrolled).toHaveBeenCalledOnce()
    } finally {
      delete (Element.prototype as Partial<Element>).scrollIntoView
    }
  })

  it('brings the opened list into view, which may end below a low window', () => {
    const scrolled: Element[] = []
    Element.prototype.scrollIntoView = function (options) {
      expect(options).toEqual({ block: 'nearest' })
      scrolled.push(this)
    }
    try {
      const { container } = render(<Harness />)
      expect(scrolled).toEqual([])
      fireEvent.click(input())

      expect(scrolled).toEqual([container.querySelector('.planner-popup')])
    } finally {
      delete (Element.prototype as Partial<Element>).scrollIntoView
    }
  })

  it('still shows the chosen station after the list is replaced', () => {
    const { rerender } = render(<StationField {...NO_STARS} label="From" stations={STATIONS} selected={ALEX} onSelect={() => {}} />)
    rerender(<StationField {...NO_STARS} label="From" stations={[ZOO]} selected={ALEX} onSelect={() => {}} />)

    expect(input().value).toBe('Alexanderplatz')
  })

  it('lists saved stations first and names them as saved, also for the keyboard', () => {
    render(<Harness starred={new Set([ZOO.station_id])} />)
    key('ArrowDown')

    expect(names()).toEqual([
      'Zoologischer Garten, saved station',
      'Alexanderplatz, U2, S5',
      'Nollendorfplatz, U1',
    ])
    expect(activeOption()).toContain('Zoologischer')
    const star = '[data-icon="star-filled"]'
    expect(options()[0].querySelector(star)?.getAttribute('aria-hidden')).toBe('true')
    expect(options()[1].querySelector(star)).toBeNull()
  })

  it.each([
    ['a saved station', new Set([ALEX.station_id]), 'true'],
    ['another station', new Set<string>(), 'false'],
  ])('offers a star button outside the list for %s', (_, starred, pressed) => {
    const onToggleStar = vi.fn()
    render(<Harness initial={ALEX} starred={starred} onToggleStar={onToggleStar} />)
    const star = screen.getByRole('button', { name: 'Show Alexanderplatz first in the list' })

    expect(star.getAttribute('aria-pressed')).toBe(pressed)
    expect(star.getAttribute('type')).toBe('button')
    expect(star.closest('[role="listbox"]')).toBeNull()
    fireEvent.click(star)
    expect(onToggleStar).toHaveBeenCalledExactlyOnceWith(ALEX.station_id)
  })

  it('has no star without a chosen station, or while text is typed', () => {
    render(<Harness />)
    expect(screen.queryByRole('button')).toBeNull()
    cleanup()

    render(<Harness initial={ALEX} />)
    type('zoo')
    expect(screen.queryByRole('button')).toBeNull()
  })

  it('lists at most 200 stations and counts the lines that do not fit', () => {
    const many = Array.from({ length: 250 }, (_, i) => station(`de:${i}`, `Stop ${String(i).padStart(3, '0')}`))
    const busy = station('de:busy', 'A Hub', Array.from({ length: 9 }, (_, i) => line(`B${i}`, 'bus')))
    render(<Harness stations={[...many, busy]} />)
    fireEvent.click(input())

    expect(options()).toHaveLength(200)
    expect(options()[0].textContent).toBe('A HubB0B1B2B3B4B5+3')
  })
})

describe('StationField: a press elsewhere', () => {
  const view = () => render(<><Harness /><button type="button">Elsewhere</button></>)
  const elsewhere = () => screen.getByRole('button', { name: 'Elsewhere' })

  function open() {
    view()
    act(() => input().focus())
    fireEvent.click(input())
    expect(screen.queryByRole('listbox')).not.toBeNull()
  }

  // Closing at the press could move what is pressed, and the click would miss it.
  it('keeps the list until the click has arrived', () => {
    open()

    fireEvent.pointerDown(elsewhere())
    act(() => elsewhere().focus())
    expect(screen.queryByRole('listbox')).not.toBeNull()

    fireEvent.click(elsewhere())
    expect(screen.queryByRole('listbox')).toBeNull()
  })

  it('closes at once when the focus is moved by a key', () => {
    open()
    fireEvent.pointerDown(input())

    key('Tab')
    act(() => elsewhere().focus())

    expect(screen.queryByRole('listbox')).toBeNull()
  })

  const list = () => screen.queryByRole('listbox')
  /** A press that moves the focus away, as in a browser, and whose click has not come. */
  function pressElsewhere() {
    fireEvent.pointerDown(elsewhere())
    act(() => elsewhere().focus())
    expect(list()).not.toBeNull()
  }

  it('closes with Escape after a press that never became a click, and takes the focus back', () => {
    open()
    pressElsewhere()

    fireEvent.keyDown(elsewhere(), { key: 'Escape' })

    expect(list()).toBeNull()
    expect(document.activeElement).toBe(input())
  })

  it('closes with Tab after a press that never became a click, and leaves the focus to the person', () => {
    open()
    pressElsewhere()

    fireEvent.keyDown(elsewhere(), { key: 'Tab' })

    expect(list()).toBeNull()
    expect(document.activeElement).toBe(elsewhere())
  })

  it('leaves the list open with Escape while an input method is composing', () => {
    open()
    fireEvent.keyDown(input(), { key: 'Escape', isComposing: true })

    expect(list()).not.toBeNull()
  })

  it.each([
    ['another control', () => act(() => elsewhere().focus())],
    ['nothing', () => act(() => input().blur())],
  ])('closes when the focus goes to %s after a press in the list', (_, leave) => {
    open()
    fireEvent.pointerDown(options()[1])

    leave()

    expect(list()).toBeNull()
  })

  it('closes with a right click elsewhere, which brings no click', () => {
    open()
    fireEvent.pointerDown(elsewhere(), { button: 2 })
    act(() => elsewhere().focus())
    fireEvent.contextMenu(elsewhere())

    expect(list()).toBeNull()
    expect(document.activeElement).toBe(elsewhere())
  })

  it.each([
    ['opens a menu', () => fireEvent.contextMenu(elsewhere())],
    ['is taken over by the browser', () => fireEvent.pointerCancel(elsewhere())],
  ])('closes when a press that took the focus %s', (_, end) => {
    open()
    pressElsewhere()

    end()

    expect(list()).toBeNull()
  })

  it('stays open for the menu of its own input, and when the page is scrolled with a finger', () => {
    open()
    fireEvent.pointerDown(input(), { button: 2 })
    fireEvent.contextMenu(input())
    expect(list()).not.toBeNull()

    fireEvent.pointerDown(elsewhere(), { pointerType: 'touch' })
    fireEvent.pointerCancel(elsewhere(), { pointerType: 'touch' })
    expect(list()).not.toBeNull()

    // That press is over: it no longer holds the list open.
    act(() => input().blur())
    expect(list()).toBeNull()
  })

  it('stays usable after its list was scrolled with a finger', () => {
    open()
    const scroll = () => {
      fireEvent.pointerDown(options()[2], { pointerType: 'touch' })
      fireEvent.pointerCancel(options()[2], { pointerType: 'touch' })
    }
    scroll()
    expect(options()).toHaveLength(3)
    fireEvent.click(options()[1])
    expect(input().value).toBe('Nollendorfplatz')
    expect(list()).toBeNull()

    fireEvent.click(input())
    scroll()
    act(() => elsewhere().focus())
    expect(list()).toBeNull()
  })

  it('stays open for a click on its own input', () => {
    open()
    fireEvent.pointerDown(input())
    fireEvent.click(input())

    expect(screen.queryByRole('listbox')).not.toBeNull()
  })
})
