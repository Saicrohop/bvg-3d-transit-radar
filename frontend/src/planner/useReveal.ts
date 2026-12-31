import { useCallback, useEffect, useRef, type RefObject } from 'react'

import { usePrefersReducedMotion } from '../ui/usePrefersReducedMotion'

/**
 * A search whose outcome is to be brought into view. `focusFrom` is what had the focus when it
 * started: the outcome takes it from there, or from nowhere if that went away with the first
 * screen. The way back has none, its hint keeps the focus. `since` is the count of ended
 * searches at that moment.
 */
type Reveal = { focusFrom: Element | null; scroll: boolean; since: number }

const SCROLL_KEYS = new Set(['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' '])

/** Brings what a search led to into view once it has ended, if that was asked for. */
export function useReveal({ active, searching, settled }: {
  /** False while the planner is hidden: it then waits. */
  active: boolean
  searching: boolean
  /** Grows by one each time a search ends with a result or an error. */
  settled: number
}): {
  /** For the element with the outcome. */
  outcomeRef: RefObject<HTMLDivElement | null>
  /** Asks for it; call it when the search starts. Without `scroll` only the focus moves. */
  reveal(focusFrom: Element | null, scroll: boolean): void
  /** The search was stopped or replaced. */
  forget(): void
} {
  const outcomeRef = useRef<HTMLDivElement>(null)
  const pending = useRef<Reveal | null>(null)
  const reducedMotion = usePrefersReducedMotion()
  const forget = useCallback(() => {
    pending.current = null
  }, [])

  // A person who is scrolling is not pulled away. Not the scroll event: our own call fires it.
  useEffect(() => {
    const stay = () => {
      if (pending.current) pending.current.scroll = false
    }
    const onKey = (event: KeyboardEvent) => {
      if (SCROLL_KEYS.has(event.key)) stay()
    }
    window.addEventListener('wheel', stay, { passive: true })
    window.addEventListener('touchmove', stay, { passive: true })
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('wheel', stay)
      window.removeEventListener('touchmove', stay)
      window.removeEventListener('keydown', onKey)
    }
  }, [])

  // Once the search has settled there is enough below to scroll to.
  useEffect(() => {
    const mark = pending.current
    const outcome = outcomeRef.current
    if (!active || searching || !mark || settled === mark.since || !outcome) return
    pending.current = null
    const focused = document.activeElement
    // Who scrolled or typed there goes on from there; a focus that got lost is given back anyway.
    if (mark.focusFrom && (focused === document.body || (mark.scroll && focused === mark.focusFrom))) {
      outcome.focus({ preventScroll: true })
    }
    if (!mark.scroll) return
    // Only as far as it takes to see the open journey, or what is said instead of one: the map and
    // the line of the search are above.
    const card = outcome.querySelector('.planner-journey[data-open] > button')
    ;(card ?? outcome).scrollIntoView?.({ block: 'nearest', behavior: reducedMotion ? 'auto' : 'smooth' })
  }, [settled, searching, active, reducedMotion])

  return {
    outcomeRef,
    reveal: (focusFrom, scroll) => {
      pending.current = { focusFrom, scroll, since: settled }
    },
    forget,
  }
}
