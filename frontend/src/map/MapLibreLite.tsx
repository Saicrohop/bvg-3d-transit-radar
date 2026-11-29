import { memo, useEffect, useMemo, useRef, useState } from 'react'
import maplibregl, { type GeoJSONSource } from 'maplibre-gl'
import { DARK_CARTO_STYLE_URL, REALTIME_MAP_VIEW } from './mapStyle'
import { createLiteVehicleData, LITE_VEHICLE_LAYER, LITE_VEHICLE_SOURCE } from './liteVehicleLayer'
import { installTransitStopsOverlay } from './transitStops'
import { installSelectedRoutePathOverlay } from './transitRoutePath'
import { resolveSelectedRouteIds, type RadarMapProps } from './mapTypes'
import { useInitialMapActivation } from '../ui/usePageVisibility'
import { applyUrbanContextStyle } from './urbanContextStyle'
import { useVehicleMotion } from './useVehicleMotion'

function MapLibreLiteView({ vehicles, cameraTarget = null, reducedMotion = false, onVehicleSelect, selectedRouteId = null, selectedRouteIds }: RadarMapProps) {
  const resolvedSelectedRouteIds = useMemo(
    () => resolveSelectedRouteIds({ selectedRouteId, selectedRouteIds }),
    [selectedRouteId, selectedRouteIds],
  )
  const activated = useInitialMapActivation()
  const [mapResourceUnavailable, setMapResourceUnavailable] = useState(false)
  const [transitStopsUnavailable, setTransitStopsUnavailable] = useState(false)
  const [routePathStatus, setRoutePathStatus] = useState<'idle' | 'loading' | 'unavailable' | 'empty' | 'unsupported' | 'installation-failed'>('idle')
  const [failure, setFailure] = useState<'initialization' | 'context-lost' | null>(null)
  const [mapLoaded, setMapLoaded] = useState(false)
  const presentedVehicles = useVehicleMotion(vehicles, reducedMotion, mapLoaded && failure === null)
  const container = useRef<HTMLDivElement | null>(null)
  const map = useRef<maplibregl.Map | null>(null)
  const routePathOverlay = useRef<ReturnType<typeof installSelectedRoutePathOverlay> | null>(null)
  const ready = useRef(false)
  const latest = useRef({ vehicles, cameraTarget, reducedMotion, onVehicleSelect, selectedRouteIds: resolvedSelectedRouteIds })
  latest.current = { vehicles, cameraTarget, reducedMotion, onVehicleSelect, selectedRouteIds: resolvedSelectedRouteIds }

  useEffect(() => {
    routePathOverlay.current?.setRoutes(resolvedSelectedRouteIds)
  }, [resolvedSelectedRouteIds])

  useEffect(() => {
    if (ready.current) {
      const source = map.current?.getSource(LITE_VEHICLE_SOURCE) as GeoJSONSource | undefined
      source?.setData(createLiteVehicleData(presentedVehicles, resolvedSelectedRouteIds))
    }
  }, [presentedVehicles, resolvedSelectedRouteIds])

  useEffect(() => {
    const { cameraTarget: target, reducedMotion: reduce } = latest.current
    if (ready.current && target) map.current?.easeTo({
      center: [target.longitude, target.latitude], zoom: 16.5,
      pitch: 0, duration: reduce ? 0 : 700,
    })
  }, [cameraTarget?.requestId, cameraTarget?.longitude, cameraTarget?.latitude])

  useEffect(() => {
    if (!container.current || failure || !activated) return
    let disposed = false
    let created: maplibregl.Map | null = null
    let disposeTransitStops: (() => void) | null = null
    const dispose = () => {
      if (disposed) return
      disposed = true
      disposeTransitStops?.()
      disposeTransitStops = null
      routePathOverlay.current?.dispose()
      routePathOverlay.current = null
      ready.current = false
      map.current = null
      created?.remove()
    }
    try {
      const instance = new maplibregl.Map({
        container: container.current, style: DARK_CARTO_STYLE_URL,
        ...REALTIME_MAP_VIEW, pitch: 0, maxPitch: 0, touchPitch: false, pixelRatio: 1,
      })
      created = instance
      map.current = instance
      instance.addControl(new maplibregl.NavigationControl({ visualizePitch: false }), 'bottom-right')
      instance.on('error', () => { if (!disposed) setMapResourceUnavailable(true) })
      instance.on('webglcontextlost', () => {
        if (disposed) return
        dispose()
        setFailure('context-lost')
      })
      instance.on('load', () => {
        if (disposed) return
        try {
          try {
            applyUrbanContextStyle(instance, 'lite')
          } catch {
            setMapResourceUnavailable(true)
          }
          instance.addSource(LITE_VEHICLE_SOURCE, {
            type: 'geojson', data: createLiteVehicleData(latest.current.vehicles, latest.current.selectedRouteIds),
          })
          instance.addLayer(LITE_VEHICLE_LAYER)
          try {
            routePathOverlay.current = installSelectedRoutePathOverlay(
              instance,
              latest.current.selectedRouteIds,
              undefined,
              {
                onUnavailable: () => { if (!disposed) setRoutePathStatus('unavailable') },
                onAvailable: () => { if (!disposed) setRoutePathStatus('idle') },
                onEmpty: () => { if (!disposed) setRoutePathStatus('empty') },
                onLoading: () => { if (!disposed) setRoutePathStatus('loading') },
                onUnsupported: () => { if (!disposed) setRoutePathStatus('unsupported') },
                beforeLayerId: LITE_VEHICLE_LAYER.id,
              },
            )
          } catch {
            setRoutePathStatus('installation-failed')
          }
          try {
            disposeTransitStops = installTransitStopsOverlay(
              instance,
              undefined,
              () => { if (!disposed) setTransitStopsUnavailable(true) },
              () => { if (!disposed) setTransitStopsUnavailable(false) },
              LITE_VEHICLE_LAYER.id,
            )
          } catch {
            setTransitStopsUnavailable(true)
          }
          const { cameraTarget: target, reducedMotion: reduce } = latest.current
          if (target) instance.easeTo({
            center: [target.longitude, target.latitude], zoom: 16.5,
            pitch: 0, duration: reduce ? 0 : 700,
          })
          ready.current = true
          setMapLoaded(true)
        } catch {
          dispose()
          setFailure('initialization')
        }
      })
      instance.on('click', event => {
        if (disposed || !ready.current) return
        const id = instance.queryRenderedFeatures(event.point, { layers: [LITE_VEHICLE_LAYER.id] })[0]?.properties?.trip_id
        if (typeof id === 'string' && latest.current.vehicles.some(vehicle => vehicle.trip_id === id)) {
          latest.current.onVehicleSelect?.(id)
        }
      })
    } catch {
      dispose()
      setFailure('initialization')
    }
    return dispose
  }, [activated, failure])

  if (failure) return <div className="map-status map-status-error" role="alert">{failure === 'context-lost' ? 'Contexto gráfico perdido.' : 'Não foi possível iniciar o mapa.'} Use Sem mapa; os painéis continuam ativos.</div>
  return <>
    <div ref={container} className="radar-map" aria-label="Mapa Lite de Berlim" />
    {(mapResourceUnavailable || transitStopsUnavailable || routePathStatus !== 'idle') && (
      <div className="map-resource-notices">
        {mapResourceUnavailable && <p className="map-resource-warning" role="status">Alguns recursos do mapa não carregaram. A telemetria permanece disponível nos painéis.</p>}
        {transitStopsUnavailable && <p className="map-resource-warning" role="status">Ícones de paradas e estações indisponíveis; a telemetria continua nos painéis.</p>}
        {routePathStatus === 'loading' && <p className="map-resource-warning" role="status">Carregando percursos das linhas selecionadas…</p>}
        {routePathStatus === 'empty' && <p className="map-resource-warning" role="status">Uma ou mais linhas selecionadas não têm geometria de percurso.</p>}
        {routePathStatus === 'unsupported' && <p className="map-resource-warning" role="status">Uma ou mais linhas selecionadas não podem ser consultadas pela API de percurso.</p>}
        {routePathStatus === 'installation-failed' && <p className="map-resource-warning" role="status">Camada do percurso não pôde ser instalada; o restante mapa continua disponível.</p>}
        {routePathStatus === 'unavailable' && (
          <p className="map-resource-warning" role="status">
            Percurso de uma ou mais linhas selecionadas indisponível. <button className="map-resource-retry" type="button" onClick={() => routePathOverlay.current?.retry()}>Tentar novamente</button>
          </p>
        )}
      </div>
    )}
  </>
}

export const MapLibreLite = memo(MapLibreLiteView)
