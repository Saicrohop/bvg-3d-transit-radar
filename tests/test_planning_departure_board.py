import csv
from collections.abc import Sequence
from datetime import date
from pathlib import Path

import pytest

from bvg_radar.planning.departure_board import DepartureBoard, departure_board
from bvg_radar.planning.local_gtfs import (
    LocalGtfsSchedulePlanner,
    ScheduledDeparture,
    UnsupportedFrequencyService,
    UnsupportedStopLocation,
)
from bvg_radar.planning.snapshot import SnapshotMetadata

SUNDAY = date(2026, 11, 1)
MONDAY = date(2026, 11, 2)
TUESDAY = date(2026, 11, 3)
# The clock goes back in the night to this Sunday, and forward in the night to the other.
AUTUMN_SATURDAY, AUTUMN_SUNDAY = date(2026, 10, 24), date(2026, 10, 25)
SPRING_SATURDAY, SPRING_SUNDAY = date(2027, 3, 27), date(2027, 3, 28)
_WEEKDAYS = ("monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday")
# What follows a dash tells routes of the same short name apart.
_ROUTE_TYPES = {"U1": "400", "U1-other": "400", "U1-bus": "700"}

# Line, weekday, headsign, and the calls as "stop HH:MM", with a pickup type or a
# headsign of the stop after it. A1 and A2 are the platforms of the board, Z is elsewhere.
Trip = tuple[str, str, str, str]


def _write_rows(path: Path, columns: Sequence[str], rows: Sequence[Sequence[str]]) -> None:
    with path.open("w", encoding="utf-8", newline="") as stream:
        csv.writer(stream).writerows([columns, *rows])


def _planner(directory: Path, *trips: Trip) -> LocalGtfsSchedulePlanner:
    """The trip_id is the place of the trip in the list."""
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
            [line, line.partition("-")[0], _ROUTE_TYPES.get(line, "700")]
            for line in sorted({line for line, *_ in trips})
        ],
    )
    _write_rows(
        directory / "stops.txt",
        ["stop_id", "stop_name", "location_type", "parent_station"],
        [
            ["A", "Alpha", "1", ""],
            ["A1", "Alpha", "0", "A"],
            ["A2", "Alpha", "0", "A"],
            ["Z", "Omega", "0", ""],
        ],
    )
    _write_rows(
        directory / "trips.txt",
        ["route_id", "service_id", "trip_id", "trip_headsign"],
        [[line, day, str(index), headsign] for index, (line, day, headsign, _) in enumerate(trips)],
    )
    stop_times = []
    for index, (*_, calls) in enumerate(trips):
        for sequence, call in enumerate(calls.split(", ")):
            stop_id, time, *more = call.split()
            pickup_type = next((word for word in more if word.isdigit()), "0")
            stop_headsign = next((word for word in more if not word.isdigit()), "")
            stop_times.append(
                [str(index), stop_id, str(sequence), f"{time}:00", f"{time}:00", pickup_type, stop_headsign]
            )
    _write_rows(
        directory / "stop_times.txt",
        [
            "trip_id", "stop_id", "stop_sequence", "arrival_time", "departure_time",
            "pickup_type", "stop_headsign",
        ],
        stop_times,
    )
    return LocalGtfsSchedulePlanner(directory)


def _board(
    planner: LocalGtfsSchedulePlanner,
    service_date: date = MONDAY,
    departure_after: str = "08:00:00",
    *,
    first_day: date = date(2026, 10, 1),
    last_day: date = date(2027, 4, 30),
) -> DepartureBoard:
    metadata = SnapshotMetadata("0" * 64, "2026-10-01T00:00:00Z", first_day, last_day)
    return departure_board(
        planner,
        metadata,
        stop_ids=("A1", "A2"),
        service_date=service_date,
        departure_after=departure_after,
    )


def _times(departures: Sequence[ScheduledDeparture]) -> list[tuple[date, str]]:
    return [(one.service_date, one.departure_time[:5]) for one in departures]


def _rows(board: DepartureBoard) -> list[tuple[str | None, str | None, str, list[str]]]:
    return [
        (
            row.route_short_name,
            row.headsign,
            row.stop_id,
            [one.departure_time[:5] for one in row.departures],
        )
        for row in board.rows
    ]


def test_a_row_has_the_next_departure_and_at_most_two_more(tmp_path: Path) -> None:
    planner = _planner(
        tmp_path,
        *(
            ("M1", "monday", "East", f"A1 {time}, Z 23:00")
            for time in ("08:50", "07:59", "08:10", "08:30", "08:00")
        ),
        # The two after the next one may leave after the hour.
        ("M2", "monday", "West", "A1 08:20, Z 23:00"),
        ("M2", "monday", "West", "A1 20:00, Z 23:00"),
        ("M2", "monday", "West", "A1 20:01, Z 23:00"),
    )

    board = _board(planner)

    assert board.within_the_hour
    assert _rows(board) == [
        ("M1", "East", "A1", ["08:00", "08:10", "08:30"]),
        ("M2", "West", "A1", ["08:20", "20:00"]),
    ]
    assert [one.trip_id for one in board.rows[0].departures] == ["4", "2", "3"]
    assert (board.rows[0].route_id, board.rows[0].stop_name) == ("M1", "Alpha")


def test_each_line_mode_headsign_and_platform_has_a_row_of_its_own(tmp_path: Path) -> None:
    planner = _planner(
        tmp_path,
        ("U1", "monday", "East", "A1 08:01, Z 08:30"),
        ("U1", "monday", "East", "A2 08:02, Z 08:30"),
        ("U1", "monday", "West", "A1 08:03, Z 08:30"),
        ("U1-bus", "monday", "East", "A1 08:04, Z 08:30"),
        ("U2", "monday", "East", "A1 08:05, Z 08:30"),
        ("U1", "monday", "East", "A1 08:06, Z 08:30"),
        # The headsign shown at the stop counts.
        ("U1", "monday", "East", "A1 08:07 Depot, Z 08:30"),
    )

    board = _board(planner)

    assert _rows(board) == [
        ("U1", "East", "A1", ["08:01", "08:06"]),
        ("U1", "East", "A2", ["08:02"]),
        ("U1", "West", "A1", ["08:03"]),
        ("U1", "East", "A1", ["08:04"]),
        ("U2", "East", "A1", ["08:05"]),
        ("U1", "Depot", "A1", ["08:07"]),
    ]
    assert [row.route_id for row in board.rows[:4]] == ["U1", "U1", "U1", "U1-bus"]


def test_rows_are_ordered_by_the_next_departure_then_line_and_headsign(tmp_path: Path) -> None:
    planner = _planner(
        tmp_path,
        ("M2", "monday", "East", "A1 08:10, Z 08:30"),
        ("M1", "monday", "West", "A1 08:10, Z 08:30"),
        ("M1", "monday", "", "A1 08:10, Z 08:30"),
        ("M1", "monday", "East", "A2 08:10, Z 08:30"),
        ("M9", "monday", "East", "A2 08:09, Z 08:30"),
    )

    assert [(name, headsign) for name, headsign, *_ in _rows(_board(planner))] == [
        ("M9", "East"),
        ("M1", None),
        ("M1", "East"),
        ("M1", "West"),
        ("M2", "East"),
    ]


def test_trips_that_end_here_or_do_not_let_one_board_are_left_out(tmp_path: Path) -> None:
    planner = _planner(
        tmp_path,
        ("M1", "monday", "East", "Z 08:00, A1 08:10"),
        ("M1", "monday", "East", "A1 08:11 1, Z 08:30"),
        ("M1", "monday", "East", "A1 08:12 2, Z 08:30"),
        ("M1", "monday", "East", "A1 08:13 3, Z 08:30"),
        ("M1", "monday", "East", "A1 08:14, Z 08:30"),
        ("M1", "tuesday", "East", "A1 08:15, Z 08:30"),
    )

    assert _rows(_board(planner)) == [("M1", "East", "A1", ["08:14"])]


def test_routes_of_the_same_name_and_mode_share_a_row(tmp_path: Path) -> None:
    planner = _planner(
        tmp_path,
        ("U1", "monday", "East", "A1 08:01, Z 08:30"),
        ("U1-other", "monday", "East", "A1 08:05, Z 08:30"),
        ("U1", "monday", "East", "A1 08:09, Z 08:30"),
    )

    [row] = _board(planner).rows
    [later_row] = _board(planner, departure_after="08:02:00").rows

    assert [one.route_id for one in row.departures] == ["U1", "U1-other", "U1"]
    # The route is the one of the next departure.
    assert (row.route_id, later_row.route_id) == ("U1", "U1-other")


@pytest.mark.parametrize(
    ("calls", "expected"),
    [
        ("Z 08:00, A1 08:10, A2 08:12", []),
        ("Z 08:00, A1 08:10, A2 08:12, A1 08:14", []),
        # It goes on to elsewhere, at once or after another platform.
        ("Z 08:00, A1 08:10, Z 08:20", [("A1", "08:10")]),
        ("A1 08:10, A2 08:12, Z 08:20", [("A1", "08:10"), ("A2", "08:12")]),
        # A ring line comes back; on the way in it ends here.
        ("A1 08:10, Z 08:20, A1 08:30, A2 08:32", [("A1", "08:10")]),
    ],
)
def test_a_trip_that_goes_on_only_inside_the_station_is_left_out(
    tmp_path: Path, calls: str, expected: list[tuple[str, str]]
) -> None:
    planner = _planner(tmp_path, ("M1", "monday", "East", calls))

    board = _board(planner)

    assert [
        (row.stop_id, one.departure_time[:5]) for row in board.rows for one in row.departures
    ] == expected
    assert board.within_the_hour is bool(expected)


def test_a_trip_that_ends_inside_the_station_does_not_count_for_the_hour(tmp_path: Path) -> None:
    planner = _planner(
        tmp_path,
        ("M1", "monday", "East", "A1 08:10, A2 08:12"),
        ("M2", "monday", "East", "A1 09:30, Z 09:50"),
    )

    board = _board(planner)

    assert not board.within_the_hour
    assert _rows(board) == [("M2", "East", "A1", ["09:30"])]


def test_a_trip_that_calls_twice_is_listed_once_for_each_time(tmp_path: Path) -> None:
    planner = _planner(
        tmp_path,
        ("M1", "monday", "Ring", "A1 08:10, A1 08:10, Z 08:20, A1 08:30, Z 08:40, A1 08:50"),
    )

    assert _rows(_board(planner)) == [("M1", "Ring", "A1", ["08:10", "08:30"])]


@pytest.mark.parametrize(
    ("departure_after", "within_the_hour", "lines"),
    [
        ("07:10:00", True, ["M1"]),
        ("07:09:59", False, ["M1", "M2"]),
        # Twelve hours count to the end too.
        ("08:10:01", False, ["M2"]),
        ("08:50:00", False, ["M2"]),
    ],
)
def test_without_a_departure_in_the_hour_the_next_twelve_hours_count(
    tmp_path: Path, departure_after: str, within_the_hour: bool, lines: list[str]
) -> None:
    planner = _planner(
        tmp_path,
        ("M1", "monday", "East", "A1 08:10, Z 08:30"),
        ("M2", "monday", "East", "A1 19:09, Z 20:30"),
    )

    board = _board(planner, departure_after=departure_after)

    assert board.within_the_hour is within_the_hour
    assert [row.route_short_name for row in board.rows] == lines


@pytest.mark.parametrize(("departure_after", "is_found"), [("08:00:00", True), ("07:59:59", False)])
def test_the_twelve_hours_include_their_last_second(
    tmp_path: Path, departure_after: str, is_found: bool
) -> None:
    planner = _planner(tmp_path, ("M1", "monday", "East", "A1 20:00, Z 20:30"))

    board = _board(planner, departure_after=departure_after)

    assert not board.within_the_hour
    assert len(board.rows) == is_found


def test_before_midnight_both_service_days_are_ordered_by_instant(tmp_path: Path) -> None:
    planner = _planner(
        tmp_path,
        ("N1", "tuesday", "East", "A1 00:10, Z 00:30"),
        ("N1", "monday", "East", "A1 24:05, Z 24:30"),
        ("N1", "monday", "East", "A1 24:15, Z 24:30"),
        ("N1", "tuesday", "East", "A1 24:05, Z 24:30"),
        # A trip of Monday's early morning has left.
        ("N1", "monday", "East", "A1 00:07, Z 00:30"),
    )

    [row] = _board(planner, MONDAY, "23:50:00").rows

    assert _times(row.departures) == [(MONDAY, "24:05"), (TUESDAY, "00:10"), (MONDAY, "24:15")]
    # The same instant, asked as a time of Tuesday.
    assert _times(_board(planner, TUESDAY, "00:00:00").rows[0].departures) == _times(
        row.departures
    )


@pytest.mark.parametrize(
    ("departure_after", "expected"),
    [
        ("00:30:00", ["24:40", "30:59"]),
        ("06:59:00", ["30:59"]),
        ("07:00:00", []),
    ],
)
def test_the_day_before_counts_until_seven(
    tmp_path: Path, departure_after: str, expected: list[str]
) -> None:
    planner = _planner(
        tmp_path,
        ("N1", "monday", "East", "A1 24:40, Z 25:00"),
        ("N1", "monday", "East", "A1 30:59, Z 31:10"),
    )

    board = _board(planner, TUESDAY, departure_after)

    assert [_times(row.departures) for row in board.rows] == (
        [[(MONDAY, time) for time in expected]] if expected else []
    )


def test_days_outside_the_timetable_are_not_asked(tmp_path: Path) -> None:
    planner = _planner(
        tmp_path,
        *(
            ("N1", day, "East", f"A1 {time}, Z 26:00")
            for day in ("sunday", "monday", "tuesday")
            for time in ("00:20", "23:55", "24:10")
        ),
    )

    first = _board(planner, MONDAY, "00:05:00", first_day=MONDAY, last_day=MONDAY)
    last = _board(planner, MONDAY, "23:50:00", first_day=MONDAY, last_day=MONDAY)

    assert [_times(row.departures) for row in first.rows] == [[(MONDAY, "00:20")]]
    assert [_times(row.departures) for row in last.rows] == [
        [(MONDAY, "23:55"), (MONDAY, "24:10")]
    ]
    # With the days around it, both would have more.
    assert _times(_board(planner, MONDAY, "00:05:00").rows[0].departures) == [
        (SUNDAY, "24:10"), (MONDAY, "00:20"),
    ]
    assert _times(_board(planner, MONDAY, "23:50:00").rows[0].departures) == [
        (MONDAY, "23:55"), (MONDAY, "24:10"), (TUESDAY, "00:20"),
    ]


@pytest.mark.parametrize(
    ("saturday", "sunday", "wanted", "expected"),
    [
        # Sunday begins 25 hours after Saturday: its 00:10 is Saturday's 25:10...
        (AUTUMN_SATURDAY, AUTUMN_SUNDAY, (AUTUMN_SATURDAY, "24:30:00"), ["24:40", "00:10", "25:40"]),
        (AUTUMN_SATURDAY, AUTUMN_SUNDAY, (AUTUMN_SUNDAY, "00:00:00"), ["00:10", "25:40"]),
        # ...and in spring 23 hours after it: its 00:10 is Saturday's 23:10.
        (SPRING_SATURDAY, SPRING_SUNDAY, (SPRING_SATURDAY, "23:00:00"), ["00:10", "24:40", "25:40"]),
        (SPRING_SATURDAY, SPRING_SUNDAY, (SPRING_SUNDAY, "01:30:00"), ["24:40", "25:40"]),
    ],
)
def test_departures_are_merged_by_instant_when_the_clock_changes(
    tmp_path: Path,
    saturday: date,
    sunday: date,
    wanted: tuple[date, str],
    expected: list[str],
) -> None:
    planner = _planner(
        tmp_path,
        ("N1", "saturday", "East", "A1 24:40, Z 26:00"),
        ("N1", "saturday", "East", "A1 25:40, Z 26:00"),
        ("N1", "sunday", "East", "A1 00:10, Z 01:00"),
    )

    board = _board(planner, *wanted)

    assert board.within_the_hour
    assert [_times(row.departures) for row in board.rows] == [
        [(sunday if time == "00:10" else saturday, time) for time in expected]
    ]


def test_the_latest_time_that_can_be_asked_for_has_no_departures(tmp_path: Path) -> None:
    planner = _planner(tmp_path, ("M1", "monday", "East", "A1 08:10, Z 08:30"))

    assert _board(planner, MONDAY, "999:59:59") == DepartureBoard(False, ())


def test_departures_between_include_both_ends_and_all_stops_by_departure(tmp_path: Path) -> None:
    planner = _planner(
        tmp_path,
        *(
            ("M1", "monday", "East", f"{call}, Z 09:00")
            for call in ("A1 08:30", "A2 08:20", "A1 08:10", "A2 08:09", "A2 08:31")
        ),
    )

    departures = planner.departures_between(
        stop_ids=("A1", "A2", "A1"),
        service_date=MONDAY,
        from_time="08:10:00",
        until_time="08:30:00",
    )

    assert [(one.stop_id, one.departure_time) for one in departures] == [
        ("A1", "08:10:00"), ("A2", "08:20:00"), ("A1", "08:30:00"),
    ]


def test_departures_between_refuse_what_the_journey_search_refuses(tmp_path: Path) -> None:
    planner = _planner(tmp_path, ("M1", "monday", "East", "A1 08:10, Z 08:30"))
    request = {"service_date": MONDAY, "from_time": "08:00:00", "until_time": "09:00:00"}

    with pytest.raises(ValueError, match="Unknown GTFS stop_id"):
        planner.departures_between(stop_ids=("A1", "NOWHERE"), **request)
    with pytest.raises(UnsupportedStopLocation):
        planner.departures_between(stop_ids=("A",), **request)
    with pytest.raises(ValueError, match="must not be empty"):
        planner.departures_between(stop_ids=(), **request)


def test_departures_between_refuse_frequency_service(tmp_path: Path) -> None:
    planner = _planner(tmp_path, ("M1", "monday", "East", "A1 08:10, Z 08:30"))
    _write_rows(
        tmp_path / "frequencies.txt",
        ["trip_id", "start_time", "end_time", "headway_secs"],
        [["0", "08:00:00", "09:00:00", "600"]],
    )

    with pytest.raises(UnsupportedFrequencyService):
        _board(planner)
