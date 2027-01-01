import { useEffect, useRef, useState, type ReactNode } from 'react'

import { useI18n } from '../i18n'
import '../planner/planner.css'
import { shownPair } from '../planner/stopName'
import type { Station } from '../planner/types'
import { Icon } from '../ui/Icon'
import type { JourneyDraft } from './favorites'
import { JourneyForm } from './JourneyForm'
import { NotSaved } from './NotSaved'

type View = 'closed' | 'open' | 'failed' | 'saved'

/**
 * The way from a chosen journey to a saved one: a button, then the form in its place. It lives in
 * the open card, so opening another one closes the form.
 */
export function SaveJourney({ draft, stations, allowReturn, onSave, between }: {
  /** What the form starts with. */
  draft: JourneyDraft
  /** Null until the first station list arrives. */
  stations: Station[] | null
  allowReturn: boolean
  /** False when the journey could not be saved. */
  onSave(draft: JourneyDraft, withReturn: boolean): boolean
  /** What stands between the button and the form. */
  between?: ReactNode
}) {
  const { t } = useI18n()
  const [{ view, failures }, setState] = useState<{ view: View; failures: number }>({ view: 'closed', failures: 0 })
  const buttonRef = useRef<HTMLButtonElement>(null)
  const refocus = useRef(false)
  const formShown = view === 'open' || view === 'failed'

  useEffect(() => {
    if (formShown || !refocus.current) return
    refocus.current = false
    buttonRef.current?.focus()
  }, [formShown])

  const show = (next: View) => setState({ view: next, failures: next === 'failed' ? failures + 1 : failures })

  const save = (saved: JourneyDraft, withReturn: boolean) => {
    if (!onSave(saved, withReturn)) return show('failed')
    // With the return, the search takes over: its hint gets the focus.
    refocus.current = !withReturn
    show(withReturn ? 'closed' : 'saved')
  }

  const cancel = () => {
    refocus.current = true
    show('closed')
  }

  return (
    <div className="planner-save-area">
      {!formShown && (
        <button ref={buttonRef} type="button" className="planner-choice" onClick={() => show('open')}>
          <Icon name="star" />
          {t('saveJourney')}
        </button>
      )}
      {between}
      {formShown && (
        <JourneyForm
          label={t('saveJourney')}
          draft={draft}
          names={shownPair(draft.origin, draft.destination, stations)}
          allowReturn={allowReturn}
          onSave={save}
          onCancel={cancel}
        />
      )}
      <NotSaved attempt={view === 'failed' ? failures : 0} />
      {/* Always rendered, so that the message is announced. */}
      <p className="planner-message planner-save-status" role="status">
        {view === 'saved' ? t('journeySaved') : ''}
      </p>
    </div>
  )
}
