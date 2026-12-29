import { useMemo, type CSSProperties } from 'react'

import { countText, useI18n } from '../i18n'
import type { EstimatedVehiclePosition } from '../realtime/vehiclePositions'
import { getBerlinTransitLineColor } from './berlinTransitColors'
import { categoryLabel, routeDirectionKey, routeDirectionLabel, routeLabel } from './transportPresentation'

type RouteDirectionGroup = Readonly<{
  first: EstimatedVehiclePosition
  count: number
  key: string
}>

type RouteListProps = Readonly<{
  vehicles: readonly EstimatedVehiclePosition[]
  selectedDirectionKeys: ReadonlySet<string>
  onToggleDirection: (vehicle: EstimatedVehiclePosition) => void
}>

export function RouteList({ vehicles, selectedDirectionKeys, onToggleDirection }: RouteListProps) {
  const { t, locale } = useI18n()
  const directions = useMemo(() => {
    const groups = new Map<string, { first: EstimatedVehiclePosition; count: number }>()
    for (const vehicle of vehicles) {
      const key = routeDirectionKey(vehicle)
      const group = groups.get(key) ?? { first: vehicle, count: 0 }
      group.count += 1
      groups.set(key, group)
    }

    return [...groups.entries()]
      .map(([key, group]): RouteDirectionGroup => ({ key, ...group }))
      .sort((left, right) =>
        routeLabel(left.first, t).localeCompare(routeLabel(right.first, t), 'de', { numeric: true }) ||
        routeDirectionLabel(left.first, t).localeCompare(routeDirectionLabel(right.first, t), 'de'),
      )
  }, [vehicles, t])

  return (
    <ul className="route-list" aria-label={t('linesAndDirections')}>
      {directions.map(({ key, first, count }) => {
        const selected = selectedDirectionKeys.has(key)
        const line = routeLabel(first, t)
        const direction = routeDirectionLabel(first, t)
        return (
          <li key={key}>
            <button
              className="route-row"
              data-category={first.vehicle_category ?? 'unknown'}
              style={{
                '--mode-color': getBerlinTransitLineColor(
                  first.route_short_name,
                  first.vehicle_category,
                ),
              } as CSSProperties}
              aria-pressed={selected}
              aria-label={t(selected ? 'removeDirection' : 'selectDirection', { line, direction })}
              onClick={() => onToggleDirection(first)}
            >
              <span className="route-badge" data-unnamed={!first.route_short_name || undefined}>{line}</span>
              <span className="route-meta">
                <b>{categoryLabel(first.vehicle_category, t)}</b>
                <small className="route-direction-label">{direction}</small>
                <small>{countText(t, locale, 'estimatedTrips', count)}</small>
              </span>
              <span className="route-arrow" aria-hidden="true">{selected ? '✓' : '↗'}</span>
            </button>
          </li>
        )
      })}
    </ul>
  )
}
