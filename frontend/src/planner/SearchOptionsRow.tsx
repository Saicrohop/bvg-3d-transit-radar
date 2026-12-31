import { useI18n } from '../i18n'
import './planner.css'
import type { SearchOptions } from './useJourneySearch'

/** The options of a search, each on or off, also both at once. */
export function SearchOptionsRow({ value, onChange }: {
  value: SearchOptions
  onChange(value: SearchOptions): void
}) {
  const { t } = useI18n()
  const { fewerChanges, withoutBus } = value

  return (
    <div className="planner-toggles" role="group" aria-label={t('searchOptions')}>
      <button
        type="button"
        className="planner-choice"
        aria-pressed={fewerChanges}
        onClick={() => onChange({ ...value, fewerChanges: !fewerChanges })}
      >
        {t('fewerChanges')}
      </button>
      <button
        type="button"
        className="planner-choice"
        aria-pressed={withoutBus}
        onClick={() => onChange({ ...value, withoutBus: !withoutBus })}
      >
        {t('withoutBuses')}
      </button>
    </div>
  )
}
