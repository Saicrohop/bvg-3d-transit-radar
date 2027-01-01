// The parts of a journey in time, for its ribbon (no React, no translated text).
import { gtfsTimeToEpochMs } from './berlinTime'
import { timelineOf, timesOf, type JourneyItem } from './journeyFormat'
import type { TransitMode } from './types'

export type RibbonPart =
  | { kind: 'ride'; seconds: number; mode: TransitMode; shortName: string | null; color: string | null }
  | { kind: 'walk' | 'wait'; seconds: number }

export function ribbonOf(item: JourneyItem): RibbonPart[] {
  const { service_date } = timesOf(item)
  const seconds = (from: string, to: string) =>
    (gtfsTimeToEpochMs(service_date, to) - gtfsTimeToEpochMs(service_date, from)) / 1000
  const { legs, transfers } = timelineOf(item)

  return legs.flatMap((leg, index) => {
    const ride: RibbonPart = {
      kind: 'ride',
      // An arrival written without its day would run backwards.
      seconds: Math.max(0, seconds(leg.stops[0].time, leg.stops.at(-1)!.time)),
      mode: leg.mode,
      shortName: leg.lineName,
      color: leg.color,
    }
    if (index === 0) return [ride]
    const gap = seconds(legs[index - 1].stops.at(-1)!.time, leg.stops[0].time)
    // A change has an official walking time or an estimate; without either the whole gap is drawn as the walk.
    const transfer = transfers[index - 1]
    const walk = Math.min(transfer?.pathway_traversal_seconds ?? transfer?.estimated_transfer_seconds ?? gap, gap)
    const between: RibbonPart[] = [{ kind: 'walk', seconds: walk }, { kind: 'wait', seconds: gap - walk }]
    return [...between.filter((part) => part.seconds > 0), ride]
  })
}
