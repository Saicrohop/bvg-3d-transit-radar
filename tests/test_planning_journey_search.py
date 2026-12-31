import csv
import random
from collections.abc import Sequence
from datetime import date
from pathlib import Path

import pytest

from bvg_radar.planning.journey_search import FoundJourneys, JourneySearch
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

# Line, weekday, and the calls as "stop HH:MM". A and B are the two sides, X and Y a change.
Trip = tuple[str, str, str]


def _write_rows(path: Path, columns: Sequence[str], rows: Sequence[Sequence[str]]) -> None:
    with path.open("w", encoding="utf-8", newline="") as stream:
        csv.writer(stream).writerows([columns, *rows])


def _planner(directory: Path, *trips: Trip) -> LocalGtfsSchedulePlanner:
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
        [[line, line, "700"] for line in sorted({line for line, _, _ in trips})],
    )
    _write_rows(
        directory / "stops.txt",
        ["stop_id", "stop_name", "location_type", "parent_station", "platform_code"],
        [[stop_id, stop_id, "0", "", ""] for stop_id in "ABXY"],
    )
    _write_rows(
        directory / "transfers.txt",
        ["from_stop_id", "to_stop_id", "transfer_type", "min_transfer_time"],
        [["X", "X", "2", "120"], ["Y", "Y", "2", "120"]],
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
) -> JourneySearch:
    metadata = SnapshotMetadata("0" * 64, "2026-10-01T00:00:00Z", first_day, last_day)
    return JourneySearch(planner, metadata, origin=("A",), destination=("B",))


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
