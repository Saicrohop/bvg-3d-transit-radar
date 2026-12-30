import type { CSSProperties, ReactNode } from 'react'

import { countText, useI18n } from '../i18n'
import { dayContextOf, formatGtfsTime, timelineOf, type JourneyItem, type TimelineStop } from './journeyFormat'
import { lineLabel, missedConnectionText, platformLabel, transferLines } from './journeyText'
import { LineChip } from './LineChip'
import { mapLineColor } from './modes'
import './planner.css'
import { shortStopName } from './stopName'

export function StopTimeline({ item }: { item: JourneyItem }) {
  const { t, locale } = useI18n()
  const { legs, transfers } = timelineOf(item)
  const day = dayContextOf(item)

  return (
    <div className="planner-timeline">
      {legs.map((leg, legIndex) => {
        const transfer = legIndex > 0 ? transfers[legIndex - 1] : undefined
        const line = lineLabel(leg.lineName, leg.mode, t)
        const missed = transfer && missedConnectionText(transfer, line, day.searchedServiceDate ?? day.serviceDate, t)
        const arrival = legs[legIndex - 1]?.stops.at(-1)?.time ?? ''
        // The rail has to stand out from the page even for lines with a very dark colour.
        const rail = mapLineColor(leg.mode, leg.lineName, leg.color)
        const row = (stop: TimelineStop, below?: ReactNode) => {
          const platform = platformLabel(stop.platform, leg.mode, t)
          return (
            <li key={stop.key} className="planner-stop">
              <span className="planner-stop-time">
                {formatGtfsTime(stop.time, day.serviceDate, day.searchedServiceDate)}
              </span>
              {' '}
              <span className="planner-stop-dot" aria-hidden="true" />
              <div className="planner-stop-text">
                <span className="planner-stop-name">{shortStopName(stop.name)}</span>
                {platform && <>{' '}<span className="planner-stop-platform">{platform}</span></>}
                {below}
              </div>
            </li>
          )
        }
        const between = leg.stops.slice(1, -1)
        return (
          <section key={leg.key} className="planner-leg">
            {transfer && (
              <div className="planner-transfer">
                {transferLines(transfer, arrival, leg.stops[0].time, t).map((line) => <p key={line}>{line}</p>)}
                {missed && <p className="planner-missed-connection">{missed}</p>}
              </div>
            )}
            <ol className="planner-stops" style={{ '--rail': rail } as CSSProperties}>
              {/* The line comes where one boards it: after the platform, before the stops on the way. */}
              {row(leg.stops[0], (
                <h3 className="planner-leg-header">
                  <LineChip name={line} mode={leg.mode} color={leg.color} />
                  {leg.headsign && <>{' '}<span>{`→ ${shortStopName(leg.headsign)}`}</span></>}
                </h3>
              ))}
              {between.length > 0 && (
                <li className="planner-stops-more">
                  <details className="planner-stops-between">
                    <summary>{countText(t, locale, 'stopsOnTheWay', between.length)}</summary>
                    <ol className="planner-stops">{between.map((stop) => row(stop))}</ol>
                  </details>
                </li>
              )}
              {row(leg.stops.at(-1)!)}
            </ol>
          </section>
        )
      })}
    </div>
  )
}
