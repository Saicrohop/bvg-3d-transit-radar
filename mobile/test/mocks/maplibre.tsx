import React from 'react';
import { View } from 'react-native';

/**
 * Jest stand-in for @maplibre/maplibre-react-native: no native code, no tiles,
 * no rendering. Each component becomes a View with a testID and keeps its props
 * so tests can assert what the screen hands to the map.
 */
type MockProps = { children?: React.ReactNode; [prop: string]: unknown };

function mockComponent(name: string, testID: (props: MockProps) => string) {
  function MockMapLibreComponent({ children, ...props }: MockProps) {
    return (
      <View {...props} testID={testID(props)}>
        {children}
      </View>
    );
  }
  MockMapLibreComponent.displayName = name;
  return MockMapLibreComponent;
}

export const Map = mockComponent('Map', () => 'maplibre-map');
export const Camera = mockComponent('Camera', () => 'maplibre-camera');
export const GeoJSONSource = mockComponent('GeoJSONSource', () => 'maplibre-geojson-source');
export const Layer = mockComponent('Layer', (props) => `maplibre-layer-${String(props.id)}`);
export const UserLocation = mockComponent('UserLocation', () => 'maplibre-user-location');
export const NativeUserLocation = mockComponent('NativeUserLocation', () => 'maplibre-user-location');
