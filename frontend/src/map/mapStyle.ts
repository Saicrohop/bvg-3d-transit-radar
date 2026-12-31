import type { FillExtrusionLayerSpecification, LightSpecification } from 'maplibre-gl'
import { BUILDING_HEIGHT_COLOR, BUILDING_RENDER_BASE, BUILDING_RENDER_HEIGHT } from './urbanContextStyle'

export const BERLIN_CENTER: [number, number] = [13.405, 52.52]

export const REALTIME_MAP_VIEW = {
  center: BERLIN_CENTER,
  zoom: 12.6,
  pitch: 55,
  bearing: -18,
}

export const CALIBRATION_MAP_VIEW = {
  center: BERLIN_CENTER,
  zoom: 19,
  pitch: 70,
  bearing: 45,
}

export const LIGHT_CARTO_STYLE_URL =
  'https://basemaps.cartocdn.com/gl/positron-gl-style/style.json'

export const DARK_CARTO_STYLE_URL =
  'https://basemaps.cartocdn.com/gl/dark-matter-gl-style/style.json'

// Native MapLibre extrusions only; Deck vehicle calibration/lighting is unchanged.
export const BUILDING_MAP_LIGHT: LightSpecification = {
  anchor: 'map', color: '#fff1d6', intensity: 0.55, position: [1.5, 210, 35],
}

export const BUILDING_EXTRUSION_LAYER: FillExtrusionLayerSpecification = {
  id: 'berlin-buildings-3d',
  type: 'fill-extrusion',
  source: 'carto',
  'source-layer': 'building',
  minzoom: 13,
  filter: ['!=', ['get', 'hide_3d'], true],
  paint: {
    'fill-extrusion-color': BUILDING_HEIGHT_COLOR,
    'fill-extrusion-height': BUILDING_RENDER_HEIGHT,
    'fill-extrusion-base': BUILDING_RENDER_BASE,
    'fill-extrusion-opacity': ['interpolate', ['linear'], ['zoom'], 13, 0.35, 14, 0.7, 16, 0.88],
    'fill-extrusion-vertical-gradient': true,
  },
}
