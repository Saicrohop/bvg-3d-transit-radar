import type { TransitMode } from '../types/planner';

/** Screen background used by the app (see PlanJourneyScreen). */
export const APP_BACKGROUND = '#071316';

export const MODE_ORDER: TransitMode[] = [
  'u_bahn',
  's_bahn',
  'tram',
  'bus',
  'regional',
  'ferry',
  'other',
];

// Own palette; every entry has at least 4.5:1 contrast on APP_BACKGROUND.
export const MODE_COLORS: Record<TransitMode, string> = {
  u_bahn: '#6CB4FF',
  s_bahn: '#5FD08A',
  tram: '#FF8A65',
  bus: '#C792EA',
  regional: '#F2C14E',
  ferry: '#4DD0E1',
  other: '#A9B7BA',
};

const HEX_COLOR = /^#[0-9A-Fa-f]{6}$/;

export function lineColor(mode: TransitMode, routeColor: string | null): string {
  return routeColor !== null && HEX_COLOR.test(routeColor) ? routeColor : MODE_COLORS[mode];
}

function relativeLuminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

const DARK_TEXT = '#071316';
const LIGHT_TEXT = '#FFFFFF';

/** Text colour (dark or light) with the higher contrast on the given #RRGGBB fill. */
export function readableTextColor(fill: string): string {
  const l = relativeLuminance(fill);
  const onDark = (l + 0.05) / (relativeLuminance(DARK_TEXT) + 0.05);
  const onLight = 1.05 / (l + 0.05);
  return onDark >= onLight ? DARK_TEXT : LIGHT_TEXT;
}
