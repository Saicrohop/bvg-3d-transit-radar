import { describe, expect, it } from 'vitest'

import { createTranslator } from '../i18n'
import type { JourneyItem } from './journeyFormat'
import { icsFileName, journeyAsIcs, journeyAsText } from './journeyShare'
import { u2S25Item } from './testFixtures'
import type { ScheduledLeg } from './types'

const t = createTranslator('en')

/** The U2 and S25 of the shared fixture, on 29 December. */
function journey(second: Partial<ScheduledLeg> = {}, first: Partial<ScheduledLeg> = {}): JourneyItem {
  const item = u2S25Item(
    {},
    { to_stop_name: 'S+U Brandenburger Tor (Berlin)', trip_headsign: 'S Hennigsdorf Bhf (Berlin)', ...second },
    { trip_headsign: 'S+U Pankow (Berlin)', ...first },
  )
  return { ...item, searchedServiceDate: '2026-12-29', suggestion: { ...item.suggestion, service_date: '2026-12-29' } }
}

/** A direct journey of the service date 2026-12-29 with these times. */
function direct(departure: string, arrival: string): JourneyItem {
  const item = journey() as Extract<JourneyItem, { kind: 'transfer' }>
  const [leg] = item.suggestion.legs
  return {
    kind: 'direct',
    searchedServiceDate: '2026-12-29',
    journey: {
      ...leg,
      direction_id: 0,
      service_date: '2026-12-29',
      origin_stop_id: leg.from_stop_id,
      origin_stop_name: leg.from_stop_name,
      destination_stop_id: leg.to_stop_id,
      destination_stop_name: leg.to_stop_name,
      departure_time: departure,
      arrival_time: arrival,
      operation_confirmed: false,
    },
  }
}

const TEXT = [
  'Nollendorfplatz → Brandenburger Tor',
  '29 December 2026, 19:57 – 20:10',
  '19:57 Nollendorfplatz, Platform 2',
  'U2 → Pankow',
  '20:03 Potsdamer Platz',
  '20:09 Potsdamer Platz',
  'S25 → Hennigsdorf',
  '20:10 Brandenburger Tor',
  'A departure is scheduled, but we cannot confirm the service is running.',
]

describe('journeyAsText', () => {
  it('writes the date, the legs and the notice about the timetable', () => {
    expect(journeyAsText(journey(), t, 'en')).toBe(TEXT.join('\n'))
  })

  it('titles the journey with full names when both ends have the same short name', () => {
    const item = journey({ to_stop_name: 'S Nollendorfplatz Bhf (Berlin)' })
    const title = 'U Nollendorfplatz → S Nollendorfplatz Bhf (Berlin)'

    expect(journeyAsText(item, t, 'en').split('\n')[0]).toBe(title)
    expect(property(ics(item), 'SUMMARY')).toBe(title)
  })

  it('spells the date and the platform in the language of the site', () => {
    const lines = journeyAsText(journey(), createTranslator('de'), 'de').split('\n')

    expect(lines[1]).toBe('29. Dezember 2026, 19:57 – 20:10')
    expect(lines[2]).toBe('19:57 Nollendorfplatz, Gleis 2')
  })

  it('names the boarding stop in full when it is another stop of the searched station', () => {
    const lines = journeyAsText(journey(), t, 'en', 'U Nollendorfplatz/Motzstr. (Berlin)').split('\n')

    expect(lines[0]).toBe(TEXT[0])
    expect(lines[2]).toBe('19:57 U Nollendorfplatz/Motzstr. (Berlin), Platform 2')
    expect(lines[5]).toBe(TEXT[5])
  })

  it('leaves a line without headsign alone, and names a line without short name by its mode', () => {
    const lines = journeyAsText(journey({ route_short_name: null }, { trip_headsign: null }), t, 'en').split('\n')

    expect(lines[3]).toBe('U2')
    expect(lines[6]).toBe('S-Bahn → Hennigsdorf')
  })

  it('takes the day of the departure and marks the times of the day after it', () => {
    const lines = journeyAsText(direct('23:50:00', '24:10:00'), t, 'en').split('\n')

    expect(lines[1]).toBe('29 December 2026, 23:50 – 00:10 +1')
    expect(lines[4]).toBe('00:10 +1 Potsdamer Platz')
  })

  it('dates a departure after midnight of the previous service date with the day it leaves', () => {
    const lines = journeyAsText(direct('24:40:00', '24:55:00'), t, 'en').split('\n')

    expect(lines[1]).toBe('30 December 2026, 00:40 – 00:55')
  })
})

describe('a journey with an estimated change', () => {
  const estimated = (estimated_transfer_seconds = 420): JourneyItem => {
    const item = journey() as Extract<JourneyItem, { kind: 'transfer' }>
    const [transfer] = item.suggestion.transfers
    return {
      ...item,
      suggestion: {
        ...item.suggestion,
        transfers: [{ ...transfer, pathway_traversal_seconds: null, estimated_transfer_seconds }],
      },
    }
  }

  it.each([
    ['en', 'allow about 7 min to change (our estimate)'],
    ['de', 'plane etwa 7 min zum Umsteigen ein (unsere Schätzung)'],
    ['pt', 'reserve cerca de 7 min para a troca (estimativa nossa)'],
  ] as const)('says so in the copied text between the arrival and the next departure (%s)', (locale, line) => {
    const words = createTranslator(locale)
    const lines = journeyAsText(estimated(), words, locale).split('\n')

    expect(lines.indexOf(line)).toBe(5)
    expect(lines).toHaveLength(TEXT.length + 1)
  })

  it('rounds the time up to whole minutes in the copied text and the calendar event', () => {
    const line = 'allow about 8 min to change (our estimate)'

    expect(journeyAsText(estimated(437), t, 'en').split('\n')).toContain(line)
    expect(property(ics(estimated(437)), 'DESCRIPTION')).toContain(`\\n${line}\\n`)
  })

  it('says so in the calendar event', () => {
    const text = [...TEXT.slice(0, 5), 'allow about 7 min to change (our estimate)', ...TEXT.slice(5)]

    expect(property(ics(estimated()), 'DESCRIPTION')).toBe(text.join('\\n').replaceAll(',', '\\,'))
  })
})

const STAMP = new Date('2026-12-29T18:00:05.123Z')
const ics = (item: JourneyItem, stop: string | null = null) => journeyAsIcs(item, t, 'en', STAMP, 'id-1', stop)
const unfolded = (file: string) => file.replaceAll('\r\n ', '').split('\r\n')
const property = (file: string, name: string) => (
  unfolded(file).find((line) => line.startsWith(`${name}:`))?.slice(name.length + 1)
)

describe('journeyAsIcs', () => {
  it('makes one event from the departure to the arrival, without a reminder', () => {
    const file = ics(journey())

    expect(unfolded(file)).toEqual([
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//Berlin Pulse//EN',
      'BEGIN:VEVENT',
      'UID:id-1',
      'DTSTAMP:20261229T180005Z',
      'DTSTART:20261229T185700Z',
      'DTEND:20261229T191054Z',
      'SUMMARY:Nollendorfplatz → Brandenburger Tor',
      'LOCATION:Nollendorfplatz',
      `DESCRIPTION:${TEXT.join('\\n').replaceAll(',', '\\,')}`,
      'END:VEVENT',
      'END:VCALENDAR',
      '',
    ])
    expect(file).not.toContain('VALARM')
    expect(file.replaceAll('\r\n', '')).not.toMatch(/[\r\n]/)
  })

  it('escapes what has a meaning of its own in the file', () => {
    const file = ics(journey(), 'A\\B; C, D\r\nE')

    expect(property(file, 'LOCATION')).toBe('A\\\\B\\; C\\, D\\nE')
  })

  it('folds long lines at 75 bytes without cutting a character', () => {
    // Shifted by one byte at a time, so that the two bytes of "ö" meet the limit.
    for (let shift = 0; shift < 80; shift += 1) {
      const name = `${'a'.repeat(shift)}${'Schönhauser Allee '.repeat(6)}→`
      const file = ics(journey(), name)

      for (const line of file.split('\r\n')) {
        expect(new TextEncoder().encode(line).length).toBeLessThanOrEqual(75)
      }
      expect(property(file, 'LOCATION')).toBe(name)
    }
  })

  it('starts a journey after midnight on the right day', () => {
    const file = ics(direct('24:40:00', '24:55:00'))

    expect(property(file, 'DTSTART')).toBe('20261229T234000Z')
    expect(property(file, 'DTEND')).toBe('20261229T235500Z')
  })

  // An end must be later than the start (RFC 5545, 3.8.2.2); without one the event is still valid.
  it.each(['19:57:00', '19:00:00'])('has no end when the arrival is %s', (arrival) => {
    const file = ics(direct('19:57:00', arrival))

    expect(property(file, 'DTSTART')).toBe('20261229T185700Z')
    expect(file).not.toContain('DTEND')
  })
})

describe('icsFileName', () => {
  it.each([
    ['19:57:00', 'berlin-pulse-2026-12-29-1957.ics'],
    ['24:40:00', 'berlin-pulse-2026-12-30-0040.ics'],
  ])('names the file after the day and time of a departure at %s', (departure, name) => {
    expect(icsFileName(direct(departure, '24:55:00'))).toBe(name)
  })
})
