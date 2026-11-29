import { useEffect, useMemo, useRef, useState } from 'react'
import type { EstimatedVehiclePosition } from '../realtime/vehiclePositions'
import { usePageVisibility } from '../ui/usePageVisibility'
import { compatibleMotionJourney, VEHICLE_MOTION_FRAME_MS, VehicleMotionTimeline } from './vehicleMotion'

type Frame = Readonly<{
  source: readonly EstimatedVehiclePosition[]
  positions: readonly EstimatedVehiclePosition[]
}>

// Presentation only: original snapshots, timestamps, panels and freshness are unchanged.
export function useVehicleMotion(
  vehicles: readonly EstimatedVehiclePosition[],
  reducedMotion: boolean,
  enabled = true,
): readonly EstimatedVehiclePosition[] {
  const visible = usePageVisibility()
  const active = enabled && visible && !reducedMotion
  const [timeline] = useState(() => new VehicleMotionTimeline())
  const wasActive = useRef(false)
  const [frame, setFrame] = useState<Frame>({ source: vehicles, positions: vehicles })

  useEffect(() => {
    if (active && wasActive.current) timeline.setTargets(vehicles, performance.now())
    else timeline.reset(vehicles)
    wasActive.current = active
    let disposed = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const tick = () => {
      if (disposed) return
      const next = timeline.sample(performance.now())
      setFrame({ source: vehicles, positions: next.vehicles })
      if (active && next.moving) timer = setTimeout(tick, VEHICLE_MOTION_FRAME_MS)
    }
    tick()
    return () => { disposed = true; clearTimeout(timer) }
  }, [active, timeline, vehicles])

  return useMemo(() => {
    if (!active || !wasActive.current || vehicles.length === 0) return vehicles
    if (frame.source === vehicles) return frame.positions
    // Apply authoritative membership/metadata immediately, before the passive effect.
    const previous = new Map(frame.positions.map(vehicle => [vehicle.trip_id, vehicle]))
    return vehicles.map(target => {
      const pose = previous.get(target.trip_id)
      return pose && compatibleMotionJourney(pose, target) ? {
        ...target, longitude: pose.longitude, latitude: pose.latitude, bearing_degrees: pose.bearing_degrees,
      } : target
    })
  }, [active, frame, vehicles])
}
