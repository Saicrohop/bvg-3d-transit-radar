import { describe, expect, it, vi } from 'vitest'
import {
  buildDailyPunctualityUrl,
  fetchDailyPunctuality,
  parseDailyPunctualityResponse,
  type DailyPunctualityResponse,
} from './dailyPunctuality'

const validResponse: DailyPunctualityResponse = {
  date: '2026-10-19',
  most_punctual: [{
    position: 1,
    route_id: 'route-s41',
    route_short_name: 'S41',
    vehicle_category: 's_bahn',
    samples: 80,
    on_time_ratio: 0.91,
    mean_delay_seconds: 16.5,
  }],
  least_punctual: [{
    position: 1,
    route_id: 'route-u8',
    route_short_name: 'U8',
    vehicle_category: 'u_bahn',
    samples: 60,
    on_time_ratio: 0.42,
    mean_delay_seconds: 72.25,
  }],
  totals: { routes: 2, route_categories: 2, samples: 140, on_time: 95, late: 45 },
}

describe('daily punctuality read API', () => {
  it('builds a bounded request for the existing daily ranking endpoint', () => {
    const url = buildDailyPunctualityUrl('http://127.0.0.1:8001/base')
    expect(url).toBe('http://127.0.0.1:8001/base/api/punctuality/daily?limit=10&min_samples=40')
    expect(buildDailyPunctualityUrl('file:///tmp')).toBeNull()
  })

  it('parses the rankings and sample totals without changing their meaning', () => {
    expect(parseDailyPunctualityResponse(validResponse)).toEqual(validResponse)
  })

  it('rejects malformed ratios, dates, categories, and inconsistent totals atomically', () => {
    expect(parseDailyPunctualityResponse({ ...validResponse, date: '2026-02-30' })).toBeNull()
    expect(parseDailyPunctualityResponse({
      ...validResponse,
      most_punctual: [{ ...validResponse.most_punctual[0], on_time_ratio: 1.01 }],
    })).toBeNull()
    expect(parseDailyPunctualityResponse({
      ...validResponse,
      least_punctual: [{ ...validResponse.least_punctual[0], vehicle_category: 'rail' }],
    })).toBeNull()
    expect(parseDailyPunctualityResponse({
      ...validResponse,
      totals: { ...validResponse.totals, late: 44 },
    })).toBeNull()
    expect(parseDailyPunctualityResponse({
      ...validResponse,
      totals: { ...validResponse.totals, routes: 3, route_categories: 2 },
    })).toBeNull()
  })

  it('does not fetch after its request signal is already aborted', async () => {
    const controller = new AbortController()
    const fetcher = vi.fn()
    controller.abort()

    await expect(fetchDailyPunctuality(
      'http://127.0.0.1:8000',
      controller.signal,
      fetcher,
    )).resolves.toBeNull()
    expect(fetcher).not.toHaveBeenCalled()
  })
})
