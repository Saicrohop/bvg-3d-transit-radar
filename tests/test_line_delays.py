from datetime import date, datetime
from pathlib import Path
from zoneinfo import ZoneInfo

import pytest

from bvg_radar.alerts.line_delays import (
    LineKey,
    PlannedTrip,
    line_delays,
    load_planned_trips,
    trip_delay_seconds,
)
from bvg_radar.planning.local_gtfs import LocalGtfsDataError
from bvg_radar.realtime.models import (
    StopScheduleRelationship,
    StopTimeUpdate,
    TripScheduleRelationship,
    TripUpdate,
)

SERVICE_DATE = date(2026, 12, 29)
LINE = LineKey("1", "s_bahn", "S1", 0)


def _at(hour: int, minute: int, *, day: date = SERVICE_DATE) -> int:
    local = datetime(
        day.year, day.month, day.day, hour, minute, tzinfo=ZoneInfo("Europe/Berlin")
    )
    return int(local.timestamp())


def _planned(*times: str, line: LineKey = LINE) -> PlannedTrip:
    """A trip with arrival equal to departure at stop sequences 1, 2, ..."""
    seconds = []
    for value in times or ("08:00", "08:10", "08:20"):
        hours, minutes = value.split(":")
        seconds.append(int(hours) * 3600 + int(minutes) * 60)
    return PlannedTrip(line, {i: (s, s) for i, s in enumerate(seconds, start=1)})


def _stop(
    sequence: int,
    *,
    departure: int | None = None,
    delay: int | None = None,
    arrival: int | None = None,
    relationship: StopScheduleRelationship = StopScheduleRelationship.SCHEDULED,
) -> StopTimeUpdate:
    return StopTimeUpdate(
        stop_sequence=sequence,
        stop_id=None,
        arrival_time=arrival,
        arrival_delay_seconds=None,
        departure_time=departure,
        departure_delay_seconds=delay,
        schedule_relationship=relationship,
    )


def _update(
    *stops: StopTimeUpdate,
    trip_id: str = "t",
    service_date: date = SERVICE_DATE,
    relationship: TripScheduleRelationship = TripScheduleRelationship.SCHEDULED,
) -> TripUpdate:
    return TripUpdate(
        entity_id=trip_id,
        trip_id=trip_id,
        route_id=None,
        service_date=service_date,
        trip_update_timestamp=None,
        stop_time_updates=stops,
        schedule_relationship=relationship,
    )


def test_measures_the_next_stop_not_the_past_one() -> None:
    update = _update(
        _stop(3, departure=_at(8, 32)),
        _stop(1, departure=_at(8, 20)),
        _stop(2, departure=_at(8, 22)),
    )

    assert trip_delay_seconds(update, _planned(), _at(8, 21)) == 720


def test_uses_the_arrival_when_there_is_no_departure() -> None:
    update = _update(_stop(2, arrival=_at(8, 22)))

    assert trip_delay_seconds(update, _planned(), _at(8, 5)) == 720


def test_departure_is_preferred_over_arrival() -> None:
    update = _update(_stop(2, arrival=_at(8, 15), departure=_at(8, 22)))

    assert trip_delay_seconds(update, _planned(), _at(8, 5)) == 720


def test_event_time_wins_over_the_delay_field() -> None:
    update = _update(_stop(2, departure=_at(8, 22), delay=0))

    assert trip_delay_seconds(update, _planned(), _at(8, 5)) == 720


def test_uses_the_delay_field_without_a_time() -> None:
    update = _update(_stop(2, delay=720))

    assert trip_delay_seconds(update, _planned(), _at(8, 5)) == 720


def test_ignores_skipped_and_no_data_stops() -> None:
    update = _update(
        _stop(1, delay=360, relationship=StopScheduleRelationship.NO_DATA),
        _stop(2, delay=60, relationship=StopScheduleRelationship.SKIPPED),
        _stop(3, departure=_at(8, 32)),
    )

    assert trip_delay_seconds(update, _planned(), _at(8, 5)) == 720


def test_trip_not_started_is_not_running() -> None:
    update = _update(_stop(1, delay=720))

    assert trip_delay_seconds(update, _planned(), _at(7, 59)) is None


def test_trip_held_at_its_first_stop_counts() -> None:
    update = _update(_stop(1, departure=_at(8, 12)))

    assert trip_delay_seconds(update, _planned(), _at(8, 5)) == 720


def test_finished_trip_is_not_running() -> None:
    update = _update(_stop(1, departure=_at(8, 1)), _stop(2, departure=_at(8, 11)))

    assert trip_delay_seconds(update, _planned(), _at(8, 30)) is None


def test_canceled_trip_has_no_delay() -> None:
    update = _update(
        _stop(2, delay=720), relationship=TripScheduleRelationship.CANCELED
    )

    assert trip_delay_seconds(update, _planned(), _at(8, 5)) is None


def test_implausible_delay_is_ignored() -> None:
    update = _update(_stop(2, departure=_at(12, 11)))

    assert trip_delay_seconds(update, _planned(), _at(8, 5)) is None


def test_night_trip_after_midnight() -> None:
    update = _update(
        _stop(1, departure=_at(0, 52)), service_date=date(2026, 12, 28)
    )

    assert trip_delay_seconds(update, _planned("24:40"), _at(0, 45)) == 720


def test_spring_clock_change() -> None:
    day = date(2027, 3, 28)
    update = _update(_stop(1, departure=_at(8, 12, day=day)), service_date=day)

    assert trip_delay_seconds(update, _planned(), _at(8, 5, day=day)) == 720


def test_same_name_of_two_agencies_stays_apart() -> None:
    first = LineKey("1", "u_bahn", "U1", 0)
    second = LineKey("796", "u_bahn", "U1", 0)
    planned = {"a": _planned(line=first), "b": _planned(line=second)}
    updates = [
        _update(_stop(2, delay=720), trip_id="a"),
        _update(_stop(2, delay=60), trip_id="b"),
    ]

    assert line_delays(updates, planned, _at(8, 5)) == {first: [720], second: [60]}


def test_four_route_ids_of_one_line_are_joined(tmp_path: Path) -> None:
    trip_ids = ["a", "b", "c", "d"]
    _write_gtfs(
        tmp_path,
        routes=[f"r{trip},1,S1,109" for trip in trip_ids],
        trips=[f"r{trip},{trip},0" for trip in trip_ids],
        stop_times=[f"{trip},08:00:00,08:00:00,1" for trip in trip_ids],
    )
    updates = [
        _update(_stop(1, delay=600 + index), trip_id=trip)
        for index, trip in enumerate(trip_ids)
    ]

    planned = load_planned_trips(tmp_path, trip_ids)

    assert line_delays(updates, planned, _at(8, 5)) == {LINE: [600, 601, 602, 603]}


def test_line_delays_leaves_out_unknown_and_not_running_trips() -> None:
    updates = [
        _update(_stop(2, delay=720), trip_id="unknown"),
        _update(_stop(1, delay=720), trip_id="later"),
    ]
    planned = {"later": _planned("09:00")}

    assert line_delays(updates, planned, _at(8, 5)) == {}


def test_loader_reads_only_wanted_trips(tmp_path: Path) -> None:
    _write_gtfs(
        tmp_path,
        routes=["r,796,,3"],
        trips=["r,wanted,", "r,other,1"],
        stop_times=[
            "wanted,24:40:00,24:41:00,4",
            "other,not-a-time,not-a-time,1",
        ],
    )

    planned = load_planned_trips(tmp_path, ["wanted", "missing"])

    assert planned == {
        "wanted": PlannedTrip(LineKey("796", "bus", "", None), {4: (88800, 88860)})
    }


@pytest.mark.parametrize(
    ("field", "route_type", "direction_id", "stop_sequence"),
    [
        ("route_type", "x", "0", "1"),
        ("direction_id", "3", "x", "1"),
        ("stop_sequence", "3", "0", "x"),
        ("stop_sequence", "3", "0", ""),
    ],
)
def test_loader_rejects_bad_numbers(
    tmp_path: Path,
    field: str,
    route_type: str,
    direction_id: str,
    stop_sequence: str,
) -> None:
    _write_gtfs(
        tmp_path,
        routes=[f"r,1,S1,{route_type}"],
        trips=[f"r,t,{direction_id}"],
        stop_times=[f"t,08:00:00,08:00:00,{stop_sequence}"],
    )

    with pytest.raises(LocalGtfsDataError, match=field):
        load_planned_trips(tmp_path, ["t"])


def _write_gtfs(
    directory: Path,
    *,
    routes: list[str],
    trips: list[str],
    stop_times: list[str],
) -> None:
    for filename, header, rows in (
        ("routes.txt", "route_id,agency_id,route_short_name,route_type", routes),
        ("trips.txt", "route_id,trip_id,direction_id", trips),
        ("stop_times.txt", "trip_id,arrival_time,departure_time,stop_sequence", stop_times),
    ):
        (directory / filename).write_text(
            "\n".join([header, *rows]) + "\n", encoding="utf-8-sig"
        )
