import type { LineString, Point } from 'geojson'
import { describe, expect, it } from 'vitest'
import { buildRouteGeoJson, journeyItemToMapLegs, routeBounds, type MapLeg } from './routeGeoJson'
import { directItem, transferItem } from './testFixtures'

describe('journeyItemToMapLegs', () => {
  it('maps a direct journey to a single leg', () => {
    const legs = journeyItemToMapLegs(directItem)
    expect(legs).toHaveLength(1)
    expect(legs[0].mode).toBe('u_bahn')
    expect(legs[0].shortName).toBe('U2')
    expect(legs[0].color).toBe('#9C2D91')
    expect(legs[0].path.map((s) => s.stop_id)).toEqual(['de:a', 'de:b'])
  })

  it('maps every leg of a transfer suggestion', () => {
    const legs = journeyItemToMapLegs(transferItem)
    expect(legs.map((l) => [l.mode, l.shortName, l.color])).toEqual([
      ['u_bahn', 'U2', '#FFD800'],
      ['s_bahn', 'S1', null],
    ])
  })
})

describe('buildRouteGeoJson', () => {
  const legs = journeyItemToMapLegs(transferItem)
  const fc = buildRouteGeoJson(legs)
  const walks = fc.features.filter((f) => f.properties?.role === 'walk')
  const lines = fc.features.filter((f) => f.geometry.type === 'LineString' && !walks.includes(f))
  const points = fc.features.filter((f) => f.geometry.type === 'Point')

  it('draws one LineString per leg with the final drawn colour', () => {
    expect(fc.type).toBe('FeatureCollection')
    expect(lines).toHaveLength(2)
    expect(lines[0].properties?.color).toBe('#da421e')
    expect(lines[1].properties?.color).toBe('#da6ba2')
  })

  it('skips stops without coordinates and uses [lon, lat] order', () => {
    expect((lines[0].geometry as LineString).coordinates).toEqual([
      [13.3537, 52.4995],
      [13.3627, 52.4977],
      [13.3759, 52.5096],
    ])
  })

  it('marks origin, both ends of the transfer and destination', () => {
    const roles = points.map((p) => [p.properties?.role, (p.geometry as Point).coordinates])
    expect(roles).toEqual([
      ['origin', [13.3537, 52.4995]],
      ['stop', [13.3627, 52.4977]],
      ['transfer', [13.3759, 52.5096]],
      ['transfer', [13.3762, 52.5094]],
      ['stop', [13.3811, 52.5165]],
      ['destination', [13.3929, 52.5251]],
    ])
  })

  it('joins the two stops of a transfer by a walk', () => {
    expect(walks.map((f) => (f.geometry as LineString).coordinates)).toEqual([
      [[13.3759, 52.5096], [13.3762, 52.5094]],
    ])
  })

  it('draws no walk and one transfer point when both legs use the same stop', () => {
    const [first, second] = journeyItemToMapLegs(transferItem)
    const samePlace = { ...second, path: [{ ...second.path[0], lat: 52.5096, lon: 13.3759 }, ...second.path.slice(1)] }
    const roles = buildRouteGeoJson([first, samePlace]).features.map((f) => f.properties?.role)
    expect(roles).not.toContain('walk')
    expect(roles.filter((role) => role === 'transfer')).toHaveLength(1)
  })

  it.each([
    ['u_bahn', 'U4', '#f0d722', '#17181c'],
    ['s_bahn', 'S25', '#007734', '#ffffff'],
  ] as const)('gives the %s line %s its official colour and an outline that shows it', (mode, shortName, color, outline) => {
    const [leg] = journeyItemToMapLegs(directItem)
    const [line] = buildRouteGeoJson([{ ...leg, mode, shortName }]).features
    expect(line.properties).toEqual({ color, outline })
  })

  it('omits a leg with fewer than two located stops', () => {
    const sparse: MapLeg[] = [
      {
        mode: 'bus',
        shortName: null,
        color: null,
        shape: null,
        path: [
          { stop_id: 'x', stop_name: 'X', lat: 52.5, lon: 13.4, arrival_time: '08:00:00', departure_time: '08:00:00' },
          { stop_id: 'y', stop_name: 'Y', lat: null, lon: null, arrival_time: '08:05:00', departure_time: '08:05:00' },
        ],
      },
    ]
    const result = buildRouteGeoJson(sparse)
    expect(result.features.filter((f) => f.geometry.type === 'LineString')).toHaveLength(0)
    expect(result.features.map((f) => f.properties?.role)).toEqual(['origin'])
  })

  it('uses the next leg boarding stop as transfer point when the arrival stop has no coordinates', () => {
    const [first, second] = journeyItemToMapLegs(transferItem)
    const located = { ...first, path: first.path.slice(0, 2).concat({ ...first.path[3], lat: null, lon: null }) }
    const result = buildRouteGeoJson([located, second])
    const transfer = result.features.filter((f) => f.properties?.role === 'transfer')
    expect(transfer).toHaveLength(1)
    expect(result.features.map((f) => f.properties?.role)).not.toContain('walk')
    expect((transfer[0].geometry as Point).coordinates).toEqual([13.3762, 52.5094])
  })
})

describe('the track of a ride', () => {
  const track: [number, number][] = [[13.3537, 52.4995], [13.3601, 52.4951], [13.3701, 52.5012], [13.3759, 52.5096]]
  const withShape = (shape: [number, number][] | null | undefined) => {
    if (transferItem.kind !== 'transfer') throw new Error('expected a transfer')
    const [first, second] = transferItem.suggestion.legs
    return journeyItemToMapLegs({
      ...transferItem, suggestion: { ...transferItem.suggestion, legs: [{ ...first, shape }, second] },
    })
  }
  const straight = buildRouteGeoJson(journeyItemToMapLegs(transferItem))

  it('draws the shape as the line, with the same colours, and leaves points and walk at the stops', () => {
    const [first, ...rest] = buildRouteGeoJson(withShape(track)).features
    const [straightFirst, ...straightRest] = straight.features

    expect(first).toEqual({ ...straightFirst, geometry: { type: 'LineString', coordinates: track } })
    expect(rest).toEqual(straightRest)
  })

  it('takes the shape of a direct journey', () => {
    if (directItem.kind !== 'direct') throw new Error('expected a direct journey')
    const legs = journeyItemToMapLegs({ ...directItem, journey: { ...directItem.journey, shape: track } })

    expect((buildRouteGeoJson(legs).features[0].geometry as LineString).coordinates).toEqual(track)
  })

  it.each([
    ['null', null],
    ['absent, as from an older planner', undefined],
    ['empty', []],
    ['a single point', [[13.3, 52.4]] as [number, number][]],
  ])('draws straight lines when the shape is %s', (_case, shape) => {
    const legs = withShape(shape)

    expect(buildRouteGeoJson(legs)).toEqual(straight)
    expect(routeBounds(legs)).toEqual(routeBounds(journeyItemToMapLegs(transferItem)))
  })

  it('draws the shape of a ride without located stops', () => {
    const [leg] = withShape(track)
    const unlocated = { ...leg, path: leg.path.map((s) => ({ ...s, lat: null, lon: null })) }

    expect(buildRouteGeoJson([unlocated]).features.map((f) => f.geometry.type)).toEqual(['LineString'])
    expect(routeBounds([unlocated])).toEqual([[13.3537, 52.4951], [13.3759, 52.5096]])
  })
})

describe('routeBounds', () => {
  it('includes a shape that reaches beyond the stops', () => {
    const [leg] = journeyItemToMapLegs(directItem)
    const shape: [number, number][] = [[13.3537, 52.4995], [13.3, 52.6], [13.45, 52.45], [13.4115, 52.5219]]

    expect(routeBounds([{ ...leg, shape }])).toEqual([[13.3, 52.45], [13.45, 52.6]])
  })

  it('returns [[west, south], [east, north]] over located stops', () => {
    expect(routeBounds(journeyItemToMapLegs(transferItem))).toEqual([
      [13.3537, 52.4977],
      [13.3929, 52.5251],
    ])
  })

  it('returns null without coordinates', () => {
    expect(routeBounds([])).toBeNull()
    expect(
      routeBounds([
        {
          mode: 'tram',
          shortName: null,
          color: null,
          shape: null,
          path: [{ stop_id: 'x', stop_name: 'X', lat: null, lon: null, arrival_time: '08:00:00', departure_time: '08:00:00' }],
        },
      ]),
    ).toBeNull()
  })
})
