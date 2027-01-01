"""Group boardable GTFS stops into stations.

Stops are first grouped by their DHID area. The feed splits some places into
several areas (Alexanderplatz has seven), so nearby areas of the same place are
then joined into one station.
"""

from __future__ import annotations

import math
import re
from collections import Counter, defaultdict
from collections.abc import Callable, Iterable, Mapping
from dataclasses import dataclass, replace

from bvg_radar.planning.local_gtfs import RouteDetails, StopRecord
from bvg_radar.planning.modes import route_mode

_AREA_RE = re.compile(r"^[a-z]{2}:\d+:\d+")
_MODE_ORDER = ("u_bahn", "s_bahn", "tram", "bus", "regional", "ferry", "other")
_RAIL_MODES = frozenset({"u_bahn", "s_bahn", "regional"})
# Areas of one place are joined up to this distance from its main area.
_SAME_PLACE_METRES = 300.0
_METRES_PER_DEGREE = 111_195.0
_BRACKETED_RE = re.compile(r"\s*\[[^\]]*\]")
_TOWN_RE = re.compile(r"\s*\(([^)]*)\)$")
_RAIL_PREFIX_RE = re.compile(r"^(s\+u|s|u) ")
_RAIL_SUFFIX_RE = re.compile(r" (bhf\.?|bahnhof)$")


def metres_between(one: tuple[float, float], other: tuple[float, float]) -> float:
    """The distance between two (latitude, longitude) points a short way apart."""
    (lat, lon), (other_lat, other_lon) = one, other
    north = (other_lat - lat) * _METRES_PER_DEGREE
    east = (other_lon - lon) * _METRES_PER_DEGREE * math.cos(math.radians(lat))
    return math.hypot(north, east)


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
    # The areas joined in this station, its own first; each is a valid station id.
    member_ids: tuple[str, ...] = ()
    # Names of the joined areas that differ from the station's.
    other_names: tuple[str, ...] = ()


@dataclass(frozen=True, slots=True)
class _Place:
    """An area before joining. Its name is read as "place/detail (town)"."""

    station: Station
    town: str
    place: str
    detail: str
    position: tuple[float, float] | None

    @property
    def has_rail(self) -> bool:
        return any(line.mode in _RAIL_MODES for line in self.station.lines)

    def is_near(self, other: _Place) -> bool:
        if self.position is None or other.position is None:
            return False
        return metres_between(self.position, other.position) <= _SAME_PLACE_METRES

    def takes_in(self, other: _Place) -> bool:
        """Whether `other`, of the same town and place, belongs to this main area.

        "Alexanderplatz/Memhardstr." is an exit of the station, but
        "Hauptstr./Dorfstr." is another crossing of a street: a differing
        detail only joins a rail station.
        """
        same_name = self.detail == other.detail
        exit_of_station = self.has_rail and not self.detail
        return (same_name or exit_of_station) and self.is_near(other)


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


def _sorted_lines(lines: Iterable[StationLine]) -> tuple[StationLine, ...]:
    return tuple(
        sorted(
            lines,
            key=lambda line: (
                _mode_rank(line.mode),
                _natural_key(line.short_name),
                line.short_name,
            ),
        )
    )


def _place_of(station: Station, stops: list[StopRecord]) -> _Place:
    name = _BRACKETED_RE.sub("", station.name).strip().casefold()
    town = _TOWN_RE.search(name)
    place, _, detail = _TOWN_RE.sub("", name).partition("/")
    place = _RAIL_SUFFIX_RE.sub("", _RAIL_PREFIX_RE.sub("", place.strip()))
    placed = [(s.lat, s.lon) for s in stops if s.lat is not None and s.lon is not None]
    return _Place(
        station=station,
        town=town.group(1) if town else "",
        place=place,
        detail=detail.strip(),
        position=(
            (
                sum(lat for lat, _ in placed) / len(placed),
                sum(lon for _, lon in placed) / len(placed),
            )
            if placed
            else None
        ),
    )


def _join_places(places: Iterable[_Place]) -> list[Station]:
    namesakes: dict[tuple[str, str], list[_Place]] = defaultdict(list)
    for place in places:
        namesakes[(place.town, place.place)].append(place)

    stations: list[Station] = []
    for group in namesakes.values():
        # The main area comes first: rail, then the plain name, then most lines.
        waiting = sorted(
            group,
            key=lambda p: (
                not p.has_rail,
                bool(p.detail),
                -len(p.station.lines),
                p.station.station_id,
            ),
        )
        while waiting:
            main = waiting.pop(0)
            joined = [other for other in waiting if main.takes_in(other)]
            waiting = [other for other in waiting if other not in joined]
            stations.append(_joined_station(main.station, [p.station for p in joined]))
    return stations


def _joined_station(main: Station, others: list[Station]) -> Station:
    if not others:
        return main
    members = [main, *others]
    lines: dict[tuple[str, str], StationLine] = {}
    for line in (line for member in members for line in member.lines):
        key = (line.short_name, line.mode)
        if key not in lines or lines[key].color is None:
            lines[key] = line
    return replace(
        main,
        child_stop_ids=tuple(sorted(i for m in members for i in m.child_stop_ids)),
        lines=_sorted_lines(lines.values()),
        member_ids=(main.station_id, *sorted(m.station_id for m in others)),
        other_names=tuple(sorted({m.name for m in others} - {main.name})),
    )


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

    places: list[_Place] = []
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
        places.append(
            _place_of(
                Station(
                    station_id=area,
                    name=name,
                    child_stop_ids=tuple(sorted(s.stop_id for s in group)),
                    lines=_sorted_lines(
                        StationLine(short, mode, color)
                        for (short, mode), color in colors.items()
                    ),
                    member_ids=(area,),
                ),
                group,
            )
        )
    stations = _join_places(places)
    stations.sort(key=lambda s: (s.name.casefold(), s.station_id))
    return tuple(stations)
