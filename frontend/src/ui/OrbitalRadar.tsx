import { useMemo, useState } from 'react'

import { useI18n } from '../i18n'
import type { EstimatedVehiclePosition, VehicleCategory } from '../realtime/vehiclePositions'
import type { useEstimatedVehiclePositions } from '../realtime/useEstimatedVehiclePositions'
import { LazyRadarMap } from './LazyRadarMap'
import type { MapDisplayMode } from '../map/mapTypes'
import { RouteList } from './RouteList'
import { TripInspector } from './TripInspector'
import { SnapshotTelemetry } from './SnapshotTelemetry'
import { LinePunctualityTable } from './LinePunctualityTable'
import { usePrefersReducedMotion } from './usePrefersReducedMotion'
import {
  MAX_SELECTED_ROUTE_DIRECTIONS,
  routeDirectionKey,
  routeDirectionLabel,
  routeLabel,
} from './transportPresentation'
import { matchVehicles } from './vehicleText'

const CONNECTION_LABELS = {
  closed: 'WebSocket desconectado',
  connecting: 'Conectando ao WebSocket',
  error: 'Erro na conexão WebSocket',
  open: 'WebSocket conectado',
  reconnecting: 'Reconectando ao WebSocket',
} as const

const DATA_STATUS_LABELS = {
  awaiting: 'Aguardando dados',
  fresh: 'Dados recentes',
  stale: 'Dados antigos',
} as const

const DATA_STATUS_REASON_LABELS = {
  awaiting_snapshot: 'nenhum snapshot aceito',
  recent_snapshot: 'snapshot recebido recentemente',
  no_recent_snapshot: 'nenhum snapshot válido recebido no limite esperado',
  invalid_timestamp: 'proveniência temporal inválida',
  future_timestamp: 'proveniência temporal futura',
  old_snapshot: 'timestamps do snapshot antigos',
} as const

type OrbitalRadarProps = ReturnType<typeof useEstimatedVehiclePositions> & {
  /** False while another area of the site is shown: the map is off, everything else is kept. */
  active?: boolean
  /** Station name of a stop identifier; without one, stops are shown as unnamed. */
  stopName?: (stopId: string) => string | null
}

const noStopName = () => null

const CATEGORIES = [
  ['all', 'Todos'], ['u_bahn', 'U-Bahn'], ['s_bahn', 'S-Bahn'],
  ['bus', 'Ônibus'], ['tram', 'Tram'], ['regional', 'Regional'], ['unknown', 'Sem categoria'],
] as const
type CategoryFilter = VehicleCategory | 'unknown'
type CategoryControl = CategoryFilter | 'all'
type MotionPreference = 'system' | 'full' | 'reduced'
type SelectedDirection = Readonly<{
  key: string
  routeId: string
  routeLabel: string
  directionLabel: string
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
}: OrbitalRadarProps) {
  const { t } = useI18n()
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
  const [selectionNotice, setSelectionNotice] = useState<string | null>(null)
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
    const selectedRoutes = [...new Set(selectedDirections.map(direction => direction.routeId))]
    return selectedRoutes.length > 0
      ? selectedRoutes
      : selectedVehicle ? [selectedVehicle.route_id] : []
  }, [selectedDirections, selectedVehicle])
  function toggleCategory(categoryId: CategoryControl) {
    if (categoryId === 'all') {
      setSelectedCategories(new Set())
      return
    }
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
      setSelectionNotice(null)
      return
    }
    if (selectedDirections.length >= MAX_SELECTED_ROUTE_DIRECTIONS) {
      setSelectionNotice(`Selecione até ${MAX_SELECTED_ROUTE_DIRECTIONS} sentidos; remova um para adicionar outro.`)
      return
    }
    setSelectedDirections(current => [...current, {
      key,
      routeId: vehicle.route_id,
      routeLabel: routeLabel(vehicle),
      directionLabel: routeDirectionLabel(vehicle),
    }])
    setSelectedTripId(vehicle.trip_id)
    setSelectionNotice(null)
  }
  function removeSelectedDirection(key: string) {
    setSelectedDirections(current => current.filter(direction => direction.key !== key))
    if (selectedVehicle && routeDirectionKey(selectedVehicle) === key) setSelectedTripId(null)
    setSelectionNotice(null)
  }
  function clearSelectedDirections() {
    setSelectedDirections([])
    setSelectedTripId(null)
    setSelectionNotice(null)
  }
  function locateVehicle(vehicle: EstimatedVehiclePosition) {
    setCameraTarget(previous => ({ longitude: vehicle.longitude, latitude: vehicle.latitude, requestId: (previous?.requestId ?? 0) + 1 }))
  }
  return (
    <section className="orbital-shell" aria-label={t('navRadar')} hidden={!active} data-reduced-motion={reducedMotion} data-panels-hidden={panelsHidden}>
      <header className="orbital-header">
        <div className="runtime-status" role="status" aria-atomic="true">
          <span className="connection-status" data-status={connectionStatus}>
            <span className="status-dot" aria-hidden="true" />{CONNECTION_LABELS[connectionStatus]}
          </span>
          <span className="freshness-status" data-status={dataStatus} data-testid="header-data-status" title={DATA_STATUS_REASON_LABELS[dataStatusReason]}>
            <span className="status-dot" aria-hidden="true" />{DATA_STATUS_LABELS[dataStatus]}
          </span>
        </div>
        <nav className="orbital-controls" aria-label="Modo do mapa">
          <button aria-label="Mapa Lite" aria-pressed={mapMode === 'lite'} onClick={() => setMapMode('lite')}>2D LITE</button>
          <button aria-label="Vista 3D" title="Ativa as camadas urbanas e modelos 3D" aria-pressed={mapMode === '3d'} onClick={() => setMapMode('3d')}>3D</button>
          <button aria-label="Somente painéis" aria-pressed={mapMode === 'off'} onClick={() => setMapMode('off')}>Sem mapa</button>
          <button aria-label={panelsHidden ? 'Mostrar painéis' : 'Ocultar painéis'} aria-pressed={panelsHidden} onClick={() => setPanelsHidden(value => !value)}>{panelsHidden ? 'Mostrar painéis' : 'Ocultar painéis'}</button>
          <button aria-label="Reduzir movimento" aria-pressed={reducedMotion} title={reducedMotion ? 'Ativar animações da interface e do mapa, mesmo com movimento reduzido no sistema' : 'Reduzir animações da interface e do mapa'} onClick={() => setMotionPreference(reducedMotion ? 'full' : 'reduced')}>{reducedMotion ? 'Movimento reduzido' : 'Animações ativas'}</button>
        </nav>
      </header>
      <section className="orbital-workspace">
        <div className="map-stage">
          <LazyRadarMap mode={active ? mapMode : 'off'} vehicles={mapVehicles} cameraTarget={cameraTarget} selectedRouteId={selectedRouteId} selectedRouteIds={selectedRouteIds} onVehicleSelect={setSelectedTripId} viewMode={mapMode === '3d' ? '3d' : '2d'} reducedMotion={reducedMotion} />
          <div className="map-caption" aria-label="Estado do mapa">
            <span className="eyebrow">BERLIN / MAPA DA REDE</span>
            <b>{mapMode === '3d' ? '3D · CIDADE EM CAMADAS' : mapMode === 'lite' ? '2D LITE · SEM MODELOS 3D' : 'MAPA DESLIGADO'}</b>
            <small>{mapVehicles.length} estimativas · não GPS</small>
            {mapMode !== 'off' && <small>{reducedMotion ? 'Sem interpolação visual · posições do snapshot aceito' : 'Suavização configurada: até 15 s entre snapshots aceitos, só com mapa disponível; atualidade do snapshot inalterada'}</small>}
          </div>
          {mapMode !== 'off' && (
            <details className="map-legend">
              <summary><span className="legend-summary-mark" aria-hidden="true">◉</span>Legenda</summary>
              <div className="map-legend-items">
                {CATEGORIES.slice(1).map(([id, label]) => (
                  <span className="map-legend-item" key={id}>
                    <i className="legend-swatch" data-category={id} aria-hidden="true" />{label}
                  </span>
                ))}
                <span className="map-legend-item"><i className="legend-route-swatch" aria-hidden="true" />Linha selecionada</span>
                <span className="map-legend-item"><i className="legend-stop-swatch" aria-hidden="true" />Estações / paradas</span>
              </div>
            </details>
          )}
        </div>
        <aside className="network-panel hardware-panel" aria-label="Rede de transporte" hidden={panelsHidden}>
          <p className="eyebrow">REDE / SNAPSHOT</p>
          <strong className="snapshot-total" data-testid="snapshot-count">{snapshot ? vehicles.length : '—'}</strong>
          <p>posições estimadas no snapshot</p>
          {snapshot && dataStatus === 'stale' && (
            <p className="freshness-note"><span aria-hidden="true" className="freshness-note-mark">!</span> Dados antigos — estimativas retidas, não são dados ativos.</p>
          )}
          <label className="search-field">
            <span>{t('vehicleSearch')}</span>
            <input type="search" value={query} onChange={event => setQuery(event.target.value)} placeholder={t('vehicleSearchExample')} aria-label={t('vehicleSearch')} aria-describedby="route-search-hint" />
            <small className="route-search-hint" id="route-search-hint">{t('vehicleSearchHint')}</small>
          </label>
          <div className="category-filters" role="group" aria-label="Filtrar categorias de transporte; múltipla seleção">
            {CATEGORIES.map(([id, label]) => <button key={id} data-category={id} aria-pressed={id === 'all' ? selectedCategories.size === 0 : selectedCategories.has(id as CategoryFilter)} onClick={() => toggleCategory(id)}>{label}</button>)}
          </div>
          {selectedDirections.length > 0 && (
            <section className="selected-directions" aria-label="Sentidos selecionados no mapa">
              <div className="selected-directions-heading">
                <span>{selectedDirections.length} {selectedDirections.length === 1 ? 'sentido' : 'sentidos'} no mapa</span>
                <button type="button" onClick={clearSelectedDirections}>Limpar seleção</button>
              </div>
              <ul>
                {selectedDirections.map(direction => (
                  <li key={direction.key}>
                    <button
                      type="button"
                      className="selected-direction-chip"
                      aria-label={`Remover linha ${direction.routeLabel}, sentido ${direction.directionLabel} do mapa`}
                      onClick={() => removeSelectedDirection(direction.key)}
                    >
                      <strong>{direction.routeLabel}</strong><span>→ {direction.directionLabel}</span><i aria-hidden="true">×</i>
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          )}
          {selectionNotice && <p className="selection-limit-notice" role="status">{selectionNotice}</p>}
          <p className="filter-summary">
            {selectedDirections.length > 0
              ? `${mapVehicles.length} viagens em ${selectedDirections.length} sentidos selecionados`
              : `${filteredVehicles.length} viagens nos filtros`}
          </p>
          {mapVehicles.length === 0 && <p className="empty-state">{selectedDirections.length > 0 ? 'Nenhuma estimativa atual para os sentidos selecionados.' : !snapshot ? 'Aguardando o primeiro snapshot válido.' : vehicles.length === 0 ? 'Snapshot válido sem posições estimadas.' : t('noVehicleMatch')}</p>}
          <RouteList vehicles={filteredVehicles} selectedDirectionKeys={selectedDirectionKeys} onToggleDirection={toggleRouteDirection} />
        </aside>
        <aside className={`inspector-panel hardware-panel${selectedVehicle ? ' has-selection' : ' is-empty'}`} aria-label={t('tripPanel')} hidden={panelsHidden}>
          <p className="eyebrow">{t('tripPanel')}</p>
          <TripInspector vehicle={selectedVehicle} stopName={stopName} onLocate={locateVehicle} />
          <p className="model-notice">Lite usa pontos nativos do mapa, sem Deck ou GLBs. O 3D opcional carrega modelos apenas por escolha explícita. Sem mapa mantém os painéis e a conexão; Lite ainda usa GPU.</p>
        </aside>
        <div className="bottom-console" hidden={panelsHidden}>
          {snapshot && connectionStatus !== 'open' && <p className="transport-warning" role="status">{connectionStatus === 'reconnecting' ? 'Último snapshot preservado; reconectando automaticamente.' : 'Último snapshot preservado; a conexão está indisponível.'}</p>}
          {rejectedMessages > 0 && <p className="transport-warning" role="status">{rejectedMessages} mensagens rejeitadas; apenas snapshots válidos alteram o mapa.</p>}
          <SnapshotTelemetry snapshot={snapshot} dataStatus={dataStatus} dataStatusReason={dataStatusReason} />
          <LinePunctualityTable />
        </div>
      </section>
      <footer className="orbital-footer">
        <span className="estimate-disclosure">Estimativa por TripUpdate · não é GPS</span>
        <span>{mapMode === '3d' ? '3D cartográfico · não simula o trânsito' : mapMode === 'lite' ? '2D Lite · mapa de rede, sem modelos 3D' : 'Mapa oculto · dados e painéis continuam ativos'}</span>
      </footer>
    </section>
  )
}
