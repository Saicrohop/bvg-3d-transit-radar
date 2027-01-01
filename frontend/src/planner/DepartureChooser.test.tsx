// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { useState, type ReactElement } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { I18nProvider } from '../i18n'
import { DepartureChooser } from './DepartureChooser'
import type { DepartureChoice } from './departureText'

const COVERAGE = { min: '2026-12-01', max: '2027-01-03' }
// 2026-12-28 21:42 in Berlin (winter time, UTC+1).
const EVENING = new Date('2026-12-28T20:42:00Z')

type Props = {
  initial?: DepartureChoice
  now?: Date
  coverage?: { min: string; max: string }
  arrival?: boolean
  onChange?: (value: DepartureChoice) => void
}

function Harness({ initial = { kind: 'now' }, now = EVENING, coverage = COVERAGE, arrival, onChange = () => {} }: Props) {
  const [value, setValue] = useState<DepartureChoice>(initial)
  return (
    <DepartureChooser
      coverage={coverage}
      arrival={arrival}
      value={value}
      now={now}
      onChange={(next) => {
        onChange(next)
        setValue(next)
      }}
    />
  )
}

const at = (serviceDate: string, time: string): DepartureChoice => ({ kind: 'at', serviceDate, time })
/** Any button but the one that opens the choice, which may say "Now" too. */
const button = (name: string) => {
  const found = screen.getAllByRole<HTMLButtonElement>('button', { name }).filter((one) => one !== toggle())
  expect(found, name).toHaveLength(1)
  return found[0]
}
const days = () => within(screen.getByRole('radiogroup', { name: 'Day' })).getAllByRole<HTMLButtonElement>('radio')
const checked = () => days().filter((day) => day.getAttribute('aria-checked') === 'true')
const tabStops = () => days().filter((day) => day.tabIndex === 0)
const select = (name: string) => screen.getByRole<HTMLSelectElement>('combobox', { name })
const values = (name: string) => Array.from(select(name).options, (option) => option.value)

const toggle = () => document.querySelector<HTMLButtonElement>('.planner-when')!
/** Renders it with the choice opened. */
function renderOpen(view: ReactElement) {
  const rendered = render(view)
  fireEvent.click(toggle())
  return rendered
}

afterEach(cleanup)

describe('DepartureChooser', () => {
  it('is one button that says when, and opens the choice below it', () => {
    render(<Harness />)
    expect(toggle().textContent).toBe('Now')
    expect(toggle().getAttribute('aria-expanded')).toBe('false')
    expect(toggle().hasAttribute('aria-controls')).toBe(false)
    expect(screen.getAllByRole('button')).toEqual([toggle()])

    fireEvent.click(toggle())
    expect(toggle().getAttribute('aria-expanded')).toBe('true')
    expect(document.getElementById(toggle().getAttribute('aria-controls')!)?.contains(button('Now'))).toBe(true)

    fireEvent.click(toggle())
    expect(screen.getAllByRole('button')).toEqual([toggle()])
  })

  it('says the chosen day and time while closed', () => {
    render(<Harness initial={at('2026-12-29', '08:05')} />)
    expect(toggle().textContent).toBe('Tomorrow, 08:05')
  })

  it('stays open while something is chosen in it', () => {
    renderOpen(<Harness />)
    fireEvent.click(button('Other time'))
    fireEvent.click(days()[1])
    fireEvent.change(select('Hour'), { target: { value: '06' } })
    fireEvent.click(button('Now'))

    expect(toggle().getAttribute('aria-expanded')).toBe('true')
  })

  it.each([
    ['Escape', () => fireEvent.keyDown(document.activeElement!, { key: 'Escape' })],
    ['a click outside', () => fireEvent.click(document.body)],
  ])('closes with %s and gives the focus back to the button', (_, close) => {
    renderOpen(<Harness initial={at('2026-12-28', '21:45')} />)
    select('Hour').focus()

    close()

    expect(toggle().getAttribute('aria-expanded')).toBe('false')
    expect(document.activeElement).toBe(toggle())
  })

  it('gives the focus back after a press on ground that can take the focus itself', () => {
    render(<div tabIndex={-1} data-testid="ground"><Harness /></div>)
    fireEvent.click(toggle())
    act(() => button('Now').focus())
    const ground = screen.getByTestId('ground')

    // As a browser does it: the press moves the focus before the click arrives.
    fireEvent.pointerDown(ground)
    act(() => ground.focus())
    expect(toggle().getAttribute('aria-expanded')).toBe('true')
    fireEvent.click(ground)

    expect(toggle().getAttribute('aria-expanded')).toBe('false')
    expect(document.activeElement).toBe(toggle())
  })

  it('waits for the click before it closes, so that a pressed control does not move away', () => {
    renderOpen(<><Harness /><button type="button">Search</button></>)
    act(() => button('Now').focus())

    fireEvent.pointerDown(button('Search'))
    act(() => button('Search').focus())
    expect(toggle().getAttribute('aria-expanded')).toBe('true')
    fireEvent.click(button('Search'))

    expect(toggle().getAttribute('aria-expanded')).toBe('false')
    expect(document.activeElement).toBe(button('Search'))
  })

  describe('a press that brings no click', () => {
    const search = () => button('Search')
    const ground = () => screen.getByTestId('ground')
    const isOpen = () => toggle().getAttribute('aria-expanded') === 'true'

    function open() {
      renderOpen(
        <div tabIndex={-1} data-testid="ground">
          <Harness initial={at('2026-12-28', '21:45')} />
          <button type="button">Search</button>
        </div>,
      )
      act(() => button('Now').focus())
    }
    function press(target: HTMLElement) {
      fireEvent.pointerDown(target)
      act(() => target.focus())
      expect(isOpen()).toBe(true)
    }

    it('lets Escape close it from where the focus is now, and gives the focus back', () => {
      open()
      press(search())

      fireEvent.keyDown(search(), { key: 'Escape' })

      expect(isOpen()).toBe(false)
      expect(document.activeElement).toBe(toggle())
    })

    it('lets Tab close it, and leaves the focus to the person', () => {
      open()
      press(search())

      fireEvent.keyDown(search(), { key: 'Tab' })

      expect(isOpen()).toBe(false)
      expect(document.activeElement).toBe(search())
    })

    it('closes when the focus goes to another control after a press in the choice', () => {
      open()
      fireEvent.pointerDown(days()[1])
      act(() => search().focus())

      expect(isOpen()).toBe(false)
      expect(document.activeElement).toBe(search())
    })

    it.each([['another control', search], ['ground', ground]])('closes with a right click on %s', (_, target) => {
      open()
      fireEvent.pointerDown(target(), { button: 2 })
      act(() => target().focus())
      fireEvent.contextMenu(target())

      expect(isOpen()).toBe(false)
      expect(document.activeElement).toBe(target())
    })

    it('closes when the browser takes over a press that took the focus', () => {
      open()
      press(search())
      fireEvent.pointerCancel(search())

      expect(isOpen()).toBe(false)
    })

    it('stays usable after its days were scrolled with a finger', () => {
      open()
      fireEvent.pointerDown(days()[3], { pointerType: 'touch' })
      fireEvent.pointerCancel(days()[3], { pointerType: 'touch' })
      fireEvent.click(days()[1])

      expect(isOpen()).toBe(true)
      expect(checked()).toEqual([days()[1]])
      fireEvent.keyDown(days()[1], { key: 'Escape' })
      expect(isOpen()).toBe(false)
    })

    // Safari gives the focus of a pressed button to the ground around it.
    it('stays open when a press in it takes the focus to the ground, also for the keys after it', () => {
      open()
      fireEvent.pointerDown(days()[1])
      act(() => ground().focus())
      expect(isOpen()).toBe(true)

      fireEvent.click(days()[1])
      fireEvent.keyDown(ground(), { key: 'Tab' })

      expect(isOpen()).toBe(true)
      expect(checked()).toEqual([days()[1]])
    })

    it('stays open while another window has the focus', () => {
      open()
      fireEvent.blur(button('Now'))

      expect(isOpen()).toBe(true)
    })
  })

  it('only closes when "Now" is chosen again', () => {
    const onChange = vi.fn()
    renderOpen(<Harness onChange={onChange} />)

    fireEvent.click(button('Now'))

    expect(onChange).not.toHaveBeenCalled()
    expect(toggle().getAttribute('aria-expanded')).toBe('false')
    expect(document.activeElement).toBe(toggle())
  })

  it('brings the choice into view when it opens and when it grows', () => {
    const scrolled = vi.fn()
    Element.prototype.scrollIntoView = scrolled
    try {
      render(<Harness />)
      expect(scrolled).not.toHaveBeenCalled()
      fireEvent.click(toggle())
      expect(scrolled.mock.calls).toEqual([[{ block: 'nearest' }]])
      expect(scrolled.mock.contexts).toEqual([document.querySelector('.planner-when-choice')])

      fireEvent.click(button('Other time'))
      expect(scrolled).toHaveBeenCalledTimes(2)
    } finally {
      delete (Element.prototype as Partial<Element>).scrollIntoView
    }
  })

  it('leaves the focus on another control that was clicked or reached by Tab', () => {
    renderOpen(<><Harness /><input aria-label="Other" /></>)
    const other = screen.getByRole('textbox', { name: 'Other' })
    act(() => other.focus())
    fireEvent.click(other)
    expect(toggle().getAttribute('aria-expanded')).toBe('false')
    expect(document.activeElement).toBe(other)

    fireEvent.click(toggle())
    act(() => button('Now').focus())
    fireEvent.keyDown(button('Now'), { key: 'Tab' })
    act(() => other.focus())
    // It would cover what has the focus now.
    expect(toggle().getAttribute('aria-expanded')).toBe('false')
    expect(document.activeElement).toBe(other)
  })

  it('has "Now" active by default and no day or time controls', () => {
    renderOpen(<Harness />)

    expect(button('Now').getAttribute('aria-pressed')).toBe('true')
    expect(button('Other time').getAttribute('aria-pressed')).toBe('false')
    expect(screen.queryByRole('radiogroup')).toBeNull()
    expect(screen.queryByRole('combobox')).toBeNull()
  })

  it.each([
    ['21:42', EVENING, '21:45'],
    ['21:45', new Date('2026-12-28T20:45:00Z'), '21:45'],
    ['23:58', new Date('2026-12-28T22:58:00Z'), '23:55'],
  ])('at %s Berlin time proposes today rounded to 5 minutes', (_, now, time) => {
    const onChange = vi.fn()
    renderOpen(<Harness now={now} onChange={onChange} />)
    fireEvent.click(button('Other time'))

    expect(onChange).toHaveBeenCalledExactlyOnceWith(at('2026-12-28', time))
  })

  it('proposes the first covered day when the schedule has not started', () => {
    const onChange = vi.fn()
    renderOpen(<Harness coverage={{ min: '2027-01-01', max: '2027-01-03' }} onChange={onChange} />)
    fireEvent.click(button('Other time'))

    expect(onChange).toHaveBeenCalledWith(at('2027-01-01', '21:45'))
    expect(days()).toHaveLength(3)
  })

  it('offers only covered days, naming today and tomorrow', () => {
    renderOpen(<Harness />)
    fireEvent.click(button('Other time'))

    const labels = days().map((day) => day.textContent)
    expect(labels).toHaveLength(7)
    expect(labels.slice(0, 2)).toEqual(['Today', 'Tomorrow'])
    expect(labels[2]).toContain('30')
    expect(labels[6]).toContain('3')
  })

  it.each([
    ['en', 'Sat 2 Jan'],
    ['de', 'Sa., 2. Jan.'],
    ['pt', 'sáb., 2 de jan.'],
  ] as const)('writes the month of a day, so that 2 January cannot be read as 1 February (%s)', (locale, label) => {
    renderOpen(<I18nProvider locale={locale}><Harness initial={at('2026-12-28', '21:45')} /></I18nProvider>)
    const labels = screen.getAllByRole('radio').map((day) => day.textContent ?? '')

    expect(labels[5]).toBe(label)
    expect(labels.filter((text) => /\d+\s*[/.-]\s*\d+/.test(text))).toEqual([])
  })

  it('offers hours 00 to 23 and minutes in steps of 5, without typed inputs', () => {
    const { container } = renderOpen(<Harness initial={at('2026-12-28', '21:45')} />)

    expect(values('Hour')).toHaveLength(24)
    expect([values('Hour')[0], values('Hour')[23]]).toEqual(['00', '23'])
    expect(values('Minute')).toEqual(['00', '05', '10', '15', '20', '25', '30', '35', '40', '45', '50', '55'])
    expect([select('Hour').value, select('Minute').value]).toEqual(['21', '45'])
    expect(container.querySelector('input, textarea')).toBeNull()
  })

  it('changes hour, minute and day independently', () => {
    const onChange = vi.fn()
    renderOpen(<Harness initial={at('2026-12-28', '21:45')} onChange={onChange} />)

    fireEvent.change(select('Hour'), { target: { value: '06' } })
    fireEvent.change(select('Minute'), { target: { value: '10' } })
    fireEvent.click(days()[1])

    expect(onChange.mock.calls).toEqual([
      [at('2026-12-28', '06:45')],
      [at('2026-12-28', '06:10')],
      [at('2026-12-29', '06:10')],
    ])
  })

  it('shows a minute that is not a multiple of 5 without changing it', () => {
    const onChange = vi.fn()
    renderOpen(<Harness initial={at('2026-12-28', '23:59')} onChange={onChange} />)

    expect(select('Minute').value).toBe('59')
    expect(values('Minute').slice(-2)).toEqual(['55', '59'])
    expect(onChange).not.toHaveBeenCalled()
  })

  it('has a single Tab stop in the day strip and moves with the arrow keys', () => {
    renderOpen(<Harness initial={at('2026-12-28', '21:45')} />)
    expect(tabStops()).toEqual(checked())
    expect(checked()).toEqual([days()[0]])

    fireEvent.keyDown(days()[0], { key: 'ArrowRight' })
    expect(checked()).toEqual([days()[1]])
    expect(tabStops()).toEqual([days()[1]])
    expect(document.activeElement).toBe(days()[1])

    fireEvent.keyDown(days()[1], { key: 'ArrowLeft' })
    fireEvent.keyDown(days()[0], { key: 'ArrowLeft' })
    expect(checked()).toEqual([days()[6]])
    fireEvent.keyDown(days()[6], { key: 'Home' })
    expect(checked()).toEqual([days()[0]])
    fireEvent.keyDown(days()[0], { key: 'End' })
    expect(checked()).toEqual([days()[6]])
  })

  it('keeps a chosen day visible after midnight passes it', () => {
    const value = at('2026-12-28', '21:45')
    const { rerender } = renderOpen(<DepartureChooser coverage={COVERAGE} value={value} now={EVENING} onChange={() => {}} />)
    rerender(
      <DepartureChooser coverage={COVERAGE} value={value} now={new Date('2026-12-28T23:30:00Z')} onChange={() => {}} />,
    )

    expect(days()[1].textContent).toBe('Today')
    expect(checked()).toEqual([days()[0]])
    expect(tabStops()).toEqual([days()[0]])
  })

  it('cannot choose another time once the schedule has ended', () => {
    renderOpen(<Harness coverage={{ min: '2026-12-01', max: '2026-12-27' }} />)

    expect(button('Other time').disabled).toBe(true)
  })

  describe('with arriving', () => {
    const arrive = (serviceDate: string, time: string): DepartureChoice => ({ kind: 'arrive', serviceDate, time })
    const kinds = () => Array.from(document.querySelectorAll<HTMLButtonElement>('.planner-kinds button'))
    const pressed = () => kinds().filter((kind) => kind.getAttribute('aria-pressed') === 'true').map((kind) => kind.textContent)

    it('offers it as the third kind, and only where it is asked for', () => {
      const { unmount } = renderOpen(<Harness arrival />)
      expect(kinds().map((kind) => kind.textContent)).toEqual(['Now', 'Leave at', 'Arrive by'])
      expect(pressed()).toEqual(['Now'])
      unmount()

      renderOpen(<Harness />)
      expect(kinds().map((kind) => kind.textContent)).toEqual(['Now', 'Other time'])
    })

    it.each([['en', 'Time'], ['de', 'Zeit'], ['pt', 'Horário']] as const)('groups the kinds as the time, whatever is chosen (%s)', (locale, name) => {
      renderOpen(<I18nProvider locale={locale}><Harness arrival /></I18nProvider>)

      expect(within(screen.getByRole('group', { name })).getAllByRole('button')).toEqual(kinds())
      fireEvent.click(kinds()[2])
      expect(within(screen.getByRole('group', { name })).getAllByRole('button')).toEqual(kinds())
    })

    it.each([
      ['de', ['Jetzt', 'Abfahrt um', 'Ankunft bis'], 'Ankunft bis morgen, 09:00', 'Ankunft bis Sa., 2. Jan., 09:00'],
      ['pt', ['Agora', 'Sair às', 'Chegar até'], 'Chegar até amanhã, 09:00', 'Chegar até sáb., 2 de jan., 09:00'],
    ] as const)('speaks %s', (locale, names, tomorrow, later) => {
      renderOpen(<I18nProvider locale={locale}><Harness arrival initial={arrive('2026-12-29', '09:00')} /></I18nProvider>)
      expect(kinds().map((kind) => kind.textContent)).toEqual(names)
      expect(toggle().textContent).toBe(tomorrow)

      fireEvent.click(screen.getAllByRole('radio')[5])
      expect(toggle().textContent).toBe(later)
    })

    it('keeps the day and the time between leaving and arriving', () => {
      const onChange = vi.fn()
      renderOpen(<Harness arrival initial={at('2026-12-30', '06:10')} onChange={onChange} />)

      fireEvent.click(button('Arrive by'))
      expect(onChange).toHaveBeenLastCalledWith(arrive('2026-12-30', '06:10'))
      expect(pressed()).toEqual(['Arrive by'])
      expect(checked()).toEqual([days()[2]])
      expect([select('Hour').value, select('Minute').value]).toEqual(['06', '10'])

      fireEvent.click(button('Leave at'))
      expect(onChange).toHaveBeenLastCalledWith(at('2026-12-30', '06:10'))
      expect(onChange).toHaveBeenCalledTimes(2)
    })

    it.each<[string, string, { min: string; max: string }, DepartureChoice]>([
      ['21:42', '2026-12-28T20:42:00Z', COVERAGE, arrive('2026-12-28', '22:45')],
      ['21:45', '2026-12-28T20:45:30Z', COVERAGE, arrive('2026-12-28', '22:45')],
      ['22:56, over midnight', '2026-12-28T21:56:00Z', COVERAGE, arrive('2026-12-29', '00:00')],
      ['23:58, over midnight', '2026-12-28T22:58:00Z', COVERAGE, arrive('2026-12-29', '01:00')],
      ['22:50 on the last day', '2026-12-28T21:50:00Z', { min: '2026-12-01', max: '2026-12-28' }, arrive('2026-12-28', '23:50')],
      ['23:20 on the last day', '2026-12-28T22:20:00Z', { min: '2026-12-01', max: '2026-12-28' }, arrive('2026-12-28', '23:55')],
      ['23:20 on the day before the first', '2026-12-31T22:20:00Z', { min: '2027-01-01', max: '2027-01-03' }, arrive('2027-01-01', '00:20')],
      ['21:42 days before the first', '2026-12-28T20:42:00Z', { min: '2027-01-01', max: '2027-01-03' }, arrive('2027-01-01', '22:45')],
      ['01:30 when the clock goes on by an hour', '2027-03-28T00:30:00Z', { min: '2027-03-01', max: '2027-04-01' }, arrive('2027-03-28', '03:30')],
    ])('from "Now" at %s proposes an hour later', (_, now, coverage, proposed) => {
      const onChange = vi.fn()
      renderOpen(<Harness arrival now={new Date(now)} coverage={coverage} onChange={onChange} />)
      fireEvent.click(button('Arrive by'))

      expect(onChange).toHaveBeenCalledExactlyOnceWith(proposed)
      expect(checked()).toHaveLength(1)
    })

    it('changes nothing when the chosen kind is pressed again', () => {
      const onChange = vi.fn()
      renderOpen(<Harness arrival initial={arrive('2026-12-29', '09:00')} onChange={onChange} />)

      fireEvent.click(button('Arrive by'))

      expect(onChange).not.toHaveBeenCalled()
      expect(toggle().getAttribute('aria-expanded')).toBe('true')
    })

    it.each([['at', at], ['arrive', arrive]])('moves through the days with the arrow keys and keeps the kind: %s', (_, choice) => {
      const onChange = vi.fn()
      renderOpen(<Harness arrival initial={choice('2026-12-28', '21:45')} onChange={onChange} />)

      fireEvent.keyDown(days()[0], { key: 'ArrowRight' })
      expect(document.activeElement).toBe(days()[1])
      fireEvent.keyDown(days()[1], { key: 'End' })
      fireEvent.change(select('Hour'), { target: { value: '06' } })

      expect(onChange.mock.calls).toEqual([
        [choice('2026-12-29', '21:45')], [choice('2027-01-03', '21:45')], [choice('2027-01-03', '06:45')],
      ])
    })

    it('keeps a chosen day to arrive visible after midnight passes it', () => {
      const props = { arrival: true, coverage: COVERAGE, value: arrive('2026-12-28', '23:55'), onChange: () => {} }
      const { rerender } = renderOpen(<DepartureChooser {...props} now={EVENING} />)
      rerender(<DepartureChooser {...props} now={new Date('2026-12-28T23:30:00Z')} />)

      expect(checked()).toEqual([days()[0]])
      expect(days()[1].textContent).toBe('Today')
    })

    it('offers neither once the schedule has ended', () => {
      renderOpen(<Harness arrival coverage={{ min: '2026-12-01', max: '2026-12-27' }} />)

      expect(kinds().map((kind) => kind.disabled)).toEqual([false, true, true])
    })
  })
})
