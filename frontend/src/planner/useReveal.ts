import { useCallback, useEffect, useRef, type RefObject } from 'react'

import { usePrefersReducedMotion } from '../ui/usePrefersReducedMotion'

/**
 * A search whose outcome is to be brought into view. `focusFrom` is what had the focus when it
 * started: the outcome takes it from there, or from nowhere if that went away with the first
 * screen. The way back has none, its hint keeps the focus. `since` is the count of ended
 * searches at that moment.
 */
type Reveal = { focusFrom: Element | null; since: number }

const SCROLL_KEYS = new Set(['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' '])

/** Brings what a search led to into view once it has ended, if that was asked for. */
export function useReveal({ active, searching, settled }: {
  /** False while the planner is hidden: it then waits. */
  active: boolean
  searching: boolean
  /** Grows by one each time a search ends with a result or an error. */
  settled: number
}): {
  /** For the element to bring into view. */
  outcomeRef: RefObject<HTMLDivElement | null>
  /** Asks for it; call it when the search starts. */
  reveal(focusFrom: Element | null): void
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
    const onKey = (event: KeyboardEvent) => {
      if (SCROLL_KEYS.has(event.key)) forget()
    }
    window.addEventListener('wheel', forget, { passive: true })
    window.addEventListener('touchmove', forget, { passive: true })
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('wheel', forget)
      window.removeEventListener('touchmove', forget)
      window.removeEventListener('keydown', onKey)
    }
  }, [forget])

  // Once the search has settled there is enough below to scroll to.
  useEffect(() => {
    const mark = pending.current
    const outcome = outcomeRef.current
    if (!active || searching || !mark || settled === mark.since || !outcome) return
    pending.current = null
    const focused = document.activeElement
    if (mark.focusFrom && (focused === mark.focusFrom || focused === document.body)) {
      outcome.focus({ preventScroll: true })
    }
    outcome.scrollIntoView?.({ block: 'start', behavior: reducedMotion ? 'auto' : 'smooth' })
  }, [settled, searching, active, reducedMotion])

  return {
    outcomeRef,
    reveal: (focusFrom) => {
      pending.current = { focusFrom, since: settled }
    },
    forget,
  }
}
