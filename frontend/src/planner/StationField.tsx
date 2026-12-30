import {
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from 'react'

import { useI18n } from '../i18n'
import { Icon } from '../ui/Icon'
import { LineChip } from './LineChip'
import { MODE_ORDER } from './modes'
import { normalizeStationName, searchStations } from './searchStations'
import { shortStationNames, shortStopName } from './stopName'
import type { Station, StationLine } from './types'
import './planner.css'

const MAX_CHIPS = 6

function orderedLines(lines: StationLine[]): StationLine[] {
  // Array.prototype.sort is stable, so the given order is kept within a mode.
  return [...lines].sort((a, b) => MODE_ORDER.indexOf(a.mode) - MODE_ORDER.indexOf(b.mode))
}

function optionName(name: string, lines: StationLine[]): string {
  return [name, ...orderedLines(lines).map((line) => line.short_name)].join(', ')
}

function LineChips({ lines }: { lines: StationLine[] }) {
  const ordered = orderedLines(lines)
  const extra = ordered.length - MAX_CHIPS
  return (
    <span className="planner-chips">
      {ordered.slice(0, MAX_CHIPS).map((line, index) => (
        <LineChip key={`${line.short_name}-${index}`} name={line.short_name} mode={line.mode} color={line.color} />
      ))}
      {extra > 0 && <span className="planner-chip planner-chip-more">{`+${extra}`}</span>}
    </span>
  )
}

/**
 * Station combobox. The typed text only filters the list: a station is chosen
 * through `onSelect` alone, and leaving the field restores the chosen name.
 */
export function StationField({ label, stations, failed = false, selected, onSelect, starred, onToggleStar }: {
  label: string
  /** Null until the first list arrives. */
  stations: Station[] | null
  /** The last attempt to load the list failed. */
  failed?: boolean
  selected: Station | undefined
  onSelect(station: Station): void
  /** Ids of the saved stations, listed first. */
  starred: ReadonlySet<string>
  onToggleStar(stationId: string): void
}) {
  const { t } = useI18n()
  const id = useId()
  const listId = `${id}-list`
  const linesId = `${id}-lines`
  const inputRef = useRef<HTMLInputElement>(null)
  const popupRef = useRef<HTMLDivElement>(null)
  /** Whether the last input was a press, and not a key. */
  const pressed = useRef(false)
  const [open, setOpen] = useState(false)
  /** Typed text; null while the field shows the chosen station. */
  const [query, setQuery] = useState<string | null>(null)
  const [activeId, setActiveId] = useState<string | null>(null)

  const shortNames = useMemo(() => shortStationNames(stations ?? []), [stations])
  // A chosen station may be gone from a newer list.
  const shown = (station: Station) => shortNames.get(station.station_id) ?? shortStopName(station.name)

  const results = useMemo(
    () => (open && stations !== null ? searchStations(stations, query ?? '', undefined, starred) : []),
    [open, stations, query, starred],
  )
  // Typed text highlights its best match, so Enter picks a real station; derived, so it
  // also applies to text typed before the list arrived.
  const typed = query !== null && normalizeStationName(query) !== ''
  const highlightedId = activeId ?? (typed ? results[0]?.station_id : undefined)
  const activeIndex = results.findIndex((station) => station.station_id === highlightedId)
  const activeOptionId = activeIndex < 0 ? undefined : `${listId}-${activeIndex}`
  const expanded = results.length > 0

  let status = ''
  if (open && stations === null) status = t(failed ? 'stationsUnavailable' : 'loadingStations')
  else if (open && !expanded) status = t('noStationMatch')

  // Once closed, select the shown name again so the next typing replaces it.
  useLayoutEffect(() => {
    if (!open && document.activeElement === inputRef.current) inputRef.current?.select()
  }, [open, selected])

  // In a low window it may end below what is in sight, also once the list has arrived.
  useEffect(() => {
    if (open) popupRef.current?.scrollIntoView?.({ block: 'nearest' })
  }, [open, expanded])

  useEffect(() => {
    if (activeOptionId) document.getElementById(activeOptionId)?.scrollIntoView?.({ block: 'nearest' })
  }, [activeOptionId, results])

  const close = () => {
    setOpen(false)
    setQuery(null)
    setActiveId(null)
  }

  useEffect(() => {
    if (!open) return
    pressed.current = false
    const onPress = () => {
      pressed.current = true
    }
    const onClick = (event: MouseEvent) => {
      const target = event.target as Node
      // The input and the list answer their own clicks.
      if (target !== inputRef.current && !popupRef.current?.contains(target)) close()
    }
    const onKey = () => {
      pressed.current = false
    }
    // Capturing: a click may remove what was clicked before it gets here.
    document.addEventListener('pointerdown', onPress, true)
    document.addEventListener('click', onClick, true)
    document.addEventListener('keydown', onKey, true)
    return () => {
      document.removeEventListener('pointerdown', onPress, true)
      document.removeEventListener('click', onClick, true)
      document.removeEventListener('keydown', onKey, true)
    }
  }, [open])

  const choose = (station: Station) => {
    onSelect(station)
    close()
  }

  const move = (step: 1 | -1) => {
    const list = open ? results : searchStations(stations ?? [], '', undefined, starred)
    setOpen(true)
    if (list.length === 0) return
    let index: number
    if (open && activeIndex >= 0) index = (activeIndex + step + list.length) % list.length
    else {
      const chosen = list.findIndex((station) => station.station_id === selected?.station_id)
      if (!open && chosen >= 0) index = chosen
      else index = step === 1 ? 0 : list.length - 1
    }
    setActiveId(list[index].station_id)
  }

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      move(event.key === 'ArrowDown' ? 1 : -1)
    } else if (event.key === 'Enter' && open) {
      event.preventDefault()
      if (activeIndex >= 0) choose(results[activeIndex])
    } else if (event.key === 'Escape' && open) {
      event.preventDefault()
      close()
    }
  }

  const onType = (text: string) => {
    setOpen(true)
    setQuery(text)
    setActiveId(null)
  }

  return (
    <div className="planner-station">
      <label className="planner-label" htmlFor={id}>{label}</label>
      <div className="planner-combobox">
        <input
          ref={inputRef}
          id={id}
          className="planner-input"
          type="text"
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={expanded}
          aria-controls={listId}
          aria-activedescendant={activeOptionId}
          aria-describedby={selected && query === null ? linesId : undefined}
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          placeholder={t('searchStation')}
          value={query ?? (selected ? shown(selected) : '')}
          onChange={(event) => onType(event.target.value)}
          onFocus={(event) => event.target.select()}
          onClick={(event) => {
            if (open) return
            event.currentTarget.select()
            setOpen(true)
          }}
          onKeyDown={onKeyDown}
          // A press waits for its click: closing may shorten what scrolls, and the click would miss.
          onBlur={() => {
            if (!pressed.current) close()
          }}
        />
        {/* Pressing inside the popup must not blur the input, or the click would be lost. */}
        <div ref={popupRef} className="planner-popup" data-open={open || undefined} onMouseDown={(event) => event.preventDefault()}>
          <ul id={listId} className="planner-options" role="listbox" aria-label={label} hidden={!expanded}>
            {results.map((station, index) => (
              <li
                key={station.station_id}
                id={`${listId}-${index}`}
                className="planner-option"
                role="option"
                aria-label={
                  starred.has(station.station_id)
                    ? `${optionName(shown(station), station.lines)}, ${t('savedStation')}`
                    : optionName(shown(station), station.lines)
                }
                aria-selected={index === activeIndex}
                onClick={() => choose(station)}
              >
                <span className="planner-option-name">
                  {starred.has(station.station_id) && <Icon name="star-filled" />}
                  {shown(station)}
                </span>
                <LineChips lines={station.lines} />
              </li>
            ))}
          </ul>
          <p className="planner-popup-status" role="status">{status}</p>
        </div>
      </div>
      {selected && query === null && (
        <>
          <div className="planner-station-chosen">
            <span aria-hidden="true">
              <LineChips lines={selected.lines} />
            </span>
            {/* Beside the list, not in it: a button inside an option does not work with a screen reader. */}
            <button
              type="button"
              className="planner-choice planner-star"
              aria-label={t('starStation', { station: shown(selected) })}
              aria-pressed={starred.has(selected.station_id)}
              onClick={() => onToggleStar(selected.station_id)}
            >
              <Icon name={starred.has(selected.station_id) ? 'star-filled' : 'star'} />
            </button>
          </div>
          {/* The chips have no separators and stop at six, so the description is its own text. */}
          <span id={linesId} hidden>
            {orderedLines(selected.lines).map((line) => line.short_name).join(', ')}
          </span>
        </>
      )}
    </div>
  )
}
