const DEFAULT_POSITIONS_WS_URL = 'ws://127.0.0.1:8000/ws/positions'

export function resolveReadApiBaseUrl(
  positionsWebSocketUrl: string,
  configuredReadApiBaseUrl?: string,
): string {
  if (configuredReadApiBaseUrl?.trim()) {
    const configured = new URL(configuredReadApiBaseUrl.trim())
    if (configured.protocol !== 'http:' && configured.protocol !== 'https:') {
      throw new TypeError('VITE_READ_API_BASE_URL must use http or https')
    }
    if (configured.username || configured.password || configured.search || configured.hash) {
      throw new TypeError('VITE_READ_API_BASE_URL must not contain credentials, query, or fragment')
    }
    return `${configured.origin}${configured.pathname.replace(/\/+$/, '')}`
  }

  const websocket = new URL(positionsWebSocketUrl)
  if (websocket.protocol === 'ws:') websocket.protocol = 'http:'
  else if (websocket.protocol === 'wss:') websocket.protocol = 'https:'
  else throw new TypeError('VITE_POSITIONS_WS_URL must use ws or wss')
  return websocket.origin
}

export const POSITIONS_WS_URL =
  import.meta.env.VITE_POSITIONS_WS_URL ?? DEFAULT_POSITIONS_WS_URL

export const READ_API_BASE_URL = resolveReadApiBaseUrl(
  POSITIONS_WS_URL,
  import.meta.env.VITE_READ_API_BASE_URL,
)
