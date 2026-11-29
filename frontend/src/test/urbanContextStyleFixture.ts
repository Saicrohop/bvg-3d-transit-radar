import type { StyleSpecification } from 'maplibre-gl'

// Paint-only fixture from CARTO Dark Matter; no geographic features or network reads.
// Source: https://basemaps.cartocdn.com/gl/dark-matter-gl-style/style.json
export const urbanContextStyleFixture = {
  "version": 8,
  "sources": {
    "carto": {
      "type": "vector",
      "url": "https://tiles.basemaps.cartocdn.com/vector/carto.streets/v1/tiles.json"
    }
  },
  "sprite": "https://tiles.basemaps.cartocdn.com/gl/dark-matter-gl-style/sprite",
  "glyphs": "https://tiles.basemaps.cartocdn.com/fonts/{fontstack}/{range}.pbf",
  "layers": [
    {
      "id": "background",
      "type": "background",
      "layout": {
        "visibility": "visible"
      },
      "paint": {
        "background-color": "#0e0e0e",
        "background-opacity": 1
      }
    },
    {
      "id": "landcover",
      "type": "fill",
      "source": "carto",
      "source-layer": "landcover",
      "filter": [
        "any",
        [
          "==",
          "class",
          "wood"
        ],
        [
          "==",
          "class",
          "grass"
        ],
        [
          "==",
          "subclass",
          "recreation_ground"
        ]
      ],
      "paint": {
        "fill-color": {
          "stops": [
            [
              8,
              "#0e0e0e"
            ],
            [
              9,
              "#0e0e0e"
            ],
            [
              11,
              "#0e0e0e"
            ],
            [
              13,
              "#0e0e0e"
            ],
            [
              15,
              "#0e0e0e"
            ]
          ]
        },
        "fill-opacity": 1
      }
    },
    {
      "id": "park_national_park",
      "type": "fill",
      "source": "carto",
      "source-layer": "park",
      "minzoom": 9,
      "filter": [
        "all",
        [
          "==",
          "class",
          "national_park"
        ]
      ],
      "layout": {
        "visibility": "visible"
      },
      "paint": {
        "fill-color": {
          "stops": [
            [
              8,
              "#0e0e0e"
            ],
            [
              9,
              "#0e0e0e"
            ],
            [
              11,
              "#0e0e0e"
            ],
            [
              13,
              "#0e0e0e"
            ],
            [
              15,
              "#0e0e0e"
            ]
          ]
        },
        "fill-opacity": 1,
        "fill-translate-anchor": "map"
      }
    },
    {
      "id": "park_nature_reserve",
      "type": "fill",
      "source": "carto",
      "source-layer": "park",
      "minzoom": 0,
      "filter": [
        "all",
        [
          "==",
          "class",
          "nature_reserve"
        ]
      ],
      "layout": {
        "visibility": "visible"
      },
      "paint": {
        "fill-color": {
          "stops": [
            [
              8,
              "#0e0e0e"
            ],
            [
              9,
              "#0e0e0e"
            ],
            [
              11,
              "#0e0e0e"
            ],
            [
              13,
              "#0e0e0e"
            ],
            [
              15,
              "#0e0e0e"
            ]
          ]
        },
        "fill-antialias": true,
        "fill-opacity": {
          "stops": [
            [
              6,
              0.7
            ],
            [
              9,
              0.9
            ]
          ]
        }
      }
    },
    {
      "id": "landuse_residential",
      "type": "fill",
      "source": "carto",
      "source-layer": "landuse",
      "minzoom": 6,
      "filter": [
        "any",
        [
          "==",
          "class",
          "residential"
        ]
      ],
      "paint": {
        "fill-color": {
          "stops": [
            [
              5,
              "rgba(0, 0, 0, 0.5)"
            ],
            [
              8,
              "rgba(0, 0, 0, 0.45)"
            ],
            [
              9,
              "rgba(0, 0, 0, 0.4)"
            ],
            [
              11,
              "rgba(0, 0, 0, 0.35)"
            ],
            [
              13,
              "rgba(0, 0, 0, 0.3)"
            ],
            [
              15,
              "rgba(0, 0, 0, 0.25)"
            ],
            [
              16,
              "rgba(0, 0, 0, 0.15)"
            ]
          ]
        },
        "fill-opacity": {
          "stops": [
            [
              6,
              0.6
            ],
            [
              9,
              1
            ]
          ]
        }
      }
    },
    {
      "id": "landuse",
      "type": "fill",
      "source": "carto",
      "source-layer": "landuse",
      "filter": [
        "any",
        [
          "==",
          "class",
          "cemetery"
        ],
        [
          "==",
          "class",
          "stadium"
        ]
      ],
      "paint": {
        "fill-color": {
          "stops": [
            [
              8,
              "#0e0e0e"
            ],
            [
              9,
              "#0e0e0e"
            ],
            [
              11,
              "#0e0e0e"
            ],
            [
              13,
              "#0e0e0e"
            ],
            [
              15,
              "#0e0e0e"
            ]
          ]
        }
      }
    },
    {
      "id": "waterway",
      "type": "line",
      "source": "carto",
      "source-layer": "waterway",
      "paint": {
        "line-color": "rgba(63, 90, 109, 1)",
        "line-width": {
          "stops": [
            [
              8,
              0.5
            ],
            [
              9,
              1
            ],
            [
              15,
              2
            ],
            [
              16,
              3
            ]
          ]
        }
      }
    },
    {
      "id": "water",
      "type": "fill",
      "source": "carto",
      "source-layer": "water",
      "minzoom": 0,
      "maxzoom": 24,
      "filter": [
        "all",
        [
          "==",
          "$type",
          "Polygon"
        ]
      ],
      "layout": {
        "visibility": "visible"
      },
      "paint": {
        "fill-color": "#2C353C",
        "fill-antialias": true,
        "fill-translate-anchor": "map",
        "fill-opacity": 1
      }
    },
    {
      "id": "water_shadow",
      "type": "fill",
      "source": "carto",
      "source-layer": "water",
      "minzoom": 0,
      "filter": [
        "all",
        [
          "==",
          "$type",
          "Polygon"
        ]
      ],
      "layout": {
        "visibility": "visible"
      },
      "paint": {
        "fill-color": "transparent",
        "fill-antialias": true,
        "fill-translate-anchor": "map",
        "fill-opacity": 1,
        "fill-translate": {
          "stops": [
            [
              0,
              [
                0,
                2
              ]
            ],
            [
              6,
              [
                0,
                1
              ]
            ],
            [
              14,
              [
                0,
                1
              ]
            ],
            [
              17,
              [
                0,
                2
              ]
            ]
          ]
        }
      }
    },
    {
      "id": "building",
      "type": "fill",
      "source": "carto",
      "source-layer": "building",
      "layout": {
        "visibility": "visible"
      },
      "paint": {
        "fill-color": {
          "base": 1,
          "stops": [
            [
              15.5,
              "transparent"
            ],
            [
              16,
              "transparent"
            ]
          ]
        },
        "fill-antialias": true
      }
    },
    {
      "id": "building-top",
      "type": "fill",
      "source": "carto",
      "source-layer": "building",
      "layout": {
        "visibility": "visible"
      },
      "paint": {
        "fill-translate": {
          "base": 1,
          "stops": [
            [
              14,
              [
                0,
                0
              ]
            ],
            [
              16,
              [
                -2,
                -2
              ]
            ]
          ]
        },
        "fill-outline-color": "#0e0e0e",
        "fill-color": "rgba(57, 57, 57, 1)",
        "fill-opacity": {
          "base": 1,
          "stops": [
            [
              13,
              0
            ],
            [
              16,
              1
            ]
          ]
        }
      }
    },
    {
      "id": "tunnel_service_case",
      "type": "line",
      "source": "carto",
      "source-layer": "transportation",
      "minzoom": 15,
      "maxzoom": 24,
      "filter": [
        "all",
        [
          "==",
          "class",
          "service"
        ],
        [
          "==",
          "brunnel",
          "tunnel"
        ]
      ],
      "layout": {
        "line-cap": "round",
        "line-join": "round"
      },
      "paint": {
        "line-width": {
          "stops": [
            [
              15,
              1
            ],
            [
              16,
              3
            ],
            [
              17,
              6
            ],
            [
              18,
              8
            ]
          ]
        },
        "line-opacity": 1,
        "line-color": "#1a1a1a"
      }
    }
  ]
} as StyleSpecification
