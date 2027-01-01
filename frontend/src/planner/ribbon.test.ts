import { describe, expect, it } from 'vitest'

import { ribbonOf } from './ribbon'
import { directJourneyFixture, u2S25Item } from './testFixtures'

const u2 = { kind: 'ride', seconds: 390, mode: 'u_bahn', shortName: 'U2', color: null }
const s25 = { kind: 'ride', seconds: 96, mode: 's_bahn', shortName: 'S25', color: null }

describe('ribbonOf', () => {
  it('splits a transfer into the walk of the timetable and the wait after it', () => {
    expect(ribbonOf(u2S25Item())).toEqual([u2, { kind: 'walk', seconds: 236 }, { kind: 'wait', seconds: 112 }, s25])
  })

  it('takes the whole gap as the walk without a known walking time', () => {
    expect(ribbonOf(u2S25Item({ pathway_traversal_seconds: null }))).toEqual([u2, { kind: 'walk', seconds: 348 }, s25])
  })

  it('cuts a walk that is longer than the gap, and then nothing waits', () => {
    expect(ribbonOf(u2S25Item({ pathway_traversal_seconds: 500 }))).toEqual([u2, { kind: 'walk', seconds: 348 }, s25])
  })

  it.each([
    ['inside the gap', 300, [{ kind: 'walk', seconds: 300 }, { kind: 'wait', seconds: 48 }]],
    ['longer than the gap', 500, [{ kind: 'walk', seconds: 348 }]],
  ])('takes an estimated time as the walk: %s', (_, estimated_transfer_seconds, between) => {
    const item = u2S25Item({ pathway_traversal_seconds: null, estimated_transfer_seconds })
    expect(ribbonOf(item)).toEqual([u2, ...between, s25])
  })

  it('draws the walk of the timetable when the change also has an estimate', () => {
    expect(ribbonOf(u2S25Item({ estimated_transfer_seconds: 300 })))
      .toEqual([u2, { kind: 'walk', seconds: 236 }, { kind: 'wait', seconds: 112 }, s25])
  })

  it('shows a direct journey as one ride', () => {
    expect(ribbonOf({ kind: 'direct', journey: directJourneyFixture.direct_journeys[0] }))
      .toEqual([{ kind: 'ride', seconds: 990, mode: 'u_bahn', shortName: 'U2', color: '#9C2D91' }])
  })

  it.each([
    ['no gap', '20:03:30'],
    ['a departure before the arrival', '20:03:00'],
  ])('has neither walk nor wait with %s', (_, departure) => {
    const item = u2S25Item({}, { departure_time: departure })
    expect(ribbonOf(item).map((part) => part.kind)).toEqual(['ride', 'ride'])
  })

  // A negative share would make the style of the part invalid.
  it('gives a ride whose arrival is written without its day no time', () => {
    const item = u2S25Item({}, {}, { departure_time: '23:50:00', arrival_time: '00:10:00' })
    expect(ribbonOf(item)[0]).toMatchObject({ kind: 'ride', seconds: 0 })
  })

  it('counts the gap across midnight', () => {
    const item = u2S25Item(
      { pathway_traversal_seconds: null },
      { departure_time: '24:02:00', arrival_time: '24:04:00' },
      { departure_time: '23:50:00', arrival_time: '23:59:00' },
    )
    expect(ribbonOf(item)[1]).toEqual({ kind: 'walk', seconds: 180 })
  })
})
