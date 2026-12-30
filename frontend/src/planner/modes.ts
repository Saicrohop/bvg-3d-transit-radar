import { BERLIN_TRANSIT_LINE_COLORS } from '../ui/berlinTransitColors'
import type { TransitMode } from './types'

/** Page background of the website (see index.css). */
export const APP_BACKGROUND = '#070510'

export const MODE_ORDER: TransitMode[] = [
  'u_bahn',
  's_bahn',
  'tram',
  'bus',
  'regional',
  'ferry',
  'other',
]

// Own palette; every entry has at least 4.5:1 contrast on APP_BACKGROUND.
export const MODE_COLORS: Record<TransitMode, string> = {
  u_bahn: '#6CB4FF',
  s_bahn: '#5FD08A',
  tram: '#FF8A65',
  bus: '#C792EA',
  regional: '#F2C14E',
  ferry: '#4DD0E1',
  other: '#A9B7BA',
}

const HEX_COLOR = /^#[0-9A-Fa-f]{6}$/

/** The official BVG/VBB colour of a U-Bahn or S-Bahn line, when the line is in the table. */
function officialColor(mode: TransitMode, shortName: string | null): string | undefined {
  if ((mode !== 'u_bahn' && mode !== 's_bahn') || shortName === null) return undefined
  const line = shortName.toUpperCase().replace(/\s+/g, '')
  return Object.hasOwn(BERLIN_TRANSIT_LINE_COLORS, line) ? BERLIN_TRANSIT_LINE_COLORS[line] : undefined
}

export function lineColor(mode: TransitMode, shortName: string | null, routeColor: string | null): string {
  const official = officialColor(mode, shortName)
  if (official !== undefined) return official
  return routeColor !== null && HEX_COLOR.test(routeColor) ? routeColor : MODE_COLORS[mode]
}

function relativeLuminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

/** WCAG contrast ratio between two #RRGGBB colours (1 to 21, order-independent). */
export function contrastRatio(a: string, b: string): number {
  const [hi, lo] = [relativeLuminance(a), relativeLuminance(b)].sort((x, y) => y - x)
  return (hi + 0.05) / (lo + 0.05)
}

/** Approximate background of the Carto dark-matter basemap. */
export const MAP_BACKGROUND = '#0E0E0E'

/** Minimum contrast (WCAG non-text) for a route line on the basemap. */
const MAP_LINE_MIN_CONTRAST = 3

/** Route line colour on the map: lineColor, or the mode colour if that is too dark for the basemap. */
export function mapLineColor(mode: TransitMode, shortName: string | null, routeColor: string | null): string {
  const color = lineColor(mode, shortName, routeColor)
  return contrastRatio(color, MAP_BACKGROUND) >= MAP_LINE_MIN_CONTRAST ? color : MODE_COLORS[mode]
}

const DARK_TEXT = '#071316'
const LIGHT_TEXT = '#FFFFFF'
const BLACK_TEXT = '#000000'

/**
 * Text colour (dark or light) with the higher contrast on the given #RRGGBB fill.
 * Mid-tone fills (the official U2 and U6) stay just under AA with both, so they
 * get pure black.
 */
export function readableTextColor(fill: string): string {
  const onDark = contrastRatio(fill, DARK_TEXT)
  const onLight = contrastRatio(fill, LIGHT_TEXT)
  if (Math.max(onDark, onLight) < 4.5) return BLACK_TEXT
  return onDark >= onLight ? DARK_TEXT : LIGHT_TEXT
}

/** Dark ink of the light scheme (theme.css). */
const DARK_OUTLINE = '#17181c'

/** Casing around a line or mark of this colour: white, unless white would not show on it. */
export function lineOutline(fill: string): '#ffffff' | '#17181c' {
  return contrastRatio(fill, '#ffffff') >= 3 ? '#ffffff' : DARK_OUTLINE
}

/** The same hue, scaled towards black until white text on it has 6:1. */
export function darkenForWhite(fill: string): string {
  let color = fill
  for (let percent = 99; contrastRatio(color, LIGHT_TEXT) < 6; percent -= 1) {
    color = `#${[1, 3, 5]
      .map((i) => Math.round((parseInt(fill.slice(i, i + 2), 16) * percent) / 100).toString(16).padStart(2, '0'))
      .join('')}`
  }
  return color
}
