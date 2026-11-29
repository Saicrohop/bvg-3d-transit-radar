import type { EstimatedVehiclePosition } from '../realtime/vehiclePositions'

export type MapDisplayMode = 'lite' | '3d' | 'off'
export const MAX_SELECTED_ROUTE_DIRECTIONS = 8
export type RadarMapProps = Readonly<{
  vehicles: readonly EstimatedVehiclePosition[]
  viewMode?: '3d' | '2d'
  cameraTarget?: Readonly<{ longitude: number; latitude: number; requestId: number }> | null
  reducedMotion?: boolean
  onVehicleSelect?: (tripId: string) => void
  selectedRouteId?: string | null
  selectedRouteIds?: readonly string[]
}>

export function resolveSelectedRouteIds(props: Pick<RadarMapProps, 'selectedRouteId' | 'selectedRouteIds'>): readonly string[] {
  const routeIds = props.selectedRouteIds ?? (props.selectedRouteId ? [props.selectedRouteId] : [])
  return [...new Set(routeIds.filter(routeId => routeId.length > 0))]
}
