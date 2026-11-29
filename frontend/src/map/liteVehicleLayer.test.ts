import { describe, expect, it } from 'vitest'
import { createEstimatedVehiclePosition } from '../test/estimatedVehiclePositionFixture'
import { createLiteVehicleData, LITE_VEHICLE_LAYER, LITE_VEHICLE_SOURCE } from './liteVehicleLayer'

describe('MapLibre Lite vehicle layer', () => {
  it('builds one feature per accepted trip without retaining full telemetry records', () => {
    const vehicle = createEstimatedVehiclePosition()
    const result = createLiteVehicleData([vehicle])
    expect(result).toEqual({ type: 'FeatureCollection', features: [{
      type: 'Feature', id: vehicle.trip_id,
      geometry: { type: 'Point', coordinates: [vehicle.longitude, vehicle.latitude] },
      properties: {
        trip_id: vehicle.trip_id,
        category: 's_bahn',
        route_short_name: 'S41',
        route_color: '#ad5937',
        is_highlighted: false,
      },
    }] })
    expect(vehicle).not.toHaveProperty('geometry')
    expect(createLiteVehicleData([]).features).toEqual([])
  })

  it('highlights every visible trip on the selected route', () => {
    const selected = createEstimatedVehiclePosition({ trip_id: 'trip-a', route_id: 'route-s41' })
    const sameRoute = createEstimatedVehiclePosition({ trip_id: 'trip-b', route_id: 'route-s41' })
    const otherRoute = createEstimatedVehiclePosition({ trip_id: 'trip-c', route_id: 'route-u8' })
    const features = createLiteVehicleData([selected, sameRoute, otherRoute], 'route-s41').features

    expect(features.map(feature => feature.properties.is_highlighted)).toEqual([true, true, false])
    expect(LITE_VEHICLE_LAYER.paint?.['circle-stroke-width']).toEqual([
      'case', ['get', 'is_highlighted'], 3, 1,
    ])
  })

  it('highlights vehicles from every selected route in the multi-line set', () => {
    const bus100 = createEstimatedVehiclePosition({ trip_id: 'bus-100', route_id: 'route-100' })
    const ubahn = createEstimatedVehiclePosition({ trip_id: 'u2', route_id: 'route-u2' })
    const other = createEstimatedVehiclePosition({ trip_id: 's41', route_id: 'route-s41' })

    const features = createLiteVehicleData([bus100, ubahn, other], ['route-100', 'route-u2']).features

    expect(features.map(feature => feature.properties.is_highlighted)).toEqual([true, true, false])
  })

  it('uses per-line colors on native Lite circles without Deck or GLB dependencies', () => {
    expect(LITE_VEHICLE_LAYER.type).toBe('circle')
    expect(LITE_VEHICLE_LAYER.source).toBe(LITE_VEHICLE_SOURCE)
    expect(LITE_VEHICLE_LAYER.paint?.['circle-color']).toEqual([
      'get',
      'route_color',
    ])
    expect(JSON.stringify(LITE_VEHICLE_LAYER)).not.toContain('.glb')
  })
})
