import React, { useMemo } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Camera, GeoJSONSource, Layer, Map as MapLibreMap } from '@maplibre/maplibre-react-native';
import { useI18n } from '../i18n';
import { BERLIN_CENTER, CARTO_DARK_STYLE_URL } from '../map/mapStyle';
import { buildRouteGeoJson, routeBounds, type MapLeg } from '../map/routeGeoJson';

const CAMERA_PADDING = { top: 48, right: 32, bottom: 48, left: 32 };
/** Zoom for a route whose located stops all share one position (bounds of zero size). */
const SINGLE_POINT_ZOOM = 15;

/**
 * 2D route map: straight segments between scheduled stops, dots where one walks,
 * over the Carto dark basemap. Deliberately no user location, no location button, no tracking.
 */
export function RouteMap({ legs }: { legs: MapLeg[] }) {
  const { t } = useI18n();
  const data = useMemo(() => buildRouteGeoJson(legs), [legs]);
  const bounds = useMemo(() => routeBounds(legs), [legs]);
  const singlePoint = bounds !== null && bounds[0][0] === bounds[1][0] && bounds[0][1] === bounds[1][1];

  return (
    <View style={styles.container}>
      <MapLibreMap
        style={styles.map}
        mapStyle={CARTO_DARK_STYLE_URL}
        attribution
        logo={false}
        compass={false}
        touchRotate={false}
        touchPitch={false}
      >
        {bounds && singlePoint ? (
          <Camera center={bounds[0]} zoom={SINGLE_POINT_ZOOM} duration={0} />
        ) : bounds ? (
          <Camera
            bounds={[bounds[0][0], bounds[0][1], bounds[1][0], bounds[1][1]]}
            padding={CAMERA_PADDING}
            duration={0}
          />
        ) : (
          <Camera initialViewState={{ center: BERLIN_CENTER, zoom: 10 }} />
        )}
        <GeoJSONSource id="route" data={data}>
          <Layer
            id="route-lines"
            type="line"
            filter={['all', ['==', ['geometry-type'], 'LineString'], ['!=', ['get', 'role'], 'walk']]}
            layout={{ 'line-cap': 'round', 'line-join': 'round' }}
            paint={{ 'line-color': ['get', 'color'], 'line-width': 5 }}
          />
          {/* Round caps on dashes without a length: a row of dots. */}
          <Layer
            id="route-walk"
            type="line"
            filter={['==', ['get', 'role'], 'walk']}
            layout={{ 'line-cap': 'round' }}
            paint={{ 'line-color': '#FFFFFF', 'line-width': 4, 'line-dasharray': [0, 1.75] }}
          />
          <Layer
            id="route-stops"
            type="circle"
            filter={['==', ['geometry-type'], 'Point']}
            paint={{
              'circle-radius': ['match', ['get', 'role'], ['origin', 'destination'], 7, 'transfer', 6, 3.5],
              'circle-color': ['match', ['get', 'role'], 'stop', '#0E0E0E', '#FFFFFF'],
              'circle-stroke-color': '#FFFFFF',
              'circle-stroke-width': ['match', ['get', 'role'], 'stop', 1.5, 2],
            }}
          />
        </GeoJSONSource>
      </MapLibreMap>
      <Text style={styles.attribution}>{t('mapAttribution')}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  map: { flex: 1 },
  attribution: { color: '#C8D3D5', fontSize: 11, paddingHorizontal: 8, paddingVertical: 4, textAlign: 'right' },
});
