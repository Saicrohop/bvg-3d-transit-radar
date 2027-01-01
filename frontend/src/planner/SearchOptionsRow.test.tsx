// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'

import { I18nProvider } from '../i18n'
import { SearchOptionsRow } from './SearchOptionsRow'
import { NO_OPTIONS } from './useJourneySearch'

afterEach(cleanup)

const states = () => screen.getAllByRole('button').map((one) => one.getAttribute('aria-pressed'))

it.each([
  ['en', 'Options', ['Fewer changes', 'Without buses']],
  ['de', 'Optionen', ['Weniger Umstiege', 'Ohne Bus']],
  ['pt', 'Opções', ['Menos trocas', 'Sem ônibus']],
] as const)('is a named group of two switches (%s)', (locale, name, labels) => {
  render(<I18nProvider locale={locale}><SearchOptionsRow value={NO_OPTIONS} onChange={() => {}} /></I18nProvider>)

  const buttons = within(screen.getByRole('group', { name })).getAllByRole<HTMLButtonElement>('button')
  expect(buttons.map((one) => one.textContent)).toEqual(labels)
  // In the form, a button of another type would search.
  expect(buttons.map((one) => one.type)).toEqual(['button', 'button'])
  // Drawn unseen in bold, so that a press does not change the width.
  expect(buttons.map((one) => one.dataset.label)).toEqual(labels)
})

it('turns each one on and off without the other', () => {
  const onChange = vi.fn()
  const { rerender } = render(<SearchOptionsRow value={NO_OPTIONS} onChange={onChange} />)
  expect(states()).toEqual(['false', 'false'])
  fireEvent.click(screen.getByRole('button', { name: 'Fewer changes' }))
  expect(onChange).toHaveBeenLastCalledWith({ fewerChanges: true, withoutBus: false })

  rerender(<SearchOptionsRow value={{ fewerChanges: true, withoutBus: false }} onChange={onChange} />)
  expect(states()).toEqual(['true', 'false'])
  fireEvent.click(screen.getByRole('button', { name: 'Without buses' }))
  expect(onChange).toHaveBeenLastCalledWith({ fewerChanges: true, withoutBus: true })
  fireEvent.click(screen.getByRole('button', { name: 'Fewer changes' }))
  expect(onChange).toHaveBeenLastCalledWith(NO_OPTIONS)
})
