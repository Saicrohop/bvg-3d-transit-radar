const DEFAULT_POSITIONS_WS_URL = 'ws://127.0.0.1:8000/ws/positions'
const DEFAULT_PLANNER_API_BASE_URL = 'http://127.0.0.1:8012'

/** The planner receives origin and destination, so it may only run on this machine. */
export const LOOPBACK_HOSTNAMES: readonly string[] = ['127.0.0.1', 'localhost', '[::1]']

/** Validates a configured HTTP base URL and removes its trailing slashes. */
function parseHttpBaseUrl(variable: string, value: string): URL {
  const url = new URL(value.trim())
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new TypeError(`${variable} must use http or https`)
  }
  if (url.username || url.password || url.search || url.hash) {
    throw new TypeError(`${variable} must not contain credentials, query, or fragment`)
  }
  return url
}

function withoutTrailingSlashes(url: URL): string {
  return `${url.origin}${url.pathname.replace(/\/+$/, '')}`
}

export function resolvePlannerApiBaseUrl(configuredPlannerApiBaseUrl?: string): string {
  if (!configuredPlannerApiBaseUrl?.trim()) return DEFAULT_PLANNER_API_BASE_URL
  const url = parseHttpBaseUrl('VITE_PLANNER_API_BASE_URL', configuredPlannerApiBaseUrl)
  if (!LOOPBACK_HOSTNAMES.includes(url.hostname)) {
    throw new TypeError('VITE_PLANNER_API_BASE_URL must use a loopback host')
  }
  return withoutTrailingSlashes(url)
}

export function resolveReadApiBaseUrl(
  positionsWebSocketUrl: string,
  configuredReadApiBaseUrl?: string,
): string {
  if (configuredReadApiBaseUrl?.trim()) {
    return withoutTrailingSlashes(parseHttpBaseUrl('VITE_READ_API_BASE_URL', configuredReadApiBaseUrl))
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

export const PLANNER_API_BASE_URL = resolvePlannerApiBaseUrl(
  import.meta.env.VITE_PLANNER_API_BASE_URL,
)
