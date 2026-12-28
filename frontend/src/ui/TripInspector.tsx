import type { CSSProperties } from 'react'

import { useI18n, type MessageKey } from '../i18n'
import { useNow } from '../planner/useNow'
import type { EstimatedVehiclePosition, TimingSource } from '../realtime/vehiclePositions'
import { getBerlinTransitLineColor } from './berlinTransitColors'
import { categoryLabel, routeLabel } from './transportPresentation'
import { berlinClock, delayText } from './vehicleText'

const TIMING_LABELS: Record<TimingSource, MessageKey> = {
  schedule_only: 'timingScheduleOnly',
  realtime_delay: 'timingRealtimeDelay',
  absolute_realtime_time: 'timingRealtimeTime',
}

export function TripInspector({ vehicle, stopName, onLocate }: {
  vehicle: EstimatedVehiclePosition | null
  stopName: (stopId: string) => string | null
  onLocate: (vehicle: EstimatedVehiclePosition) => void
}) {
  const { t, locale } = useI18n()
  const now = useNow(5_000)
  if (!vehicle) {
    return <div className="inspector-empty"><span aria-hidden="true" className="target-mark">⌖</span><h2>{t('inspectorEmptyTitle')}</h2><p>{t('inspectorEmptyPrompt')}</p><small>{t('inspectorEmptyNote')}</small></div>
  }
  const headsign = vehicle.trip_headsign?.trim()
  const arrivalPassed = Date.parse(vehicle.estimated_next_arrival) <= now.getTime()
  const arrival = berlinClock(vehicle.estimated_next_arrival) ?? '—'
  const speed = new Intl.NumberFormat(locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 })
  const nameOf = (stopId: string) => stopName(stopId) ?? t('stopNameUnavailable')
  // Identifiers and source values, shown only on request and never translated.
  const details: [MessageKey, string | null | undefined][] = [
    ['detailRouteId', vehicle.route_id],
    ['detailEntityId', vehicle.entity_id],
    ['detailShapeId', vehicle.shape_id],
    ['detailPreviousStopId', vehicle.previous_stop_id],
    ['detailNextStopId', vehicle.next_stop_id],
    ['detailCoordinates', `${vehicle.latitude.toFixed(5)} / ${vehicle.longitude.toFixed(5)}`],
    ['detailHeading', `${vehicle.bearing_degrees.toFixed(1)}°`],
    ['detailDirectionCode', vehicle.direction_id === undefined || vehicle.direction_id === null
      ? null : t('directionCodeValue', { code: vehicle.direction_id })],
    ['detailEvidence', t(TIMING_LABELS[vehicle.timing_source])],
    ['detailServiceDate', vehicle.service_date],
    ['detailArrivalSource', vehicle.estimated_next_arrival],
    ['detailObservedAt', vehicle.observed_at],
    ['detailFeedTime', vehicle.feed_timestamp],
    ['detailUpdateTime', vehicle.trip_update_timestamp],
  ]

  return (
    <div
      className="trip-inspector"
      data-category={vehicle.vehicle_category ?? 'unknown'}
      style={{
        '--mode-color': getBerlinTransitLineColor(
          vehicle.route_short_name,
          vehicle.vehicle_category,
        ),
      } as CSSProperties}
    >
      <div className="trip-hero">
        <p className="eyebrow">{categoryLabel(vehicle.vehicle_category, t)}</p>
        <h2 data-unnamed={!vehicle.route_short_name || undefined}>{routeLabel(vehicle, t)}</h2>
        <span className="estimate-tag">{t('estimatedPosition')}</span>
        <p className="estimate-explanation">{t('estimateExplanation')}</p>
      </div>
      <div className="direction-plate" data-testid="trip-direction">
        <span>{t('destination')}</span>
        <strong>{headsign || t('destinationUnavailable')}</strong>
      </div>
      <dl className="trip-metrics">
        <div><dt>{t('estimatedSpeed')}</dt><dd>{speed.format(vehicle.speed_mps * 3.6)} <small>km/h</small></dd></div>
        <div><dt>{t('delay')}</dt><dd className="trip-delay">{delayText(vehicle.delay_seconds, t)}</dd></div>
      </dl>
      <div className="stop-sequence">
        <div><span className="stop-node" aria-hidden="true" /><small>{t('previousStop')}</small><b data-testid="previous-stop">{nameOf(vehicle.previous_stop_id)}</b></div>
        <div><span className="stop-node" aria-hidden="true" /><small>{t('nextStop')}</small><b data-testid="next-stop">{nameOf(vehicle.next_stop_id)}</b></div>
      </div>
      <dl className="provenance-details">
        <div>
          <dt>{t(arrivalPassed ? 'lastArrivalEstimate' : 'nextArrivalEstimate')}</dt>
          <dd data-testid="next-arrival"><time dateTime={vehicle.estimated_next_arrival}>{arrivalPassed ? t('timePassed', { time: arrival }) : arrival}</time></dd>
        </div>
      </dl>
      <button className="locate-button" onClick={() => onLocate(vehicle)}>{t('showOnMap')} <span aria-hidden="true">↗</span></button>
      <details className="technical-details" data-technical>
        <summary>{t('technicalDetails')}</summary>
        <dl className="provenance-details">
          <div><dt>{t('detailTripId')}</dt><dd data-testid="inspector-trip">{vehicle.trip_id}</dd></div>
          {details.map(([label, value]) => (
            <div key={label}><dt>{t(label)}</dt><dd>{value || '—'}</dd></div>
          ))}
        </dl>
      </details>
    </div>
  )
}
