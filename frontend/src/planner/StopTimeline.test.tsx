// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'

import { I18nProvider, type Locale } from '../i18n'
import type { JourneyItem } from './journeyFormat'
import { StopTimeline } from './StopTimeline'
import { directJourneyFixture, transferItem, transferWithPathFixture } from './testFixtures'
import type { ScheduledTransfer } from './types'

function renderTimeline(item: JourneyItem, locale: Locale = 'en') {
  return render(<I18nProvider locale={locale}><StopTimeline item={item} /></I18nProvider>)
}

const stops = () => screen.getAllByRole('listitem').map((stop) => stop.textContent)

const withTransfer = (over: Partial<ScheduledTransfer>): JourneyItem => ({
  kind: 'transfer',
  suggestion: {
    ...transferWithPathFixture,
    transfers: [{ ...transferWithPathFixture.transfers[0], ...over }],
  },
})

afterEach(cleanup)

describe('StopTimeline', () => {
  it('lists every stop with its scheduled time and platform where there is one', () => {
    renderTimeline(transferItem)

    expect(stops()).toEqual([
      '23:52 U Nollendorfplatz Platform 2',
      '23:54 U Bülowstraße',
      '23:56 U Gleisdreieck',
      '23:58 S+U Potsdamer Platz Platform 3',
      '00:04 +1 S Potsdamer Platz Platform 1',
      '00:07 +1 S Brandenburger Tor',
      '00:10 +1 S Oranienburger Straße',
    ])
    expect(screen.getAllByRole('heading', { level: 2 }).map((heading) => heading.textContent))
      .toEqual(['U2 → Pankow', 'S1 → Oranienburg'])
  })

  it('shows the scheduled gap between the displayed arrival and departure', () => {
    const [first, second] = transferWithPathFixture.legs
    const arriving = first.path_stops.map((stop, index, all) => (
      index === all.length - 1 ? { ...stop, arrival_time: '23:58:50' } : stop
    ))
    renderTimeline({
      kind: 'transfer',
      suggestion: {
        ...transferWithPathFixture,
        legs: [{ ...first, arrival_time: '23:58:50', path_stops: arriving }, second],
        transfers: [{ ...transferWithPathFixture.transfers[0], scheduled_gap_seconds: 310 }],
      },
    })

    expect(stops()[3]).toContain('23:58 ')
    expect(stops()[4]).toContain('00:04 +1')
    expect(screen.getByText('scheduled gap 6 min')).toBeTruthy()
  })

  it('shows the transfer with its scheduled gap and no walking time', () => {
    const { container } = renderTimeline(withTransfer({ scheduled_gap_seconds: 419 }))

    expect(screen.getByText('Transfer at S+U Potsdamer Platz')).toBeTruthy()
    expect(screen.getByText('scheduled gap 6 min')).toBeTruthy()
    expect(container.textContent).not.toContain('walk')
  })

  it('shows the pathway walking time from the timetable data', () => {
    renderTimeline(withTransfer({ pathway_traversal_seconds: 61 }))

    expect(screen.getByText('walk about 2 min (timetable data)')).toBeTruthy()
  })

  it.each<[Locale, string]>([
    ['en', 'If you miss the S1: S2 + 100 at 00:14 +1, arrives 00:25 +1'],
    ['de', 'Falls du S1 verpasst: S2 + 100 um 00:14 +1, Ankunft 00:25 +1'],
    ['pt', 'Se você perder S1: S2 + 100, saída 00:14 +1, chegada 00:25 +1'],
  ])('says what to take after a missed connection (%s)', (locale, text) => {
    const after = {
      service_date: '2026-11-03', departure_time: '24:14:00', arrival_time: '24:25:00',
      from_stop_id: 'de:transfer-b', from_stop_name: 'S Potsdamer Platz', from_platform_code: '1',
      lines: [
        { route_short_name: 'S2', route_mode: 's_bahn' as const, route_color: null },
        { route_short_name: '100', route_mode: 'bus' as const, route_color: null },
      ],
    }
    renderTimeline(withTransfer({ if_missed: after }), locale)
    expect(screen.getByText(text)).toBeTruthy()

    if (locale !== 'en') return
    cleanup()
    // Another platform of the same station, then another stop.
    renderTimeline(withTransfer({ if_missed: { ...after, from_stop_id: 'x', from_platform_code: '4' } }))
    expect(screen.getByText(`${text} · Platform 4`)).toBeTruthy()
    cleanup()
    renderTimeline(withTransfer({
      if_missed: { ...after, from_stop_id: 'x', from_stop_name: 'Ebertstr.', from_platform_code: null },
    }))
    expect(screen.getByText(new RegExp(`^${text.replaceAll('+', '\\+')} · .*Ebertstr\\.`))).toBeTruthy()
  })

  it('says when nothing good follows a missed connection, and nothing while that is unknown', () => {
    renderTimeline(withTransfer({ if_missed: null }))
    expect(screen.getByText('If you miss the S1: no good connection found after it')).toBeTruthy()
    cleanup()
    renderTimeline(withTransfer({}))
    expect(screen.queryByText(/If you miss/)).toBeNull()
  })

  it('falls back to boarding and alighting stops when path stops are missing', () => {
    renderTimeline({ kind: 'direct', journey: directJourneyFixture.direct_journeys[0] })

    expect(stops()).toEqual([
      '08:02 U Nollendorfplatz (Berlin) Platform 4',
      '08:18 S+U Alexanderplatz Bhf (Berlin) Platform 2',
    ])
  })

  it('shows times of a previous-day night trip on the searched day', () => {
    renderTimeline({
      kind: 'direct',
      searchedServiceDate: '2026-11-04',
      journey: { ...directJourneyFixture.direct_journeys[0], departure_time: '24:40:00', arrival_time: '25:00:00' },
    })

    expect(stops()[0]).toContain('00:40 U Nollendorfplatz')
  })

  it('names the mode of a line without a short name, with the German platform word', () => {
    renderTimeline(
      { kind: 'direct', journey: { ...directJourneyFixture.direct_journeys[0], route_short_name: null, route_mode: 'bus' } },
      'de',
    )

    expect(screen.getByRole('heading').textContent).toContain('Bus → ')
    expect(stops()[0]).toContain('Steig 4')
  })
})
