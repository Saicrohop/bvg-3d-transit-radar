import { useEffect, useMemo, useState } from 'react'

import { countText, useI18n } from '../i18n'
import type { EstimatedVehiclePosition, VehicleCategory } from '../realtime/vehiclePositions'
import type { useEstimatedVehiclePositions } from '../realtime/useEstimatedVehiclePositions'
import { LazyRadarMap } from './LazyRadarMap'
import type { MapDisplayMode } from '../map/mapTypes'
import { RouteList } from './RouteList'
import { TripInspector } from './TripInspector'
import { SnapshotTelemetry } from './SnapshotTelemetry'
import { LinePunctualityTable } from './LinePunctualityTable'
import { CONNECTION_KEYS, DATA_REASON_KEYS, DATA_STATUS_KEYS, liveDataTime } from './liveDataText'
import { usePrefersReducedMotion } from './usePrefersReducedMotion'
import {
  MAX_SELECTED_ROUTE_DIRECTIONS,
  categoryLabel,
  routeDirectionKey,
  routeDirectionLabel,
  routeLabel,
} from './transportPresentation'
import { matchVehicles } from './vehicleText'

type OrbitalRadarProps = ReturnType<typeof useEstimatedVehiclePositions> & {
  /** False while another area of the site is shown: the map is off, everything else is kept. */
  active?: boolean
  /** Station name of a stop identifier; without one, stops are shown as unnamed. */
  stopName?: (stopId: string) => string | null
  /** Opens the journey planner, which works without live data. */
  onPlan?: () => void
}

const noStopName = () => null

/** Without a feed the server keeps the connection open and sends nothing at all. */
const FIRST_DATA_WAIT_MS = 45_000

/** True once `waiting` has lasted `ms` without a break. */
function useWaitedTooLong(waiting: boolean, ms: number): boolean {
  const [elapsed, setElapsed] = useState(false)
  useEffect(() => {
    if (!waiting) return undefined
    const timer = setTimeout(() => setElapsed(true), ms)
    return () => {
      clearTimeout(timer)
      setElapsed(false)
    }
  }, [waiting, ms])
  return waiting && elapsed
}

const CATEGORIES = ['u_bahn', 's_bahn', 'bus', 'tram', 'regional', 'unknown'] as const
type CategoryFilter = VehicleCategory | 'unknown'
type MotionPreference = 'system' | 'full' | 'reduced'
type SelectedDirection = Readonly<{
  key: string
  /** The trip it was chosen from; it names the line and direction in the current language. */
  vehicle: EstimatedVehiclePosition
}>

export function OrbitalRadar({
  connectionStatus,
  vehicles,
  snapshot,
  rejectedMessages,
  dataStatus = 'awaiting',
  dataStatusReason = 'awaiting_snapshot',
  active = true,
  stopName = noStopName,
  onPlan,
}: OrbitalRadarProps) {
  const { t, locale } = useI18n()
  const [mapMode, setMapMode] = useState<MapDisplayMode>(() =>
    typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('map') === 'off'
      ? 'off' : 'lite',
  )
  const [panelsHidden, setPanelsHidden] = useState(false)
  const [motionPreference, setMotionPreference] = useState<MotionPreference>('system')
  const systemReducedMotion = usePrefersReducedMotion()
  const reducedMotion = motionPreference === 'system' ? systemReducedMotion : motionPreference === 'reduced'
  const [selectedCategories, setSelectedCategories] = useState<ReadonlySet<CategoryFilter>>(() => new Set())
  const [query, setQuery] = useState('')
  const [selectedDirections, setSelectedDirections] = useState<readonly SelectedDirection[]>([])
  const [limitReached, setLimitReached] = useState(false)
  const [selectedTripId, setSelectedTripId] = useState<string | null>(null)
  const [cameraTarget, setCameraTarget] = useState<{ longitude: number; latitude: number; requestId: number } | null>(null)
  // The map is created again on return and starts at its default view, not at the last target.
  if (!active && cameraTarget) setCameraTarget(null)
  const selectedDirectionKeys = useMemo(
    () => new Set(selectedDirections.map(direction => direction.key)),
    [selectedDirections],
  )
  // Searched before the category filter, so a hidden exact match is not replaced by partial ones.
  const searchedVehicles = useMemo(() => matchVehicles(vehicles, query), [vehicles, query])
  const filteredVehicles = useMemo(
    () => selectedCategories.size === 0
      ? searchedVehicles
      : searchedVehicles.filter(vehicle => selectedCategories.has(vehicle.vehicle_category ?? 'unknown')),
    [searchedVehicles, selectedCategories],
  )
  const mapVehicles = useMemo(
    () => selectedDirectionKeys.size === 0
      ? filteredVehicles
      : vehicles.filter(vehicle => selectedDirectionKeys.has(routeDirectionKey(vehicle))),
    [filteredVehicles, selectedDirectionKeys, vehicles],
  )
  const selectedVehicle = vehicles.find(vehicle => vehicle.trip_id === selectedTripId) ?? null
  const selectedRouteId = selectedVehicle?.route_id ?? null
  const selectedRouteIds = useMemo(() => {
    const selectedRoutes = [...new Set(selectedDirections.map(direction => direction.vehicle.route_id))]
    return selectedRoutes.length > 0
      ? selectedRoutes
      : selectedVehicle ? [selectedVehicle.route_id] : []
  }, [selectedDirections, selectedVehicle])
  function toggleCategory(categoryId: CategoryFilter) {
    setSelectedCategories(current => {
      const next = new Set(current)
      if (next.has(categoryId)) next.delete(categoryId)
      else next.add(categoryId)
      return next
    })
  }
  function toggleRouteDirection(vehicle: EstimatedVehiclePosition) {
    const key = routeDirectionKey(vehicle)
    if (selectedDirectionKeys.has(key)) {
      setSelectedDirections(current => current.filter(direction => direction.key !== key))
      if (selectedVehicle && routeDirectionKey(selectedVehicle) === key) setSelectedTripId(null)
      setLimitReached(false)
      return
    }
    if (selectedDirections.length >= MAX_SELECTED_ROUTE_DIRECTIONS) {
      setLimitReached(true)
      return
    }
    setSelectedDirections(current => [...current, { key, vehicle }])
    setSelectedTripId(vehicle.trip_id)
    setLimitReached(false)
  }
  function removeSelectedDirection(key: string) {
    setSelectedDirections(current => current.filter(direction => direction.key !== key))
    if (selectedVehicle && routeDirectionKey(selectedVehicle) === key) setSelectedTripId(null)
    setLimitReached(false)
  }
  function clearSelectedDirections() {
    setSelectedDirections([])
    setSelectedTripId(null)
    setLimitReached(false)
  }
  function locateVehicle(vehicle: EstimatedVehiclePosition) {
    setCameraTarget(previous => ({ longitude: vehicle.longitude, latitude: vehicle.latitude, requestId: (previous?.requestId ?? 0) + 1 }))
  }
  const connectionLost = connectionStatus !== 'open' && connectionStatus !== 'connecting'
  // Counted while the radar is hidden too: the connection, and so the wait, goes on there.
  const waitedTooLong = useWaitedTooLong(connectionStatus === 'open' && !snapshot, FIRST_DATA_WAIT_MS)
  const noLiveData = !snapshot && (connectionLost || waitedTooLong)
  const dataTime = snapshot && liveDataTime(snapshot, locale)

  function emptyText() {
    if (selectedDirections.length > 0) return t('noPositionsForSelection')
    return t(vehicles.length === 0 ? 'noPositions' : 'noVehicleMatch')
  }

  return (
    <section className="orbital-shell" aria-label={t('navRadar')} hidden={!active} data-reduced-motion={reducedMotion} data-panels-hidden={panelsHidden}>
      <header className="orbital-header">
        <div className="runtime-status" role="status" aria-atomic="true">
          <span className="connection-status" data-status={connectionStatus}>
            <span className="status-dot" aria-hidden="true" />{t(CONNECTION_KEYS[connectionStatus])}
          </span>
          <span className="freshness-status" data-status={dataStatus} data-testid="header-data-status" title={t(DATA_REASON_KEYS[dataStatusReason])}>
            <span className="status-dot" aria-hidden="true" />{t(DATA_STATUS_KEYS[dataStatus])}
          </span>
        </div>
        <nav className="orbital-controls" aria-label={t('displayControls')}>
          <button aria-pressed={mapMode === 'lite'} onClick={() => setMapMode('lite')}>{t('map2d')}</button>
          <button title={t('map3dHint')} aria-pressed={mapMode === '3d'} onClick={() => setMapMode('3d')}>{t('map3d')}</button>
          <button aria-pressed={mapMode === 'off'} onClick={() => setMapMode('off')}>{t('mapNone')}</button>
          <button aria-pressed={panelsHidden} onClick={() => setPanelsHidden(value => !value)}>{t(panelsHidden ? 'showPanels' : 'hidePanels')}</button>
          <button aria-label={t('reduceMotion')} aria-pressed={reducedMotion} title={t(reducedMotion ? 'fullMotionHint' : 'reduceMotionHint')} onClick={() => setMotionPreference(reducedMotion ? 'full' : 'reduced')}>{t(reducedMotion ? 'motionReduced' : 'motionFull')}</button>
        </nav>
      </header>
      <section className="orbital-workspace">
        <div className="map-stage">
          <LazyRadarMap mode={active ? mapMode : 'off'} vehicles={mapVehicles} cameraTarget={cameraTarget} selectedRouteId={selectedRouteId} selectedRouteIds={selectedRouteIds} onVehicleSelect={setSelectedTripId} viewMode={mapMode === '3d' ? '3d' : '2d'} reducedMotion={reducedMotion} />
          <div className="map-caption" aria-label={t('mapStatus')}>
            <span className="eyebrow">{t('networkMap')}</span>
            <b>{t(mapMode === '3d' ? 'map3d' : mapMode === 'lite' ? 'map2d' : 'mapOff')}</b>
            <small>{countText(t, locale, 'mapEstimates', mapVehicles.length)}</small>
            {mapMode !== 'off' && <small className="map-caption-note">{t(reducedMotion ? 'smoothingOff' : 'smoothingOn')}</small>}
          </div>
          {mapMode !== 'off' && (
            <details className="map-legend">
              <summary><span className="legend-summary-mark" aria-hidden="true">◉</span>{t('legend')}</summary>
              <div className="map-legend-items">
                {CATEGORIES.map(id => (
                  <span className="map-legend-item" key={id}>
                    <i className="legend-swatch" data-category={id} aria-hidden="true" />{categoryLabel(id, t)}
                  </span>
                ))}
                <span className="map-legend-item"><i className="legend-route-swatch" aria-hidden="true" />{t('legendSelectedLine')}</span>
                <span className="map-legend-item"><i className="legend-stop-swatch" aria-hidden="true" />{t('legendStops')}</span>
              </div>
            </details>
          )}
        </div>
        <aside className="network-panel hardware-panel" aria-label={t('vehiclesAndLines')} hidden={panelsHidden}>
          <p className="eyebrow">{t('liveData')}</p>
          <strong className="snapshot-total" data-testid="snapshot-count">{snapshot ? new Intl.NumberFormat(locale).format(vehicles.length) : '—'}</strong>
          <p>{t(snapshot && vehicles.length === 1 ? 'positionsTotalOne' : 'positionsTotalMany')}</p>
          {!snapshot && (
            <div className="empty-state">
              <p>{t(noLiveData ? 'noLiveData' : 'awaitingFirstData')}</p>
              {noLiveData && onPlan && <button type="button" onClick={onPlan}>{t('navPlan')}</button>}
            </div>
          )}
          {dataTime && <p>{t('liveDataFrom', { time: dataTime })}</p>}
          {snapshot && dataStatus === 'stale' && (
            <p className="freshness-note">
              <span aria-hidden="true" className="freshness-note-mark">!</span>
              <span>{t('staleNote')} {t(DATA_REASON_KEYS[dataStatusReason])}</span>
            </p>
          )}
          <label className="search-field">
            <span>{t('vehicleSearch')}</span>
            <input type="search" value={query} onChange={event => setQuery(event.target.value)} placeholder={t('vehicleSearchExample')} aria-label={t('vehicleSearch')} aria-describedby="route-search-hint" />
            <small className="route-search-hint" id="route-search-hint">{t('vehicleSearchHint')}</small>
          </label>
          <div className="category-filters" role="group" aria-label={t('filterModes')}>
            <button data-category="all" aria-pressed={selectedCategories.size === 0} onClick={() => setSelectedCategories(new Set())}>{t('allModes')}</button>
            {CATEGORIES.map(id => <button key={id} data-category={id} aria-pressed={selectedCategories.has(id)} onClick={() => toggleCategory(id)}>{categoryLabel(id, t)}</button>)}
          </div>
          {selectedDirections.length > 0 && (
            <section className="selected-directions" aria-label={t('selectedDirections')}>
              <div className="selected-directions-heading">
                <span>{countText(t, locale, 'directionsOnMap', selectedDirections.length)}</span>
                <button type="button" onClick={clearSelectedDirections}>{t('clearSelection')}</button>
              </div>
              <ul>
                {selectedDirections.map(({ key, vehicle }) => {
                  const line = routeLabel(vehicle, t)
                  const direction = routeDirectionLabel(vehicle, t)
                  return (
                    <li key={key}>
                      <button
                        type="button"
                        className="selected-direction-chip"
                        aria-label={t('removeDirection', { line, direction })}
                        onClick={() => removeSelectedDirection(key)}
                      >
                        <strong>{line}</strong><span>→ {direction}</span><i aria-hidden="true">×</i>
                      </button>
                    </li>
                  )
                })}
              </ul>
            </section>
          )}
          {limitReached && <p className="selection-limit-notice" role="status">{t('directionLimit', { max: MAX_SELECTED_ROUTE_DIRECTIONS })}</p>}
          <p className="filter-summary">
            {countText(t, locale, selectedDirections.length > 0 ? 'tripsOnMap' : 'tripsFound', mapVehicles.length)}
          </p>
          {snapshot && mapVehicles.length === 0 && <div className="empty-state"><p>{emptyText()}</p></div>}
          <RouteList vehicles={filteredVehicles} selectedDirectionKeys={selectedDirectionKeys} onToggleDirection={toggleRouteDirection} />
        </aside>
        <aside className={`inspector-panel hardware-panel${selectedVehicle ? ' has-selection' : ' is-empty'}`} aria-label={t('tripPanel')} hidden={panelsHidden}>
          <p className="eyebrow">{t('tripPanel')}</p>
          <TripInspector vehicle={selectedVehicle} stopName={stopName} onLocate={locateVehicle} />
          <p className="model-notice">{t('mapChoiceNote')}</p>
        </aside>
        <div className="bottom-console" hidden={panelsHidden}>
          {snapshot && connectionStatus !== 'open' && <p className="transport-warning" role="status">{t(connectionStatus === 'reconnecting' ? 'lostReconnecting' : 'lostNoConnection')}</p>}
          {rejectedMessages > 0 && <p className="transport-warning" role="status">{t('unreadableData')}</p>}
          <LinePunctualityTable />
          <SnapshotTelemetry snapshot={snapshot} rejectedMessages={rejectedMessages} dataStatus={dataStatus} dataStatusReason={dataStatusReason} />
        </div>
      </section>
      <footer className="orbital-footer">
        <span className="estimate-disclosure">{t('estimateNotice')}</span>
        <span>{t(mapMode === '3d' ? 'footer3d' : mapMode === 'lite' ? 'footer2d' : 'footerNoMap')}</span>
      </footer>
    </section>
  )
}
