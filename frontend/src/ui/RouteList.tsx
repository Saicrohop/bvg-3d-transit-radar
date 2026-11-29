import { useMemo, type CSSProperties } from 'react'

import type { EstimatedVehiclePosition } from '../realtime/vehiclePositions'
import { getBerlinTransitLineColor } from './berlinTransitColors'
import { routeDirectionKey, routeDirectionLabel, routeLabel } from './transportPresentation'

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
        routeLabel(left.first).localeCompare(routeLabel(right.first), 'de', { numeric: true }) ||
        routeDirectionLabel(left.first).localeCompare(routeDirectionLabel(right.first), 'de'),
      )
  }, [vehicles])

  return (
    <ul className="route-list" aria-label="Linhas e sentidos no snapshot">
      {directions.map(({ key, first, count }) => {
        const selected = selectedDirectionKeys.has(key)
        const action = selected ? 'Remover' : 'Selecionar'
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
              aria-label={`${action} linha ${routeLabel(first)} do mapa, destino/sentido: ${routeDirectionLabel(first)}`}
              onClick={() => onToggleDirection(first)}
            >
              <span className="route-badge">{routeLabel(first)}</span>
              <span className="route-meta">
                <b>{first.vehicle_category?.replace('_', '-') ?? 'Sem categoria'}</b>
                <small className="route-direction-label">{routeDirectionLabel(first)}</small>
                <small>{count} {count === 1 ? 'viagem estimada' : 'viagens estimadas'}</small>
              </span>
              <span className="route-arrow" aria-hidden="true">{selected ? '✓' : '↗'}</span>
            </button>
          </li>
        )
      })}
    </ul>
  )
}
