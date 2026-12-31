import { useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'

import { useI18n, type MessageKey } from '../i18n'
import { Icon } from '../ui/Icon'
import { addDays, berlinNow } from './berlinTime'
import { dayNamer, departureText, type DepartureChoice } from './departureText'
import './planner.css'
import { TimeSelect } from './TimeSelect'
import { useDismiss } from './useDismiss'

const pad = (n: number) => String(n).padStart(2, '0')

/** Days from max(today, min) through max; empty once the schedule has ended. */
function coveredDays(today: string, min: string, max: string): string[] {
  const days: string[] = []
  for (let date = today > min ? today : min; date <= max; date = addDays(date, 1)) days.push(date)
  return days
}

/** Berlin time rounded up to the next multiple of 5 minutes, staying within the day. */
function roundedTime(time: string): string {
  const [hours, minutes] = time.split(':').map(Number)
  const total = Math.min(Math.ceil((hours * 60 + minutes) / 5) * 5, 23 * 60 + 55)
  return `${pad(Math.floor(total / 60))}:${pad(total % 60)}`
}

/** An hour from now, rounded up to the next multiple of 5 minutes, from the day `first` through `last`. */
function inAnHour(now: Date, first: string, last: string): { serviceDate: string; time: string } {
  const minutes = Math.floor(now.getTime() / 60_000) + 60
  // Of the instant, which also crosses midnight; the offset of Berlin is always whole hours.
  const { serviceDate, time } = berlinNow(new Date(Math.ceil(minutes / 5) * 5 * 60_000))
  if (serviceDate > last) return { serviceDate: last, time: '23:55' }
  return { serviceDate: serviceDate < first ? first : serviceDate, time }
}

type Kinds = [DepartureChoice['kind'], MessageKey][]
const KINDS: Kinds = [['now', 'now'], ['at', 'otherTime']]
const WITH_ARRIVAL: Kinds = [['now', 'now'], ['at', 'leaveAtTime'], ['arrive', 'arriveBy']]

/** One button that says when; the choice opens below it. */
export function DepartureChooser({ coverage, arrival = false, value, onChange, now }: {
  coverage: { min: string; max: string }
  /** Whether a time to arrive can be chosen too. */
  arrival?: boolean
  value: DepartureChoice
  onChange(value: DepartureChoice): void
  now: Date
}) {
  const { t, locale } = useI18n()
  const id = useId()
  const buttonId = useId()
  const rootRef = useRef<HTMLDivElement>(null)
  const buttonRef = useRef<HTMLButtonElement>(null)
  const choiceRef = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState(false)

  const close = () => {
    setOpen(false)
    buttonRef.current?.focus({ preventScroll: true })
  }

  useDismiss({
    open,
    rootRef,
    focusRef: rootRef,
    groundKeeps: true,
    // Another control that was clicked or reached keeps the focus.
    onDismiss: (by) => {
      if (by === 'elsewhere') setOpen(false)
      else close()
    },
  })

  // In a low window it may end below what is in sight, also once the days are added.
  useLayoutEffect(() => {
    if (open) choiceRef.current?.scrollIntoView?.({ block: 'nearest' })
  }, [open, value.kind])

  const { serviceDate: today, time: currentTime } = berlinNow(now)
  const { min, max } = coverage
  const days = useMemo(() => coveredDays(today, min, max), [today, min, max])
  const chosenDate = value.kind === 'now' ? null : value.serviceDate
  // A day chosen before midnight stays in the strip, so the choice never becomes invisible.
  const shownDays = useMemo(
    () => (chosenDate !== null && chosenDate >= min && chosenDate < today ? [chosenDate, ...days] : days),
    [chosenDate, days, min, today],
  )
  // A year of days is formatted once, not on every clock tick.
  const labels = useMemo(() => {
    const nameOf = dayNamer(today, locale, t)
    return new Map(shownDays.map((date) => [date, nameOf(date)]))
  }, [shownDays, today, locale, t])

  const chooseKind = (kind: DepartureChoice['kind']) => {
    if (kind === value.kind) {
      // Nothing changes, so the journeys that were found stay.
      if (kind === 'now') close()
    } else if (kind === 'now') onChange({ kind })
    else if (value.kind !== 'now') onChange({ ...value, kind })
    else if (kind === 'at') onChange({ kind, serviceDate: days[0], time: roundedTime(currentTime) })
    else onChange({ kind, ...inAnHour(now, days[0], max) })
  }

  const dayAndTime = () => {
    if (value.kind === 'now') return null
    const { serviceDate, time } = value
    const checkedIndex = shownDays.indexOf(serviceDate)

    const chooseDay = (date: string) => onChange({ ...value, serviceDate: date })

    const onDayKey = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
      const last = shownDays.length - 1
      let next: number
      if (event.key === 'ArrowRight' || event.key === 'ArrowDown') next = index === last ? 0 : index + 1
      else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') next = index === 0 ? last : index - 1
      else if (event.key === 'Home') next = 0
      else if (event.key === 'End') next = last
      else return
      event.preventDefault()
      event.currentTarget.parentElement?.querySelectorAll('button')[next]?.focus()
      chooseDay(shownDays[next])
    }

    return (
      <>
        <div className="planner-days" role="radiogroup" aria-label={t('day')}>
          {shownDays.map((date, index) => (
            <button
              key={date}
              type="button"
              className="planner-choice"
              role="radio"
              aria-checked={index === checkedIndex}
              tabIndex={index === Math.max(checkedIndex, 0) ? 0 : -1}
              onClick={() => chooseDay(date)}
              onKeyDown={(event) => onDayKey(event, index)}
            >
              {labels.get(date)}
            </button>
          ))}
        </div>
        <TimeSelect value={time} onChange={(next) => onChange({ ...value, time: next })} />
      </>
    )
  }

  return (
    <div ref={rootRef} className="planner-departure">
      <button
        ref={buttonRef}
        type="button"
        id={buttonId}
        className="planner-choice planner-when"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => setOpen(!open)}
      >
        <Icon name="clock" />
        {/* Without "Arrive by" it is not a journey that is planned, so nobody leaves. */}
        <span>{value.kind === 'now' && !arrival ? t('now') : departureText(value, now, locale, t)}</span>
        <Icon name="down" />
      </button>
      {open && (
        <div ref={choiceRef} id={id} className="planner-when-choice">
          <div className="planner-kinds" role="group" aria-labelledby={buttonId}>
            {(arrival ? WITH_ARRIVAL : KINDS).map(([kind, label]) => (
              <button
                key={kind}
                type="button"
                className="planner-choice"
                aria-pressed={value.kind === kind}
                // Once the schedule has ended there is no day to choose.
                disabled={kind !== 'now' && value.kind === 'now' && days.length === 0}
                onClick={() => chooseKind(kind)}
              >
                {t(label)}
              </button>
            ))}
          </div>
          {dayAndTime()}
        </div>
      )}
    </div>
  )
}
