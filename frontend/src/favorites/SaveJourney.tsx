import { useEffect, useRef, useState } from 'react'

import { useI18n } from '../i18n'
import '../planner/planner.css'
import { shownPair } from '../planner/stopName'
import type { Station } from '../planner/types'
import type { JourneyDraft } from './favorites'
import { JourneyForm } from './JourneyForm'
import { NotSaved } from './NotSaved'

type View = 'closed' | 'open' | 'failed' | 'saved'

/** The way from a chosen journey to a saved one: a button, then the form in its place. */
export function SaveJourney({ source, draft, stations, allowReturn, onSave }: {
  /** The chosen journey of the results; another one, or none, closes the form. */
  source: object | null
  /** What the form starts with; null without a chosen journey. */
  draft: JourneyDraft | null
  /** Null until the first station list arrives. */
  stations: Station[] | null
  allowReturn: boolean
  /** False when the journey could not be saved. */
  onSave(draft: JourneyDraft, withReturn: boolean): boolean
}) {
  const { t } = useI18n()
  const [state, setState] = useState<{ source: object | null; view: View; failures: number }>(
    { source, view: 'closed', failures: 0 },
  )
  const buttonRef = useRef<HTMLButtonElement>(null)
  const refocus = useRef(false)
  if (state.source !== source) setState({ source, view: 'closed', failures: 0 })
  const view = state.source === source ? state.view : 'closed'
  const formShown = view === 'open' || view === 'failed'

  useEffect(() => {
    if (formShown || !refocus.current) return
    refocus.current = false
    buttonRef.current?.focus()
  }, [formShown])

  const show = (next: View) =>
    setState({ source, view: next, failures: next === 'failed' ? state.failures + 1 : state.failures })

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
      {draft && !formShown && (
        <button ref={buttonRef} type="button" className="planner-choice" onClick={() => show('open')}>
          {t('saveJourney')}
        </button>
      )}
      {draft && formShown && (
        <JourneyForm
          label={t('saveJourney')}
          draft={draft}
          names={shownPair(draft.origin, draft.destination, stations)}
          allowReturn={allowReturn}
          onSave={save}
          onCancel={cancel}
        />
      )}
      <NotSaved attempt={view === 'failed' ? state.failures : 0} />
      {/* Always rendered, so that the message is announced. */}
      <p className="planner-message planner-save-status" role="status">
        {view === 'saved' ? t('journeySaved') : ''}
      </p>
    </div>
  )
}
