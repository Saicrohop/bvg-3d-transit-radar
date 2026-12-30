import { useCallback, useEffect, useRef } from 'react'

/**
 * Calls `run` once a moment has passed without another call of `soon`. It is the `run` of the
 * latest render, which may know more by then.
 */
export function useSoon<T>(run: (value: T) => void, ms: number): { soon(value: T): void; drop(): void } {
  const latest = useRef(run)
  latest.current = run
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)

  const drop = useCallback(() => clearTimeout(timer.current), [])
  useEffect(() => drop, [drop])

  const soon = useCallback((value: T) => {
    drop()
    timer.current = setTimeout(() => latest.current(value), ms)
  }, [drop, ms])

  return { soon, drop }
}
