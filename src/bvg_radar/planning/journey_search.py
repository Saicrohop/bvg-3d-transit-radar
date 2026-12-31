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
# night service (GTFS times past 24:00:00), e.g. 00:30:00 -> 24:30:00.
_NIGHT_SERVICE_CUTOFF_SECONDS = 6 * 3600
_SECONDS_PER_DAY = 24 * 3600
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
    # The service days searched, each with the time its search started from.
    queries: tuple[tuple[date, str], ...]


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

        The service days are merged by absolute time; each result keeps its
        service_date. Next to direct journeys only the earliest arrival is given.
        """
        queries = self._service_day_queries(service_date, departure_after)
        # Overlapping sides (same station or shared platform) have no
        # journey, matching the single-stop origin == destination result.
        if not set(self._origin).isdisjoint(self._destination):
            return FoundJourneys([], [], queries)
        direct_journeys: list[DirectScheduledJourney] = []
        for query_date, query_departure_after in queries:
            direct_journeys.extend(
                self._planner.find_direct_journeys_between(
                    origin_stop_ids=self._origin,
                    destination_stop_ids=self._destination,
                    service_date=query_date,
                    departure_after=query_departure_after,
                    limit=direct_limit,
                )
            )
        direct_journeys.sort(
            key=lambda journey: _absolute_time(journey.service_date, journey.departure_time)
        )
        journey_limit = 1 if direct_journeys else _TRANSFER_JOURNEY_LIMIT
        candidates = [
            journey
            for query_date, query_departure_after in queries
            for journey in self._planner.find_next_journeys_between(
                origin_stop_ids=self._origin,
                destination_stop_ids=self._destination,
                service_date=query_date,
                departure_after=query_departure_after,
                limit=journey_limit,
            )
        ]
        candidates.sort(
            key=lambda journey: _absolute_time(journey.service_date, journey.arrival_time)
        )
        next_journeys: list[ScheduledJourney] = []
        for journey in candidates:
            # Between two service days too, each next one has to depart later.
            if not next_journeys or _absolute_time(
                journey.service_date, journey.departure_time
            ) > _absolute_time(next_journeys[-1].service_date, next_journeys[-1].departure_time):
                next_journeys.append(journey)
        return FoundJourneys(
            direct_journeys[:direct_limit], next_journeys[:journey_limit], queries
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
            departure_after=dict(found.queries)[best.service_date],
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
        missed_seconds = parse_gtfs_time(missed_leg.departure_time)
        # Around midnight the next trip may belong to the service day before or after.
        queries = [(service_date, missed_seconds)]
        if missed_seconds < _NIGHT_SERVICE_CUTOFF_SECONDS:
            queries.append(
                (service_date - timedelta(days=1), missed_seconds + _SECONDS_PER_DAY)
            )
        if missed_seconds + EARLIEST_JOURNEY_MAX_HORIZON_SECONDS >= _SECONDS_PER_DAY:
            queries.append(
                (service_date + timedelta(days=1), max(missed_seconds - _SECONDS_PER_DAY, 0))
            )
        candidates = [
            after
            for query_date, query_seconds in queries
            if self._covers(query_date)
            and (
                after := self._planner.find_journey_after_missed_connection(
                    stop_id=missed_leg.from_stop_id,
                    missed_departure_time=_gtfs_time(query_seconds),
                    destination_stop_ids=self._destination,
                    service_date=query_date,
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

    def _service_day_queries(
        self, service_date: date, departure_after: str
    ) -> tuple[tuple[date, str], ...]:
        """The requested service day, plus the previous one's night service.

        Before 06:00 a trip of the previous service day (GTFS time past 24:00:00)
        may still depart; it is searched from departure_after + 24 h when the
        previous day is inside the snapshot coverage.
        """
        queries = ((service_date, departure_after),)
        departure_seconds = parse_gtfs_time(departure_after)
        previous_date = service_date - timedelta(days=1)
        if departure_seconds < _NIGHT_SERVICE_CUTOFF_SECONDS and self._covers(previous_date):
            queries += ((previous_date, _gtfs_time(departure_seconds + _SECONDS_PER_DAY)),)
        return queries

    def _covers(self, service_date: date) -> bool:
        return (
            self._metadata.calendar_min_date <= service_date <= self._metadata.calendar_max_date
        )


def _line_names(journey: ScheduledJourney) -> tuple[str | None, ...]:
    return tuple(leg.route_short_name for leg in journey.legs)


def _gtfs_time(seconds: int) -> str:
    return f"{seconds // 3600:02d}:{seconds // 60 % 60:02d}:{seconds % 60:02d}"


def _absolute_time(service_date: date, gtfs_time: str) -> datetime:
    """GTFS time measured from noon minus 12 h of the service date in Berlin."""
    return service_day_start(service_date) + timedelta(seconds=parse_gtfs_time(gtfs_time))
