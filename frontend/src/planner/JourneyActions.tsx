import { useRef, useState, type ReactNode, type Ref } from 'react'

import { useI18n } from '../i18n'
import { Icon } from '../ui/Icon'
import { journeyKey, type JourneyItem } from './journeyFormat'
import { icsFileName, journeyAsIcs, journeyAsText } from './journeyShare'
import './planner.css'

/** What can be done with the open journey. */
export function JourneyActions({ item, stop, onStart, startRef, children }: {
  item: JourneyItem
  /** Where to board, when it is not at the main stop of the chosen station. */
  stop: string | null
  /** Absent when the journey can no longer be followed. */
  onStart?: () => void
  startRef?: Ref<HTMLButtonElement>
  /**
   * The way to save the journey. It places the other actions between its button and its form, so
   * that they are read and reached in the order in which they are seen.
   */
  children?: (others: ReactNode) => ReactNode
}) {
  const { t, locale } = useI18n()
  const [copied, setCopied] = useState<
    { journey: string; key: 'journeyCopied' | 'copyFailed'; attempt: number } | null
  >(null)
  const attempts = useRef(0)

  const copy = async () => {
    const journey = journeyKey(item)
    const attempt = attempts.current += 1
    try {
      // Missing on a page that is not secure.
      await navigator.clipboard.writeText(journeyAsText(item, t, locale, stop))
      setCopied({ journey, key: 'journeyCopied', attempt })
    } catch {
      setCopied({ journey, key: 'copyFailed', attempt })
    }
  }

  const addToCalendar = () => {
    // `randomUUID` too is only there on a secure page.
    const uid = crypto.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`
    const file = journeyAsIcs(item, t, locale, new Date(), uid, stop)
    const url = URL.createObjectURL(new Blob([file], { type: 'text/calendar;charset=utf-8' }))
    const link = document.createElement('a')
    link.href = url
    link.download = icsFileName(item)
    link.click()
    // Much later: the browser may not have taken the file yet, also when another card has opened.
    window.setTimeout(() => URL.revokeObjectURL(url), 60_000)
  }

  const others = (
    <>
      <button type="button" className="planner-choice" onClick={copy}>
        <Icon name="copy" />
        {t('copyJourney')}
      </button>
      <button type="button" className="planner-choice" onClick={addToCalendar}>
        <Icon name="calendar" />
        {t('addToCalendar')}
      </button>
    </>
  )

  return (
    <div className="planner-actions">
      {onStart && (
        <button ref={startRef} type="button" className="planner-submit" onClick={onStart}>
          <Icon name="play" />
          {t('startTrip')}
        </button>
      )}
      {children ? children(others) : others}
      {/* Always rendered, so that the message is announced. */}
      <p className="planner-message planner-actions-status" role="status">
        {/* A new node for each attempt, or the same message would not be announced again. */}
        {copied?.journey === journeyKey(item) && <span key={copied.attempt}>{t(copied.key)}</span>}
      </p>
    </div>
  )
}
