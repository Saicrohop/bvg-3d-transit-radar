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
    gtfs_time_on as _time_on,
    parse_gtfs_time,
    scheduled_instant as _absolute_time,
    service_day_start,
)
from bvg_radar.planning.modes import route_mode
from bvg_radar.planning.snapshot import SnapshotMetadata


# A search before this time of day also covers the previous service day's
# night service (GTFS times past 24:00:00).
_NIGHT_SERVICE_CUTOFF_SECONDS = 6 * 3600
# Journeys arrive at most this long after the wanted time. From the evening on it
# is longer, and the next service day may complete the list.
_DAY_WINDOW = timedelta(seconds=EARLIEST_JOURNEY_MAX_HORIZON_SECONDS)
_EVENING_WINDOW = timedelta(hours=8)
_EVENING_SECONDS = 20 * 3600
# The last trips of a service day end a little before this, at 30:36.
_SERVICE_DAY_END = timedelta(hours=31)
# Journeys with a change shown when no direct one exists, the earliest included.
_TRANSFER_JOURNEY_LIMIT = 4
# After a missed connection, going on may take this many rides more than planned:
# at night the earliest arrival can be a chain of many buses.
_MORE_RIDES_AFTER_MISSED = 2
# With fewer changes a journey may arrive this much after the fastest one or, when
# arriving, leave this much before it.
_FEWER_CHANGES_MARGIN = timedelta(minutes=30)


@dataclass(frozen=True, slots=True)
class SearchOptions:
    """What the passenger asks for besides the stations and the time."""

    fewer_changes: bool = False
    without_bus: bool = False
    estimated_transfers: bool = False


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
        options: SearchOptions = SearchOptions(),
    ) -> None:
        self._planner = planner
        self._metadata = metadata
        self._origin = origin
        self._destination = destination
        self._options = options
        self._without_route_ids = (
            frozenset(
                route_id
                for route_id in planner.route_ids()
                if route_mode(planner.route_details(route_id).route_type) == "bus"
            )
            if options.without_bus
            else frozenset()
        )

    def departing(
        self, service_date: date, departure_after: str, *, direct_limit: int
    ) -> FoundJourneys:
        """Direct journeys, then the earliest arrival and what follows it.

        The service days are merged by instant; each result keeps its
        service_date. Next to direct journeys only the earliest arrival is given.
        With fewer changes, see _departing_with_fewer_changes.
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
        # For fewer changes only the fastest matters here.
        fewer_changes = self._options.fewer_changes
        limit = 1 if fewer_changes else _changes_limit(direct)
        found = self._next_on(days, wanted, None if direct else until, limit)
        changes = _each_later(found, limit)

        next_date: date | None = service_date + timedelta(days=1)
        if not (is_evening and self._covers(next_date)):
            next_date = None
        if next_date is not None:
            # The group shown is the one of tonight: with only changes left, a direct
            # journey of the morning does not take their place. The next day is asked
            # unless enough of tonight comes before all of it: direct journeys that leave
            # before it starts, or changes that arrive before then, which it cannot beat.
            next_day_start = service_day_start(next_date)
            if not direct and not changes:
                days, next_date = [next_date], None
                direct = self._direct_on(days, wanted, direct_limit, until)
                limit = 1 if fewer_changes else _changes_limit(direct)
                changes = _each_later(self._next_on(days, wanted, until, limit), limit)
            elif direct and _count_before(next_day_start, map(_departure, direct)) < direct_limit:
                direct = _by_departure(
                    direct + self._direct_on([next_date], wanted, direct_limit, until)
                )[:direct_limit]
            elif not direct:
                changes = self._go_on_with(next_date, found, wanted, until, limit)
        if fewer_changes:
            return self._departing_with_fewer_changes(
                direct=direct,
                earliest=changes,
                days=days,
                next_date=next_date,
                wanted=wanted,
                until=until,
                direct_limit=direct_limit,
            )
        return FoundJourneys(direct, changes, wanted, until)

    def _go_on_with(
        self,
        next_date: date,
        found: list[Sequence[ScheduledJourney]],
        wanted: datetime,
        until: datetime,
        limit: int,
        most_transfers: int | None = None,
    ) -> list[ScheduledJourney]:
        """The changes found for tonight, completed with those of the next service day."""
        changes = _each_later(found, limit)
        if _count_before(service_day_start(next_date), map(_arrival, changes)) >= limit:
            return changes
        if limit == 1 and changes:
            # Only an earlier arrival can take its place.
            until = min(until, _arrival(changes[0]))
        tomorrow = self._next_on(
            [next_date], wanted, until, limit, least_transfers=1, most_transfers=most_transfers
        )
        return _each_later([*found, *tomorrow], limit)

    def _departing_with_fewer_changes(
        self,
        *,
        direct: list[DirectScheduledJourney],
        earliest: list[ScheduledJourney],
        days: list[date],
        next_date: date | None,
        wanted: datetime,
        until: datetime,
        direct_limit: int,
    ) -> FoundJourneys:
        """The direct journeys alone when one listed arrives soon after the fastest.

        Otherwise the smallest number of changes that does is the most that any
        journey given has. ``next_date`` is the service day that may complete the list.
        """
        if not direct and not earliest:
            return FoundJourneys([], [], wanted, until)
        soon = min(map(_arrival, chain(direct, earliest))) + _FEWER_CHANGES_MARGIN
        near_days = days
        if next_date is not None and soon >= service_day_start(next_date):
            near_days = [*days, next_date]
            if not direct:
                tomorrow = self._direct_on([next_date], wanted, direct_limit, max(until, soon))
                if any(_arrival(journey) <= soon for journey in tomorrow):
                    direct = tomorrow
        if any(_arrival(journey) <= soon for journey in direct):
            return FoundJourneys(direct, [], wanted, until)
        # A direct journey that the list does not reach is not seen, not even when it is
        # the fastest: from here on only journeys with a change count.
        if not earliest[0].transfers:
            earliest = _each_later(
                self._next_on(near_days, wanted, soon, 1, least_transfers=1), 1
            )
            if not earliest:
                return FoundJourneys(direct, [], wanted, until)
        [first] = earliest
        first_arrival, most_transfers = _arrival(first), len(first.transfers)
        for transfers in range(1, most_transfers):
            fewer = _each_later(
                self._next_on(
                    near_days,
                    wanted,
                    soon,
                    1,
                    least_transfers=1,
                    most_transfers=transfers,
                    first_arrival=first_arrival,
                ),
                1,
            )
            if fewer:
                [first], most_transfers = fewer, transfers
                break
        # It may arrive a little after the window.
        until = max(until, _arrival(first))
        if direct:
            return FoundJourneys(direct, [first], wanted, until)
        limit = _TRANSFER_JOURNEY_LIMIT
        found = self._next_on(days, wanted, until, limit, most_transfers=most_transfers)
        if next_date is None:
            changes = _each_later(found, limit)
        else:
            changes = self._go_on_with(next_date, found, wanted, until, limit, most_transfers)
        return FoundJourneys([], changes, wanted, until)

    def arriving(
        self, service_date: date, arrival_by: str, *, direct_limit: int
    ) -> FoundJourneys:
        """The last direct journeys that arrive in time, and the latest departure.

        The mirror of departing: next to direct journeys only the latest departure
        is given, without them that one and the ones worth taking before it. Fewer
        changes are the mirror too.
        """
        wanted = _absolute_time(service_date, arrival_by)
        since = wanted - _DAY_WINDOW
        if not set(self._origin).isdisjoint(self._destination):
            return FoundJourneys([], [], since, wanted, is_arrival=True)
        days = service_days_between(self._metadata, service_date, since, wanted)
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
                    without_route_ids=self._without_route_ids,
                )
                for day in days
            ),
            key=_latest_departure_first,
        )[:direct_limit]
        if self._options.fewer_changes:
            changes = self._arriving_with_fewer_changes(direct, days, wanted)
        else:
            changes = self._latest_on(days, wanted, _changes_limit(direct))
        return FoundJourneys(direct, changes, since, wanted, is_arrival=True)

    def _arriving_with_fewer_changes(
        self, direct: list[DirectScheduledJourney], days: list[date], wanted: datetime
    ) -> list[ScheduledJourney]:
        """What to give beside the direct journeys, as in _departing_with_fewer_changes."""
        latest = self._latest_on(days, wanted, 1)
        if not latest:
            return []
        [fastest] = latest
        soon_before = _departure(fastest) - _FEWER_CHANGES_MARGIN
        # The first direct journey is the last to leave.
        if direct and _departure(direct[0]) >= soon_before:
            return []
        limit = _changes_limit(direct)
        first, most_transfers = latest, len(fastest.transfers)
        for transfers in range(1, most_transfers):
            fewer = self._latest_on(
                days, wanted, limit, since=soon_before, most_transfers=transfers
            )
            if fewer:
                first, most_transfers = fewer, transfers
                break
        # In half an hour there may already be as many as the list has.
        if len(first) == limit:
            return first
        return self._latest_on(
            days,
            wanted,
            limit,
            most_transfers=most_transfers,
            last_departure=_departure(first[0]),
        )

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
                    without_route_ids=self._without_route_ids,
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
        most_transfers: int | None = None,
        first_arrival: datetime | None = None,
    ) -> list[Sequence[ScheduledJourney]]:
        """The earliest arrival of each service day and what follows it, for _each_later.

        ``first_arrival`` is known when none arrives before it.
        """
        found: list[Sequence[ScheduledJourney]] = []
        for day in days:
            journeys = self._planner.find_next_journeys_between(
                origin_stop_ids=self._origin,
                destination_stop_ids=self._destination,
                service_date=day,
                departure_after=_time_on(day, wanted),
                arrive_by=_time_on(day, until) if until is not None else None,
                limit=limit,
                least_transfers=least_transfers,
                most_transfers=most_transfers,
                without_route_ids=self._without_route_ids,
                with_estimates=self._options.estimated_transfers,
                first_arrival=_time_on(day, first_arrival) if first_arrival is not None else None,
                with_variants=True,
            )
            found.append(journeys)
            if limit == 1 and journeys:
                # On another day only an earlier arrival can take its place.
                until = _arrival(journeys[0])
        return found

    def _latest_on(
        self,
        days: list[date],
        wanted: datetime,
        limit: int,
        *,
        since: datetime | None = None,
        most_transfers: int | None = None,
        last_departure: datetime | None = None,
    ) -> list[ScheduledJourney]:
        """The latest departure of these service days and what comes before it.

        ``last_departure`` is known when none leaves after it.
        """
        found: list[Sequence[ScheduledJourney]] = []
        for day in days:
            journeys = self._planner.find_latest_journeys_between(
                origin_stop_ids=self._origin,
                destination_stop_ids=self._destination,
                service_date=day,
                arrive_by=_time_on(day, wanted),
                depart_from=_time_on(day, since) if since is not None else None,
                limit=limit,
                most_transfers=most_transfers,
                without_route_ids=self._without_route_ids,
                with_estimates=self._options.estimated_transfers,
                last_departure=(
                    _time_on(day, last_departure) if last_departure is not None else None
                ),
            )
            found.append(journeys)
            if limit == 1 and journeys:
                # On another day only a later departure can take its place.
                since = _departure(journeys[0])
        return _each_earlier(found, limit)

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
            most_transfers=len(best.transfers) if self._options.fewer_changes else None,
            without_route_ids=self._without_route_ids,
            with_estimates=self._options.estimated_transfers,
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
        """How to go on when this leg has just left without us; None without a good way.

        Here the time counts: fewer changes are not asked for.
        """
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
                    without_route_ids=self._without_route_ids,
                    with_estimates=self._options.estimated_transfers,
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
        return _is_covered(self._metadata, service_date)


def service_days_between(
    metadata: SnapshotMetadata, service_date: date, since: datetime, until: datetime
) -> list[date]:
    """This service day and those next to it that run in the window, if in the timetable."""
    days = [service_date]
    previous_date = service_date - timedelta(days=1)
    # On all but the two nights when the clock changes: a window that starts before 07:00.
    if since < service_day_start(previous_date) + _SERVICE_DAY_END and _is_covered(
        metadata, previous_date
    ):
        days.append(previous_date)
    next_date = service_date + timedelta(days=1)
    # 24:30 is in the next day too.
    if until >= service_day_start(next_date) and _is_covered(metadata, next_date):
        days.append(next_date)
    return days


def _is_covered(metadata: SnapshotMetadata, service_date: date) -> bool:
    return metadata.calendar_min_date <= service_date <= metadata.calendar_max_date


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

    Each day was searched for ``limit`` journeys, with their variants. There may be
    fewer than that here, but never one after a gap.
    """
    found = [_one_for_each_arrival(journeys) for journeys in days if journeys]
    if len(found) < 2:
        return found[0][:limit] if found else []
    kept = _one_for_each_arrival(chain(*days))
    # A day with as many as asked for may go on after its last one: from there on
    # something could be missing. The earliest arrival of all is right in any case.
    known_until = [_departure(journeys[-1]) for journeys in found if len(journeys) >= limit]
    # A day also passed over what leaves before its own choices. Where the last one kept
    # by then leaves earlier than such a choice, something could be missing too.
    for journey in chain(*found):
        last_kept = max(_departure(one) for one in kept if _arrival(one) <= _arrival(journey))
        if last_kept < _departure(journey):
            known_until.append(last_kept)
    if known_until:
        kept[1:] = [
            journey for journey in kept[1:] if _departure(journey) <= min(known_until)
        ]
    return kept[:limit]


def _one_for_each_arrival(journeys: Iterable[ScheduledJourney]) -> list[ScheduledJourney]:
    """By arrival, each leaving later than the one before it; of the same arrival the
    one with the fewest changes, and of these the last to leave. None that another one
    beats, even one that is not kept."""
    kept: list[ScheduledJourney] = []
    passed_over: list[ScheduledJourney] = []
    for journey in sorted(
        journeys, key=lambda one: (_arrival(one), len(one.legs), -_departure(one).timestamp())
    ):
        is_later = not kept or (
            _departure(journey) > _departure(kept[-1]) and _arrival(journey) > _arrival(kept[-1])
        )
        # Those passed over arrive no later.
        if is_later and not any(
            _departure(other) >= _departure(journey) and len(other.legs) <= len(journey.legs)
            for other in passed_over
        ):
            kept.append(journey)
        else:
            passed_over.append(journey)
    return kept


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
