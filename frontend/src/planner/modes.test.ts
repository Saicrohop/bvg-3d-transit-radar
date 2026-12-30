import { describe, expect, it } from 'vitest'
import { BERLIN_TRANSIT_LINE_COLORS } from '../ui/berlinTransitColors'
import {
  MAP_BACKGROUND,
  MODE_COLORS,
  MODE_ORDER,
  contrastRatio,
  darkenForWhite,
  lineColor,
  lineOutline,
  mapLineColor,
  readableTextColor,
} from './modes'

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (hi + 0.05) / (lo + 0.05)
}

const FILLS = [...Object.values(MODE_COLORS), ...Object.values(BERLIN_TRANSIT_LINE_COLORS)]

describe('mode colours', () => {
  it('covers every mode in MODE_ORDER', () => {
    expect(MODE_ORDER).toEqual(['u_bahn', 's_bahn', 'tram', 'bus', 'regional', 'ferry', 'other'])
    expect(Object.keys(MODE_COLORS).sort()).toEqual([...MODE_ORDER].sort())
  })

  it('lineColor prefers a valid route colour', () => {
    expect(lineColor('u_bahn', null, '#FF0000')).toBe('#FF0000')
  })

  it.each([null, '', 'FF0000', '#F00', '#GGGGGG', 'red'])('lineColor falls back for %p', (c) => {
    expect(lineColor('bus', null, c)).toBe(MODE_COLORS.bus)
  })

  it('uses the official line colour for U-Bahn and S-Bahn over the route colour', () => {
    expect(lineColor('u_bahn', 'U2', null)).toBe('#da421e')
    expect(lineColor('u_bahn', 'U2', '#FF0000')).toBe('#da421e')
    expect(lineColor('s_bahn', 'S 41', null)).toBe('#ad5937')
  })

  it('ignores the official table for other modes and unknown lines', () => {
    expect(lineColor('bus', 'U2', null)).toBe(MODE_COLORS.bus)
    expect(lineColor('u_bahn', 'U99', '#FF0000')).toBe('#FF0000')
    expect(lineColor('u_bahn', 'constructor', null)).toBe(MODE_COLORS.u_bahn)
  })
})

describe('readableTextColor', () => {
  it('uses dark text on light fills and light text on dark fills', () => {
    expect(readableTextColor('#FFFFFF')).toBe('#071316')
    expect(readableTextColor('#F2C14E')).toBe('#071316')
    expect(readableTextColor('#000000')).toBe('#FFFFFF')
    expect(readableTextColor('#0B3D91')).toBe('#FFFFFF')
  })

  it('reaches AA contrast for every mode and official line colour', () => {
    for (const color of FILLS) {
      expect(contrast(readableTextColor(color), color)).toBeGreaterThanOrEqual(4.5)
    }
  })
})

describe('lineOutline', () => {
  it('is white where white shows on the line, else dark', () => {
    expect(lineOutline('#f0d722')).toBe('#17181c')
    expect(lineOutline('#007734')).toBe('#ffffff')
  })

  it('reaches 3:1 against every mode and official line colour', () => {
    for (const color of FILLS) {
      expect(contrast(color, lineOutline(color)), color).toBeGreaterThanOrEqual(3)
    }
  })
})

describe('darkenForWhite', () => {
  it('gives every mode and official line colour 6:1 with white', () => {
    for (const color of FILLS) {
      const dark = darkenForWhite(color)
      expect(dark).toMatch(/^#[0-9a-fA-F]{6}$/)
      expect(contrast(dark, '#ffffff'), color).toBeGreaterThanOrEqual(6)
    }
  })

  it('returns a colour that already has it unchanged', () => {
    expect(darkenForWhite('#224F86')).toBe('#224F86')
  })

  it('only darkens, keeping the hue', () => {
    const channels = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16))
    const [r, g, b] = channels(darkenForWhite('#f0d722'))
    const share = r / 0xf0
    expect(share).toBeLessThan(1)
    expect(Math.abs(g - 0xd7 * share)).toBeLessThanOrEqual(1)
    expect(Math.abs(b - 0x22 * share)).toBeLessThanOrEqual(1)
  })
})

describe('map line colours', () => {
  it('contrastRatio follows the WCAG formula', () => {
    expect(contrastRatio('#FFFFFF', '#000000')).toBeCloseTo(21, 5)
    expect(contrastRatio('#000000', '#FFFFFF')).toBeCloseTo(21, 5)
    expect(contrastRatio('#0E0E0E', '#0E0E0E')).toBeCloseTo(1, 5)
  })

  it('keeps a route colour with at least 3:1 contrast on the dark basemap', () => {
    expect(MAP_BACKGROUND).toBe('#0E0E0E')
    expect(mapLineColor('u_bahn', null, '#FFD800')).toBe('#FFD800')
  })

  it('falls back to the mode colour when the route colour is too dark for the basemap', () => {
    expect(contrastRatio('#9C2D91', MAP_BACKGROUND)).toBeLessThan(3)
    expect(mapLineColor('u_bahn', null, '#9C2D91')).toBe(MODE_COLORS.u_bahn)
    expect(mapLineColor('bus', null, null)).toBe(MODE_COLORS.bus)
  })

  it('replaces an official line colour that is too dark for the basemap', () => {
    expect(contrastRatio(lineColor('u_bahn', 'U8', null), MAP_BACKGROUND)).toBeLessThan(3)
    expect(mapLineColor('u_bahn', 'U8', null)).toBe(MODE_COLORS.u_bahn)
    expect(mapLineColor('u_bahn', 'U2', null)).toBe('#da421e')
  })

  it.each(MODE_ORDER)('%s mode colour reaches 3:1 on the basemap', (mode) => {
    expect(contrastRatio(MODE_COLORS[mode], MAP_BACKGROUND)).toBeGreaterThanOrEqual(3)
  })
})
