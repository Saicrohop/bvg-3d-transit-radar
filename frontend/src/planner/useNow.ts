import { useEffect, useState } from 'react'

/** Current time, refreshed every `intervalMs` while the tab is visible. */
export function useNow(intervalMs = 30_000): Date {
  const [now, setNow] = useState(() => new Date())

  useEffect(() => {
    let timer: ReturnType<typeof setInterval> | undefined
    const stop = () => {
      if (timer !== undefined) clearInterval(timer)
      timer = undefined
    }
    const start = () => {
      stop()
      setNow(new Date())
      timer = setInterval(() => setNow(new Date()), intervalMs)
    }
    const follow = () => {
      if (document.visibilityState === 'visible') start()
      else stop()
    }

    follow()
    document.addEventListener('visibilitychange', follow)
    return () => {
      stop()
      document.removeEventListener('visibilitychange', follow)
    }
  }, [intervalMs])

  return now
}
