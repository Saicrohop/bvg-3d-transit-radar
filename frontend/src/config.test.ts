import { describe, expect, it } from 'vitest'
import { resolveReadApiBaseUrl } from './config'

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
