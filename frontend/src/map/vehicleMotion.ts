import type { EstimatedVehiclePosition } from '../realtime/vehiclePositions'

export const VEHICLE_MOTION_DURATION_MS = 15_000
export const VEHICLE_MOTION_FRAME_MS = 50
const MAX_OBSERVATION_GAP_MS = 45_000

type Segment = Readonly<{
  from: EstimatedVehiclePosition
  target: EstimatedVehiclePosition
  startedAt: number
}>

export class VehicleMotionTimeline {
  private targets: readonly EstimatedVehiclePosition[] = []
  private segments = new Map<string, Segment>()

  setTargets(vehicles: readonly EstimatedVehiclePosition[], now: number): void {
    const next = new Map<string, Segment>()
    for (const target of vehicles) {
      const candidate = this.segments.get(target.trip_id)
      const previous = candidate && compatibleMotionJourney(candidate.target, target) ? candidate : undefined
      next.set(target.trip_id, previous && samePose(previous.target, target)
        ? { ...previous, target }
        : { from: previous ? sampleSegment(previous, now) : target, target, startedAt: now })
    }
    this.targets = vehicles
    this.segments = next
  }

  reset(vehicles: readonly EstimatedVehiclePosition[]): void {
    this.segments.clear()
    this.setTargets(vehicles, 0)
  }

  sample(now: number): { vehicles: readonly EstimatedVehiclePosition[]; moving: boolean } {
    let moving = false
    const vehicles = this.targets.map(target => {
      const position = sampleSegment(this.segments.get(target.trip_id)!, now)
      if (position !== target) moving = true
      return position
    })
    return { vehicles: moving ? vehicles : this.targets, moving }
  }
}

export function compatibleMotionJourney(a: EstimatedVehiclePosition, b: EstimatedVehiclePosition): boolean {
  return a.trip_id === b.trip_id && a.service_date === b.service_date && a.route_id === b.route_id &&
    a.shape_id === b.shape_id && a.vehicle_category === b.vehicle_category &&
    observationGapWithinLimit(a.observed_at, b.observed_at)
}

function observationGapWithinLimit(from: string, to: string): boolean {
  const gapMs = Date.parse(to) - Date.parse(from)
  const absoluteGapMs = Math.abs(gapMs)
  if (absoluteGapMs !== MAX_OBSERVATION_GAP_MS) return absoluteGapMs < MAX_OBSERVATION_GAP_MS
  // Date.parse drops accepted submillisecond digits; only the boundary needs their tie-break.
  const remainderGap = submillisecondRemainder(to) - submillisecondRemainder(from)
  return gapMs > 0 ? remainderGap <= 0 : remainderGap >= 0
}

function submillisecondRemainder(timestamp: string): number {
  return Number(timestamp.slice(23, -1).padEnd(3, '0'))
}

function samePose(a: EstimatedVehiclePosition, b: EstimatedVehiclePosition): boolean {
  return a.longitude === b.longitude && a.latitude === b.latitude && a.bearing_degrees === b.bearing_degrees
}

function sampleSegment(segment: Segment, now: number): EstimatedVehiclePosition {
  const { from, target, startedAt } = segment
  const progress = Math.min(1, Math.max(0, (now - startedAt) / VEHICLE_MOTION_DURATION_MS))
  if (progress === 1 || samePose(from, target)) return target
  const fromBearing = normalizeHeading(from.bearing_degrees)
  const targetBearing = normalizeHeading(target.bearing_degrees)
  return {
    ...target,
    longitude: wrapLongitude(from.longitude + shortestAngle(from.longitude, target.longitude) * progress),
    latitude: from.latitude + (target.latitude - from.latitude) * progress,
    bearing_degrees: normalizeHeading(fromBearing + shortestAngle(fromBearing, targetBearing) * progress),
  }
}

function normalizeHeading(value: number): number {
  return ((value % 360) + 360) % 360
}

function wrapLongitude(value: number): number {
  return value >= -180 && value <= 180 ? value : ((value + 540) % 360) - 180
}

function shortestAngle(from: number, to: number): number {
  return ((to - from + 540) % 360) - 180
}
