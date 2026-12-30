import { useId, useLayoutEffect, useRef, type ReactNode } from 'react'

import { useI18n } from '../i18n'
import { departureCountdown } from './berlinTime'
import { formatGtfsTime, timelineOf, timesOf, type JourneyItem } from './journeyFormat'
import { countdownLabel, countdownText, journeyFacts, lineLabel } from './journeyText'
import { JourneyRibbon } from './JourneyRibbon'
import './planner.css'

export function JourneyCard({ item, stop, now, open, onClick, children }: {
  item: JourneyItem
  /** Where to board, when it is not at the main stop of the chosen station. */
  stop: string | null
  now: Date
  open: boolean
  onClick(): void
  /** What an open card shows. */
  children?: ReactNode
}) {
  const { t, locale } = useI18n()
  const detailId = useId()
  const buttonRef = useRef<HTMLButtonElement>(null)
  const pressed = useRef(false)

  // The card that was open closes. If it was above, this one moves up, maybe out of sight.
  useLayoutEffect(() => {
    if (open && pressed.current) buttonRef.current?.scrollIntoView?.({ block: 'nearest' })
    pressed.current = false
  }, [open])

  const { service_date, departure_time, arrival_time } = timesOf(item)
  const countdown = departureCountdown(now, service_date, departure_time)
  const soon = countdownText(countdown, t, locale)
  const time = (value: string) => formatGtfsTime(value, service_date, item.searchedServiceDate)
  const times = `${time(departure_time)} – ${time(arrival_time)}`
  const facts = journeyFacts(item, t, locale)
  const stopText = stop && t('leavesFrom', { stop })
  const lines = timelineOf(item).legs.map((leg) => lineLabel(leg.lineName, leg.mode, t))
  const label = [lines.join(', '), times, facts, stopText, countdownLabel(countdown, t, locale)]
    .filter(Boolean)
    .join(', ')

  return (
    <div className="planner-journey" data-open={open || undefined}>
      <button
        ref={buttonRef}
        type="button"
        className={countdown.kind === 'departed' ? 'planner-card planner-card-departed' : 'planner-card'}
        aria-expanded={open}
        aria-controls={open ? detailId : undefined}
        // Not `disabled`, which would take the focus away.
        aria-disabled={open || undefined}
        aria-label={label}
        onClick={() => {
          // One card is always open, so the open one does not close.
          if (open) return
          pressed.current = true
          onClick()
        }}
      >
        {/* Without a countdown the times are the headline. */}
        <span className="planner-card-head">
          <span className="planner-card-headline">{soon ?? times}</span>
          {soon && <span className="planner-card-times">{times}</span>}
        </span>
        <JourneyRibbon item={item} />
        <span className="planner-card-facts">{facts}</span>
        {stopText && <span className="planner-card-facts">{stopText}</span>}
      </button>
      {/* Beside the button, not in it: it has controls of its own. */}
      {open && (
        <div id={detailId} className="planner-journey-detail" role="region" aria-label={t('journeyDetailRegion')}>
          {children}
        </div>
      )}
    </div>
  )
}
