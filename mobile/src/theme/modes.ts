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
