import type { ReactNode } from 'react'

const STAR = 'm12 4 2.4 5 5.6.7-4.1 3.8 1.1 5.5-5-2.7-5 2.7 1.1-5.5L4 9.7 9.6 9z'

const SHAPES = {
  swap: <path d="M7 4v15m0 0-3-3m3 3 3-3M17 20V5m0 0-3 3m3-3 3 3" />,
  clock: <><circle cx="12" cy="12" r="8.5" /><path d="M12 7.5V12l3 2" /></>,
  star: <path d={STAR} />,
  'star-filled': <path d={STAR} fill="currentColor" />,
  copy: <><rect x="8.5" y="8.5" width="11" height="11" rx="2.5" /><path d="M15.5 8.5V7A2.5 2.5 0 0 0 13 4.5H7A2.5 2.5 0 0 0 4.5 7v6A2.5 2.5 0 0 0 7 15.5h1.5" /></>,
  calendar: <><rect x="4" y="5.5" width="16" height="14.5" rx="3" /><path d="M4 10h16M8.5 3.5v4M15.5 3.5v4" /></>,
  play: <path d="M7.5 5v14l11-7z" fill="currentColor" />,
  down: <path d="m7 10 5 5 5-5" />,
  back: <path d="M19 12H5m0 0 6-6m-6 6 6 6" />,
  edit: <path d="M4 20h4L19 9l-4-4L4 16zM13.5 6.5l4 4" />,
  delete: <path d="M4 7h16M9 7V4.5h6V7m-9 0 1 13h10l1-13M10 11v5M14 11v5" />,
} satisfies Record<string, ReactNode>

/** A drawn icon in the colour of the text around it; the control it sits in carries the name. */
export function Icon({ name }: { name: keyof typeof SHAPES }) {
  return (
    <svg
      className="icon" data-icon={name} aria-hidden="true" focusable="false"
      width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"
    >
      {SHAPES[name]}
    </svg>
  )
}
