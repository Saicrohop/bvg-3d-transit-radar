// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { I18nProvider, type Locale } from '../i18n'
import type { JourneyDraft } from './favorites'
import { JourneyForm } from './JourneyForm'

const DRAFT: JourneyDraft = {
  name: 'U Nollendorfplatz → S+U Alexanderplatz Bhf',
  origin: { stationId: 'de:nollen', name: 'U Nollendorfplatz (Berlin)' },
  destination: { stationId: 'de:alex', name: 'S+U Alexanderplatz Bhf (Berlin)' },
  lines: [
    { agencyId: '796', mode: 'u_bahn', shortName: 'U2', directionId: 1, headsign: 'Pankow' },
    { agencyId: null, mode: 'bus', shortName: null, directionId: null, headsign: null },
  ],
  time: '08:02',
  days: [1, 2, 3, 4, 5],
}

function setup({ draft = DRAFT, allowReturn = true, locale = 'en' as Locale } = {}) {
  const onSave = vi.fn()
  const onCancel = vi.fn()
  render(
    <I18nProvider locale={locale}>
      <JourneyForm label="Save journey" draft={draft} names={['Nollendorfplatz', 'Alexanderplatz']} allowReturn={allowReturn} onSave={onSave} onCancel={onCancel} />
    </I18nProvider>,
  )
  return { onSave, onCancel }
}

const button = (name: string) => screen.getByRole<HTMLButtonElement>('button', { name })
const click = (name: string) => fireEvent.click(button(name))
const nameField = () => screen.getByRole<HTMLInputElement>('textbox', { name: 'Name' })
const select = (name: string) => screen.getByRole<HTMLSelectElement>('combobox', { name })
const dayButtons = (group = 'Days') => within(screen.getByRole('group', { name: group })).getAllByRole('button')
const pressed = () => dayButtons().map((day) => day.getAttribute('aria-pressed') === 'true')

afterEach(cleanup)

describe('JourneyForm', () => {
  it('starts with the draft, showing the route and its lines', () => {
    setup()

    expect(screen.getByText('Nollendorfplatz → Alexanderplatz')).toBeTruthy()
    expect(screen.getAllByRole('listitem').map((line) => line.textContent)).toEqual(['U2 → Pankow', 'Bus'])
    expect(nameField().value).toBe(DRAFT.name)
    expect(nameField().maxLength).toBe(60)
    expect(document.activeElement).toBe(nameField())
    expect([select('Hour').value, select('Minute').value]).toEqual(['08', '02'])
    expect(dayButtons().map((day) => day.textContent)).toEqual(['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'])
    expect(dayButtons().map((day) => day.getAttribute('aria-label')))
      .toEqual(['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'])
    expect(pressed()).toEqual([true, true, true, true, true, false, false])
  })

  it('shows the destination of a line short and saves it as it was', () => {
    const lines = [{ ...DRAFT.lines[0], headsign: 'S+U Pankow (Berlin)' }]
    const { onSave } = setup({ draft: { ...DRAFT, lines } })

    expect(screen.getByRole('listitem').textContent).toBe('U2 → Pankow')
    click('Save')
    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ lines }), false)
  })

  it.each([
    ['de', 'Tage', 'Mo', 'Montag'],
    ['pt', 'Dias', 'seg.', 'segunda-feira'],
  ] as const)('names the days in %s, Monday first', (locale, group, short, long) => {
    setup({ locale })
    const monday = dayButtons(group)[0]

    expect([monday.textContent, monday.getAttribute('aria-label')]).toEqual([short, long])
  })

  it('hands over the draft as edited, with and without the return', () => {
    const { onSave } = setup()
    fireEvent.change(nameField(), { target: { value: '  Home → Work  ' } })
    fireEvent.change(select('Hour'), { target: { value: '07' } })
    click('Saturday')
    click('Monday')

    click('Save')
    click('Save and create the return')

    const edited = { ...DRAFT, name: 'Home → Work', time: '07:02', days: [2, 3, 4, 5, 6] }
    expect(onSave.mock.calls).toEqual([[edited, false], [edited, true]])
  })

  it('keeps a time off the 5-minute grid', () => {
    const { onSave } = setup()
    click('Save')

    expect(onSave.mock.calls[0][0].time).toBe('08:02')
  })

  it.each(['', '   '])('goes back to the suggested name when the name is %j', (name) => {
    const { onSave } = setup()
    fireEvent.change(nameField(), { target: { value: name } })
    click('Save')

    expect(onSave.mock.calls[0][0].name).toBe(DRAFT.name)
  })

  it('cuts a long suggested name to 60 characters', () => {
    const { onSave } = setup({ draft: { ...DRAFT, name: `${'a'.repeat(59)} → b` } })
    expect(nameField().value).toBe(`${'a'.repeat(59)} `)
    fireEvent.change(nameField(), { target: { value: '' } })
    click('Save')

    expect(onSave.mock.calls[0][0].name).toBe('a'.repeat(59))
  })

  it('cannot save without a day, and says why', () => {
    const { onSave } = setup()
    expect(screen.queryByText('Choose at least one day.')).toBeNull()
    for (const day of ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday']) click(day)

    expect(screen.getByText('Choose at least one day.')).toBeTruthy()
    expect(button('Save').disabled).toBe(true)
    expect(button('Save and create the return').disabled).toBe(true)
    fireEvent.submit(nameField().closest('form')!)
    expect(onSave).not.toHaveBeenCalled()

    click('Sunday')
    expect(button('Save').disabled).toBe(false)
    expect(screen.queryByText('Choose at least one day.')).toBeNull()
  })

  it('cancels without saving', () => {
    const { onSave, onCancel } = setup()
    click('Cancel')

    expect(onCancel).toHaveBeenCalledOnce()
    expect(onSave).not.toHaveBeenCalled()
  })

  it('does not offer the return when it is not allowed', () => {
    setup({ allowReturn: false })

    expect(screen.queryByRole('button', { name: 'Save and create the return' })).toBeNull()
    expect(button('Save')).toBeTruthy()
  })
})
