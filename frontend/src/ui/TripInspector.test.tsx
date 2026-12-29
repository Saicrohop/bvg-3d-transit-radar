// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { I18nProvider } from '../i18n'
import { createEstimatedVehiclePosition } from '../test/estimatedVehiclePositionFixture'
import { TripInspector } from './TripInspector'

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-09-11T08:00:00Z'))
})
afterEach(() => { cleanup(); vi.useRealTimers() })

const names: Record<string, string> = { 'stop-1': 'S Westend', 'stop-2': 'S+U Jungfernheide' }
const stopName = (id: string) => names[id] ?? null

const technical = () => document.querySelector('details[data-technical]') as HTMLDetailsElement
/** The inspector as a passenger reads it: everything outside the technical details. */
function plainText() {
  const copy = document.body.cloneNode(true) as HTMLElement
  copy.querySelectorAll('[data-technical]').forEach(element => element.remove())
  return copy.textContent ?? ''
}

const vehicle = createEstimatedVehiclePosition({
  trip_headsign: 'S+U Alexanderplatz', direction_id: 0, delay_seconds: 125,
  timing_source: 'realtime_delay', estimated_next_arrival: '2026-09-11T08:03:00Z',
  trip_update_timestamp: '2026-09-11T07:59:50Z',
})

describe('TripInspector in passenger language', () => {
  it('names the stops and gives the arrival in Berlin time and the delay in words', () => {
    render(<TripInspector vehicle={vehicle} stopName={stopName} onLocate={vi.fn()} />)

    expect(screen.getByTestId('previous-stop').textContent).toBe('S Westend')
    expect(screen.getByTestId('next-stop').textContent).toBe('S+U Jungfernheide')
    expect(screen.getByTestId('next-arrival').textContent).toContain('10:03')
    expect(plainText()).toContain('Estimated arrival at next stop')
    expect(plainText()).toContain('about 2 min late')
  })

  it('says so when a stop has no known name, without showing its identifier', () => {
    render(<TripInspector vehicle={vehicle} stopName={() => null} onLocate={vi.fn()} />)

    expect(screen.getByTestId('previous-stop').textContent).toBe('Stop name unavailable')
    expect(screen.getByTestId('next-stop').textContent).toBe('Stop name unavailable')
    expect(plainText()).not.toContain('stop-1')
    expect(plainText()).not.toContain('stop-2')
  })

  it('does not call a missing delay on time', () => {
    render(<TripInspector vehicle={createEstimatedVehiclePosition()} stopName={stopName} onLocate={vi.fn()} />)

    expect(plainText()).toContain('no live delay data')
    expect(plainText()).not.toContain('on time')
  })

  it('always says, outside the technical details, that the position is estimated and not GPS', () => {
    render(<TripInspector vehicle={vehicle} stopName={stopName} onLocate={vi.fn()} />)

    expect(plainText()).toContain('Estimated position')
    expect(plainText()).toContain('Calculated from trip updates, not GPS.')
  })

  it('keeps identifiers, coordinates, heading, evidence and source times inside closed technical details', () => {
    render(<TripInspector vehicle={vehicle} stopName={stopName} onLocate={vi.fn()} />)

    expect(technical().open).toBe(false)
    expect(technical().querySelector('summary')?.textContent).toBe('Technical details')
    const values = [
      'trip-42', 'route-7', 'entity-42', 'shape-7', 'stop-1', 'stop-2', '52.50100 / 13.40100', '91.5°',
      'Live delay applied to the timetable', '2026-09-11T08:03:00Z', '2026-07-19T10:40:00.123456Z',
      '2026-07-19T10:38:20Z', '2026-09-11T07:59:50Z', '2026-07-19',
    ]
    for (const value of values) {
      expect(technical().textContent).toContain(value)
      expect(plainText()).not.toContain(value)
    }
    expect(screen.getByTestId('inspector-trip').textContent).toBe('trip-42')
    expect(plainText()).not.toMatch(/GTFS|UTC|TripUpdate|snapshot|WGS84/i)
  })

  it('stops presenting an arrival time as upcoming once it has passed', () => {
    render(<TripInspector vehicle={vehicle} stopName={stopName} onLocate={vi.fn()} />)
    expect(plainText()).toContain('Estimated arrival at next stop')

    act(() => { vi.advanceTimersByTime(4 * 60_000) })

    expect(plainText()).not.toContain('Estimated arrival at next stop')
    expect(plainText()).toContain('Last estimate for next stop')
    expect(screen.getByTestId('next-arrival').textContent).toBe('10:03 (time already passed)')
  })

  it('shows the destination, and does not invent one when there is no headsign', () => {
    const view = render(<TripInspector vehicle={vehicle} stopName={stopName} onLocate={vi.fn()} />)
    expect(screen.getByTestId('trip-direction').textContent).toContain('S+U Alexanderplatz')

    view.rerender(
      <TripInspector vehicle={createEstimatedVehiclePosition({ trip_headsign: null, direction_id: 1 })} stopName={stopName} onLocate={vi.fn()} />,
    )
    expect(screen.getByTestId('trip-direction').textContent).toContain('Destination not available')
    expect(technical().textContent).toContain('1 (does not indicate north or south)')
  })

  it('explains what to do while nothing is selected', () => {
    render(<TripInspector vehicle={null} stopName={stopName} onLocate={vi.fn()} />)

    expect(screen.getByText('Select a line or a vehicle on the map.')).toBeTruthy()
    expect(plainText()).toContain('estimates, not GPS')
  })

  it.each([
    ['de', 'Haltestellenname nicht verfügbar', 'Technische Details'],
    ['pt', 'Nome da parada indisponível', 'Detalhes técnicos'],
  ] as const)('speaks %s', (locale, unavailable, details) => {
    render(
      <I18nProvider locale={locale}>
        <TripInspector vehicle={vehicle} stopName={() => null} onLocate={vi.fn()} />
      </I18nProvider>,
    )
    expect(screen.getByTestId('next-stop').textContent).toBe(unavailable)
    expect(technical().querySelector('summary')?.textContent).toBe(details)
    expect(plainText()).toContain('29,5 km/h')
  })

  it('keeps the existing locate action for the inspected vehicle', () => {
    const onLocate = vi.fn()
    render(<TripInspector vehicle={vehicle} stopName={stopName} onLocate={onLocate} />)

    fireEvent.click(screen.getByRole('button', { name: /Show on map/ }))

    expect(onLocate).toHaveBeenCalledExactlyOnceWith(vehicle)
  })
})
