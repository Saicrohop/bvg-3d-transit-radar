"""Today's delay per line and direction, from a normalized GTFS-RT snapshot."""

from __future__ import annotations

from collections.abc import Collection, Iterable, Mapping
from dataclasses import dataclass
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from zoneinfo import ZoneInfo

from bvg_radar.planning.local_gtfs import _read_rows, parse_gtfs_time
from bvg_radar.planning.modes import route_mode
from bvg_radar.realtime.models import (
    StopScheduleRelationship,
    StopTimeUpdate,
    TripScheduleRelationship,
    TripUpdate,
)

_SERVICE_TIME_ZONE = ZoneInfo("Europe/Berlin")
_MAX_PLAUSIBLE_DELAY_SECONDS = 4 * 3600


@dataclass(frozen=True, slots=True)
class LineKey:
    agency_id: str
    mode: str
    short_name: str
    direction_id: int | None


@dataclass(frozen=True, slots=True)
class PlannedTrip:
    line: LineKey
    times: Mapping[int, tuple[int, int]]  # stop_sequence -> (arrival, departure), GTFS seconds


def load_planned_trips(
    gtfs_directory: Path, trip_ids: Collection[str]
) -> dict[str, PlannedTrip]:
    """Stream the static tables, keeping only the rows of the wanted trips."""
    wanted = set(trip_ids)
    if not wanted:
        return {}

    trips: dict[str, tuple[str, int | None]] = {}
    for row in _read_rows(
        gtfs_directory, "trips.txt", ("route_id", "trip_id", "direction_id")
    ):
        if row["trip_id"] in wanted:
            direction = row["direction_id"]
            trips[row["trip_id"]] = (
                row["route_id"],
                int(direction) if direction else None,
            )

    route_ids = {route_id for route_id, _ in trips.values()}
    routes: dict[str, tuple[str, str, str]] = {}
    for row in _read_rows(
        gtfs_directory,
        "routes.txt",
        ("route_id", "agency_id", "route_short_name", "route_type"),
    ):
        if row["route_id"] in route_ids:
            route_type = row["route_type"]
            routes[row["route_id"]] = (
                row["agency_id"],
                route_mode(int(route_type) if route_type else None),
                row["route_short_name"],
            )

    times: dict[str, dict[int, tuple[int, int]]] = {}
    for row in _read_rows(
        gtfs_directory,
        "stop_times.txt",
        ("trip_id", "arrival_time", "departure_time", "stop_sequence"),
    ):
        if row["trip_id"] not in trips:
            continue
        arrival = row["arrival_time"] or row["departure_time"]
        departure = row["departure_time"] or row["arrival_time"]
        if arrival:
            times.setdefault(row["trip_id"], {})[int(row["stop_sequence"])] = (
                parse_gtfs_time(arrival),
                parse_gtfs_time(departure),
            )

    return {
        trip_id: PlannedTrip(LineKey(*routes[route_id], direction), times[trip_id])
        for trip_id, (route_id, direction) in trips.items()
        if route_id in routes and trip_id in times
    }


def trip_delay_seconds(
    update: TripUpdate, planned: PlannedTrip, now: int
) -> int | None:
    """Delay at the next stop of a running trip, or None when it cannot be told."""
    if (
        update.schedule_relationship is not TripScheduleRelationship.SCHEDULED
        or update.service_date is None
    ):
        return None
    day_start = _service_day_start(update.service_date)
    if now < day_start + planned.times[min(planned.times)][1]:
        return None

    for stop in sorted(
        (stop for stop in update.stop_time_updates if stop.stop_sequence in planned.times),
        key=lambda stop: stop.stop_sequence,
    ):
        if stop.schedule_relationship is not StopScheduleRelationship.SCHEDULED:
            continue
        event = _event(stop, planned.times[stop.stop_sequence], day_start)
        if event is None or event[0] < now:
            continue
        delay = event[0] - event[1]
        return delay if abs(delay) <= _MAX_PLAUSIBLE_DELAY_SECONDS else None
    return None


def line_delays(
    updates: Iterable[TripUpdate], planned: Mapping[str, PlannedTrip], now: int
) -> dict[LineKey, list[int]]:
    """Group the delays of the running trips by line and direction."""
    delays: dict[LineKey, list[int]] = {}
    for update in updates:
        trip = planned.get(update.trip_id) if update.trip_id else None
        if trip is None:
            continue
        delay = trip_delay_seconds(update, trip, now)
        if delay is not None:
            delays.setdefault(trip.line, []).append(delay)
    return delays


def _event(
    stop: StopTimeUpdate, planned: tuple[int, int], day_start: int
) -> tuple[int, int] | None:
    """(expected, planned) epoch seconds, from the departure or else the arrival."""
    planned_arrival, planned_departure = planned
    for time, delay, scheduled in (
        (stop.departure_time, stop.departure_delay_seconds, planned_departure),
        (stop.arrival_time, stop.arrival_delay_seconds, planned_arrival),
    ):
        scheduled += day_start
        if time is not None:
            return time, scheduled
        if delay is not None:
            return scheduled + delay, scheduled
    return None


def _service_day_start(service_date: date) -> int:
    """GTFS times count from noon minus 12 h of the service date in Berlin."""
    noon = datetime(
        service_date.year,
        service_date.month,
        service_date.day,
        12,
        tzinfo=_SERVICE_TIME_ZONE,
    ).astimezone(timezone.utc)
    # UTC arithmetic: aware-datetime arithmetic in one zone is wall-clock time.
    return int((noon - timedelta(hours=12)).timestamp())
