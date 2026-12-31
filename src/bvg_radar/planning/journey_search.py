"""The rules that turn searches of single service days into one answer."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import date, datetime, timedelta

from bvg_radar.planning.local_gtfs import (
    DirectScheduledJourney,
    EARLIEST_JOURNEY_MAX_HORIZON_SECONDS,
    LocalGtfsSchedulePlanner,
    ScheduledJourney,
    parse_gtfs_time,
    service_day_start,
)
from bvg_radar.planning.snapshot import SnapshotMetadata


# A search before this time of day also covers the previous service day's
# night service (GTFS times past 24:00:00).
_NIGHT_SERVICE_CUTOFF_SECONDS = 6 * 3600
# A search from this time of day on may be completed by the next service day,
# with journeys that arrive at most this long after the wanted time.
_EVENING_SECONDS = 20 * 3600
_NEXT_DAY_HORIZON = timedelta(hours=8)
# Journeys with a change shown when no direct one exists, the earliest included.
_TRANSFER_JOURNEY_LIMIT = 4
# After a missed connection, going on may take this many rides more than planned:
# at night the earliest arrival can be a chain of many buses.
_MORE_RIDES_AFTER_MISSED = 2


@dataclass(frozen=True, slots=True)
class FoundJourneys:
    """Direct journeys, then the earliest arrival and what follows it."""

    direct: list[DirectScheduledJourney]
    # The first may have a single ride, which the API does not show.
    changes: list[ScheduledJourney]
    # The instant asked for; other_ways searches from it again.
    wanted: datetime


class JourneySearch:
    """Searches across service days for one pair of stations."""

    def __init__(
        self,
        planner: LocalGtfsSchedulePlanner,
        metadata: SnapshotMetadata,
        *,
        origin: tuple[str, ...],
        destination: tuple[str, ...],
    ) -> None:
        self._planner = planner
        self._metadata = metadata
        self._origin = origin
        self._destination = destination

    def departing(
        self, service_date: date, departure_after: str, *, direct_limit: int
    ) -> FoundJourneys:
        """Direct journeys, then the earliest arrival and what follows it.

        The service days are merged by instant; each result keeps its
        service_date. Next to direct journeys only the earliest arrival is given.
        """
        wanted = _absolute_time(service_date, departure_after)
        # Overlapping sides (same station or shared platform) have no
        # journey, matching the single-stop origin == destination result.
        if not set(self._origin).isdisjoint(self._destination):
            return FoundJourneys([], [], wanted)
        time_of_day = parse_gtfs_time(departure_after)
        days = [service_date]
        previous_date = service_date - timedelta(days=1)
        if time_of_day < _NIGHT_SERVICE_CUTOFF_SECONDS and self._covers(previous_date):
            days.append(previous_date)
        direct, changes = self._departing_on(days, wanted, direct_limit)

        next_date = service_date + timedelta(days=1)
        if time_of_day >= _EVENING_SECONDS and self._covers(next_date):
            # The group shown is the one of tonight: with only changes left, a direct
            # journey of the morning does not take their place.
            until = wanted + _NEXT_DAY_HORIZON
            if not direct and not changes:
                direct, changes = self._departing_on([next_date], wanted, direct_limit, until)
            elif direct and len(direct) < direct_limit:
                direct = _by_departure(
                    direct + self._direct_on(next_date, wanted, direct_limit, until)
                )[:direct_limit]
            elif not direct and len(changes) < _TRANSFER_JOURNEY_LIMIT:
                changes = _each_later(
                    changes,
                    self._next_on(
                        next_date, wanted, _TRANSFER_JOURNEY_LIMIT, until, least_transfers=1
                    ),
                )[:_TRANSFER_JOURNEY_LIMIT]
        return FoundJourneys(direct, changes, wanted)

    def _departing_on(
        self, days: list[date], wanted: datetime, direct_limit: int, until: datetime | None = None
    ) -> tuple[list[DirectScheduledJourney], list[ScheduledJourney]]:
        """Both groups over these service days."""
        direct = _by_departure(
            [
                journey
                for day in days
                for journey in self._direct_on(day, wanted, direct_limit, until)
            ]
        )[:direct_limit]
        limit = 1 if direct else _TRANSFER_JOURNEY_LIMIT
        changes = _each_later(*(self._next_on(day, wanted, limit, until) for day in days))
        return direct, changes[:limit]

    def _direct_on(
        self, day: date, wanted: datetime, limit: int, until: datetime | None
    ) -> list[DirectScheduledJourney]:
        return list(
            self._planner.find_direct_journeys_between(
                origin_stop_ids=self._origin,
                destination_stop_ids=self._destination,
                service_date=day,
                departure_after=_time_on(day, wanted),
                arrive_by=_time_on(day, until) if until is not None else None,
                limit=limit,
            )
        )

    def _next_on(
        self,
        day: date,
        wanted: datetime,
        limit: int,
        until: datetime | None,
        least_transfers: int = 0,
    ) -> list[ScheduledJourney]:
        return list(
            self._planner.find_next_journeys_between(
                origin_stop_ids=self._origin,
                destination_stop_ids=self._destination,
                service_date=day,
                departure_after=_time_on(day, wanted),
                arrive_by=_time_on(day, until) if until is not None else None,
                limit=limit,
                least_transfers=least_transfers,
            )
        )

    def other_ways(self, found: FoundJourneys) -> list[ScheduledJourney]:
        """Journeys with a change by other lines than those already found."""
        if not found.changes:
            return []
        best = found.changes[0]
        ways = self._planner.find_other_ways_between(
            origin_stop_ids=self._origin,
            destination_stop_ids=self._destination,
            service_date=best.service_date,
            departure_after=_time_on(best.service_date, found.wanted),
            best=best,
        )
        given = {_line_names(journey) for journey in found.changes}
        other_ways: list[ScheduledJourney] = []
        for journey in ways:
            # A direct one belongs to the direct journeys.
            if len(journey.legs) > 1 and _line_names(journey) not in given:
                given.add(_line_names(journey))
                other_ways.append(journey)
        return other_ways

    def after_missed(
        self, journey: ScheduledJourney, missed_leg_index: int
    ) -> ScheduledJourney | None:
        """How to go on when this leg has just left without us; None without a good way."""
        service_date = journey.service_date
        missed_leg = journey.legs[missed_leg_index]
        missed = _absolute_time(service_date, missed_leg.departure_time)
        # Around midnight the next trip may belong to the service day before or after.
        days = [service_date]
        if parse_gtfs_time(missed_leg.departure_time) < _NIGHT_SERVICE_CUTOFF_SECONDS:
            days.append(service_date - timedelta(days=1))
        next_date = service_date + timedelta(days=1)
        window = timedelta(seconds=EARLIEST_JOURNEY_MAX_HORIZON_SECONDS)
        if missed + window >= service_day_start(next_date):
            days.append(next_date)
        candidates = [
            after
            for day in days
            if self._covers(day)
            and (
                after := self._planner.find_journey_after_missed_connection(
                    stop_id=missed_leg.from_stop_id,
                    missed_departure_time=_time_on(day, missed),
                    destination_stop_ids=self._destination,
                    service_date=day,
                    most_legs=len(journey.legs) - missed_leg_index + _MORE_RIDES_AFTER_MISSED,
                )
            )
            is not None
        ]
        return min(
            candidates,
            key=lambda after: _absolute_time(after.service_date, after.arrival_time),
            default=None,
        )

    def _covers(self, service_date: date) -> bool:
        return (
            self._metadata.calendar_min_date <= service_date <= self._metadata.calendar_max_date
        )


def _line_names(journey: ScheduledJourney) -> tuple[str | None, ...]:
    return tuple(leg.route_short_name for leg in journey.legs)


def _by_departure(journeys: list[DirectScheduledJourney]) -> list[DirectScheduledJourney]:
    return sorted(
        journeys,
        key=lambda journey: _absolute_time(journey.service_date, journey.departure_time),
    )


def _each_later(*days: list[ScheduledJourney]) -> list[ScheduledJourney]:
    """The journeys of the service days by arrival, each leaving and arriving later."""
    found = [journeys for journeys in days if journeys]
    if len(found) < 2:
        # Those of one day already are.
        return found[0] if found else []
    kept: list[ScheduledJourney] = []
    last: tuple[datetime, datetime] | None = None
    for arrival, journey in sorted(
        (
            (_absolute_time(journey.service_date, journey.arrival_time), journey)
            for journeys in found
            for journey in journeys
        ),
        key=lambda timed: timed[0],
    ):
        departure = _absolute_time(journey.service_date, journey.departure_time)
        if last is None or (departure > last[0] and arrival > last[1]):
            kept.append(journey)
            last = (departure, arrival)
    return kept


def _time_on(service_date: date, instant: datetime) -> str:
    """The GTFS time of an instant on a service day; before the day begins, its start."""
    seconds = max(0, int((instant - service_day_start(service_date)).total_seconds()))
    return _gtfs_time(seconds)


def _gtfs_time(seconds: int) -> str:
    return f"{seconds // 3600:02d}:{seconds // 60 % 60:02d}:{seconds % 60:02d}"


def _absolute_time(service_date: date, gtfs_time: str) -> datetime:
    """GTFS time measured from noon minus 12 h of the service date in Berlin."""
    return service_day_start(service_date) + timedelta(seconds=parse_gtfs_time(gtfs_time))
