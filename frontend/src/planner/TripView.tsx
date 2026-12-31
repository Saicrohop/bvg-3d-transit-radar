import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react'

import { countText, useI18n } from '../i18n'
import { berlinNow, departureCountdown } from './berlinTime'
import { timelineOf, timesOf, type JourneyItem } from './journeyFormat'
import { JourneyRibbon } from './JourneyRibbon'
import { lineLabel, missedConnectionText, tripDay, tripStepText, tripTime } from './journeyText'
import { darkenForWhite, lineColor } from './modes'
import './planner.css'
import { tripMark, tripStep, type TripStep } from './tripStep'
import { useNow } from './useNow'

/** The minutes to the time of the step; far ahead, its day and time. */
function TripCount({ step, serviceDate, now }: { step: TripStep; serviceDate: string; now: Date }) {
  const { t, locale } = useI18n()
  const countdown = departureCountdown(now, serviceDate, step.time)
  switch (countdown.kind) {
    case 'minutes':
      // The unit is "min" in every language of the site, as in "Leaves in 6 min".
      return <p className="planner-trip-count">{countdown.minutes}<small> min</small></p>
    case 'none': {
      const { day, clock } = tripDay(step.time, serviceDate, now, t, locale)
      return <p className="planner-trip-count"><span className="planner-trip-day">{day}</span>{clock}</p>
    }
    default:
      return <p className="planner-trip-count">{t('now')}</p>
  }
}

/** One journey, step by step, by its timetable alone: it knows neither the person nor the train. */
export function TripView({ item, stop = null, onEnd }: {
  /** With what to take after its missed connections, once that is known. */
  item: JourneyItem
  /** Where to board, when it is not at the main stop of the chosen station. */
  stop?: string | null
  onEnd(): void
}) {
  const { t, locale } = useI18n()
  const now = useNow(5_000)
  const titleRef = useRef<HTMLHeadingElement>(null)

  // The button that started the trip is hidden now.
  useLayoutEffect(() => titleRef.current?.focus(), [])

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onEnd()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [onEnd])

  const step = tripStep(item, now)
  const { legs, transfers } = timelineOf(item)
  const { mode, lineName, color } = legs[step.leg]
  const line = lineLabel(lineName, mode, t)
  const { service_date, departure_time, arrival_time } = timesOf(item)
  // When the step began: its words count days from then, so that midnight changes nothing
  // that a screen reader was already told.
  const key = `${step.kind} ${step.leg}`
  const [entered, setEntered] = useState({ key, at: now })
  if (entered.key !== key) setEntered({ key, at: now })
  const { title, sentence } = tripStepText(item, step, stop, entered.key === key ? entered.at : now, t, locale)
  const transfer = step.kind === 'change' ? transfers[step.leg - 1] : undefined
  const missed = transfer && missedConnectionText(transfer, line, berlinNow(now).serviceDate, t, locale)

  return (
    <div
      className="planner-trip"
      style={{ '--trip-line': darkenForWhite(lineColor(mode, lineName, color)) } as CSSProperties}
    >
      <div className="planner-trip-scroll">
        <div className="planner-trip-head">
          <span className="planner-chip planner-trip-chip" data-shape={mode === 's_bahn' ? 'round' : 'square'}>{line}</span>
          <button type="button" className="planner-choice" onClick={onEnd}>{t('endTrip')}</button>
        </div>
        {step.kind !== 'end' && <TripCount step={step} serviceDate={service_date} now={now} />}
        {/* Announced when the step changes; what changes within a step stays outside. */}
        <div className="planner-trip-step" role="status">
          <h2 ref={titleRef} className="planner-trip-title" tabIndex={-1}>{title}</h2>
          <p>{sentence}</p>
        </div>
        {step.kind === 'ride' && step.stopsLeft > 0 && (
          <p className="planner-trip-stops">{countText(t, locale, 'stopsLeft', step.stopsLeft)}</p>
        )}
        {missed && <p className="planner-trip-missed">{missed}</p>}
        <div className="planner-trip-track">
          <JourneyRibbon item={item} white mark={tripMark(item, now)} />
          <p className="planner-trip-ends">
            <span>{tripTime(departure_time, service_date, now, locale)}</span>
            <span>{tripTime(arrival_time, service_date, now, locale)}</span>
          </p>
        </div>
      </div>
      {/* Outside of what scrolls: always visible. */}
      <p className="planner-trip-notice">{t('tripNotice')}</p>
    </div>
  )
}
