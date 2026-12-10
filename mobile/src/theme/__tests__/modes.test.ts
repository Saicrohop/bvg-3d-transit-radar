import {
  APP_BACKGROUND,
  MAP_BACKGROUND,
  MODE_COLORS,
  MODE_ORDER,
  contrastRatio,
  lineColor,
  mapLineColor,
  readableTextColor,
} from '../modes';

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

describe('mode colours', () => {
  it('covers every mode in MODE_ORDER', () => {
    expect(MODE_ORDER).toEqual(['u_bahn', 's_bahn', 'tram', 'bus', 'regional', 'ferry', 'other']);
    expect(Object.keys(MODE_COLORS).sort()).toEqual([...MODE_ORDER].sort());
  });

  it.each(MODE_ORDER)('%s meets WCAG AA (4.5:1) on the app background', (mode) => {
    expect(contrast(MODE_COLORS[mode], APP_BACKGROUND)).toBeGreaterThanOrEqual(4.5);
  });

  it('lineColor prefers a valid route colour', () => {
    expect(lineColor('u_bahn', '#FF0000')).toBe('#FF0000');
  });

  it.each([null, '', 'FF0000', '#F00', '#GGGGGG', 'red'])('lineColor falls back for %p', (c) => {
    expect(lineColor('bus', c)).toBe(MODE_COLORS.bus);
  });
});

describe('readableTextColor', () => {
  it('uses dark text on light fills and light text on dark fills', () => {
    expect(readableTextColor('#FFFFFF')).toBe('#071316');
    expect(readableTextColor('#F2C14E')).toBe('#071316');
    expect(readableTextColor('#000000')).toBe('#FFFFFF');
    expect(readableTextColor('#0B3D91')).toBe('#FFFFFF');
  });

  it('reaches AA contrast for every mode colour', () => {
    for (const color of Object.values(MODE_COLORS)) {
      expect(contrast(color, readableTextColor(color))).toBeGreaterThanOrEqual(4.5);
    }
  });
});

describe('map line colours', () => {
  it('contrastRatio follows the WCAG formula', () => {
    expect(contrastRatio('#FFFFFF', '#000000')).toBeCloseTo(21, 5);
    expect(contrastRatio('#000000', '#FFFFFF')).toBeCloseTo(21, 5);
    expect(contrastRatio('#0E0E0E', '#0E0E0E')).toBeCloseTo(1, 5);
  });

  it('keeps a route colour with at least 3:1 contrast on the dark basemap', () => {
    expect(MAP_BACKGROUND).toBe('#0E0E0E');
    expect(mapLineColor('u_bahn', '#FFD800')).toBe('#FFD800');
  });

  it('falls back to the mode colour when the route colour is too dark for the basemap', () => {
    expect(contrastRatio('#9C2D91', MAP_BACKGROUND)).toBeLessThan(3);
    expect(mapLineColor('u_bahn', '#9C2D91')).toBe(MODE_COLORS.u_bahn);
    expect(mapLineColor('bus', null)).toBe(MODE_COLORS.bus);
  });

  it.each(MODE_ORDER)('%s mode colour reaches 3:1 on the basemap', (mode) => {
    expect(contrastRatio(MODE_COLORS[mode], MAP_BACKGROUND)).toBeGreaterThanOrEqual(3);
  });
});
