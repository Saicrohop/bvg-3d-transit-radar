// Where a journey is by its timetable (no React, no translated text).
import { gtfsTimeToEpochMs } from './berlinTime'
import { timesOf, type JourneyItem } from './journeyFormat'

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
    if (ahead(departure_time)) return { kind: leg === 0 ? 'board' : 'change', leg, time: departure_time }
    if (ahead(arrival_time)) {
      const between = path_stops.slice(1, -1).filter((stop) => ahead(stop.arrival_time))
      return { kind: 'ride', leg, time: arrival_time, stopsLeft: path_stops.length > 0 ? between.length + 1 : 0 }
    }
  }
  return { kind: 'end', leg: legs.length - 1, time: legs.at(-1)!.arrival_time }
}

/** From 0 to 1 between the first departure and the last arrival. */
export function tripProgress(item: JourneyItem, now: Date): number {
  const { service_date, departure_time, arrival_time } = timesOf(item)
  const start = gtfsTimeToEpochMs(service_date, departure_time)
  const end = gtfsTimeToEpochMs(service_date, arrival_time)
  if (now.getTime() < start) return 0
  // Also when the times run backwards.
  if (now.getTime() >= end) return 1
  return (now.getTime() - start) / (end - start)
}
