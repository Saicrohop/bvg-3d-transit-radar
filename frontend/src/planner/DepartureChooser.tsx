import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'

import { dateLocale, useI18n } from '../i18n'
import { Icon } from '../ui/Icon'
import { addDays, berlinNow } from './berlinTime'
import './planner.css'
import { TimeSelect } from './TimeSelect'

export type DepartureChoice = { kind: 'now' } | { kind: 'at'; serviceDate: string; time: string }

/** What takes the focus itself when it is clicked. */
const CONTROLS = 'button, input, select, summary, a, label'
const isControl = (target: EventTarget | null) => target instanceof Element && target.closest(CONTROLS) !== null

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

/** One button that says when to leave; the choice opens below it. */
export function DepartureChooser({ coverage, value, onChange, now }: {
  coverage: { min: string; max: string }
  value: DepartureChoice
  onChange(value: DepartureChoice): void
  now: Date
}) {
  const { t, locale } = useI18n()
  const id = useId()
  const rootRef = useRef<HTMLDivElement>(null)
  const buttonRef = useRef<HTMLButtonElement>(null)
  const choiceRef = useRef<HTMLDivElement>(null)
  /** Whether the last input was a press, and not a key. */
  const pressed = useRef(false)
  const [open, setOpen] = useState(false)

  const close = () => {
    setOpen(false)
    buttonRef.current?.focus({ preventScroll: true })
  }

  useEffect(() => {
    if (!open) return
    pressed.current = false
    const onPress = () => {
      pressed.current = true
    }
    const onClick = (event: MouseEvent) => {
      if (rootRef.current?.contains(event.target as Node)) return
      // A control that was clicked keeps the focus.
      if (isControl(event.target)) setOpen(false)
      else close()
    }
    const onKey = (event: globalThis.KeyboardEvent) => {
      pressed.current = false
      if (event.key === 'Escape') close()
    }
    // Capturing: a click may remove what was clicked before it gets here.
    document.addEventListener('pointerdown', onPress, true)
    document.addEventListener('click', onClick, true)
    document.addEventListener('keydown', onKey, true)
    return () => {
      document.removeEventListener('pointerdown', onPress, true)
      document.removeEventListener('click', onClick, true)
      document.removeEventListener('keydown', onKey, true)
    }
  }, [open])

  // In a low window it may end below what is in sight, also once the days are added.
  useLayoutEffect(() => {
    if (open) choiceRef.current?.scrollIntoView?.({ block: 'nearest' })
  }, [open, value.kind])

  const { serviceDate: today, time: currentTime } = berlinNow(now)
  const { min, max } = coverage
  const days = useMemo(() => coveredDays(today, min, max), [today, min, max])
  const chosenDate = value.kind === 'at' ? value.serviceDate : null
  // A day chosen before midnight stays in the strip, so the choice never becomes invisible.
  const shownDays = useMemo(
    () => (chosenDate !== null && chosenDate >= min && chosenDate < today ? [chosenDate, ...days] : days),
    [chosenDate, days, min, today],
  )
  // A year of days is formatted once, not on every clock tick.
  const labels = useMemo(() => {
    const format = new Intl.DateTimeFormat(dateLocale(locale), {
      // A written month: "1/2" and "1.2." depend on the reader's country.
      timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short',
    })
    const tomorrow = addDays(today, 1)
    return new Map(shownDays.map((date) => {
      if (date === today) return [date, t('today')]
      if (date === tomorrow) return [date, t('tomorrow')]
      return [date, format.format(new Date(`${date}T12:00:00Z`))]
    }))
  }, [shownDays, today, locale, t])

  const selectOtherTime = () => {
    if (value.kind === 'at') return
    onChange({ kind: 'at', serviceDate: days[0], time: roundedTime(currentTime) })
  }

  const otherTime = () => {
    if (value.kind !== 'at') return null
    const { serviceDate, time } = value
    const checkedIndex = shownDays.indexOf(serviceDate)

    const chooseDay = (date: string) => onChange({ kind: 'at', serviceDate: date, time })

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
        <TimeSelect value={time} onChange={(next) => onChange({ kind: 'at', serviceDate, time: next })} />
      </>
    )
  }

  return (
    <div
      ref={rootRef}
      className="planner-departure"
      onBlur={(event) => {
        // Reached by Tab, a control may lie under the open choice. A press waits for its click:
        // closing before would move what is pressed, and the click would miss it.
        if (pressed.current || event.currentTarget.contains(event.relatedTarget)) return
        if (isControl(event.relatedTarget)) setOpen(false)
      }}
    >
      <button
        ref={buttonRef}
        type="button"
        className="planner-choice planner-when"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => setOpen(!open)}
      >
        <Icon name="clock" />
        <span>
          {value.kind === 'now' ? t('leaveNow') : `${labels.get(value.serviceDate) ?? value.serviceDate}, ${value.time}`}
        </span>
        <Icon name="down" />
      </button>
      {open && (
        <div ref={choiceRef} id={id} className="planner-when-choice">
          <div className="planner-kinds">
            <button
              type="button"
              className="planner-choice"
              aria-pressed={value.kind === 'now'}
              onClick={() => {
                // Nothing changes, so the journeys that were found stay.
                if (value.kind === 'now') close()
                else onChange({ kind: 'now' })
              }}
            >
              {t('now')}
            </button>
            <button
              type="button"
              className="planner-choice"
              aria-pressed={value.kind === 'at'}
              disabled={value.kind === 'now' && days.length === 0}
              onClick={selectOtherTime}
            >
              {t('otherTime')}
            </button>
          </div>
          {otherTime()}
        </div>
      )}
    </div>
  )
}
