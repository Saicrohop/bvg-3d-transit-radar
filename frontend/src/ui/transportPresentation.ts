import type { EstimatedVehiclePosition } from '../realtime/vehiclePositions'
export { MAX_SELECTED_ROUTE_DIRECTIONS } from '../map/mapTypes'

export function routeLabel(vehicle: EstimatedVehiclePosition) {
  return vehicle.route_short_name || vehicle.route_id
}

export function routeDirectionKey(vehicle: Pick<EstimatedVehiclePosition, 'route_id' | 'vehicle_category' | 'trip_headsign' | 'direction_id'>) {
  const headsign = vehicle.trip_headsign?.trim()
  const directionIdentity = headsign
    ? ['headsign', headsign.toLocaleLowerCase('de')]
    : ['direction_id', vehicle.direction_id ?? null]
  return JSON.stringify([vehicle.vehicle_category, vehicle.route_id, ...directionIdentity])
}

export function routeDirectionLabel(vehicle: Pick<EstimatedVehiclePosition, 'trip_headsign' | 'direction_id'>) {
  const headsign = vehicle.trip_headsign?.trim()
  if (headsign) return headsign
  return vehicle.direction_id === undefined || vehicle.direction_id === null
    ? 'Sentido não informado'
    : `Sentido não informado · código GTFS ${vehicle.direction_id}`
}
