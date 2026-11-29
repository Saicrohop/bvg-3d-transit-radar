import { describe, expect, it } from 'vitest'
import { isEstimatedVehiclePosition } from '../realtime/vehiclePositions'
import { createEstimatedVehiclePosition } from '../test/estimatedVehiclePositionFixture'
import { VehicleMotionTimeline, compatibleMotionJourney } from './vehicleMotion'

const initial = createEstimatedVehiclePosition({ longitude: 13, latitude: 52, bearing_degrees: 350 })
const target = { ...initial, longitude: 13.015, latitude: 52.015, bearing_degrees: 10 }

describe('vehicle presentation motion, independent of authoritative snapshots', () => {
  it('resets immediately when animation is disabled or resumed from a hidden tab', () => {
    const timeline = new VehicleMotionTimeline()
    timeline.setTargets([initial], 0)
    timeline.setTargets([target], 1000)
    expect(typeof timeline.reset).toBe('function')
    timeline.reset([target])
    expect(timeline.sample(2000)).toEqual({ vehicles: [target], moving: false })
  })

  it.each([
    { service_date: '2026-07-20' },
    { route_id: 'changed-route' },
    { shape_id: 'changed-shape' },
    { observed_at: new Date(Date.parse(initial.observed_at) + 60_000).toISOString() },
  ])('never glides a reused or stale journey into a different context: %j', change => {
    const timeline = new VehicleMotionTimeline()
    timeline.setTargets([initial], 0)
    const next = { ...target, ...change }
    timeline.setTargets([next], 1000)
    expect(timeline.sample(1000)).toEqual({ vehicles: [next], moving: false })
  })

  it('keeps a dateline crossing within WGS84 longitude bounds', () => {
    const timeline = new VehicleMotionTimeline()
    timeline.setTargets([{ ...initial, longitude: 179 }], 0)
    timeline.setTargets([{ ...target, longitude: -179 }], 1000)
    const longitude = timeline.sample(1000 + 15_000 * 0.75).vehicles[0].longitude
    expect(longitude).toBeCloseTo(-179.5)
    expect(longitude).toBeGreaterThanOrEqual(-180)
    expect(longitude).toBeLessThanOrEqual(180)
  })

  it('slides between two accepted positions over 15 seconds and never extrapolates', () => {
    const timeline = new VehicleMotionTimeline()
    timeline.setTargets([initial], 0)
    expect(timeline.sample(0).vehicles).toEqual([initial])
    timeline.setTargets([target], 1000)
    const middle = timeline.sample(1000 + 15_000 / 2)
    expect(middle.moving).toBe(true)
    expect(middle.vehicles[0].longitude).toBeCloseTo((initial.longitude + target.longitude) / 2)
    expect(middle.vehicles[0].latitude).toBeCloseTo((initial.latitude + target.latitude) / 2)
    expect(middle.vehicles[0].bearing_degrees).toBeCloseTo(0)
    expect(timeline.sample(1000 + 15_000)).toEqual({ vehicles: [target], moving: false })
    expect(timeline.sample(1000 + 60_000)).toEqual({ vehicles: [target], moving: false })
    expect(initial.longitude).toBe(13)
    expect(target.longitude).toBe(13.015)
  })

  it.each([
    { from: 350, to: -350, headings: [350, 355, 0, 5] },
    { from: 1080, to: 90, headings: [0, 22.5, 45, 67.5] },
    { from: Number.MAX_VALUE, to: -Number.MAX_VALUE, headings: [128, 154, 180, 206] },
    { from: -Number.MAX_VALUE, to: Number.MAX_VALUE, headings: [232, 206, 180, 154] },
  ])('takes the shortest finite normalized heading from $from to $to without rewriting endpoints', ({ from, to, headings }) => {
    const source = Object.freeze({ ...initial, bearing_degrees: from })
    const accepted = Object.freeze({ ...target, bearing_degrees: to })
    const originals = [{ ...source }, { ...accepted }]
    expect(isEstimatedVehiclePosition(source)).toBe(true)
    expect(isEstimatedVehiclePosition(accepted)).toBe(true)
    const timeline = new VehicleMotionTimeline()
    timeline.setTargets(Object.freeze([source]), 0)
    expect(timeline.sample(0).vehicles[0]).toBe(source)
    timeline.setTargets(Object.freeze([accepted]), 1000)

    headings.forEach((expected, quarter) => {
      const sample = timeline.sample(1000 + quarter * 3750)
      const position = sample.vehicles[0]
      expect(sample.moving).toBe(true)
      expect(Number.isFinite(position.bearing_degrees)).toBe(true)
      expect(position.bearing_degrees).toBeGreaterThanOrEqual(0)
      expect(position.bearing_degrees).toBeLessThan(360)
      expect(position.bearing_degrees).toBeCloseTo(expected)
      expect(position).toEqual({
        ...accepted,
        longitude: expect.closeTo(source.longitude + (accepted.longitude - source.longitude) * quarter / 4),
        latitude: expect.closeTo(source.latitude + (accepted.latitude - source.latitude) * quarter / 4),
        bearing_degrees: expect.closeTo(expected),
      })
    })
    expect(timeline.sample(16_000)).toEqual({ vehicles: [accepted], moving: false })
    expect(timeline.sample(16_000).vehicles[0]).toBe(accepted)
    expect(timeline.sample(60_000).vehicles[0]).toBe(accepted)
    expect([source, accepted]).toEqual(originals)
  })

  it('retargets mid-flight from the displayed pose rather than either accepted endpoint', () => {
    const timeline = new VehicleMotionTimeline()
    timeline.setTargets([initial], 0)
    timeline.setTargets([target], 1000)
    const displayed = timeline.sample(8500).vehicles[0]
    const retarget = { ...target, longitude: 13.045, latitude: 52.045, bearing_degrees: 90 }

    timeline.setTargets([retarget], 8500)
    expect(timeline.sample(8500)).toEqual({
      vehicles: [{ ...retarget, longitude: displayed.longitude, latitude: displayed.latitude, bearing_degrees: displayed.bearing_degrees }],
      moving: true,
    })
    const halfway = timeline.sample(16_000).vehicles[0]
    expect(halfway.longitude).toBeCloseTo((displayed.longitude + retarget.longitude) / 2)
    expect(halfway.latitude).toBeCloseTo((displayed.latitude + retarget.latitude) / 2)
    expect(halfway.bearing_degrees).toBeCloseTo(45)
    expect(timeline.sample(23_500)).toEqual({ vehicles: [retarget], moving: false })
  })

  it('keeps motion keyed by trip across reorder, addition and removal without retaining ghosts', () => {
    const second = createEstimatedVehiclePosition({ trip_id: 'trip-second', entity_id: 'entity-second', longitude: 14, latitude: 53 })
    const removed = createEstimatedVehiclePosition({ trip_id: 'trip-removed', entity_id: 'entity-removed', longitude: 15, latitude: 54 })
    const secondTarget = { ...second, longitude: 14.03, latitude: 53.03 }
    const removedTarget = { ...removed, longitude: 15.03, latitude: 54.03 }
    const added = createEstimatedVehiclePosition({ trip_id: 'trip-added', entity_id: 'entity-added', longitude: 16, latitude: 55 })
    const timeline = new VehicleMotionTimeline()
    timeline.setTargets([initial, second, removed], 0)
    timeline.setTargets([target, secondTarget, removedTarget], 1000)
    const beforeReorder = timeline.sample(8500).vehicles

    timeline.setTargets([secondTarget, added, target], 8500)
    const reordered = timeline.sample(8500)
    expect(reordered.vehicles.map(vehicle => vehicle.trip_id)).toEqual([second.trip_id, added.trip_id, initial.trip_id])
    expect(reordered.vehicles).toEqual([beforeReorder[1], added, beforeReorder[0]])
    expect(reordered.vehicles[1]).toBe(added)
    expect(reordered.moving).toBe(true)
    expect(reordered.vehicles.some(vehicle => vehicle.trip_id === removed.trip_id)).toBe(false)

    timeline.setTargets([secondTarget, added, target, removedTarget], 9000)
    expect(timeline.sample(9000).vehicles[3]).toBe(removedTarget)
    expect(timeline.sample(16_000)).toEqual({ vehicles: [secondTarget, added, target, removedTarget], moving: false })
  })

  it('treats an empty snapshot as authoritative and discards motion before the same trip reappears', () => {
    const timeline = new VehicleMotionTimeline()
    timeline.setTargets([initial], 0)
    timeline.setTargets([target], 1000)
    expect(timeline.sample(6000).moving).toBe(true)
    const empty = Object.freeze([])

    timeline.setTargets(empty, 6000)
    expect(timeline.sample(6000)).toEqual({ vehicles: [], moving: false })
    expect(timeline.sample(60_000).vehicles).toBe(empty)
    timeline.setTargets([target], 61_000)
    expect(timeline.sample(61_000)).toEqual({ vehicles: [target], moving: false })
    expect(timeline.sample(61_000).vehicles[0]).toBe(target)
  })

  it('applies same-target metadata immediately without restarting the phase or mutating source snapshots', () => {
    const source = Object.freeze({ ...initial })
    const accepted = Object.freeze({
      ...target,
      observed_at: '2026-07-19T10:40:15.123456Z',
      feed_timestamp: '2026-07-19T10:40:10Z',
      trip_update_timestamp: '2026-07-19T10:40:09Z',
    })
    const metadata = Object.freeze({
      ...accepted,
      observed_at: '2026-07-19T10:40:30.123456Z',
      feed_timestamp: '2026-07-19T10:40:25Z',
      trip_update_timestamp: '2026-07-19T10:40:24Z',
      estimated_next_arrival: '2026-07-19T10:44:00Z',
      next_stop_id: 'stop-updated',
      trip_headsign: 'Updated destination',
      delay_seconds: 120,
      speed_mps: 12,
    })
    const snapshots = [Object.freeze([source]), Object.freeze([accepted]), Object.freeze([metadata])]
    const originals = snapshots.map(snapshot => snapshot.map(vehicle => ({ ...vehicle })))
    const timeline = new VehicleMotionTimeline()
    timeline.setTargets(snapshots[0], 0)
    timeline.setTargets(snapshots[1], 1000)
    const displayed = timeline.sample(6000).vehicles[0]

    timeline.setTargets(snapshots[2], 6000)
    expect(timeline.sample(6000).vehicles[0]).toEqual({
      ...metadata,
      longitude: displayed.longitude,
      latitude: displayed.latitude,
      bearing_degrees: displayed.bearing_degrees,
    })
    expect(timeline.sample(8500).vehicles[0]).toEqual({
      ...metadata,
      longitude: expect.closeTo((source.longitude + metadata.longitude) / 2),
      latitude: expect.closeTo((source.latitude + metadata.latitude) / 2),
      bearing_degrees: expect.closeTo(0),
    })
    expect(timeline.sample(16_000)).toEqual({ vehicles: snapshots[2], moving: false })
    expect(timeline.sample(16_000).vehicles).toBe(snapshots[2])
    expect(snapshots).toEqual(originals)
  })

  it.each([
    { trip_id: 'new-journey' },
    { service_date: '2026-07-20' },
    { route_id: 'new-route' },
    { shape_id: 'new-shape' },
    { vehicle_category: 'bus' as const },
  ])('snaps immediately when a mid-flight snapshot changes journey identity: %j', change => {
    const timeline = new VehicleMotionTimeline()
    timeline.setTargets([initial], 0)
    timeline.setTargets([target], 1000)
    expect(timeline.sample(8500).moving).toBe(true)
    const replacement = { ...target, ...change, longitude: 13.06, latitude: 52.06 }

    timeline.setTargets([replacement], 8500)
    expect(timeline.sample(8500)).toEqual({ vehicles: [replacement], moving: false })
    expect(timeline.sample(60_000).vehicles[0]).toBe(replacement)
  })

  it.each([
    { from: '2026-07-19T10:40:00.000000Z', to: '2026-07-19T10:40:45.000001Z', interpolates: false },
    { from: '2026-07-19T10:40:00.123456Z', to: '2026-07-19T10:40:45.123457Z', interpolates: false },
    { from: '2026-07-19T10:40:00.000000Z', to: '2026-07-19T10:40:45.000000Z', interpolates: true },
    { from: '2026-07-19T10:40:00.123456Z', to: '2026-07-19T10:40:45.123456Z', interpolates: true },
    { from: '2026-07-19T10:40:00.123456Z', to: '2026-07-19T10:40:45.123455Z', interpolates: true },
    { from: '2026-07-19T10:40:00.999999Z', to: '2026-07-19T10:40:46.000000Z', interpolates: false },
    { from: '2026-07-19T10:40:00Z', to: '2026-07-19T10:40:45.000001Z', interpolates: false },
    { from: '2026-07-19T10:40:00.1Z', to: '2026-07-19T10:40:45.100001Z', interpolates: false },
    { from: '2026-07-19T10:40:00.12Z', to: '2026-07-19T10:40:45.120001Z', interpolates: false },
    { from: '2026-07-19T10:40:00.123Z', to: '2026-07-19T10:40:45.123001Z', interpolates: false },
    { from: '2026-07-19T10:40:00.1234Z', to: '2026-07-19T10:40:45.123400Z', interpolates: true },
    { from: '2026-07-19T10:40:00.12345Z', to: '2026-07-19T10:40:45.123451Z', interpolates: false },
    { from: '9999-12-31T23:59:00.123456Z', to: '9999-12-31T23:59:45.123457Z', interpolates: false },
    { from: '9999-12-31T23:59:00.123456Z', to: '9999-12-31T23:59:45.123456Z', interpolates: true },
  ].flatMap(({ from, to, interpolates }) => [
    { from, to, interpolates },
    { from: to, to: from, interpolates },
  ]))('compares the observation gap at accepted precision from $from to $to: interpolates=$interpolates', ({ from, to, interpolates }) => {
    const source = Object.freeze({ ...initial, observed_at: from })
    const accepted = Object.freeze({ ...target, observed_at: to })
    const originals = [{ ...source }, { ...accepted }]
    expect(isEstimatedVehiclePosition(source)).toBe(true)
    expect(isEstimatedVehiclePosition(accepted)).toBe(true)
    expect(compatibleMotionJourney(source, accepted)).toBe(interpolates)
    const timeline = new VehicleMotionTimeline()
    timeline.setTargets(Object.freeze([source]), 0)
    timeline.setTargets(Object.freeze([accepted]), 1000)

    const atAcceptance = timeline.sample(1000)
    expect(atAcceptance.moving).toBe(interpolates)
    expect(atAcceptance.vehicles[0].longitude).toBe(interpolates ? source.longitude : accepted.longitude)
    const halfway = timeline.sample(8500)
    expect(halfway.moving).toBe(interpolates)
    expect(halfway.vehicles[0].longitude).toBeCloseTo(interpolates ? (source.longitude + accepted.longitude) / 2 : accepted.longitude)
    expect(halfway.vehicles[0].observed_at).toBe(to)
    expect(halfway.vehicles[0].feed_timestamp).toBe(accepted.feed_timestamp)
    expect(halfway.vehicles[0].trip_update_timestamp).toBe(accepted.trip_update_timestamp)
    if (!interpolates) expect(halfway.vehicles[0]).toBe(accepted)
    expect(timeline.sample(16_000)).toEqual({ vehicles: [accepted], moving: false })
    expect(timeline.sample(16_000).vehicles[0]).toBe(accepted)
    expect([source, accepted]).toEqual(originals)
  })

  it.each([
    { gapMs: 45_000, interpolates: true },
    { gapMs: 45_001, interpolates: false },
  ])('uses the observation-gap boundary without altering authoritative timestamps: %j', ({ gapMs, interpolates }) => {
    const timeline = new VehicleMotionTimeline()
    timeline.setTargets([initial], 0)
    const snapshot = { ...target, observed_at: new Date(Date.parse(initial.observed_at) + gapMs).toISOString() }
    timeline.setTargets([snapshot], 1000)

    const halfway = timeline.sample(8500)
    expect(halfway.moving).toBe(interpolates)
    expect(halfway.vehicles[0].longitude).toBeCloseTo(interpolates ? (initial.longitude + target.longitude) / 2 : target.longitude)
    expect(halfway.vehicles[0].observed_at).toBe(snapshot.observed_at)
    expect(timeline.sample(16_000)).toEqual({ vehicles: [snapshot], moving: false })
  })
})
