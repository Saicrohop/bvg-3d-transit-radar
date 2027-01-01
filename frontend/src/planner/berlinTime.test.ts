import { describe, expect, it } from 'vitest'
import { addDays, berlinNow, clockToEpochMs, departureCountdown, gtfsTimeToEpochMs } from './berlinTime'

describe('test environment', () => {
  it('runs with a non-Berlin local timezone', () => {
    // Sao Paulo is UTC-3: local 23:30 on Dec 10 is 02:30Z on Dec 11.
    expect(new Date('2026-12-10T22:30:00Z').getHours()).toBe(19)
  })
})

describe('berlinNow', () => {
  it('returns Berlin date and time regardless of the device timezone', () => {
    expect(berlinNow(new Date('2026-12-10T22:30:00Z'))).toEqual({ serviceDate: '2026-12-10', time: '23:30' })
    expect(berlinNow(new Date('2026-12-10T23:30:00Z'))).toEqual({ serviceDate: '2026-12-11', time: '00:30' })
  })

  it('handles the spring-forward change', () => {
    expect(berlinNow(new Date('2027-03-28T00:59:00Z'))).toEqual({ serviceDate: '2027-03-28', time: '01:59' })
    expect(berlinNow(new Date('2027-03-28T01:00:00Z'))).toEqual({ serviceDate: '2027-03-28', time: '03:00' })
  })
})

describe('addDays', () => {
  it('moves across month and year boundaries', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01')
    expect(addDays('2027-03-01', -1)).toBe('2027-02-28')
    expect(addDays('2026-12-10', 0)).toBe('2026-12-10')
  })
})

describe('gtfsTimeToEpochMs', () => {
  it('maps a normal winter day', () => {
    expect(gtfsTimeToEpochMs('2026-12-10', '08:00:00')).toBe(Date.parse('2026-12-10T07:00:00Z'))
  })

  it('supports times beyond 24:00:00', () => {
    expect(gtfsTimeToEpochMs('2026-12-10', '24:05:00')).toBe(Date.parse('2026-12-10T23:05:00Z'))
  })

  it('is correct on the spring-forward day (23-hour day)', () => {
    // 2027-03-28: midnight Berlin is 23:00Z on the 27th (CET); 02:00 CET does not exist.
    // Noon Berlin = 10:00Z (CEST); minus 12 h = 22:00Z on the 27th.
    expect(gtfsTimeToEpochMs('2027-03-28', '00:00:00')).toBe(Date.parse('2027-03-27T22:00:00Z'))
    expect(gtfsTimeToEpochMs('2027-03-28', '12:00:00')).toBe(Date.parse('2027-03-28T10:00:00Z'))
    expect(gtfsTimeToEpochMs('2027-03-28', '03:00:00')).toBe(Date.parse('2027-03-28T01:00:00Z'))
  })

  it('is correct on the fall-back day (25-hour day)', () => {
    // 2026-10-25: noon Berlin = 11:00Z (CET); minus 12 h = 23:00Z on the 24th.
    expect(gtfsTimeToEpochMs('2026-10-25', '00:00:00')).toBe(Date.parse('2026-10-24T23:00:00Z'))
    expect(gtfsTimeToEpochMs('2026-10-25', '12:00:00')).toBe(Date.parse('2026-10-25T11:00:00Z'))
  })
})

describe('clockToEpochMs', () => {
  it.each([
    ['2026-12-10', '08:00', '2026-12-10T07:00:00Z'],
    ['2026-07-10', '00:30', '2026-07-09T22:30:00Z'],
    // 02:00 to 03:00 is left out: the next time there is.
    ['2027-03-28', '01:59', '2027-03-28T00:59:00Z'],
    ['2027-03-28', '02:00', '2027-03-28T01:00:00Z'],
    ['2027-03-28', '02:30', '2027-03-28T01:00:00Z'],
    ['2027-03-28', '03:00', '2027-03-28T01:00:00Z'],
    // 02:00 to 03:00 comes twice: the first one.
    ['2026-10-25', '00:30', '2026-10-24T22:30:00Z'],
    ['2026-10-25', '02:30', '2026-10-25T00:30:00Z'],
    ['2026-10-25', '03:00', '2026-10-25T02:00:00Z'],
  ])('gives the instant of %s %s on the clock in Berlin', (date, time, instant) => {
    expect(new Date(clockToEpochMs(date, time))).toEqual(new Date(instant))
  })
})

describe('departureCountdown', () => {
  const now = new Date('2026-12-10T22:58:00Z') // 23:58 Berlin

  it('counts minutes for a departure after midnight on the service day', () => {
    expect(departureCountdown(now, '2026-12-10', '24:05:00')).toEqual({ kind: 'minutes', minutes: 7 })
  })

  it('is none beyond 60 minutes', () => {
    expect(departureCountdown(now, '2026-12-10', '24:59:00')).toEqual({ kind: 'none' }) // +61 min
    expect(departureCountdown(now, '2026-12-10', '24:58:00')).toEqual({ kind: 'minutes', minutes: 60 })
  })

  it('counts from the absolute departure whatever the service date', () => {
    // 00:03 Berlin on 2026-12-11; the previous service day's 24:05 trip leaves at 00:05.
    expect(departureCountdown(new Date('2026-12-10T23:03:00Z'), '2026-12-10', '24:05:00')).toEqual({
      kind: 'minutes',
      minutes: 2,
    })
    expect(departureCountdown(now, '2026-12-11', '00:05:00')).toEqual({ kind: 'minutes', minutes: 7 })
  })

  it('is none for another date more than 60 minutes ahead', () => {
    expect(departureCountdown(now, '2026-12-12', '00:05:00')).toEqual({ kind: 'none' })
    expect(departureCountdown(now, '2026-12-11', '08:00:00')).toEqual({ kind: 'none' })
  })

  it('is departed for a departure of an earlier service date', () => {
    expect(departureCountdown(now, '2026-12-09', '23:59:00')).toEqual({ kind: 'departed' })
  })

  it('is now within the same minute', () => {
    expect(departureCountdown(now, '2026-12-10', '23:58:00')).toEqual({ kind: 'now' })
    expect(departureCountdown(new Date('2026-12-10T22:58:30Z'), '2026-12-10', '23:58:00')).toEqual({ kind: 'now' })
  })

  it('is departed once the minute has passed', () => {
    expect(departureCountdown(now, '2026-12-10', '23:57:00')).toEqual({ kind: 'departed' })
  })

  it('rounds down partial minutes', () => {
    expect(departureCountdown(new Date('2026-12-10T22:59:01Z'), '2026-12-10', '24:05:00')).toEqual({
      kind: 'minutes',
      minutes: 5,
    })
  })
})
