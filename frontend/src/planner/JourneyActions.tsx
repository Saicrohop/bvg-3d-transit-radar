import { useEffect, useRef, useState, type ReactNode, type Ref } from 'react'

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
  /** The way to save the journey. */
  children?: ReactNode
}) {
  const { t, locale } = useI18n()
  const [copied, setCopied] = useState<{ journey: string; key: 'journeyCopied' | 'copyFailed' } | null>(null)
  /** The calendar files that are not freed yet, with the timers that will free them. */
  const files = useRef(new Map<string, number>())

  useEffect(() => {
    const pending = files.current
    return () => {
      for (const [url, timer] of pending) {
        clearTimeout(timer)
        URL.revokeObjectURL(url)
      }
      pending.clear()
    }
  }, [])

  const copy = async () => {
    const journey = journeyKey(item)
    // Emptied first, so that the same message is announced again.
    setCopied(null)
    try {
      // Missing on a page that is not secure.
      await navigator.clipboard.writeText(journeyAsText(item, t, locale, stop))
      setCopied({ journey, key: 'journeyCopied' })
    } catch {
      setCopied({ journey, key: 'copyFailed' })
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
    // Not at once: the browser may not have taken the file yet.
    files.current.set(url, window.setTimeout(() => {
      files.current.delete(url)
      URL.revokeObjectURL(url)
    }))
  }

  return (
    <div className="planner-actions">
      {onStart && (
        <button ref={startRef} type="button" className="planner-submit" onClick={onStart}>
          <Icon name="play" />
          {t('startTrip')}
        </button>
      )}
      {children}
      <button type="button" className="planner-choice" onClick={copy}>
        <Icon name="copy" />
        {t('copyJourney')}
      </button>
      <button type="button" className="planner-choice" onClick={addToCalendar}>
        <Icon name="calendar" />
        {t('addToCalendar')}
      </button>
      {/* Always rendered, so that the message is announced. */}
      <p className="planner-message planner-actions-status" role="status">
        {copied?.journey === journeyKey(item) ? t(copied.key) : ''}
      </p>
    </div>
  )
}
