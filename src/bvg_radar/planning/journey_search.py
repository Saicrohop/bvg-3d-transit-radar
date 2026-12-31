"""The rules that turn searches of single service days into one answer."""

from __future__ import annotations

from collections.abc import Iterable, Sequence
from dataclasses import dataclass
from datetime import date, datetime, timedelta
from itertools import chain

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
# Journeys arrive at most this long after the wanted time. From the evening on it
# is longer, and the next service day may complete the list.
_DAY_WINDOW = timedelta(seconds=EARLIEST_JOURNEY_MAX_HORIZON_SECONDS)
_EVENING_WINDOW = timedelta(hours=8)
_EVENING_SECONDS = 20 * 3600
# 999:59:59, the last time that parse_gtfs_time reads and a request can ask for.
_LAST_GTFS_SECONDS = 1000 * 3600 - 1
# The last trips of a service day end a little before this, at 30:36.
_SERVICE_DAY_END = timedelta(hours=31)
# Journeys with a change shown when no direct one exists, the earliest included.
_TRANSFER_JOURNEY_LIMIT = 4
# After a missed connection, going on may take this many rides more than planned:
# at night the earliest arrival can be a chain of many buses.
_MORE_RIDES_AFTER_MISSED = 2


@dataclass(frozen=True, slots=True)
class FoundJourneys:
    """Direct journeys, then the earliest arrival and what follows it.

    When arriving, both have the latest departure first.
    """

    direct: list[DirectScheduledJourney]
    # The first may have a single ride, which the API does not show.
    changes: list[ScheduledJourney]
    # The window: it starts or, when arriving, ends at the instant asked for.
    since: datetime
    until: datetime
    is_arrival: bool = False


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
        time_of_day = parse_gtfs_time(departure_after)
        is_evening = time_of_day >= _EVENING_SECONDS
        wanted = _absolute_time(service_date, departure_after)
        until = wanted + (_EVENING_WINDOW if is_evening else _DAY_WINDOW)
        # Overlapping sides (same station or shared platform) have no
        # journey, matching the single-stop origin == destination result.
        if not set(self._origin).isdisjoint(self._destination):
            return FoundJourneys([], [], wanted, until)
        days = [service_date]
        previous_date = service_date - timedelta(days=1)
        if time_of_day < _NIGHT_SERVICE_CUTOFF_SECONDS and self._covers(previous_date):
            days.append(previous_date)
        direct = self._direct_on(days, wanted, direct_limit)
        # Next to direct journeys the usual window is enough. Without them, all that
        # is left of tonight comes before the next day.
        changes = self._next_on(days, wanted, None if direct else until, _changes_limit(direct))

        next_date = service_date + timedelta(days=1)
        if is_evening and self._covers(next_date):
            # The group shown is the one of tonight: with only changes left, a direct
            # journey of the morning does not take their place. The next day is asked
            # unless enough of tonight comes before all of it: direct journeys that leave
            # before it starts, or changes that arrive before then, which it cannot beat.
            next_day_start = service_day_start(next_date)
            if not direct and not changes:
                direct = self._direct_on([next_date], wanted, direct_limit, until)
                changes = self._next_on([next_date], wanted, until, _changes_limit(direct))
            elif direct and _count_before(next_day_start, map(_departure, direct)) < direct_limit:
                direct = _by_departure(
                    direct + self._direct_on([next_date], wanted, direct_limit, until)
                )[:direct_limit]
            elif (
                not direct
                and _count_before(next_day_start, map(_arrival, changes))
                < _TRANSFER_JOURNEY_LIMIT
            ):
                tomorrow = self._next_on(
                    [next_date], wanted, until, _TRANSFER_JOURNEY_LIMIT, least_transfers=1
                )
                changes = _each_later([changes, tomorrow], _TRANSFER_JOURNEY_LIMIT)
        return FoundJourneys(direct, changes, wanted, until)

    def arriving(
        self, service_date: date, arrival_by: str, *, direct_limit: int
    ) -> FoundJourneys:
        """The last direct journeys that arrive in time, and the latest departure.

        The mirror of departing: next to direct journeys only the latest departure
        is given, without them that one and the ones worth taking before it.
        """
        wanted = _absolute_time(service_date, arrival_by)
        since = wanted - _DAY_WINDOW
        if not set(self._origin).isdisjoint(self._destination):
            return FoundJourneys([], [], since, wanted, is_arrival=True)
        days = [service_date]
        previous_date = service_date - timedelta(days=1)
        # On all but the two nights when the clock changes: before 11:00.
        if since < service_day_start(previous_date) + _SERVICE_DAY_END and self._covers(
            previous_date
        ):
            days.append(previous_date)
        next_date = service_date + timedelta(days=1)
        # 24:30 is in the next day too.
        if wanted >= service_day_start(next_date) and self._covers(next_date):
            days.append(next_date)
        direct = sorted(
            chain.from_iterable(
                self._planner.find_direct_journeys_between(
                    origin_stop_ids=self._origin,
                    destination_stop_ids=self._destination,
                    service_date=day,
                    departure_after=_time_on(day, since),
                    arrive_by=_time_on(day, wanted),
                    limit=direct_limit,
                    latest_first=True,
                )
                for day in days
            ),
            key=_latest_departure_first,
        )[:direct_limit]
        limit = _changes_limit(direct)
        changes = _each_earlier(
            [
                self._planner.find_latest_journeys_between(
                    origin_stop_ids=self._origin,
                    destination_stop_ids=self._destination,
                    service_date=day,
                    arrive_by=_time_on(day, wanted),
                    limit=limit,
                )
                for day in days
            ],
            limit,
        )
        return FoundJourneys(direct, changes, since, wanted, is_arrival=True)

    def _direct_on(
        self, days: list[date], wanted: datetime, limit: int, until: datetime | None = None
    ) -> list[DirectScheduledJourney]:
        """The first direct journeys of these service days."""
        return _by_departure(
            [
                journey
                for day in days
                for journey in self._planner.find_direct_journeys_between(
                    origin_stop_ids=self._origin,
                    destination_stop_ids=self._destination,
                    service_date=day,
                    departure_after=_time_on(day, wanted),
                    arrive_by=_time_on(day, until) if until is not None else None,
                    limit=limit,
                )
            ]
        )[:limit]

    def _next_on(
        self,
        days: list[date],
        wanted: datetime,
        until: datetime | None,
        limit: int,
        least_transfers: int = 0,
    ) -> list[ScheduledJourney]:
        """The earliest arrival of these service days and what follows it."""
        return _each_later(
            [
                self._planner.find_next_journeys_between(
                    origin_stop_ids=self._origin,
                    destination_stop_ids=self._destination,
                    service_date=day,
                    departure_after=_time_on(day, wanted),
                    arrive_by=_time_on(day, until) if until is not None else None,
                    limit=limit,
                    least_transfers=least_transfers,
                )
                for day in days
            ],
            limit,
        )

    def other_ways(self, found: FoundJourneys) -> list[ScheduledJourney]:
        """Journeys with a change by other lines than those already found."""
        if not found.changes:
            return []
        best = found.changes[0]
        until = _time_on(best.service_date, found.until)
        ways = self._planner.find_other_ways_between(
            origin_stop_ids=self._origin,
            destination_stop_ids=self._destination,
            service_date=best.service_date,
            departure_after=_time_on(best.service_date, found.since),
            window_end=None if found.is_arrival else until,
            arrive_by=until if found.is_arrival else None,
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
        if missed + _DAY_WINDOW >= service_day_start(next_date):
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
            key=_arrival,
            default=None,
        )

    def _covers(self, service_date: date) -> bool:
        return (
            self._metadata.calendar_min_date <= service_date <= self._metadata.calendar_max_date
        )


def _line_names(journey: ScheduledJourney) -> tuple[str | None, ...]:
    return tuple(leg.route_short_name for leg in journey.legs)


def _departure(journey: DirectScheduledJourney | ScheduledJourney) -> datetime:
    return _absolute_time(journey.service_date, journey.departure_time)


def _arrival(journey: DirectScheduledJourney | ScheduledJourney) -> datetime:
    return _absolute_time(journey.service_date, journey.arrival_time)


def _by_departure(journeys: list[DirectScheduledJourney]) -> list[DirectScheduledJourney]:
    return sorted(journeys, key=_departure)


def _latest_departure_first(
    journey: DirectScheduledJourney | ScheduledJourney,
) -> tuple[float, datetime]:
    return -_departure(journey).timestamp(), _arrival(journey)


def _count_before(instant: datetime, times: Iterable[datetime]) -> int:
    return sum(time < instant for time in times)


def _changes_limit(direct: list[DirectScheduledJourney]) -> int:
    return 1 if direct else _TRANSFER_JOURNEY_LIMIT


def _each_later(
    days: Sequence[Sequence[ScheduledJourney]], limit: int
) -> list[ScheduledJourney]:
    """The journeys of the service days by arrival, each leaving and arriving later.

    Each day was searched for ``limit`` journeys. There may be fewer than that here,
    but never one after a gap.
    """
    found = [journeys for journeys in days if journeys]
    if len(found) < 2:
        # Those of one day already are in order.
        return list(found[0]) if found else []
    # Of those that arrive at the same time the last to leave stays, so it goes first.
    by_departure = sorted(chain(*found), key=_departure, reverse=True)
    kept: list[ScheduledJourney] = []
    for journey in sorted(by_departure, key=_arrival):
        if not kept or _departure(journey) > _departure(kept[-1]):
            kept.append(journey)
    # A day with as many as asked for may go on after its last one: from there on
    # something could be missing. The earliest arrival of all is right in any case.
    known_until = [_departure(journeys[-1]) for journeys in found if len(journeys) >= limit]
    if known_until:
        kept[1:] = [
            journey for journey in kept[1:] if _departure(journey) <= min(known_until)
        ]
    return kept[:limit]


def _each_earlier(
    days: Sequence[Sequence[ScheduledJourney]], limit: int
) -> list[ScheduledJourney]:
    """The journeys of the service days, the latest departure first, each next one
    leaving and arriving earlier.

    Each day was searched for ``limit`` journeys. There may be fewer than that here,
    but never one after a gap.
    """
    found = [journeys for journeys in days if journeys]
    if len(found) < 2:
        return list(found[0]) if found else []
    kept: list[ScheduledJourney] = []
    for journey in sorted(
        chain(*found), key=lambda one: (*_latest_departure_first(one), len(one.legs))
    ):
        if not kept or _arrival(journey) < _arrival(kept[-1]):
            kept.append(journey)
    # A day with as many as asked for may go on before its last one: from there back
    # something could be missing. The latest departure of all is right in any case.
    known_from = [_arrival(journeys[-1]) for journeys in found if len(journeys) >= limit]
    if known_from:
        kept[1:] = [journey for journey in kept[1:] if _arrival(journey) >= max(known_from)]
    return kept[:limit]


def _time_on(service_date: date, instant: datetime) -> str:
    """The GTFS time of an instant on a service day; before the day begins, its start."""
    seconds = int((instant - service_day_start(service_date)).total_seconds())
    return _gtfs_time(min(max(0, seconds), _LAST_GTFS_SECONDS))


def _gtfs_time(seconds: int) -> str:
    return f"{seconds // 3600:02d}:{seconds // 60 % 60:02d}:{seconds % 60:02d}"


def _absolute_time(service_date: date, gtfs_time: str) -> datetime:
    """GTFS time measured from noon minus 12 h of the service date in Berlin."""
    return service_day_start(service_date) + timedelta(seconds=parse_gtfs_time(gtfs_time))
