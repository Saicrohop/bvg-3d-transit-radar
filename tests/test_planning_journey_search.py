import csv
import random
from collections.abc import Mapping, Sequence
from datetime import date
from pathlib import Path

import pytest

from bvg_radar.planning.journey_search import FoundJourneys, JourneySearch, SearchOptions
from bvg_radar.planning.local_gtfs import (
    DirectScheduledJourney,
    LocalGtfsSchedulePlanner,
    ScheduledJourney,
)
from bvg_radar.planning.snapshot import SnapshotMetadata

MONDAY = date(2026, 11, 2)
TUESDAY = date(2026, 11, 3)
# The clock goes back in the night to this Sunday, and forward in the night to the other.
AUTUMN_SATURDAY, AUTUMN_SUNDAY = date(2026, 10, 24), date(2026, 10, 25)
SPRING_SATURDAY, SPRING_SUNDAY = date(2027, 3, 27), date(2027, 3, 28)
_WEEKDAYS = ("monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday")

# Line, weekday, and the calls as "stop HH:MM". A and B are the two sides, T to Z a change.
Trip = tuple[str, str, str]


def _write_rows(path: Path, columns: Sequence[str], rows: Sequence[Sequence[str]]) -> None:
    with path.open("w", encoding="utf-8", newline="") as stream:
        csv.writer(stream).writerows([columns, *rows])


def _planner(
    directory: Path, *trips: Trip, route_types: Mapping[str, str] | None = None
) -> LocalGtfsSchedulePlanner:
    """The lines are buses unless ``route_types`` says otherwise."""
    _write_rows(
        directory / "calendar.txt",
        ["service_id", *_WEEKDAYS, "start_date", "end_date"],
        [
            [day, *("1" if day == other else "0" for other in _WEEKDAYS), "20261001", "20270430"]
            for day in _WEEKDAYS
        ],
    )
    _write_rows(directory / "calendar_dates.txt", ["service_id", "date", "exception_type"], [])
    _write_rows(
        directory / "routes.txt",
        ["route_id", "route_short_name", "route_type"],
        [
            [line, line, (route_types or {}).get(line, "700")]
            for line in sorted({line for line, _, _ in trips})
        ],
    )
    _write_rows(
        directory / "stops.txt",
        ["stop_id", "stop_name", "location_type", "parent_station", "platform_code"],
        [[stop_id, stop_id, "0", "", ""] for stop_id in "ABTUVWXYZ"],
    )
    _write_rows(
        directory / "transfers.txt",
        ["from_stop_id", "to_stop_id", "transfer_type", "min_transfer_time"],
        [[stop_id, stop_id, "2", "120"] for stop_id in "TUVWXYZ"],
    )
    _write_rows(
        directory / "trips.txt",
        ["route_id", "service_id", "trip_id", "trip_headsign", "direction_id"],
        [[line, day, str(index), "", "0"] for index, (line, day, _) in enumerate(trips)],
    )
    _write_rows(
        directory / "stop_times.txt",
        [
            "trip_id", "stop_id", "stop_sequence", "arrival_time", "departure_time",
            "pickup_type", "drop_off_type",
        ],
        [
            [str(index), stop_id, str(sequence), f"{time}:00", f"{time}:00", "0", "0"]
            for index, (_, _, calls) in enumerate(trips)
            for sequence, (stop_id, time) in enumerate(
                call.split() for call in calls.split(", ")
            )
        ],
    )
    return LocalGtfsSchedulePlanner(directory)


def _search(
    planner: LocalGtfsSchedulePlanner,
    *,
    first_day: date = date(2026, 10, 1),
    last_day: date = date(2027, 4, 30),
    options: SearchOptions = SearchOptions(),
) -> JourneySearch:
    metadata = SnapshotMetadata("0" * 64, "2026-10-01T00:00:00Z", first_day, last_day)
    return JourneySearch(planner, metadata, origin=("A",), destination=("B",), options=options)


def _times(
    journeys: Sequence[DirectScheduledJourney | ScheduledJourney],
) -> list[tuple[date, str, str]]:
    return [
        (journey.service_date, journey.departure_time[:5], journey.arrival_time[:5])
        for journey in journeys
    ]


def _count_searches(
    monkeypatch: pytest.MonkeyPatch, planner: LocalGtfsSchedulePlanner
) -> list[tuple[str, date]]:
    """The searches asked of the planner from now on, as (direct or next, service day)."""
    asked: list[tuple[str, date]] = []
    for name in ("find_direct_journeys_between", "find_next_journeys_between"):

        def counted(
            name: str = name, search: object = getattr(planner, name), **request: object
        ) -> object:
            asked.append((name.split("_")[1], request["service_date"]))  # type: ignore[arg-type]
            return search(**request)  # type: ignore[operator]

        monkeypatch.setattr(planner, name, counted)
    return asked


def test_at_night_the_next_service_day_completes_the_direct_journeys(tmp_path: Path) -> None:
    planner = _planner(
        tmp_path,
        ("N1", "monday", "A 23:55, B 24:15"),
        ("N1", "tuesday", "A 04:30, B 04:50"),
        ("N1", "tuesday", "A 04:50, B 05:10"),
    )

    found = _search(planner).departing(MONDAY, "23:50:00", direct_limit=5)

    assert _times(found.direct) == [
        (MONDAY, "23:55", "24:15"),
        (TUESDAY, "04:30", "04:50"),
        (TUESDAY, "04:50", "05:10"),
    ]
    # Next to direct journeys only the earliest arrival is given.
    assert _times(found.changes) == [(MONDAY, "23:55", "24:15")]


def test_direct_journeys_of_two_days_are_ordered_by_instant_before_the_limit(
    tmp_path: Path,
) -> None:
    planner = _planner(
        tmp_path,
        ("N1", "monday", "A 28:40, B 29:00"),
        ("N1", "tuesday", "A 04:30, B 04:50"),
        ("N1", "tuesday", "A 04:35, B 04:55"),
        ("N1", "tuesday", "A 04:50, B 05:10"),
    )

    found = _search(planner).departing(MONDAY, "23:50:00", direct_limit=3)
    assert _times(found.direct) == [
        (TUESDAY, "04:30", "04:50"),
        (TUESDAY, "04:35", "04:55"),
        (MONDAY, "28:40", "29:00"),
    ]

    # Nothing between the first and the last one given is left out.
    found = _search(planner).departing(MONDAY, "23:50:00", direct_limit=2)
    assert _times(found.direct) == [(TUESDAY, "04:30", "04:50"), (TUESDAY, "04:35", "04:55")]


def test_a_direct_journey_of_the_next_morning_does_not_replace_the_changes(
    tmp_path: Path,
) -> None:
    planner = _planner(
        tmp_path,
        ("N1", "monday", "A 23:55, X 24:05"),
        ("N2", "monday", "X 24:10, B 24:20"),
        # As many as a search gives, and each faster than the changes after it.
        *(("D", "tuesday", f"A 04:{minute}, B 04:{minute + 5}") for minute in (20, 25, 30, 35)),
        ("N1", "tuesday", "A 04:40, X 04:50"),
        ("N2", "tuesday", "X 04:55, B 05:10"),
        ("N1", "tuesday", "A 05:00, X 05:10"),
        ("N2", "tuesday", "X 05:15, B 05:30"),
    )

    found = _search(planner).departing(MONDAY, "23:50:00", direct_limit=5)

    assert found.direct == []
    assert _times(found.changes) == [
        (MONDAY, "23:55", "24:20"),
        (TUESDAY, "04:40", "05:10"),
        (TUESDAY, "05:00", "05:30"),
    ]
    assert all(len(journey.legs) == 2 for journey in found.changes)


def test_changes_are_filled_up_to_four_each_leaving_and_arriving_later(tmp_path: Path) -> None:
    planner = _planner(
        tmp_path,
        ("N1", "monday", "A 23:52, X 24:00"),
        ("N2", "monday", "X 24:05, B 24:20"),
        # Leaves before the first one of Tuesday and arrives after it.
        ("N1", "monday", "A 23:55, X 24:30"),
        ("N2", "monday", "X 24:40, B 25:30"),
        *(
            trip
            for hour in ("00", "01", "02", "03")
            for trip in (
                ("N1", "tuesday", f"A {hour}:10, X {hour}:20"),
                ("N2", "tuesday", f"X {hour}:25, B {hour}:40"),
            )
        ),
    )

    found = _search(planner).departing(MONDAY, "23:50:00", direct_limit=5)

    assert _times(found.changes) == [
        (MONDAY, "23:52", "24:20"),
        (TUESDAY, "00:10", "00:40"),
        (TUESDAY, "01:10", "01:40"),
        (TUESDAY, "02:10", "02:40"),
    ]


def _change(day: str, departure: str, arrival: str) -> tuple[Trip, Trip]:
    """A journey with one change, a few minutes after its departure."""
    hours, minutes = map(int, departure.split(":"))
    change, leaves = (
        f"{total // 60:02d}:{total % 60:02d}"
        for total in (hours * 60 + minutes + 5, hours * 60 + minutes + 10)
    )
    return ("N1", day, f"A {departure}, X {change}"), ("N2", day, f"X {leaves}, B {arrival}")


def test_changes_of_tonight_come_before_those_of_the_next_day(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    planner = _planner(
        tmp_path,
        *_change("monday", "20:10", "21:10"),
        *_change("monday", "23:10", "24:10"),
        *_change("monday", "24:10", "25:10"),
        *_change("tuesday", "02:50", "03:50"),
    )
    asked = _count_searches(monkeypatch, planner)

    found = _search(planner).departing(MONDAY, "20:00:00", direct_limit=5)

    assert _times(found.changes) == [
        (MONDAY, "20:10", "21:10"),
        (MONDAY, "23:10", "24:10"),
        (MONDAY, "24:10", "25:10"),
        (TUESDAY, "02:50", "03:50"),
    ]
    assert asked == [("direct", MONDAY), ("next", MONDAY), ("next", TUESDAY)]


def test_a_late_change_of_tonight_decides_the_group(tmp_path: Path) -> None:
    planner = _planner(
        tmp_path,
        *_change("monday", "24:10", "25:10"),
        *_change("tuesday", "02:50", "03:50"),
        ("D", "tuesday", "A 03:00, B 03:20"),
    )

    found = _search(planner).departing(MONDAY, "20:00:00", direct_limit=5)

    assert found.direct == []
    assert _times(found.changes) == [(MONDAY, "24:10", "25:10"), (TUESDAY, "02:50", "03:50")]


@pytest.mark.parametrize(
    ("departure_after", "monday", "tuesday", "expected"),
    [
        (
            "23:50:00",
            [("28:10", "28:40"), ("28:40", "29:10"), ("29:30", "30:00"), ("30:30", "31:00")],
            [("00:30", "01:00")],
            [
                (TUESDAY, "00:30", "01:00"),
                (MONDAY, "28:10", "28:40"),
                (MONDAY, "28:40", "29:10"),
                (MONDAY, "29:30", "30:00"),
            ],
        ),
        (
            "23:50:00",
            [("23:55", "24:25"), ("28:30", "29:00"), ("29:30", "30:00"), ("30:30", "31:00")],
            [("00:30", "01:00"), ("04:35", "05:20")],
            [
                (MONDAY, "23:55", "24:25"),
                (TUESDAY, "00:30", "01:00"),
                (MONDAY, "28:30", "29:00"),
                (TUESDAY, "04:35", "05:20"),
            ],
        ),
        (
            "20:00:00",
            [("20:10", "21:10"), ("23:10", "24:10"), ("24:10", "25:10"), ("26:55", "27:55")],
            [("01:50", "02:50")],
            [
                (MONDAY, "20:10", "21:10"),
                (MONDAY, "23:10", "24:10"),
                (MONDAY, "24:10", "25:10"),
                (TUESDAY, "01:50", "02:50"),
            ],
        ),
    ],
)
def test_full_changes_past_midnight_do_not_hide_those_of_the_next_day(
    tmp_path: Path,
    departure_after: str,
    monday: list[tuple[str, str]],
    tuesday: list[tuple[str, str]],
    expected: list[tuple[date, str, str]],
) -> None:
    planner = _planner(
        tmp_path,
        *(trip for times in monday for trip in _change("monday", *times)),
        *(trip for times in tuesday for trip in _change("tuesday", *times)),
    )

    found = _search(planner).departing(MONDAY, departure_after, direct_limit=5)

    assert _times(found.changes) == expected


def test_full_direct_journeys_past_midnight_do_not_hide_those_of_the_next_day(
    tmp_path: Path,
) -> None:
    planner = _planner(
        tmp_path,
        ("D", "monday", "A 24:30, B 24:50"),
        ("D", "monday", "A 25:00, B 25:20"),
        ("D", "tuesday", "A 00:10, B 00:30"),
    )

    found = _search(planner).departing(MONDAY, "23:50:00", direct_limit=2)

    assert _times(found.direct) == [(TUESDAY, "00:10", "00:30"), (MONDAY, "24:30", "24:50")]


@pytest.mark.parametrize(
    ("service_date", "departure_after", "monday", "tuesday", "expected"),
    [
        # Monday goes on after its fourth one, with 28:00 -> 28:30: Tuesday's 05:00 has to wait.
        (
            MONDAY,
            "23:50:00",
            [
                ("24:10", "26:00"),
                ("24:20", "26:10"),
                ("26:30", "27:00"),
                ("27:10", "27:40"),
                ("28:00", "28:30"),
            ],
            [("00:30", "01:30"), ("05:00", "05:30")],
            [
                (TUESDAY, "00:30", "01:30"),
                (MONDAY, "26:30", "27:00"),
                (MONDAY, "27:10", "27:40"),
            ],
        ),
        # The other way round: Tuesday goes on with 02:00 -> 02:30.
        (
            MONDAY,
            "23:50:00",
            [("24:10", "24:40"), ("27:00", "27:30")],
            [
                ("00:01", "00:50"),
                ("00:05", "00:55"),
                ("01:00", "01:30"),
                ("01:30", "02:00"),
                ("02:00", "02:30"),
            ],
            [
                (MONDAY, "24:10", "24:40"),
                (TUESDAY, "01:00", "01:30"),
                (TUESDAY, "01:30", "02:00"),
            ],
        ),
        # Before 06:00 too: Tuesday goes on with 03:40 -> 03:55.
        (
            TUESDAY,
            "00:05:00",
            [("24:30", "25:30"), ("27:50", "28:00")],
            [
                ("00:10", "02:00"),
                ("00:20", "02:10"),
                ("02:30", "03:00"),
                ("03:10", "03:40"),
                ("03:40", "03:55"),
            ],
            [
                (MONDAY, "24:30", "25:30"),
                (TUESDAY, "02:30", "03:00"),
                (TUESDAY, "03:10", "03:40"),
            ],
        ),
        # Four leave before midnight, but Tuesday's 00:20 -> 00:40 beats the last one.
        (
            MONDAY,
            "20:00:00",
            [("20:10", "20:40"), ("21:10", "21:40"), ("22:10", "22:40"), ("23:30", "25:05")],
            [("00:20", "00:40")],
            [
                (MONDAY, "20:10", "20:40"),
                (MONDAY, "21:10", "21:40"),
                (MONDAY, "22:10", "22:40"),
            ],
        ),
        # The earliest arrival is given even when it leaves after what is known of Tuesday.
        (
            TUESDAY,
            "00:05:00",
            [("24:50", "25:00")],
            [("00:10", "02:00"), ("00:20", "02:10"), ("00:30", "02:20"), ("00:40", "02:30")],
            [(MONDAY, "24:50", "25:00")],
        ),
    ],
)
def test_no_journey_is_skipped_when_two_days_are_merged(
    tmp_path: Path,
    service_date: date,
    departure_after: str,
    monday: list[tuple[str, str]],
    tuesday: list[tuple[str, str]],
    expected: list[tuple[date, str, str]],
) -> None:
    planner = _planner(
        tmp_path,
        *(trip for times in monday for trip in _change("monday", *times)),
        *(trip for times in tuesday for trip in _change("tuesday", *times)),
    )

    found = _search(planner).departing(service_date, departure_after, direct_limit=5)

    assert _times(found.changes) == expected


def _minutes(gtfs_time: str) -> int:
    hours, minutes = map(int, gtfs_time.split(":")[:2])
    return hours * 60 + minutes


def _clock(minutes: int) -> str:
    return f"{minutes // 60:02d}:{minutes % 60:02d}"


def _from_monday(journeys: Sequence[ScheduledJourney]) -> list[tuple[int, int]]:
    """Departure and arrival in minutes from the start of Monday."""
    return [
        (_minutes(journey.departure_time) + day, _minutes(journey.arrival_time) + day)
        for journey in journeys
        for day in [(journey.service_date - MONDAY).days * 24 * 60]
    ]


def test_random_nights_give_the_start_of_the_full_merge(tmp_path: Path) -> None:
    rng = random.Random(20261102)
    for night in range(40):
        trips: list[Trip] = []
        for day, earliest, latest in (("monday", 20 * 60, 30 * 60), ("tuesday", 0, 7 * 60)):
            for _ in range(rng.randint(0, 9)):
                departure = rng.randint(earliest, latest)
                arrival = departure + rng.randint(15, 120)
                trips += _change(day, _clock(departure), _clock(arrival))
        if not trips:
            continue
        directory = tmp_path / str(night)
        directory.mkdir()
        planner = _planner(directory, *trips)
        for _ in range(4):
            wanted = rng.randint(20 * 60, 30 * 60 - 1)
            # From midnight on it is a search of Tuesday morning.
            service_date, window = (TUESDAY, 4) if wanted >= 24 * 60 else (MONDAY, 8)
            everything = [
                times
                for day, start in ((MONDAY, 0), (TUESDAY, 24 * 60))
                for times in _from_monday(
                    planner.find_next_journeys_between(
                        origin_stop_ids=("A",),
                        destination_stop_ids=("B",),
                        service_date=day,
                        departure_after=f"{_clock(max(0, wanted - start))}:00",
                        arrive_by=f"{_clock(wanted + window * 60 - start)}:00",
                        limit=1000,
                    )
                )
            ]
            full = sorted(
                {
                    (departure, arrival)
                    for departure, arrival in everything
                    if not any(
                        other != (departure, arrival)
                        and other[0] >= departure
                        and other[1] <= arrival
                        for other in everything
                    )
                }
            )

            found = _search(planner).departing(
                service_date, f"{_clock(wanted % (24 * 60))}:00", direct_limit=5
            )

            shown = _from_monday(found.changes)
            assert shown == full[: len(shown)], (night, _clock(wanted))
            assert shown or not full


def test_four_changes_before_midnight_need_no_next_day(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    planner = _planner(
        tmp_path,
        *(trip for hour in range(20, 24) for trip in _change("monday", f"{hour}:10", f"{hour}:40")),
        *_change("tuesday", "00:10", "00:40"),
    )
    asked = _count_searches(monkeypatch, planner)

    found = _search(planner).departing(MONDAY, "20:00:00", direct_limit=5)

    assert len(found.changes) == 4
    assert asked == [("direct", MONDAY), ("next", MONDAY)]


@pytest.mark.parametrize(
    ("service_date", "departure_after", "monday", "tuesday", "expected"),
    [
        (MONDAY, "23:50:00", ("23:55", "24:40"), ("00:10", "00:40"), (TUESDAY, "00:10", "00:40")),
        (TUESDAY, "00:05:00", ("24:30", "25:00"), ("00:10", "01:00"), (MONDAY, "24:30", "25:00")),
    ],
)
def test_of_two_days_that_arrive_at_the_same_time_the_later_departure_is_given(
    tmp_path: Path,
    service_date: date,
    departure_after: str,
    monday: tuple[str, str],
    tuesday: tuple[str, str],
    expected: tuple[date, str, str],
) -> None:
    planner = _planner(tmp_path, *_change("monday", *monday), *_change("tuesday", *tuesday))

    found = _search(planner).departing(service_date, departure_after, direct_limit=5)

    assert _times(found.changes) == [expected]


def test_with_nothing_left_at_night_the_first_journeys_of_the_next_day_are_given(
    tmp_path: Path,
) -> None:
    trips: list[Trip] = [
        ("N1", "monday", "A 23:40, B 24:00"),
        ("N1", "tuesday", "A 04:40, X 04:50"),
        ("N2", "tuesday", "X 04:55, B 05:10"),
        ("N1", "tuesday", "A 05:00, X 05:10"),
        ("N2", "tuesday", "X 05:15, B 05:30"),
    ]
    only_changes, with_direct = tmp_path / "changes", tmp_path / "direct"
    only_changes.mkdir()
    with_direct.mkdir()

    found = _search(_planner(only_changes, *trips)).departing(
        MONDAY, "23:50:00", direct_limit=5
    )
    assert found.direct == []
    assert _times(found.changes) == [(TUESDAY, "04:40", "05:10"), (TUESDAY, "05:00", "05:30")]

    # The usual groups: next to a direct one, only the earliest arrival.
    direct: Trip = ("D", "tuesday", "A 05:20, B 05:40")
    found = _search(_planner(with_direct, *trips, direct)).departing(
        MONDAY, "23:50:00", direct_limit=5
    )
    assert _times(found.direct) == [(TUESDAY, "05:20", "05:40")]
    assert _times(found.changes) == [(TUESDAY, "04:40", "05:10")]


@pytest.mark.parametrize(
    ("service_date", "next_date", "last_arrival", "too_late"),
    [
        (MONDAY, TUESDAY, "07:50", "07:51"),
        # Service days start noon minus 12 hours, 25 and 23 hours apart in these nights.
        (AUTUMN_SATURDAY, AUTUMN_SUNDAY, "06:50", "06:51"),
        (SPRING_SATURDAY, SPRING_SUNDAY, "08:50", "08:51"),
    ],
)
def test_the_next_day_counts_up_to_eight_hours_after_the_wanted_time(
    tmp_path: Path, service_date: date, next_date: date, last_arrival: str, too_late: str
) -> None:
    next_day = _WEEKDAYS[next_date.weekday()]
    direct, changes = tmp_path / "direct", tmp_path / "changes"
    direct.mkdir()
    changes.mkdir()

    found = _search(
        _planner(
            direct,
            ("D", next_day, f"A 05:10, B {last_arrival}"),
            ("D", next_day, f"A 05:20, B {too_late}"),
        )
    ).departing(service_date, "23:50:00", direct_limit=5)
    assert _times(found.direct) == [(next_date, "05:10", last_arrival)]

    found = _search(
        _planner(
            changes,
            ("N1", next_day, "A 05:10, X 05:20"),
            ("N2", next_day, f"X 05:30, B {last_arrival}"),
            ("N1", next_day, "A 05:40, X 05:50"),
            ("N2", next_day, f"X 06:00, B {too_late}"),
        )
    ).departing(service_date, "23:50:00", direct_limit=5)
    assert _times(found.changes) == [(next_date, "05:10", last_arrival)]


def test_the_next_day_is_searched_from_eight_in_the_evening(tmp_path: Path) -> None:
    planner = _planner(tmp_path, ("D", "tuesday", "A 03:00, B 03:20"))

    assert _search(planner).departing(MONDAY, "19:59:00", direct_limit=5).direct == []
    found = _search(planner).departing(MONDAY, "20:00:00", direct_limit=5)
    assert _times(found.direct) == [(TUESDAY, "03:00", "03:20")]


def test_the_latest_time_that_can_be_asked_for_has_no_journey(tmp_path: Path) -> None:
    planner = _planner(tmp_path, ("D", "tuesday", "A 03:00, B 03:20"))

    found = _search(planner).departing(MONDAY, "999:59:59", direct_limit=5)

    assert (found.direct, found.changes) == ([], [])


def test_days_outside_the_timetable_are_not_searched(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    planner = _planner(
        tmp_path,
        ("D", "sunday", "A 24:40, B 25:00"),
        ("D", "tuesday", "A 04:30, B 04:50"),
    )
    asked = _count_searches(monkeypatch, planner)
    search = _search(planner, first_day=MONDAY, last_day=MONDAY)

    assert search.departing(MONDAY, "23:50:00", direct_limit=5).direct == []
    assert search.departing(MONDAY, "00:10:00", direct_limit=5).direct == []
    assert {service_date for _, service_date in asked} == {MONDAY}


@pytest.mark.parametrize(
    ("departure_after", "direct_limit", "expected"),
    [
        # By day, one service day only, whatever is missing.
        ("12:00:00", 5, [("direct", MONDAY), ("next", MONDAY)]),
        # At night too when nothing is missing.
        ("23:50:00", 1, [("direct", MONDAY), ("next", MONDAY)]),
        # Next to direct journeys, only direct ones can be missing.
        ("23:50:00", 5, [("direct", MONDAY), ("next", MONDAY), ("direct", TUESDAY)]),
        # Without any journey left, everything.
        (
            "24:00:00",
            5,
            [("direct", MONDAY), ("next", MONDAY), ("direct", TUESDAY), ("next", TUESDAY)],
        ),
    ],
)
def test_only_the_days_that_can_add_something_are_searched(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    departure_after: str,
    direct_limit: int,
    expected: list[tuple[str, date]],
) -> None:
    planner = _planner(tmp_path, ("D", "monday", "A 23:55, B 24:15"))
    asked = _count_searches(monkeypatch, planner)

    _search(planner).departing(MONDAY, departure_after, direct_limit=direct_limit)

    assert asked == expected


def test_only_changes_are_asked_of_the_next_day_when_only_changes_are_missing(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    planner = _planner(
        tmp_path,
        ("N1", "monday", "A 23:55, X 24:05"),
        ("N2", "monday", "X 24:10, B 24:20"),
    )
    asked = _count_searches(monkeypatch, planner)

    _search(planner).departing(MONDAY, "23:50:00", direct_limit=5)

    assert asked == [("direct", MONDAY), ("next", MONDAY), ("next", TUESDAY)]


@pytest.mark.parametrize(
    ("trip_date", "service_date", "departure_after", "is_found"),
    [
        # 24:40 of Saturday is 20 minutes before Sunday's service day begins...
        (AUTUMN_SATURDAY, AUTUMN_SATURDAY, "24:40:00", True),
        (AUTUMN_SATURDAY, AUTUMN_SATURDAY, "24:41:00", False),
        (AUTUMN_SATURDAY, AUTUMN_SUNDAY, "00:00:00", False),
        # ...and in spring 1 hour 40 after it.
        (SPRING_SATURDAY, SPRING_SATURDAY, "24:40:00", True),
        (SPRING_SATURDAY, SPRING_SUNDAY, "01:40:00", True),
        (SPRING_SATURDAY, SPRING_SUNDAY, "01:41:00", False),
    ],
)
def test_the_day_before_is_searched_from_the_same_instant_when_the_clock_changes(
    tmp_path: Path, trip_date: date, service_date: date, departure_after: str, is_found: bool
) -> None:
    planner = _planner(tmp_path, ("N1", "saturday", "A 24:40, B 25:00"))

    found = _search(planner).departing(service_date, departure_after, direct_limit=5)

    expected = [(trip_date, "24:40", "25:00")] if is_found else []
    assert _times(found.direct) == expected
    assert _times(found.changes) == expected


def test_other_ways_of_a_journey_of_the_next_day_are_found(tmp_path: Path) -> None:
    planner = _planner(
        tmp_path,
        ("N1", "tuesday", "A 05:00, X 05:20"),
        ("N2", "tuesday", "X 05:25, B 05:35"),
        ("N3", "tuesday", "A 04:55, Y 05:20"),
        ("N4", "tuesday", "Y 05:25, B 05:45"),
    )
    search = _search(planner)

    found = search.departing(MONDAY, "23:50:00", direct_limit=5)
    ways = search.other_ways(found)

    assert _times(found.changes) == [(TUESDAY, "05:00", "05:35")]
    assert _times(ways) == [(TUESDAY, "04:55", "05:45")]
    # What was found answers a later search for the same stations too.
    assert _search(planner).other_ways(found) == ways


@pytest.mark.parametrize(
    ("departure_after", "day", "best", "other", "is_given"),
    [
        # By day, another way arrives at most four hours after the wanted time...
        ("08:00:00", "monday", ("11:20", "11:50"), ("11:15", "12:00"), True),
        ("08:00:00", "monday", ("11:20", "11:50"), ("11:15", "12:01"), False),
        # ...and at night eight, on the next service day too.
        ("23:50:00", "tuesday", ("03:20", "03:55"), ("03:15", "04:05"), True),
        ("23:50:00", "tuesday", ("07:10", "07:40"), ("07:05", "07:50"), True),
        ("23:50:00", "tuesday", ("07:10", "07:40"), ("07:05", "07:51"), False),
    ],
)
def test_the_window_of_other_ways_counts_from_the_wanted_time(
    tmp_path: Path,
    departure_after: str,
    day: str,
    best: tuple[str, str],
    other: tuple[str, str],
    is_given: bool,
) -> None:
    hours, minutes = other[0].split(":")
    planner = _planner(
        tmp_path,
        *_change(day, *best),
        ("N3", day, f"A {other[0]}, Y {hours}:{int(minutes) + 5:02d}"),
        ("N4", day, f"Y {hours}:{int(minutes) + 10:02d}, B {other[1]}"),
    )
    search = _search(planner)

    ways = search.other_ways(search.departing(MONDAY, departure_after, direct_limit=5))

    assert [way.arrival_time[:5] for way in ways] == ([other[1]] if is_given else [])


def test_after_a_missed_connection_the_day_before_counts_from_the_same_instant(
    tmp_path: Path,
) -> None:
    planner = _planner(
        tmp_path,
        ("N1", "sunday", "A 01:00, X 01:10"),
        ("N2", "sunday", "X 01:20, B 01:30"),
        # 01:40 of the Sunday that is an hour shorter.
        ("N2", "saturday", "X 24:40, B 24:50"),
    )
    search = _search(planner)

    [journey] = search.departing(SPRING_SUNDAY, "00:50:00", direct_limit=5).changes
    after = search.after_missed(journey, 1)

    assert journey.arrival_time == "01:30:00"
    assert after is not None
    assert _times([after]) == [(SPRING_SATURDAY, "24:40", "24:50")]


def test_the_same_station_on_both_sides_has_no_journey(tmp_path: Path) -> None:
    planner = _planner(tmp_path, ("D", "monday", "A 08:00, B 08:20"))
    metadata = SnapshotMetadata("0" * 64, "2026-10-01T00:00:00Z", MONDAY, TUESDAY)
    search = JourneySearch(planner, metadata, origin=("A", "X"), destination=("B", "X"))

    found = search.departing(MONDAY, "08:00:00", direct_limit=5)

    assert isinstance(found, FoundJourneys)
    assert (found.direct, found.changes) == ([], [])
    assert search.other_ways(found) == []


def test_arriving_gives_the_last_direct_journeys_and_the_latest_departure(tmp_path: Path) -> None:
    planner = _planner(
        tmp_path,
        *(("D", "monday", f"A 08:{minute:02d}, B 08:{minute + 9:02d}") for minute in range(0, 51, 10)),
        # Leaves earlier than the last direct one.
        *_change("monday", "08:35", "08:58"),
    )

    found = _search(planner).arriving(MONDAY, "08:49:00", direct_limit=3)

    # 08:40 arrives at the wanted minute itself.
    assert _times(found.direct) == [
        (MONDAY, "08:40", "08:49"),
        (MONDAY, "08:30", "08:39"),
        (MONDAY, "08:20", "08:29"),
    ]
    # Next to direct journeys only the latest departure is given, here a single ride.
    assert _times(found.changes) == [(MONDAY, "08:40", "08:49")]
    assert len(found.changes[0].legs) == 1


def test_a_change_that_leaves_after_the_last_direct_journey_is_given_beside_it(
    tmp_path: Path,
) -> None:
    planner = _planner(
        tmp_path,
        ("D", "monday", "A 08:00, B 08:30"),
        *_change("monday", "08:05", "08:35"),
        *_change("monday", "08:10", "08:40"),
    )

    found = _search(planner).arriving(MONDAY, "09:00:00", direct_limit=5)

    assert _times(found.direct) == [(MONDAY, "08:00", "08:30")]
    assert _times(found.changes) == [(MONDAY, "08:10", "08:40")]


def test_arriving_without_a_direct_journey_gives_the_last_four_with_a_change(
    tmp_path: Path,
) -> None:
    planner = _planner(
        tmp_path,
        *(
            trip
            for minute in range(0, 60, 10)
            for trip in _change("monday", f"08:{minute:02d}", f"09:{minute:02d}")
        ),
        # Leaves more than four hours before.
        ("D", "monday", "A 05:44, B 06:00"),
    )

    found = _search(planner).arriving(MONDAY, "09:45:00", direct_limit=5)

    assert found.direct == []
    assert _times(found.changes) == [
        (MONDAY, f"08:{minute}", f"09:{minute}") for minute in ("40", "30", "20", "10")
    ]


@pytest.mark.parametrize(("arrival_by", "is_found"), [("09:44:00", True), ("09:44:01", False)])
def test_direct_journeys_leave_at_most_four_hours_before_the_wanted_arrival(
    tmp_path: Path, arrival_by: str, is_found: bool
) -> None:
    planner = _planner(tmp_path, ("D", "monday", "A 05:44, B 06:00"))

    found = _search(planner).arriving(MONDAY, arrival_by, direct_limit=5)

    expected = [(MONDAY, "05:44", "06:00")] if is_found else []
    assert _times(found.direct) == expected
    assert _times(found.changes) == expected


def test_a_night_arrival_finds_the_trips_of_the_service_day_before(tmp_path: Path) -> None:
    planner = _planner(
        tmp_path,
        ("D", "monday", "A 24:10, B 24:30"),
        ("D", "monday", "A 24:12, B 24:31"),
        ("D", "tuesday", "A 00:05, B 00:25"),
    )

    found = _search(planner).arriving(TUESDAY, "00:30:00", direct_limit=5)

    assert _times(found.direct) == [(MONDAY, "24:10", "24:30"), (TUESDAY, "00:05", "00:25")]
    assert _times(found.changes) == [(MONDAY, "24:10", "24:30")]
    # The same instant, asked as a time of Monday.
    assert _search(planner).arriving(MONDAY, "24:30:00", direct_limit=5) == found


def _days_searched(
    monkeypatch: pytest.MonkeyPatch, planner: LocalGtfsSchedulePlanner
) -> set[date]:
    days: set[date] = set()
    for name in ("find_direct_journeys_between", "find_latest_journeys_between"):

        def recorded(search: object = getattr(planner, name), **request: object) -> object:
            days.add(request["service_date"])  # type: ignore[arg-type]
            return search(**request)  # type: ignore[operator]

        monkeypatch.setattr(planner, name, recorded)
    return days


@pytest.mark.parametrize(
    ("service_date", "arrival_by", "expected"),
    [
        (TUESDAY, "10:59:00", {MONDAY, TUESDAY}),
        (TUESDAY, "11:00:00", {TUESDAY}),
        (MONDAY, "23:59:00", {MONDAY}),
        (MONDAY, "24:00:00", {MONDAY, TUESDAY}),
        # Sunday begins 25 hours after Saturday, and in spring 23.
        (AUTUMN_SATURDAY, "24:59:00", {AUTUMN_SATURDAY}),
        (AUTUMN_SATURDAY, "25:00:00", {AUTUMN_SATURDAY, AUTUMN_SUNDAY}),
        (SPRING_SATURDAY, "22:59:00", {SPRING_SATURDAY}),
        (SPRING_SATURDAY, "23:00:00", {SPRING_SATURDAY, SPRING_SUNDAY}),
        # The last trips of a day may end at 30:36, here 07:36 of Sunday.
        (SPRING_SUNDAY, "11:30:00", {SPRING_SATURDAY, SPRING_SUNDAY}),
    ],
)
def test_arriving_searches_the_days_that_run_in_its_window(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    service_date: date,
    arrival_by: str,
    expected: set[date],
) -> None:
    planner = _planner(tmp_path, ("D", "monday", "A 08:00, B 08:20"))
    days = _days_searched(monkeypatch, planner)

    _search(planner).arriving(service_date, arrival_by, direct_limit=5)

    assert days == expected


def test_arriving_does_not_search_days_outside_the_timetable(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    planner = _planner(tmp_path, ("D", "monday", "A 00:10, B 00:20"))
    days = _days_searched(monkeypatch, planner)
    search = _search(planner, first_day=MONDAY, last_day=MONDAY)

    found = search.arriving(MONDAY, "00:30:00", direct_limit=5)
    search.arriving(MONDAY, "24:30:00", direct_limit=5)

    assert _times(found.direct) == [(MONDAY, "00:10", "00:20")]
    assert days == {MONDAY}


@pytest.mark.parametrize(
    ("trip_date", "service_date", "arrival_by", "is_found"),
    [
        # Saturday's 25:20 is 20 minutes after Sunday's service day begins...
        (AUTUMN_SATURDAY, AUTUMN_SUNDAY, "00:20:00", True),
        (AUTUMN_SATURDAY, AUTUMN_SUNDAY, "00:19:00", False),
        # ...and in spring 2 hours 20 after it.
        (SPRING_SATURDAY, SPRING_SUNDAY, "02:20:00", True),
        (SPRING_SATURDAY, SPRING_SUNDAY, "02:19:00", False),
    ],
)
def test_arrivals_of_the_day_before_count_from_the_same_instant_when_the_clock_changes(
    tmp_path: Path, trip_date: date, service_date: date, arrival_by: str, is_found: bool
) -> None:
    planner = _planner(tmp_path, ("N1", "saturday", "A 25:05, B 25:20"))

    found = _search(planner).arriving(service_date, arrival_by, direct_limit=5)

    expected = [(trip_date, "25:05", "25:20")] if is_found else []
    assert _times(found.direct) == expected
    assert _times(found.changes) == expected


@pytest.mark.parametrize(
    ("arrival_by", "monday", "tuesday", "expected"),
    [
        # Monday goes on before its fourth one, with 24:10 -> 24:20: Tuesday's 00:05 has to wait.
        (
            "02:00:00",
            [("24:10", "24:20"), ("24:30", "24:40"), ("24:50", "25:16"), ("25:10", "25:20"),
             ("25:30", "25:40")],
            [("00:05", "00:15"), ("01:11", "01:15")],
            [(MONDAY, "25:30", "25:40"), (TUESDAY, "01:11", "01:15"), (MONDAY, "24:30", "24:40")],
        ),
        # Both have fewer than four, so nothing is unknown in the four hours.
        (
            "03:00:00",
            [("23:10", "23:20"), ("25:10", "25:20")],
            [("00:30", "00:40")],
            [(MONDAY, "25:10", "25:20"), (TUESDAY, "00:30", "00:40"), (MONDAY, "23:10", "23:20")],
        ),
        # The latest departure is given even when it arrives before what is known of Monday.
        (
            "02:00:00",
            [("24:20", "25:40"), ("24:30", "25:45"), ("24:40", "25:50"), ("24:50", "25:55")],
            [("00:05", "00:15"), ("01:00", "01:20")],
            [(TUESDAY, "01:00", "01:20")],
        ),
        # Of the same departure, the one that arrives first.
        ("02:00:00", [("25:00", "25:30")], [("01:00", "01:20")], [(TUESDAY, "01:00", "01:20")]),
        # Of the same arrival, the one that leaves last.
        ("02:00:00", [("25:00", "25:30")], [("01:10", "01:30")], [(TUESDAY, "01:10", "01:30")]),
        # A day with nothing says nothing about the other.
        ("02:00:00", [], [("00:30", "00:40"), ("01:30", "01:40")],
         [(TUESDAY, "01:30", "01:40"), (TUESDAY, "00:30", "00:40")]),
    ],
)
def test_no_arrival_is_skipped_when_two_days_are_merged(
    tmp_path: Path,
    arrival_by: str,
    monday: list[tuple[str, str]],
    tuesday: list[tuple[str, str]],
    expected: list[tuple[date, str, str]],
) -> None:
    planner = _planner(
        tmp_path,
        *(trip for times in monday for trip in _quick_change("monday", *times)),
        *(trip for times in tuesday for trip in _quick_change("tuesday", *times)),
    )

    found = _search(planner).arriving(TUESDAY, arrival_by, direct_limit=5)

    assert _times(found.changes) == expected


def _quick_change(day: str, departure: str, arrival: str) -> tuple[Trip, Trip]:
    """As _change, with the change in the first four minutes."""
    start = _minutes(departure)
    return (
        ("N1", day, f"A {departure}, X {_clock(start + 1)}"),
        ("N2", day, f"X {_clock(start + 3)}, B {arrival}"),
    )


Ride = tuple[str, int, str, int]


def _all_journeys(rides: Sequence[Ride]) -> list[tuple[int, int, int]]:
    """Every way from A to B with these rides, as (departure, arrival, number of rides)."""
    journeys: list[tuple[int, int, int]] = []
    going_on = [
        (departure, stop, arrival, 1) for start, departure, stop, arrival in rides if start == "A"
    ]
    while going_on:
        left, here, since, count = going_on.pop()
        if here == "B":
            journeys.append((left, since, count))
            continue
        # A change takes two minutes.
        going_on += [
            (left, stop, arrival, count + 1)
            for start, departure, stop, arrival in rides
            if start == here and departure >= since + 2
        ]
    return journeys


def _latest_first(journeys: Sequence[tuple[int, int, int]]) -> list[tuple[int, int, int]]:
    """Those worth taking: each next one leaves and arrives earlier."""
    kept: list[tuple[int, int, int]] = []
    for journey in sorted(journeys, key=lambda one: (-one[0], one[1], one[2])):
        if not kept or journey[1] < kept[-1][1]:
            kept.append(journey)
    return kept


def test_random_arrivals_give_the_start_of_the_full_list(tmp_path: Path) -> None:
    rng = random.Random(2)
    lines = {"N1": "AX", "N2": "XB", "N3": "AY", "N4": "YB", "N5": "XY", "N6": "YX"}
    several, filled, over_two_days, after_more_changes = 0, 0, 0, 0
    for night in range(36):
        # Minutes from the start of Monday: from the evening to the next morning, and more
        # often while both days run.
        latest = rng.choice([rng.randint(18 * 60, 35 * 60 - 1), rng.randint(27 * 60, 30 * 60)])
        rides: list[tuple[date, str, int, int]] = []
        if latest >= 27 * 60 and rng.random() < 0.5:
            # Many slow journeys of Monday, and a few quick ones of Tuesday that each take
            # the place of several.
            for day, count, duration in (
                (MONDAY, rng.randint(10, 20), (60, 70)),
                (TUESDAY, rng.randint(1, 6), (15, 25)),
            ):
                for _ in range(count):
                    departure = max(24 * 60, latest - rng.randint(15, 235))
                    rides += [
                        (day, "N1", departure, departure + 5),
                        (day, "N2", departure + 10, departure + rng.randint(*duration)),
                    ]
        else:
            # Journeys with one change, or with up to several.
            used = rng.choice([["N1", "N2"], [*lines, "N1", "N1", "N4", "N5"]])
            for _ in range(rng.randint(5, 80)):
                departure = latest - rng.randint(5, 330)
                day = rng.choice([MONDAY, TUESDAY])
                if departure < 24 * 60:
                    day = MONDAY
                elif departure > 30 * 60:
                    day = TUESDAY
                rides.append((day, rng.choice(used), departure, departure + rng.randint(5, 45)))
        trips: list[Trip] = []
        for day, line, departure, arrival in rides:
            start_of_day = (day - MONDAY).days * 24 * 60
            start, end = lines[line]
            calls = f"{start} {_clock(departure - start_of_day)}, {end} {_clock(arrival - start_of_day)}"
            trips.append((line, _WEEKDAYS[day.weekday()], calls))
        directory = tmp_path / str(night)
        directory.mkdir()
        search = _search(_planner(directory, *trips))
        by_day = [
            _all_journeys(
                [
                    (lines[line][0], departure, lines[line][1], arrival)
                    for ride_day, line, departure, arrival in rides
                    if ride_day == day
                ]
            )
            for day in (MONDAY, TUESDAY)
        ]
        journeys = [journey for of_day in by_day for journey in of_day]

        # Then "Earlier", again and again: one minute before the earliest arrival listed.
        wanted, listed = latest, []
        while True:
            full, *of_each_day = (
                _latest_first(
                    [one for one in some if one[1] <= wanted and one[0] >= wanted - 4 * 60]
                )
                for some in (journeys, *by_day)
            )
            found = search.arriving(MONDAY, f"{_clock(wanted)}:00", direct_limit=5)
            if wanted >= 24 * 60:
                assert found == search.arriving(
                    TUESDAY, f"{_clock(wanted - 24 * 60)}:00", direct_limit=5
                )
            shown = [
                (*times, len(journey.legs))
                for times, journey in zip(_from_monday(found.changes), found.changes)
            ]
            assert found.direct == []
            assert len(shown) <= 4
            assert shown == full[: len(shown)], (night, _clock(wanted))
            assert shown or not full
            # Something is left out only where a day may go on after the four asked for.
            if all(len(of_day) < 4 for of_day in of_each_day):
                assert shown == full[:4], (night, _clock(wanted))
                filled += len(shown) > 1
            if not shown:
                break
            listed += shown
            several += len(shown) > 1
            over_two_days += len({journey.service_date for journey in found.changes}) > 1
            wanted = shown[-1][1] - 1
        in_time = _latest_first([one for one in journeys if one[1] <= latest and one[1] - one[0] <= 240])
        assert listed == in_time[: len(listed)]
        after_more_changes += any(count > 2 for _, _, count in listed)
    # The timetables are of the kind that this is about.
    assert min(several, filled, over_two_days, after_more_changes) >= 5


def _earliest_first(journeys: Sequence[tuple[int, int, int]]) -> list[tuple[int, int, int]]:
    """The list of departures: each next one leaves and arrives later than the one given
    before it, and of the same arrival it is the one with the fewest changes, then the
    latest departure."""
    kept: list[tuple[int, int, int]] = []
    for journey in sorted(journeys, key=lambda one: (one[1], one[2], -one[0])):
        if not kept or (journey[0] > kept[-1][0] and journey[1] > kept[-1][1]):
            kept.append(journey)
    return kept


def _unbeaten(journeys: Sequence[tuple[int, int, int]]) -> list[tuple[int, int, int]]:
    """Without those for which another leaves no earlier, arrives no later and has no more
    changes."""
    return [
        one
        for one in journeys
        if not any(
            other != one and other[0] >= one[0] and other[1] <= one[1] and other[2] <= one[2]
            for other in journeys
        )
    ]


def _has_one_beaten(journeys: Sequence[tuple[int, int, int]]) -> bool:
    """Whether the start of the list is another one without the rule of _unbeaten."""
    # Of the same departure and number of changes the first to arrive, for the search does
    # not let a train go by.
    soonest: dict[tuple[int, int], int] = {}
    for departure, arrival, count in journeys:
        soonest[departure, count] = min(arrival, soonest.get((departure, count), arrival))
    listed = _earliest_first([(key[0], arrival, key[1]) for key, arrival in soonest.items()])
    return listed[:4] != _earliest_first(_unbeaten(journeys))[:4]


def test_random_departures_give_the_start_of_the_full_list(tmp_path: Path) -> None:
    rng = random.Random(3)
    lines = {"N1": "AX", "N2": "XB", "N3": "AY", "N4": "YB", "N5": "XY", "N6": "YX"}
    lines |= {"N7": "AU", "N8": "UV", "N9": "VB"}
    several, over_two_days, after_more_changes, of_many, with_beaten = 0, 0, 0, 0, 0

    for night in range(36):
        # Minutes from the start of Monday: by day, in the evening or in the night.
        first = rng.choice([rng.randint(8 * 60, 14 * 60), rng.randint(22 * 60, 25 * 60)])
        rides: list[tuple[date, str, int, int]] = []
        for _ in range(rng.randint(30, 70) if night % 3 else 12):
            departure = first + rng.randint(-10, 240)
            day = MONDAY if departure < 24 * 60 else rng.choice([MONDAY, TUESDAY])
            # In steps of five minutes, so that many arrive at the same time.
            arrival = departure + rng.randint(1, 45)
            rides.append((day, f"N{rng.randint(1, 6)}", departure, arrival + -arrival % 5))
        if night % 3 == 0:
            # Seldom there by chance: one change, two that leave later and arrive at the same
            # time, and two of another way that leave between them and arrive after them.
            start = first + rng.randint(0, 60)
            end = start + 60 + -start % 5
            between, after = start + rng.randint(1, 20), end + rng.choice([5, 10])
            day = MONDAY if start < 24 * 60 else rng.choice([MONDAY, TUESDAY])
            rides += [
                (day, "N1", start, start + 5),
                (day, "N2", start + 8, end),
                (day, "N1", start + 20, start + 25),
                (day, "N5", start + 28, start + 33),
                (day, "N4", start + 36, end),
                (day, "N7", between, between + 5),
                (day, "N8", between + 8, between + 13),
                (day, "N9", between + 16, after),
            ]
        by_day = [
            _all_journeys(
                [
                    (lines[line][0], departure, lines[line][1], arrival)
                    for ride_day, line, departure, arrival in rides
                    if ride_day == day
                ]
            )
            for day in (MONDAY, TUESDAY)
        ]
        trips: list[Trip] = []
        for day, line, departure, arrival in rides:
            offset = (day - MONDAY).days * 24 * 60
            start, end = lines[line]
            calls = f"{start} {_clock(departure - offset)}, {end} {_clock(arrival - offset)}"
            trips.append((line, _WEEKDAYS[day.weekday()], calls))
        directory = tmp_path / str(night)
        directory.mkdir()
        search = _search(_planner(directory, *trips))

        # Then "Later", again and again: a minute after the last departure listed.
        wanted = first
        while True:
            # After midnight it may be asked as a time of either day.
            service_date, offset = MONDAY, 0
            if wanted >= 24 * 60 and rng.random() < 0.5:
                service_date, offset = TUESDAY, 24 * 60
            window = 8 * 60 if wanted - offset >= 20 * 60 else 4 * 60
            in_time = [
                [one for one in of_day if one[0] >= wanted and one[1] <= wanted + window]
                for of_day in by_day
            ]
            found = search.departing(
                service_date, f"{_clock(wanted - offset)}:00", direct_limit=5
            )
            shown = [
                (*times, len(journey.legs))
                for times, journey in zip(_from_monday(found.changes), found.changes)
            ]
            assert found.direct == []
            assert len(shown) <= 4
            full, *of_each_day = (
                _earliest_first(_unbeaten(some))
                for some in (in_time[0] + in_time[1], *in_time)
            )
            assert shown == full[: len(shown)], (night, _clock(wanted))
            assert shown or not full
            # Something is left out only where a day may go on after the four asked for, or
            # where it chose a journey for which the whole list has one that leaves earlier.
            is_known = max(map(len, of_each_day)) < 4 and all(
                any(one[0] >= chosen[0] and one[1] <= chosen[1] for one in full)
                for of_day in of_each_day
                for chosen in of_day
            )
            if is_known or not all(of_each_day):
                assert shown == full[:4], (night, _clock(wanted))
            if not shown:
                break
            several += len(shown) > 1
            over_two_days += len({journey.service_date for journey in found.changes}) > 1
            after_more_changes += any(count > 2 for *_, count in shown)
            of_many += any(
                len({one[2] for one in by_day[0] + by_day[1] if one[1] == arrival}) > 1
                for _, arrival, _ in shown
            )
            with_beaten += _has_one_beaten(in_time[0] + in_time[1])
            wanted = shown[-1][0] + 1
    # The timetables are of the kind that this is about.
    assert min(several, over_two_days, after_more_changes, of_many, with_beaten) >= 8


def test_random_direct_arrivals_are_the_last_ones(tmp_path: Path) -> None:
    rng = random.Random(4)
    for night in range(15):
        latest = rng.randint(18 * 60, 35 * 60 - 1)
        trips: list[Trip] = []
        rides: list[tuple[int, int]] = []
        for _ in range(rng.randint(1, 20)):
            departure = latest - rng.randint(5, 330)
            arrival = departure + rng.randint(5, 60)
            is_monday = departure < 24 * 60 or (departure <= 30 * 60 and rng.random() < 0.5)
            offset = 0 if is_monday else 24 * 60
            day = "monday" if is_monday else "tuesday"
            trips.append(
                ("D", day, f"A {_clock(departure - offset)}, B {_clock(arrival - offset)}")
            )
            rides.append((departure, arrival))
        directory = tmp_path / str(night)
        directory.mkdir()

        found = _search(_planner(directory, *trips)).arriving(
            MONDAY, f"{_clock(latest)}:00", direct_limit=5
        )

        full = sorted(
            (ride for ride in rides if ride[1] <= latest and ride[0] >= latest - 4 * 60),
            key=lambda ride: (-ride[0], ride[1]),
        )
        assert _from_monday(found.direct) == full[:5]
        assert _from_monday(found.changes) == full[:1]


def test_more_direct_journeys_than_a_search_gives_do_not_hide_the_last_ones(
    tmp_path: Path,
) -> None:
    planner = _planner(
        tmp_path,
        *(
            ("D", "monday", f"A {_clock(minute)}, B {_clock(minute + 5)}")
            for minute in range(8 * 60, 8 * 60 + 120)
        ),
    )

    found = _search(planner).arriving(MONDAY, "10:00:00", direct_limit=2)

    assert _times(found.direct) == [(MONDAY, "09:55", "10:00"), (MONDAY, "09:54", "09:59")]


def test_other_ways_arrive_by_the_wanted_time(tmp_path: Path) -> None:
    planner = _planner(
        tmp_path,
        ("N1", "monday", "A 24:20, X 24:25"),
        ("N2", "monday", "X 24:30, B 24:50"),
        ("N3", "monday", "A 24:10, Y 24:25"),
        ("N4", "monday", "Y 24:30, B 24:55"),
        ("N3", "monday", "A 24:15, Y 24:35"),
        ("N4", "monday", "Y 24:40, B 25:01"),
    )
    search = _search(planner)

    def ways(arrival_by: str) -> list[tuple[date, str, str]]:
        found = search.arriving(TUESDAY, arrival_by, direct_limit=5)
        assert _times(found.changes)[0] == (MONDAY, "24:20", "24:50")
        return _times(search.other_ways(found))

    assert ways("00:54:00") == []
    assert ways("00:55:00") == [(MONDAY, "24:10", "24:55")]
    assert ways("01:01:00") == [(MONDAY, "24:15", "25:01")]


def test_the_same_station_on_both_sides_has_no_arrival(tmp_path: Path) -> None:
    planner = _planner(tmp_path, ("D", "monday", "A 08:00, B 08:20"))
    metadata = SnapshotMetadata("0" * 64, "2026-10-01T00:00:00Z", MONDAY, TUESDAY)
    search = JourneySearch(planner, metadata, origin=("A", "X"), destination=("B", "X"))

    found = search.arriving(MONDAY, "09:00:00", direct_limit=5)

    assert (found.direct, found.changes) == ([], [])
    assert search.other_ways(found) == []


FEWER_CHANGES = SearchOptions(fewer_changes=True)
WITHOUT_BUS = SearchOptions(without_bus=True)


def _way(day: str, stops: str, departure: str, arrival: str) -> list[Trip]:
    """A journey along these stops with a line of its own for each part.

    Each ride takes two minutes and each change two more; the last ride takes the rest.
    """
    start = _minutes(departure)
    last = len(stops) - 2
    return [
        (
            f"{stops}{index}",
            day,
            f"{stops[index]} {_clock(start + 4 * index)}, {stops[index + 1]} "
            + (arrival if index == last else _clock(start + 4 * index + 2)),
        )
        for index in range(last + 1)
    ]


def _with_changes(journeys: Sequence[ScheduledJourney]) -> list[tuple[str, str, int]]:
    return [
        (journey.departure_time[:5], journey.arrival_time[:5], len(journey.transfers))
        for journey in journeys
    ]


@pytest.mark.parametrize(
    ("one_change", "two_changes", "expected"),
    [
        ("09:06", "09:00", ("08:02", "09:06", 1)),
        ("09:15", "09:10", ("08:02", "09:15", 1)),
        ("09:16", "09:10", ("08:01", "09:10", 2)),
        ("09:16", "09:16", ("08:03", "08:45", 3)),
    ],
)
def test_the_fewest_changes_that_arrive_up_to_half_an_hour_later_are_given(
    tmp_path: Path, one_change: str, two_changes: str, expected: tuple[str, str, int]
) -> None:
    planner = _planner(
        tmp_path,
        *_way("monday", "AXYZB", "08:03", "08:45"),
        *_way("monday", "AVWB", "08:01", two_changes),
        *_way("monday", "AUB", "08:02", one_change),
    )

    found = _search(planner, options=FEWER_CHANGES).departing(MONDAY, "08:00:00", direct_limit=5)

    assert found.direct == []
    assert _with_changes(found.changes)[0] == expected
    assert _with_changes(_search(planner).departing(MONDAY, "08:00:00", direct_limit=5).changes)[
        0
    ] == ("08:03", "08:45", 3)


@pytest.mark.parametrize(
    ("one_change", "two_changes", "expected"),
    [
        ("08:09", "08:15", ("08:09", "08:50", 1)),
        ("08:00", "08:05", ("08:00", "08:50", 1)),
        ("07:59", "08:05", ("08:05", "08:51", 2)),
        ("07:59", "07:59", ("08:30", "08:52", 3)),
    ],
)
def test_the_fewest_changes_that_leave_up_to_half_an_hour_earlier_are_given(
    tmp_path: Path, one_change: str, two_changes: str, expected: tuple[str, str, int]
) -> None:
    planner = _planner(
        tmp_path,
        *_way("monday", "AXYZB", "08:30", "08:52"),
        *_way("monday", "AVWB", two_changes, "08:51"),
        *_way("monday", "AUB", one_change, "08:50"),
    )

    found = _search(planner, options=FEWER_CHANGES).arriving(MONDAY, "09:00:00", direct_limit=5)

    assert found.direct == []
    assert _with_changes(found.changes)[0] == expected
    assert _with_changes(_search(planner).arriving(MONDAY, "09:00:00", direct_limit=5).changes)[
        0
    ] == ("08:30", "08:52", 3)


def test_the_journeys_that_follow_have_no_more_changes_than_the_first(tmp_path: Path) -> None:
    planner = _planner(
        tmp_path,
        *(
            trip
            for hour in ("08", "09", "10")
            for trip in (
                *_way("monday", "AXYB", f"{hour}:05", f"{hour}:30"),
                *_way("monday", "AZB", f"{hour}:10", f"{hour}:50"),
            )
        ),
    )
    search = _search(planner, options=FEWER_CHANGES)

    departing = search.departing(MONDAY, "08:00:00", direct_limit=5)
    arriving = search.arriving(MONDAY, "10:55:00", direct_limit=5)

    expected = [("08:10", "08:50", 1), ("09:10", "09:50", 1), ("10:10", "10:50", 1)]
    assert _with_changes(departing.changes) == expected
    assert _with_changes(arriving.changes) == expected[::-1]


@pytest.mark.parametrize(("arrival", "changes"), [("09:00", 0), ("09:10", 0), ("09:11", 1), ("09:20", 1)])
def test_a_direct_journey_up_to_half_an_hour_slower_stands_alone(
    tmp_path: Path, arrival: str, changes: int
) -> None:
    planner = _planner(
        tmp_path,
        *_way("monday", "AXYB", "08:05", "08:40"),
        *_way("monday", "AZB", "08:04", "08:45"),
        ("D", "monday", f"A 08:02, B {arrival}"),
        ("D", "monday", "A 08:30, B 09:40"),
    )
    search = _search(planner, options=FEWER_CHANGES)

    found = search.departing(MONDAY, "08:00:00", direct_limit=5)

    assert _times(found.direct) == [(MONDAY, "08:02", arrival), (MONDAY, "08:30", "09:40")]
    # Beside slower ones only the first with the fewest changes is given.
    assert _with_changes(found.changes) == [("08:04", "08:45", 1)] * changes
    if not changes:
        assert search.other_ways(found) == []


@pytest.mark.parametrize(
    ("departure", "changes"), [("08:20", 0), ("08:10", 0), ("08:09", 1), ("08:00", 1)]
)
def test_a_direct_journey_that_leaves_up_to_half_an_hour_earlier_stands_alone(
    tmp_path: Path, departure: str, changes: int
) -> None:
    planner = _planner(
        tmp_path,
        *_way("monday", "AXYB", "08:40", "08:55"),
        *_way("monday", "AZB", "08:35", "08:56"),
        ("D", "monday", f"A {departure}, B 08:50"),
        ("D", "monday", "A 07:30, B 08:30"),
    )
    search = _search(planner, options=FEWER_CHANGES)

    found = search.arriving(MONDAY, "09:00:00", direct_limit=5)

    assert _times(found.direct) == [(MONDAY, departure, "08:50"), (MONDAY, "07:30", "08:30")]
    assert _with_changes(found.changes) == [("08:35", "08:56", 1)] * changes
    if not changes:
        assert search.other_ways(found) == []


@pytest.mark.parametrize(
    ("unlisted", "expected"),
    [
        (("08:50", "09:00"), [("08:05", "08:50", 1)]),
        # The unlisted one is the fastest of all, and the half hour counts from it.
        (("08:10", "08:20"), [("08:05", "08:50", 1)]),
        (("08:09", "08:19"), [("08:06", "08:49", 2)]),
        (("08:08", "08:18"), []),
    ],
)
def test_a_direct_journey_that_is_not_listed_does_not_take_the_place_of_a_change(
    tmp_path: Path, unlisted: tuple[str, str], expected: list[tuple[str, str, int]]
) -> None:
    planner = _planner(
        tmp_path,
        *_way("monday", "AUVB", "08:06", "08:49"),
        *_way("monday", "AXB", "08:05", "08:50"),
        ("D", "monday", "A 08:01, B 09:30"),
        ("D", "monday", "A 08:02, B 09:31"),
        ("E", "monday", f"A {unlisted[0]}, B {unlisted[1]}"),
    )

    found = _search(planner, options=FEWER_CHANGES).departing(MONDAY, "08:00:00", direct_limit=2)

    # "Later" leads to it; nothing between the ones given is left out.
    assert _times(found.direct) == [(MONDAY, "08:01", "09:30"), (MONDAY, "08:02", "09:31")]
    assert _with_changes(found.changes) == expected


def test_fewer_changes_may_arrive_after_the_window_that_has_the_fastest(tmp_path: Path) -> None:
    planner = _planner(
        tmp_path,
        *_way("monday", "AXYB", "11:00", "11:50"),
        *_way("monday", "AZB", "11:01", "12:20"),
        *_way("monday", "AZB", "11:10", "12:21"),
    )

    found = _search(planner, options=FEWER_CHANGES).departing(MONDAY, "08:00:00", direct_limit=5)

    # A direct journey counts up to there too.
    assert _with_changes(found.changes) == [("11:01", "12:20", 1)]


def _hourly_with_one_change_and_often_with_three(first_hour: int, last_hour: int) -> list[Trip]:
    return [
        trip
        for start in range(first_hour * 60, last_hour * 60, 10)
        for trip in (
            *_way("monday", "AXYZB", _clock(start), _clock(start + 44)),
            *(_way("monday", "AUB", _clock(start + 5), _clock(start + 64)) if start % 60 == 0 else []),
        )
    ]


def test_later_with_fewer_changes_goes_on_with_as_few(tmp_path: Path) -> None:
    planner = _planner(tmp_path, *_hourly_with_one_change_and_often_with_three(7, 16))
    search = _search(planner, options=FEWER_CHANGES)

    first_page = _with_changes(search.departing(MONDAY, "08:00:00", direct_limit=5).changes)
    last_departure = first_page[-1][0]
    second_page = _with_changes(
        search.departing(MONDAY, f"{last_departure}:00", direct_limit=5).changes
    )

    assert first_page == [("08:05", "09:04", 1), ("09:05", "10:04", 1), ("10:05", "11:04", 1)]
    # Asked with the last one itself, which comes again. A minute later, the next with one
    # change would arrive too long after the fastest.
    assert second_page == [
        ("10:05", "11:04", 1), ("11:05", "12:04", 1), ("12:05", "13:04", 1), ("13:05", "14:04", 1)
    ]


def test_earlier_with_fewer_changes_goes_on_with_as_few(tmp_path: Path) -> None:
    planner = _planner(tmp_path, *_hourly_with_one_change_and_often_with_three(1, 9))
    search = _search(planner, options=FEWER_CHANGES)

    first_page = _with_changes(search.arriving(MONDAY, "09:05:00", direct_limit=5).changes)
    last_arrival = first_page[-1][1]
    second_page = _with_changes(
        search.arriving(MONDAY, f"{last_arrival}:00", direct_limit=5).changes
    )

    assert first_page == [
        ("08:05", "09:04", 1), ("07:05", "08:04", 1), ("06:05", "07:04", 1), ("05:05", "06:04", 1)
    ]
    assert second_page == [
        ("05:05", "06:04", 1), ("04:05", "05:04", 1), ("03:05", "04:04", 1), ("02:05", "03:04", 1)
    ]


def test_fewer_changes_can_be_those_of_the_next_service_day(tmp_path: Path) -> None:
    planner = _planner(
        tmp_path,
        *_way("monday", "AXYB", "23:55", "24:20"),
        *_way("tuesday", "AZB", "00:10", "00:50"),
        *_way("tuesday", "AXYB", "01:00", "01:20"),
        *_way("tuesday", "AZB", "01:10", "01:50"),
        # Not within half an hour, so it does not take the place of the changes.
        ("D", "tuesday", "A 02:00, B 02:20"),
    )

    found = _search(planner, options=FEWER_CHANGES).departing(MONDAY, "23:50:00", direct_limit=5)

    assert found.direct == []
    assert _times(found.changes) == [(TUESDAY, "00:10", "00:50"), (TUESDAY, "01:10", "01:50")]


def test_a_direct_journey_of_the_next_service_day_within_half_an_hour_stands_alone(
    tmp_path: Path,
) -> None:
    planner = _planner(
        tmp_path,
        *_way("monday", "AXB", "23:55", "24:20"),
        ("D", "tuesday", "A 00:30, B 00:50"),
        ("D", "tuesday", "A 01:30, B 01:50"),
    )

    found = _search(planner, options=FEWER_CHANGES).departing(MONDAY, "23:50:00", direct_limit=5)

    assert _times(found.direct) == [(TUESDAY, "00:30", "00:50"), (TUESDAY, "01:30", "01:50")]
    assert found.changes == []


def test_when_nothing_is_left_tonight_the_next_service_day_has_fewer_changes_too(
    tmp_path: Path,
) -> None:
    planner = _planner(
        tmp_path,
        *_way("tuesday", "AXYB", "04:30", "05:00"),
        *_way("tuesday", "AZB", "04:31", "05:30"),
        ("D", "tuesday", "A 04:20, B 05:31"),
    )

    found = _search(planner, options=FEWER_CHANGES).departing(MONDAY, "23:50:00", direct_limit=5)

    assert _times(found.direct) == [(TUESDAY, "04:20", "05:31")]
    assert _with_changes(found.changes) == [("04:31", "05:30", 1)]


def test_a_night_arrival_with_fewer_changes_joins_both_service_days(tmp_path: Path) -> None:
    planner = _planner(
        tmp_path,
        *_way("tuesday", "AXYB", "00:40", "00:55"),
        *_way("monday", "AZB", "24:10", "24:50"),
        *_way("monday", "AZB", "23:10", "23:50"),
    )

    found = _search(planner, options=FEWER_CHANGES).arriving(TUESDAY, "01:00:00", direct_limit=5)

    assert _times(found.changes) == [(MONDAY, "24:10", "24:50"), (MONDAY, "23:10", "23:50")]


def test_nothing_found_with_the_options_is_an_empty_answer(tmp_path: Path) -> None:
    planner = _planner(tmp_path, ("D", "monday", "A 08:00, B 08:20"))
    search = _search(planner, options=SearchOptions(fewer_changes=True, without_bus=True))

    for found in (
        search.departing(MONDAY, "08:00:00", direct_limit=5),
        search.departing(MONDAY, "23:50:00", direct_limit=5),
        search.arriving(MONDAY, "09:00:00", direct_limit=5),
    ):
        assert (found.direct, found.changes) == ([], [])
        assert search.other_ways(found) == []


def test_other_ways_have_no_more_changes_than_the_journey_itself(tmp_path: Path) -> None:
    planner = _planner(
        tmp_path,
        *_way("monday", "AXB", "08:10", "08:40"),
        *_way("monday", "AYZB", "08:08", "08:42"),
        *_way("monday", "AUB", "08:07", "08:44"),
    )

    def ways(options: SearchOptions, *, is_arrival: bool) -> list[tuple[str, str, int]]:
        search = _search(planner, options=options)
        found = (
            search.arriving(MONDAY, "08:50:00", direct_limit=5)
            if is_arrival
            else search.departing(MONDAY, "08:00:00", direct_limit=5)
        )
        return _with_changes(search.other_ways(found))

    assert ways(SearchOptions(), is_arrival=False) == [("08:08", "08:42", 2)]
    assert ways(FEWER_CHANGES, is_arrival=False) == [("08:07", "08:44", 1)]
    assert ways(FEWER_CHANGES, is_arrival=True) == [("08:07", "08:44", 1)]


def test_after_a_missed_connection_fewer_changes_do_not_count(tmp_path: Path) -> None:
    planner = _planner(
        tmp_path,
        *_way("monday", "AXB", "08:00", "08:20"),
        *_way("monday", "XYZB", "08:06", "08:25"),
        ("D", "monday", "X 08:10, B 08:30"),
    )
    search = _search(planner, options=FEWER_CHANGES)

    [journey] = search.departing(MONDAY, "08:00:00", direct_limit=5).changes
    after = search.after_missed(journey, 1)

    assert after is not None
    assert _with_changes([after]) == [("08:06", "08:25", 2)]


def test_without_buses_no_part_of_the_answer_has_one(tmp_path: Path) -> None:
    planner = _planner(
        tmp_path,
        ("Bus", "monday", "A 08:01, B 08:10"),
        ("Replacement", "monday", "A 08:02, B 08:12"),
        ("OldBus", "monday", "A 08:02, X 08:05"),
        ("Tram", "monday", "A 08:03, X 08:08"),
        ("Ferry", "monday", "X 08:12, B 08:20"),
        ("OldBus", "monday", "X 08:14, B 08:21"),
        ("Unknown", "monday", "X 08:20, B 08:30"),
        # Another way, once by bus and once not.
        ("Tram2", "monday", "A 08:03, Y 08:08"),
        ("Bus", "monday", "Y 08:10, B 08:21"),
        ("Train", "monday", "Y 08:11, B 08:25"),
        route_types={
            "Bus": "700", "Replacement": "714", "OldBus": "3", "Tram": "900", "Tram2": "900",
            "Ferry": "1000", "Train": "109", "Unknown": "",
        },
    )

    def lines(journey: ScheduledJourney | None) -> list[str]:
        assert journey is not None
        return [leg.route_id for leg in journey.legs]

    assert _search(planner).departing(MONDAY, "08:00:00", direct_limit=5).direct != []
    search = _search(planner, options=WITHOUT_BUS)
    for found in (
        search.departing(MONDAY, "08:00:00", direct_limit=5),
        search.arriving(MONDAY, "08:24:00", direct_limit=5),
    ):
        assert found.direct == []
        assert [lines(journey) for journey in found.changes] == [["Tram", "Ferry"]]
        assert lines(search.after_missed(found.changes[0], 1)) == ["Unknown"]
    found = search.departing(MONDAY, "08:00:00", direct_limit=5)
    assert [lines(way) for way in search.other_ways(found)] == [["Tram2", "Train"]]
    found = search.arriving(MONDAY, "08:25:00", direct_limit=5)
    assert ["Tram2", "Train"] in [
        lines(journey) for journey in [*found.changes, *search.other_ways(found)]
    ]


def test_both_options_count_together(tmp_path: Path) -> None:
    planner = _planner(
        tmp_path,
        ("Bus", "monday", "A 08:05, B 08:40"),
        *_way("monday", "AXYB", "08:05", "08:40"),
        *_way("monday", "AZB", "08:06", "09:05"),
        ("Bus", "monday", "A 08:07, X 08:10"),
        ("Bus", "monday", "X 08:15, B 08:20"),
        route_types={f"{stops}{index}": "900" for stops in ("AXYB", "AZB") for index in range(3)},
    )

    def found(options: SearchOptions) -> list[tuple[str, str, int]]:
        search = _search(planner, options=options)
        return _with_changes(search.departing(MONDAY, "08:00:00", direct_limit=5).changes)

    assert found(WITHOUT_BUS) == [("08:05", "08:40", 2), ("08:06", "09:05", 1)]
    both = SearchOptions(fewer_changes=True, without_bus=True)
    assert found(both) == [("08:06", "09:05", 1)]
    # A direct bus within the limit would stand alone.
    assert found(FEWER_CHANGES) == []


def test_random_journeys_with_the_options_are_those_of_a_brute_force(tmp_path: Path) -> None:
    rng = random.Random(5)
    lines = {
        line + kind: stops
        for line, stops in {
            "D": "AB", "N1": "AX", "N2": "XB", "N3": "AY", "N4": "YB", "N5": "XY", "N6": "YX",
        }.items()
        for kind in ("", "bus")
    }
    chosen: list[tuple[int, int]] = []
    with_direct_beside, unlisted, lists = 0, 0, 0
    for night in range(28):
        # Minutes from the start of Monday, the search in the middle of them.
        middle = rng.choice([rng.randint(9 * 60, 15 * 60), rng.randint(23 * 60, 25 * 60)])
        # With one listed, a quick direct journey after a slow one is not shown.
        direct_limit = 1 if middle < 20 * 60 and rng.random() < 0.5 else 50
        rides: list[tuple[date, str, int, int]] = []

        def ride(line: str, departure: int, arrival: int) -> None:
            day = rng.choice([MONDAY, TUESDAY]) if departure >= 24 * 60 else MONDAY
            rides.append((day, line + rng.choice(["", "", "bus"]), departure, arrival))

        if direct_limit == 1:
            ride("D", middle - 60, middle + 75)
        for _ in range(rng.randint(1, 3)):
            # A quick way with two changes, and around half an hour after its arrival or before
            # its departure slower ones with one change and with none.
            start = middle + rng.randint(-70, 40)
            for line, begins in (("N1", 0), ("N5", 7), ("N4", 14)):
                ride(line, start + begins, start + begins + 5)
            if rng.random() < 0.7:
                leaves, arrives = rng.choice([(0, rng.randint(47, 51)), (rng.randint(-32, -28), 18)])
                ride("N3", start + leaves, start + leaves + 6)
                ride("N4", start + leaves + 8, start + arrives)
            if rng.random() < 0.4:
                leaves, arrives = rng.choice([(0, rng.randint(47, 51)), (rng.randint(-32, -28), 18)])
                ride("D", start + leaves, start + arrives)
        for _ in range(rng.randint(0, 15)):
            departure = middle + rng.randint(-100, 100)
            ride(rng.choice(["N1", "N2", "N3", "N4", "N5", "N6"]), departure, departure + rng.randint(3, 40))
        trips: list[Trip] = []
        for day, line, departure, arrival in rides:
            offset = (day - MONDAY).days * 24 * 60
            start, end = lines[line]
            calls = f"{start} {_clock(departure - offset)}, {end} {_clock(arrival - offset)}"
            trips.append((line, _WEEKDAYS[day.weekday()], calls))
        directory = tmp_path / str(night)
        directory.mkdir()
        planner = _planner(
            directory,
            *trips,
            route_types={line: "3" if line.endswith("bus") else "900" for line in lines},
        )
        for options in (
            SearchOptions(),
            FEWER_CHANGES,
            WITHOUT_BUS,
            SearchOptions(fewer_changes=True, without_bus=True),
        ):
            # A journey does not change from one service day to the other.
            tonight, tomorrow = (
                _all_journeys(
                    [
                        (lines[line][0], departure, lines[line][1], arrival)
                        for ride_day, line, departure, arrival in rides
                        if ride_day == day
                        and not (options.without_bus and line.endswith("bus"))
                    ]
                )
                for day in (MONDAY, TUESDAY)
            )
            journeys = tonight + tomorrow
            search = _search(planner, options=options)
            for is_arrival in (False, True):
                wanted = middle + (60 if is_arrival else -60)
                if is_arrival:
                    found = search.arriving(
                        MONDAY, f"{_clock(wanted)}:00", direct_limit=direct_limit
                    )
                    # Turned round in time, both directions are the same.
                    in_time = [
                        (-arrival, -departure, count)
                        for departure, arrival, count in journeys
                        if arrival <= wanted and departure >= wanted - 4 * 60
                    ]
                else:
                    found = search.departing(
                        MONDAY, f"{_clock(wanted)}:00", direct_limit=direct_limit
                    )
                    window = 8 * 60 if wanted >= 20 * 60 else 4 * 60
                    in_time = [
                        one for one in journeys if one[0] >= wanted and one[1] <= wanted + window
                    ]
                # Next to a direct journey of tonight, only direct ones are asked of tomorrow.
                asked = in_time
                if not is_arrival and any(
                    departure >= wanted and count == 1 for departure, _, count in tonight
                ):
                    asked = [one for one in in_time if one in tonight or one[2] == 1]
                shown = [
                    (*((-end, -start) if is_arrival else (start, end)), len(journey.legs))
                    for (start, end), journey in zip(_from_monday(found.changes), found.changes)
                ]
                case = (night, options, is_arrival)
                other_ways = search.other_ways(found)
                answer = [*found.changes, *other_ways]
                answer += [
                    after
                    for journey in found.changes
                    for index in range(1, len(journey.legs))
                    if (after := search.after_missed(journey, index)) is not None
                ]
                used = {leg.route_id for journey in answer for leg in journey.legs}
                used |= {journey.route_id for journey in found.direct}
                if options.without_bus:
                    assert not any(line.endswith("bus") for line in used), case
                if not in_time:
                    assert not shown and not found.direct, case
                    continue
                if not is_arrival and not found.direct:
                    # A direct one of tomorrow does not take the place of these.
                    most = min(count for *_, count in shown[:1]) if options.fewer_changes else 99
                    possible = [one for one in in_time if 1 < one[2] <= most]
                    full = _earliest_first(_unbeaten(possible))
                    assert shown == full[: len(shown)], case
                    if not tomorrow:
                        assert shown == full[:4], case
                    lists += len(shown) > 1
                fastest = min(arrival for _, arrival, _ in asked)
                if not options.fewer_changes:
                    # The fastest may be a direct one of tomorrow.
                    if min(one[2] for one in asked if one[1] == fastest) > 1:
                        assert shown[0][1] == fastest, case
                    continue
                near = [one for one in in_time if one[1] <= fastest + 30]
                is_direct_near = any(count == 1 for *_, count in near)
                is_direct_listed = any(
                    (-departure if is_arrival else arrival) <= fastest + 30
                    for departure, arrival in _from_monday(found.direct)
                )
                if is_arrival or direct_limit > 1:
                    assert is_direct_listed == is_direct_near, case
                unlisted += is_direct_near and not is_direct_listed
                rides_taken = min((count for *_, count in near if count > 1), default=1)
                if is_direct_listed:
                    rides_taken = 1
                rides_of_fastest = min(one[2] for one in asked if one[1] == fastest)
                chosen.append((rides_taken, rides_of_fastest))
                if rides_taken == 1:
                    assert found.direct and not shown, case
                    continue
                # The first of those with the fewest, and of the same arrival the last to leave.
                # With as many as the fastest, that one stays: what was not asked is not better.
                assert shown[0] == min(
                    (
                        one
                        for one in (asked if rides_taken == rides_of_fastest else near)
                        if one[2] == rides_taken
                    ),
                    key=lambda one: (one[1], -one[0]),
                ), case
                assert all(count <= rides_taken for *_, count in shown), case
                with_direct_beside += bool(found.direct)
                if found.direct:
                    assert len(shown) == 1, case
                assert all(len(journey.legs) <= rides_taken for journey in other_ways), case
    # The timetables are of the kind that this is about.
    assert sum(1 < fewest < of_fastest for fewest, of_fastest in chosen) >= 5
    assert sum(fewest == 1 < of_fastest for fewest, of_fastest in chosen) >= 5
    assert sum(1 < fewest == of_fastest for fewest, of_fastest in chosen) >= 5
    assert min(with_direct_beside, unlisted) >= 3
    assert lists >= 20


def test_of_the_same_arrival_only_the_fewest_changes_are_given(tmp_path: Path) -> None:
    planner = _planner(
        tmp_path,
        *_way("monday", "AUVWB", "08:07", "09:47"),
        *_way("monday", "ATXYZB", "08:08", "09:47"),
    )

    found = _search(planner).departing(MONDAY, "08:00:00", direct_limit=5)

    assert _with_changes(found.changes) == [("08:07", "09:47", 3)]


def test_a_journey_that_is_not_given_takes_no_other_ones_place(tmp_path: Path) -> None:
    planner = _planner(
        tmp_path,
        *_way("monday", "AXB", "23:50", "25:33"),
        *_way("monday", "AUVWB", "24:02", "25:33"),
        # Leaves later than the first, though not later than the one that is not given.
        *_way("monday", "AYB", "24:01", "25:40"),
    )

    found = _search(planner).departing(MONDAY, "23:45:00", direct_limit=5)

    assert _with_changes(found.changes) == [("23:50", "25:33", 1), ("24:01", "25:40", 1)]


def test_two_service_days_give_the_fewest_changes_for_the_same_arrival(tmp_path: Path) -> None:
    planner = _planner(
        tmp_path,
        *_way("monday", "AXB", "23:50", "25:33"),
        *_way("tuesday", "AUVWB", "00:02", "01:33"),
        *_way("tuesday", "AYB", "00:01", "01:40"),
        *_way("tuesday", "AYB", "02:00", "02:20"),
    )

    found = _search(planner).departing(MONDAY, "23:45:00", direct_limit=5)

    # What Tuesday has between 00:00 and 00:02 was not looked for, so the list ends there.
    assert _with_changes(found.changes) == [("23:50", "25:33", 1)]


def test_a_day_gives_another_journey_when_the_other_day_has_a_better_one_before(
    tmp_path: Path,
) -> None:
    planner = _planner(
        tmp_path,
        *_way("monday", "AXB", "23:50", "25:33"),
        *_way("monday", "AUVWB", "24:02", "25:33"),
        *_way("tuesday", "AYB", "00:00", "01:20"),
    )

    found = _search(planner).departing(MONDAY, "23:45:00", direct_limit=5)

    # 23:50 is the choice of Monday alone, and leaves before Tuesday's.
    assert _with_changes(found.changes) == [("00:00", "01:20", 1), ("24:02", "25:33", 3)]


def test_a_departure_hidden_by_a_way_with_fewer_changes_is_found(tmp_path: Path) -> None:
    planner = _planner(
        tmp_path,
        *_way("monday", "AXB", "08:10", "09:00"),
        # Two ways to the train of line T: a slow one, no better than 08:10, and one that
        # leaves later and changes once more.
        ("N1", "monday", "A 08:05, U 08:30"),
        ("N2", "monday", "A 08:29, Y 08:35"),
        ("N3", "monday", "Y 08:38, V 08:45"),
        ("T", "monday", "U 08:35, V 08:50, W 09:10"),
        ("N4", "monday", "W 09:15, B 09:43"),
        *_way("monday", "AZB", "08:29", "09:53"),
    )

    found = _search(planner).departing(MONDAY, "08:00:00", direct_limit=5)

    assert _with_changes(found.changes) == [("08:10", "09:00", 1), ("08:29", "09:43", 3)]


def test_a_journey_that_a_withheld_one_beats_is_left_out(tmp_path: Path) -> None:
    planner = _planner(
        tmp_path,
        *_way("monday", "ATB", "08:10", "09:00"),
        # Withheld, for it changes more than the first.
        *_way("monday", "AUVWB", "08:20", "09:00"),
        *_way("monday", "AXYZB", "08:15", "09:05"),
        *_way("monday", "ATB", "08:30", "09:30"),
    )

    found = _search(planner).departing(MONDAY, "08:00:00", direct_limit=5)

    assert _with_changes(found.changes) == [("08:10", "09:00", 1), ("08:30", "09:30", 1)]


def test_a_withheld_journey_of_the_other_service_day_beats_one_too(tmp_path: Path) -> None:
    planner = _planner(
        tmp_path,
        *_way("tuesday", "ATB", "00:00", "01:33"),
        *_way("tuesday", "AUVWB", "00:10", "01:33"),
        *_way("monday", "AXYZB", "24:05", "25:40"),
        *_way("monday", "ATB", "24:04", "25:50"),
        *_way("monday", "ATB", "24:30", "26:00"),
    )
    search = _search(planner)

    found = search.departing(MONDAY, "23:45:00", direct_limit=5)

    # Monday alone chose 24:05 and passed over 24:04, so the list ends before that...
    assert _with_changes(found.changes) == [("00:00", "01:33", 1)]
    # ... and nothing is lost for who goes on from there.
    later = search.departing(TUESDAY, "00:01:00", direct_limit=5)
    assert _with_changes(later.changes)[0] == ("00:10", "01:33", 3)


@pytest.mark.parametrize("fewer_changes", [False, True])
@pytest.mark.parametrize("without_bus", [False, True])
def test_every_search_uses_estimated_changes_only_when_asked_to(
    tmp_path: Path, fewer_changes: bool, without_bus: bool
) -> None:
    trips = (
        ("Z1", "monday", "A 08:12, Z 08:20"),
        ("Z2", "monday", "Z 08:25, B 08:38"),
        # Another way, and the next one from Y for who misses Z2. The timetable links
        # Y to no other stop.
        ("X1", "monday", "A 08:10, X 08:18"),
        ("Y1", "monday", "Y 08:24, B 08:40"),
        ("Y1", "monday", "Y 08:30, B 08:45"),
        ("X2", "monday", "A 09:10, X 09:18"),
        ("Y2", "monday", "Y 09:24, B 09:40"),
    )
    planner = _planner(
        tmp_path, *trips, route_types={line: "900" for line, _, _ in trips}
    )
    planner.set_estimated_transfers({"X": {"Y": 300}, "Z": {"Y": 300}})

    def estimates(journeys: Sequence[ScheduledJourney]) -> list[list[int | None]]:
        return [[change.estimated_seconds for change in journey.transfers] for journey in journeys]

    for is_asked in (False, True):
        search = _search(
            planner,
            options=SearchOptions(
                fewer_changes=fewer_changes,
                without_bus=without_bus,
                estimated_transfers=is_asked,
            ),
        )
        departing = search.departing(MONDAY, "09:00:00", direct_limit=5)
        assert estimates(departing.changes) == ([[300]] if is_asked else [])
        arriving = search.arriving(MONDAY, "09:45:00", direct_limit=5)
        assert estimates(arriving.changes) == ([[300], [None]] if is_asked else [[None]])
        for found in (
            search.departing(MONDAY, "08:00:00", direct_limit=5),
            search.arriving(MONDAY, "08:50:00", direct_limit=5),
        ):
            assert found.changes[0].departure_time == "08:12:00"
            other_ways = search.other_ways(found)
            assert bool(other_ways) is is_asked
            assert all(one == [300] for one in estimates(other_ways))
            after = search.after_missed(found.changes[0], 1)
            assert (after and after.departure_time) == ("08:30:00" if is_asked else None)


def test_an_estimated_change_can_be_the_way_with_fewer_changes(tmp_path: Path) -> None:
    planner = _planner(
        tmp_path,
        *_way("monday", "AUVB", "08:10", "08:40"),
        ("N1", "monday", "A 08:05, X 08:15"),
        ("N2", "monday", "Y 08:20, B 08:50"),
    )
    planner.set_estimated_transfers({"X": {"Y": 300}})

    for is_asked, expected in ((False, ("08:10", "08:40", 2)), (True, ("08:05", "08:50", 1))):
        search = _search(
            planner, options=SearchOptions(fewer_changes=True, estimated_transfers=is_asked)
        )
        for found in (
            search.departing(MONDAY, "08:00:00", direct_limit=5),
            search.arriving(MONDAY, "09:00:00", direct_limit=5),
        ):
            assert _with_changes(found.changes) == [expected]
