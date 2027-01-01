"""Experimental schedule-only departures and routing over local GTFS.

This proof of concept uses explicit GTFS transfers and station-internal paths.
It does not route on streets, consume real-time Alerts, geocode addresses, or
filter pathways for mobility/accessibility needs. Results always carry an
operation uncertainty warning and stay off public APIs.
"""

from __future__ import annotations

import csv
from array import array
from bisect import bisect_left, bisect_right
from collections import defaultdict
from dataclasses import dataclass
from datetime import date, datetime, timedelta, timezone
from functools import lru_cache
from heapq import heappop, heappush
from operator import le
from pathlib import Path
import threading
from typing import Iterable, Iterator, Mapping, Sequence
from zoneinfo import ZoneInfo

from bvg_radar.planning.shapes import (
    Point,
    ShapeStore,
    Stretch,
    join_stretches,
    trip_stretches,
)

OPERATION_UNCONFIRMED_MESSAGE = (
    "Há previsão de passagem, mas não conseguimos confirmar se o serviço está operando."
)
MAX_JOURNEY_RESULTS = 100
MAX_DEPARTURE_RESULTS = 100
# The earliest-journey search only returns journeys arriving at most this long
# after departure_after.
EARLIEST_JOURNEY_MAX_HORIZON_SECONDS = 4 * 3600
# Another way may arrive this much after the best one, or leave this much before
# it: half of its duration, or this when that is more.
_OTHER_WAY_LEAST_DELAY_SECONDS = 15 * 60
_SERVICE_TIME_ZONE = ZoneInfo("Europe/Berlin")
# 999:59:59, the last time that parse_gtfs_time reads and a request can ask for.
_LAST_GTFS_SECONDS = 1000 * 3600 - 1
_WEEKDAY_FIELDS = (
    "monday",
    "tuesday",
    "wednesday",
    "thursday",
    "friday",
    "saturday",
    "sunday",
)


class LocalGtfsDataError(ValueError):
    """The local static GTFS files are not safe to use for schedule lookup."""


class UnsupportedFrequencyService(LocalGtfsDataError):
    """The planner cannot expand service described by frequencies.txt."""


class UnsupportedStopLocation(ValueError):
    """The prototype requires a boardable platform stop, not a station/entrance."""


@dataclass(frozen=True, slots=True)
class DirectScheduledJourney:
    origin_stop_id: str
    origin_stop_name: str
    destination_stop_id: str
    destination_stop_name: str
    trip_id: str
    route_id: str
    route_short_name: str | None
    trip_headsign: str | None
    direction_id: int | None
    service_date: date
    departure_time: str
    arrival_time: str
    duration_seconds: int
    operation_confirmed: bool = False
    operation_message: str = OPERATION_UNCONFIRMED_MESSAGE


@dataclass(frozen=True, slots=True)
class ScheduledDeparture:
    stop_id: str
    stop_name: str
    trip_id: str
    route_id: str
    route_short_name: str | None
    trip_headsign: str | None
    direction_id: int | None
    service_date: date
    departure_time: str
    stop_sequence: int
    pickup_type: int
    scheduled_wait_seconds: int
    operation_confirmed: bool = False
    operation_message: str = OPERATION_UNCONFIRMED_MESSAGE


@dataclass(frozen=True, slots=True)
class ScheduledLeg:
    trip_id: str
    route_id: str
    route_short_name: str | None
    trip_headsign: str | None
    from_stop_id: str
    from_stop_name: str
    to_stop_id: str
    to_stop_name: str
    departure_time: str
    arrival_time: str
    duration_seconds: int
    direction_id: int | None


@dataclass(frozen=True, slots=True)
class ScheduledPathStop:
    stop_id: str
    stop_name: str
    lat: float | None
    lon: float | None
    arrival_time: str
    departure_time: str


@dataclass(frozen=True, slots=True)
class ScheduledTransfer:
    from_stop_id: str
    from_stop_name: str
    to_stop_id: str
    to_stop_name: str
    transfer_type: int | None
    min_transfer_time_seconds: int | None
    scheduled_gap_seconds: int
    pathway_traversal_seconds: int | None = None
    pathway_stop_ids: tuple[str, ...] = ()
    pathway_ids: tuple[str, ...] = ()
    pathway_modes: tuple[int, ...] = ()
    # Our own time, given only where the timetable has neither a rule nor a pathway.
    estimated_seconds: int | None = None


@dataclass(frozen=True, slots=True)
class ScheduledJourney:
    service_date: date
    legs: tuple[ScheduledLeg, ...]
    transfers: tuple[ScheduledTransfer, ...]
    duration_seconds: int
    operation_confirmed: bool = False
    operation_message: str = OPERATION_UNCONFIRMED_MESSAGE

    @property
    def departure_time(self) -> str:
        return self.legs[0].departure_time

    @property
    def arrival_time(self) -> str:
        return self.legs[-1].arrival_time


@dataclass(frozen=True, slots=True)
class _CalendarRule:
    start_date: date
    end_date: date
    weekdays: tuple[bool, ...]


@dataclass(frozen=True, slots=True)
class _Trip:
    trip_id: str
    route_id: str
    service_id: str
    headsign: str | None
    direction_id: int | None
    shape_id: str | None


@dataclass(frozen=True, slots=True)
class RouteDetails:
    route_id: str
    short_name: str | None
    route_type: int | None
    color: str | None
    agency_id: str | None = None


@dataclass(frozen=True, slots=True)
class StopRecord:
    stop_id: str
    name: str
    location_type: int
    parent_station: str | None
    lat: float | None
    lon: float | None


@dataclass(frozen=True, slots=True)
class _Stop:
    stop_id: str
    name: str
    location_type: int
    parent_station: str | None
    stop_access: int | None
    lat: float | None
    lon: float | None


@dataclass(frozen=True, slots=True)
class _TransferRule:
    from_stop_id: str
    to_stop_id: str
    transfer_type: int
    min_transfer_time_seconds: int | None
    from_route_id: str | None
    to_route_id: str | None
    from_trip_id: str | None
    to_trip_id: str | None
    specificity: int


@dataclass(frozen=True, slots=True)
class _PathwayEdge:
    to_stop_id: str
    pathway_id: str
    pathway_mode: int
    traversal_seconds: int


@dataclass(frozen=True, slots=True)
class _PathwayPath:
    traversal_seconds: int
    stop_ids: tuple[str, ...]
    pathway_ids: tuple[str, ...]
    pathway_modes: tuple[int, ...]


@dataclass(frozen=True, slots=True)
class _TransferInfo:
    rule: _TransferRule | None
    pathway: _PathwayPath | None
    estimated_seconds: int | None


# Compared by identity, so that a cached result belongs to one set of estimates.
@dataclass(frozen=True, slots=True, eq=False)
class _Estimates:
    seconds: Mapping[str, Mapping[str, int]]  # by from_stop_id, then to_stop_id
    # As _least_seconds_into of the planner, with these changes added.
    least_seconds_into: tuple[tuple[tuple[int, int], ...], ...]


@dataclass(frozen=True, slots=True)
class OfficialTransfer:
    """What the timetable says about changing from one platform to another."""

    is_general: bool  # a pathway, or a rule for every line, forbidding ones included
    is_possible: bool  # a pathway not forbidden, or any rule of type 1 or 2
    seconds: int  # the general time, 0 without one


@dataclass(frozen=True, slots=True)
class _SearchLabel:
    trip_index: int
    position: int
    parent_label_id: int | None
    board_position: int
    transfer_from_parent: _TransferInfo | None
    transfer_count: int
    origin_departure_seconds: int


def _label_state(label: _SearchLabel, every_departure: bool) -> tuple[int, int, int]:
    """The place in a trip that one label is kept for; for every departure, one per
    number of changes."""
    return label.trip_index, label.position, label.transfer_count if every_departure else 0


class _TripTimeColumns:
    """Flat event columns ordered by trip, then stop_sequence."""

    __slots__ = (
        "stop_indexes",
        "sequences",
        "arrival_seconds",
        "departure_seconds",
        "pickup_types",
        "drop_off_types",
        "stop_headsign_indexes",
        "trip_offsets",
        "lanes",
        "lane_ranks",
    )

    def __init__(self, trip_offsets: list[int]) -> None:
        self.stop_indexes = array("I")
        self.sequences = array("I")
        self.arrival_seconds = array("I")
        self.departure_seconds = array("I")
        self.pickup_types = array("I")
        self.drop_off_types = array("I")
        self.stop_headsign_indexes = array("I")
        self.trip_offsets = array("I", trip_offsets)
        # Trips of one lane serve the same stops in the same way, and a higher
        # rank is never earlier at any of them: see _assign_trip_lanes.
        self.lanes = array("I")
        self.lane_ranks = array("I")


class _StopTimeColumns:
    """Compact per-stop index over stop_times; columns use unsigned integers."""

    __slots__ = (
        "trip_indexes",
        "event_indexes",
        "sequences",
        "arrival_seconds",
        "departure_seconds",
        "pickup_types",
        "drop_off_types",
        "departure_order",
    )

    def __init__(self) -> None:
        self.trip_indexes = array("I")
        self.event_indexes = array("I")
        self.sequences = array("I")
        self.arrival_seconds = array("I")
        self.departure_seconds = array("I")
        self.pickup_types = array("I")
        self.drop_off_types = array("I")
        self.departure_order = array("I")

    def append(
        self,
        *,
        trip_index: int,
        event_index: int,
        sequence: int,
        arrival_seconds: int,
        departure_seconds: int,
        pickup_type: int,
        drop_off_type: int,
    ) -> None:
        self.trip_indexes.append(trip_index)
        self.event_indexes.append(event_index)
        self.sequences.append(sequence)
        self.arrival_seconds.append(arrival_seconds)
        self.departure_seconds.append(departure_seconds)
        self.pickup_types.append(pickup_type)
        self.drop_off_types.append(drop_off_type)

    def sort_by_departure(self) -> None:
        self.departure_order = array(
            "I",
            sorted(range(len(self.departure_seconds)), key=self.departure_seconds.__getitem__),
        )


def _format_gtfs_time(value_seconds: int) -> str:
    hours, remainder = divmod(value_seconds, 3600)
    minutes, seconds = divmod(remainder, 60)
    return f"{hours:02d}:{minutes:02d}:{seconds:02d}"


def parse_gtfs_time(value: str) -> int:
    """Parse GTFS HH:MM:SS as seconds from the service-day start, allowing >24h."""
    if not isinstance(value, str):
        raise LocalGtfsDataError("GTFS time must be text")
    parts = value.split(":")
    if len(parts) != 3 or not all(part.isdigit() for part in parts):
        raise LocalGtfsDataError("GTFS time must use HH:MM:SS")
    hours, minutes, seconds = (int(part) for part in parts)
    if len(parts[0]) > 3 or not 0 <= minutes < 60 or not 0 <= seconds < 60:
        raise LocalGtfsDataError("GTFS time is outside the supported range")
    return hours * 3600 + minutes * 60 + seconds


def service_day_start(service_date: date) -> datetime:
    """The UTC instant GTFS times count from: noon minus 12 h in Berlin."""
    noon = datetime(
        service_date.year,
        service_date.month,
        service_date.day,
        12,
        tzinfo=_SERVICE_TIME_ZONE,
    ).astimezone(timezone.utc)
    # UTC arithmetic: aware-datetime arithmetic in one zone is wall-clock time.
    return noon - timedelta(hours=12)


def scheduled_instant(service_date: date, gtfs_time: str) -> datetime:
    """GTFS time measured from noon minus 12 h of the service date in Berlin."""
    return service_day_start(service_date) + timedelta(seconds=parse_gtfs_time(gtfs_time))


def gtfs_time_on(service_date: date, instant: datetime) -> str:
    """The GTFS time of an instant on a service day; before the day begins, its start."""
    seconds = int((instant - service_day_start(service_date)).total_seconds())
    return _format_gtfs_time(min(max(0, seconds), _LAST_GTFS_SECONDS))


def _parse_gtfs_date(value: str, *, filename: str) -> date:
    try:
        return datetime.strptime(value, "%Y%m%d").date()
    except (TypeError, ValueError) as error:
        raise LocalGtfsDataError(f"Invalid date in {filename}") from error


def _read_rows(
    directory: Path,
    filename: str,
    required_columns: tuple[str, ...],
) -> Iterator[dict[str, str]]:
    path = directory / filename
    try:
        stream = path.open(encoding="utf-8-sig", newline="")
    except OSError as error:
        raise LocalGtfsDataError(f"Cannot open required GTFS file: {filename}") from error

    with stream:
        try:
            reader = csv.DictReader(stream, strict=True)
            fields = reader.fieldnames or []
            missing = [column for column in required_columns if column not in fields]
            if missing:
                raise LocalGtfsDataError(
                    f"GTFS file {filename} is missing required columns"
                )
            for row in reader:
                yield row
        except (UnicodeError, csv.Error) as error:
            raise LocalGtfsDataError(f"Cannot parse GTFS file: {filename}") from error


def _optional_integer(value: str | None, *, field: str, filename: str) -> int | None:
    if value is None or value == "":
        return None
    try:
        return int(value)
    except ValueError as error:
        raise LocalGtfsDataError(f"Invalid {field} in {filename}") from error


def _optional_text(value: str | None) -> str | None:
    return value if value else None


def _optional_coordinate(
    value: str | None, *, field: str, limit: float
) -> float | None:
    if value is None or value.strip() == "":
        return None
    try:
        coordinate = float(value)
    except ValueError as error:
        raise LocalGtfsDataError(f"Invalid {field} in stops.txt") from error
    if not -limit <= coordinate <= limit:
        raise LocalGtfsDataError(f"Invalid {field} in stops.txt")
    return coordinate


def _normalised_route_color(value: str | None) -> str | None:
    if value is None:
        return None
    text = value.strip().lstrip("#")
    if len(text) != 6 or any(char not in "0123456789abcdefABCDEF" for char in text):
        return None
    return f"#{text.upper()}"


def _require_stop_id(value: object, field: str) -> str:
    if not isinstance(value, str) or not value.strip():
        raise ValueError(f"{field} must be non-empty text")
    return value


def _stop_id_tuple(values: object, field: str) -> tuple[str, ...]:
    if isinstance(values, str) or not isinstance(values, Sequence):
        raise ValueError(f"{field} must be a sequence of stop ids")
    if not values:
        raise ValueError(f"{field} must not be empty")
    return tuple(
        dict.fromkeys(_require_stop_id(value, f"{field} entries") for value in values)
    )


def _disjoint_stop_id_sets(
    origin_stop_ids: object, destination_stop_ids: object
) -> tuple[tuple[str, ...], tuple[str, ...]]:
    origins = _stop_id_tuple(origin_stop_ids, "origin_stop_ids")
    destinations = _stop_id_tuple(destination_stop_ids, "destination_stop_ids")
    if not set(origins).isdisjoint(destinations):
        raise ValueError("origin_stop_ids and destination_stop_ids must not overlap")
    return origins, destinations


def _growing_spans(whole_seconds: int, least_seconds: int) -> Iterator[int]:
    """The lengths of the windows to search one after the other, the whole one last.

    Where a short window is much faster, it starts with an hour and adds one at a time,
    up to four. Those shorter than ``least_seconds`` cannot hold a journey, and for
    the last few minutes alone it is not worth stopping before the end.
    """
    for span_seconds in range(3600, EARLIEST_JOURNEY_MAX_HORIZON_SECONDS + 1, 3600):
        if least_seconds <= span_seconds <= whole_seconds - 3600:
            yield span_seconds
    yield whole_seconds


def _present_columns(
    stop_time_index: Mapping[str, _StopTimeColumns], stop_ids: Iterable[str]
) -> list[_StopTimeColumns]:
    return [
        columns
        for stop_id in stop_ids
        if (columns := stop_time_index.get(stop_id)) is not None
    ]


def _transfer_specificity(
    from_trip_id: str | None,
    to_trip_id: str | None,
    from_route_id: str | None,
    to_route_id: str | None,
) -> int:
    from_kind = 2 if from_trip_id else 1 if from_route_id else 0
    to_kind = 2 if to_trip_id else 1 if to_route_id else 0
    if from_kind == to_kind == 2:
        return 1
    if {from_kind, to_kind} == {1, 2}:
        return 2
    if 2 in (from_kind, to_kind):
        return 3
    if from_kind == to_kind == 1:
        return 4
    if 1 in (from_kind, to_kind):
        return 5
    return 6


_GENERAL_TRANSFER = _transfer_specificity(None, None, None, None)


def _general_rule(rules: tuple[_TransferRule, ...]) -> _TransferRule | None:
    return next((rule for rule in rules if rule.specificity == _GENERAL_TRANSFER), None)


def _general_transfer_seconds(
    rules: tuple[_TransferRule, ...], pathway: _PathwayPath | None
) -> int | None:
    """The time to change with no trip on either side, None where that is not allowed.

    Only the rules for everyone apply then.
    """
    rule = _general_rule(rules)
    transfer_type = rule.transfer_type if rule is not None else None
    if transfer_type in (3, 4, 5) or (pathway is None and transfer_type in (None, 0)):
        return None
    return max(
        (rule.min_transfer_time_seconds or 0) if rule is not None else 0,
        pathway.traversal_seconds if pathway is not None else 0,
    )


def _seconds_for_everyone(
    rules: tuple[_TransferRule, ...],
    pathway: _PathwayPath | None,
    estimated_seconds: int | None,
) -> int | None:
    """The time to change, whatever the trips; None where they matter or nobody may change."""
    if not rules and pathway is None:
        return estimated_seconds
    if len(rules) > 1 or any(rule.specificity != _GENERAL_TRANSFER for rule in rules):
        return None
    return _general_transfer_seconds(rules, pathway)


def _estimate_without_a_trip(
    rules: tuple[_TransferRule, ...], estimated_seconds: int | None
) -> int | None:
    """The time to use where _general_transfer_seconds has none, None without an estimate.

    The lines are not known, so it is never shorter than a rule for some of them, and
    there is none where any of them, or everyone, may not change.
    """
    if estimated_seconds is None or any(rule.transfer_type not in (1, 2) for rule in rules):
        return None
    return max([estimated_seconds, *(rule.min_transfer_time_seconds or 0 for rule in rules)])


class _NoShape(Exception):
    """A shape without points; raised so that the cache does not keep the failure."""


class LocalGtfsSchedulePlanner:
    """Find schedule-only departures and journeys from selected platforms.

    Transfers require a matching GTFS rule, a timed station pathway or, only in
    searches ``with_estimates``, an estimated time of set_estimated_transfers where
    the timetable has neither. The prototype does not infer street walking or normal
    operation and is not a passenger-facing production API.
    """

    def __init__(self, gtfs_directory: Path) -> None:
        self._directory = Path(gtfs_directory)
        self._route_details: dict[str, RouteDetails] = {}
        self._routes = self._load_routes()
        self._stops = self._load_stops()
        self._stops_by_index = tuple(self._stops.values())
        self._stop_index_by_id = {
            stop.stop_id: index for index, stop in enumerate(self._stops_by_index)
        }
        self._station_platforms_by_id: dict[str, list[str]] = defaultdict(list)
        for stop in self._stops.values():
            if stop.parent_station and stop.location_type == 0:
                self._station_platforms_by_id[stop.parent_station].append(stop.stop_id)
        self._calendar = self._load_calendar()
        self._exceptions = self._load_calendar_exceptions()
        self._trips = self._load_trips()
        self._validate_trip_services()
        self._trips_by_index = tuple(self._trips.values())
        self._trip_index_by_id = {
            trip.trip_id: index for index, trip in enumerate(self._trips_by_index)
        }
        self._stop_headsign_texts: list[str | None] = [None]
        self._stop_headsign_index_by_text: dict[str, int] = {}
        self._frequency_service_present: bool | None = None
        self._stop_time_index: dict[str, _StopTimeColumns] | None = None
        self._trip_time_index: _TripTimeColumns | None = None
        self._least_seconds_into: tuple[tuple[tuple[int, int], ...], ...] = ()
        self._estimates: _Estimates | None = None
        self._transfer_rules_by_pair = self._load_transfers()
        transfer_rules_by_from: dict[
            str, list[tuple[str, tuple[_TransferRule, ...]]]
        ] = defaultdict(list)
        for (from_stop_id, to_stop_id), rules in self._transfer_rules_by_pair.items():
            transfer_rules_by_from[from_stop_id].append((to_stop_id, rules))
        self._transfer_rules_by_from = {
            from_stop_id: tuple(sorted(edges, key=lambda edge: edge[0]))
            for from_stop_id, edges in transfer_rules_by_from.items()
        }
        self._pathways_by_from = self._load_pathways()
        self._pathway_transfer_cache: dict[str, dict[str, _PathwayPath]] = {}
        self._index_lock = threading.RLock()
        self._served_route_ids: dict[str, frozenset[str]] | None = None
        # One request searches the same day and destination several times.
        self._active_trips = lru_cache(maxsize=4)(self._load_active_trips)
        self._least_seconds_to = lru_cache(maxsize=4)(self._load_least_seconds_to)
        self._shapes = ShapeStore(self._directory / "shapes.txt")
        # Many journeys share a line and the stops of its trips.
        self._trip_stretches = lru_cache(maxsize=512)(self._load_trip_stretches)

    def warm_up(self) -> None:
        """Build the indexes now so the first query is not slow."""
        self._ensure_stop_time_index()
        self._shapes.warm_up()

    def set_estimated_transfers(self, seconds: Mapping[str, Mapping[str, int]]) -> None:
        """Replace the estimated times, by from_stop_id and then to_stop_id.

        Platforms without trips are left out. Set them before searching: the public
        methods read the estimates more than once, so one that is running may use the
        old ones and the new ones. Only a single ``_search`` keeps those it started with.
        """
        stop_time_index, _ = self._ensure_stop_time_index()
        known = {
            from_stop_id: {
                to_stop_id: estimated_seconds
                for to_stop_id, estimated_seconds in targets.items()
                if to_stop_id in stop_time_index
            }
            for from_stop_id, targets in seconds.items()
            if from_stop_id in stop_time_index
        }
        changed: dict[int, dict[int, int]] = {}
        for from_stop_id, targets in known.items():
            from_stop_index = self._stop_index_by_id[from_stop_id]
            for to_stop_id, estimated_seconds in targets.items():
                to_stop_index = self._stop_index_by_id[to_stop_id]
                into = changed.get(to_stop_index)
                if into is None:
                    into = changed[to_stop_index] = dict(self._least_seconds_into[to_stop_index])
                into[from_stop_index] = min(
                    estimated_seconds, into.get(from_stop_index, estimated_seconds)
                )
        self._estimates = _Estimates(
            seconds=known,
            least_seconds_into=tuple(
                tuple(changed[stop_index].items()) if stop_index in changed else into
                for stop_index, into in enumerate(self._least_seconds_into)
            ),
        )

    def estimated_transfer_seconds(self, from_stop_id: str, to_stop_id: str) -> int | None:
        estimates = self._estimates
        if estimates is None:
            return None
        return estimates.seconds.get(from_stop_id, {}).get(to_stop_id)

    def route_details(self, route_id: str) -> RouteDetails:
        details = self._route_details.get(route_id)
        if details is None:
            raise ValueError(f"Unknown GTFS route_id: {route_id}")
        return details

    def route_ids(self) -> tuple[str, ...]:
        return tuple(self._routes)

    def stop_records(self) -> tuple[StopRecord, ...]:
        return tuple(
            StopRecord(
                stop_id=stop.stop_id,
                name=stop.name,
                location_type=stop.location_type,
                parent_station=stop.parent_station,
                lat=stop.lat,
                lon=stop.lon,
            )
            for stop in self._stops_by_index
        )

    def served_route_ids_by_stop(self) -> Mapping[str, frozenset[str]]:
        """Route ids with at least one boardable or alightable event per stop."""
        served = self._served_route_ids
        if served is not None:
            return served
        _, trip_events = self._ensure_stop_time_index()
        with self._index_lock:
            if self._served_route_ids is None:
                collected: dict[str, set[str]] = defaultdict(set)
                offsets = trip_events.trip_offsets
                for trip_index, trip in enumerate(self._trips_by_index):
                    for event in range(offsets[trip_index], offsets[trip_index + 1]):
                        if (
                            trip_events.pickup_types[event] == 0
                            or trip_events.drop_off_types[event] == 0
                        ):
                            stop = self._stops_by_index[trip_events.stop_indexes[event]]
                            collected[stop.stop_id].add(trip.route_id)
                self._served_route_ids = {
                    stop_id: frozenset(route_ids)
                    for stop_id, route_ids in collected.items()
                }
            return self._served_route_ids

    def _ensure_stop_time_index(
        self,
    ) -> tuple[dict[str, _StopTimeColumns], _TripTimeColumns]:
        stop_index = self._stop_time_index
        trip_events = self._trip_time_index
        if stop_index is not None and trip_events is not None:
            return stop_index, trip_events
        with self._index_lock:
            if self._stop_time_index is None:
                self._stop_time_index = self._load_stop_time_index()
            if self._trip_time_index is None:
                raise LocalGtfsDataError("The local stop-time index was not initialized")
            return self._stop_time_index, self._trip_time_index

    def scheduled_path(
        self,
        *,
        trip_id: str,
        from_stop_id: str,
        to_stop_id: str,
        departure_time: str,
    ) -> tuple[ScheduledPathStop, ...]:
        """List the scheduled stops a trip passes between boarding and alighting.

        The boarding event is the one at `from_stop_id` whose formatted
        departure equals `departure_time`; the path ends at the first later
        event at `to_stop_id`. Both endpoints are included.
        """
        _, board_event, alight_event = self._ride_events(
            trip_id=trip_id,
            from_stop_id=from_stop_id,
            to_stop_id=to_stop_id,
            departure_time=departure_time,
        )
        _, trip_events = self._ensure_stop_time_index()
        path: list[ScheduledPathStop] = []
        for event in range(board_event, alight_event + 1):
            stop = self._stops_by_index[trip_events.stop_indexes[event]]
            path.append(
                ScheduledPathStop(
                    stop_id=stop.stop_id,
                    stop_name=stop.name,
                    lat=stop.lat,
                    lon=stop.lon,
                    arrival_time=_format_gtfs_time(trip_events.arrival_seconds[event]),
                    departure_time=_format_gtfs_time(trip_events.departure_seconds[event]),
                )
            )
        return tuple(path)

    def ride_shape(
        self,
        *,
        trip_id: str,
        from_stop_id: str,
        to_stop_id: str,
        departure_time: str,
    ) -> tuple[Point, ...] | None:
        """The track of the ride that `scheduled_path` lists, or None without one."""
        trip_index, board_event, alight_event = self._ride_events(
            trip_id=trip_id,
            from_stop_id=from_stop_id,
            to_stop_id=to_stop_id,
            departure_time=departure_time,
        )
        shape_id = self._trips_by_index[trip_index].shape_id
        if shape_id is None:
            return None
        _, trip_events = self._ensure_stop_time_index()
        start = trip_events.trip_offsets[trip_index]
        end = trip_events.trip_offsets[trip_index + 1]
        # All stops of the trip: the ones before the ride tell the passes of a loop apart.
        stop_indexes = tuple(trip_events.stop_indexes[start:end])
        try:
            stretches = self._trip_stretches(shape_id, stop_indexes)
        except _NoShape:
            return None
        return join_stretches(
            stretches,
            self._stop_points(stop_indexes),
            board_event - start,
            alight_event - start,
        )

    def _load_trip_stretches(
        self, shape_id: str, stop_indexes: tuple[int, ...]
    ) -> tuple[Stretch, ...]:
        shape = self._shapes.points(shape_id)
        if shape is None:
            raise _NoShape
        return trip_stretches(shape, self._stop_points(stop_indexes))

    def _stop_points(self, stop_indexes: tuple[int, ...]) -> list[Point | None]:
        stops = (self._stops_by_index[index] for index in stop_indexes)
        return [
            None if stop.lat is None or stop.lon is None else (stop.lat, stop.lon)
            for stop in stops
        ]

    def _ride_events(
        self,
        *,
        trip_id: str,
        from_stop_id: str,
        to_stop_id: str,
        departure_time: str,
    ) -> tuple[int, int, int]:
        """The trip index and the boarding and alighting events of a ride."""
        for name, value in (
            ("trip_id", trip_id),
            ("from_stop_id", from_stop_id),
            ("to_stop_id", to_stop_id),
            ("departure_time", departure_time),
        ):
            if not isinstance(value, str) or not value.strip():
                raise ValueError(f"{name} must be non-empty text")
        trip_index = self._trip_index_by_id.get(trip_id)
        if trip_index is None:
            raise ValueError(f"Unknown GTFS trip_id: {trip_id}")
        from_index = self._stop_index_by_id.get(from_stop_id)
        if from_index is None:
            raise ValueError(f"Unknown GTFS stop_id: {from_stop_id}")
        to_index = self._stop_index_by_id.get(to_stop_id)
        if to_index is None:
            raise ValueError(f"Unknown GTFS stop_id: {to_stop_id}")

        _, trip_events = self._ensure_stop_time_index()
        start = trip_events.trip_offsets[trip_index]
        end = trip_events.trip_offsets[trip_index + 1]
        stop_indexes = trip_events.stop_indexes
        board_event = next(
            (
                event
                for event in range(start, end)
                if stop_indexes[event] == from_index
                and _format_gtfs_time(trip_events.departure_seconds[event]) == departure_time
            ),
            None,
        )
        if board_event is None:
            raise ValueError("No scheduled boarding matches the trip, stop and departure time")
        alight_event = next(
            (event for event in range(board_event + 1, end) if stop_indexes[event] == to_index),
            None,
        )
        if alight_event is None:
            raise ValueError("The trip does not reach to_stop_id after boarding")
        return trip_index, board_event, alight_event


    def find_next_scheduled_departures(
        self,
        *,
        stop_id: str,
        service_date: date,
        departure_after: str,
        limit: int = 10,
    ) -> tuple[ScheduledDeparture, ...]:
        """List scheduled platform departures, preserving pickup arrangements.

        Results are static GTFS, not live predictions. `pickup_type` 2/3 is
        retained so callers can show booking/driver-coordination requirements;
        `pickup_type` 1 is excluded because boarding is unavailable.
        """
        if not isinstance(stop_id, str) or not stop_id.strip():
            raise ValueError("stop_id must be non-empty text")
        if type(service_date) is not date:
            raise ValueError("service_date must be a date, not a datetime")
        if type(limit) is not int or not 1 <= limit <= MAX_DEPARTURE_RESULTS:
            raise ValueError(f"limit must be between 1 and {MAX_DEPARTURE_RESULTS}")
        departure_after_seconds = parse_gtfs_time(departure_after)
        self._boardable_stop(stop_id)
        if self._has_frequency_rows():
            raise UnsupportedFrequencyService(
                "The local departure board does not expand frequencies.txt service"
            )

        active_trip_indexes = self._active_trips(service_date)
        if not active_trip_indexes:
            return ()
        stop_time_index, _ = self._ensure_stop_time_index()
        events = stop_time_index.get(stop_id)
        if events is None:
            return ()

        first_ordered_position = bisect_left(
            events.departure_order,
            departure_after_seconds,
            key=events.departure_seconds.__getitem__,
        )
        departures: list[ScheduledDeparture] = []
        for ordered_position in range(first_ordered_position, len(events.departure_order)):
            row_index = events.departure_order[ordered_position]
            trip_index = events.trip_indexes[row_index]
            pickup_type = events.pickup_types[row_index]
            if trip_index not in active_trip_indexes or pickup_type == 1:
                continue
            departures.append(
                self._scheduled_departure(
                    events, row_index, service_date, departure_after_seconds
                )
            )
            if len(departures) == limit:
                break
        return tuple(departures)

    def departures_between(
        self,
        *,
        stop_ids: Sequence[str],
        service_date: date,
        from_time: str,
        until_time: str,
    ) -> tuple[ScheduledDeparture, ...]:
        """All departures of one station's platforms in the window, both ends included.

        They come by departure. Only what the journey search would board counts:
        `pickup_type` 0, and never the last call of a trip. Nor is there one for a
        trip that only goes on to these platforms: for the passenger it ends here.
        """
        stop_ids = _stop_id_tuple(stop_ids, "stop_ids")
        if type(service_date) is not date:
            raise ValueError("service_date must be a date, not a datetime")
        from_seconds = parse_gtfs_time(from_time)
        until_seconds = parse_gtfs_time(until_time)
        for stop_id in stop_ids:
            self._boardable_stop(stop_id)
        if self._has_frequency_rows():
            raise UnsupportedFrequencyService(
                "The local departure board does not expand frequencies.txt service"
            )

        active_trip_indexes = self._active_trips(service_date)
        if not active_trip_indexes:
            return ()
        stop_time_index, trip_events = self._ensure_stop_time_index()
        station_stop_indexes = {self._stop_index_by_id[stop_id] for stop_id in stop_ids}
        found: list[tuple[int, ScheduledDeparture]] = []
        for events in _present_columns(stop_time_index, stop_ids):
            # A trip may call here twice at the same time.
            seen: set[tuple[int, int]] = set()
            first_ordered_position = bisect_left(
                events.departure_order,
                from_seconds,
                key=events.departure_seconds.__getitem__,
            )
            for ordered_position in range(first_ordered_position, len(events.departure_order)):
                row_index = events.departure_order[ordered_position]
                departure_seconds = events.departure_seconds[row_index]
                if departure_seconds > until_seconds:
                    break
                trip_index = events.trip_indexes[row_index]
                if trip_index not in active_trip_indexes or events.pickup_types[row_index] != 0:
                    continue
                later_events = range(
                    events.event_indexes[row_index] + 1, trip_events.trip_offsets[trip_index + 1]
                )
                if (
                    # True for the last call of a trip too: it has no later one.
                    all(
                        trip_events.stop_indexes[event] in station_stop_indexes
                        for event in later_events
                    )
                    or trip_events.arrival_seconds[later_events[0]] < departure_seconds
                    or (trip_index, departure_seconds) in seen
                ):
                    continue
                seen.add((trip_index, departure_seconds))
                found.append(
                    (
                        departure_seconds,
                        self._scheduled_departure(events, row_index, service_date, from_seconds),
                    )
                )
        found.sort(key=lambda timed: timed[0])
        return tuple(departure for _, departure in found)

    def _scheduled_departure(
        self,
        events: _StopTimeColumns,
        row_index: int,
        service_date: date,
        wanted_seconds: int,
    ) -> ScheduledDeparture:
        _, trip_events = self._ensure_stop_time_index()
        event_index = events.event_indexes[row_index]
        stop = self._stops_by_index[trip_events.stop_indexes[event_index]]
        trip = self._trips_by_index[events.trip_indexes[row_index]]
        stop_headsign = self._stop_headsign_texts[trip_events.stop_headsign_indexes[event_index]]
        departure_seconds = events.departure_seconds[row_index]
        return ScheduledDeparture(
            stop_id=stop.stop_id,
            stop_name=stop.name,
            trip_id=trip.trip_id,
            route_id=trip.route_id,
            route_short_name=self._routes[trip.route_id],
            trip_headsign=stop_headsign or trip.headsign,
            direction_id=trip.direction_id,
            service_date=service_date,
            departure_time=_format_gtfs_time(departure_seconds),
            stop_sequence=events.sequences[row_index],
            pickup_type=events.pickup_types[row_index],
            scheduled_wait_seconds=departure_seconds - wanted_seconds,
        )

    def find_direct_journeys(
        self,
        *,
        origin_stop_id: str,
        destination_stop_id: str,
        service_date: date,
        departure_after: str,
        limit: int = 5,
    ) -> tuple[DirectScheduledJourney, ...]:
        """Return ordered static journeys for regular, boardable pickup only.

        The journey searches accept GTFS `pickup_type` 0. Types 2/3 need
        booking or driver coordination and are not surfaced as itineraries;
        type 1 does not allow boarding.
        """
        _require_stop_id(origin_stop_id, "origin_stop_id")
        _require_stop_id(destination_stop_id, "destination_stop_id")
        return self._direct_journeys_between(
            (origin_stop_id,),
            (destination_stop_id,),
            service_date=service_date,
            departure_after=departure_after,
            limit=limit,
        )

    def find_direct_journeys_between(
        self,
        *,
        origin_stop_ids: Sequence[str],
        destination_stop_ids: Sequence[str],
        service_date: date,
        departure_after: str,
        arrive_by: str | None = None,
        limit: int = 5,
        latest_first: bool = False,
        without_route_ids: frozenset[str] = frozenset(),
    ) -> tuple[DirectScheduledJourney, ...]:
        """Direct journeys from any origin platform to any destination platform.

        One entry per trip (its best boarding/alighting pair), ordered by
        departure. Sets must be non-empty, disjoint boardable platforms.
        An arrival at ``arrive_by`` itself still counts. ``latest_first`` gives
        the last ``limit`` departures in place of the first, the latest first.
        """
        origins, destinations = _disjoint_stop_id_sets(
            origin_stop_ids, destination_stop_ids
        )
        return self._direct_journeys_between(
            origins,
            destinations,
            service_date=service_date,
            departure_after=departure_after,
            arrive_by=arrive_by,
            limit=limit,
            latest_first=latest_first,
            without_route_ids=without_route_ids,
        )

    def _direct_journeys_between(
        self,
        origin_stop_ids: tuple[str, ...],
        destination_stop_ids: tuple[str, ...],
        *,
        service_date: date,
        departure_after: str,
        arrive_by: str | None = None,
        limit: int,
        latest_first: bool = False,
        without_route_ids: frozenset[str] = frozenset(),
    ) -> tuple[DirectScheduledJourney, ...]:
        if type(service_date) is not date:
            raise ValueError("service_date must be a date, not a datetime")
        if type(limit) is not int or not 1 <= limit <= MAX_JOURNEY_RESULTS:
            raise ValueError(f"limit must be between 1 and {MAX_JOURNEY_RESULTS}")
        departure_after_seconds = parse_gtfs_time(departure_after)
        arrive_by_seconds = parse_gtfs_time(arrive_by) if arrive_by is not None else None
        for stop_id in origin_stop_ids + destination_stop_ids:
            self._boardable_stop(stop_id)
        if self._has_frequency_rows():
            raise UnsupportedFrequencyService(
                "The local direct-journey search does not expand frequencies.txt service"
            )
        # Only the single-stop entry point can reach this with shared stops.
        if not set(origin_stop_ids).isdisjoint(destination_stop_ids):
            return ()

        active_trip_indexes = self._active_trips_without(service_date, without_route_ids)
        if not active_trip_indexes:
            return ()

        stop_time_index, trip_events = self._ensure_stop_time_index()
        origin_columns = _present_columns(stop_time_index, origin_stop_ids)
        destination_columns = _present_columns(stop_time_index, destination_stop_ids)
        if not origin_columns or not destination_columns:
            return ()

        destination_by_trip: dict[int, list[tuple[int, int, int, int]]] = defaultdict(list)
        for destination_events in destination_columns:
            for index, trip_index in enumerate(destination_events.trip_indexes):
                if trip_index in active_trip_indexes and (
                    arrive_by_seconds is None
                    or destination_events.arrival_seconds[index] <= arrive_by_seconds
                ):
                    destination_by_trip[trip_index].append(
                        (
                            destination_events.sequences[index],
                            destination_events.arrival_seconds[index],
                            destination_events.drop_off_types[index],
                            destination_events.event_indexes[index],
                        )
                    )
        for events in destination_by_trip.values():
            events.sort(key=lambda event: event[0])

        origin_by_trip: dict[int, list[tuple[int, int, int]]] = defaultdict(list)
        for origin_events in origin_columns:
            for index, trip_index in enumerate(origin_events.trip_indexes):
                departure_seconds = origin_events.departure_seconds[index]
                if (
                    trip_index in active_trip_indexes
                    and departure_seconds >= departure_after_seconds
                    and origin_events.pickup_types[index] == 0
                ):
                    origin_by_trip[trip_index].append(
                        (
                            origin_events.sequences[index],
                            departure_seconds,
                            origin_events.event_indexes[index],
                        )
                    )

        journeys: list[DirectScheduledJourney] = []
        for trip_index, origin_events_for_trip in origin_by_trip.items():
            best_journey: tuple[int, int, int, int, int, int] | None = None
            best_order: tuple[int, ...] = ()
            for origin_sequence, departure_seconds, origin_event_index in origin_events_for_trip:
                for (
                    destination_sequence,
                    arrival_seconds,
                    drop_off_type,
                    destination_event_index,
                ) in destination_by_trip.get(trip_index, ()):
                    if (
                        destination_sequence <= origin_sequence
                        or arrival_seconds < departure_seconds
                        or drop_off_type != 0
                    ):
                        continue
                    candidate = (
                        arrival_seconds,
                        departure_seconds,
                        destination_sequence,
                        origin_sequence,
                        origin_event_index,
                        destination_event_index,
                    )
                    # A trip that calls here twice counts from its last call.
                    order = (-departure_seconds, *candidate) if latest_first else candidate
                    if best_journey is None or order < best_order:
                        best_journey, best_order = candidate, order
            if best_journey is None:
                continue
            (
                arrival_seconds,
                departure_seconds,
                _,
                _,
                origin_event_index,
                destination_event_index,
            ) = best_journey
            origin = self._stops_by_index[trip_events.stop_indexes[origin_event_index]]
            destination = self._stops_by_index[
                trip_events.stop_indexes[destination_event_index]
            ]
            trip = self._trips_by_index[trip_index]
            headsign_index = trip_events.stop_headsign_indexes[origin_event_index]
            stop_headsign = self._stop_headsign_texts[headsign_index]
            journeys.append(
                DirectScheduledJourney(
                    origin_stop_id=origin.stop_id,
                    origin_stop_name=origin.name,
                    destination_stop_id=destination.stop_id,
                    destination_stop_name=destination.name,
                    trip_id=trip.trip_id,
                    route_id=trip.route_id,
                    route_short_name=self._routes[trip.route_id],
                    trip_headsign=stop_headsign or trip.headsign,
                    direction_id=trip.direction_id,
                    service_date=service_date,
                    departure_time=_format_gtfs_time(departure_seconds),
                    arrival_time=_format_gtfs_time(arrival_seconds),
                    duration_seconds=arrival_seconds - departure_seconds,
                )
            )

        return tuple(
            sorted(
                journeys,
                key=lambda journey: (
                    parse_gtfs_time(journey.departure_time) * (-1 if latest_first else 1),
                    parse_gtfs_time(journey.arrival_time),
                    journey.route_id,
                    journey.trip_id,
                ),
            )[:limit]
        )

    def find_earliest_journey(
        self,
        *,
        origin_stop_id: str,
        destination_stop_id: str,
        service_date: date,
        departure_after: str,
    ) -> ScheduledJourney | None:
        """Find a schedule-only route, considering only regular pickup_type 0.

        Returns None when no journey arrives within
        EARLIEST_JOURNEY_MAX_HORIZON_SECONDS of departure_after.
        """
        _require_stop_id(origin_stop_id, "origin_stop_id")
        _require_stop_id(destination_stop_id, "destination_stop_id")
        journeys = self._next_journeys_between(
            (origin_stop_id,),
            (destination_stop_id,),
            service_date=service_date,
            departure_after=departure_after,
            limit=1,
        )
        return journeys[0] if journeys else None

    def find_earliest_journey_between(
        self,
        *,
        origin_stop_ids: Sequence[str],
        destination_stop_ids: Sequence[str],
        service_date: date,
        departure_after: str,
    ) -> ScheduledJourney | None:
        """Earliest-arrival route from any origin platform to any destination one.

        One label-setting pass seeds every origin platform; sets must be
        non-empty, disjoint boardable platforms. Returns None when no journey
        arrives within EARLIEST_JOURNEY_MAX_HORIZON_SECONDS of departure_after.
        """
        journeys = self.find_next_journeys_between(
            origin_stop_ids=origin_stop_ids,
            destination_stop_ids=destination_stop_ids,
            service_date=service_date,
            departure_after=departure_after,
            limit=1,
        )
        return journeys[0] if journeys else None

    def find_next_journeys_between(
        self,
        *,
        origin_stop_ids: Sequence[str],
        destination_stop_ids: Sequence[str],
        service_date: date,
        departure_after: str,
        arrive_by: str | None = None,
        limit: int,
        least_transfers: int = 0,
        most_transfers: int | None = None,
        without_route_ids: frozenset[str] = frozenset(),
        first_arrival: str | None = None,
        with_variants: bool = False,
        with_estimates: bool = False,
    ) -> tuple[ScheduledJourney, ...]:
        """The earliest-arrival route and the ones worth taking after it.

        Each next journey departs later and arrives later than the one before
        it. Of those that arrive at the same time it is the one with the fewest
        changes, and of these the last to leave. None is given that another one
        beats, even one not given: leaving no earlier, arriving no later and with
        no more changes. The first is find_earliest_journey_between's; the same
        arrival window applies to all, so there may be fewer than ``limit``.
        ``arrive_by``, itself included, takes the place of that window, and
        journeys with fewer than ``least_transfers`` are passed over. Those with
        more than ``most_transfers`` are not looked for. ``first_arrival``, when it
        is known that none arrives before it, only saves time.
        ``with_variants`` adds after each journey but the last of ``limit``, and does not
        count, those that arrive at the same time and leave later, with more changes.
        """
        if type(limit) is not int or limit < 1:
            raise ValueError("limit must be a positive integer")
        origins, destinations = _disjoint_stop_id_sets(
            origin_stop_ids, destination_stop_ids
        )
        journeys = self._next_journeys_between(
            origins,
            destinations,
            service_date=service_date,
            departure_after=departure_after,
            arrive_by=arrive_by,
            limit=limit,
            least_transfers=least_transfers,
            most_transfers=most_transfers,
            without_route_ids=without_route_ids,
            first_arrival=first_arrival,
            with_estimates=with_estimates,
        )
        if with_variants:
            return journeys
        return tuple(
            journey
            for index, journey in enumerate(journeys)
            if index == 0 or journey.arrival_time != journeys[index - 1].arrival_time
        )

    def _next_journeys_between(
        self,
        origin_stop_ids: tuple[str, ...],
        destination_stop_ids: tuple[str, ...],
        *,
        service_date: date,
        departure_after: str,
        arrive_by: str | None = None,
        limit: int,
        least_transfers: int = 0,
        most_transfers: int | None = None,
        without_route_ids: frozenset[str] = frozenset(),
        first_arrival: str | None = None,
        with_estimates: bool = False,
    ) -> tuple[ScheduledJourney, ...]:
        departure_after_seconds = parse_gtfs_time(departure_after)
        whole_seconds = (
            parse_gtfs_time(arrive_by) - departure_after_seconds
            if arrive_by is not None
            else EARLIEST_JOURNEY_MAX_HORIZON_SECONDS
        )
        # Several are found faster in one search, which ends with the last one.
        spans: Iterable[int] = (whole_seconds,)
        if limit == 1:
            least_seconds = self._least_seconds_between(
                origin_stop_ids, destination_stop_ids, with_estimates
            )
            if first_arrival is not None:
                least_seconds = max(
                    least_seconds, parse_gtfs_time(first_arrival) - departure_after_seconds
                )
            spans = _growing_spans(whole_seconds, least_seconds)
        journeys: tuple[ScheduledJourney, ...] = ()
        for span_seconds in spans:
            journeys = self._search(
                # In stop_id order so equal-cost ties do not depend on caller order.
                {stop_id: departure_after_seconds for stop_id in sorted(origin_stop_ids)},
                destination_stop_ids,
                service_date=service_date,
                arrive_by_seconds=departure_after_seconds + span_seconds,
                limit=limit,
                least_transfers=least_transfers,
                most_transfers=most_transfers,
                without_route_ids=without_route_ids,
                with_estimates=with_estimates,
            )
            if journeys:
                break
        return journeys

    def _least_seconds_between(
        self,
        origin_stop_ids: Sequence[str],
        destination_stop_ids: Sequence[str],
        with_estimates: bool,
    ) -> int:
        """No journey between these stops takes less, however good the connections."""
        self._ensure_stop_time_index()
        try:
            origins = [self._stop_index_by_id[stop_id] for stop_id in origin_stop_ids]
            destinations = frozenset(
                self._stop_index_by_id[stop_id] for stop_id in destination_stop_ids
            )
        except KeyError:
            # The search itself refuses an unknown stop.
            return 0
        least_seconds = self._least_seconds_to(
            destinations, self._estimates if with_estimates else None
        )
        return min(
            least_seconds.get(origin, EARLIEST_JOURNEY_MAX_HORIZON_SECONDS) for origin in origins
        )

    def find_latest_journeys_between(
        self,
        *,
        origin_stop_ids: Sequence[str],
        destination_stop_ids: Sequence[str],
        service_date: date,
        arrive_by: str,
        limit: int,
        depart_from: str | None = None,
        most_transfers: int | None = None,
        without_route_ids: frozenset[str] = frozenset(),
        last_departure: str | None = None,
        with_estimates: bool = False,
    ) -> tuple[ScheduledJourney, ...]:
        """Journeys that arrive by then, the latest departure first; each next one
        leaves and arrives earlier.

        An arrival at ``arrive_by`` itself still counts. None leaves before
        ``depart_from`` or more than EARLIEST_JOURNEY_MAX_HORIZON_SECONDS before
        ``arrive_by``. With fewer than ``limit``, these are all there are.
        ``last_departure``, when it is known that none leaves after it, only saves time.
        """
        if type(limit) is not int or limit < 1:
            raise ValueError("limit must be a positive integer")
        origins, destinations = _disjoint_stop_id_sets(origin_stop_ids, destination_stop_ids)
        arrive_by_seconds = parse_gtfs_time(arrive_by)
        earliest_start = max(
            0,
            arrive_by_seconds - EARLIEST_JOURNEY_MAX_HORIZON_SECONDS,
            parse_gtfs_time(depart_from) if depart_from is not None else 0,
        )
        latest: list[ScheduledJourney] = []
        whole_seconds = arrive_by_seconds - earliest_start
        least_seconds = self._least_seconds_between(origins, destinations, with_estimates)
        if last_departure is not None:
            least_seconds = max(
                least_seconds, arrive_by_seconds - parse_gtfs_time(last_departure)
            )
        # One search when depart_from is given.
        spans = (
            _growing_spans(whole_seconds, least_seconds)
            if depart_from is None
            else (whole_seconds,)
        )
        for span_seconds in spans:
            start = arrive_by_seconds - span_seconds
            journeys = self._search(
                {stop_id: start for stop_id in sorted(origins)},
                destinations,
                service_date=service_date,
                arrive_by_seconds=arrive_by_seconds,
                limit=None,
                most_transfers=most_transfers,
                without_route_ids=without_route_ids,
                with_estimates=with_estimates,
            )
            # They leave later and later, two of them perhaps with the same arrival.
            latest = []
            for journey in reversed(journeys):
                if not latest or parse_gtfs_time(journey.arrival_time) < parse_gtfs_time(
                    latest[-1].arrival_time
                ):
                    latest.append(journey)
            if len(latest) >= limit:
                break
        return tuple(latest[:limit])

    def find_journey_after_missed_connection(
        self,
        *,
        stop_id: str,
        missed_departure_time: str,
        destination_stop_ids: Sequence[str],
        service_date: date,
        most_legs: int,
        without_route_ids: frozenset[str] = frozenset(),
        with_estimates: bool = False,
    ) -> ScheduledJourney | None:
        """The earliest arrival for someone at a platform whose trip has just left.

        Leaving from another platform takes the time of its general transfer rule or
        pathway. Without either, ``with_estimates`` allows the estimated one. The next
        line is not known here: where the pair has rules for some lines only, the longest
        of the estimate and those rules counts, and there is no such change where one of
        them forbids it. The usual arrival window counts from the missed departure.
        """
        _require_stop_id(stop_id, "stop_id")
        destinations = _stop_id_tuple(destination_stop_ids, "destination_stop_ids")
        missed_seconds = parse_gtfs_time(missed_departure_time)
        # Times are shown in minutes: the next one leaves in a later minute.
        departures_from = {stop_id: (missed_seconds // 60 + 1) * 60}
        for to_stop_id, rules, pathway, estimated_seconds in self._transfer_options_from(
            stop_id, self._estimates if with_estimates else None
        ):
            if to_stop_id == stop_id or to_stop_id in destinations:
                continue
            seconds = _general_transfer_seconds(rules, pathway)
            if seconds is None:
                seconds = _estimate_without_a_trip(rules, estimated_seconds)
            if seconds is None:
                continue
            departures_from[to_stop_id] = max(departures_from[stop_id], missed_seconds + seconds)
        journeys = self._search(
            dict(sorted(departures_from.items())),
            destinations,
            service_date=service_date,
            arrive_by_seconds=missed_seconds + EARLIEST_JOURNEY_MAX_HORIZON_SECONDS,
            limit=1,
            most_transfers=most_legs - 1,
            without_route_ids=without_route_ids,
            with_estimates=with_estimates,
            # They are there already: leaving later is no advantage.
            prefer_later_departure=False,
        )
        return journeys[0] if journeys else None

    def find_other_ways_between(
        self,
        *,
        origin_stop_ids: Sequence[str],
        destination_stop_ids: Sequence[str],
        service_date: date,
        departure_after: str,
        window_end: str | None = None,
        arrive_by: str | None = None,
        best: ScheduledJourney,
        most_transfers: int | None = None,
        without_route_ids: frozenset[str] = frozenset(),
        with_estimates: bool = False,
    ) -> tuple[ScheduledJourney, ...]:
        """Journeys that do a part of ``best`` differently, by arrival.

        For each of its two longest rides, the earliest arrival without any line
        that covers the same two stations, unless it arrives much later than ``best`` or
        takes more than one ride more, or more than ``most_transfers`` changes. None
        arrives after ``window_end``, the usual window from ``departure_after`` when
        not given.

        With ``arrive_by``, given in place of ``window_end``, it is the latest departure
        that arrives by then, unless it leaves much earlier than ``best``, and the
        latest departure comes first.
        """
        origins, destinations = _disjoint_stop_id_sets(origin_stop_ids, destination_stop_ids)
        departure_after_seconds = parse_gtfs_time(departure_after)
        most_delay_seconds = max(_OTHER_WAY_LEAST_DELAY_SECONDS, best.duration_seconds // 2)
        if arrive_by is not None:
            departure_after_seconds = max(
                departure_after_seconds, parse_gtfs_time(best.departure_time) - most_delay_seconds
            )
            arrive_by_seconds = parse_gtfs_time(arrive_by)
        else:
            arrive_by_seconds = min(
                parse_gtfs_time(best.arrival_time) + most_delay_seconds,
                parse_gtfs_time(window_end)
                if window_end is not None
                else departure_after_seconds + EARLIEST_JOURNEY_MAX_HORIZON_SECONDS,
            )
        if most_transfers is None or most_transfers > len(best.legs):
            most_transfers = len(best.legs)
        ways: list[ScheduledJourney] = []
        longest = sorted(best.legs, key=lambda leg: leg.duration_seconds, reverse=True)[:2]
        for leg in longest:
            # Each one found leaves later than the one before it.
            for journey in self._search(
                {stop_id: departure_after_seconds for stop_id in sorted(origins)},
                destinations,
                service_date=service_date,
                arrive_by_seconds=arrive_by_seconds,
                limit=1 if arrive_by is None else None,
                most_transfers=most_transfers,
                without_route_ids=without_route_ids
                | self._route_ids_linking(leg.from_stop_id, leg.to_stop_id, service_date),
                with_estimates=with_estimates,
            )[-1:]:
                if journey not in ways:
                    ways.append(journey)
        if arrive_by is not None:
            ways.sort(
                key=lambda journey: (
                    -parse_gtfs_time(journey.departure_time),
                    parse_gtfs_time(journey.arrival_time),
                )
            )
        else:
            ways.sort(key=lambda journey: parse_gtfs_time(journey.arrival_time))
        return tuple(ways)

    def _route_ids_linking(
        self, from_stop_id: str, to_stop_id: str, service_date: date
    ) -> frozenset[str]:
        """Routes that call at the station of the first stop and later at that of the second."""
        stop_time_index, _ = self._ensure_stop_time_index()
        active_trip_indexes = self._active_trips(service_date)
        first_event_by_trip: dict[int, int] = {}
        for events in _present_columns(stop_time_index, self._station_stop_ids(from_stop_id)):
            for trip_index, event_index in zip(events.trip_indexes, events.event_indexes):
                if trip_index in active_trip_indexes:
                    first_event_by_trip[trip_index] = min(
                        event_index, first_event_by_trip.get(trip_index, event_index)
                    )
        return frozenset(
            self._trips_by_index[trip_index].route_id
            for events in _present_columns(stop_time_index, self._station_stop_ids(to_stop_id))
            for trip_index, event_index in zip(events.trip_indexes, events.event_indexes)
            if event_index > first_event_by_trip.get(trip_index, event_index)
        )

    def _station_stop_ids(self, stop_id: str) -> Sequence[str]:
        parent_station = self._stops[stop_id].parent_station
        return self._station_platforms_by_id[parent_station] if parent_station else (stop_id,)

    def _load_active_trips(self, service_date: date) -> frozenset[int]:
        active_services = self._active_service_ids(service_date)
        return frozenset(
            index
            for index, trip in enumerate(self._trips_by_index)
            if trip.service_id in active_services
        )

    def _active_trips_without(
        self, service_date: date, without_route_ids: frozenset[str]
    ) -> frozenset[int]:
        active_trip_indexes = self._active_trips(service_date)
        if not without_route_ids:
            return active_trip_indexes
        return frozenset(
            index
            for index in active_trip_indexes
            if self._trips_by_index[index].route_id not in without_route_ids
        )

    def _search(
        self,
        departures_from: Mapping[str, int],
        destination_stop_ids: tuple[str, ...],
        *,
        service_date: date,
        arrive_by_seconds: int,
        limit: int | None,
        without_route_ids: frozenset[str] = frozenset(),
        most_transfers: int | None = None,
        least_transfers: int = 0,
        prefer_later_departure: bool = True,
        with_estimates: bool = False,
    ) -> tuple[ScheduledJourney, ...]:
        """Journeys that board first at one of these stops, each from its own time on.

        They come by arrival, of the same arrival those with fewer changes first, and
        leave later and later. Without a ``limit``, that is all in time.

        A ``limit`` counts one for each arrival, the first: the next one leaves and
        arrives later than that. The others of its arrival come too, and may leave
        after the next one, which none of them beats. The search ends with the last
        one counted.
        """
        if type(service_date) is not date:
            raise ValueError("service_date must be a date, not a datetime")
        # For the earliest arrival alone, of two ways to the same train the one with fewer
        # changes is enough. It hides later departures, and what is too few changes.
        every_departure = limit != 1 or least_transfers > 0
        origin_stop_ids = tuple(departures_from)
        departure_after_seconds = min(departures_from.values())
        for stop_id in origin_stop_ids + destination_stop_ids:
            self._boardable_stop(stop_id)
        if self._has_frequency_rows():
            raise UnsupportedFrequencyService(
                "The local journey search does not expand frequencies.txt service"
            )
        # Only the single-stop entry point can reach this with shared stops.
        if not set(origin_stop_ids).isdisjoint(destination_stop_ids):
            return ()

        active_trip_indexes = self._active_trips_without(service_date, without_route_ids)
        if not active_trip_indexes:
            return ()

        stop_time_index, trip_events = self._ensure_stop_time_index()
        origin_columns = [
            (columns, first_departure_seconds)
            for stop_id, first_departure_seconds in departures_from.items()
            if (columns := stop_time_index.get(stop_id)) is not None
        ]
        if not origin_columns:
            return ()
        destination_stop_indexes = frozenset(
            self._stop_index_by_id[stop_id] for stop_id in destination_stop_ids
        )

        # Labels are popped by the arrival at the destination they could still
        # make at best. That is never later than the real one, so destinations
        # are popped in arrival order: the first is the earliest overall, and
        # going on finds the next ones.
        estimates = self._estimates if with_estimates else None
        least_seconds = self._least_seconds_to(destination_stop_indexes, estimates)
        horizon_seconds = arrive_by_seconds
        # Per stop, the (transfers, origin departure) of the labels that
        # already changed there.
        changed_at: dict[tuple[int, object], list[tuple[int, int]]] = {}
        changes_by_stop: dict[
            int,
            tuple[
                # The last one is the time for everyone.
                list[
                    tuple[
                        str, tuple[_TransferRule, ...], _PathwayPath | None, int | None, int | None
                    ]
                ],
                bool,
                bool,
            ],
        ] = {}
        # Per platform, who was there to board by a change that takes everyone the same
        # time: (ready from, transfers, origin departure).
        ready_at: dict[int, list[tuple[int, int, int]]] = {}
        lanes_by_stop: dict[int, tuple[list[tuple[int, int, int, int]], ...]] = {}
        found: list[ScheduledJourney] = []
        # Of the journey that the next one has to leave after, and the latest of its arrival.
        last_departure_seconds = -1
        latest_variant_seconds = -1
        last_arrival_seconds = -1
        # The (transfers, origin departure) of those that do not count.
        variants: list[tuple[int, int]] = []
        arrivals_found = 0
        labels: list[_SearchLabel] = []
        best_label_by_state: dict[tuple[int, int, int], int] = {}
        queue: list[tuple[int, int, int, int, int, int, int]] = []
        for origin_events, first_departure_seconds in origin_columns:
            first_origin_row = bisect_left(
                origin_events.departure_order,
                first_departure_seconds,
                key=origin_events.departure_seconds.__getitem__,
            )
            for ordered_position in range(
                first_origin_row, len(origin_events.departure_order)
            ):
                row_index = origin_events.departure_order[ordered_position]
                # Departure > horizon implies arrival > horizon.
                if origin_events.departure_seconds[row_index] > horizon_seconds:
                    break
                trip_index = origin_events.trip_indexes[row_index]
                event_index = origin_events.event_indexes[row_index]
                if (
                    trip_index not in active_trip_indexes
                    or origin_events.pickup_types[row_index] != 0
                ):
                    continue
                position = event_index - trip_events.trip_offsets[trip_index]
                next_position = position + 1
                if next_position >= (
                    trip_events.trip_offsets[trip_index + 1]
                    - trip_events.trip_offsets[trip_index]
                ):
                    continue
                next_event = event_index + 1
                departure_seconds = origin_events.departure_seconds[row_index]
                if trip_events.arrival_seconds[next_event] < departure_seconds:
                    continue
                self._enqueue_search_label(
                    _SearchLabel(
                        trip_index=trip_index,
                        position=next_position,
                        parent_label_id=None,
                        board_position=position,
                        transfer_from_parent=None,
                        transfer_count=0,
                        origin_departure_seconds=departure_seconds,
                    ),
                    labels,
                    best_label_by_state,
                    queue,
                    horizon_seconds,
                    least_seconds,
                    every_departure,
                    least_transfers,
                )

        while queue:
            *_, label_id = heappop(queue)
            label = labels[label_id]
            state = _label_state(label, every_departure)
            if best_label_by_state.get(state) != label_id:
                continue
            # What leaves no later than a journey found before arrives later too.
            if every_departure and label.origin_departure_seconds <= last_departure_seconds:
                continue
            # Nor is it any better than a variant with no more changes that leaves no earlier.
            if any(
                transfer_count <= label.transfer_count
                and origin_departure >= label.origin_departure_seconds
                for transfer_count, origin_departure in variants
            ):
                continue
            event_index = trip_events.trip_offsets[label.trip_index] + label.position
            current_arrival = trip_events.arrival_seconds[event_index]
            current_stop_index = trip_events.stop_indexes[event_index]
            current_stop = self._stops_by_index[current_stop_index]
            if (
                current_stop_index in destination_stop_indexes
                and trip_events.drop_off_types[event_index] == 0
            ):
                if label.transfer_count < least_transfers:
                    continue
                is_next_arrival = current_arrival > last_arrival_seconds
                # Leaving no later than the journey before it, this one
                # only arrives later or changes more: nobody would choose it.
                if label.origin_departure_seconds <= (
                    last_departure_seconds if is_next_arrival else latest_variant_seconds
                ):
                    continue
                found.append(
                    self._journey_from_search_labels(
                        label_id,
                        labels,
                        service_date,
                    )
                )
                arrivals_found += is_next_arrival
                if arrivals_found == limit:
                    break
                latest_variant_seconds = label.origin_departure_seconds
                last_arrival_seconds = current_arrival
                if is_next_arrival or limit is None:
                    last_departure_seconds = label.origin_departure_seconds
                else:
                    variants.append((label.transfer_count, label.origin_departure_seconds))
                continue

            next_position = label.position + 1
            if next_position < (
                trip_events.trip_offsets[label.trip_index + 1]
                - trip_events.trip_offsets[label.trip_index]
            ):
                next_event = event_index + 1
                current_departure = trip_events.departure_seconds[event_index]
                if trip_events.arrival_seconds[next_event] >= current_departure:
                    self._enqueue_search_label(
                        _SearchLabel(
                            trip_index=label.trip_index,
                            position=next_position,
                            parent_label_id=label_id,
                            board_position=label.board_position,
                            transfer_from_parent=None,
                            transfer_count=label.transfer_count,
                            origin_departure_seconds=label.origin_departure_seconds,
                        ),
                        labels,
                        best_label_by_state,
                        queue,
                        horizon_seconds,
                        least_seconds,
                        every_departure,
                        least_transfers,
                    )

            if (
                trip_events.drop_off_types[event_index] != 0
                or label.transfer_count == most_transfers
            ):
                continue
            current_trip = self._trips_by_index[label.trip_index]
            changes = changes_by_stop.get(current_stop_index)
            if changes is None:
                options = [
                    (*option, _seconds_for_everyone(*option[1:]))
                    for option in self._transfer_options_from(current_stop.stop_id, estimates)
                ]
                rules_here = [rule for _, rules, *_ in options for rule in rules]
                changes = (
                    options,
                    any(rule.from_trip_id for rule in rules_here),
                    any(rule.from_route_id for rule in rules_here),
                )
                changes_by_stop[current_stop_index] = changes
            transfer_options, by_trip, by_route = changes
            # Someone who got here no later, with no more changes and without
            # having left earlier, can catch all that this one can. Where rules
            # depend on the arriving trip or route, that holds only among
            # people arriving with the same one.
            arrived_with = (
                label.trip_index if by_trip else current_trip.route_id if by_route else None
            )
            earlier = changed_at.setdefault((current_stop_index, arrived_with), [])
            if any(
                transfer_count <= label.transfer_count
                and (
                    not prefer_later_departure
                    or origin_departure >= label.origin_departure_seconds
                )
                for transfer_count, origin_departure in earlier
            ):
                continue
            earlier.append((label.transfer_count, label.origin_departure_seconds))
            # By stop, the last departure of the trip that this one is in, and so cannot
            # change into. It matters while staying in it would be too few changes: then
            # this one does not hide those who change into it there.
            own_departures: dict[int, int] = {}
            if label.transfer_count < least_transfers:
                own_events = slice(event_index, trip_events.trip_offsets[label.trip_index + 1])
                own_departures = dict(
                    zip(
                        trip_events.stop_indexes[own_events],
                        trip_events.departure_seconds[own_events],
                    )
                )
            for to_stop_id, rules, pathway, estimated_seconds, seconds_for_everyone in (
                transfer_options
            ):
                target_events = stop_time_index.get(to_stop_id)
                if target_events is None:
                    continue
                to_stop_index = self._stop_index_by_id[to_stop_id]
                if seconds_for_everyone is not None:
                    # Whoever was ready there no later, with no more changes and without
                    # having left earlier, can board all that this one can. Of equally good
                    # ways the last to leave is given, also without prefer_later_departure.
                    ready_seconds = current_arrival + seconds_for_everyone
                    ready_before = ready_at.setdefault(to_stop_index, [])
                    if any(
                        ready_from <= ready_seconds
                        and transfer_count <= label.transfer_count
                        and origin_departure >= label.origin_departure_seconds
                        for ready_from, transfer_count, origin_departure in ready_before
                    ):
                        continue
                    if (
                        label.transfer_count + 1 >= least_transfers
                        and own_departures.get(to_stop_index, -1) < ready_seconds
                    ):
                        ready_before.append(
                            (
                                ready_seconds,
                                label.transfer_count,
                                label.origin_departure_seconds,
                            )
                        )
                lanes = lanes_by_stop.get(to_stop_index)
                if lanes is None:
                    lanes = self._boardable_lanes(
                        target_events,
                        trip_events,
                        active_trip_indexes,
                        departure_after_seconds,
                        horizon_seconds - least_seconds.get(to_stop_index, horizon_seconds),
                    )
                    lanes_by_stop[to_stop_index] = lanes
                pathway_seconds = pathway.traversal_seconds if pathway is not None else 0
                for lane in lanes:
                    # Trips with a transfer rule of their own are alone in
                    # their lane, so one rule holds for the whole lane.
                    transfer_rule = self._select_transfer_rule(
                        rules,
                        current_trip,
                        self._trips_by_index[lane[0][2]],
                    ) if rules else None
                    # An estimate counts only where the timetable says nothing.
                    is_official = transfer_rule is not None or pathway is not None
                    if not is_official and estimated_seconds is None:
                        continue
                    if transfer_rule is not None and transfer_rule.transfer_type in (3, 4, 5):
                        continue
                    if (
                        transfer_rule is not None
                        and transfer_rule.transfer_type == 0
                        and pathway is None
                    ):
                        continue
                    rule_minimum = (
                        transfer_rule.min_transfer_time_seconds or 0
                        if transfer_rule is not None
                        else 0
                    )
                    # The transfer minimum covers the connection as a whole;
                    # do not add the same in-station traversal a second time.
                    minimum_seconds = (
                        max(rule_minimum, pathway_seconds) if is_official else estimated_seconds
                    )
                    # Only the first trip to catch: later ones of the lane get
                    # nowhere sooner.
                    first = bisect_left(lane, (current_arrival + minimum_seconds,))
                    if first < len(lane) and lane[first][2] == label.trip_index:
                        first += 1
                    if first == len(lane):
                        continue
                    _, _, next_trip_index, board_position = lane[first]
                    self._enqueue_search_label(
                        _SearchLabel(
                            trip_index=next_trip_index,
                            position=board_position + 1,
                            parent_label_id=label_id,
                            board_position=board_position,
                            transfer_from_parent=_TransferInfo(
                                transfer_rule,
                                pathway,
                                None if is_official else estimated_seconds,
                            ),
                            transfer_count=label.transfer_count + 1,
                            origin_departure_seconds=label.origin_departure_seconds,
                        ),
                        labels,
                        best_label_by_state,
                        queue,
                        horizon_seconds,
                        least_seconds,
                        every_departure,
                        least_transfers,
                    )
        return tuple(found)

    def _boardable_lanes(
        self,
        stop_events: _StopTimeColumns,
        trip_events: _TripTimeColumns,
        active_trip_indexes: frozenset[int],
        departure_after_seconds: int,
        departure_until_seconds: int,
    ) -> tuple[list[tuple[int, int, int, int]], ...]:
        """The stop's departures in the window as (departure, rank, trip, position).

        One list per lane and position in the trip, which may call here twice.
        """
        lanes: dict[tuple[int, int], list[tuple[int, int, int, int]]] = defaultdict(list)
        first_departure = bisect_left(
            stop_events.departure_order,
            departure_after_seconds,
            key=stop_events.departure_seconds.__getitem__,
        )
        for ordered_position in range(first_departure, len(stop_events.departure_order)):
            row_index = stop_events.departure_order[ordered_position]
            departure_seconds = stop_events.departure_seconds[row_index]
            if departure_seconds > departure_until_seconds:
                break
            trip_index = stop_events.trip_indexes[row_index]
            if trip_index not in active_trip_indexes or stop_events.pickup_types[row_index] != 0:
                continue
            next_event = stop_events.event_indexes[row_index] + 1
            if (
                next_event >= trip_events.trip_offsets[trip_index + 1]
                or trip_events.arrival_seconds[next_event] < departure_seconds
            ):
                continue
            position = next_event - 1 - trip_events.trip_offsets[trip_index]
            lanes[trip_events.lanes[trip_index], position].append(
                (departure_seconds, trip_events.lane_ranks[trip_index], trip_index, position)
            )
        for lane in lanes.values():
            lane.sort()
        return tuple(lanes.values())

    def _enqueue_search_label(
        self,
        label: _SearchLabel,
        labels: list[_SearchLabel],
        best_label_by_state: dict[tuple[int, int, int], int],
        queue: list[tuple[int, int, int, int, int, int, int]],
        horizon_seconds: int,
        least_seconds: Mapping[int, int],
        every_departure: bool,
        least_transfers: int,
    ) -> None:
        """Queue a label unless it cannot reach a destination by the horizon."""
        trip_events = self._trip_time_index
        if trip_events is None:
            raise LocalGtfsDataError("The local stop-time index was not initialized")
        event_index = trip_events.trip_offsets[label.trip_index] + label.position
        arrival_seconds = trip_events.arrival_seconds[event_index]
        seconds_left = least_seconds.get(trip_events.stop_indexes[event_index])
        if seconds_left is None or arrival_seconds + seconds_left > horizon_seconds:
            return
        state = _label_state(label, every_departure)
        if every_departure:
            # Too few changes are no way at all, so they hide nothing.
            for fewer_transfers in range(least_transfers, label.transfer_count):
                better_id = best_label_by_state.get((*state[:2], fewer_transfers))
                if (
                    better_id is not None
                    and labels[better_id].origin_departure_seconds
                    >= label.origin_departure_seconds
                ):
                    return
        existing_id = best_label_by_state.get(state)
        candidate_cost = (label.transfer_count, -label.origin_departure_seconds)
        if existing_id is not None:
            existing = labels[existing_id]
            existing_cost = (
                existing.transfer_count,
                -existing.origin_departure_seconds,
            )
            if candidate_cost >= existing_cost:
                return
        label_id = len(labels)
        labels.append(label)
        best_label_by_state[state] = label_id
        heappush(
            queue,
            (
                arrival_seconds + seconds_left,
                arrival_seconds,
                label.transfer_count,
                -label.origin_departure_seconds,
                label.trip_index,
                label.position,
                label_id,
            ),
        )

    def _select_transfer_rule(
        self,
        rules: tuple[_TransferRule, ...],
        from_trip: _Trip,
        to_trip: _Trip,
    ) -> _TransferRule | None:
        applicable = [
            rule
            for rule in rules
            if (rule.from_trip_id is None or rule.from_trip_id == from_trip.trip_id)
            and (rule.to_trip_id is None or rule.to_trip_id == to_trip.trip_id)
            and (rule.from_route_id is None or rule.from_route_id == from_trip.route_id)
            and (rule.to_route_id is None or rule.to_route_id == to_trip.route_id)
        ]
        if not applicable:
            return None
        best_specificity = min(rule.specificity for rule in applicable)
        best_rules = [
            rule for rule in applicable if rule.specificity == best_specificity
        ]
        if len(best_rules) != 1:
            raise LocalGtfsDataError("Ambiguous highest-specificity transfer rules")
        return best_rules[0]

    def _journey_from_search_labels(
        self,
        final_label_id: int,
        labels: list[_SearchLabel],
        service_date: date,
    ) -> ScheduledJourney:
        label_chain = []
        label_id: int | None = final_label_id
        while label_id is not None:
            label = labels[label_id]
            label_chain.append(label)
            label_id = label.parent_label_id
        label_chain.reverse()

        trip_events = self._trip_time_index
        if trip_events is None:
            raise LocalGtfsDataError("The local stop-time index was not initialized")
        legs: list[ScheduledLeg] = []
        transfers: list[ScheduledTransfer] = []
        current_trip_index = label_chain[0].trip_index
        current_board_position = label_chain[0].board_position
        current_end_position = label_chain[0].position

        for index, label in enumerate(label_chain[1:], start=1):
            if label.trip_index == current_trip_index:
                current_end_position = label.position
                continue

            leg = self._make_scheduled_leg(
                current_trip_index,
                current_board_position,
                current_end_position,
            )
            legs.append(leg)
            transfer_info = label.transfer_from_parent
            if transfer_info is None:
                raise LocalGtfsDataError("Transfer itinerary is missing its edge")
            rule = transfer_info.rule
            pathway = transfer_info.pathway
            previous_event = (
                trip_events.trip_offsets[current_trip_index] + current_end_position
            )
            next_board_event = (
                trip_events.trip_offsets[label.trip_index] + label.board_position
            )
            from_stop = self._stops_by_index[trip_events.stop_indexes[previous_event]]
            to_stop = self._stops_by_index[trip_events.stop_indexes[next_board_event]]
            transfers.append(
                ScheduledTransfer(
                    from_stop_id=from_stop.stop_id,
                    from_stop_name=from_stop.name,
                    to_stop_id=to_stop.stop_id,
                    to_stop_name=to_stop.name,
                    transfer_type=rule.transfer_type if rule is not None else None,
                    min_transfer_time_seconds=(
                        rule.min_transfer_time_seconds if rule is not None else None
                    ),
                    scheduled_gap_seconds=(
                        trip_events.departure_seconds[next_board_event]
                        - trip_events.arrival_seconds[previous_event]
                    ),
                    pathway_traversal_seconds=(
                        pathway.traversal_seconds if pathway is not None else None
                    ),
                    pathway_stop_ids=(pathway.stop_ids if pathway is not None else ()),
                    pathway_ids=(pathway.pathway_ids if pathway is not None else ()),
                    pathway_modes=(pathway.pathway_modes if pathway is not None else ()),
                    estimated_seconds=transfer_info.estimated_seconds,
                )
            )
            current_trip_index = label.trip_index
            current_board_position = label.board_position
            current_end_position = label.position

        legs.append(
            self._make_scheduled_leg(
                current_trip_index,
                current_board_position,
                current_end_position,
            )
        )
        return ScheduledJourney(
            service_date=service_date,
            legs=tuple(legs),
            transfers=tuple(transfers),
            duration_seconds=(
                parse_gtfs_time(legs[-1].arrival_time)
                - parse_gtfs_time(legs[0].departure_time)
            ),
        )

    def _make_scheduled_leg(
        self,
        trip_index: int,
        board_position: int,
        end_position: int,
    ) -> ScheduledLeg:
        trip_events = self._trip_time_index
        if trip_events is None:
            raise LocalGtfsDataError("The local stop-time index was not initialized")
        offset = trip_events.trip_offsets[trip_index]
        board_event = offset + board_position
        end_event = offset + end_position
        trip = self._trips_by_index[trip_index]
        from_stop = self._stops_by_index[trip_events.stop_indexes[board_event]]
        to_stop = self._stops_by_index[trip_events.stop_indexes[end_event]]
        departure_seconds = trip_events.departure_seconds[board_event]
        arrival_seconds = trip_events.arrival_seconds[end_event]
        headsign_index = trip_events.stop_headsign_indexes[board_event]
        stop_headsign = self._stop_headsign_texts[headsign_index]
        return ScheduledLeg(
            trip_id=trip.trip_id,
            route_id=trip.route_id,
            route_short_name=self._routes[trip.route_id],
            trip_headsign=stop_headsign or trip.headsign,
            from_stop_id=from_stop.stop_id,
            from_stop_name=from_stop.name,
            to_stop_id=to_stop.stop_id,
            to_stop_name=to_stop.name,
            departure_time=_format_gtfs_time(departure_seconds),
            arrival_time=_format_gtfs_time(arrival_seconds),
            duration_seconds=arrival_seconds - departure_seconds,
            direction_id=trip.direction_id,
        )

    def _load_stop_time_index(self) -> dict[str, _StopTimeColumns]:
        index: dict[str, _StopTimeColumns] = {}
        trip_events = _TripTimeColumns([0] * (len(self._trips_by_index) + 1))
        current_trip_index = -1
        last_sequence = -1
        event_count = 0
        for row in _read_rows(
            self._directory,
            "stop_times.txt",
            ("trip_id", "stop_id", "stop_sequence", "arrival_time", "departure_time"),
        ):
            trip_id = row.get("trip_id", "")
            trip_index = self._trip_index_by_id.get(trip_id)
            if trip_index is None:
                raise LocalGtfsDataError("stop_times.txt references an unknown trip_id")
            if trip_index < current_trip_index:
                raise LocalGtfsDataError(
                    "stop_times.txt must be grouped in trips.txt order for this prototype"
                )
            if trip_index > current_trip_index:
                for offset_index in range(current_trip_index + 1, trip_index + 1):
                    trip_events.trip_offsets[offset_index] = event_count
                current_trip_index = trip_index
                last_sequence = -1
            stop_id = row.get("stop_id", "")
            if stop_id not in self._stops:
                raise LocalGtfsDataError("stop_times.txt references an unknown stop_id")
            sequence = _optional_integer(
                row.get("stop_sequence"),
                field="stop_sequence",
                filename="stop_times.txt",
            )
            if sequence is None or sequence <= last_sequence:
                raise LocalGtfsDataError("Invalid stop_sequence in stop_times.txt")
            last_sequence = sequence
            arrival_seconds = parse_gtfs_time(row.get("arrival_time", ""))
            departure_seconds = parse_gtfs_time(row.get("departure_time", ""))
            pickup_type = _optional_integer(
                row.get("pickup_type"),
                field="pickup_type",
                filename="stop_times.txt",
            )
            drop_off_type = _optional_integer(
                row.get("drop_off_type"),
                field="drop_off_type",
                filename="stop_times.txt",
            )
            pickup_type = 0 if pickup_type is None else pickup_type
            drop_off_type = 0 if drop_off_type is None else drop_off_type
            if not 0 <= pickup_type <= 3 or not 0 <= drop_off_type <= 3:
                raise LocalGtfsDataError("Invalid pickup/drop-off type in stop_times.txt")
            stop_headsign = _optional_text(row.get("stop_headsign"))
            if stop_headsign == self._trips_by_index[trip_index].headsign:
                stop_headsign = None
            if stop_headsign is None:
                stop_headsign_index = 0
            else:
                stop_headsign_index = self._stop_headsign_index_by_text.get(stop_headsign)
                if stop_headsign_index is None:
                    stop_headsign_index = len(self._stop_headsign_texts)
                    self._stop_headsign_index_by_text[stop_headsign] = stop_headsign_index
                    self._stop_headsign_texts.append(stop_headsign)
            columns = index.get(stop_id)
            if columns is None:
                columns = _StopTimeColumns()
                index[stop_id] = columns
            columns.append(
                trip_index=trip_index,
                event_index=event_count,
                sequence=sequence,
                arrival_seconds=arrival_seconds,
                departure_seconds=departure_seconds,
                pickup_type=pickup_type,
                drop_off_type=drop_off_type,
            )
            trip_events.stop_indexes.append(self._stop_index_by_id[stop_id])
            trip_events.sequences.append(sequence)
            trip_events.arrival_seconds.append(arrival_seconds)
            trip_events.departure_seconds.append(departure_seconds)
            trip_events.pickup_types.append(pickup_type)
            trip_events.drop_off_types.append(drop_off_type)
            trip_events.stop_headsign_indexes.append(stop_headsign_index)
            event_count += 1
        for offset_index in range(current_trip_index + 1, len(self._trips_by_index) + 1):
            trip_events.trip_offsets[offset_index] = event_count
        for columns in index.values():
            columns.sort_by_departure()
        self._assign_trip_lanes(trip_events)
        self._least_seconds_into = self._load_least_seconds(index, trip_events)
        self._trip_time_index = trip_events
        return index

    def _assign_trip_lanes(self, trip_events: _TripTimeColumns) -> None:
        """Group the trips among which only the first one to catch matters.

        A lane holds trips of one route with the same stops and the same
        boarding rules, ordered so that none overtakes the one before it.
        """
        trips_with_own_rules = {
            trip_id
            for rules in self._transfer_rules_by_pair.values()
            for rule in rules
            for trip_id in (rule.from_trip_id, rule.to_trip_id)
            if trip_id is not None
        }
        trips_by_pattern: dict[tuple[object, ...], list[int]] = defaultdict(list)
        times: list[tuple[array[int], array[int]]] = []
        for trip_index, trip in enumerate(self._trips_by_index):
            events = slice(
                trip_events.trip_offsets[trip_index],
                trip_events.trip_offsets[trip_index + 1],
            )
            departures = trip_events.departure_seconds[events]
            arrivals = trip_events.arrival_seconds[events]
            times.append((departures, arrivals))
            runs_forward = all(map(le, arrivals, departures)) and all(
                map(le, departures, arrivals[1:])
            )
            alone = not runs_forward or trip.trip_id in trips_with_own_rules
            trips_by_pattern[
                (
                    trip.route_id,
                    trip_events.stop_indexes[events].tobytes(),
                    trip_events.pickup_types[events].tobytes(),
                    trip_events.drop_off_types[events].tobytes(),
                    trip_index if alone else None,
                )
            ].append(trip_index)

        trip_events.lanes = array("I", bytes(4 * len(self._trips_by_index)))
        trip_events.lane_ranks = array("I", bytes(4 * len(self._trips_by_index)))
        lane_count = 0
        for trip_indexes in trips_by_pattern.values():
            trip_indexes.sort(key=times.__getitem__)
            open_lanes: list[tuple[int, int, int]] = []
            for trip_index in trip_indexes:
                departures, arrivals = times[trip_index]
                for position, (lane, rank, last_trip_index) in enumerate(open_lanes):
                    last_departures, last_arrivals = times[last_trip_index]
                    if all(map(le, last_departures, departures)) and all(
                        map(le, last_arrivals, arrivals)
                    ):
                        rank += 1
                        open_lanes[position] = (lane, rank, trip_index)
                        break
                else:
                    lane, rank = lane_count, 0
                    lane_count += 1
                    open_lanes.append((lane, rank, trip_index))
                trip_events.lanes[trip_index] = lane
                trip_events.lane_ranks[trip_index] = rank

    def _load_least_seconds(
        self,
        stop_time_index: Mapping[str, _StopTimeColumns],
        trip_events: _TripTimeColumns,
    ) -> tuple[tuple[tuple[int, int], ...], ...]:
        """Per stop, the stops one step before it and the least time that takes.

        A step is a ride to the next stop of a trip, on any day, or a change.
        """
        least: list[dict[int, int]] = [{} for _ in self._stops_by_index]
        for trip_index in range(len(self._trips_by_index)):
            for event in range(
                trip_events.trip_offsets[trip_index],
                trip_events.trip_offsets[trip_index + 1] - 1,
            ):
                seconds = trip_events.arrival_seconds[event + 1] - max(
                    trip_events.arrival_seconds[event],
                    trip_events.departure_seconds[event],
                )
                into = least[trip_events.stop_indexes[event + 1]]
                from_stop_index = trip_events.stop_indexes[event]
                if seconds < into.get(from_stop_index, seconds + 1):
                    into[from_stop_index] = max(seconds, 0)
        for from_stop_id in stop_time_index:
            from_stop_index = self._stop_index_by_id[from_stop_id]
            for to_stop_id, rules, pathway, _ in self._transfer_options_from(from_stop_id):
                seconds = max(
                    min((rule.min_transfer_time_seconds or 0 for rule in rules), default=0),
                    pathway.traversal_seconds if pathway is not None else 0,
                )
                into = least[self._stop_index_by_id[to_stop_id]]
                if seconds < into.get(from_stop_index, seconds + 1):
                    into[from_stop_index] = seconds
        return tuple(tuple(into.items()) for into in least)

    def _load_least_seconds_to(
        self, destination_stop_indexes: frozenset[int], estimates: _Estimates | None
    ) -> dict[int, int]:
        """Least time from each stop to a destination, however good the connections.

        Stops from which none can be reached within the search window are left out.
        """
        least_seconds_into = (
            self._least_seconds_into if estimates is None else estimates.least_seconds_into
        )
        least = dict.fromkeys(destination_stop_indexes, 0)
        queue = [(0, stop_index) for stop_index in sorted(destination_stop_indexes)]
        while queue:
            seconds, stop_index = heappop(queue)
            if seconds > least[stop_index]:
                continue
            for from_stop_index, step_seconds in least_seconds_into[stop_index]:
                candidate = seconds + step_seconds
                if (
                    candidate <= EARLIEST_JOURNEY_MAX_HORIZON_SECONDS
                    and candidate < least.get(from_stop_index, candidate + 1)
                ):
                    least[from_stop_index] = candidate
                    heappush(queue, (candidate, from_stop_index))
        return least

    def _boardable_stop(self, stop_id: str) -> _Stop:
        stop = self._stops.get(stop_id)
        if stop is None:
            raise ValueError(f"Unknown GTFS stop_id: {stop_id}")
        if stop.location_type != 0:
            raise UnsupportedStopLocation(
                "Select a platform stop (location_type=0); the prototype does not model station walking"
            )
        return stop

    def _load_routes(self) -> dict[str, str | None]:
        routes: dict[str, str | None] = {}
        for row in _read_rows(self._directory, "routes.txt", ("route_id",)):
            route_id = row.get("route_id", "")
            if not route_id or route_id in routes:
                raise LocalGtfsDataError("Blank or duplicate route_id in routes.txt")
            short_name = _optional_text(row.get("route_short_name"))
            routes[route_id] = short_name
            self._route_details[route_id] = RouteDetails(
                route_id=route_id,
                short_name=short_name,
                route_type=_optional_integer(
                    row.get("route_type"), field="route_type", filename="routes.txt"
                ),
                color=_normalised_route_color(row.get("route_color")),
                agency_id=_optional_text(row.get("agency_id")),
            )
        return routes

    def _load_stops(self) -> dict[str, _Stop]:
        stops: dict[str, _Stop] = {}
        for row in _read_rows(
            self._directory,
            "stops.txt",
            ("stop_id", "stop_name"),
        ):
            stop_id = row.get("stop_id", "")
            if not stop_id or stop_id in stops:
                raise LocalGtfsDataError("Blank or duplicate stop_id in stops.txt")
            location_type = _optional_integer(
                row.get("location_type"),
                field="location_type",
                filename="stops.txt",
            )
            stop_access = _optional_integer(
                row.get("stop_access"),
                field="stop_access",
                filename="stops.txt",
            )
            if stop_access not in (None, 0, 1):
                raise LocalGtfsDataError("Invalid stop_access in stops.txt")
            stops[stop_id] = _Stop(
                stop_id=stop_id,
                name=row.get("stop_name", ""),
                location_type=0 if location_type is None else location_type,
                parent_station=_optional_text(row.get("parent_station")),
                stop_access=stop_access,
                lat=_optional_coordinate(row.get("stop_lat"), field="stop_lat", limit=90),
                lon=_optional_coordinate(row.get("stop_lon"), field="stop_lon", limit=180),
            )
        return stops

    def _load_transfers(
        self,
    ) -> dict[tuple[str, str], tuple[_TransferRule, ...]]:
        path = self._directory / "transfers.txt"
        if not path.exists():
            return {}

        rules_by_pair: dict[tuple[str, str], list[_TransferRule]] = defaultdict(list)
        source_keys: set[tuple[str, str, str, str, str, str]] = set()
        for row in _read_rows(
            self._directory,
            "transfers.txt",
            ("from_stop_id", "to_stop_id", "transfer_type"),
        ):
            from_stop_id = row.get("from_stop_id", "")
            to_stop_id = row.get("to_stop_id", "")
            if from_stop_id not in self._stops or to_stop_id not in self._stops:
                raise LocalGtfsDataError("transfers.txt references an unknown stop_id")
            transfer_type = _optional_integer(
                row.get("transfer_type"),
                field="transfer_type",
                filename="transfers.txt",
            )
            transfer_type = 0 if transfer_type is None else transfer_type
            if transfer_type not in range(6):
                raise LocalGtfsDataError("Unsupported transfer_type in transfers.txt")
            min_transfer_time = _optional_integer(
                row.get("min_transfer_time"),
                field="min_transfer_time",
                filename="transfers.txt",
            )
            if min_transfer_time is not None and min_transfer_time < 0:
                raise LocalGtfsDataError("Negative min_transfer_time in transfers.txt")
            if transfer_type == 2 and min_transfer_time is None:
                raise LocalGtfsDataError(
                    "transfer_type=2 requires min_transfer_time in transfers.txt"
                )

            from_route_id = _optional_text(row.get("from_route_id"))
            to_route_id = _optional_text(row.get("to_route_id"))
            from_trip_id = _optional_text(row.get("from_trip_id"))
            to_trip_id = _optional_text(row.get("to_trip_id"))
            for route_id in (from_route_id, to_route_id):
                if route_id is not None and route_id not in self._routes:
                    raise LocalGtfsDataError("transfers.txt references an unknown route_id")
            for trip_id, route_id in (
                (from_trip_id, from_route_id),
                (to_trip_id, to_route_id),
            ):
                if trip_id is not None and trip_id not in self._trips:
                    raise LocalGtfsDataError("transfers.txt references an unknown trip_id")
                if (
                    trip_id is not None
                    and route_id is not None
                    and self._trips[trip_id].route_id != route_id
                ):
                    raise LocalGtfsDataError(
                        "transfers.txt trip selector conflicts with its route selector"
                    )
            if transfer_type in (4, 5) and not (from_trip_id and to_trip_id):
                raise LocalGtfsDataError(
                    "transfer_type 4/5 requires both trip selectors"
                )

            source_key = (
                from_stop_id,
                to_stop_id,
                from_trip_id or "",
                to_trip_id or "",
                from_route_id or "",
                to_route_id or "",
            )
            if source_key in source_keys:
                raise LocalGtfsDataError("Duplicate transfer rule primary key")
            source_keys.add(source_key)

            rule = _TransferRule(
                from_stop_id=from_stop_id,
                to_stop_id=to_stop_id,
                transfer_type=transfer_type,
                min_transfer_time_seconds=min_transfer_time,
                from_route_id=from_route_id,
                to_route_id=to_route_id,
                from_trip_id=from_trip_id,
                to_trip_id=to_trip_id,
                specificity=_transfer_specificity(
                    from_trip_id,
                    to_trip_id,
                    from_route_id,
                    to_route_id,
                ),
            )
            for from_platform in self._transfer_stop_platforms(from_stop_id):
                for to_platform in self._transfer_stop_platforms(to_stop_id):
                    rules_by_pair[(from_platform, to_platform)].append(rule)

        return {
            key: tuple(sorted(rules, key=lambda rule: rule.specificity))
            for key, rules in rules_by_pair.items()
        }

    def _transfer_stop_platforms(self, stop_id: str) -> tuple[str, ...]:
        stop = self._stops[stop_id]
        if stop.location_type == 0:
            return (stop_id,)
        if stop.location_type != 1:
            raise LocalGtfsDataError(
                "transfers.txt endpoints must be platforms or parent stations"
            )
        platforms = tuple(self._station_platforms_by_id.get(stop_id, ()))
        if not platforms:
            raise LocalGtfsDataError("Transfer station has no platform children")
        return platforms

    def _load_pathways(self) -> dict[str, tuple[_PathwayEdge, ...]]:
        if not (self._directory / "pathways.txt").exists():
            return {}

        adjacency: dict[str, list[_PathwayEdge]] = defaultdict(list)
        pathway_ids: set[str] = set()
        for row in _read_rows(
            self._directory,
            "pathways.txt",
            (
                "pathway_id",
                "from_stop_id",
                "to_stop_id",
                "pathway_mode",
                "is_bidirectional",
            ),
        ):
            pathway_id = row.get("pathway_id", "")
            from_stop_id = row.get("from_stop_id", "")
            to_stop_id = row.get("to_stop_id", "")
            if not pathway_id or pathway_id in pathway_ids:
                raise LocalGtfsDataError("Blank or duplicate pathway_id in pathways.txt")
            pathway_ids.add(pathway_id)
            if from_stop_id not in self._stops or to_stop_id not in self._stops:
                raise LocalGtfsDataError("pathways.txt references an unknown stop_id")

            pathway_mode = _optional_integer(
                row.get("pathway_mode"),
                field="pathway_mode",
                filename="pathways.txt",
            )
            bidirectional = _optional_integer(
                row.get("is_bidirectional"),
                field="is_bidirectional",
                filename="pathways.txt",
            )
            if pathway_mode not in range(1, 8) or bidirectional not in (0, 1):
                raise LocalGtfsDataError("Invalid mode/direction in pathways.txt")
            if pathway_mode == 7 and bidirectional == 1:
                raise LocalGtfsDataError("Exit-gate pathway cannot be bidirectional")
            for stop_id in (from_stop_id, to_stop_id):
                stop = self._stops[stop_id]
                if stop.location_type not in (0, 2, 3, 4):
                    raise LocalGtfsDataError(
                        "pathways.txt endpoint has an unsupported location_type"
                    )
                if stop.stop_access == 1:
                    raise LocalGtfsDataError(
                        "pathways.txt endpoint is marked stop_access=1"
                    )

            traversal_seconds = _optional_integer(
                row.get("traversal_time"),
                field="traversal_time",
                filename="pathways.txt",
            )
            # GTFS requires a positive traversal_time. A zero value carries no
            # usable timing, so it is skipped like a missing one instead of
            # making the whole snapshot unavailable; negative values still fail.
            if traversal_seconds is None or traversal_seconds == 0:
                continue
            if traversal_seconds < 0:
                raise LocalGtfsDataError("traversal_time must be positive")
            adjacency[from_stop_id].append(
                _PathwayEdge(
                    to_stop_id=to_stop_id,
                    pathway_id=pathway_id,
                    pathway_mode=pathway_mode,
                    traversal_seconds=traversal_seconds,
                )
            )
            if bidirectional == 1:
                adjacency[to_stop_id].append(
                    _PathwayEdge(
                        to_stop_id=from_stop_id,
                        pathway_id=pathway_id,
                        pathway_mode=pathway_mode,
                        traversal_seconds=traversal_seconds,
                    )
                )

        return {
            stop_id: tuple(
                sorted(edges, key=lambda edge: (edge.to_stop_id, edge.pathway_id))
            )
            for stop_id, edges in adjacency.items()
        }

    def _has_frequency_rows(self) -> bool:
        if self._frequency_service_present is not None:
            return self._frequency_service_present
        with self._index_lock:
            if self._frequency_service_present is not None:
                return self._frequency_service_present
            if not (self._directory / "frequencies.txt").exists():
                self._frequency_service_present = False
                return False

            rows = _read_rows(
                self._directory,
                "frequencies.txt",
                ("trip_id", "start_time", "end_time", "headway_secs"),
            )
            try:
                self._frequency_service_present = next(rows, None) is not None
            finally:
                rows.close()
            return self._frequency_service_present

    def _pathway_paths_from(self, from_stop_id: str) -> dict[str, _PathwayPath]:
        with self._index_lock:
            cached = self._pathway_transfer_cache.get(from_stop_id)
        if cached is not None:
            return cached

        shortest_seconds = {from_stop_id: 0}
        previous: dict[str, tuple[str, _PathwayEdge]] = {}
        queue = [(0, from_stop_id)]
        while queue:
            total_seconds, stop_id = heappop(queue)
            if total_seconds != shortest_seconds.get(stop_id):
                continue
            for edge in self._pathways_by_from.get(stop_id, ()):
                candidate_seconds = total_seconds + edge.traversal_seconds
                known_seconds = shortest_seconds.get(edge.to_stop_id)
                if known_seconds is not None and candidate_seconds >= known_seconds:
                    continue
                shortest_seconds[edge.to_stop_id] = candidate_seconds
                previous[edge.to_stop_id] = (stop_id, edge)
                heappush(queue, (candidate_seconds, edge.to_stop_id))

        paths: dict[str, _PathwayPath] = {}
        for to_stop_id in shortest_seconds:
            stop = self._stops[to_stop_id]
            if (
                to_stop_id == from_stop_id
                or stop.location_type != 0
                or stop.stop_access == 1
            ):
                continue
            path_stops = [to_stop_id]
            path_edges: list[_PathwayEdge] = []
            current_stop_id = to_stop_id
            while current_stop_id != from_stop_id:
                prior = previous.get(current_stop_id)
                if prior is None:
                    path_edges = []
                    break
                current_stop_id, edge = prior
                path_stops.append(current_stop_id)
                path_edges.append(edge)
            if not path_edges:
                continue
            path_stops.reverse()
            path_edges.reverse()
            paths[to_stop_id] = _PathwayPath(
                traversal_seconds=shortest_seconds[to_stop_id],
                stop_ids=tuple(path_stops),
                pathway_ids=tuple(edge.pathway_id for edge in path_edges),
                pathway_modes=tuple(edge.pathway_mode for edge in path_edges),
            )
        with self._index_lock:
            self._pathway_transfer_cache[from_stop_id] = paths
        return paths

    def official_transfers_from(self, stop_id: str) -> Mapping[str, OfficialTransfer]:
        """What the timetable says about each platform it links this one to."""
        transfers: dict[str, OfficialTransfer] = {}
        for to_stop_id, rules, pathway, _ in self._transfer_options_from(stop_id):
            seconds = _general_transfer_seconds(rules, pathway)
            transfers[to_stop_id] = OfficialTransfer(
                is_general=pathway is not None or _general_rule(rules) is not None,
                is_possible=(pathway is not None and seconds is not None)
                or any(rule.transfer_type in (1, 2) for rule in rules),
                seconds=seconds or 0,
            )
        return transfers

    def _transfer_options_from(
        self,
        from_stop_id: str,
        estimates: _Estimates | None = None,
    ) -> tuple[tuple[str, tuple[_TransferRule, ...], _PathwayPath | None, int | None], ...]:
        """Where one can go from there: the rules, the pathway and the estimated time."""
        options = {
            to_stop_id: (rules, None)
            for to_stop_id, rules in self._transfer_rules_by_from.get(from_stop_id, ())
        }
        for to_stop_id, path in self._pathway_paths_from(from_stop_id).items():
            rules, _ = options.get(to_stop_id, ((), None))
            options[to_stop_id] = (rules, path)
        estimated = estimates.seconds.get(from_stop_id, {}) if estimates is not None else {}
        for to_stop_id in estimated:
            options.setdefault(to_stop_id, ((), None))
        return tuple(
            (to_stop_id, rules, path, estimated.get(to_stop_id))
            for to_stop_id, (rules, path) in sorted(options.items())
        )

    def _load_calendar(self) -> dict[str, _CalendarRule]:
        calendar: dict[str, _CalendarRule] = {}
        required = ("service_id", *_WEEKDAY_FIELDS, "start_date", "end_date")
        for row in _read_rows(self._directory, "calendar.txt", required):
            service_id = row.get("service_id", "")
            if not service_id or service_id in calendar:
                raise LocalGtfsDataError("Blank or duplicate service_id in calendar.txt")
            weekdays = []
            for field in _WEEKDAY_FIELDS:
                value = row.get(field, "")
                if value not in ("0", "1"):
                    raise LocalGtfsDataError(f"Invalid {field} flag in calendar.txt")
                weekdays.append(value == "1")
            start_date = _parse_gtfs_date(row.get("start_date", ""), filename="calendar.txt")
            end_date = _parse_gtfs_date(row.get("end_date", ""), filename="calendar.txt")
            if start_date > end_date:
                raise LocalGtfsDataError("Invalid date range in calendar.txt")
            calendar[service_id] = _CalendarRule(
                start_date=start_date,
                end_date=end_date,
                weekdays=tuple(weekdays),
            )
        if not calendar:
            raise LocalGtfsDataError("calendar.txt has no service rows")
        return calendar

    def _load_calendar_exceptions(self) -> dict[tuple[str, date], int]:
        exceptions: dict[tuple[str, date], int] = {}
        for row in _read_rows(
            self._directory,
            "calendar_dates.txt",
            ("service_id", "date", "exception_type"),
        ):
            service_id = row.get("service_id", "")
            exception_date = _parse_gtfs_date(
                row.get("date", ""),
                filename="calendar_dates.txt",
            )
            exception_type = _optional_integer(
                row.get("exception_type"),
                field="exception_type",
                filename="calendar_dates.txt",
            )
            if not service_id or exception_type not in (1, 2):
                raise LocalGtfsDataError("Invalid calendar exception in calendar_dates.txt")
            key = (service_id, exception_date)
            if key in exceptions:
                raise LocalGtfsDataError("Duplicate service/date in calendar_dates.txt")
            exceptions[key] = exception_type
        return exceptions

    def _load_trips(self) -> dict[str, _Trip]:
        trips: dict[str, _Trip] = {}
        for row in _read_rows(
            self._directory,
            "trips.txt",
            ("route_id", "service_id", "trip_id"),
        ):
            trip_id = row.get("trip_id", "")
            route_id = row.get("route_id", "")
            service_id = row.get("service_id", "")
            if not trip_id or trip_id in trips or not route_id or not service_id:
                raise LocalGtfsDataError("Blank or duplicate trip identity in trips.txt")
            if route_id not in self._routes:
                raise LocalGtfsDataError("Trip references an unknown route_id")
            direction_id = _optional_integer(
                row.get("direction_id"),
                field="direction_id",
                filename="trips.txt",
            )
            if direction_id not in (None, 0, 1):
                raise LocalGtfsDataError("Invalid direction_id in trips.txt")
            trips[trip_id] = _Trip(
                trip_id=trip_id,
                route_id=route_id,
                service_id=service_id,
                headsign=_optional_text(row.get("trip_headsign")),
                direction_id=direction_id,
                shape_id=_optional_text(row.get("shape_id")),
            )
        return trips

    def _validate_trip_services(self) -> None:
        calendar_service_ids = set(self._calendar)
        calendar_service_ids.update(service_id for service_id, _ in self._exceptions)
        if any(trip.service_id not in calendar_service_ids for trip in self._trips.values()):
            raise LocalGtfsDataError("Trip references an unknown service_id")

    def _active_service_ids(self, service_date: date) -> set[str]:
        weekday_index = service_date.weekday()
        active = {
            service_id
            for service_id, rule in self._calendar.items()
            if rule.start_date <= service_date <= rule.end_date
            and rule.weekdays[weekday_index]
        }
        for (service_id, exception_date), exception_type in self._exceptions.items():
            if exception_date != service_date:
                continue
            if exception_type == 1:
                active.add(service_id)
            else:
                active.discard(service_id)
        return active
