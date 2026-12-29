import { useEffect, useId, useRef, useState, type FormEvent } from 'react'

import { dateLocale, useI18n } from '../i18n'
import { lineLabel } from '../planner/journeyText'
import { TimeSelect } from '../planner/TimeSelect'
import '../planner/planner.css'
import type { JourneyDraft } from './favorites'

const NAME_LIMIT = 60
/** 1 is Monday; 1 January 2024 was a Monday. */
const DAYS = [1, 2, 3, 4, 5, 6, 7]

/** Saves a new journey or edits a saved one; storing it is up to the caller. */
export function JourneyForm({ draft, allowReturn, onSave, onCancel }: {
  draft: JourneyDraft
  allowReturn: boolean
  onSave(draft: JourneyDraft, withReturn: boolean): void
  onCancel(): void
}) {
  const { t, locale } = useI18n()
  const id = useId()
  const nameRef = useRef<HTMLInputElement>(null)
  const [name, setName] = useState(() => draft.name.slice(0, NAME_LIMIT))
  const [time, setTime] = useState(draft.time)
  const [days, setDays] = useState(draft.days)

  useEffect(() => nameRef.current?.focus(), [])

  const weekday = (day: number, width: 'short' | 'long') =>
    new Intl.DateTimeFormat(dateLocale(locale), { timeZone: 'UTC', weekday: width })
      .format(new Date(Date.UTC(2024, 0, day)))

  const save = (withReturn: boolean) => {
    if (days.length === 0) return
    // An empty name would make the saved journey unreadable.
    const kept = (name.trim() || draft.name).slice(0, NAME_LIMIT).trim()
    onSave({ ...draft, name: kept, time, days }, withReturn)
  }

  const onSubmit = (event: FormEvent) => {
    event.preventDefault()
    save(false)
  }

  const toggle = (day: number) =>
    setDays(days.includes(day) ? days.filter((other) => other !== day) : [...days, day].sort((a, b) => a - b))

  return (
    <form className="planner-save" aria-label={t('saveJourney')} onSubmit={onSubmit}>
      <p className="planner-save-route">{`${draft.origin.name} → ${draft.destination.name}`}</p>
      <ul className="planner-save-lines">
        {draft.lines.map((line, index) => {
          const label = lineLabel(line.shortName, line.mode, t)
          return <li key={index}>{line.headsign ? `${label} → ${line.headsign}` : label}</li>
        })}
      </ul>
      <label className="planner-label">
        {t('journeyName')}
        <input
          ref={nameRef}
          className="planner-input"
          type="text"
          maxLength={NAME_LIMIT}
          autoComplete="off"
          value={name}
          onChange={(event) => setName(event.target.value)}
        />
      </label>
      <div className="planner-save-group" role="group" aria-labelledby={`${id}-time`}>
        <span id={`${id}-time`} className="planner-label">{t('leaveAt')}</span>
        <TimeSelect value={time} onChange={setTime} />
      </div>
      <div className="planner-save-group" role="group" aria-labelledby={`${id}-days`}>
        <span id={`${id}-days`} className="planner-label">{t('travelDays')}</span>
        <div className="planner-weekdays">
          {DAYS.map((day) => (
            <button
              key={day}
              type="button"
              className="planner-choice planner-weekday"
              aria-label={weekday(day, 'long')}
              aria-pressed={days.includes(day)}
              onClick={() => toggle(day)}
            >
              {weekday(day, 'short')}
            </button>
          ))}
        </div>
      </div>
      <p className="planner-message planner-save-status" role="status">
        {days.length === 0 ? t('chooseDay') : ''}
      </p>
      <div className="planner-save-actions">
        <button type="submit" className="planner-submit" disabled={days.length === 0}>{t('save')}</button>
        {allowReturn && (
          <button type="button" className="planner-choice" disabled={days.length === 0} onClick={() => save(true)}>
            {t('saveWithReturn')}
          </button>
        )}
        <button type="button" className="planner-choice" onClick={onCancel}>{t('cancel')}</button>
      </div>
    </form>
  )
}
