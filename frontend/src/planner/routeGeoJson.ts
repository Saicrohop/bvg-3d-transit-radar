import type { Feature, FeatureCollection, LineString, Point, Position } from 'geojson'
import type { JourneyItem } from './journeyFormat'
import { mapLineColor } from './modes'
import type { PathStop, TransitMode } from './types'

export type MapLeg = { mode: TransitMode; shortName: string | null; color: string | null; path: PathStop[] }

export type StopRole = 'origin' | 'destination' | 'transfer' | 'stop'

export function journeyItemToMapLegs(item: JourneyItem): MapLeg[] {
  if (item.kind === 'direct') {
    const j = item.journey
    return [{ mode: j.route_mode, shortName: j.route_short_name, color: j.route_color, path: j.path_stops }]
  }
  return item.suggestion.legs.map((l) => ({
    mode: l.route_mode,
    shortName: l.route_short_name,
    color: l.route_color,
    path: l.path_stops,
  }))
}

/** GeoJSON position ([lon, lat]) of a stop, or null when the snapshot has no coordinates. */
function position(stop: PathStop | undefined): Position | null {
  return stop && stop.lat !== null && stop.lon !== null ? [stop.lon, stop.lat] : null
}

function pointFeature(coordinates: Position, role: StopRole): Feature<Point> {
  return { type: 'Feature', geometry: { type: 'Point', coordinates }, properties: { role } }
}

/**
 * One straight-segment LineString per leg (located stops only; legs with fewer
 * than two located stops are omitted) plus one Point per located stop. The
 * junction between two legs is a single 'transfer' point: the arrival stop of
 * the earlier leg, or the boarding stop of the later leg if the former has no
 * coordinates.
 */
export function buildRouteGeoJson(legs: MapLeg[]): FeatureCollection {
  const lines: Feature<LineString>[] = []
  const points: Feature<Point>[] = []

  legs.forEach((leg, legIndex) => {
    const coordinates = leg.path.map(position).filter((p): p is Position => p !== null)
    if (coordinates.length >= 2) {
      lines.push({
        type: 'Feature',
        geometry: { type: 'LineString', coordinates },
        properties: { color: mapLineColor(leg.mode, leg.shortName, leg.color) },
      })
    }

    const isFirstLeg = legIndex === 0
    const isLastLeg = legIndex === legs.length - 1
    leg.path.forEach((stop, stopIndex) => {
      const isBoarding = stopIndex === 0
      const isAlighting = stopIndex === leg.path.length - 1
      const here = position(stop)

      if (isBoarding && !isFirstLeg) {
        // Junction already emitted by the previous leg unless its arrival stop had no coordinates.
        const previous = legs[legIndex - 1].path
        if (here && !position(previous[previous.length - 1])) points.push(pointFeature(here, 'transfer'))
        return
      }
      if (!here) return

      let role: StopRole = 'stop'
      if (isBoarding && isFirstLeg) role = 'origin'
      else if (isAlighting && isLastLeg) role = 'destination'
      else if (isAlighting) role = 'transfer'
      points.push(pointFeature(here, role))
    })
  })

  return { type: 'FeatureCollection', features: [...lines, ...points] }
}

/** [[west, south], [east, north]] over every located stop, or null when none is located. */
export function routeBounds(legs: MapLeg[]): [[number, number], [number, number]] | null {
  const positions = legs.flatMap((l) => l.path.map(position)).filter((p): p is Position => p !== null)
  if (positions.length === 0) return null
  const lons = positions.map((p) => p[0])
  const lats = positions.map((p) => p[1])
  return [
    [Math.min(...lons), Math.min(...lats)],
    [Math.max(...lons), Math.max(...lats)],
  ]
}
