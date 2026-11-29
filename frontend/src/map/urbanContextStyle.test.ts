import { describe, expect, it, vi } from 'vitest'
import { createExpression, featureFilter, validateStyleMin } from '@maplibre/maplibre-gl-style-spec'
import type { FillLayerSpecification, LayerSpecification, Map as MapLibreMap } from 'maplibre-gl'
import { urbanContextStyleFixture } from '../test/urbanContextStyleFixture'
import { applyUrbanContextStyle, createUrbanContextLayers } from './urbanContextStyle'
import { BUILDING_EXTRUSION_LAYER } from './mapStyle'

function evaluate(value: unknown, properties: Record<string, unknown>, zoom = 16, propertySpec?: Parameters<typeof createExpression>[1]): unknown {
  const parsed = createExpression(value, propertySpec)
  if (parsed.result !== 'success') throw new Error(parsed.value.map(error => error.message).join('; '))
  return parsed.value.evaluate({ zoom }, { type: 3, properties })
}

function buildingColor(id: number | string | undefined) {
  const parsed = createExpression(BUILDING_EXTRUSION_LAYER.paint?.['fill-extrusion-color'], {
    type: 'color', default: '#000000', 'property-type': 'data-driven',
    transition: false, overridable: false,
  })
  if (parsed.result !== 'success') throw new Error(parsed.value.map(error => error.message).join('; '))
  return parsed.value.evaluate({ zoom: 16 }, {
    type: 3, properties: { render_height: 18 }, ...(id === undefined ? {} : { id }),
  })
}

describe('urban context styling on existing vector tiles (CPU only)', () => {
  it('separates neighboring buildings with four stable, brighter cartographic tones', () => {
    const colors = [0, 1, 2, 3].map(id => buildingColor(id))
    expect(new Set(colors.map(color => String(color))).size).toBe(4)
    expect(String(buildingColor(1))).toBe(String(buildingColor(1)))
    for (const color of colors) expect((color.r + color.g + color.b) / 3).toBeGreaterThan(0.4)
  })

  it('uses a height-derived tone when the tile omits a numeric building ID', () => {
    const heightSeed = Math.floor(18 * 13) % 4
    expect(String(buildingColor(undefined))).toBe(String(buildingColor(heightSeed)))
    expect(String(buildingColor('non-numeric-id'))).toBe(String(buildingColor(heightSeed)))
  })

  it('differentiates woodland, grass and water without changing sources, filters or layer order', () => {
    const before = JSON.stringify(urbanContextStyleFixture)
    const layers = createUrbanContextLayers(urbanContextStyleFixture.layers, 'lite')
    const landcover = layers.find(layer => layer.id === 'landcover') as FillLayerSpecification
    const water = layers.find(layer => layer.id === 'water') as FillLayerSpecification

    expect(Array.isArray(landcover.paint?.['fill-color'])).toBe(true)
    expect(String(evaluate(landcover.paint?.['fill-color'], { class: 'wood' })))
      .not.toBe(String(evaluate(landcover.paint?.['fill-color'], { class: 'grass' })))
    expect(water.paint?.['fill-color']).not.toEqual(landcover.paint?.['fill-color'])
    expect(layers.map(layer => layer.id)).toEqual(urbanContextStyleFixture.layers.map(layer => layer.id))
    expect(layers.map(layer => 'source' in layer ? layer.source : undefined))
      .toEqual(urbanContextStyleFixture.layers.map(layer => 'source' in layer ? layer.source : undefined))
    expect(layers.map(layer => 'filter' in layer ? layer.filter : undefined))
      .toEqual(urbanContextStyleFixture.layers.map(layer => 'filter' in layer ? layer.filter : undefined))
    expect(JSON.stringify(urbanContextStyleFixture)).toBe(before)
    expect(validateStyleMin({ ...urbanContextStyleFixture, layers })).toEqual([])
  })

  it('does not restyle arbitrary user layers or a different vector provider', () => {
    const roads = { ...urbanContextStyleFixture.layers.at(-1)!, id: 'custom-road-overlay' }
    const foreign = { ...urbanContextStyleFixture.layers.find(layer => layer.id === 'landcover')!, source: 'other-provider' }
    const custom: FillLayerSpecification = { id: 'my-park', type: 'fill', source: 'carto', 'source-layer': 'park', paint: { 'fill-color': '#123456' } }
    const layers = createUrbanContextLayers([roads, foreign, custom], 'lite')
    expect(layers).toEqual([roads, foreign, custom])
    expect(layers[0]).toBe(roads)
  })

  it('separates the ground, vegetation, main roads and rail without changing line widths', () => {
    const base = urbanContextStyleFixture.layers.at(-1)!
    const syntheticRoads = ['road_pri_fill_noramp', 'road_minor_fill', 'rail', 'rail_dash']
      .map(id => ({ ...base, id }))
    const layers = createUrbanContextLayers([...urbanContextStyleFixture.layers, ...syntheticRoads], '3d')
    const background = layers.find(layer => layer.id === 'background')!
    expect(background.paint).toMatchObject({ 'background-color': '#101c28' })
    const colors = syntheticRoads.map(road => layers.find(layer => layer.id === road.id)!.paint)
    expect(new Set(colors.map(paint => JSON.stringify(paint?.['line-color' as keyof typeof paint]))).size).toBe(4)
    for (const road of syntheticRoads) {
      expect(layers.find(layer => layer.id === road.id)?.paint)
        .toMatchObject({ 'line-width': road.paint!['line-width' as keyof typeof road.paint] })
    }
  })

  it('adds only two bounded detail layers from existing tiles, below roads, without duplicates', () => {
    const installed = new Map<string, LayerSpecification>()
    const map = {
      getStyle: () => urbanContextStyleFixture,
      getLayer: (id: string) => installed.get(id),
      setPaintProperty: vi.fn(),
      addSource: vi.fn(),
      addLayer: vi.fn((layer: LayerSpecification) => { installed.set(layer.id, layer) }),
    }
    applyUrbanContextStyle(map as unknown as MapLibreMap, 'lite')
    expect(map.setPaintProperty).toHaveBeenCalledWith('landcover', 'fill-color', expect.any(Array))
    expect(map.addSource).not.toHaveBeenCalled()
    expect(map.addLayer).toHaveBeenCalledTimes(2)
    expect(map.addLayer).toHaveBeenCalledWith(expect.objectContaining({
      id: 'berlin-landuse-detail', type: 'fill', source: 'carto', 'source-layer': 'landuse',
    }), urbanContextStyleFixture.layers.at(-1)!.id)
    expect(map.addLayer).toHaveBeenCalledWith(expect.objectContaining({
      id: 'berlin-green-space-boundary', type: 'line', source: 'carto', 'source-layer': 'landcover',
    }), urbanContextStyleFixture.layers.at(-1)!.id)
    applyUrbanContextStyle(map as unknown as MapLibreMap, 'lite')
    expect(map.addLayer).toHaveBeenCalledTimes(2)
    expect(validateStyleMin({
      ...urbanContextStyleFixture,
      layers: [...urbanContextStyleFixture.layers, ...installed.values()],
    })).toEqual([])
    const detail = installed.get('berlin-landuse-detail') as FillLayerSpecification
    const filter = featureFilter(detail.filter)
    expect(filter.filter({ zoom: 16 }, { type: 3, properties: { class: 'playground' } })).toBe(true)
    expect(filter.filter({ zoom: 16 }, { type: 3, properties: { class: 'school' } })).toBe(true)
    expect(filter.filter({ zoom: 16 }, { type: 3, properties: { class: 'residential' } })).toBe(false)
  })

  it('keeps Lite buildings flat, anchored and gradually visible at closer zoom', () => {
    const layers = createUrbanContextLayers(urbanContextStyleFixture.layers, 'lite')
    const building = layers.find(layer => layer.id === 'building-top') as FillLayerSpecification
    expect(building.paint?.['fill-translate']).toEqual([0, 0])
    expect(evaluate(building.paint?.['fill-opacity'], {}, 12)).toBe(0)
    expect(evaluate(building.paint?.['fill-opacity'], {}, 16)).toBeGreaterThan(0.5)
    expect(layers.some(layer => layer.type === 'fill-extrusion')).toBe(false)
  })

  it('avoids drawing a second flat building depiction underneath the existing 3D extrusion', () => {
    const layers = createUrbanContextLayers(urbanContextStyleFixture.layers, '3d')
    for (const id of ['building', 'building-top']) {
      const layer = layers.find(candidate => candidate.id === id) as FillLayerSpecification
      expect(layer.paint?.['fill-opacity']).toBe(0)
    }
    expect(validateStyleMin({ ...urbanContextStyleFixture, layers: [...layers, BUILDING_EXTRUSION_LAYER] })).toEqual([])
  })

  it.each([
    [{ render_height: 22, height: 30 }, 22],
    [{ render_height: '18' }, 18],
    [{ render_height: 0, height: 16 }, 16],
    [{ render_height: 'invalid', height: 24 }, 24],
    [{ render_height: -8 }, 8],
    [{}, 8],
  ])('keeps available building heights and provides an explicit 8 m fallback for %j', (properties, expected) => {
    expect(evaluate(BUILDING_EXTRUSION_LAYER.paint?.['fill-extrusion-height'], properties)).toBe(expected)
  })

  it('bounds the building base between zero and the available height', () => {
    const value = BUILDING_EXTRUSION_LAYER.paint?.['fill-extrusion-base']
    expect(evaluate(value, { render_height: 18, render_min_height: -4 })).toBe(0)
    expect(evaluate(value, { render_height: 18, render_min_height: 30 })).toBe(18)
    expect(evaluate(value, { render_height: 18, render_min_height: 4 })).toBe(4)
  })

  it('uses height-based color without claiming facade material metadata', () => {
    const value = BUILDING_EXTRUSION_LAYER.paint?.['fill-extrusion-color']
    const colorSpec = {
      type: 'color', default: '#000000', 'property-type': 'data-driven',
      transition: false, overridable: false,
    } as const
    expect(String(evaluate(value, { render_height: 8 }, 16, colorSpec)))
      .not.toBe(String(evaluate(value, { render_height: 70 }, 16, colorSpec)))
    expect(JSON.stringify(value)).not.toMatch(/brick|concrete|material|texture/)
  })

  it('honors hide_3d supplied by the tile source', () => {
    const filter = featureFilter(BUILDING_EXTRUSION_LAYER.filter)
    expect(filter.filter({ zoom: 16 }, { type: 3, properties: { hide_3d: true } })).toBe(false)
    expect(filter.filter({ zoom: 16 }, { type: 3, properties: { hide_3d: false } })).toBe(true)
    expect(filter.filter({ zoom: 16 }, { type: 3, properties: {} })).toBe(true)
  })
})
