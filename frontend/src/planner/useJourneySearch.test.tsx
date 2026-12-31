// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'

import { directJourneyFixture } from './testFixtures'
import type { Station } from './types'
import { useJourneySearch } from './useJourneySearch'

const station = (station_id: string): Station => ({ station_id, name: station_id, child_stop_ids: [], lines: [] })

afterEach(cleanup)

it('counts a search once, also when something fails after its answer', async () => {
  const client = {
    planStationJourneys: vi.fn().mockResolvedValue({
      ...directJourneyFixture,
      // Another schedule than the one of the list, which asks for a reload.
      snapshot: { ...directJourneyFixture.snapshot, schedule_hash: 'ffffffff' },
    }),
    planAlternatives: vi.fn().mockResolvedValue(directJourneyFixture),
  }
  const stations = {
    list: { snapshot: directJourneyFixture.snapshot, stations: [] },
    error: null,
    reload: () => { throw new Error('reload failed') },
  }
  const now = new Date('2026-11-03T07:00:00Z')
  const { result } = renderHook(() => useJourneySearch(client, stations, now))

  await act(async () => result.current.search({
    origin: station('a'), destination: station('b'),
    departure: { kind: 'at', serviceDate: '2026-11-03', time: '08:00' },
  }))

  expect(result.current.settled).toBe(1)
  expect(result.current.searching).toBe(false)
})
