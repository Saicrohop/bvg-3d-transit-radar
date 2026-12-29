import { useI18n } from '../i18n'
import { dayContextOf, formatGtfsTime, timelineOf, type JourneyItem } from './journeyFormat'
import { lineLabel, missedConnectionText, platformLabel, transferLines } from './journeyText'
import { LineChip } from './LineChip'
import { mapLineColor } from './modes'
import './planner.css'

export function StopTimeline({ item }: { item: JourneyItem }) {
  const { t } = useI18n()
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
              {leg.headsign && <>{' '}<span>{`→ ${leg.headsign}`}</span></>}
            </h2>
            <ol className="planner-stops" style={{ borderColor: rail }}>
              {leg.stops.map((stop, stopIndex) => {
                const platform = platformLabel(stop.platform, leg.mode, t)
                const endpoint = stopIndex === 0 || stopIndex === leg.stops.length - 1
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
                      <span className="planner-stop-name">{stop.name}</span>
                      {platform && <>{' '}<span className="planner-stop-platform">{platform}</span></>}
                    </span>
                  </li>
                )
              })}
            </ol>
          </section>
        )
      })}
    </div>
  )
}
