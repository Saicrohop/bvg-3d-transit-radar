import { useEffect, useRef } from 'react'

import { useI18n } from '../i18n'
import '../planner/planner.css'

/** Says that the search is now for the way back, and takes the focus when that begins. */
export function ReturnHint({ returning }: {
  /** A new object each time a return begins; null otherwise. */
  returning: object | null
}) {
  const { t } = useI18n()
  const ref = useRef<HTMLParagraphElement>(null)

  useEffect(() => {
    if (returning) ref.current?.focus()
  }, [returning])

  return (
    <p ref={ref} className="planner-message planner-return-hint" role="status" tabIndex={-1}>
      {returning ? t('chooseReturn') : ''}
    </p>
  )
}
