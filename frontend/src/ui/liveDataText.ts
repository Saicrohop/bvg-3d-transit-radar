import { dateLocale, type Locale, type MessageKey } from '../i18n'
import type { SnapshotFreshnessReason, SnapshotFreshnessStatus } from '../realtime/connectionPolicy'
import type { WebSocketConnectionStatus } from '../realtime/useEstimatedVehiclePositions'
import type { VehiclePositionSnapshot } from '../realtime/vehiclePositions'

export const CONNECTION_KEYS: Record<WebSocketConnectionStatus, MessageKey> = {
  connecting: 'connectionConnecting',
  open: 'connectionOpen',
  reconnecting: 'connectionReconnecting',
  closed: 'connectionClosed',
  error: 'connectionError',
}

export const DATA_STATUS_KEYS: Record<SnapshotFreshnessStatus, MessageKey> = {
  awaiting: 'dataAwaiting',
  fresh: 'dataFresh',
  stale: 'dataStale',
}

export const DATA_REASON_KEYS: Record<SnapshotFreshnessReason, MessageKey> = {
  awaiting_snapshot: 'reasonAwaiting',
  recent_snapshot: 'reasonRecent',
  no_recent_snapshot: 'reasonNoRecent',
  invalid_timestamp: 'reasonInvalidTime',
  future_timestamp: 'reasonFutureTime',
  old_snapshot: 'reasonOld',
}

/**
 * Berlin day and time (24 h) of the live data. The source's own time comes first:
 * the server can keep calculating from a feed that has stopped.
 */
export function liveDataTime(
  snapshot: Pick<VehiclePositionSnapshot, 'feed_timestamp' | 'observed_at'>,
  locale: Locale,
): string | null {
  const instant = new Date(snapshot.feed_timestamp ?? snapshot.observed_at)
  if (Number.isNaN(instant.getTime())) return null
  return new Intl.DateTimeFormat(dateLocale(locale), {
    timeZone: 'Europe/Berlin', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).format(instant)
}
