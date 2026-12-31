import { useCallback, useEffect, useRef, useState } from 'react'

/**
 * After a change of the time or of an option what depends on it waits this long for the next one: the
 * planner finishes even a search that was given up, so not every step through the hours may start one.
 */
export const NEXT_CHANGE_MS = 500

/**
 * Calls `run` once a moment has passed without another call of `soon`. It is the `run` of the
 * latest render, which may know more by then.
 */
export function useSoon<T>(run: (value: T) => void, ms: number): {
  soon(value: T): void
  drop(): void
  /** Whether a call is still to come. */
  waiting: boolean
} {
  const latest = useRef(run)
  latest.current = run
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)

  const [waiting, setWaiting] = useState(false)

  const drop = useCallback(() => {
    clearTimeout(timer.current)
    setWaiting(false)
  }, [])
  useEffect(() => () => clearTimeout(timer.current), [])

  const soon = useCallback((value: T) => {
    drop()
    setWaiting(true)
    timer.current = setTimeout(() => {
      setWaiting(false)
      latest.current(value)
    }, ms)
  }, [drop, ms])

  return { soon, drop, waiting }
}
