// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { I18nProvider, type Locale } from '../i18n'
import type { JourneyItem } from '../planner/journeyFormat'
import { directJourneyFixture, u2S25Item } from '../planner/testFixtures'
import type { Station } from '../planner/types'
import { FavoriteList } from './FavoriteList'
import type { FavoriteJourney } from './favorites'

const station = (station_id: string, name: string): Station => ({ station_id, name, child_stop_ids: [], lines: [] })
const NOLLENDORF = station('de:nollen', 'U Nollendorfplatz (Berlin)')
const ALEX = station('de:alex', 'S+U Alexanderplatz Bhf (Berlin)')

const journey = (id: number, name: string, changes: Partial<FavoriteJourney> = {}): FavoriteJourney => ({
  id,
  name,
  origin: { stationId: NOLLENDORF.station_id, name: NOLLENDORF.name },
  destination: { stationId: ALEX.station_id, name: ALEX.name },
  lines: [
    { agencyId: '796', mode: 'u_bahn', shortName: 'U2', directionId: 1, headsign: 'Pankow' },
    { agencyId: null, mode: 'bus', shortName: null, directionId: null, headsign: null },
  ],
  time: '08:02',
  days: [1, 2, 6],
  ...changes,
})
const WORK = journey(1, 'Work')
const HOME = journey(2, 'Home')

type Props = Parameters<typeof FavoriteList>[0]

function setup({
  journeys = [WORK, HOME], stations = [NOLLENDORF, ALEX] as Station[] | null, locale = 'en' as Locale,
  upcoming = new Map<number, JourneyItem>(), now = new Date(),
} = {}) {
  const onOpen = vi.fn<Props['onOpen']>()
  const onReplace = vi.fn<Props['onReplace']>().mockReturnValue(true)
  const onRemove = vi.fn<Props['onRemove']>().mockReturnValue(true)
  let replaceAll!: (next: FavoriteJourney[]) => void

  function Harness() {
    const [items, setItems] = useState(journeys)
    replaceAll = setItems
    return (
      <FavoriteList
        journeys={items}
        stations={stations}
        upcoming={upcoming}
        now={now}
        onOpen={onOpen}
        onReplace={(changed) => {
          if (!onReplace(changed)) return false
          setItems(items.map((other) => (other.id === changed.id ? changed : other)))
          return true
        }}
        onRemove={(id) => {
          if (!onRemove(id)) return false
          setItems(items.filter((other) => other.id !== id))
          return true
        }}
      />
    )
  }

  const rendered = render(
    <I18nProvider locale={locale}>
      <Harness />
    </I18nProvider>,
  )
  return { onOpen, onReplace, onRemove, replaceAll: (next: FavoriteJourney[]) => replaceAll(next), ...rendered }
}

const button = (name: string) => screen.getByRole<HTMLButtonElement>('button', { name })
const queryButton = (name: string) => screen.queryByRole('button', { name })
const click = (name: string) => fireEvent.click(button(name))
const title = () => screen.getByRole('heading', { name: 'Your journeys' })
const titles = () => screen.getAllByRole('heading', { level: 3 }).map((heading) => heading.textContent)
const nameField = () => screen.getByRole<HTMLInputElement>('textbox', { name: 'Name' })
const form = () => screen.queryByRole('textbox', { name: 'Name' })
const NOT_SAVED = 'This could not be saved on this device.'
const GONE = 'A station of this journey is no longer in the schedule. Delete it and save it again.'

afterEach(cleanup)

describe('FavoriteList', () => {
  it('shows nothing without saved journeys', () => {
    const { container } = setup({ journeys: [] })

    expect(container.innerHTML).toBe('')
  })

  it.each([
    ['with the station list', [station('de:s-buch', 'S Buch (Berlin)'), station('de:buch', 'Buch')]],
    ['before the list arrives', null],
  ])('keeps the full names of two stations that would look the same, %s', (_, stations) => {
    const journey = {
      ...WORK,
      origin: { stationId: 'de:s-buch', name: 'S Buch (Berlin)' },
      destination: { stationId: 'de:buch', name: 'Buch' },
    }
    setup({ journeys: [journey], stations })

    expect(screen.getByText('S Buch (Berlin) → Buch')).toBeTruthy()
    click('Edit Work')
    expect(screen.getByRole('form').textContent).toContain('S Buch (Berlin) → Buch')
  })

  it('shows each journey in saved order with stations, lines, time and days', () => {
    setup({ journeys: [HOME, WORK] })

    expect(title()).toBeTruthy()
    expect(titles()).toEqual(['Home', 'Work'])
    const card = screen.getByRole('article', { name: 'Work' })
    expect(within(card).getByText('Nollendorfplatz → Alexanderplatz')).toBeTruthy()
    expect(within(card).getAllByRole('listitem').map((line) => line.textContent)).toEqual(['U2', 'Bus'])
    expect(within(card).getByText('I leave at 08:02')).toBeTruthy()
    expect(within(card).getByText('Mon, Tue, Sat').getAttribute('aria-hidden')).toBe('true')
    expect(within(card).getByText('Days: Monday, Tuesday, Saturday')).toBeTruthy()
  })

  it.each([
    ['soon', '2026-11-03T06:56:00Z', 'Leaves in 6 min', '08:02 – 08:18, 16 min, direct, Platform 4',
      'U2, 08:02 – 08:18, 16 min, direct, Platform 4, departs in 6 minutes, scheduled time'],
    ['in more than an hour', '2026-11-03T05:00:00Z', '08:02 – 08:18', '16 min, direct, Platform 4',
      'U2, 08:02 – 08:18, 16 min, direct, Platform 4'],
  ])('tells a departure %s to the eye and, with the button, to a screen reader', (_, now, headline, facts, spoken) => {
    const item: JourneyItem = {
      kind: 'direct', journey: directJourneyFixture.direct_journeys[0], searchedServiceDate: '2026-11-03',
    }
    const { container } = setup({ journeys: [WORK], upcoming: new Map([[WORK.id, item]]), now: new Date(now) })
    const card = screen.getByRole('article', { name: 'Work' })

    expect(within(card).getByText(headline).getAttribute('aria-hidden')).toBe('true')
    expect(within(card).getByText(facts).getAttribute('aria-hidden')).toBe('true')
    expect(container.querySelector('.planner-ribbon')).toBeTruthy()
    expect(within(card).queryByRole('list')).toBeNull()
    const described = button('Find journeys for Work').getAttribute('aria-describedby')!
    expect(document.getElementById(described)!.textContent).toBe(spoken)
    // Not a live region: the passing minutes are not announced.
    expect(card.querySelector('[aria-live], [role="status"], [role="alert"]')).toBeNull()
    expect(button('Edit Work').disabled).toBe(false)
    expect(button('Delete Work').disabled).toBe(false)
  })

  it('names the stop to board at when it is another stop of the station, also to a screen reader', () => {
    const joined = { ...NOLLENDORF, other_station_ids: ['de:tram'] }
    const item: JourneyItem = {
      kind: 'direct',
      journey: {
        ...directJourneyFixture.direct_journeys[0], origin_stop_id: 'de:tram::1', origin_stop_name: 'Nollendorfplatz Tram (Berlin)',
      },
    }
    setup({
      journeys: [WORK], stations: [joined, ALEX],
      upcoming: new Map([[WORK.id, item]]), now: new Date('2026-11-03T06:56:00Z'),
    })
    const card = screen.getByRole('article', { name: 'Work' })

    expect(within(card).getByText('from Nollendorfplatz Tram').getAttribute('aria-hidden')).toBe('true')
    const described = button('Find journeys for Work').getAttribute('aria-describedby')!
    expect(document.getElementById(described)!.textContent)
      .toContain('Platform 4, from Nollendorfplatz Tram, departs in 6 minutes')
  })

  it('says of a saved journey that a change is estimated, to the eye and to a screen reader', () => {
    const item = u2S25Item({ pathway_traversal_seconds: null, estimated_transfer_seconds: 420 })
    setup({ journeys: [WORK], upcoming: new Map([[WORK.id, item]]), now: new Date('2026-12-11T18:51:00Z') })
    const card = screen.getByRole('article', { name: 'Work' })

    expect(within(card).getByText('19:57 – 20:10, 13 min, 1 change, estimated change, Platform 2')).toBeTruthy()
    const described = button('Find journeys for Work').getAttribute('aria-describedby')!
    expect(document.getElementById(described)!.textContent).toContain(', 1 change, estimated change, ')
  })

  it.each([
    // Asked before midnight for a departure of the next day, and shown after midnight.
    ['of the day that has begun', '2026-11-04', '00:10:00', '2026-11-03', '2026-11-03T23:05:00Z', /^00:10 – /],
    ['still of tomorrow', '2026-11-03', '24:10:00', '2026-11-03', '2026-11-03T22:50:00Z', /^00:10 \+1 – /],
    ['of a night trip of yesterday', '2026-11-03', '24:10:00', '2026-11-03', '2026-11-03T23:05:00Z', /^00:10 – /],
  ])('marks the day of a departure %s against today in Berlin', (_, service_date, departure_time, asked, now, times) => {
    const item: JourneyItem = {
      kind: 'direct',
      journey: { ...directJourneyFixture.direct_journeys[0], service_date, departure_time, arrival_time: departure_time },
      searchedServiceDate: asked,
    }
    setup({ journeys: [WORK], upcoming: new Map([[WORK.id, item]]), now: new Date(now) })

    expect(within(screen.getByRole('article', { name: 'Work' })).getByText(times)).toBeTruthy()
  })

  it('has one button that opens a journey, and draws edit and delete as icons', () => {
    setup({ journeys: [WORK] })
    const buttons = within(screen.getByRole('article', { name: 'Work' })).getAllByRole('button')

    expect(buttons.map((one) => [
      one.getAttribute('aria-label'), one.textContent, one.querySelector('svg')?.getAttribute('data-icon'),
    ])).toEqual([
      ['Find journeys for Work', '', undefined],
      ['Edit Work', '', 'edit'],
      ['Delete Work', '', 'delete'],
    ])
  })

  it('opens a journey with the current stations, found by id', () => {
    const renamed = { ...ALEX, name: 'Alexanderplatz (new name)' }
    const { onOpen } = setup({ stations: [renamed, NOLLENDORF] })

    click('Find journeys for Work')

    expect(onOpen).toHaveBeenCalledExactlyOnceWith(NOLLENDORF, renamed)
  })

  it('cannot open while the station list loads, but can edit and delete', () => {
    const { onOpen } = setup({ stations: null })

    expect(button('Find journeys for Work').disabled).toBe(true)
    click('Find journeys for Work')
    expect(onOpen).not.toHaveBeenCalled()
    expect(screen.queryByText(GONE)).toBeNull()
    expect(button('Edit Work').disabled).toBe(false)
    expect(button('Delete Work').disabled).toBe(false)
  })

  it('explains a station that is gone, without taking another one of the same name', () => {
    setup({ journeys: [WORK], stations: [NOLLENDORF, { ...ALEX, station_id: 'de:alex-2' }] })

    expect(screen.getByText(GONE)).toBeTruthy()
    expect(queryButton('Find journeys for Work')).toBeNull()
    expect(button('Delete Work')).toBeTruthy()
  })

  it('edits a journey without offering the return, then gives the focus back', () => {
    const { onReplace } = setup()
    click('Edit Work')
    expect(screen.getByRole('form', { name: 'Edit Work' })).toBeTruthy()
    expect(document.activeElement).toBe(nameField())
    expect(queryButton('Save and create the return')).toBeNull()

    fireEvent.change(nameField(), { target: { value: 'Office' } })
    click('Sunday')
    click('Save')

    expect(onReplace).toHaveBeenCalledExactlyOnceWith({ ...WORK, name: 'Office', days: [1, 2, 6, 7] })
    expect(form()).toBeNull()
    expect(titles()).toEqual(['Office', 'Home'])
    expect(document.activeElement).toBe(button('Edit Office'))
  })

  it('gives the focus back to the edit button when the form is cancelled', () => {
    const { onReplace } = setup()
    click('Edit Home')

    click('Cancel')

    expect(form()).toBeNull()
    expect(onReplace).not.toHaveBeenCalled()
    expect(document.activeElement).toBe(button('Edit Home'))
  })

  it('keeps the form open and announces every failed edit', () => {
    const { onReplace } = setup()
    onReplace.mockReturnValue(false)
    click('Edit Work')
    fireEvent.change(nameField(), { target: { value: 'Office' } })

    click('Save')
    const first = screen.getByRole('alert')
    expect(first.textContent).toBe(NOT_SAVED)
    click('Save')

    expect(screen.getByRole('alert').textContent).toBe(NOT_SAVED)
    expect(screen.getByRole('alert')).not.toBe(first)
    expect(nameField().value).toBe('Office')
  })

  it('asks before deleting and keeps the journey when cancelled', () => {
    const { onRemove } = setup()
    click('Delete Work')

    const question = screen.getByRole('group', { name: 'Delete Work?' })
    expect(document.activeElement).toBe(within(question).getByRole('button', { name: 'Cancel' }))
    click('Cancel')

    expect(screen.queryByRole('group', { name: 'Delete Work?' })).toBeNull()
    expect(onRemove).not.toHaveBeenCalled()
    expect(titles()).toEqual(['Work', 'Home'])
    expect(document.activeElement).toBe(button('Delete Work'))
  })

  it('deletes after the confirmation and moves the focus to the title', () => {
    const { onRemove } = setup()
    click('Delete Work')

    click('Delete')

    expect(onRemove).toHaveBeenCalledExactlyOnceWith(WORK.id)
    expect(titles()).toEqual(['Home'])
    expect(document.activeElement).toBe(title())
  })

  it('keeps the card and announces every failed deletion', () => {
    const { onRemove } = setup()
    onRemove.mockReturnValue(false)
    click('Delete Work')

    click('Delete')
    const first = screen.getByRole('alert')
    expect(first.textContent).toBe(NOT_SAVED)
    click('Delete')

    expect(screen.getByRole('alert')).not.toBe(first)
    expect(titles()).toEqual(['Work', 'Home'])
    click('Cancel')
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('keeps only one card in edit or confirmation, with the focus on the new one', () => {
    setup()
    click('Delete Home')
    click('Edit Work')

    expect(screen.queryByRole('group', { name: 'Delete Home?' })).toBeNull()
    expect(document.activeElement).toBe(nameField())

    click('Delete Home')

    expect(form()).toBeNull()
    expect(document.activeElement).toBe(button('Cancel'))
  })

  it('does not take the focus back from another card after a failed edit', () => {
    const { onReplace } = setup({ journeys: [HOME, WORK] })
    onReplace.mockReturnValue(false)
    click('Edit Work')
    click('Save')

    click('Delete Home')

    expect(document.activeElement).toBe(button('Cancel'))
  })

  it.each([
    ['form', 'Edit Work'],
    ['confirmation', 'Delete Work'],
  ])('drops the %s of a journey removed elsewhere, also if its id returns', (_, open) => {
    const { replaceAll } = setup()
    click(open)

    act(() => replaceAll([HOME]))
    expect(form()).toBeNull()
    expect(screen.queryByRole('group', { name: 'Delete Work?' })).toBeNull()

    act(() => replaceAll([journey(1, 'Gym'), HOME]))
    expect(form()).toBeNull()
    expect(screen.queryByRole('group', { name: 'Delete Gym?' })).toBeNull()
  })

  it.each([
    ['de', 'Deine Wege', 'Verbindungen für Work suchen', 'Work bearbeiten', 'Work löschen', 'Work löschen?', 'Löschen',
      'Eine Haltestelle dieser Strecke ist nicht mehr im Fahrplan. Lösche sie und speichere sie neu.'],
    ['pt', 'Seus trajetos', 'Buscar viagens de Work', 'Editar Work', 'Apagar Work', 'Apagar Work?', 'Apagar',
      'Uma estação deste trajeto não está mais na tabela de horários. Apague e salve de novo.'],
  ] as const)('speaks %s', (locale, heading, open, edit, remove, question, confirm, gone) => {
    setup({ journeys: [WORK], locale })
    expect(screen.getByRole('heading', { name: heading })).toBeTruthy()
    expect(button(open)).toBeTruthy()
    expect(button(edit)).toBeTruthy()
    click(remove)
    expect(screen.getByRole('group', { name: question })).toBeTruthy()
    expect(button(confirm)).toBeTruthy()

    cleanup()
    setup({ journeys: [WORK], stations: [], locale })
    expect(screen.getByText(gone)).toBeTruthy()
  })
})
