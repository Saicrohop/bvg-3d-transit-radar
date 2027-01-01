// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { I18nProvider, type Locale } from '../i18n'
import { JourneyDetail } from './JourneyDetail'
import type { JourneyItem } from './journeyFormat'
import { locatedJourneyFixture, twoLegSuggestionFixture } from './testFixtures'

const journey = locatedJourneyFixture.direct_journeys[0]
const first: JourneyItem = { kind: 'direct', journey }

afterEach(cleanup)

describe('JourneyDetail', () => {
  it('says what comes next if the chosen journey is missed', () => {
    const later: JourneyItem = {
      kind: 'direct', journey: { ...journey, departure_time: '08:12:00', arrival_time: '08:28:30' },
    }
    const missed = (next: JourneyItem | null, locale: Locale = 'en') => (
      <I18nProvider locale={locale}><JourneyDetail item={first} next={next} /></I18nProvider>
    )
    const { rerender } = render(missed(later))
    expect(screen.getByText('If you miss it: U2 at 08:12, arrives 08:28 (10 min later)')).toBeTruthy()

    rerender(missed({ kind: 'transfer', suggestion: twoLegSuggestionFixture }))
    expect(screen.getByText('If you miss it: U2 + S1 at 08:02, arrives 08:20 (2 min later)')).toBeTruthy()

    rerender(missed({ ...later, journey: { ...later.journey, arrival_time: '08:18:00' } } as JourneyItem))
    expect(screen.getByText('If you miss it: U2 at 08:12, arrives 08:18')).toBeTruthy()

    rerender(missed(null))
    expect(screen.queryByText(/If you miss it/)).toBeNull()
  })

  it.each([
    ['de', 'Falls du diese Verbindung verpasst: U2 um 08:12, Ankunft 08:28 (10 min später)'],
    ['pt', 'Se você perder esta viagem: U2, saída 08:12, chegada 08:28 (10 min depois)'],
  ] as const)('says it in %s', (locale, text) => {
    const later: JourneyItem = {
      kind: 'direct', journey: { ...journey, departure_time: '08:12:00', arrival_time: '08:28:30' },
    }
    render(<I18nProvider locale={locale}><JourneyDetail item={first} next={later} /></I18nProvider>)

    expect(screen.getByText(text)).toBeTruthy()
  })

  /** U2 and S1, from 08:02 to 08:20, with this estimate at the change; without one the field is absent. */
  const changing = (estimated_transfer_seconds?: number | null): JourneyItem => {
    const [transfer] = twoLegSuggestionFixture.transfers
    const changed = estimated_transfer_seconds === undefined ? transfer : { ...transfer, estimated_transfer_seconds }
    return { kind: 'transfer', suggestion: { ...twoLegSuggestionFixture, transfers: [changed] } }
  }
  const sentence = (item: JourneyItem, next: JourneyItem, locale: Locale = 'en') => {
    cleanup()
    const { container } = render(
      <I18nProvider locale={locale}><JourneyDetail item={item} next={next} /></I18nProvider>,
    )
    return container.querySelector('.planner-missed')?.textContent
  }
  /** Arrives before the next one does, so that the sentence says how much later that is. */
  const sooner: JourneyItem = { kind: 'direct', journey: { ...journey, arrival_time: '08:15:00' } }

  it.each<[Locale, string]>([
    ['en', 'If you miss it: U2 + S1 at 08:02, arrives 08:20 (5 min later) · estimated change'],
    ['de', 'Falls du diese Verbindung verpasst: U2 + S1 um 08:02, Ankunft 08:20 (5 min später) · Umstieg geschätzt'],
    ['pt', 'Se você perder esta viagem: U2 + S1, saída 08:02, chegada 08:20 (5 min depois) · troca estimada'],
  ])('marks what comes next when one of its changes is estimated (%s)', (locale, text) => {
    expect(sentence(sooner, changing(420), locale)).toBe(text)
  })

  it('marks it also when it arrives no later', () => {
    const later: JourneyItem = { kind: 'direct', journey: { ...journey, arrival_time: '08:30:00' } }

    expect(sentence(later, changing(420))).toBe('If you miss it: U2 + S1 at 08:02, arrives 08:20 · estimated change')
  })

  it.each([
    ['its change is official', null],
    ['an older planner says nothing of its change', undefined],
  ])('does not mark what comes next when %s, also if the chosen journey has an estimate', (_, seconds) => {
    const text = 'If you miss it: U2 + S1 at 08:02, arrives 08:20'

    expect(sentence(sooner, changing(seconds))).toBe(`${text} (5 min later)`)
    expect(sentence(changing(420), changing(seconds))).toBe(text)
  })

  it.each([
    ['the day before the searched one', '23:22:00', '23:46:00', 'U2 at 23:50, arrives 00:06 +1 (20 min later)'],
    ['the searched day', '24:02:00', '24:05:00', 'U2 at 00:12, arrives 00:28 (23 min later)'],
  ])('counts what comes next from the day the missed journey leaves: %s', (_, departure_time, arrival_time, text) => {
    const night = (departure: string, arrival: string): JourneyItem => ({
      kind: 'direct', searchedServiceDate: '2026-11-04',
      journey: { ...journey, service_date: '2026-11-03', departure_time: departure, arrival_time: arrival },
    })
    const next = departure_time < '24' ? night('23:50:00', '24:06:00') : night('24:12:00', '24:28:00')
    render(
      <I18nProvider locale="en"><JourneyDetail item={night(departure_time, arrival_time)} next={next} /></I18nProvider>,
    )

    expect(screen.getByText(`If you miss it: ${text}`)).toBeTruthy()
  })

  it.each([
    ['en', 'This is the latest departure we found that arrives by 09:00.'],
    ['de', 'Das ist die späteste Abfahrt, die wir mit Ankunft bis 09:00 gefunden haben.'],
    ['pt', 'Esta é a saída mais tarde que encontramos com chegada até 09:00.'],
  ] as const)('says that it is the last one found in time, where the next one would be (%s)', (locale, text) => {
    const { container } = render(
      <I18nProvider locale={locale}><JourneyDetail item={first} lastInTime="09:00" /></I18nProvider>,
    )

    expect(container.querySelector('.planner-missed')?.textContent).toBe(text)
  })

  it('has no start for a journey that cannot be followed', () => {
    render(<I18nProvider locale="en"><JourneyDetail item={first} /></I18nProvider>)
    expect(screen.queryByRole('button', { name: 'Start journey' })).toBeNull()
  })

  it('shows the start, the stops, then what comes next, then the actions, and no map', () => {
    const onStart = vi.fn()
    const { container } = render(
      <I18nProvider locale="en">
        <JourneyDetail
          item={first}
          next={{ kind: 'transfer', suggestion: twoLegSuggestionFixture }}
          onStart={onStart}
          actions={<button type="button">Other</button>}
        />
      </I18nProvider>,
    )
    const order = [
      screen.getByRole('button', { name: 'Start journey' }),
      container.querySelector('.planner-timeline')!,
      screen.getByText(/^If you miss it/),
      screen.getByRole('button', { name: 'Other' }),
    ]

    fireEvent.click(order[0])
    expect(onStart).toHaveBeenCalledOnce()
    expect(container.querySelectorAll('.planner-stop-name').length).toBeGreaterThan(1)
    for (const [index, element] of order.slice(1).entries()) {
      expect(order[index].compareDocumentPosition(element)).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
    }
    expect(container.querySelector('.planner-map')).toBeNull()
  })
})
