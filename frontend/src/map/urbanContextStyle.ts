import type {
  BackgroundLayerSpecification,
  ExpressionSpecification,
  FillLayerSpecification,
  LayerSpecification,
  LineLayerSpecification,
  Map as MapLibreMap,
} from 'maplibre-gl'

type UrbanContextMode = 'lite' | '3d'
type UrbanPaint = NonNullable<FillLayerSpecification['paint']> | NonNullable<LineLayerSpecification['paint']> | NonNullable<BackgroundLayerSpecification['paint']>

export const URBAN_CONTEXT_COLORS = {
  background: '#101c28',
  woodland: '#244f3b',
  grass: '#32674a',
  park: '#32634d',
  natureReserve: '#28563f',
  residential: '#172934',
  cemetery: '#405b4b',
  recreation: '#3b6250',
  water: '#174b63',
  waterway: '#3b8298',
  greenEdge: '#5b9068',
  roadPrimary: '#718292',
  roadSecondary: '#4c6070',
  roadLocal: '#354753',
  roadCasing: '#1b2b38',
  rail: '#8697a4',
  railDash: '#263743',
  footpath: '#ab997d',
  education: '#383f54',
  commercial: '#2a3d4b',
  industrial: '#323541',
  playground: '#695e49',
  pitch: '#326152',
  buildingOutline: '#52647a',
} as const

// Positive source heights win; 8 m is a cartographic fallback, not a measured height.
export const BUILDING_RENDER_HEIGHT: ExpressionSpecification = [
  'case',
  ['>', ['to-number', ['get', 'render_height'], 0], 0], ['to-number', ['get', 'render_height'], 0],
  ['>', ['to-number', ['get', 'height'], 0], 0], ['to-number', ['get', 'height'], 0],
  8,
]

export const BUILDING_RENDER_BASE: ExpressionSpecification = [
  'min', BUILDING_RENDER_HEIGHT, ['max', 0, ['to-number', ['get', 'render_min_height'], 0]],
]

// Stable cartographic variation, not inferred facade materials. Missing IDs use height.
const BUILDING_TONE_INDEX: ExpressionSpecification = [
  '%', ['floor', ['abs', ['to-number',
    ['coalesce', ['id'], ['*', BUILDING_RENDER_HEIGHT, 13]], ['*', BUILDING_RENDER_HEIGHT, 13],
  ]]], 4,
]

export const BUILDING_HEIGHT_COLOR: ExpressionSpecification = [
  'interpolate', ['linear'], BUILDING_RENDER_HEIGHT,
  8, ['match', BUILDING_TONE_INDEX, 0, '#758a99', 1, '#9d8b75', 2, '#7d8c86', '#959ca4'],
  70, ['match', BUILDING_TONE_INDEX, 0, '#b5c9d3', 1, '#d4c5aa', 2, '#b5c6bb', '#cbd0d5'],
]

export function createUrbanContextLayers(
  layers: readonly LayerSpecification[],
  mode: UrbanContextMode,
): LayerSpecification[] {
  return layers.map(layer => {
    const paint = getUrbanContextPaint(layer, mode)
    return paint === null ? layer : { ...layer, paint: { ...layer.paint, ...paint } } as LayerSpecification
  })
}

export function applyUrbanContextStyle(map: MapLibreMap, mode: UrbanContextMode): void {
  const layers = map.getStyle().layers
  const styled = createUrbanContextLayers(layers, mode)
  styled.forEach((layer, index) => {
    if (layer === layers[index] || !('paint' in layer) || !layer.paint) return
    const originalPaint = 'paint' in layers[index] ? layers[index].paint : undefined
    for (const [property, value] of Object.entries(layer.paint)) {
      if (originalPaint?.[property as keyof typeof originalPaint] !== value) {
        map.setPaintProperty(layer.id, property, value)
      }
    }
  })
  const beforeId = layers.find(layer => layer.type === 'line' && layer.source === 'carto' && layer['source-layer'] === 'transportation')?.id
    ?? layers.find(layer => 'source-layer' in layer && layer['source-layer'] === 'building')?.id
    ?? layers.find(layer => layer.type === 'symbol')?.id
  for (const detail of createUrbanDetailLayers(layers)) {
    if (map.getLayer(detail.id) === undefined) map.addLayer(detail, beforeId)
  }
}

function createUrbanDetailLayers(layers: readonly LayerSpecification[]): LayerSpecification[] {
  const details: LayerSpecification[] = []
  const colors = URBAN_CONTEXT_COLORS
  if (layers.some(layer => layer.type === 'fill' && layer.source === 'carto' && layer['source-layer'] === 'landuse' && layer.id === 'landuse')) {
    details.push({
      id: 'berlin-landuse-detail', type: 'fill', source: 'carto', 'source-layer': 'landuse', minzoom: 13,
      filter: ['in', ['get', 'class'], ['literal', [
        'commercial', 'retail', 'industrial', 'school', 'college', 'university',
        'library', 'kindergarten', 'playground', 'pitch', 'zoo',
      ]]],
      paint: {
        'fill-color': ['match', ['get', 'class'],
          ['school', 'college', 'university', 'library', 'kindergarten'], colors.education,
          ['commercial', 'retail'], colors.commercial,
          'industrial', colors.industrial, 'playground', colors.playground, colors.pitch,
        ],
        'fill-opacity': ['interpolate', ['linear'], ['zoom'], 13, 0, 14, 0.5, 16, 0.8],
        'fill-outline-color': '#40565f',
      },
    })
  }
  const landcover = layers.find((layer): layer is FillLayerSpecification =>
    layer.type === 'fill' && layer.source === 'carto' && layer['source-layer'] === 'landcover' && layer.id === 'landcover')
  if (landcover) {
    details.push({
      id: 'berlin-green-space-boundary', type: 'line', source: 'carto', 'source-layer': 'landcover',
      minzoom: 14, filter: landcover.filter, layout: { 'line-join': 'round' },
      paint: {
        'line-color': colors.greenEdge,
        'line-width': ['interpolate', ['linear'], ['zoom'], 14, 0.35, 17, 0.8],
        'line-opacity': 0.7,
      },
    })
  }
  return details
}

function getUrbanContextPaint(layer: LayerSpecification, mode: UrbanContextMode): UrbanPaint | null {
  if (layer.type === 'background' && layer.id === 'background') {
    return { 'background-color': URBAN_CONTEXT_COLORS.background }
  }
  if (!('source' in layer) || layer.source !== 'carto' || !('source-layer' in layer)) return null
  const colors = URBAN_CONTEXT_COLORS
  if (layer.type === 'line' && layer['source-layer'] === 'transportation') {
    return getTransportationPaint(layer)
  }
  if (layer.type === 'line' && layer.id === 'waterway' && layer['source-layer'] === 'waterway') {
    return { 'line-color': colors.waterway }
  }
  if (layer.type !== 'fill') return null
  switch (layer['source-layer']) {
    case 'landcover':
      return layer.id === 'landcover' ? {
        'fill-color': ['match', ['get', 'class'], 'wood', colors.woodland, 'grass', colors.grass, colors.park],
        'fill-opacity': ['interpolate', ['linear'], ['zoom'], 8, 0.55, 12, 0.8, 16, 0.9],
        'fill-outline-color': colors.greenEdge,
      } : null
    case 'park':
      if (layer.id === 'park_national_park') return { 'fill-color': colors.park, 'fill-opacity': 0.85 }
      if (layer.id === 'park_nature_reserve') return { 'fill-color': colors.natureReserve, 'fill-opacity': 0.8 }
      return null
    case 'landuse':
      if (layer.id === 'landuse_residential') return { 'fill-color': colors.residential, 'fill-opacity': 0.75 }
      return layer.id === 'landuse' ? {
        'fill-color': ['match', ['get', 'class'], 'cemetery', colors.cemetery, colors.recreation],
        'fill-opacity': 0.8,
      } : null
    case 'water':
      return layer.id === 'water' ? { 'fill-color': colors.water } : null
    case 'building':
      if (layer.id !== 'building' && layer.id !== 'building-top') return null
      return {
        'fill-color': BUILDING_HEIGHT_COLOR,
        'fill-outline-color': colors.buildingOutline,
        'fill-translate': [0, 0],
        'fill-opacity': mode === '3d' ? 0 : [
          'interpolate', ['linear'], ['zoom'], 13, 0, 14, 0.15, 15, 0.5,
          16, layer.id === 'building-top' ? 0.8 : 0.35,
        ],
      }
    default:
      return null
  }
}

function getTransportationPaint(layer: LineLayerSpecification): UrbanPaint | null {
  const colors = URBAN_CONTEXT_COLORS
  if (/^(?:tunnel_)?rail(?:_dash)?$/.test(layer.id)) {
    return {
      'line-color': layer.id.endsWith('_dash') ? colors.railDash : colors.rail,
      'line-opacity': layer.id.startsWith('tunnel_') ? 0.4 : 0.9,
    }
  }
  if (/^(?:road|bridge|tunnel)_path$/.test(layer.id)) return { 'line-color': colors.footpath }
  if (!/^(?:road|bridge|tunnel)_(?:service|minor|pri|trunk|mot|sec)_(?:case|fill)(?:_(?:ramp|noramp))?$/.test(layer.id)) return null
  const color = layer.id.includes('_case') ? colors.roadCasing
    : /_(?:pri|trunk|mot)_fill/.test(layer.id) ? colors.roadPrimary
      : layer.id.includes('_sec_fill') ? colors.roadSecondary : colors.roadLocal
  return { 'line-color': color }
}
