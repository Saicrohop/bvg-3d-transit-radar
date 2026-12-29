// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { I18nProvider } from '../i18n'
import { LanguageSelector } from './LanguageSelector'

// Node's own global shadows jsdom's storage, so it is stubbed to keep the output clean.
beforeEach(() => vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {} }))

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('LanguageSelector', () => {
  const pressed = () =>
    screen.getAllByRole('button').map(button => button.getAttribute('aria-pressed'))

  it('offers the three languages in a named group', () => {
    render(
      <I18nProvider locale="en">
        <LanguageSelector />
      </I18nProvider>,
    )
    const group = screen.getByRole('group', { name: 'Language' })
    for (const [name, code] of [['English', 'EN'], ['Deutsch', 'DE'], ['Português', 'PT']]) {
      expect(within(group).getByRole('button', { name }).textContent).toBe(code)
    }
    expect(pressed()).toEqual(['true', 'false', 'false'])
  })

  it('marks the chosen language and renames the group in it', () => {
    render(
      <I18nProvider locale="en">
        <LanguageSelector />
      </I18nProvider>,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Português' }))
    expect(screen.getByRole('group', { name: 'Idioma' })).toBeTruthy()
    expect(pressed()).toEqual(['false', 'false', 'true'])
  })
})
