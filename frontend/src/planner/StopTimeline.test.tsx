// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'

import { I18nProvider, type Locale } from '../i18n'
import type { JourneyItem } from './journeyFormat'
import { StopTimeline } from './StopTimeline'
import { directJourneyFixture, transferItem, transferWithPathFixture } from './testFixtures'
import type { AfterMissedConnection, ScheduledTransfer } from './types'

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
  it('keeps the stops between the ends closed under their count', () => {
    const { container } = renderTimeline(transferItem)

    const between = [...container.querySelectorAll('details')]
    expect(between.map((details) => [details.open, details.querySelector('summary')?.textContent])).toEqual([
      [false, '2 stops on the way'],
      [false, '1 stop on the way'],
    ])
    // The inner list takes the look of the outer one, without the browser's indent.
    expect(between.map((details) => details.querySelector('ol')?.className))
      .toEqual(['planner-stops', 'planner-stops'])
    expect([...between[0].querySelectorAll('.planner-stop-name')].map((name) => name.textContent))
      .toEqual(['Bülowstraße', 'Gleisdreieck'])
  })

  it('has nothing to open for a leg without stops between its ends', () => {
    const { container } = renderTimeline({ kind: 'direct', journey: directJourneyFixture.direct_journeys[0] })

    expect(container.querySelector('details')).toBeNull()
  })

  it('shows the destination of a line short, like the stops', () => {
    renderTimeline({ kind: 'direct', journey: directJourneyFixture.direct_journeys[0] })

    expect(screen.getByRole('heading').textContent).toBe('U2 → Alexanderplatz')
  })

  it('lists every stop with its scheduled time and platform where there is one', () => {
    renderTimeline(transferItem)

    expect(stops()).toEqual([
      '23:52 Nollendorfplatz Platform 2U2 → Pankow',
      '2 stops on the way23:54 Bülowstraße23:56 Gleisdreieck',
      '23:54 Bülowstraße',
      '23:56 Gleisdreieck',
      '23:58 Potsdamer Platz Platform 3',
      '00:04 +1 Potsdamer Platz Platform 1S1 → Oranienburg',
      '1 stop on the way00:07 +1 Brandenburger Tor',
      '00:07 +1 Brandenburger Tor',
      '00:10 +1 Oranienburger Straße',
    ])
    expect(screen.getAllByRole('heading', { level: 3 }).map((heading) => heading.textContent))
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

    expect(stops()[4]).toContain('23:58 ')
    expect(stops()[5]).toContain('00:04 +1')
    expect(screen.getByText('scheduled gap 6 min')).toBeTruthy()
  })

  it('shows the transfer with its scheduled gap and no walking time', () => {
    const { container } = renderTimeline(withTransfer({ scheduled_gap_seconds: 419 }))

    expect(screen.getByText('Transfer at Potsdamer Platz')).toBeTruthy()
    expect(screen.getByText('scheduled gap 6 min')).toBeTruthy()
    expect(container.textContent).not.toContain('walk')
  })

  it('shows the pathway walking time from the timetable data', () => {
    renderTimeline(withTransfer({ pathway_traversal_seconds: 61 }))

    expect(screen.getByText('walk about 2 min (timetable data)')).toBeTruthy()
  })

  it.each<[Locale, string]>([
    ['en', 'allow about 7 min to change (our estimate)'],
    ['de', 'plane etwa 7 min zum Umsteigen ein (unsere Schätzung)'],
    ['pt', 'reserve cerca de 7 min para a troca (estimativa nossa)'],
  ])('tells the time of an estimated change as an estimate, not as a walk (%s)', (locale, text) => {
    const { container } = renderTimeline(withTransfer({ estimated_transfer_seconds: 420 }), locale)

    const box = container.querySelector('.planner-transfer')!
    expect([...box.children].map((line) => line.textContent).slice(2)).toEqual([text])
    expect(box.textContent).not.toMatch(/walk|Fußweg|a pé|caminhada/)
  })

  it.each([
    [437, 8],
    [763, 13],
  ])('rounds an estimate of %i s up to %i whole minutes', (seconds, minutes) => {
    renderTimeline(withTransfer({ estimated_transfer_seconds: seconds }))

    expect(screen.getByText(`allow about ${minutes} min to change (our estimate)`)).toBeTruthy()
  })

  it('says nothing of an estimate for a change that the planner did not estimate', () => {
    renderTimeline(withTransfer({ estimated_transfer_seconds: null }))

    expect(screen.queryByText(/estimate/)).toBeNull()
  })

  it.each<[Locale, string]>([
    ['en', 'estimated change'],
    ['de', 'Umstieg geschätzt'],
    ['pt', 'troca estimada'],
  ])('marks a way to go on that itself needs an estimated change (%s)', (locale, mark) => {
    const after = {
      service_date: '2026-11-03', departure_time: '24:14:00', arrival_time: '24:25:00',
      from_stop_id: 'de:transfer-b', from_stop_name: 'S Potsdamer Platz', from_platform_code: '1',
      lines: [{ route_short_name: 'S2', route_mode: 's_bahn' as const, route_color: null }],
    }
    const missed = () => document.querySelector('.planner-missed-connection')!.textContent!
    const shown = (over: Partial<AfterMissedConnection>) => {
      cleanup()
      renderTimeline(withTransfer({ if_missed: { ...after, ...over } }), locale)
      return missed()
    }
    const plain = shown({})

    expect(shown({ has_estimated_transfer: false })).toBe(plain)
    expect(shown({ has_estimated_transfer: true })).toBe(`${plain} · ${mark}`)
    // After the stop and platform of another place to board.
    const elsewhere = shown({ from_stop_id: 'x', from_platform_code: '4' })
    expect(elsewhere).not.toBe(plain)
    expect(shown({ from_stop_id: 'x', from_platform_code: '4', has_estimated_transfer: true }))
      .toBe(`${elsewhere} · ${mark}`)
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
      '08:02 Nollendorfplatz Platform 4U2 → Alexanderplatz',
      '08:18 Alexanderplatz Platform 2',
    ])
  })

  it('shows times of a previous-day night trip on the searched day', () => {
    renderTimeline({
      kind: 'direct',
      searchedServiceDate: '2026-11-04',
      journey: { ...directJourneyFixture.direct_journeys[0], departure_time: '24:40:00', arrival_time: '25:00:00' },
    })

    expect(stops()[0]).toContain('00:40 Nollendorfplatz')
  })

  it('counts all times from the day it leaves when that is before the searched one', () => {
    const [first] = transferWithPathFixture.transfers
    renderTimeline({
      ...withTransfer({
        if_missed: {
          service_date: '2026-11-03', departure_time: '23:59:00', arrival_time: '24:25:00',
          from_stop_id: first.to_stop_id, from_stop_name: first.to_stop_name, from_platform_code: null,
          lines: [{ route_short_name: 'S2', route_mode: 's_bahn', route_color: null }],
        },
      }),
      searchedServiceDate: '2026-11-04',
    })

    expect(stops()[0]).toContain('23:52 Nollendorfplatz')
    expect(stops()[5]).toContain('00:04 +1 Potsdamer Platz')
    expect(screen.getByText('If you miss the S1: S2 at 23:59, arrives 00:25 +1')).toBeTruthy()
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
