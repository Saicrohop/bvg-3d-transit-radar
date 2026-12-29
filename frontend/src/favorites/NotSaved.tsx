import { useI18n } from '../i18n'
import '../planner/planner.css'

/** Says that a change could not be saved. */
export function NotSaved({ attempt }: {
  /** Counts the failed attempts; 0 says nothing. */
  attempt: number
}) {
  const { t } = useI18n()
  if (attempt === 0) return null
  return (
    <div className="planner-problem">
      {/* A new node for each attempt, or a second failure would not be announced. */}
      <p key={attempt} role="alert">{t('notSaved')}</p>
    </div>
  )
}
