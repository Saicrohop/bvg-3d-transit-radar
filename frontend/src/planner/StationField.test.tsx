// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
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

function Harness({ initial, stations = STATIONS, onSelect = () => {} }: {
  initial?: Station
  stations?: Station[] | null
  onSelect?: (station: Station) => void
}) {
  const [selected, setSelected] = useState(initial)
  return (
    <StationField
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
  it('shows the stations on the first click, before anything is typed', () => {
    render(<Harness />)
    expect(input().getAttribute('aria-expanded')).toBe('false')
    expect(screen.queryByRole('listbox')).toBeNull()

    fireEvent.click(input())

    expect(input().getAttribute('aria-expanded')).toBe('true')
    expect(screen.getByRole('listbox').id).toBe(input().getAttribute('aria-controls'))
    expect(names()).toEqual([
      'S+U Alexanderplatz Bhf (Berlin), U2, S5',
      'U Nollendorfplatz (Berlin), U1',
      'S+U Zoologischer Garten Bhf (Berlin)',
    ])
  })

  it('filters while typing', () => {
    render(<Harness />)
    fireEvent.click(input())
    type('alexander')

    expect(names()).toEqual(['S+U Alexanderplatz Bhf (Berlin), U2, S5'])
  })

  it('collapses after a choice and shows the station with its lines', () => {
    const onSelect = vi.fn()
    render(<Harness onSelect={onSelect} />)
    fireEvent.click(input())
    type('alexander')
    fireEvent.click(screen.getByRole('option'))

    expect(onSelect).toHaveBeenCalledExactlyOnceWith(ALEX)
    expect(screen.queryByRole('listbox')).toBeNull()
    expect(input().value).toBe(ALEX.name)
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
    expect(input().value).toBe(NOLLENDORF.name)
    expect(onSelect).not.toHaveBeenCalled()
  })

  it.each([
    ['the chosen station', NOLLENDORF, NOLLENDORF.name],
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

    expect([input().selectionStart, input().selectionEnd]).toEqual([0, ALEX.name.length])
    expect(options()).toHaveLength(3)
  })

  it('reads as loading while the first list is on its way', () => {
    render(<Harness stations={null} />)
    fireEvent.click(input())

    expect(input().getAttribute('aria-expanded')).toBe('false')
    expect(screen.getByRole('status').textContent).toBe('Loading stations…')
  })

  it('says the list is unavailable after a failure', () => {
    render(<StationField label="From" stations={null} failed selected={undefined} onSelect={() => {}} />)
    fireEvent.click(input())

    expect(screen.getByRole('status').textContent).toBe('The station list is not available right now.')
  })

  it('highlights the first match of text typed before the list arrived', () => {
    const onSelect = vi.fn()
    const { rerender } = render(<StationField label="From" stations={null} selected={undefined} onSelect={onSelect} />)
    type('nollen')
    rerender(<StationField label="From" stations={STATIONS} selected={undefined} onSelect={onSelect} />)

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

  it('still shows the chosen station after the list is replaced', () => {
    const { rerender } = render(<StationField label="From" stations={STATIONS} selected={ALEX} onSelect={() => {}} />)
    rerender(<StationField label="From" stations={[ZOO]} selected={ALEX} onSelect={() => {}} />)

    expect(input().value).toBe(ALEX.name)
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
