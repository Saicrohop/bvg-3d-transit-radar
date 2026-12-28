import { describe, expect, it } from 'vitest'
import { createTranslator } from '../i18n'
import { createEstimatedVehiclePosition } from '../test/estimatedVehiclePositionFixture'
import { routeDirectionKey, routeDirectionLabel, routeLabel } from './transportPresentation'

const t = createTranslator('en')

describe('route direction presentation', () => {
  it('groups trips with the same normalized headsign and separates the return direction', () => {
    const outbound = createEstimatedVehiclePosition({
      route_id: 'route-100', vehicle_category: 'bus', trip_headsign: '  S+U Alexanderplatz ', direction_id: 0,
    })
    const sameDirection = createEstimatedVehiclePosition({
      route_id: 'route-100', vehicle_category: 'bus', trip_id: 'another-trip', trip_headsign: 's+u alexanderplatz', direction_id: 0,
    })
    const returnTrip = createEstimatedVehiclePosition({
      route_id: 'route-100', vehicle_category: 'bus', trip_id: 'return-trip', trip_headsign: 'S+U Zoologischer Garten', direction_id: 1,
    })

    expect(routeDirectionKey(outbound)).toBe(routeDirectionKey(sameDirection))
    expect(routeDirectionKey(outbound)).not.toBe(routeDirectionKey(returnTrip))
  })

  it('uses a clear fallback when the feed has no human-readable trip destination', () => {
    expect(routeDirectionLabel(createEstimatedVehiclePosition({ trip_headsign: null, direction_id: 1 }), t))
      .toBe('Destination not available (direction code 1)')
    expect(routeDirectionLabel(createEstimatedVehiclePosition({ trip_headsign: null, direction_id: null }), t))
      .toBe('Destination not available')
  })

  it('never shows the route identifier in place of a missing line name', () => {
    expect(routeLabel({ route_short_name: 'S41' }, t)).toBe('S41')
    expect(routeLabel({ route_short_name: null }, t)).toBe('Line name unavailable')
    expect(routeLabel({ route_short_name: null }, createTranslator('de'))).toBe('Linienname nicht verfügbar')
  })
})
