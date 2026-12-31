import { describe, expect, it } from 'vitest'
import { PLANNER_API_BASE_URL, resolvePlannerApiBaseUrl, resolveReadApiBaseUrl } from './config'

describe('read API base URL', () => {
  it('derives HTTP origin from the configured WebSocket origin', () => {
    expect(resolveReadApiBaseUrl('ws://127.0.0.1:8000/ws/positions')).toBe('http://127.0.0.1:8000')
    expect(resolveReadApiBaseUrl('wss://radar.example/ws/positions')).toBe('https://radar.example')
  })

  it('prefers an explicit API base and removes trailing slashes', () => {
    expect(resolveReadApiBaseUrl('ws://127.0.0.1:8000/ws/positions', 'https://api.example/v1/'))
      .toBe('https://api.example/v1')
  })
})

describe('planner API base URL', () => {
  it('defaults to the local planner service', () => {
    expect(resolvePlannerApiBaseUrl()).toBe('http://127.0.0.1:8012')
    expect(resolvePlannerApiBaseUrl('  ')).toBe('http://127.0.0.1:8012')
    expect(PLANNER_API_BASE_URL).toBe('http://127.0.0.1:8012')
  })

  it('accepts a configured loopback URL and removes trailing slashes', () => {
    expect(resolvePlannerApiBaseUrl(' http://localhost:9000/ ')).toBe('http://localhost:9000')
    expect(resolvePlannerApiBaseUrl('https://[::1]:8443/planner/')).toBe('https://[::1]:8443/planner')
  })

  it.each([
    ['ws://127.0.0.1:8012', 'must use http or https'],
    ['http://user:secret@127.0.0.1:8012', 'must not contain credentials, query, or fragment'],
    ['http://127.0.0.1:8012?x=1', 'must not contain credentials, query, or fragment'],
    ['http://127.0.0.1:8012#x', 'must not contain credentials, query, or fragment'],
    ['http://192.168.1.20:8012', 'must use a loopback host'],
    ['https://planner.example', 'must use a loopback host'],
  ])('rejects %s', (url, message) => {
    expect(() => resolvePlannerApiBaseUrl(url)).toThrow(`VITE_PLANNER_API_BASE_URL ${message}`)
  })
})
