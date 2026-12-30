// Where a journey is by its timetable (no React, no translated text).
import { departureCountdown, gtfsTimeToEpochMs } from './berlinTime'
import { timelineOf, timesOf, type JourneyItem } from './journeyFormat'
import { ribbonOf } from './ribbon'

export type TripStep =
  /** `time` is the departure of the leg. */
  | { kind: 'board' | 'change'; leg: number; time: string }
  /** `time` is the arrival of the leg; `stopsLeft` counts the stop to get off at, and is 0 without known stops. */
  | { kind: 'ride'; leg: number; time: string; stopsLeft: number }
  | { kind: 'end'; leg: number; time: string }

export function tripStep(item: JourneyItem, now: Date): TripStep {
  const { service_date } = timesOf(item)
  const ahead = (time: string) => gtfsTimeToEpochMs(service_date, time) > now.getTime()
  const legs = item.kind === 'direct' ? [item.journey] : item.suggestion.legs

  for (const [leg, { departure_time, arrival_time, path_stops }] of legs.entries()) {
    // The whole minute, as the cards say "Leaves now": on the platform it is still to be read what to take.
    const departed = departureCountdown(now, service_date, departure_time).kind === 'departed'
    if (!departed) return { kind: leg === 0 ? 'board' : 'change', leg, time: departure_time }
    if (ahead(arrival_time)) {
      const between = path_stops.slice(1, -1).filter((stop) => ahead(stop.arrival_time))
      return { kind: 'ride', leg, time: arrival_time, stopsLeft: path_stops.length > 0 ? between.length + 1 : 0 }
    }
  }
  return { kind: 'end', leg: legs.length - 1, time: legs.at(-1)!.arrival_time }
}

/** Where the trip is on its ribbon: which part of `ribbonOf`, and from 0 to 1 how far into it. */
export function tripMark(item: JourneyItem, now: Date): { part: number; share: number } {
  const parts = ribbonOf(item)
  const step = tripStep(item, now)
  if (step.kind === 'end') return { part: parts.length - 1, share: 1 }
  if (step.kind === 'board') return { part: 0, share: 0 }

  const rides = parts.flatMap((part, index) => (part.kind === 'ride' ? [index] : []))
  const ride = rides[step.leg]
  const { service_date } = timesOf(item)
  const { stops } = timelineOf(item).legs[step.leg]
  let from = gtfsTimeToEpochMs(service_date, stops[0].time)
  // A change runs through the walk and the wait before the ride, which end where it starts.
  let part = step.kind === 'ride' ? ride : rides[step.leg - 1] + 1
  // Without a gap there is neither, and the ride has not begun.
  if (step.kind === 'change' && part === ride) return { part, share: 0 }
  for (let before = part; before < ride; before += 1) from -= parts[before].seconds * 1000
  while (part < ride - 1 && now.getTime() >= from + parts[part].seconds * 1000) {
    from += parts[part].seconds * 1000
    part += 1
  }
  const share = (now.getTime() - from) / (parts[part].seconds * 1000)
  return { part, share: Math.min(1, Math.max(0, share)) }
}
