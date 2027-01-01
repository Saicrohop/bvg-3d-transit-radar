import type { LineString, Point } from 'geojson';
import { MODE_COLORS } from '../../theme/modes';
import { CARTO_DARK_STYLE_URL } from '../mapStyle';
import { buildRouteGeoJson, journeyItemToMapLegs, routeBounds, type MapLeg } from '../routeGeoJson';
import { directItem, transferItem } from '../../screens/__tests__/fixtures/detailFixtures';

describe('CARTO_DARK_STYLE_URL', () => {
  it('is the Carto dark-matter style used by the web frontend', () => {
    expect(CARTO_DARK_STYLE_URL).toBe('https://basemaps.cartocdn.com/gl/dark-matter-gl-style/style.json');
  });
});

describe('journeyItemToMapLegs', () => {
  it('maps a direct journey to a single leg', () => {
    const legs = journeyItemToMapLegs(directItem);
    expect(legs).toHaveLength(1);
    expect(legs[0].mode).toBe('u_bahn');
    expect(legs[0].color).toBe('#9C2D91');
    expect(legs[0].path.map((s) => s.stop_id)).toEqual(['de:a', 'de:b']);
  });

  it('maps every leg of a transfer suggestion', () => {
    const legs = journeyItemToMapLegs(transferItem);
    expect(legs.map((l) => [l.mode, l.color])).toEqual([
      ['u_bahn', '#FFD800'],
      ['s_bahn', null],
    ]);
  });
});

describe('buildRouteGeoJson', () => {
  const legs = journeyItemToMapLegs(transferItem);
  const fc = buildRouteGeoJson(legs);
  const walks = fc.features.filter((f) => f.properties?.role === 'walk');
  const lines = fc.features.filter((f) => f.geometry.type === 'LineString' && !walks.includes(f));
  const points = fc.features.filter((f) => f.geometry.type === 'Point');

  it('draws one LineString per leg with the final drawn colour', () => {
    expect(fc.type).toBe('FeatureCollection');
    expect(lines).toHaveLength(2);
    expect(lines[0].properties?.color).toBe('#FFD800');
    expect(lines[1].properties?.color).toBe(MODE_COLORS.s_bahn);
  });

  it('skips stops without coordinates and uses [lon, lat] order', () => {
    expect((lines[0].geometry as LineString).coordinates).toEqual([
      [13.3537, 52.4995],
      [13.3627, 52.4977],
      [13.3759, 52.5096],
    ]);
  });

  it('marks origin, both ends of the transfer and destination', () => {
    const roles = points.map((p) => [p.properties?.role, (p.geometry as Point).coordinates]);
    expect(roles).toEqual([
      ['origin', [13.3537, 52.4995]],
      ['stop', [13.3627, 52.4977]],
      ['transfer', [13.3759, 52.5096]],
      ['transfer', [13.3762, 52.5094]],
      ['stop', [13.3811, 52.5165]],
      ['destination', [13.3929, 52.5251]],
    ]);
  });

  it('joins the two stops of a transfer by a walk', () => {
    expect(walks.map((f) => (f.geometry as LineString).coordinates)).toEqual([
      [[13.3759, 52.5096], [13.3762, 52.5094]],
    ]);
  });

  it('draws no walk and one transfer point when both legs use the same stop', () => {
    const [first, second] = journeyItemToMapLegs(transferItem);
    const samePlace = { ...second, path: [{ ...second.path[0], lat: 52.5096, lon: 13.3759 }, ...second.path.slice(1)] };
    const roles = buildRouteGeoJson([first, samePlace]).features.map((f) => f.properties?.role);
    expect(roles).not.toContain('walk');
    expect(roles.filter((role) => role === 'transfer')).toHaveLength(1);
  });

  it('falls back to the mode colour when the route colour is too dark for the basemap', () => {
    const [line] = buildRouteGeoJson(journeyItemToMapLegs(directItem)).features;
    expect(line.properties?.color).toBe(MODE_COLORS.u_bahn);
  });

  it('omits a leg with fewer than two located stops', () => {
    const sparse: MapLeg[] = [
      {
        mode: 'bus',
        color: null,
        path: [
          { stop_id: 'x', stop_name: 'X', lat: 52.5, lon: 13.4, arrival_time: '08:00:00', departure_time: '08:00:00' },
          { stop_id: 'y', stop_name: 'Y', lat: null, lon: null, arrival_time: '08:05:00', departure_time: '08:05:00' },
        ],
      },
    ];
    const result = buildRouteGeoJson(sparse);
    expect(result.features.filter((f) => f.geometry.type === 'LineString')).toHaveLength(0);
    expect(result.features.map((f) => f.properties?.role)).toEqual(['origin']);
  });

  it('uses the next leg boarding stop as transfer point when the arrival stop has no coordinates', () => {
    const [first, second] = journeyItemToMapLegs(transferItem);
    const located = { ...first, path: first.path.slice(0, 2).concat({ ...first.path[3], lat: null, lon: null }) };
    const result = buildRouteGeoJson([located, second]);
    const transfer = result.features.filter((f) => f.properties?.role === 'transfer');
    expect(transfer).toHaveLength(1);
    expect(result.features.map((f) => f.properties?.role)).not.toContain('walk');
    expect((transfer[0].geometry as Point).coordinates).toEqual([13.3762, 52.5094]);
  });
});

describe('routeBounds', () => {
  it('returns [[west, south], [east, north]] over located stops', () => {
    expect(routeBounds(journeyItemToMapLegs(transferItem))).toEqual([
      [13.3537, 52.4977],
      [13.3929, 52.5251],
    ]);
  });

  it('returns null without coordinates', () => {
    expect(routeBounds([])).toBeNull();
    expect(
      routeBounds([
        {
          mode: 'tram',
          color: null,
          path: [{ stop_id: 'x', stop_name: 'X', lat: null, lon: null, arrival_time: '08:00:00', departure_time: '08:00:00' }],
        },
      ]),
    ).toBeNull();
  });
});
