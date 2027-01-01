"""The next departures of a station, grouped as on a board."""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass
from datetime import date, datetime, timedelta

from bvg_radar.planning.journey_search import service_days_between
from bvg_radar.planning.local_gtfs import (
    LocalGtfsSchedulePlanner,
    ScheduledDeparture,
    gtfs_time_on,
    scheduled_instant,
)
from bvg_radar.planning.modes import route_mode
from bvg_radar.planning.snapshot import SnapshotMetadata


# Rows need a departure this soon. When there is none at all, the longer window counts;
# the departures after the next one always come from it.
_SOON = timedelta(hours=1)
_WINDOW = timedelta(hours=12)
_DEPARTURES_PER_ROW = 3


@dataclass(frozen=True, slots=True)
class BoardRow:
    """One line to one destination from one platform."""

    # The route of the next departure: several can share a short name.
    route_id: str
    route_short_name: str | None
    headsign: str | None
    stop_id: str
    stop_name: str
    # The next one and up to two more.
    departures: tuple[ScheduledDeparture, ...]


@dataclass(frozen=True, slots=True)
class DepartureBoard:
    within_the_hour: bool
    rows: tuple[BoardRow, ...]


def departure_board(
    planner: LocalGtfsSchedulePlanner,
    metadata: SnapshotMetadata,
    *,
    stop_ids: Sequence[str],
    service_date: date,
    departure_after: str,
) -> DepartureBoard:
    """The rows with a departure within the hour or, without any, within twelve hours.

    The service days are merged by instant; each departure keeps its service_date.
    """
    wanted = scheduled_instant(service_date, departure_after)
    until = wanted + _WINDOW
    departures = [
        (scheduled_instant(day, departure.departure_time), departure)
        for day in service_days_between(metadata, service_date, wanted, until)
        for departure in planner.departures_between(
            stop_ids=stop_ids,
            service_date=day,
            from_time=gtfs_time_on(day, wanted),
            until_time=gtfs_time_on(day, until),
        )
    ]
    departures.sort(key=lambda timed: timed[0])

    grouped: dict[tuple[str | None, str, str | None, str], list[ScheduledDeparture]] = {}
    next_instants: list[datetime] = []
    for instant, departure in departures:
        row = grouped.setdefault(
            (
                departure.route_short_name,
                route_mode(planner.route_details(departure.route_id).route_type),
                departure.trip_headsign,
                departure.stop_id,
            ),
            [],
        )
        if not row:
            next_instants.append(instant)
        if len(row) < _DEPARTURES_PER_ROW:
            row.append(departure)

    # Both are in the order of the next departures.
    timed_rows = list(zip(next_instants, map(_board_row, grouped.values())))
    soon = [timed for timed in timed_rows if timed[0] <= wanted + _SOON]
    return DepartureBoard(
        within_the_hour=bool(soon),
        rows=tuple(
            row
            for _, row in sorted(
                soon or timed_rows,
                key=lambda timed: (
                    timed[0],
                    timed[1].route_short_name or "",
                    timed[1].headsign or "",
                ),
            )
        ),
    )


def _board_row(departures: list[ScheduledDeparture]) -> BoardRow:
    first = departures[0]
    return BoardRow(
        route_id=first.route_id,
        route_short_name=first.route_short_name,
        headsign=first.trip_headsign,
        stop_id=first.stop_id,
        stop_name=first.stop_name,
        departures=tuple(departures),
    )
