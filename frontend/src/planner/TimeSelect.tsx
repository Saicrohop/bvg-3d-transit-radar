import { useI18n } from '../i18n'
import './planner.css'

const pad = (n: number) => String(n).padStart(2, '0')
const HOURS = Array.from({ length: 24 }, (_, hour) => pad(hour))
const MINUTES = Array.from({ length: 12 }, (_, index) => pad(index * 5))

/** Hour and minute of a time given as HH:MM. */
export function TimeSelect({ value, onChange }: { value: string; onChange(time: string): void }) {
  const { t } = useI18n()
  const [hour, minute] = value.split(':')
  // A minute off the 5-minute grid stays offered, so it is never altered silently.
  const minutes = MINUTES.includes(minute) ? MINUTES : [...MINUTES, minute].sort()

  return (
    <div className="planner-time">
      <label className="planner-label">
        {t('hour')}
        <select className="planner-select" value={hour} onChange={(event) => onChange(`${event.target.value}:${minute}`)}>
          {HOURS.map((option) => <option key={option} value={option}>{option}</option>)}
        </select>
      </label>
      <label className="planner-label">
        {t('minute')}
        <select className="planner-select" value={minute} onChange={(event) => onChange(`${hour}:${event.target.value}`)}>
          {minutes.map((option) => <option key={option} value={option}>{option}</option>)}
        </select>
      </label>
    </div>
  )
}
