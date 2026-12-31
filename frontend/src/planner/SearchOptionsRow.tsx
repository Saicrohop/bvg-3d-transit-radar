import { useI18n } from '../i18n'
import './planner.css'
import type { SearchOptions } from './useJourneySearch'

/** The options of a search, each on or off, also both at once. The CSS keeps room for a label in bold. */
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
        data-label={t('fewerChanges')}
        onClick={() => onChange({ ...value, fewerChanges: !fewerChanges })}
      >
        <span>{t('fewerChanges')}</span>
      </button>
      <button
        type="button"
        className="planner-choice"
        aria-pressed={withoutBus}
        data-label={t('withoutBuses')}
        onClick={() => onChange({ ...value, withoutBus: !withoutBus })}
      >
        <span>{t('withoutBuses')}</span>
      </button>
    </div>
  )
}
