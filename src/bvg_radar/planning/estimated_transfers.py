"""Estimate the changes between platforms that the timetable does not link.

An estimate only fills a gap: where the timetable has a pathway or a rule for
every line, forbidding ones included, that stands alone.
"""

from __future__ import annotations

import math
from collections import defaultdict
from collections.abc import Callable, Iterable, Mapping

from bvg_radar.planning.local_gtfs import OfficialTransfer, RouteDetails, StopRecord
from bvg_radar.planning.modes import route_mode
from bvg_radar.planning.stations import Station, metres_between

_MOST_METRES = 500.0
_LEAST_SECONDS = 120
_SECONDS_PER_METRE = 1.0
# On one platform: the most common values that the timetable itself gives there,
# 180 s for buses and 300 s for the S-Bahn.
_SAME_PLATFORM_SECONDS = 180
_SAME_PLATFORM_LONG_SECONDS = 300
_LONG_MODES = frozenset({"s_bahn", "regional"})


def estimate_transfers(
    stations: Iterable[Station],
    stops: Iterable[StopRecord],
    served_route_ids_by_stop: Mapping[str, frozenset[str]],
    route_details: Callable[[str], RouteDetails],
    official_transfers_from: Callable[[str], Mapping[str, OfficialTransfer]],
) -> dict[str, dict[str, int]]:
    """Seconds by from_stop_id, then to_stop_id; pure, no I/O.

    Platforms are paired within a station and with those of its neighbours: the
    stations that the timetable lets one change to or from.
    """
    stations = tuple(stations)
    positions = {
        stop.stop_id: (stop.lat, stop.lon)
        for stop in stops
        if stop.lat is not None and stop.lon is not None
    }
    station_by_stop = {
        stop_id: number
        for number, station in enumerate(stations)
        for stop_id in station.child_stop_ids
    }
    official = {stop_id: official_transfers_from(stop_id) for stop_id in station_by_stop}
    neighbours: dict[int, set[int]] = defaultdict(set)
    for from_stop_id, transfers in official.items():
        number = station_by_stop[from_stop_id]
        for to_stop_id, transfer in transfers.items():
            other = station_by_stop.get(to_stop_id)
            if transfer.is_possible and other is not None and other != number:
                neighbours[number].add(other)
                neighbours[other].add(number)

    estimates: dict[str, dict[str, int]] = {}
    for number, station in enumerate(stations):
        targets = [
            stop_id
            for near in (number, *sorted(neighbours.get(number, ())))
            for stop_id in stations[near].child_stop_ids
        ]
        for from_stop_id in station.child_stop_ids:
            found: dict[str, int] = {}
            for to_stop_id in targets:
                forward = official[from_stop_id].get(to_stop_id)
                if forward is not None and forward.is_general:
                    continue
                if to_stop_id == from_stop_id:
                    seconds = _same_platform_seconds(
                        served_route_ids_by_stop.get(from_stop_id, frozenset()),
                        route_details,
                    )
                    if seconds is not None:
                        found[to_stop_id] = seconds
                    continue
                here, there = positions.get(from_stop_id), positions.get(to_stop_id)
                if here is None or there is None:
                    continue
                metres = metres_between(here, there)
                if metres > _MOST_METRES:
                    continue
                seconds = _walking_seconds(metres)
                backward = official[to_stop_id].get(from_stop_id)
                if backward is not None and backward.is_general:
                    seconds = max(seconds, backward.seconds)
                found[to_stop_id] = seconds
            if found:
                estimates[from_stop_id] = found
    return estimates


def _walking_seconds(metres: float) -> int:
    """The time for a distance, rounded up to the minute."""
    return math.ceil((_LEAST_SECONDS + metres * _SECONDS_PER_METRE) / 60) * 60


def _same_platform_seconds(
    route_ids: frozenset[str], route_details: Callable[[str], RouteDetails]
) -> int | None:
    """The time to change lines on a platform, None where only one line stops."""
    routes = [route_details(route_id) for route_id in route_ids]
    if len({route.short_name for route in routes if route.short_name is not None}) < 2:
        return None
    if any(route_mode(route.route_type) in _LONG_MODES for route in routes):
        return _SAME_PLATFORM_LONG_SECONDS
    return _SAME_PLATFORM_SECONDS
