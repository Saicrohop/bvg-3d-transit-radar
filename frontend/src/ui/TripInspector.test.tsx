// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { createEstimatedVehiclePosition } from '../test/estimatedVehiclePositionFixture'
import { TripInspector } from './TripInspector'

afterEach(cleanup)

describe('TripInspector destination display', () => {
  it('shows the trip destination from GTFS separately from the vehicle azimuth', () => {
    const vehicle = createEstimatedVehiclePosition({
      trip_headsign: 'S+U Alexanderplatz', direction_id: 0,
    })
    render(<TripInspector vehicle={vehicle} onLocate={vi.fn()} />)

    expect(screen.getByText('Sentido / destino GTFS')).toBeTruthy()
    expect(screen.getByTestId('trip-direction').textContent).toContain('S+U Alexanderplatz')
    expect(screen.getByLabelText(/Azimute estimado/)).toBeTruthy()
  })

  it('does not invent a destination when GTFS has no headsign', () => {
    const vehicle = createEstimatedVehiclePosition({ trip_headsign: null, direction_id: 1 })
    render(<TripInspector vehicle={vehicle} onLocate={vi.fn()} />)

    const direction = screen.getByTestId('trip-direction')
    expect(direction.textContent).toContain('Sentido não informado no GTFS')
    expect(direction.textContent).toContain('Código GTFS 1')
    expect(direction.textContent).toContain('não indica Norte/Sul')
  })

  it('keeps the existing locate action for the inspected vehicle', () => {
    const vehicle = createEstimatedVehiclePosition()
    const onLocate = vi.fn()
    render(<TripInspector vehicle={vehicle} onLocate={onLocate} />)

    fireEvent.click(screen.getByRole('button', { name: /Localizar no mapa/ }))

    expect(onLocate).toHaveBeenCalledExactlyOnceWith(vehicle)
  })
})
