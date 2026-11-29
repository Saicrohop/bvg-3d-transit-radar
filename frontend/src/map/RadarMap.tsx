import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AmbientLight, DirectionalLight, LightingEffect } from '@deck.gl/core'
import { MapboxOverlay } from '@deck.gl/mapbox'
import maplibregl, { type IControl } from 'maplibre-gl'

import type { EstimatedVehiclePosition } from '../realtime/vehiclePositions'
import {
  BUILDING_EXTRUSION_LAYER,
  BUILDING_MAP_LIGHT,
  DARK_CARTO_STYLE_URL,
  REALTIME_MAP_VIEW,
} from './mapStyle'
import {
  createProductionScenegraphLayers,
  type ScenegraphAssetErrorHandler,
} from './productionScenegraphLayers'
import type { CalibrationVehicleType } from './scenegraphCalibration'
import {
  createPreferredDeckDeviceProps,
  reportDeckRenderingDevice,
} from './renderingDevice'
import { createSelectedRouteHighlightLayer, createVehiclePointLayer } from './vehiclePointLayer'
import { installTransitStopsOverlay } from './transitStops'
import { installSelectedRoutePathOverlay } from './transitRoutePath'
import { resolveSelectedRouteIds, type RadarMapProps } from './mapTypes'
import { planVehicleRendering, type RenderViewport } from './renderPolicy'
import { useInitialMapActivation } from '../ui/usePageVisibility'
import { applyUrbanContextStyle } from './urbanContextStyle'
import { useVehicleMotion } from './useVehicleMotion'

export type { RadarMapProps } from './mapTypes'

function createScenegraphEffects() {
  const scenegraphAmbientLight = new AmbientLight({
    color: [255, 255, 255],
    intensity: 1.5,
  })
  const scenegraphDirectionalLight = new DirectionalLight({
    color: [255, 244, 214],
    intensity: 2,
    direction: [-1, -3, -2],
  })
  return [
    new LightingEffect({
      ambientLight: scenegraphAmbientLight,
      directionalLight: scenegraphDirectionalLight,
    }),
  ]
}

function createProductionVehicleLayers(
  vehicles: readonly EstimatedVehiclePosition[],
  plan: ReturnType<typeof planVehicleRendering<EstimatedVehiclePosition>>,
  failedVehicleTypes: ReadonlySet<CalibrationVehicleType>,
  onScenegraphAssetError: ScenegraphAssetErrorHandler,
  selectedRouteIds: readonly string[],
) {
  const byTrip = new Map(vehicles.map(vehicle => [vehicle.trip_id, vehicle]))
  const poses = (members: readonly EstimatedVehiclePosition[]) => members.map(vehicle => byTrip.get(vehicle.trip_id) ?? vehicle)
  const selectedRoutes = new Set(selectedRouteIds)
  const selectedRouteVehicles = selectedRoutes.size === 0
    ? []
    : vehicles.filter(vehicle => selectedRoutes.has(vehicle.route_id))
  return [
    createVehiclePointLayer(poses(plan.points)),
    ...createProductionScenegraphLayers(poses(plan.models), {
      failedVehicleTypes,
      onScenegraphAssetError,
      labelVehicles: poses(plan.labels),
    }),
    ...(selectedRouteVehicles.length > 0 ? [createSelectedRouteHighlightLayer(selectedRouteVehicles)] : []),
  ]
}

function RadarMapView({
  vehicles,
  viewMode = '3d',
  cameraTarget = null,
  reducedMotion = false,
  onVehicleSelect,
  selectedRouteId = null,
  selectedRouteIds,
}: RadarMapProps) {
  const resolvedSelectedRouteIds = useMemo(
    () => resolveSelectedRouteIds({ selectedRouteId, selectedRouteIds }),
    [selectedRouteId, selectedRouteIds],
  )
  const activated = useInitialMapActivation()
  const [mapResourceUnavailable, setMapResourceUnavailable] = useState(false)
  const [urbanContextUnavailable, setUrbanContextUnavailable] = useState(false)
  const [transitStopsUnavailable, setTransitStopsUnavailable] = useState(false)
  const [routePathStatus, setRoutePathStatus] = useState<'idle' | 'loading' | 'unavailable' | 'empty' | 'unsupported' | 'installation-failed'>('idle')
  const [failure, setFailure] = useState<'context-lost' | null>(null)
  const [viewport, setViewport] = useState<RenderViewport | null>(null)
  const presentedVehicles = useVehicleMotion(vehicles, reducedMotion, activated && viewport !== null && failure === null)
  const [failedVehicleTypes, setFailedVehicleTypes] = useState<
    ReadonlySet<CalibrationVehicleType>
  >(() => new Set())
  const container = useRef<HTMLDivElement | null>(null)
  const map = useRef<maplibregl.Map | null>(null)
  const routePathOverlay = useRef<ReturnType<typeof installSelectedRoutePathOverlay> | null>(null)
  const overlay = useRef<MapboxOverlay | null>(null)
  const scenegraphEffects = useRef<ReturnType<typeof createScenegraphEffects>>([])
  const pendingViewMode = useRef(false)
  const latestSelection = useRef({ vehicles, onVehicleSelect, selectedRouteIds: resolvedSelectedRouteIds })
  latestSelection.current = { vehicles, onVehicleSelect, selectedRouteIds: resolvedSelectedRouteIds }
  const latestCamera = useRef({ viewMode, cameraTarget, reducedMotion })
  latestCamera.current = { viewMode, cameraTarget, reducedMotion }
  useEffect(() => {
    routePathOverlay.current?.setRoutes(resolvedSelectedRouteIds)
  }, [resolvedSelectedRouteIds])
  const reportScenegraphAssetError = useCallback(
    (vehicleType: CalibrationVehicleType) => {
      setFailedVehicleTypes((current) => {
        if (current.has(vehicleType)) {
          return current
        }

        return new Set([...current, vehicleType])
      })
    },
    [],
  )
  const vehiclePlan = useMemo(
    () => planVehicleRendering(vehicles, viewport, failedVehicleTypes),
    [vehicles, viewport, failedVehicleTypes],
  )
  const productionLayers = useMemo(
    () =>
      viewport === null ? [] : createProductionVehicleLayers(
        presentedVehicles,
        vehiclePlan,
        failedVehicleTypes,
        reportScenegraphAssetError,
        resolvedSelectedRouteIds,
      ),
    [failedVehicleTypes, reportScenegraphAssetError, resolvedSelectedRouteIds, presentedVehicles, vehiclePlan, viewport],
  )
  useEffect(() => {
    if (overlay.current === null) return
    // Poses are already interpolated by trip ID; a second GPU tween by buffer index
    // would mix trips during membership churn and introduce additional lag.
    const vehicleLayers = productionLayers.map(layer => layer.clone({ transitions: {} }))
    overlay.current.setProps({
      layers: vehicleLayers,
      effects: scenegraphEffects.current,
    })
  }, [productionLayers, reducedMotion])

  const applyViewMode = useCallback(() => {
    if (map.current === null) return
    if (overlay.current === null) {
      pendingViewMode.current = true
      return
    }
    pendingViewMode.current = false
    const { viewMode: mode, reducedMotion: reduce } = latestCamera.current
    map.current.easeTo({
      pitch: mode === '3d' ? 55 : 0,
      ...(mode === '3d' ? { zoom: Math.max(13.5, map.current.getZoom()) } : {}),
      duration: reduce ? 0 : 700,
    })
  }, [])

  useEffect(() => {
    applyViewMode()
  }, [applyViewMode, viewMode])

  const applyCameraTarget = useCallback(() => {
    const { cameraTarget: target, viewMode: mode, reducedMotion: reduce } = latestCamera.current
    if (map.current === null || overlay.current === null || target === null) return
    map.current.easeTo({
      center: [target.longitude, target.latitude],
      zoom: 16.5,
      pitch: mode === '3d' ? 55 : 0,
      duration: reduce ? 0 : 700,
    })
  }, [])

  useEffect(() => {
    applyCameraTarget()
  }, [applyCameraTarget, cameraTarget?.requestId, cameraTarget?.longitude, cameraTarget?.latitude])

  useEffect(() => {
    if (container.current === null || !activated || failure !== null) {
      return undefined
    }

    let disposed = false
    let disposeTransitStops: (() => void) | null = null
    const mapInstance = new maplibregl.Map({
      container: container.current,
      style: DARK_CARTO_STYLE_URL,
      maxPitch: 75,
      pixelRatio: 1,
      ...REALTIME_MAP_VIEW,
    })
    map.current = mapInstance
    const dispose = () => {
      if (disposed) return
      disposed = true
      disposeTransitStops?.()
      disposeTransitStops = null
      routePathOverlay.current?.dispose()
      routePathOverlay.current = null
      map.current = null
      overlay.current = null
      mapInstance.remove()
    }
    mapInstance.addControl(
      new maplibregl.NavigationControl(),
      'bottom-right',
    )
    mapInstance.on('error', () => {
      if (!disposed) setMapResourceUnavailable(true)
    })
    mapInstance.on('webglcontextlost', () => {
      if (disposed) return
      dispose()
      setFailure('context-lost')
    })

    const updateViewport = () => {
      if (disposed || overlay.current === null) return
      const bounds = mapInstance.getBounds()
      setViewport({
        zoom: mapInstance.getZoom(),
        west: bounds.getWest(), east: bounds.getEast(),
        south: bounds.getSouth(), north: bounds.getNorth(),
      })
    }
    mapInstance.on('moveend', updateViewport)
    mapInstance.on('load', () => {
      if (disposed) {
        return
      }

      scenegraphEffects.current = createScenegraphEffects()

      if (mapInstance.getLayer(BUILDING_EXTRUSION_LAYER.id) === undefined) {
        const firstSymbolLayer = mapInstance
          .getStyle()
          .layers?.find((layer) => layer.type === 'symbol')?.id
        mapInstance.addLayer(BUILDING_EXTRUSION_LAYER, firstSymbolLayer)
      }

      try {
        applyUrbanContextStyle(mapInstance, '3d')
        mapInstance.setLight(BUILDING_MAP_LIGHT)
      } catch {
        setUrbanContextUnavailable(true)
      }

      try {
        routePathOverlay.current = installSelectedRoutePathOverlay(
          mapInstance,
          latestSelection.current.selectedRouteIds,
          undefined,
          {
            onUnavailable: () => { if (!disposed) setRoutePathStatus('unavailable') },
            onAvailable: () => { if (!disposed) setRoutePathStatus('idle') },
            onEmpty: () => { if (!disposed) setRoutePathStatus('empty') },
            onLoading: () => { if (!disposed) setRoutePathStatus('loading') },
            onUnsupported: () => { if (!disposed) setRoutePathStatus('unsupported') },
          },
        )
      } catch {
        setRoutePathStatus('installation-failed')
      }

      const deckOverlay = new MapboxOverlay({
        interleaved: false,
        useDevicePixels: 1,
        deviceProps: createPreferredDeckDeviceProps(),
        onDeviceInitialized: reportDeckRenderingDevice,
        onClick: ({ object }: { object?: unknown }) => {
          if (typeof object !== 'object' || object === null ||
              !('trip_id' in object) || typeof object.trip_id !== 'string') return
          const { vehicles: currentVehicles, onVehicleSelect: select } = latestSelection.current
          const selectedVehicle = currentVehicles.find((vehicle) => vehicle.trip_id === object.trip_id)
          if (selectedVehicle) select?.(selectedVehicle.trip_id)
        },
        layers: [],
        effects: scenegraphEffects.current,
      })
      mapInstance.addControl(deckOverlay as unknown as IControl)
      overlay.current = deckOverlay
      try {
        disposeTransitStops = installTransitStopsOverlay(
          mapInstance,
          undefined,
          () => { if (!disposed) setTransitStopsUnavailable(true) },
          () => { if (!disposed) setTransitStopsUnavailable(false) },
        )
        setTransitStopsUnavailable(false)
      } catch {
        setTransitStopsUnavailable(true)
      }
      updateViewport()
      if (latestCamera.current.cameraTarget !== null) {
        applyCameraTarget()
      } else if (latestCamera.current.viewMode === '2d' || pendingViewMode.current) {
        applyViewMode()
      }
    })

    return dispose
  }, [activated, applyCameraTarget, applyViewMode, failure, reportScenegraphAssetError])

  if (failure === 'context-lost') {
    return (
      <div className="map-status map-status-error" role="alert">
        Contexto gráfico perdido. Use Mapa Lite ou Sem mapa; os painéis continuam ativos.
      </div>
    )
  }

  return <>
    <div ref={container} className="radar-map" aria-label="Mapa de Berlim" />
    {(mapResourceUnavailable || urbanContextUnavailable || transitStopsUnavailable || routePathStatus !== 'idle') && (
      <div className="map-resource-notices">
        {mapResourceUnavailable && <p className="map-resource-warning" role="status">Alguns recursos do mapa não carregaram. A telemetria permanece disponível nos painéis.</p>}
        {urbanContextUnavailable && <p className="map-resource-warning" role="status">Estilo urbano parcialmente indisponível; os veículos e percursos continuam ativos.</p>}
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

export const RadarMap = memo(RadarMapView)
