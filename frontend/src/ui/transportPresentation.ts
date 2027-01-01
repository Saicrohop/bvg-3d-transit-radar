import type { Translator } from '../i18n'
import type { EstimatedVehiclePosition, VehicleCategory } from '../realtime/vehiclePositions'
export { MAX_SELECTED_ROUTE_DIRECTIONS } from '../map/mapTypes'

/** The public line name. Its identifier is internal and only shown in the technical details. */
export function routeLabel(route: Pick<EstimatedVehiclePosition, 'route_short_name'>, t: Translator): string {
  return route.route_short_name || t('lineNameUnavailable')
}

export function categoryLabel(category: VehicleCategory | 'unknown' | null, t: Translator): string {
  return t(category === null || category === 'unknown' ? 'mode_other' : `mode_${category}`)
}

export function routeDirectionKey(vehicle: Pick<EstimatedVehiclePosition, 'route_id' | 'vehicle_category' | 'trip_headsign' | 'direction_id'>) {
  const headsign = vehicle.trip_headsign?.trim()
  const directionIdentity = headsign
    ? ['headsign', headsign.toLocaleLowerCase('de')]
    : ['direction_id', vehicle.direction_id ?? null]
  return JSON.stringify([vehicle.vehicle_category, vehicle.route_id, ...directionIdentity])
}

export function routeDirectionLabel(vehicle: Pick<EstimatedVehiclePosition, 'trip_headsign' | 'direction_id'>, t: Translator): string {
  const headsign = vehicle.trip_headsign?.trim()
  if (headsign) return headsign
  return vehicle.direction_id === undefined || vehicle.direction_id === null
    ? t('destinationUnavailable')
    : t('directionCodeOnly', { code: vehicle.direction_id })
}
