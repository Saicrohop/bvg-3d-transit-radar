"""Group boardable GTFS stops into station areas keyed by the DHID prefix."""

from __future__ import annotations

import re
from collections import Counter, defaultdict
from collections.abc import Callable, Iterable, Mapping
from dataclasses import dataclass

from bvg_radar.planning.local_gtfs import RouteDetails, StopRecord
from bvg_radar.planning.modes import route_mode

_AREA_RE = re.compile(r"^[a-z]{2}:\d+:\d+")
_MODE_ORDER = ("u_bahn", "s_bahn", "tram", "bus", "regional", "ferry", "other")


@dataclass(frozen=True, slots=True)
class StationLine:
    short_name: str
    mode: str
    color: str | None


@dataclass(frozen=True, slots=True)
class Station:
    station_id: str
    name: str
    child_stop_ids: tuple[str, ...]
    lines: tuple[StationLine, ...]


def station_area_id(stop_id: str) -> str:
    """Return the DHID area prefix (country:district:place), or the id itself."""
    match = _AREA_RE.match(stop_id)
    return match.group(0) if match else stop_id


def _natural_key(text: str) -> tuple[tuple[int, int, str], ...]:
    return tuple(
        (0, int(part), "") if part.isdigit() else (1, 0, part.casefold())
        for part in re.split(r"(\d+)", text)
        if part
    )


def _mode_rank(mode: str) -> int:
    return _MODE_ORDER.index(mode) if mode in _MODE_ORDER else len(_MODE_ORDER)


def build_station_directory(
    stops: Iterable[StopRecord],
    served_route_ids_by_stop: Mapping[str, frozenset[str]],
    route_details: Callable[[str], RouteDetails],
) -> tuple[Station, ...]:
    """Build stations from served boardable stops; pure, no I/O."""
    parents: dict[str, list[StopRecord]] = defaultdict(list)
    children: dict[str, list[StopRecord]] = defaultdict(list)
    for stop in stops:
        area = station_area_id(stop.stop_id)
        if stop.location_type == 1:
            parents[area].append(stop)
        elif stop.location_type == 0 and served_route_ids_by_stop.get(stop.stop_id):
            children[area].append(stop)

    stations: list[Station] = []
    for area, group in children.items():
        if area in parents:
            name = min(parents[area], key=lambda s: (s.stop_id != area, s.stop_id)).name
        else:
            counts = Counter(s.name for s in group)
            name = min(counts, key=lambda n: (-counts[n], n))

        route_ids = sorted(
            {rid for s in group for rid in served_route_ids_by_stop[s.stop_id]}
        )
        colors: dict[tuple[str, str], str | None] = {}
        for rid in route_ids:
            details = route_details(rid)
            if details.short_name is None:
                continue
            key = (details.short_name, route_mode(details.route_type))
            if colors.get(key) is None:
                colors[key] = details.color
        lines = tuple(
            StationLine(short, mode, color)
            for (short, mode), color in sorted(
                colors.items(),
                key=lambda item: (
                    _mode_rank(item[0][1]),
                    _natural_key(item[0][0]),
                    item[0][0],
                ),
            )
        )
        stations.append(
            Station(
                station_id=area,
                name=name,
                child_stop_ids=tuple(sorted(s.stop_id for s in group)),
                lines=lines,
            )
        )
    stations.sort(key=lambda s: (s.name.casefold(), s.station_id))
    return tuple(stations)
