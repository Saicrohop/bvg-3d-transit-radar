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
        const row = (stop: TimelineStop, endpoint: boolean) => {
          const platform = platformLabel(stop.platform, leg.mode, t)
          return (
            <li key={stop.key} className={endpoint ? 'planner-stop planner-stop-end' : 'planner-stop'}>
              <span className="planner-stop-time">
                {formatGtfsTime(stop.time, day.serviceDate, day.searchedServiceDate)}
              </span>
              {' '}
              <span
                className="planner-stop-dot"
                aria-hidden="true"
                style={{ borderColor: rail, backgroundColor: endpoint ? rail : undefined }}
              />
              <span className="planner-stop-text">
                <span className="planner-stop-name">{shortStopName(stop.name)}</span>
                {platform && <>{' '}<span className="planner-stop-platform">{platform}</span></>}
              </span>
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
            <h2 className="planner-leg-header">
              <LineChip name={line} mode={leg.mode} color={leg.color} />
              {leg.headsign && <>{' '}<span>{`→ ${shortStopName(leg.headsign)}`}</span></>}
            </h2>
            <ol className="planner-stops" style={{ borderColor: rail }}>
              {row(leg.stops[0], true)}
              {between.length > 0 && (
                <li>
                  <details className="planner-stops-between">
                    <summary>{countText(t, locale, 'stopsOnTheWay', between.length)}</summary>
                    <ol className="planner-stops">{between.map((stop) => row(stop, false))}</ol>
                  </details>
                </li>
              )}
              {row(leg.stops.at(-1)!, true)}
            </ol>
          </section>
        )
      })}
    </div>
  )
}
