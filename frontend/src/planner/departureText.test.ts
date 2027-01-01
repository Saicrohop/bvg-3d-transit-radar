import { describe, expect, it } from 'vitest'

import { createTranslator, type Locale } from '../i18n/core'
import { dayOutOfCoverage, searchText, type DepartureChoice } from './departureText'
import { NO_OPTIONS, type SearchOptions } from './useJourneySearch'

// 2026-12-28 21:42 in Berlin.
const NOW = new Date('2026-12-28T20:42:00Z')
const TOMORROW = { serviceDate: '2026-12-29', time: '09:00' }
const BOTH: SearchOptions = { fewerChanges: true, withoutBus: true }

const text = (departure: DepartureChoice, options = NO_OPTIONS, locale: Locale = 'en') =>
  searchText({ departure, options }, NOW, locale, createTranslator(locale))

describe('dayOutOfCoverage', () => {
  const coverage = { min: '2026-10-15', max: '2026-12-12' }
  it.each([
    ['2026-10-14', true], ['2026-10-15', false], ['2026-12-12', false], ['2026-12-13', true],
  ])('says it of %s: %s', (serviceDate, expected) => {
    for (const kind of ['at', 'arrive'] as const) {
      expect(dayOutOfCoverage({ kind, serviceDate, time: '08:00' }, coverage)).toBe(expected)
      expect(dayOutOfCoverage({ kind, serviceDate, time: '08:00' }, null)).toBe(false)
    }
  })

  it('says nothing of "now"', () => {
    expect(dayOutOfCoverage({ kind: 'now' }, coverage)).toBe(false)
  })
})

describe('searchText', () => {
  it('says when, and nothing of options that are off', () => {
    expect(text({ kind: 'now' })).toBe('Leave now')
    expect(text({ kind: 'at', ...TOMORROW })).toBe('Tomorrow, 09:00')
    expect(text({ kind: 'arrive', ...TOMORROW })).toBe('Arrive by tomorrow, 09:00')
    expect(text({ kind: 'arrive', ...TOMORROW, serviceDate: '2026-12-28' })).toBe('Arrive by today, 09:00')
    // The name of a day keeps its capital.
    expect(text({ kind: 'arrive', ...TOMORROW, serviceDate: '2027-01-02' })).toBe('Arrive by Sat 2 Jan, 09:00')
  })

  it('adds the options in use', () => {
    expect(text({ kind: 'now' }, { fewerChanges: true, withoutBus: false })).toBe('Leave now, fewer changes')
    expect(text({ kind: 'at', ...TOMORROW }, { fewerChanges: false, withoutBus: true })).toBe('Tomorrow, 09:00, without buses')
  })

  it.each([
    ['en', 'Arrive by tomorrow, 09:00, fewer changes, without buses'],
    ['de', 'Ankunft bis morgen, 09:00, weniger Umstiege, ohne Bus'],
    ['pt', 'Chegar até amanhã, 09:00, menos trocas, sem ônibus'],
  ] as const)('speaks %s', (locale, said) => {
    expect(text({ kind: 'arrive', ...TOMORROW }, BOTH, locale)).toBe(said)
  })
})
