import { useI18n, type MessageKey } from '../i18n'
import type { SnapshotFreshnessReason, SnapshotFreshnessStatus } from '../realtime/connectionPolicy'
import type { VehiclePositionSnapshot } from '../realtime/vehiclePositions'
import { DATA_REASON_KEYS, DATA_STATUS_KEYS } from './liveDataText'

type SnapshotTelemetryProps = Readonly<{
  snapshot: VehiclePositionSnapshot | null
  rejectedMessages: number
  dataStatus: SnapshotFreshnessStatus
  dataStatusReason: SnapshotFreshnessReason
}>

/** Counters, identifiers and source values of the live data, shown only on request. */
export function SnapshotTelemetry({ snapshot, rejectedMessages, dataStatus, dataStatusReason }: SnapshotTelemetryProps) {
  const { t, locale } = useI18n()
  const number = new Intl.NumberFormat(locale)
  const statistics = snapshot?.statistics
  const counters: [MessageKey, number | undefined][] = [
    ['detailUpdatesReceived', statistics?.trip_updates_received],
    ['detailPositionsEstimated', statistics?.positions_estimated],
    ['detailPositionsLeftOut', statistics?.positions_suppressed],
    ['detailMessagesIgnored', rejectedMessages],
  ]
  // Source values, never translated.
  const provenance: [MessageKey, string | null | undefined][] = [
    ['detailCycleId', snapshot?.cycle_id],
    ['detailObservedAt', snapshot?.observed_at],
    ['detailFeedTime', snapshot?.feed_timestamp],
    ['detailFormat', snapshot && `VBB · JSON · v${snapshot.schema_version}`],
  ]

  return (
    <section
      className="snapshot-telemetry hardware-panel"
      aria-label={t('liveDataDetails')}
      data-cycle-id={snapshot?.cycle_id ?? ''}
      data-status={dataStatus}
      data-status-reason={dataStatusReason}
    >
      <details data-technical>
        <summary>{t('liveDataDetails')}</summary>
        <p className="telemetry-reason">
          <strong data-testid="data-status">{t(DATA_STATUS_KEYS[dataStatus])}</strong> · {t(DATA_REASON_KEYS[dataStatusReason])}
        </p>
        <div className="telemetry-counters">
          {counters.map(([label, value]) => (
            <div key={label}><span>{t(label)}</span><strong>{value === undefined ? '—' : number.format(value)}</strong></div>
          ))}
        </div>
        <dl className="provenance-details">
          {provenance.map(([label, value]) => (
            <div key={label}><dt>{t(label)}</dt><dd>{value || '—'}</dd></div>
          ))}
        </dl>
      </details>
    </section>
  )
}
