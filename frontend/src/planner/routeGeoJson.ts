import type { Feature, FeatureCollection, LineString, Point, Position } from 'geojson'
import type { JourneyItem } from './journeyFormat'
import { lineColor, lineOutline } from './modes'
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
 * than two located stops are omitted) plus one Point per located stop. Where the
 * next leg boards at another place, a straight 'walk' line joins the two
 * 'transfer' points: the timetable has no path between them. Otherwise the
 * junction is one 'transfer' point.
 */
export function buildRouteGeoJson(legs: MapLeg[]): FeatureCollection {
  const lines: Feature<LineString>[] = []
  const walks: Feature<LineString>[] = []
  const points: Feature<Point>[] = []

  legs.forEach((leg, legIndex) => {
    const coordinates = leg.path.map(position).filter((p): p is Position => p !== null)
    if (coordinates.length >= 2) {
      const color = lineColor(leg.mode, leg.shortName, leg.color)
      lines.push({
        type: 'Feature',
        geometry: { type: 'LineString', coordinates },
        properties: { color, outline: lineOutline(color) },
      })
    }

    const isFirstLeg = legIndex === 0
    const isLastLeg = legIndex === legs.length - 1
    leg.path.forEach((stop, stopIndex) => {
      const isBoarding = stopIndex === 0
      const isAlighting = stopIndex === leg.path.length - 1
      const here = position(stop)

      if (isBoarding && !isFirstLeg) {
        const arrival = position(legs[legIndex - 1].path.at(-1))
        // The previous leg already drew its arrival stop.
        if (!here || (arrival && arrival[0] === here[0] && arrival[1] === here[1])) return
        points.push(pointFeature(here, 'transfer'))
        if (arrival) {
          walks.push({
            type: 'Feature',
            geometry: { type: 'LineString', coordinates: [arrival, here] },
            properties: { role: 'walk' },
          })
        }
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

  return { type: 'FeatureCollection', features: [...lines, ...walks, ...points] }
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
