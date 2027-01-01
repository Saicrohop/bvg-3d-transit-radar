import csv
import random
from collections.abc import Iterable, Iterator
from datetime import date
from pathlib import Path

import pytest

from bvg_radar.planning.local_gtfs import (
    LocalGtfsDataError,
    OPERATION_UNCONFIRMED_MESSAGE,
    LocalGtfsSchedulePlanner,
    OfficialTransfer,
    RouteDetails,
    ScheduledJourney,
    ScheduledTransfer,
    StopRecord,
    UnsupportedStopLocation,
    UnsupportedFrequencyService,
    parse_gtfs_time,
)
from bvg_radar.planning.shapes import ShapeStore


SERVICE_DATE = date(2026, 10, 21)
TRANSFER_COLUMNS = [
    "from_stop_id",
    "to_stop_id",
    "transfer_type",
    "min_transfer_time",
    "from_route_id",
    "to_route_id",
    "from_trip_id",
    "to_trip_id",
]
PATHWAY_COLUMNS = [
    "pathway_id",
    "from_stop_id",
    "to_stop_id",
    "pathway_mode",
    "is_bidirectional",
    "traversal_time",
    "length",
    "stair_count",
    "max_slope",
    "min_width",
    "signposted_as",
]


def _write_csv(path: Path, fieldnames: list[str], rows: list[dict[str, str]]) -> None:
    with path.open("w", encoding="utf-8", newline="") as stream:
        writer = csv.DictWriter(stream, fieldnames=fieldnames)
        writer.writeheader()
        writer.writerows(rows)


def _write_transfers(directory: Path, rows: list[dict[str, str]]) -> None:
    _write_csv(directory / "transfers.txt", TRANSFER_COLUMNS, rows)


def _write_pathways(directory: Path, rows: list[dict[str, str]]) -> None:
    _write_csv(directory / "pathways.txt", PATHWAY_COLUMNS, rows)


def _transfer_row(
    from_stop_id: str,
    to_stop_id: str,
    transfer_type: int,
    min_transfer_time: int | None = None,
    from_route_id: str | None = None,
    to_route_id: str | None = None,
    from_trip_id: str | None = None,
    to_trip_id: str | None = None,
) -> dict[str, str]:
    return {
        "from_stop_id": from_stop_id,
        "to_stop_id": to_stop_id,
        "transfer_type": str(transfer_type),
        "min_transfer_time": "" if min_transfer_time is None else str(min_transfer_time),
        "from_route_id": from_route_id or "",
        "to_route_id": to_route_id or "",
        "from_trip_id": from_trip_id or "",
        "to_trip_id": to_trip_id or "",
    }


def _pathway_row(
    pathway_id: str,
    from_stop_id: str,
    to_stop_id: str,
    traversal_time: int | None,
    *,
    is_bidirectional: int = 0,
    pathway_mode: int = 1,
) -> dict[str, str]:
    return {
        "pathway_id": pathway_id,
        "from_stop_id": from_stop_id,
        "to_stop_id": to_stop_id,
        "pathway_mode": str(pathway_mode),
        "is_bidirectional": str(is_bidirectional),
        "traversal_time": "" if traversal_time is None else str(traversal_time),
        "length": "",
        "stair_count": "",
        "max_slope": "",
        "min_width": "",
        "signposted_as": "",
    }


def _write_gtfs(directory: Path) -> Path:
    directory.mkdir()
    _write_csv(
        directory / "routes.txt",
        ["route_id", "route_short_name", "route_type", "route_color"],
        [
            {"route_id": "R1", "route_short_name": "X1", "route_type": "400", "route_color": "ff0000"},
            {"route_id": "R2", "route_short_name": "X2", "route_type": "109", "route_color": ""},
            {"route_id": "R3", "route_short_name": "X3", "route_type": "3", "route_color": "zz12"},
            {"route_id": "R4", "route_short_name": "X4"},
            {"route_id": "R5", "route_short_name": "X5"},
            {"route_id": "R6", "route_short_name": "X6"},
        ],
    )
    _write_csv(
        directory / "trips.txt",
        ["route_id", "service_id", "trip_id", "trip_headsign", "direction_id"],
        [
            {"route_id": "R1", "service_id": "WEEKDAY", "trip_id": "before", "trip_headsign": "Early", "direction_id": "0"},
            {"route_id": "R2", "service_id": "WEEKDAY", "trip_id": "next", "trip_headsign": "Later", "direction_id": "1"},
            {"route_id": "R3", "service_id": "ONCE", "trip_id": "added", "trip_headsign": "Added", "direction_id": "0"},
            {"route_id": "R4", "service_id": "CANCELLED_SERVICE", "trip_id": "removed", "trip_headsign": "Removed", "direction_id": "0"},
            {"route_id": "R1", "service_id": "WEEKEND", "trip_id": "weekend", "trip_headsign": "Weekend", "direction_id": "0"},
            {"route_id": "R5", "service_id": "WEEKDAY", "trip_id": "overnight", "trip_headsign": "Night", "direction_id": "0"},
            {"route_id": "R6", "service_id": "WEEKDAY", "trip_id": "no-pickup", "trip_headsign": "Restricted", "direction_id": "0"},
            {"route_id": "R6", "service_id": "WEEKDAY", "trip_id": "phone", "trip_headsign": "Call to board", "direction_id": "0"},
            {"route_id": "R6", "service_id": "WEEKDAY", "trip_id": "coordinate", "trip_headsign": "Meet the driver", "direction_id": "0"},
            {"route_id": "R1", "service_id": "WEEKDAY", "trip_id": "transfer-leg", "trip_headsign": "Transfer", "direction_id": "0"},
            {"route_id": "R5", "service_id": "WEEKDAY", "trip_id": "transfer-leg-2", "trip_headsign": "Second Transfer", "direction_id": "0"},
            {"route_id": "R2", "service_id": "WEEKDAY", "trip_id": "pathway-leg", "trip_headsign": "Pathway", "direction_id": "0"},
            {"route_id": "R3", "service_id": "WEEKDAY", "trip_id": "pathway-incoming", "trip_headsign": "Reverse Pathway", "direction_id": "0"},
        ],
    )
    _write_csv(
        directory / "stops.txt",
        ["stop_id", "stop_name", "location_type", "parent_station", "stop_lat", "stop_lon"],
        [
            {"stop_id": "S1", "stop_name": "Start Platform", "location_type": "0", "parent_station": "STATION", "stop_lat": "52.5", "stop_lon": "13.4"},
            {"stop_id": "S2", "stop_name": "Destination Platform", "location_type": "0", "parent_station": "DEST_STATION"},
            {"stop_id": "S3", "stop_name": "Transfer Platform", "location_type": "0", "parent_station": "OTHER_STATION"},
            {"stop_id": "S4", "stop_name": "Final Platform", "location_type": "0", "parent_station": "FINAL_STATION"},
            {"stop_id": "S5", "stop_name": "Pathway Platform", "location_type": "0", "parent_station": "DEST_STATION"},
            {"stop_id": "PATH_NODE", "stop_name": "Station Walk Node", "location_type": "3", "parent_station": "DEST_STATION"},
            {"stop_id": "PATH_NODE_FAST", "stop_name": "Station Walk Node Fast", "location_type": "3", "parent_station": "DEST_STATION"},
            {"stop_id": "STATION", "stop_name": "Start Station", "location_type": "1", "parent_station": ""},
            {"stop_id": "DEST_STATION", "stop_name": "Destination Station", "location_type": "1", "parent_station": ""},
            {"stop_id": "OTHER_STATION", "stop_name": "Other Station", "location_type": "1", "parent_station": ""},
            {"stop_id": "FINAL_STATION", "stop_name": "Final Station", "location_type": "1", "parent_station": ""},
        ],
    )
    _write_csv(
        directory / "calendar.txt",
        ["service_id", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday", "start_date", "end_date"],
        [
            {"service_id": "WEEKDAY", "monday": "0", "tuesday": "0", "wednesday": "1", "thursday": "0", "friday": "0", "saturday": "0", "sunday": "0", "start_date": "20261001", "end_date": "20261031"},
            {"service_id": "CANCELLED_SERVICE", "monday": "0", "tuesday": "0", "wednesday": "1", "thursday": "0", "friday": "0", "saturday": "0", "sunday": "0", "start_date": "20261001", "end_date": "20261031"},
            {"service_id": "WEEKEND", "monday": "0", "tuesday": "0", "wednesday": "0", "thursday": "0", "friday": "0", "saturday": "1", "sunday": "0", "start_date": "20261001", "end_date": "20261031"},
        ],
    )
    _write_csv(
        directory / "calendar_dates.txt",
        ["service_id", "date", "exception_type"],
        [
            {"service_id": "ONCE", "date": "20261021", "exception_type": "1"},
            {"service_id": "CANCELLED_SERVICE", "date": "20261021", "exception_type": "2"},
        ],
    )
    stop_time_rows = []
    schedules = {
        "before": ("08:20:00", "08:50:00"),
        "next": ("08:30:00", "09:00:00"),
        "added": ("08:25:00", "08:55:00"),
        "removed": ("08:27:00", "08:50:00"),
        "weekend": ("08:15:00", "08:40:00"),
        "overnight": ("25:10:00", "25:40:00"),
        "no-pickup": ("08:28:00", "08:55:00"),
        "phone": ("08:21:00", "08:51:00"),
        "coordinate": ("08:23:00", "08:53:00"),
    }
    for trip_id, (departure, arrival) in schedules.items():
        stop_time_rows.extend(
            [
                {"trip_id": trip_id, "stop_id": "S1", "stop_sequence": "1", "arrival_time": departure, "departure_time": departure, "pickup_type": {"no-pickup": "1", "phone": "2", "coordinate": "3"}.get(trip_id, "0"), "drop_off_type": "0"},
                {"trip_id": trip_id, "stop_id": "S2", "stop_sequence": "2", "arrival_time": arrival, "departure_time": arrival, "pickup_type": "0", "drop_off_type": "0"},
            ]
        )
    # A pair of trips via S2 must not be reported as a direct ride to S3.
    _write_csv(
        directory / "stop_times.txt",
        ["trip_id", "stop_id", "stop_headsign", "stop_sequence", "arrival_time", "departure_time", "pickup_type", "drop_off_type"],
        stop_time_rows
        + [
            {"trip_id": "transfer-leg", "stop_id": "S2", "stop_sequence": "1", "arrival_time": "09:00:00", "departure_time": "09:00:00", "pickup_type": "0", "drop_off_type": "0"},
            {"trip_id": "transfer-leg", "stop_id": "S3", "stop_sequence": "2", "arrival_time": "09:20:00", "departure_time": "09:20:00", "pickup_type": "0", "drop_off_type": "0"},
            {"trip_id": "transfer-leg-2", "stop_id": "S3", "stop_sequence": "1", "arrival_time": "09:30:00", "departure_time": "09:30:00", "pickup_type": "0", "drop_off_type": "0"},
            {"trip_id": "transfer-leg-2", "stop_id": "S4", "stop_sequence": "2", "arrival_time": "09:45:00", "departure_time": "09:45:00", "pickup_type": "0", "drop_off_type": "0"},
            {"trip_id": "pathway-leg", "stop_id": "S5", "stop_sequence": "1", "arrival_time": "08:51:40", "departure_time": "08:51:40", "pickup_type": "0", "drop_off_type": "0"},
            {"trip_id": "pathway-leg", "stop_id": "S4", "stop_sequence": "2", "arrival_time": "09:20:00", "departure_time": "09:20:00", "pickup_type": "0", "drop_off_type": "0"},
            {"trip_id": "pathway-incoming", "stop_id": "S4", "stop_sequence": "1", "arrival_time": "08:20:00", "departure_time": "08:20:00", "pickup_type": "0", "drop_off_type": "0"},
            {"trip_id": "pathway-incoming", "stop_id": "S5", "stop_sequence": "2", "arrival_time": "08:30:00", "departure_time": "08:30:00", "pickup_type": "0", "drop_off_type": "0"},
        ],
    )
    _write_transfers(directory, [])
    _write_pathways(directory, [])
    return directory


def test_finds_direct_schedule_journeys_and_labels_operation_unconfirmed(tmp_path: Path) -> None:
    planner = LocalGtfsSchedulePlanner(_write_gtfs(tmp_path / "GTFS"))

    journeys = planner.find_direct_journeys(
        origin_stop_id="S1",
        destination_stop_id="S2",
        service_date=SERVICE_DATE,
        departure_after="08:24:00",
    )

    assert [journey.trip_id for journey in journeys] == ["added", "next", "overnight"]
    assert [journey.departure_time for journey in journeys] == [
        "08:25:00",
        "08:30:00",
        "25:10:00",
    ]
    assert journeys[0].route_short_name == "X3"
    assert journeys[0].arrival_time == "08:55:00"
    assert journeys[0].duration_seconds == 30 * 60
    assert all(journey.operation_confirmed is False for journey in journeys)
    assert all(journey.operation_message == OPERATION_UNCONFIRMED_MESSAGE for journey in journeys)


def test_journey_search_skips_pickups_requiring_separate_arrangements(
    tmp_path: Path,
) -> None:
    planner = LocalGtfsSchedulePlanner(_write_gtfs(tmp_path / "GTFS"))

    direct = planner.find_direct_journeys(
        origin_stop_id="S1",
        destination_stop_id="S2",
        service_date=SERVICE_DATE,
        departure_after="08:21:00",
    )
    earliest = planner.find_earliest_journey(
        origin_stop_id="S1",
        destination_stop_id="S2",
        service_date=SERVICE_DATE,
        departure_after="08:21:00",
    )

    assert [journey.trip_id for journey in direct] == ["added", "next", "overnight"]
    assert earliest is not None
    assert earliest.legs[0].trip_id == "added"


def test_direct_prototype_does_not_synthesize_a_transfer_route(tmp_path: Path) -> None:
    planner = LocalGtfsSchedulePlanner(_write_gtfs(tmp_path / "GTFS"))

    journeys = planner.find_direct_journeys(
        origin_stop_id="S1",
        destination_stop_id="S3",
        service_date=SERVICE_DATE,
        departure_after="08:00:00",
    )

    assert journeys == ()


def test_finds_earliest_itinerary_through_an_explicit_minimum_transfer(
    tmp_path: Path,
) -> None:
    gtfs_directory = _write_gtfs(tmp_path / "GTFS")
    _write_transfers(
        gtfs_directory,
        [
            {
                "from_stop_id": "S2",
                "to_stop_id": "S2",
                "transfer_type": "2",
                "min_transfer_time": "300",
                "from_route_id": "",
                "to_route_id": "",
                "from_trip_id": "",
                "to_trip_id": "",
            }
        ],
    )
    planner = LocalGtfsSchedulePlanner(gtfs_directory)

    journey = planner.find_earliest_journey(
        origin_stop_id="S1",
        destination_stop_id="S3",
        service_date=SERVICE_DATE,
        departure_after="08:00:00",
    )

    assert journey is not None
    assert len(journey.legs) == 2
    assert journey.legs[0].from_stop_id == "S1"
    assert journey.legs[0].to_stop_id == "S2"
    assert journey.legs[1].from_stop_id == "S2"
    assert journey.legs[1].to_stop_id == "S3"
    assert len(journey.transfers) == 1
    assert journey.transfers[0].transfer_type == 2
    assert journey.transfers[0].min_transfer_time_seconds == 300
    assert journey.transfers[0].scheduled_gap_seconds >= 300
    assert journey.arrival_time == "09:20:00"
    assert journey.operation_confirmed is False
    assert journey.operation_message == OPERATION_UNCONFIRMED_MESSAGE


def test_does_not_infer_transfer_when_minimum_time_is_not_met(tmp_path: Path) -> None:
    gtfs_directory = _write_gtfs(tmp_path / "GTFS")
    _write_transfers(
        gtfs_directory,
        [
            {
                "from_stop_id": "S2",
                "to_stop_id": "S2",
                "transfer_type": "2",
                "min_transfer_time": "601",
                "from_route_id": "",
                "to_route_id": "",
                "from_trip_id": "",
                "to_trip_id": "",
            }
        ],
    )
    planner = LocalGtfsSchedulePlanner(gtfs_directory)

    journey = planner.find_earliest_journey(
        origin_stop_id="S1",
        destination_stop_id="S3",
        service_date=SERVICE_DATE,
        departure_after="08:00:00",
    )

    assert journey is None


def test_earliest_journey_can_be_a_direct_trip_without_transfers(tmp_path: Path) -> None:
    planner = LocalGtfsSchedulePlanner(_write_gtfs(tmp_path / "GTFS"))

    journey = planner.find_earliest_journey(
        origin_stop_id="S1",
        destination_stop_id="S2",
        service_date=SERVICE_DATE,
        departure_after="08:24:00",
    )

    assert journey is not None
    assert len(journey.legs) == 1
    assert journey.transfers == ()
    assert journey.legs[0].trip_id == "added"
    assert journey.departure_time == "08:25:00"


def test_timed_transfer_rule_is_preserved_without_inventing_a_minimum(
    tmp_path: Path,
) -> None:
    gtfs_directory = _write_gtfs(tmp_path / "GTFS")
    _write_transfers(gtfs_directory, [_transfer_row("S2", "S2", 1)])
    planner = LocalGtfsSchedulePlanner(gtfs_directory)

    journey = planner.find_earliest_journey(
        origin_stop_id="S1",
        destination_stop_id="S3",
        service_date=SERVICE_DATE,
        departure_after="08:00:00",
    )

    assert journey is not None
    assert journey.transfers[0].transfer_type == 1
    assert journey.transfers[0].min_transfer_time_seconds is None
    assert journey.transfers[0].scheduled_gap_seconds >= 0


def test_station_level_transfer_rule_expands_to_its_platform(tmp_path: Path) -> None:
    gtfs_directory = _write_gtfs(tmp_path / "GTFS")
    _write_transfers(
        gtfs_directory,
        [_transfer_row("DEST_STATION", "DEST_STATION", 2, 300)],
    )
    planner = LocalGtfsSchedulePlanner(gtfs_directory)

    journey = planner.find_earliest_journey(
        origin_stop_id="S1",
        destination_stop_id="S3",
        service_date=SERVICE_DATE,
        departure_after="08:00:00",
    )

    assert journey is not None
    assert journey.transfers[0].from_stop_id == "S2"
    assert journey.transfers[0].to_stop_id == "S2"


def test_trip_specific_rule_overrides_route_and_generic_rules(tmp_path: Path) -> None:
    gtfs_directory = _write_gtfs(tmp_path / "GTFS")
    _write_transfers(
        gtfs_directory,
        [
            _transfer_row("S2", "S2", 2, 1200),
            _transfer_row("S2", "S2", 3, from_route_id="R1", to_route_id="R1"),
            _transfer_row(
                "S2",
                "S2",
                2,
                300,
                from_trip_id="before",
                to_trip_id="transfer-leg",
            ),
        ],
    )
    planner = LocalGtfsSchedulePlanner(gtfs_directory)

    journey = planner.find_earliest_journey(
        origin_stop_id="S1",
        destination_stop_id="S3",
        service_date=SERVICE_DATE,
        departure_after="08:00:00",
    )

    assert journey is not None
    assert journey.legs[0].trip_id == "before"
    assert journey.transfers[0].transfer_type == 2
    assert journey.transfers[0].min_transfer_time_seconds == 300


def test_route_search_supports_more_than_one_explicit_transfer(tmp_path: Path) -> None:
    gtfs_directory = _write_gtfs(tmp_path / "GTFS")
    _write_transfers(
        gtfs_directory,
        [
            _transfer_row("S2", "S2", 2, 300),
            _transfer_row("S3", "S3", 2, 300),
        ],
    )
    planner = LocalGtfsSchedulePlanner(gtfs_directory)

    journey = planner.find_earliest_journey(
        origin_stop_id="S1",
        destination_stop_id="S4",
        service_date=SERVICE_DATE,
        departure_after="08:00:00",
    )

    assert journey is not None
    assert len(journey.legs) == 3
    assert journey.legs[0].trip_id in {"before", "added"}
    assert journey.legs[1].trip_id == "transfer-leg"
    assert journey.legs[2].trip_id == "transfer-leg-2"
    assert len(journey.transfers) == 2
    assert journey.arrival_time == "09:45:00"


def test_parent_station_is_rejected_until_internal_walk_is_modeled(tmp_path: Path) -> None:
    planner = LocalGtfsSchedulePlanner(_write_gtfs(tmp_path / "GTFS"))

    with pytest.raises(UnsupportedStopLocation, match="platform stop"):
        planner.find_direct_journeys(
            origin_stop_id="STATION",
            destination_stop_id="S2",
            service_date=SERVICE_DATE,
            departure_after="08:00:00",
        )


def test_invalid_time_is_rejected_without_using_a_static_fallback(tmp_path: Path) -> None:
    planner = LocalGtfsSchedulePlanner(_write_gtfs(tmp_path / "GTFS"))

    with pytest.raises(ValueError, match="GTFS time"):
        planner.find_direct_journeys(
            origin_stop_id="S1",
            destination_stop_id="S2",
            service_date=SERVICE_DATE,
            departure_after="8:99:00",
        )


def test_stop_time_index_is_reused_across_direct_queries(tmp_path: Path) -> None:
    planner = LocalGtfsSchedulePlanner(_write_gtfs(tmp_path / "GTFS"))

    first = planner.find_direct_journeys(
        origin_stop_id="S1",
        destination_stop_id="S2",
        service_date=SERVICE_DATE,
        departure_after="08:24:00",
    )
    cached_index = planner._stop_time_index
    second = planner.find_direct_journeys(
        origin_stop_id="S1",
        destination_stop_id="S2",
        service_date=SERVICE_DATE,
        departure_after="08:24:00",
    )

    assert cached_index is not None
    assert planner._stop_time_index is cached_index
    assert second == first


def test_looping_trip_returns_only_its_best_direct_segment(tmp_path: Path) -> None:
    gtfs_directory = _write_gtfs(tmp_path / "GTFS")
    with (gtfs_directory / "trips.txt").open("a", encoding="utf-8", newline="") as stream:
        writer = csv.DictWriter(
            stream,
            fieldnames=["route_id", "service_id", "trip_id", "trip_headsign", "direction_id"],
        )
        writer.writerow(
            {"route_id": "R1", "service_id": "WEEKDAY", "trip_id": "loop", "trip_headsign": "Loop", "direction_id": "0"}
        )
    with (gtfs_directory / "stop_times.txt").open("a", encoding="utf-8", newline="") as stream:
        writer = csv.DictWriter(
            stream,
            fieldnames=["trip_id", "stop_id", "stop_headsign", "stop_sequence", "arrival_time", "departure_time", "pickup_type", "drop_off_type"],
        )
        writer.writerows(
            [
                {"trip_id": "loop", "stop_id": "S1", "stop_sequence": "1", "arrival_time": "08:26:00", "departure_time": "08:26:00", "pickup_type": "0", "drop_off_type": "0"},
                {"trip_id": "loop", "stop_id": "S2", "stop_sequence": "2", "arrival_time": "08:40:00", "departure_time": "08:40:00", "pickup_type": "0", "drop_off_type": "0"},
                {"trip_id": "loop", "stop_id": "S1", "stop_sequence": "3", "arrival_time": "08:50:00", "departure_time": "08:50:00", "pickup_type": "0", "drop_off_type": "0"},
                {"trip_id": "loop", "stop_id": "S2", "stop_sequence": "4", "arrival_time": "09:00:00", "departure_time": "09:00:00", "pickup_type": "0", "drop_off_type": "0"},
            ]
        )
    planner = LocalGtfsSchedulePlanner(gtfs_directory)

    journeys = planner.find_direct_journeys(
        origin_stop_id="S1",
        destination_stop_id="S2",
        service_date=SERVICE_DATE,
        departure_after="08:24:00",
    )
    loop_journeys = [journey for journey in journeys if journey.trip_id == "loop"]

    assert len(loop_journeys) == 1
    assert loop_journeys[0].departure_time == "08:26:00"
    assert loop_journeys[0].arrival_time == "08:40:00"


def _add_path_trips(gtfs_directory: Path) -> None:
    with (gtfs_directory / "trips.txt").open("a", encoding="utf-8", newline="") as stream:
        writer = csv.DictWriter(
            stream,
            fieldnames=["route_id", "service_id", "trip_id", "trip_headsign", "direction_id"],
        )
        writer.writerows(
            [
                {"route_id": "R1", "service_id": "WEEKDAY", "trip_id": "path", "trip_headsign": "Path", "direction_id": "0"},
                {"route_id": "R1", "service_id": "WEEKDAY", "trip_id": "path-loop", "trip_headsign": "Loop", "direction_id": "0"},
            ]
        )
    with (gtfs_directory / "stop_times.txt").open("a", encoding="utf-8", newline="") as stream:
        writer = csv.DictWriter(
            stream,
            fieldnames=["trip_id", "stop_id", "stop_headsign", "stop_sequence", "arrival_time", "departure_time", "pickup_type", "drop_off_type"],
        )
        rows = [
            ("path", "S1", 1, "24:00:00", "24:05:00"),
            ("path", "S2", 2, "24:10:00", "24:11:00"),
            ("path", "S3", 3, "24:20:00", "24:21:00"),
            ("path-loop", "S1", 1, "07:00:00", "07:01:00"),
            ("path-loop", "S2", 2, "07:10:00", "07:11:00"),
            ("path-loop", "S1", 3, "07:20:00", "07:21:00"),
            ("path-loop", "S2", 4, "07:30:00", "07:31:00"),
        ]
        writer.writerows(
            {"trip_id": trip, "stop_id": stop, "stop_sequence": str(sequence), "arrival_time": arrival, "departure_time": departure, "pickup_type": "0", "drop_off_type": "0"}
            for trip, stop, sequence, arrival, departure in rows
        )


def test_scheduled_path_includes_endpoints_in_sequence_order(tmp_path: Path) -> None:
    gtfs_directory = _write_gtfs(tmp_path / "GTFS")
    _add_path_trips(gtfs_directory)
    planner = LocalGtfsSchedulePlanner(gtfs_directory)

    path = planner.scheduled_path(
        trip_id="path", from_stop_id="S1", to_stop_id="S3", departure_time="24:05:00"
    )

    assert [p.stop_id for p in path] == ["S1", "S2", "S3"]
    assert [p.stop_name for p in path] == [
        "Start Platform",
        "Destination Platform",
        "Transfer Platform",
    ]
    assert [(p.lat, p.lon) for p in path] == [(52.5, 13.4), (None, None), (None, None)]
    assert [p.arrival_time for p in path] == ["24:00:00", "24:10:00", "24:20:00"]
    assert [p.departure_time for p in path] == ["24:05:00", "24:11:00", "24:21:00"]


def test_scheduled_path_on_loop_trip_uses_matching_departure(tmp_path: Path) -> None:
    gtfs_directory = _write_gtfs(tmp_path / "GTFS")
    _add_path_trips(gtfs_directory)
    planner = LocalGtfsSchedulePlanner(gtfs_directory)

    path = planner.scheduled_path(
        trip_id="path-loop", from_stop_id="S1", to_stop_id="S2", departure_time="07:21:00"
    )

    assert [p.departure_time for p in path] == ["07:21:00", "07:31:00"]
    assert [p.stop_id for p in path] == ["S1", "S2"]


@pytest.mark.parametrize(
    "arguments",
    [
        {"trip_id": "nope", "from_stop_id": "S1", "to_stop_id": "S3", "departure_time": "24:05:00"},
        {"trip_id": "path", "from_stop_id": "nope", "to_stop_id": "S3", "departure_time": "24:05:00"},
        {"trip_id": "path", "from_stop_id": "S1", "to_stop_id": "nope", "departure_time": "24:05:00"},
        {"trip_id": "path", "from_stop_id": "S1", "to_stop_id": "S3", "departure_time": "24:06:00"},
        {"trip_id": "path", "from_stop_id": "S3", "to_stop_id": "S1", "departure_time": "24:21:00"},
        {"trip_id": "", "from_stop_id": "S1", "to_stop_id": "S3", "departure_time": "24:05:00"},
        {"trip_id": "path", "from_stop_id": " ", "to_stop_id": "S3", "departure_time": "24:05:00"},
        {"trip_id": "path", "from_stop_id": "S1", "to_stop_id": "", "departure_time": "24:05:00"},
        {"trip_id": "path", "from_stop_id": "S1", "to_stop_id": "S3", "departure_time": ""},
    ],
)
def test_scheduled_path_unknown_trip_or_stop_raises_value_error(
    tmp_path: Path, arguments: dict[str, str]
) -> None:
    gtfs_directory = _write_gtfs(tmp_path / "GTFS")
    _add_path_trips(gtfs_directory)
    planner = LocalGtfsSchedulePlanner(gtfs_directory)

    with pytest.raises(ValueError):
        planner.scheduled_path(**arguments)


def _add_shapes(gtfs_directory: Path, shape_id_by_trip: dict[str, str]) -> None:
    """Place the stops S1, S2 and S3 along a track that turns a corner after S2."""
    trips_path = gtfs_directory / "trips.txt"
    with trips_path.open(encoding="utf-8", newline="") as stream:
        trips = list(csv.DictReader(stream))
    for trip in trips:
        trip["shape_id"] = shape_id_by_trip.get(trip["trip_id"], "")
    _write_csv(trips_path, list(trips[0]), trips)
    stops_path = gtfs_directory / "stops.txt"
    with stops_path.open(encoding="utf-8", newline="") as stream:
        stops = list(csv.DictReader(stream))
    places = {"S1": ("52.5", "13.40"), "S2": ("52.5", "13.41"), "S3": ("52.51", "13.42")}
    for stop in stops:
        if stop["stop_id"] in places:
            stop["stop_lat"], stop["stop_lon"] = places[stop["stop_id"]]
    _write_csv(stops_path, list(stops[0]), stops)
    (gtfs_directory / "shapes.txt").write_text(
        "shape_id,shape_pt_lat,shape_pt_lon,shape_pt_sequence\n"
        "corner,52.5,13.40,0\n"
        "corner,52.5,13.42,1\n"
        "corner,52.51,13.42,2\n",
        encoding="utf-8",
    )


def test_ride_shape_gives_the_track_of_the_ride(tmp_path: Path) -> None:
    gtfs_directory = _write_gtfs(tmp_path / "GTFS")
    _add_path_trips(gtfs_directory)
    _add_shapes(gtfs_directory, {"path": "corner"})
    planner = LocalGtfsSchedulePlanner(gtfs_directory)
    planner.warm_up()

    track = planner.ride_shape(
        trip_id="path", from_stop_id="S2", to_stop_id="S3", departure_time="24:11:00"
    )

    assert track is not None
    assert [(round(lat, 5), round(lon, 5)) for lat, lon in track] == [
        (52.5, 13.41),
        (52.5, 13.42),
        (52.51, 13.42),
    ]


def test_rides_of_the_same_line_place_its_stops_once(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    gtfs_directory = _write_gtfs(tmp_path / "GTFS")
    _add_path_trips(gtfs_directory)
    _add_shapes(gtfs_directory, {"path": "corner"})
    planner = LocalGtfsSchedulePlanner(gtfs_directory)
    reads: list[str] = []
    real_points = ShapeStore.points

    def counted(self: ShapeStore, shape_id: str) -> object:
        reads.append(shape_id)
        return real_points(self, shape_id)

    monkeypatch.setattr(ShapeStore, "points", counted)

    for from_stop_id, departure_time in (("S1", "24:05:00"), ("S2", "24:11:00")):
        assert planner.ride_shape(
            trip_id="path",
            from_stop_id=from_stop_id,
            to_stop_id="S3",
            departure_time=departure_time,
        )

    assert reads == ["corner"]


def test_a_track_that_could_not_be_read_is_tried_again(tmp_path: Path) -> None:
    gtfs_directory = _write_gtfs(tmp_path / "GTFS")
    _add_path_trips(gtfs_directory)
    _add_shapes(gtfs_directory, {"path": "corner"})
    planner = LocalGtfsSchedulePlanner(gtfs_directory)
    planner.warm_up()
    ride = {
        "trip_id": "path",
        "from_stop_id": "S1",
        "to_stop_id": "S3",
        "departure_time": "24:05:00",
    }
    shapes_path = gtfs_directory / "shapes.txt"
    away = shapes_path.rename(gtfs_directory / "away.txt")

    assert planner.ride_shape(**ride) is None
    away.rename(shapes_path)
    assert planner.ride_shape(**ride) is not None


@pytest.mark.parametrize("shape_id", ["", "unknown"])
def test_ride_shape_without_a_readable_shape_is_none(tmp_path: Path, shape_id: str) -> None:
    gtfs_directory = _write_gtfs(tmp_path / "GTFS")
    _add_path_trips(gtfs_directory)
    _add_shapes(gtfs_directory, {"path": shape_id})
    planner = LocalGtfsSchedulePlanner(gtfs_directory)

    assert (
        planner.ride_shape(
            trip_id="path", from_stop_id="S1", to_stop_id="S3", departure_time="24:05:00"
        )
        is None
    )


def test_ride_shape_without_the_shape_id_column_is_none(tmp_path: Path) -> None:
    gtfs_directory = _write_gtfs(tmp_path / "GTFS")
    _add_path_trips(gtfs_directory)
    planner = LocalGtfsSchedulePlanner(gtfs_directory)
    ride = {"trip_id": "path", "from_stop_id": "S1", "to_stop_id": "S3"}

    assert planner.ride_shape(**ride, departure_time="24:05:00") is None
    with pytest.raises(ValueError):
        planner.ride_shape(**ride, departure_time="24:06:00")


def test_route_specific_prohibition_overrides_generic_timed_rule(tmp_path: Path) -> None:
    gtfs_directory = _write_gtfs(tmp_path / "GTFS")
    _write_transfers(
        gtfs_directory,
        [
            _transfer_row("S2", "S2", 1, 240),
            _transfer_row("S2", "S2", 3, from_route_id="R1", to_route_id="R1"),
        ],
    )
    planner = LocalGtfsSchedulePlanner(gtfs_directory)

    journey = planner.find_earliest_journey(
        origin_stop_id="S1",
        destination_stop_id="S3",
        service_date=SERVICE_DATE,
        departure_after="08:00:00",
    )

    assert journey is not None
    assert journey.legs[0].trip_id == "added"
    assert journey.transfers[0].transfer_type == 1
    assert journey.transfers[0].scheduled_gap_seconds == 300


def test_missing_minimum_time_on_type_two_rule_fails_closed(tmp_path: Path) -> None:
    gtfs_directory = _write_gtfs(tmp_path / "GTFS")
    _write_transfers(gtfs_directory, [_transfer_row("S2", "S2", 2)])

    with pytest.raises(LocalGtfsDataError, match="requires min_transfer_time"):
        LocalGtfsSchedulePlanner(gtfs_directory)


def test_unsorted_trip_rows_fail_closed_instead_of_building_a_wrong_index(
    tmp_path: Path,
) -> None:
    gtfs_directory = _write_gtfs(tmp_path / "GTFS")
    stop_times_path = gtfs_directory / "stop_times.txt"
    with stop_times_path.open(encoding="utf-8-sig", newline="") as stream:
        rows = list(csv.DictReader(stream))
    trip_rows: dict[str, list[dict[str, str]]] = {}
    for row in rows:
        trip_rows.setdefault(row["trip_id"], []).append(row)
    reordered_rows = [
        row
        for trip_id in reversed(tuple(trip_rows))
        for row in trip_rows[trip_id]
    ]
    _write_csv(
        stop_times_path,
        [
            "trip_id",
            "stop_id",
            "stop_headsign",
            "stop_sequence",
            "arrival_time",
            "departure_time",
            "pickup_type",
            "drop_off_type",
        ],
        reordered_rows,
    )
    planner = LocalGtfsSchedulePlanner(gtfs_directory)

    with pytest.raises(LocalGtfsDataError, match="grouped in trips.txt order"):
        planner.find_earliest_journey(
            origin_stop_id="S1",
            destination_stop_id="S3",
            service_date=SERVICE_DATE,
            departure_after="08:00:00",
        )


def test_pathway_only_transfer_uses_shortest_directed_timed_path(tmp_path: Path) -> None:
    gtfs_directory = _write_gtfs(tmp_path / "GTFS")
    _write_pathways(
        gtfs_directory,
        [
            _pathway_row("slow-1", "S2", "PATH_NODE", 30),
            _pathway_row("slow-2", "PATH_NODE", "S5", 45),
            _pathway_row("fast-1", "S2", "PATH_NODE_FAST", 10),
            _pathway_row("fast-2", "PATH_NODE_FAST", "S5", 10),
        ],
    )
    planner = LocalGtfsSchedulePlanner(gtfs_directory)

    journey = planner.find_earliest_journey(
        origin_stop_id="S1",
        destination_stop_id="S4",
        service_date=SERVICE_DATE,
        departure_after="08:00:00",
    )

    assert journey is not None
    assert [leg.trip_id for leg in journey.legs] == ["before", "pathway-leg"]
    assert journey.transfers[0].transfer_type is None
    assert journey.transfers[0].pathway_traversal_seconds == 20
    assert journey.transfers[0].pathway_stop_ids == (
        "S2",
        "PATH_NODE_FAST",
        "S5",
    )
    assert journey.transfers[0].pathway_ids == ("fast-1", "fast-2")


def test_explicit_transfer_minimum_and_path_time_use_the_stricter_bound(
    tmp_path: Path,
) -> None:
    gtfs_directory = _write_gtfs(tmp_path / "GTFS")
    _write_transfers(
        gtfs_directory,
        [_transfer_row("S2", "S5", 2, 100)],
    )
    _write_pathways(
        gtfs_directory,
        [
            _pathway_row("fast-1", "S2", "PATH_NODE_FAST", 10),
            _pathway_row("fast-2", "PATH_NODE_FAST", "S5", 10),
        ],
    )
    planner = LocalGtfsSchedulePlanner(gtfs_directory)

    journey = planner.find_earliest_journey(
        origin_stop_id="S1",
        destination_stop_id="S4",
        service_date=SERVICE_DATE,
        departure_after="08:00:00",
    )

    assert journey is not None
    assert journey.legs[0].trip_id == "before"
    assert journey.transfers[0].min_transfer_time_seconds == 100
    assert journey.transfers[0].pathway_traversal_seconds == 20
    assert journey.transfers[0].scheduled_gap_seconds == 100


def test_unidirectional_pathway_is_not_reversed_implicitly(tmp_path: Path) -> None:
    gtfs_directory = _write_gtfs(tmp_path / "GTFS")
    _write_pathways(
        gtfs_directory,
        [
            _pathway_row("one-way-1", "S2", "PATH_NODE", 30),
            _pathway_row("one-way-2", "PATH_NODE", "S5", 45),
        ],
    )
    planner = LocalGtfsSchedulePlanner(gtfs_directory)

    journey = planner.find_earliest_journey(
        origin_stop_id="S4",
        destination_stop_id="S3",
        service_date=SERVICE_DATE,
        departure_after="08:00:00",
    )

    assert journey is None


def test_bidirectional_pathway_supports_reverse_station_transfer(tmp_path: Path) -> None:
    gtfs_directory = _write_gtfs(tmp_path / "GTFS")
    _write_pathways(
        gtfs_directory,
        [
            _pathway_row("two-way-1", "S2", "PATH_NODE", 30, is_bidirectional=1),
            _pathway_row("two-way-2", "PATH_NODE", "S5", 45, is_bidirectional=1),
        ],
    )
    planner = LocalGtfsSchedulePlanner(gtfs_directory)

    journey = planner.find_earliest_journey(
        origin_stop_id="S4",
        destination_stop_id="S3",
        service_date=SERVICE_DATE,
        departure_after="08:00:00",
    )

    assert journey is not None
    assert [leg.trip_id for leg in journey.legs] == [
        "pathway-incoming",
        "transfer-leg",
    ]
    assert journey.transfers[0].pathway_traversal_seconds == 75
    assert journey.transfers[0].pathway_stop_ids == (
        "S5",
        "PATH_NODE",
        "S2",
    )


def test_missing_pathway_traversal_time_is_not_guessed(tmp_path: Path) -> None:
    gtfs_directory = _write_gtfs(tmp_path / "GTFS")
    _write_pathways(
        gtfs_directory,
        [
            _pathway_row("timed", "S2", "PATH_NODE", 30),
            _pathway_row("untimed", "PATH_NODE", "S5", None),
        ],
    )
    planner = LocalGtfsSchedulePlanner(gtfs_directory)

    journey = planner.find_earliest_journey(
        origin_stop_id="S1",
        destination_stop_id="S4",
        service_date=SERVICE_DATE,
        departure_after="08:00:00",
    )

    assert journey is None


def test_zero_pathway_traversal_time_is_ignored_like_a_missing_time(
    tmp_path: Path,
) -> None:
    # The VBB snapshot of 2026-12-10 ships two zero-length walkways with
    # traversal_time=0; they must not make the whole snapshot unavailable.
    gtfs_directory = _write_gtfs(tmp_path / "GTFS")
    _write_pathways(
        gtfs_directory,
        [
            _pathway_row("timed", "S2", "PATH_NODE", 30),
            _pathway_row("zero", "PATH_NODE", "S5", 0),
        ],
    )
    planner = LocalGtfsSchedulePlanner(gtfs_directory)

    journey = planner.find_earliest_journey(
        origin_stop_id="S1",
        destination_stop_id="S4",
        service_date=SERVICE_DATE,
        departure_after="08:00:00",
    )

    assert journey is None


def test_negative_pathway_traversal_time_still_fails_closed(tmp_path: Path) -> None:
    gtfs_directory = _write_gtfs(tmp_path / "GTFS")
    _write_pathways(
        gtfs_directory,
        [_pathway_row("negative", "S2", "PATH_NODE", -5)],
    )

    with pytest.raises(LocalGtfsDataError, match="traversal_time"):
        LocalGtfsSchedulePlanner(gtfs_directory)


def test_prohibited_transfer_rule_cannot_be_bypassed_by_a_pathway(
    tmp_path: Path,
) -> None:
    gtfs_directory = _write_gtfs(tmp_path / "GTFS")
    _write_transfers(gtfs_directory, [_transfer_row("S2", "S5", 3)])
    _write_pathways(
        gtfs_directory,
        [
            _pathway_row("fast-1", "S2", "PATH_NODE_FAST", 10),
            _pathway_row("fast-2", "PATH_NODE_FAST", "S5", 10),
        ],
    )
    planner = LocalGtfsSchedulePlanner(gtfs_directory)

    journey = planner.find_earliest_journey(
        origin_stop_id="S1",
        destination_stop_id="S4",
        service_date=SERVICE_DATE,
        departure_after="08:00:00",
    )

    assert journey is None


def test_pathway_endpoint_marked_stop_access_one_fails_closed(tmp_path: Path) -> None:
    gtfs_directory = _write_gtfs(tmp_path / "GTFS")
    stops_path = gtfs_directory / "stops.txt"
    with stops_path.open(encoding="utf-8-sig", newline="") as stream:
        rows = list(csv.DictReader(stream))
    for row in rows:
        row["stop_access"] = "1" if row["stop_id"] == "PATH_NODE" else "0"
    _write_csv(
        stops_path,
        ["stop_id", "stop_name", "location_type", "parent_station", "stop_access", "stop_lat", "stop_lon"],
        rows,
    )
    _write_pathways(
        gtfs_directory,
        [_pathway_row("blocked-node", "S2", "PATH_NODE", 30)],
    )

    with pytest.raises(LocalGtfsDataError, match="stop_access=1"):
        LocalGtfsSchedulePlanner(gtfs_directory)


def test_next_scheduled_departures_respect_service_and_pickup_rules(
    tmp_path: Path,
) -> None:
    planner = LocalGtfsSchedulePlanner(_write_gtfs(tmp_path / "GTFS"))

    departures = planner.find_next_scheduled_departures(
        stop_id="S1",
        service_date=SERVICE_DATE,
        departure_after="08:00:00",
        limit=10,
    )

    assert [departure.trip_id for departure in departures] == [
        "before",
        "phone",
        "coordinate",
        "added",
        "next",
        "overnight",
    ]
    assert [departure.pickup_type for departure in departures] == [0, 2, 3, 0, 0, 0]
    assert [departure.departure_time for departure in departures] == [
        "08:20:00",
        "08:21:00",
        "08:23:00",
        "08:25:00",
        "08:30:00",
        "25:10:00",
    ]
    assert departures[0].scheduled_wait_seconds == 20 * 60
    assert departures[1].trip_headsign == "Call to board"
    assert all(departure.operation_confirmed is False for departure in departures)
    assert all(
        departure.operation_message == OPERATION_UNCONFIRMED_MESSAGE
        for departure in departures
    )


def test_next_scheduled_departures_keep_gtfs_service_day_after_midnight(
    tmp_path: Path,
) -> None:
    planner = LocalGtfsSchedulePlanner(_write_gtfs(tmp_path / "GTFS"))

    departures = planner.find_next_scheduled_departures(
        stop_id="S1",
        service_date=SERVICE_DATE,
        departure_after="24:00:00",
    )

    assert [departure.trip_id for departure in departures] == ["overnight"]
    assert departures[0].departure_time == "25:10:00"
    assert departures[0].scheduled_wait_seconds == 4_200


def test_stop_headsign_overrides_trip_headsign_on_the_selected_platform(
    tmp_path: Path,
) -> None:
    gtfs_directory = _write_gtfs(tmp_path / "GTFS")
    stop_times_path = gtfs_directory / "stop_times.txt"
    with stop_times_path.open(encoding="utf-8-sig", newline="") as stream:
        rows = list(csv.DictReader(stream))
    for row in rows:
        if row["trip_id"] == "before" and row["stop_id"] == "S1":
            row["stop_headsign"] = "Platform-specific destination"
    _write_csv(
        stop_times_path,
        [
            "trip_id",
            "stop_id",
            "stop_headsign",
            "stop_sequence",
            "arrival_time",
            "departure_time",
            "pickup_type",
            "drop_off_type",
        ],
        rows,
    )
    planner = LocalGtfsSchedulePlanner(gtfs_directory)

    departures = planner.find_next_scheduled_departures(
        stop_id="S1",
        service_date=SERVICE_DATE,
        departure_after="08:00:00",
        limit=1,
    )

    assert departures[0].trip_id == "before"
    assert departures[0].trip_headsign == "Platform-specific destination"


def test_departure_board_fails_closed_when_frequency_service_is_present(
    tmp_path: Path,
) -> None:
    gtfs_directory = _write_gtfs(tmp_path / "GTFS")
    _write_csv(
        gtfs_directory / "frequencies.txt",
        ["trip_id", "start_time", "end_time", "headway_secs", "exact_times"],
        [
            {
                "trip_id": "before",
                "start_time": "08:00:00",
                "end_time": "09:00:00",
                "headway_secs": "600",
                "exact_times": "0",
            }
        ],
    )
    planner = LocalGtfsSchedulePlanner(gtfs_directory)

    with pytest.raises(LocalGtfsDataError, match="frequencies.txt"):
        planner.find_next_scheduled_departures(
            stop_id="S1",
            service_date=SERVICE_DATE,
            departure_after="08:00:00",
        )


def test_next_scheduled_departures_reject_station_parent_and_invalid_limit(
    tmp_path: Path,
) -> None:
    planner = LocalGtfsSchedulePlanner(_write_gtfs(tmp_path / "GTFS"))

    with pytest.raises(UnsupportedStopLocation):
        planner.find_next_scheduled_departures(
            stop_id="STATION",
            service_date=SERVICE_DATE,
            departure_after="08:00:00",
        )
    with pytest.raises(ValueError, match="limit"):
        planner.find_next_scheduled_departures(
            stop_id="S1",
            service_date=SERVICE_DATE,
            departure_after="08:00:00",
            limit=True,
        )


def test_direct_journey_fails_closed_when_frequency_service_is_present(
    tmp_path: Path,
) -> None:
    gtfs_directory = _write_gtfs(tmp_path / "GTFS")
    _write_csv(
        gtfs_directory / "frequencies.txt",
        ["trip_id", "start_time", "end_time", "headway_secs", "exact_times"],
        [
            {
                "trip_id": "before",
                "start_time": "08:00:00",
                "end_time": "09:00:00",
                "headway_secs": "600",
                "exact_times": "0",
            }
        ],
    )
    planner = LocalGtfsSchedulePlanner(gtfs_directory)

    with pytest.raises(LocalGtfsDataError, match="frequencies.txt"):
        planner.find_direct_journeys(
            origin_stop_id="S1",
            destination_stop_id="S2",
            service_date=SERVICE_DATE,
            departure_after="08:00:00",
        )


def test_transfer_journey_fails_closed_when_frequency_service_is_present(
    tmp_path: Path,
) -> None:
    gtfs_directory = _write_gtfs(tmp_path / "GTFS")
    _write_csv(
        gtfs_directory / "frequencies.txt",
        ["trip_id", "start_time", "end_time", "headway_secs", "exact_times"],
        [
            {
                "trip_id": "before",
                "start_time": "08:00:00",
                "end_time": "09:00:00",
                "headway_secs": "600",
                "exact_times": "0",
            }
        ],
    )
    planner = LocalGtfsSchedulePlanner(gtfs_directory)

    with pytest.raises(LocalGtfsDataError, match="frequencies.txt"):
        planner.find_earliest_journey(
            origin_stop_id="S1",
            destination_stop_id="S2",
            service_date=SERVICE_DATE,
            departure_after="08:00:00",
        )


@pytest.mark.parametrize("search_method", ["departures", "direct", "earliest"])
def test_frequency_service_raises_its_typed_error(
    tmp_path: Path,
    search_method: str,
) -> None:
    gtfs_directory = _write_gtfs(tmp_path / "GTFS")
    _write_csv(
        gtfs_directory / "frequencies.txt",
        ["trip_id", "start_time", "end_time", "headway_secs", "exact_times"],
        [
            {
                "trip_id": "before",
                "start_time": "08:00:00",
                "end_time": "09:00:00",
                "headway_secs": "600",
                "exact_times": "0",
            }
        ],
    )
    planner = LocalGtfsSchedulePlanner(gtfs_directory)

    with pytest.raises(UnsupportedFrequencyService):
        if search_method == "departures":
            planner.find_next_scheduled_departures(
                stop_id="S1",
                service_date=SERVICE_DATE,
                departure_after="08:00:00",
            )
        elif search_method == "direct":
            planner.find_direct_journeys(
                origin_stop_id="S1",
                destination_stop_id="S2",
                service_date=SERVICE_DATE,
                departure_after="08:00:00",
            )
        else:
            planner.find_earliest_journey(
                origin_stop_id="S1",
                destination_stop_id="S2",
                service_date=SERVICE_DATE,
                departure_after="08:00:00",
            )


@pytest.mark.parametrize("search_method", ["direct", "earliest"])
def test_identical_stop_journeys_still_reject_frequency_service(
    tmp_path: Path,
    search_method: str,
) -> None:
    gtfs_directory = _write_gtfs(tmp_path / "GTFS")
    _write_csv(
        gtfs_directory / "frequencies.txt",
        ["trip_id", "start_time", "end_time", "headway_secs", "exact_times"],
        [
            {
                "trip_id": "before",
                "start_time": "08:00:00",
                "end_time": "09:00:00",
                "headway_secs": "600",
                "exact_times": "0",
            }
        ],
    )
    planner = LocalGtfsSchedulePlanner(gtfs_directory)

    with pytest.raises(UnsupportedFrequencyService):
        if search_method == "direct":
            planner.find_direct_journeys(
                origin_stop_id="S1",
                destination_stop_id="S1",
                service_date=SERVICE_DATE,
                departure_after="08:00:00",
            )
        else:
            planner.find_earliest_journey(
                origin_stop_id="S1",
                destination_stop_id="S1",
                service_date=SERVICE_DATE,
                departure_after="08:00:00",
            )


def test_direct_and_transfer_journeys_prefer_boarding_stop_headsign(
    tmp_path: Path,
) -> None:
    gtfs_directory = _write_gtfs(tmp_path / "GTFS")
    stop_times_path = gtfs_directory / "stop_times.txt"
    with stop_times_path.open("r", encoding="utf-8", newline="") as stream:
        rows = list(csv.DictReader(stream))
    for row in rows:
        if row["trip_id"] == "before" and row["stop_id"] == "S1":
            row["stop_headsign"] = "Direct Stop Headsign"
        if row["trip_id"] == "added" and row["stop_id"] == "S1":
            row["stop_headsign"] = "First Leg Stop Headsign"
        if row["trip_id"] == "transfer-leg" and row["stop_id"] == "S2":
            row["stop_headsign"] = "Transfer Leg Stop Headsign"
    _write_csv(
        stop_times_path,
        [
            "trip_id",
            "stop_id",
            "stop_headsign",
            "stop_sequence",
            "arrival_time",
            "departure_time",
            "pickup_type",
            "drop_off_type",
        ],
        rows,
    )
    _write_transfers(
        gtfs_directory,
        [_transfer_row("S2", "S2", 2, min_transfer_time=300)],
    )
    planner = LocalGtfsSchedulePlanner(gtfs_directory)

    direct = planner.find_direct_journeys(
        origin_stop_id="S1",
        destination_stop_id="S2",
        service_date=SERVICE_DATE,
        departure_after="08:00:00",
    )
    earliest = planner.find_earliest_journey(
        origin_stop_id="S1",
        destination_stop_id="S3",
        service_date=SERVICE_DATE,
        departure_after="08:00:00",
    )

    assert direct[0].trip_id == "before"
    assert direct[0].trip_headsign == "Direct Stop Headsign"
    assert earliest is not None
    assert earliest.legs[0].trip_id == "added"
    assert earliest.legs[0].trip_headsign == "First Leg Stop Headsign"
    assert earliest.legs[1].trip_headsign == "Transfer Leg Stop Headsign"


def test_planner_lazy_index_initialization_is_thread_safe(tmp_path: Path) -> None:
    from concurrent.futures import ThreadPoolExecutor

    planner = LocalGtfsSchedulePlanner(_write_gtfs(tmp_path / "GTFS"))

    def query(_: int) -> tuple[str, ...]:
        journeys = planner.find_direct_journeys(
            origin_stop_id="S1",
            destination_stop_id="S2",
            service_date=SERVICE_DATE,
            departure_after="08:24:00",
        )
        return tuple(journey.trip_id for journey in journeys)

    with ThreadPoolExecutor(max_workers=6) as executor:
        results = list(executor.map(query, range(12)))

    assert all(result == ("added", "next", "overnight") for result in results)


def test_route_details_exposes_type_and_normalised_color(tmp_path: Path) -> None:
    planner = LocalGtfsSchedulePlanner(_write_gtfs(tmp_path / "GTFS"))

    assert planner.route_details("R1") == RouteDetails(
        route_id="R1", short_name="X1", route_type=400, color="#FF0000"
    )
    assert planner.route_details("R2").color is None
    assert planner.route_details("R3").color is None


def test_route_details_keeps_the_agency_and_treats_a_blank_one_as_unknown(
    tmp_path: Path,
) -> None:
    gtfs_directory = _write_gtfs(tmp_path / "GTFS")
    _write_csv(
        gtfs_directory / "routes.txt",
        ["route_id", "agency_id", "route_short_name"],
        [
            {"route_id": f"R{number}", "agency_id": "796" if number == 1 else "", "route_short_name": f"X{number}"}
            for number in range(1, 7)
        ],
    )
    planner = LocalGtfsSchedulePlanner(gtfs_directory)

    assert planner.route_details("R1").agency_id == "796"
    assert planner.route_details("R2").agency_id is None


def test_scheduled_legs_carry_the_direction_of_their_trip(tmp_path: Path) -> None:
    gtfs_directory = _write_gtfs(tmp_path / "GTFS")
    trips_path = gtfs_directory / "trips.txt"
    trips = trips_path.read_text(encoding="utf-8")
    assert "transfer-leg,Transfer,0" in trips
    trips_path.write_text(
        trips.replace("transfer-leg,Transfer,0", "transfer-leg,Transfer,1"),
        encoding="utf-8",
    )
    _write_transfers(
        gtfs_directory,
        [
            {
                "from_stop_id": "S2",
                "to_stop_id": "S2",
                "transfer_type": "2",
                "min_transfer_time": "300",
                "from_route_id": "",
                "to_route_id": "",
                "from_trip_id": "",
                "to_trip_id": "",
            }
        ],
    )
    planner = LocalGtfsSchedulePlanner(gtfs_directory)

    journey = planner.find_earliest_journey(
        origin_stop_id="S1",
        destination_stop_id="S3",
        service_date=SERVICE_DATE,
        departure_after="08:00:00",
    )

    assert journey is not None
    assert [(leg.trip_id, leg.direction_id) for leg in journey.legs] == [
        ("added", 0),
        ("transfer-leg", 1),
    ]


def test_stop_records_include_coordinates(tmp_path: Path) -> None:
    planner = LocalGtfsSchedulePlanner(_write_gtfs(tmp_path / "GTFS"))

    records = {record.stop_id: record for record in planner.stop_records()}

    assert records["S1"] == StopRecord(
        stop_id="S1",
        name="Start Platform",
        location_type=0,
        parent_station="STATION",
        lat=52.5,
        lon=13.4,
    )
    assert records["S2"].lat is None
    assert records["S2"].lon is None


def test_stop_records_reject_out_of_range_latitude(tmp_path: Path) -> None:
    directory = _write_gtfs(tmp_path / "GTFS")
    stops_path = directory / "stops.txt"
    stops_path.write_text(
        stops_path.read_text(encoding="utf-8").replace(",52.5,13.4", ",91,13.4"),
        encoding="utf-8",
    )

    with pytest.raises(LocalGtfsDataError):
        LocalGtfsSchedulePlanner(directory)


def test_served_route_ids_by_stop_ignores_no_pickup_no_dropoff(tmp_path: Path) -> None:
    directory = _write_gtfs(tmp_path / "GTFS")
    _write_csv(
        directory / "trips.txt",
        ["route_id", "service_id", "trip_id", "trip_headsign", "direction_id"],
        [
            {"route_id": "R1", "service_id": "WEEKDAY", "trip_id": "t1", "trip_headsign": "", "direction_id": "0"},
            {"route_id": "R2", "service_id": "WEEKDAY", "trip_id": "t2", "trip_headsign": "", "direction_id": "0"},
        ],
    )
    _write_csv(
        directory / "stop_times.txt",
        ["trip_id", "stop_id", "stop_sequence", "arrival_time", "departure_time", "pickup_type", "drop_off_type"],
        [
            {"trip_id": "t1", "stop_id": "S1", "stop_sequence": "1", "arrival_time": "08:00:00", "departure_time": "08:00:00", "pickup_type": "0", "drop_off_type": "0"},
            {"trip_id": "t2", "stop_id": "S1", "stop_sequence": "1", "arrival_time": "08:10:00", "departure_time": "08:10:00", "pickup_type": "1", "drop_off_type": "1"},
            {"trip_id": "t2", "stop_id": "S2", "stop_sequence": "2", "arrival_time": "08:20:00", "departure_time": "08:20:00", "pickup_type": "1", "drop_off_type": "0"},
        ],
    )
    planner = LocalGtfsSchedulePlanner(directory)

    served = planner.served_route_ids_by_stop()

    assert served["S1"] == frozenset({"R1"})
    assert served["S2"] == frozenset({"R2"})
    assert planner.served_route_ids_by_stop() is served


def test_warm_up_builds_index_once(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    planner = LocalGtfsSchedulePlanner(_write_gtfs(tmp_path / "GTFS"))
    assert planner._stop_time_index is None
    original = planner._load_stop_time_index
    calls = []

    def counting_loader():
        calls.append(1)
        return original()

    monkeypatch.setattr(planner, "_load_stop_time_index", counting_loader)

    planner.warm_up()
    planner.warm_up()

    assert planner._stop_time_index is not None
    assert len(calls) == 1


def _append_trips(
    directory: Path,
    trips: list[dict[str, str]],
    stop_times: list[dict[str, str]],
) -> None:
    """Append whole trips after the fixture's, keeping trips.txt grouping order."""
    for filename, rows in (("trips.txt", trips), ("stop_times.txt", stop_times)):
        path = directory / filename
        with path.open(encoding="utf-8", newline="") as stream:
            fieldnames = next(csv.reader(stream))
        with path.open("a", encoding="utf-8", newline="") as stream:
            csv.DictWriter(stream, fieldnames=fieldnames, restval="").writerows(rows)


def _stop_time(trip_id: str, stop_id: str, sequence: int, time: str) -> dict[str, str]:
    return {
        "trip_id": trip_id,
        "stop_id": stop_id,
        "stop_sequence": str(sequence),
        "arrival_time": time,
        "departure_time": time,
        "pickup_type": "0",
        "drop_off_type": "0",
    }


def _write_multi_platform_gtfs(directory: Path) -> Path:
    gtfs_directory = _write_gtfs(directory)
    _append_trips(
        gtfs_directory,
        [
            {"route_id": "R1", "service_id": "WEEKDAY", "trip_id": "s1-to-s3", "trip_headsign": "Via S3", "direction_id": "0"},
            {"route_id": "R2", "service_id": "WEEKDAY", "trip_id": "s1-s5-s4", "trip_headsign": "Both origins", "direction_id": "0"},
            {"route_id": "R3", "service_id": "WEEKDAY", "trip_id": "s4-then-s1", "trip_headsign": "Wrong way", "direction_id": "1"},
        ],
        [
            _stop_time("s1-to-s3", "S1", 1, "08:40:00"),
            _stop_time("s1-to-s3", "S3", 2, "09:05:00"),
            _stop_time("s1-s5-s4", "S1", 1, "08:45:00"),
            _stop_time("s1-s5-s4", "S5", 2, "08:50:00"),
            _stop_time("s1-s5-s4", "S4", 3, "09:10:00"),
            _stop_time("s4-then-s1", "S4", 1, "08:35:00"),
            _stop_time("s4-then-s1", "S1", 2, "08:50:00"),
        ],
    )
    return gtfs_directory


@pytest.mark.parametrize(
    ("origin", "destination", "departure_after"),
    [("S1", "S3", "08:00:00"), ("S1", "S2", "08:24:00"), ("S5", "S4", "08:00:00")],
)
def test_between_single_ids_matches_existing_methods(
    tmp_path: Path, origin: str, destination: str, departure_after: str
) -> None:
    planner = LocalGtfsSchedulePlanner(_write_gtfs(tmp_path / "GTFS"))

    direct_between = planner.find_direct_journeys_between(
        origin_stop_ids=(origin,),
        destination_stop_ids=(destination,),
        service_date=SERVICE_DATE,
        departure_after=departure_after,
    )
    earliest_between = planner.find_earliest_journey_between(
        origin_stop_ids=(origin,),
        destination_stop_ids=(destination,),
        service_date=SERVICE_DATE,
        departure_after=departure_after,
    )

    assert direct_between == planner.find_direct_journeys(
        origin_stop_id=origin,
        destination_stop_id=destination,
        service_date=SERVICE_DATE,
        departure_after=departure_after,
    )
    assert earliest_between == planner.find_earliest_journey(
        origin_stop_id=origin,
        destination_stop_id=destination,
        service_date=SERVICE_DATE,
        departure_after=departure_after,
    )


def test_between_merges_platforms_sorted_by_departure(tmp_path: Path) -> None:
    planner = LocalGtfsSchedulePlanner(_write_multi_platform_gtfs(tmp_path / "GTFS"))

    journeys = planner.find_direct_journeys_between(
        origin_stop_ids=("S1", "S5"),
        destination_stop_ids=("S3", "S4"),
        service_date=SERVICE_DATE,
        departure_after="08:00:00",
    )

    assert [
        (j.trip_id, j.origin_stop_id, j.destination_stop_id, j.departure_time, j.arrival_time)
        for j in journeys
    ] == [
        ("s1-to-s3", "S1", "S3", "08:40:00", "09:05:00"),
        ("s1-s5-s4", "S1", "S4", "08:45:00", "09:10:00"),
        ("pathway-leg", "S5", "S4", "08:51:40", "09:20:00"),
    ]
    assert journeys[2].origin_stop_name == "Pathway Platform"
    assert journeys[2].destination_stop_name == "Final Platform"
    assert len({journey.trip_id for journey in journeys}) == len(journeys)
    assert all(journey.operation_confirmed is False for journey in journeys)

    limited = planner.find_direct_journeys_between(
        origin_stop_ids=("S5", "S1"),
        destination_stop_ids=("S4", "S3"),
        service_date=SERVICE_DATE,
        departure_after="08:00:00",
        limit=2,
    )
    assert limited == journeys[:2]


def test_direct_journeys_can_be_bound_by_their_arrival(tmp_path: Path) -> None:
    planner = LocalGtfsSchedulePlanner(_write_multi_platform_gtfs(tmp_path / "GTFS"))

    def trip_ids(arrive_by: str) -> list[str]:
        return [
            journey.trip_id
            for journey in planner.find_direct_journeys_between(
                origin_stop_ids=("S1", "S5"),
                destination_stop_ids=("S3", "S4"),
                service_date=SERVICE_DATE,
                departure_after="08:00:00",
                arrive_by=arrive_by,
            )
        ]

    # The two arrive at 09:05 and 09:10; the bound itself counts.
    assert trip_ids("09:10:00") == ["s1-to-s3", "s1-s5-s4"]
    assert trip_ids("09:09:59") == ["s1-to-s3"]


@pytest.mark.parametrize("search_method", ["direct", "earliest"])
@pytest.mark.parametrize(
    ("origins", "destinations", "error"),
    [
        ((), ("S2",), ValueError),
        (("S1",), (), ValueError),
        (("S1", "S2"), ("S2", "S4"), ValueError),
        (("S1",), ("S1",), ValueError),
        (("S1", ""), ("S2",), ValueError),
        (("S1",), ("S2", "   "), ValueError),
        ("S1", ("S2",), ValueError),
        (("S1",), ("UNKNOWN",), ValueError),
        (("S1", "STATION"), ("S2",), UnsupportedStopLocation),
    ],
)
def test_between_rejects_overlapping_or_empty_sets(
    tmp_path: Path,
    search_method: str,
    origins: object,
    destinations: object,
    error: type[Exception],
) -> None:
    planner = LocalGtfsSchedulePlanner(_write_gtfs(tmp_path / "GTFS"))
    method = (
        planner.find_direct_journeys_between
        if search_method == "direct"
        else planner.find_earliest_journey_between
    )

    with pytest.raises(error):
        method(
            origin_stop_ids=origins,
            destination_stop_ids=destinations,
            service_date=SERVICE_DATE,
            departure_after="08:00:00",
        )


@pytest.mark.parametrize("search_method", ["direct", "earliest"])
def test_between_rejects_frequency_service(tmp_path: Path, search_method: str) -> None:
    gtfs_directory = _write_gtfs(tmp_path / "GTFS")
    _write_csv(
        gtfs_directory / "frequencies.txt",
        ["trip_id", "start_time", "end_time", "headway_secs", "exact_times"],
        [
            {
                "trip_id": "before",
                "start_time": "08:00:00",
                "end_time": "09:00:00",
                "headway_secs": "600",
                "exact_times": "0",
            }
        ],
    )
    planner = LocalGtfsSchedulePlanner(gtfs_directory)
    method = (
        planner.find_direct_journeys_between
        if search_method == "direct"
        else planner.find_earliest_journey_between
    )

    with pytest.raises(UnsupportedFrequencyService):
        method(
            origin_stop_ids=("S1", "S5"),
            destination_stop_ids=("S2",),
            service_date=SERVICE_DATE,
            departure_after="08:00:00",
        )


def test_earliest_between_starts_from_any_origin_platform(tmp_path: Path) -> None:
    gtfs_directory = _write_gtfs(tmp_path / "GTFS")
    _write_transfers(
        gtfs_directory,
        [
            _transfer_row("S2", "S2", 2, 300),
            _transfer_row("S3", "S3", 2, 300),
        ],
    )
    planner = LocalGtfsSchedulePlanner(gtfs_directory)

    single = planner.find_earliest_journey(
        origin_stop_id="S1",
        destination_stop_id="S4",
        service_date=SERVICE_DATE,
        departure_after="08:00:00",
    )
    assert single is not None
    assert single.arrival_time == "09:45:00"

    for origins in (("S1", "S5"), ("S5", "S1")):
        journey = planner.find_earliest_journey_between(
            origin_stop_ids=origins,
            destination_stop_ids=("S4",),
            service_date=SERVICE_DATE,
            departure_after="08:00:00",
        )
        assert journey is not None
        assert journey.legs[0].from_stop_id == "S5"
        assert journey.legs[0].trip_id == "pathway-leg"
        assert journey.arrival_time == "09:20:00"
        assert journey.transfers == ()


def test_earliest_between_stops_at_first_reached_destination_platform(
    tmp_path: Path,
) -> None:
    gtfs_directory = _write_gtfs(tmp_path / "GTFS")
    _write_transfers(gtfs_directory, [_transfer_row("S2", "S2", 2, 300)])
    planner = LocalGtfsSchedulePlanner(gtfs_directory)

    journey = planner.find_earliest_journey_between(
        origin_stop_ids=("S1",),
        destination_stop_ids=("S3", "S2"),
        service_date=SERVICE_DATE,
        departure_after="08:00:00",
    )

    assert journey is not None
    assert len(journey.legs) == 1
    assert journey.legs[0].to_stop_id == "S2"
    assert journey.arrival_time == "08:50:00"


@pytest.mark.parametrize("departure_after", ["24:30:00", "21:40:00"])
def test_earliest_journey_beyond_first_window_is_found_within_four_hours(
    tmp_path: Path, departure_after: str
) -> None:
    # "overnight" arrives at 25:40: 1h10 after 24:30 (needs the second, 4 h
    # window) and exactly 4 h after 21:40 (the inclusive horizon boundary).
    planner = LocalGtfsSchedulePlanner(_write_gtfs(tmp_path / "GTFS"))

    for journey in (
        planner.find_earliest_journey_between(
            origin_stop_ids=("S1",),
            destination_stop_ids=("S2",),
            service_date=SERVICE_DATE,
            departure_after=departure_after,
        ),
        planner.find_earliest_journey(
            origin_stop_id="S1",
            destination_stop_id="S2",
            service_date=SERVICE_DATE,
            departure_after=departure_after,
        ),
    ):
        assert journey is not None
        assert journey.legs[0].trip_id == "overnight"
        assert journey.departure_time == "25:10:00"
        assert journey.arrival_time == "25:40:00"


@pytest.mark.parametrize("departure_after", ["21:39:59", "08:31:00"])
def test_earliest_journey_arriving_after_four_hour_horizon_is_not_returned(
    tmp_path: Path, departure_after: str
) -> None:
    # The only remaining S1 -> S2 trip arrives at 25:40, 4h00m01 or more after.
    planner = LocalGtfsSchedulePlanner(_write_gtfs(tmp_path / "GTFS"))

    assert (
        planner.find_earliest_journey_between(
            origin_stop_ids=("S1",),
            destination_stop_ids=("S2",),
            service_date=SERVICE_DATE,
            departure_after=departure_after,
        )
        is None
    )
    assert (
        planner.find_earliest_journey(
            origin_stop_id="S1",
            destination_stop_id="S2",
            service_date=SERVICE_DATE,
            departure_after=departure_after,
        )
        is None
    )
    # The direct-journey search has no horizon.
    direct = planner.find_direct_journeys(
        origin_stop_id="S1",
        destination_stop_id="S2",
        service_date=SERVICE_DATE,
        departure_after=departure_after,
    )
    assert [journey.trip_id for journey in direct] == ["overnight"]


def _write_lines(
    directory: Path,
    lines: dict[str, list[list[tuple[str, str]]]],
    transfers: list[dict[str, str]],
) -> LocalGtfsSchedulePlanner:
    """Append trips per route, each a list of (stop, "HH:MM"), to the fixture without its trips."""
    gtfs_directory = _write_gtfs(directory)
    for filename in ("trips.txt", "stop_times.txt"):
        path = gtfs_directory / filename
        path.write_text(path.read_text(encoding="utf-8").splitlines()[0] + "\n", encoding="utf-8")
    trips, stop_times = [], []
    for route_id, route_trips in lines.items():
        for index, calls in enumerate(route_trips):
            trip_id = f"{route_id}-{index}"
            trips.append({"route_id": route_id, "service_id": "WEEKDAY", "trip_id": trip_id})
            stop_times += [
                _stop_time(trip_id, stop_id, sequence, f"{time}:00")
                for sequence, (stop_id, time) in enumerate(calls)
            ]
    _append_trips(gtfs_directory, trips, stop_times)
    _write_transfers(gtfs_directory, transfers)
    return LocalGtfsSchedulePlanner(gtfs_directory)


def _next_journeys(
    planner: LocalGtfsSchedulePlanner,
    *,
    limit: int = 4,
    destination: str = "S3",
    **options: object,
) -> list[tuple[str, str, list[str]]]:
    return [
        (journey.departure_time[:5], journey.arrival_time[:5], [leg.trip_id for leg in journey.legs])
        for journey in planner.find_next_journeys_between(
            origin_stop_ids=("S1",),
            destination_stop_ids=(destination,),
            service_date=SERVICE_DATE,
            departure_after="08:00:00",
            limit=limit,
            **options,
        )
    ]


def test_next_journeys_each_depart_and_arrive_later(tmp_path: Path) -> None:
    planner = _write_lines(
        tmp_path / "GTFS",
        {
            "R1": [[("S1", f"08:{minute:02d}"), ("S2", f"08:{minute + 5:02d}")] for minute in range(0, 50, 10)],
            "R2": [[("S2", f"08:{minute:02d}"), ("S3", f"08:{minute + 5:02d}")] for minute in (27, 47, 54)],
        },
        [_transfer_row("S2", "S2", 2, 120)],
    )

    # 08:00 and 08:10 only wait longer for the 08:27 that 08:20 catches too.
    expected = [
        ("08:20", "08:32", ["R1-2", "R2-0"]),
        ("08:40", "08:52", ["R1-4", "R2-1"]),
    ]
    assert _next_journeys(planner) == expected
    assert _next_journeys(planner, limit=1) == expected[:1]
    with pytest.raises(ValueError):
        _next_journeys(planner, limit=0)


def test_next_journeys_with_a_change_do_not_count_the_direct_ones(tmp_path: Path) -> None:
    planner = _write_lines(
        tmp_path / "GTFS",
        {
            "R1": [[("S1", "13:00"), ("S2", "13:10")], [("S1", "13:20"), ("S2", "13:30")]],
            "R2": [[("S2", "13:15"), ("S3", "13:25")], [("S2", "13:35"), ("S3", "13:45")]],
            "R3": [[("S1", "13:01"), ("S3", "13:05")], [("S1", "13:21"), ("S3", "13:40")]],
        },
        [_transfer_row("S2", "S2", 2, 120)],
    )

    journeys = planner.find_next_journeys_between(
        origin_stop_ids=("S1",),
        destination_stop_ids=("S3",),
        service_date=SERVICE_DATE,
        departure_after="08:00:00",
        # Beyond the usual window of four hours, and this second counts.
        arrive_by="13:45:00",
        limit=2,
        least_transfers=1,
    )

    assert [[leg.trip_id for leg in journey.legs] for journey in journeys] == [
        ["R1-0", "R2-0"],
        ["R1-1", "R2-1"],
    ]


def test_a_later_trip_that_overtakes_is_not_missed(tmp_path: Path) -> None:
    planner = _write_lines(
        tmp_path / "GTFS",
        {
            "R1": [[("S1", "08:00"), ("S2", "08:05")]],
            # Same line and stops; the second one passes the first.
            "R2": [[("S2", "08:10"), ("S3", "08:50")], [("S2", "08:15"), ("S3", "08:30")]],
        },
        [_transfer_row("S2", "S2", 2, 120)],
    )

    assert _next_journeys(planner) == [("08:00", "08:30", ["R1-0", "R2-1"])]


def test_a_slower_arrival_with_a_faster_change_is_not_missed(tmp_path: Path) -> None:
    planner = _write_lines(
        tmp_path / "GTFS",
        {
            "R1": [[("S1", "08:00"), ("S2", "08:05")]],
            "R3": [[("S1", "08:00"), ("S2", "08:08")]],
            "R2": [[("S2", "08:10"), ("S3", "08:20")], [("S2", "08:40"), ("S3", "08:50")]],
        },
        [
            _transfer_row("S2", "S2", 2, 1200),
            _transfer_row("S2", "S2", 2, 60, from_route_id="R3"),
        ],
    )

    assert _next_journeys(planner) == [("08:00", "08:20", ["R3-0", "R2-0"])]


def test_next_journeys_stay_inside_the_arrival_window(tmp_path: Path) -> None:
    planner = _write_lines(
        tmp_path / "GTFS",
        {"R1": [[("S1", "11:00"), ("S2", "12:00")], [("S1", "11:01"), ("S2", "12:01")]]},
        [],
    )

    assert _next_journeys(planner, destination="S2") == [("11:00", "12:00", ["R1-0"])]


def _missed(
    planner: LocalGtfsSchedulePlanner,
    departure_time: str,
    most_legs: int = 3,
    **options: object,
) -> tuple[str, str, list[str]] | None:
    journey = planner.find_journey_after_missed_connection(
        stop_id="S2",
        missed_departure_time=f"{departure_time}:00",
        destination_stop_ids=("S3",),
        service_date=SERVICE_DATE,
        most_legs=most_legs,
        **options,
    )
    if journey is None:
        return None
    return journey.departure_time[:5], journey.arrival_time[:5], [leg.trip_id for leg in journey.legs]


def test_after_a_missed_connection_the_earliest_arrival_from_there_is_given(
    tmp_path: Path,
) -> None:
    planner = _write_lines(
        tmp_path / "GTFS",
        {
            "R2": [[("S2", "08:10"), ("S3", "08:20")], [("S2", "08:15"), ("S3", "08:50")]],
            # Another line that leaves later and is there sooner.
            "R3": [[("S2", "08:25"), ("S3", "08:30")]],
        },
        [],
    )

    assert _missed(planner, "08:10") == ("08:25", "08:30", ["R3-0"])
    assert _missed(planner, "08:25") is None


def test_after_a_missed_connection_another_platform_takes_the_time_to_walk_there(
    tmp_path: Path,
) -> None:
    planner = _write_lines(
        tmp_path / "GTFS",
        {
            "R2": [[("S2", "08:10"), ("S3", "08:20")], [("S2", "08:40"), ("S3", "08:50")]],
            "R4": [[("S4", "08:12"), ("S3", "08:14")], [("S4", "08:16"), ("S3", "08:18")]],
        },
        [_transfer_row("S2", "S4", 2, 300)],
    )

    assert _missed(planner, "08:10") == ("08:16", "08:18", ["R4-1"])


def test_after_a_missed_connection_only_so_many_rides_are_taken(tmp_path: Path) -> None:
    planner = _write_lines(
        tmp_path / "GTFS",
        {
            "R1": [[("S2", "08:11"), ("S4", "08:15")]],
            "R2": [[("S4", "08:20"), ("S3", "08:25")]],
            "R3": [[("S2", "08:30"), ("S3", "08:40")]],
        },
        [_transfer_row("S4", "S4", 2, 60)],
    )

    assert _missed(planner, "08:10", most_legs=2) == ("08:11", "08:25", ["R1-0", "R2-0"])
    assert _missed(planner, "08:10", most_legs=1) == ("08:30", "08:40", ["R3-0"])


def _other_ways(planner: LocalGtfsSchedulePlanner) -> list[tuple[str, str, list[str]]]:
    search = {
        "origin_stop_ids": ("S1",),
        "destination_stop_ids": ("S3",),
        "service_date": SERVICE_DATE,
        "departure_after": "08:00:00",
    }
    best = planner.find_earliest_journey_between(**search)
    assert best is not None
    return [
        (journey.departure_time[:5], journey.arrival_time[:5], [leg.trip_id for leg in journey.legs])
        for journey in planner.find_other_ways_between(**search, best=best)
    ]


def test_other_ways_use_no_line_that_covers_the_same_part(tmp_path: Path) -> None:
    lines = {
        "R1": [[("S1", "08:00"), ("S2", "08:05")]],
        "R2": [[("S2", "08:10"), ("S3", "08:20")]],
        # Covers S2 -> S3 too, so it is not another way.
        "R3": [[("S2", "08:12"), ("S3", "08:22")]],
        "R4": [[("S1", "08:02"), ("S4", "08:10")]],
        "R5": [[("S4", "08:15"), ("S3", "08:30")]],
    }
    changes = [_transfer_row("S2", "S2", 2, 120), _transfer_row("S4", "S4", 2, 120)]

    planner = _write_lines(tmp_path / "GTFS", lines, changes)
    # Avoiding the first line or the second one leads to the same journey: given once.
    assert _other_ways(planner) == [("08:02", "08:30", ["R4-0", "R5-0"])]


def test_other_ways_that_arrive_much_later_are_left_out(tmp_path: Path) -> None:
    planner = _write_lines(
        tmp_path / "GTFS",
        {
            "R1": [[("S1", "08:00"), ("S2", "08:05")]],
            "R2": [[("S2", "08:10"), ("S3", "08:20")]],
            "R4": [[("S1", "08:02"), ("S4", "08:10")]],
            # 08:20 plus 15 minutes is the latest for a journey of 20 minutes.
            "R5": [[("S4", "08:15"), ("S3", "08:36")]],
        },
        [_transfer_row("S2", "S2", 2, 120), _transfer_row("S4", "S4", 2, 120)],
    )

    assert _other_ways(planner) == []


def _latest_journeys(
    planner: LocalGtfsSchedulePlanner, arrive_by: str, *, limit: int = 4, **options: object
) -> list[tuple[str, str, list[str]]]:
    return [
        (journey.departure_time[:5], journey.arrival_time[:5], [leg.trip_id for leg in journey.legs])
        for journey in planner.find_latest_journeys_between(
            origin_stop_ids=("S1",),
            destination_stop_ids=("S3",),
            service_date=SERVICE_DATE,
            arrive_by=arrive_by,
            limit=limit,
            **options,
        )
    ]


def test_latest_journeys_arrive_in_time_and_each_next_one_leaves_earlier(tmp_path: Path) -> None:
    planner = _write_lines(
        tmp_path / "GTFS",
        {
            "R1": [[("S1", f"08:{minute:02d}"), ("S2", f"08:{minute + 5:02d}")] for minute in range(0, 50, 10)],
            "R2": [[("S2", f"08:{minute:02d}"), ("S3", f"08:{minute + 5:02d}")] for minute in (12, 27, 47, 54)],
        },
        [_transfer_row("S2", "S2", 2, 120)],
    )

    # 08:10 and 08:30 only wait longer for a connection that a later one catches too.
    expected = [
        ("08:40", "08:52", ["R1-4", "R2-2"]),
        ("08:20", "08:32", ["R1-2", "R2-1"]),
        ("08:00", "08:17", ["R1-0", "R2-0"]),
    ]
    # The wanted second itself counts.
    assert _latest_journeys(planner, "08:52:00") == expected
    assert _latest_journeys(planner, "08:51:59") == expected[1:]
    assert _latest_journeys(planner, "08:52:00", limit=2) == expected[:2]
    # Nothing leaves later than the first one.
    assert _latest_journeys(planner, "08:52:00", depart_from="08:40:00") == expected[:1]
    assert _latest_journeys(planner, "08:52:00", depart_from="08:40:01") == []
    with pytest.raises(ValueError):
        _latest_journeys(planner, "08:52:00", limit=0)


def test_a_later_departure_with_more_changes_to_the_same_train_is_found(tmp_path: Path) -> None:
    planner = _write_lines(
        tmp_path / "GTFS",
        {
            "R1": [[("S1", "08:00"), ("S2", "08:30")], [("S1", "08:05"), ("S2", "08:50")]],
            "R4": [[("S1", "08:10"), ("S4", "08:15")], [("S1", "08:20"), ("S4", "08:25")]],
            "R5": [[("S4", "08:20"), ("S2", "08:32")], [("S4", "08:30"), ("S2", "08:52")]],
            "R2": [[("S2", "08:35"), ("S3", "08:40")], [("S2", "08:55"), ("S3", "09:00")]],
            # Leaves after them all: they are in the middle of the list, not at its end.
            "R3": [[("S1", "08:30"), ("S3", "09:10")]],
        },
        [_transfer_row("S2", "S2", 2, 120), _transfer_row("S4", "S4", 2, 120)],
    )

    # Neither 08:05 nor 08:00, which reach the same trains with one change less.
    assert _latest_journeys(planner, "09:10:00") == [
        ("08:30", "09:10", ["R3-0"]),
        ("08:20", "09:00", ["R4-1", "R5-1", "R2-1"]),
        ("08:10", "08:40", ["R4-0", "R5-0", "R2-0"]),
    ]
    # With at most one change those two are the ones.
    assert _latest_journeys(planner, "09:10:00", most_transfers=1) == [
        ("08:30", "09:10", ["R3-0"]),
        ("08:05", "09:00", ["R1-1", "R2-1"]),
        ("08:00", "08:40", ["R1-0", "R2-0"]),
    ]


def test_a_change_too_many_does_not_hide_an_earlier_departure(tmp_path: Path) -> None:
    planner = _write_lines(
        tmp_path / "GTFS",
        {
            "R1": [[("S1", "08:00"), ("S2", "08:30")]],
            "R4": [[("S1", "08:10"), ("S5", "08:15")]],
            "R5": [[("S5", "08:20"), ("S2", "08:30")]],
            # Both get on here, and it takes one more change from its end.
            "R2": [[("S2", "08:35"), ("S4", "08:40")]],
            "R3": [[("S4", "08:45"), ("S3", "08:50")]],
        },
        [_transfer_row(stop, stop, 2, 120) for stop in ("S2", "S4", "S5")],
    )

    assert _latest_journeys(planner, "09:00:00", most_transfers=2) == [
        ("08:00", "08:50", ["R1-0", "R2-0", "R3-0"])
    ]


def test_of_equal_departures_the_earlier_arrival_then_fewer_changes_is_the_latest(
    tmp_path: Path,
) -> None:
    lines = {
        "R1": [[("S1", "08:00"), ("S2", "08:05")]],
        "R2": [[("S2", "08:10"), ("S3", "08:20")]],
        "R3": [[("S1", "08:00"), ("S3", "08:30")]],
    }
    changes = [_transfer_row("S2", "S2", 2, 120)]

    planner = _write_lines(tmp_path / "faster", lines, changes)
    assert _latest_journeys(planner, "09:00:00") == [("08:00", "08:20", ["R1-0", "R2-0"])]

    lines["R3"] = [[("S1", "08:00"), ("S3", "08:20")]]
    planner = _write_lines(tmp_path / "equal", lines, changes)
    assert _latest_journeys(planner, "09:00:00") == [("08:00", "08:20", ["R3-0"])]


def test_latest_journeys_leave_at_most_four_hours_before(tmp_path: Path) -> None:
    planner = _write_lines(
        tmp_path / "GTFS",
        {"R1": [[("S1", "08:00"), ("S3", "11:30")], [("S1", "08:01"), ("S3", "12:01")]]},
        [],
    )

    assert _latest_journeys(planner, "12:00:00") == [("08:00", "11:30", ["R1-0"])]
    assert _latest_journeys(planner, "12:00:01") == []
    assert _latest_journeys(planner, "12:01:00") == [("08:01", "12:01", ["R1-1"])]
    # depart_from only makes the window shorter.
    assert _latest_journeys(planner, "12:00:01", depart_from="07:00:00") == []


@pytest.mark.parametrize(
    ("departures", "searched_from"),
    [
        # Two are asked for: it goes on until both are there.
        (("09:20", "09:40"), ["09:00:00"]),
        (("08:20", "09:40"), ["09:00:00", "08:00:00"]),
        (("07:20", "08:20"), ["09:00:00", "08:00:00", "07:00:00"]),
        (("06:20", "06:40"), ["09:00:00", "08:00:00", "07:00:00", "06:00:00"]),
    ],
)
def test_the_window_of_the_latest_journeys_grows_only_when_needed(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    departures: tuple[str, str],
    searched_from: list[str],
) -> None:
    planner = _write_lines(
        tmp_path / "GTFS",
        {"R1": [[("S1", time), ("S3", f"{time[:3]}{int(time[3:]) + 5:02d}")] for time in departures]},
        [],
    )
    starts: list[int] = []
    search = planner._search

    def recorded(departures_from: dict[str, int], *args: object, **options: object) -> object:
        starts.append(departures_from["S1"])
        return search(departures_from, *args, **options)

    monkeypatch.setattr(planner, "_search", recorded)
    found = _latest_journeys(planner, "10:00:00", limit=2)

    assert starts == [parse_gtfs_time(time) for time in searched_from]
    assert [departure for departure, _, _ in found] == [*reversed(departures)]


def test_with_fewer_than_asked_for_everything_allowed_was_searched(tmp_path: Path) -> None:
    planner = _write_lines(
        tmp_path / "GTFS",
        {"R1": [[("S1", f"{time}0"), ("S3", f"{time}5")] for time in ("00:0", "00:4", "02:3")]},
        [],
    )

    def departures(arrive_by: str, depart_from: str | None = None) -> list[str]:
        return [found[0] for found in _latest_journeys(planner, arrive_by, depart_from=depart_from)]

    # Back to the start of the service day, less than four hours before...
    assert departures("03:00:00") == ["02:30", "00:40", "00:00"]
    # ...or to the earliest departure allowed.
    assert departures("03:00:00", "00:40:00") == ["02:30", "00:40"]
    assert departures("03:00:00", "00:40:01") == ["02:30"]


def test_latest_journeys_start_no_earlier_than_the_service_day(tmp_path: Path) -> None:
    planner = _write_lines(
        tmp_path / "GTFS", {"R1": [[("S1", "00:00"), ("S3", "00:20")]]}, []
    )

    assert _latest_journeys(planner, "00:20:00") == [("00:00", "00:20", ["R1-0"])]
    assert _latest_journeys(planner, "00:19:59") == []


def test_latest_journeys_can_leave_out_lines(tmp_path: Path) -> None:
    planner = _write_lines(
        tmp_path / "GTFS",
        {"R1": [[("S1", "08:10"), ("S3", "08:20")]], "R2": [[("S1", "08:00"), ("S3", "08:15")]]},
        [],
    )

    assert _latest_journeys(planner, "09:00:00", without_route_ids=frozenset({"R1"})) == [
        ("08:00", "08:15", ["R2-0"])
    ]


def test_direct_journeys_can_be_given_with_the_latest_first(tmp_path: Path) -> None:
    planner = _write_lines(
        tmp_path / "GTFS",
        {
            "R1": [
                *([("S1", f"08:{minute:02d}"), ("S3", f"08:{minute + 1:02d}")] for minute in range(50)),
                *([("S1", f"09:{minute:02d}"), ("S3", f"09:{minute + 1:02d}")] for minute in range(55)),
                # As late as the last one, and slower.
                [("S1", "09:54"), ("S3", "09:56")],
            ],
            # Calls at the first side twice: the second time is the later departure.
            "R2": [[("S1", "09:00"), ("S3", "09:10"), ("S1", "09:57"), ("S3", "09:59")]],
        },
        [],
    )

    journeys = planner.find_direct_journeys_between(
        origin_stop_ids=("S1",),
        destination_stop_ids=("S3",),
        service_date=SERVICE_DATE,
        departure_after="06:00:00",
        arrive_by="10:00:00",
        limit=4,
        latest_first=True,
    )

    assert [(journey.departure_time[:5], journey.arrival_time[:5]) for journey in journeys] == [
        ("09:57", "09:59"),
        ("09:54", "09:55"),
        ("09:54", "09:56"),
        ("09:53", "09:54"),
    ]


def test_other_ways_can_arrive_by_a_time_with_the_latest_departure(tmp_path: Path) -> None:
    def ways(directory: str, arrive_by: str, departure_after: str = "05:00:00") -> list[str]:
        planner = _write_lines(
            tmp_path / directory,
            {
                "R1": [[("S1", "08:30"), ("S2", "08:35")]],
                "R2": [[("S2", "08:40"), ("S3", "08:50")]],
                "R4": [[("S1", time), ("S4", "08:32")] for time in ("08:05", "08:15", "08:20")],
                # The last one arrives at 09:00, the one before it reaches the same place sooner.
                "R5": [[("S4", "08:36"), ("S3", "08:52")], [("S4", "08:37"), ("S3", "09:00")]],
            },
            [_transfer_row("S2", "S2", 2, 120), _transfer_row("S4", "S4", 2, 120)],
        )
        search = {
            "origin_stop_ids": ("S1",),
            "destination_stop_ids": ("S3",),
            "service_date": SERVICE_DATE,
            "arrive_by": arrive_by,
        }
        [best] = planner.find_latest_journeys_between(**search, limit=1)
        assert best.departure_time == "08:30:00"
        return [
            f"{journey.departure_time[:5]}-{journey.arrival_time[:5]}"
            for journey in planner.find_other_ways_between(
                **search, departure_after=departure_after, best=best
            )
        ]

    assert ways("in-time", "09:00:00") == ["08:20-08:52"]
    assert ways("too-late", "08:51:00") == []
    assert ways("too-early", "09:00:00", "08:21:00") == []


def test_other_ways_that_leave_much_earlier_are_left_out(tmp_path: Path) -> None:
    def departures(other: str) -> list[str]:
        planner = _write_lines(
            tmp_path / other.replace(":", ""),
            {
                "R1": [[("S1", "08:30"), ("S2", "08:35")]],
                "R2": [[("S2", "08:40"), ("S3", "08:50")]],
                "R4": [[("S1", other), ("S4", "08:32")]],
                "R5": [[("S4", "08:36"), ("S3", "08:45")]],
            },
            [_transfer_row("S2", "S2", 2, 120), _transfer_row("S4", "S4", 2, 120)],
        )
        search = {
            "origin_stop_ids": ("S1",),
            "destination_stop_ids": ("S3",),
            "service_date": SERVICE_DATE,
            "arrive_by": "09:00:00",
        }
        [best] = planner.find_latest_journeys_between(**search, limit=1)
        return [
            journey.departure_time[:5]
            for journey in planner.find_other_ways_between(
                **search, departure_after="05:00:00", best=best
            )
        ]

    # 15 minutes before 08:30 is the earliest for a journey of 20 minutes.
    assert departures("08:15") == ["08:15"]
    assert departures("08:14") == []


def test_every_search_can_leave_out_lines_and_limit_the_changes(tmp_path: Path) -> None:
    planner = _write_lines(
        tmp_path / "GTFS",
        {
            "R1": [[("S1", "08:00"), ("S2", "08:05")]],
            "R2": [[("S2", "08:10"), ("S3", "08:20")]],
            "R3": [[("S1", "08:01"), ("S3", "08:30")], [("S2", "08:12"), ("S3", "08:22")]],
            "R4": [[("S1", "08:02"), ("S4", "08:10")]],
            "R5": [[("S4", "08:15"), ("S3", "08:25")]],
        },
        [_transfer_row("S2", "S2", 2, 120), _transfer_row("S4", "S4", 2, 120)],
    )
    sides = {
        "origin_stop_ids": ("S1",),
        "destination_stop_ids": ("S3",),
        "service_date": SERVICE_DATE,
        "departure_after": "08:00:00",
    }

    def lines(journeys: Iterable[ScheduledJourney]) -> list[list[str]]:
        return [[leg.route_id for leg in journey.legs] for journey in journeys]

    assert planner.route_ids() == ("R1", "R2", "R3", "R4", "R5", "R6")
    assert len(planner.find_direct_journeys_between(**sides)) == 1
    assert planner.find_direct_journeys_between(**sides, without_route_ids=frozenset({"R3"})) == ()

    def following(**options: object) -> list[list[str]]:
        return lines(planner.find_next_journeys_between(**sides, limit=1, **options))

    assert following() == [["R1", "R2"]]
    assert following(without_route_ids=frozenset({"R2", "R3"})) == [["R4", "R5"]]
    assert following(most_transfers=0) == [["R3"]]
    assert following(most_transfers=0, without_route_ids=frozenset({"R3"})) == []

    [best] = planner.find_next_journeys_between(**sides, limit=1)

    def others(**options: object) -> list[list[str]]:
        return lines(planner.find_other_ways_between(**sides, best=best, **options))

    assert others() == [["R4", "R5"]]
    assert others(without_route_ids=frozenset({"R5"})) == [["R3"]]
    assert others(most_transfers=0) == [["R3"]]

    def missed(**options: object) -> ScheduledJourney | None:
        return planner.find_journey_after_missed_connection(
            stop_id="S2",
            missed_departure_time="08:10:00",
            destination_stop_ids=("S3",),
            service_date=SERVICE_DATE,
            most_legs=2,
            **options,
        )

    assert missed() is not None
    assert missed(without_route_ids=frozenset({"R3"})) is None


def test_with_an_earliest_departure_the_latest_journeys_take_one_search(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    planner = _write_lines(
        tmp_path / "GTFS", {"R1": [[("S1", "07:10"), ("S3", "07:20")]]}, []
    )
    starts: list[int] = []
    search = planner._search

    def recorded(departures_from: dict[str, int], *args: object, **options: object) -> object:
        starts.append(departures_from["S1"])
        return search(departures_from, *args, **options)

    monkeypatch.setattr(planner, "_search", recorded)

    assert _latest_journeys(planner, "10:00:00", depart_from="07:05:00") == [
        ("07:10", "07:20", ["R1-0"])
    ]
    assert starts == [parse_gtfs_time("07:05:00")]


def _record_searches(
    monkeypatch: pytest.MonkeyPatch, planner: LocalGtfsSchedulePlanner
) -> list[tuple[str, str]]:
    """The window of every search from now on, as (from, until)."""
    windows: list[tuple[str, str]] = []
    search = planner._search

    def recorded(departures_from: dict[str, int], *args: object, **options: object) -> object:
        start, end = min(departures_from.values()), options["arrive_by_seconds"]
        windows.append(tuple(f"{at // 3600:02d}:{at // 60 % 60:02d}" for at in (start, end)))
        return search(departures_from, *args, **options)

    monkeypatch.setattr(planner, "_search", recorded)
    return windows


@pytest.mark.parametrize(
    ("arrival", "options", "searched_until"),
    [
        ("08:59", {}, ["09:00"]),
        ("09:20", {}, ["09:00", "10:00"]),
        # Without one the usual window ends here, or a longer one is searched whole.
        ("15:20", {}, ["09:00", "10:00", "11:00", "12:00"]),
        ("15:20", {"arrive_by": "16:00:00"}, ["09:00", "10:00", "11:00", "12:00", "16:00"]),
        # No window for the last few minutes alone.
        ("09:20", {"arrive_by": "09:59:00"}, ["09:59"]),
        # Shorter windows than the first arrival have nothing.
        ("10:20", {"first_arrival": "10:20:00"}, ["11:00"]),
        ("10:20", {"first_arrival": "10:20:00", "arrive_by": "10:50:00"}, ["10:50"]),
        # Several are found in one search.
        ("08:20", {"limit": 2}, ["12:00"]),
    ],
)
def test_the_window_of_a_single_next_journey_grows_only_when_needed(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    arrival: str,
    options: dict[str, object],
    searched_until: list[str],
) -> None:
    planner = _write_lines(
        tmp_path / "GTFS",
        {"R1": [[("S1", f"{arrival[:3]}{int(arrival[3:]) - 5:02d}"), ("S3", arrival)]]},
        [],
    )
    windows = _record_searches(monkeypatch, planner)

    planner.find_next_journeys_between(
        origin_stop_ids=("S1",),
        destination_stop_ids=("S3",),
        service_date=SERVICE_DATE,
        departure_after="08:00:00",
        **{"limit": 1, **options},
    )

    assert windows == [("08:00", end) for end in searched_until]


def test_windows_too_short_for_any_journey_are_not_searched(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    planner = _write_lines(
        tmp_path / "GTFS", {"R1": [[("S1", "09:00"), ("S3", "11:30")]]}, []
    )
    windows = _record_searches(monkeypatch, planner)

    assert _next_journeys(planner, limit=1) == [("09:00", "11:30", ["R1-0"])]
    assert windows == [("08:00", "11:00"), ("08:00", "12:00")]

    windows.clear()
    assert _latest_journeys(planner, "12:00:00", limit=1) == [("09:00", "11:30", ["R1-0"])]
    assert windows == [("09:00", "12:00")]


def test_the_latest_journeys_skip_windows_after_a_known_last_departure(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    planner = _write_lines(
        tmp_path / "GTFS", {"R1": [[("S1", "07:10"), ("S3", "07:20")]]}, []
    )
    windows = _record_searches(monkeypatch, planner)

    found = _latest_journeys(planner, "10:00:00", limit=1, last_departure="07:10:00")

    assert found == [("07:10", "07:20", ["R1-0"])]
    assert windows == [("07:00", "10:00")]


def test_random_growing_windows_give_the_journey_of_one_long_search(tmp_path: Path) -> None:
    rng = random.Random(6)
    stops = ["S1", "S2", "S3", "S4"]
    in_several_windows = 0
    for number in range(12):
        lines: dict[str, list[list[tuple[str, str]]]] = {}
        for route_id in ("R1", "R2", "R3", "R4", "R5", "R6"):
            calls = rng.sample(stops, rng.randint(2, 4))
            lines[route_id] = []
            for _ in range(rng.randint(2, 14)):
                minute = rng.randint(8 * 60, 16 * 60)
                trip = []
                for stop_id in calls:
                    trip.append((stop_id, f"{minute // 60:02d}:{minute % 60:02d}"))
                    # Trips of a line overtake each other, and some take hours.
                    minute += rng.choice([2, 5, 10, 25, 70])
                lines[route_id].append(trip)
        planner = _write_lines(
            tmp_path / str(number), lines, [_transfer_row(stop, stop, 2, 120) for stop in stops]
        )
        for hours in (4, 8):
            for least_transfers in (0, 1):
                for most_transfers in (None, 0, 1, 2):
                    for without in (frozenset(), frozenset({"R1", "R4"})):
                        options = {
                            "service_date": SERVICE_DATE,
                            "limit": 1,
                            "least_transfers": least_transfers,
                            "most_transfers": most_transfers,
                            "without_route_ids": without,
                        }
                        one_search = planner._search(
                            {"S1": 8 * 3600},
                            ("S3",),
                            arrive_by_seconds=(8 + hours) * 3600,
                            **options,
                        )

                        found = planner.find_next_journeys_between(
                            origin_stop_ids=("S1",),
                            destination_stop_ids=("S3",),
                            departure_after="08:00:00",
                            arrive_by=f"{8 + hours:02d}:00:00",
                            **options,
                        )

                        assert found == one_search, (number, options)
                        in_several_windows += bool(found) and found[0].arrival_time > "09:00"
    assert in_several_windows >= 50


def test_variants_of_the_same_arrival_come_only_when_asked_for(tmp_path: Path) -> None:
    planner = _write_lines(
        tmp_path / "GTFS",
        {
            "R1": [[("S1", "08:05"), ("S3", "09:00")], [("S1", "08:20"), ("S3", "09:10")]],
            "R2": [[("S1", "08:10"), ("S2", "08:15")]],
            "R3": [[("S2", "08:20"), ("S3", "09:00")]],
        },
        [_transfer_row("S2", "S2", 2, 120)],
    )

    def departures(**options: object) -> list[str]:
        journeys = planner.find_next_journeys_between(
            origin_stop_ids=("S1",),
            destination_stop_ids=("S3",),
            service_date=SERVICE_DATE,
            departure_after="08:00:00",
            **options,
        )
        return [journey.departure_time[:5] for journey in journeys]

    assert departures(limit=2) == ["08:05", "08:20"]
    assert departures(limit=2, with_variants=True) == ["08:05", "08:10", "08:20"]
    # The search ends with the last one asked for.
    assert departures(limit=1, with_variants=True) == ["08:05"]


@pytest.mark.parametrize("limit", [1, 2])
def test_a_direct_ride_that_is_passed_over_hides_no_change_to_the_same_train(
    tmp_path: Path, limit: int
) -> None:
    planner = _write_lines(
        tmp_path / "GTFS",
        {
            "R1": [[("S1", "08:10"), ("S2", "08:20"), ("S4", "08:40"), ("S3", "09:00")]],
            "R2": [[("S1", "08:00"), ("S2", "08:10")]],
        },
        [_transfer_row("S2", "S2", 2, 120)],
    )

    journeys = planner.find_next_journeys_between(
        origin_stop_ids=("S1",),
        destination_stop_ids=("S3",),
        service_date=SERVICE_DATE,
        departure_after="08:00:00",
        limit=limit,
        least_transfers=1,
    )

    assert [journey.departure_time for journey in journeys] == ["08:00:00"]


def test_official_transfers_give_the_general_time_of_each_pair(tmp_path: Path) -> None:
    gtfs_directory = _write_gtfs(tmp_path / "gtfs")
    _write_transfers(
        gtfs_directory,
        [
            _transfer_row("S2", "S5", 2, min_transfer_time=60),
            _transfer_row("S2", "S3", 2, min_transfer_time=300, from_route_id="R1"),
            _transfer_row("S2", "S1", 3),
            _transfer_row("S2", "S4", 0),
            _transfer_row("S2", "S2", 1),
        ],
    )
    _write_pathways(
        gtfs_directory,
        [
            _pathway_row("to-s5", "S2", "S5", 90),
            _pathway_row("to-s1", "S2", "S1", 30),
            # No row of transfers.txt speaks of this pair.
            _pathway_row("only-a-pathway", "S4", "S3", 45),
        ],
    )
    planner = LocalGtfsSchedulePlanner(gtfs_directory)

    assert planner.official_transfers_from("S2") == {
        "S1": OfficialTransfer(is_general=True, is_possible=False, seconds=0),
        "S2": OfficialTransfer(is_general=True, is_possible=True, seconds=0),
        "S3": OfficialTransfer(is_general=False, is_possible=True, seconds=0),
        "S4": OfficialTransfer(is_general=True, is_possible=False, seconds=0),
        "S5": OfficialTransfer(is_general=True, is_possible=True, seconds=90),
    }
    assert planner.official_transfers_from("S4") == {
        "S3": OfficialTransfer(is_general=True, is_possible=True, seconds=45),
    }
    assert planner.official_transfers_from("S5") == {}


# A train to S2 and the bus that leaves from S4 five minutes later.
TRAIN_AND_BUS = {
    "R1": [[("S1", "08:00"), ("S2", "08:10")]],
    "R2": [[("S4", "08:15"), ("S3", "08:30")]],
}


def test_a_change_that_the_timetable_lacks_is_found_only_when_asked_for(tmp_path: Path) -> None:
    planner = _write_lines(tmp_path / "GTFS", TRAIN_AND_BUS, [])
    planner.set_estimated_transfers({"S2": {"S4": 300}})
    search = {
        "origin_stop_ids": ("S1",),
        "destination_stop_ids": ("S3",),
        "service_date": SERVICE_DATE,
        "limit": 1,
    }

    assert planner.find_next_journeys_between(**search, departure_after="08:00:00") == ()
    assert planner.find_latest_journeys_between(**search, arrive_by="09:00:00") == ()
    [journey] = planner.find_next_journeys_between(
        **search, departure_after="08:00:00", with_estimates=True
    )
    assert [leg.trip_id for leg in journey.legs] == ["R1-0", "R2-0"]
    assert journey.transfers == (
        ScheduledTransfer(
            from_stop_id="S2",
            from_stop_name="Destination Platform",
            to_stop_id="S4",
            to_stop_name=journey.legs[1].from_stop_name,
            transfer_type=None,
            min_transfer_time_seconds=None,
            scheduled_gap_seconds=300,
            pathway_traversal_seconds=None,
            estimated_seconds=300,
        ),
    )
    assert planner.find_latest_journeys_between(
        **search, arrive_by="09:00:00", with_estimates=True
    ) == (journey,)


@pytest.mark.parametrize(("seconds", "is_caught"), [(300, True), (301, False)])
def test_an_estimated_change_takes_all_of_its_time(
    tmp_path: Path, seconds: int, is_caught: bool
) -> None:
    planner = _write_lines(tmp_path / "GTFS", TRAIN_AND_BUS, [])
    planner.set_estimated_transfers({"S2": {"S4": seconds}})

    assert bool(_next_journeys(planner, with_estimates=True)) is is_caught


@pytest.mark.parametrize(
    ("transfers", "pathways", "is_found"),
    [
        ([_transfer_row("S2", "S4", 2, 240)], [], True),
        ([_transfer_row("S2", "S4", 2, 360)], [], False),
        ([_transfer_row("S2", "S4", 1)], [], True),
        ([_transfer_row("S2", "S4", 0)], [], False),
        ([_transfer_row("S2", "S4", 3)], [], False),
        ([], [_pathway_row("way", "S2", "S4", 200)], True),
        ([], [_pathway_row("way", "S2", "S4", 400)], False),
        ([_transfer_row("S2", "S4", 3)], [_pathway_row("way", "S2", "S4", 200)], False),
    ],
)
def test_what_the_timetable_says_of_a_change_stands_alone(
    tmp_path: Path,
    transfers: list[dict[str, str]],
    pathways: list[dict[str, str]],
    is_found: bool,
) -> None:
    _write_lines(tmp_path / "GTFS", TRAIN_AND_BUS, transfers)
    _write_pathways(tmp_path / "GTFS", pathways)
    planner = LocalGtfsSchedulePlanner(tmp_path / "GTFS")
    planner.set_estimated_transfers({"S2": {"S4": 60}})

    official, estimated = (
        planner.find_next_journeys_between(
            origin_stop_ids=("S1",),
            destination_stop_ids=("S3",),
            service_date=SERVICE_DATE,
            departure_after="08:00:00",
            limit=4,
            with_estimates=with_estimates,
        )
        for with_estimates in (False, True)
    )

    assert estimated == official
    assert bool(official) is is_found
    # Nor does it matter to who goes on from there after a missed connection.
    assert _missed(planner, "08:10", with_estimates=True) == _missed(planner, "08:10")


@pytest.mark.parametrize(
    ("who", "other"), [({"from_route_id": "R1"}, "R3-0"), ({"from_trip_id": "R1-0"}, "R1-1")]
)
def test_a_rule_for_one_line_or_trip_leaves_the_estimate_to_the_others(
    tmp_path: Path, who: dict[str, str], other: str
) -> None:
    # It is at the platform first, and so would hide the other one there.
    trips = {"R1-0": [("S1", "08:02"), ("S2", "08:08")], other: [("S1", "08:01"), ("S2", "08:10")]}
    lines: dict[str, list[list[tuple[str, str]]]] = {
        "R2": [[("S4", "08:15"), ("S3", "08:30")], [("S4", "08:45"), ("S3", "09:00")]],
    }
    for trip_id, calls in trips.items():
        lines.setdefault(trip_id[:2], []).append(calls)

    def changes(name: str, rule: dict[str, str]) -> list[tuple[str, str, int | None, int | None]]:
        planner = _write_lines(tmp_path / name, lines, [rule])
        planner.set_estimated_transfers({"S2": {"S4": 300}})
        return [
            (
                journey.legs[0].trip_id,
                journey.arrival_time[:5],
                journey.transfers[0].min_transfer_time_seconds,
                journey.transfers[0].estimated_seconds,
            )
            for journey in planner.find_next_journeys_between(
                origin_stop_ids=("S1",),
                destination_stop_ids=("S3",),
                service_date=SERVICE_DATE,
                departure_after="08:00:00",
                limit=4,
                with_estimates=True,
            )
        ]

    forbidden = _transfer_row("S2", "S4", 3, **who)
    assert changes("forbidden", forbidden) == [(other, "08:30", None, 300)]
    slower = _transfer_row("S2", "S4", 2, 600, **who)
    assert changes("slower", slower) == [
        (other, "08:30", None, 300),
        ("R1-0", "09:00", 600, None),
    ]


def test_an_estimate_on_a_platform_is_no_change_into_the_same_trip(tmp_path: Path) -> None:
    planner = _write_lines(
        tmp_path / "GTFS",
        # It calls at S2 twice, and one could wait there for it.
        {"R1": [[("S1", "08:00"), ("S2", "08:10"), ("S4", "08:15"), ("S2", "08:20"), ("S3", "08:30")]]},
        [],
    )
    planner.set_estimated_transfers({"S2": {"S2": 180}})

    assert _next_journeys(planner, with_estimates=True) == [("08:00", "08:30", ["R1-0"])]
    assert _next_journeys(planner, with_estimates=True, least_transfers=1) == []


def test_after_a_missed_connection_another_platform_takes_the_estimated_time(
    tmp_path: Path,
) -> None:
    planner = _write_lines(
        tmp_path / "GTFS",
        {
            "R2": [[("S2", "08:10"), ("S3", "08:20")], [("S2", "08:40"), ("S3", "08:50")]],
            "R4": [[("S4", "08:14"), ("S3", "08:16")], [("S4", "08:15"), ("S3", "08:18")]],
        },
        [],
    )
    planner.set_estimated_transfers({"S2": {"S4": 300}})

    assert _missed(planner, "08:10") == ("08:40", "08:50", ["R2-1"])
    assert _missed(planner, "08:10", with_estimates=True) == ("08:15", "08:18", ["R4-1"])


@pytest.mark.parametrize(
    ("rule", "trip"),
    [
        (_transfer_row("S2", "S4", 2, 600, to_route_id="R4"), "R4-1"),
        (_transfer_row("S2", "S4", 2, 60, to_route_id="R4"), "R4-0"),
        (_transfer_row("S2", "S4", 3, to_route_id="R4"), "R2-1"),
    ],
)
def test_after_a_missed_connection_the_rule_of_a_line_is_kept(
    tmp_path: Path, rule: dict[str, str], trip: str
) -> None:
    planner = _write_lines(
        tmp_path / "GTFS",
        {
            "R2": [[("S2", "08:10"), ("S3", "08:20")], [("S2", "08:40"), ("S3", "08:50")]],
            "R4": [[("S4", "08:15"), ("S3", "08:18")], [("S4", "08:20"), ("S3", "08:25")]],
        },
        [rule],
    )
    planner.set_estimated_transfers({"S2": {"S4": 300}})

    found = _missed(planner, "08:10", with_estimates=True)

    assert found is not None and found[2] == [trip]


def test_new_estimates_take_the_place_of_the_old_ones(tmp_path: Path) -> None:
    planner = _write_lines(
        tmp_path / "GTFS",
        {
            **TRAIN_AND_BUS,
            "R3": [[("S2", "08:30"), ("S3", "08:50")]],
            "R4": [[("S5", "08:12"), ("S3", "08:13")]],
        },
        [_transfer_row("S2", "S2", 2, 120)],
    )
    official = [("08:00", "08:50", ["R1-0", "R3-0"])]

    # Without any yet, the official changes are all there is.
    assert _next_journeys(planner, with_estimates=True) == official
    assert planner.estimated_transfer_seconds("S2", "S4") is None
    planner.set_estimated_transfers({"S2": {"S4": 300}})
    assert _next_journeys(planner, with_estimates=True) == [("08:00", "08:30", ["R1-0", "R2-0"])]
    assert planner.estimated_transfer_seconds("S2", "S4") == 300
    assert planner.estimated_transfer_seconds("S4", "S2") is None
    # Faster than anything before: an old least time would hide it.
    planner.set_estimated_transfers({"S2": {"S5": 120}})
    assert _next_journeys(planner, with_estimates=True) == [("08:00", "08:13", ["R1-0", "R4-0"])]
    assert planner.estimated_transfer_seconds("S2", "S4") is None
    assert _next_journeys(planner) == official
    planner.set_estimated_transfers({})
    assert _next_journeys(planner, with_estimates=True) == official


def test_estimates_for_platforms_without_trips_change_nothing(tmp_path: Path) -> None:
    planner = _write_lines(tmp_path / "GTFS", TRAIN_AND_BUS, [])
    planner.set_estimated_transfers(
        {"S2": {"S4": 300, "S5": 60, "unknown": 60}, "S5": {"S4": 60}, "unknown": {"S4": 60}}
    )

    assert _next_journeys(planner, with_estimates=True) == [("08:00", "08:30", ["R1-0", "R2-0"])]
    assert _missed(planner, "08:10", with_estimates=True) == ("08:15", "08:30", ["R2-0"])


def test_random_estimates_give_the_journeys_of_equal_official_times(tmp_path: Path) -> None:
    rng = random.Random(7)
    stops = ["S1", "S2", "S3", "S4", "S5"]
    routes = ["R1", "R2", "R3", "R4", "R5", "R6"]
    with_an_estimate = 0
    for number in range(15):
        lines: dict[str, list[list[tuple[str, str]]]] = {}
        for route_id in routes:
            calls = rng.sample(stops, rng.randint(2, 4))
            lines[route_id] = []
            for _ in range(rng.randint(2, 10)):
                minute = rng.randint(8 * 60, 11 * 60)
                trip = []
                for stop_id in calls:
                    trip.append((stop_id, f"{minute // 60:02d}:{minute % 60:02d}"))
                    minute += rng.choice([2, 5, 10, 25])
                lines[route_id].append(trip)
        kept: list[dict[str, str]] = []
        replaced: list[dict[str, str]] = []
        estimates: dict[str, dict[str, int]] = {}
        for from_stop_id in stops:
            for to_stop_id in stops:
                seconds = rng.choice([60, 180, 300, 600])
                row = _transfer_row(from_stop_id, to_stop_id, 2, seconds)
                kind = rng.choice(["none", "official", "estimate", "estimate", "estimate"])
                if kind == "official":
                    kept.append(row)
                elif kind == "estimate":
                    replaced.append(row)
                    estimates.setdefault(from_stop_id, {})[to_stop_id] = seconds
                    if rng.random() < 0.5:
                        route_id = rng.choice(routes)
                        who = rng.choice(
                            [
                                {"from_route_id": route_id},
                                {"to_route_id": route_id},
                                {"from_trip_id": f"{route_id}-0"},
                                {"to_trip_id": f"{route_id}-0"},
                            ]
                        )
                        kept.append(
                            _transfer_row(
                                from_stop_id,
                                to_stop_id,
                                *rng.choice([(3, None), (2, 120), (2, 900)]),
                                **who,
                            )
                        )
        official = _write_lines(tmp_path / f"{number}-official", lines, kept + replaced)
        estimated = _write_lines(tmp_path / f"{number}-estimated", lines, kept)
        estimated.set_estimated_transfers(estimates)

        def found(
            planner: LocalGtfsSchedulePlanner, origin: str, destination: str, **options: object
        ) -> list[tuple[ScheduledJourney, ...]]:
            search = {
                "origin_stop_ids": (origin,),
                "destination_stop_ids": (destination,),
                "service_date": SERVICE_DATE,
                **options,
            }
            answers = [
                planner.find_next_journeys_between(
                    **search, departure_after="08:00:00", limit=limit, with_variants=True
                )
                for limit in (1, 4)
            ]
            answers.append(
                planner.find_latest_journeys_between(**search, arrive_by="11:00:00", limit=4)
            )
            for best in answers[0]:
                answers.append(
                    planner.find_other_ways_between(
                        **search, departure_after="08:00:00", best=best
                    )
                )
            return answers

        for origin in stops:
            for destination in set(stops) - {origin}:
                expected = found(official, origin, destination)
                actual = found(estimated, origin, destination, with_estimates=True)

                case = (number, origin, destination)
                assert [[journey.legs for journey in answer] for answer in actual] == [
                    [journey.legs for journey in answer] for answer in expected
                ], case
                for answer in actual:
                    for journey in answer:
                        for transfer in journey.transfers:
                            is_estimate = transfer.estimated_seconds is not None
                            assert is_estimate is (transfer.transfer_type is None), case
                            with_an_estimate += is_estimate
    assert with_an_estimate >= 200


class _CountedLanes(tuple):
    """The lanes of a platform, which note each time that they are gone through."""

    looks: list[str]
    stop_id: str

    def __iter__(self) -> Iterator[list[tuple[int, int, int, int]]]:
        self.looks.append(self.stop_id)
        return super().__iter__()


def _record_looks_at_lanes(
    monkeypatch: pytest.MonkeyPatch, planner: LocalGtfsSchedulePlanner
) -> list[str]:
    """The platform of every look for a trip to change to, from now on."""
    looks: list[str] = []
    boardable_lanes = planner._boardable_lanes
    stop_id_by_events = {
        id(events): stop_id for stop_id, events in planner._ensure_stop_time_index()[0].items()
    }

    def recorded(stop_events: object, *args: object) -> _CountedLanes:
        lanes = _CountedLanes(boardable_lanes(stop_events, *args))
        lanes.looks, lanes.stop_id = looks, stop_id_by_events[id(stop_events)]
        return lanes

    monkeypatch.setattr(planner, "_boardable_lanes", recorded)
    return looks


# Two lines to S2 and S5, from where one changes to the bus at S4.
TWO_WAYS_TO_THE_BUS = {
    "R1": [[("S1", "08:10"), ("S2", "08:15")]],
    "R3": [[("S1", "08:05"), ("S5", "08:20")]],
    "R2": [[("S4", "08:30"), ("S3", "08:40")]],
}


@pytest.mark.parametrize(
    ("transfers", "pathways", "looks"),
    [
        # Whoever came by R1 is there first, and left later.
        ([], [], 1),
        ([_transfer_row("S5", "S4", 1)], [], 1),
        ([_transfer_row("S5", "S4", 2, 60)], [], 1),
        ([], [_pathway_row("way", "S5", "S4", 60)], 1),
        ([_transfer_row("S5", "S4", 2, 60)], [_pathway_row("way", "S5", "S4", 120)], 1),
        # With a rule for some lines the time is not the same for everyone.
        ([_transfer_row("S5", "S4", 2, 60, to_route_id="R2")], [], 2),
        ([_transfer_row("S2", "S4", 2, 60, from_route_id="R1")], [], 2),
    ],
)
def test_a_platform_is_looked_at_once_for_whoever_is_there_first(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    transfers: list[dict[str, str]],
    pathways: list[dict[str, str]],
    looks: int,
) -> None:
    _write_lines(tmp_path / "GTFS", TWO_WAYS_TO_THE_BUS, transfers)
    _write_pathways(tmp_path / "GTFS", pathways)
    planner = LocalGtfsSchedulePlanner(tmp_path / "GTFS")
    planner.set_estimated_transfers({"S2": {"S4": 300}, "S5": {"S4": 300}})
    recorded = _record_looks_at_lanes(monkeypatch, planner)

    assert _next_journeys(planner, with_estimates=True) == [("08:10", "08:40", ["R1-0", "R2-0"])]
    assert recorded == ["S4"] * looks


def test_whoever_is_at_a_platform_first_does_not_hide_a_later_departure(tmp_path: Path) -> None:
    planner = _write_lines(
        tmp_path / "GTFS",
        {**TWO_WAYS_TO_THE_BUS, "R3": [[("S1", "08:12"), ("S5", "08:20")]]},
        [],
    )
    planner.set_estimated_transfers({"S2": {"S4": 300}, "S5": {"S4": 300}})

    assert _next_journeys(planner, with_estimates=True) == [("08:12", "08:40", ["R3-0", "R2-0"])]


def test_whoever_is_at_a_platform_first_does_not_hide_fewer_changes(tmp_path: Path) -> None:
    planner = _write_lines(
        tmp_path / "GTFS",
        {
            "R1": [[("S1", "08:05"), ("S5", "08:08")]],
            "R5": [[("S5", "08:10"), ("S2", "08:12")]],
            "R3": [[("S1", "08:05"), ("S2", "08:20")]],
            "R2": TWO_WAYS_TO_THE_BUS["R2"],
        },
        [_transfer_row("S5", "S5", 2, 120)],
    )
    planner.set_estimated_transfers({"S2": {"S4": 300}})

    assert _next_journeys(planner, with_estimates=True) == [("08:05", "08:40", ["R3-0", "R2-0"])]


@pytest.mark.parametrize(
    ("transfers", "pathways", "trips"),
    [
        # A faster change for who comes by R3, or goes on by R2.
        ([_transfer_row("S5", "S4", 2, 60, from_route_id="R3")], [], ["R3-0", "R2-0"]),
        ([_transfer_row("S5", "S4", 2, 60, to_route_id="R2")], [], ["R3-0", "R2-0"]),
        # Whoever is there first may not go on by R2.
        ([_transfer_row("S2", "S4", 3, from_route_id="R1")], [], ["R3-0", "R2-1"]),
        ([_transfer_row("S2", "S4", 3, to_route_id="R2")], [], ["R3-0", "R2-1"]),
        ([_transfer_row("S2", "S4", 3)], [], ["R3-0", "R2-1"]),
        # The longer of the two times counts, so R3 is there first.
        (
            [_transfer_row("S2", "S4", 2, 60), _transfer_row("S5", "S4", 2, 120)],
            [_pathway_row("way", "S2", "S4", 600)],
            ["R3-0", "R2-0"],
        ),
        (
            [_transfer_row("S2", "S4", 2, 600), _transfer_row("S5", "S4", 2, 120)],
            [_pathway_row("way", "S2", "S4", 60)],
            ["R3-0", "R2-0"],
        ),
    ],
)
def test_whoever_is_at_a_platform_first_does_not_hide_what_a_rule_changes(
    tmp_path: Path,
    transfers: list[dict[str, str]],
    pathways: list[dict[str, str]],
    trips: list[str],
) -> None:
    _write_lines(
        tmp_path / "GTFS",
        {
            "R1": [[("S1", "08:01"), ("S2", "08:05")]],
            "R3": [[("S1", "08:00"), ("S5", "08:08")]],
            "R2": [[("S4", "08:12"), ("S3", "08:22")], [("S4", "08:40"), ("S3", "08:50")]],
            # Too early for anyone, but it has the search go on from S2 before S5.
            "R4": [[("S2", "07:00"), ("S3", "07:01")]],
        },
        transfers,
    )
    _write_pathways(tmp_path / "GTFS", pathways)
    planner = LocalGtfsSchedulePlanner(tmp_path / "GTFS")
    planner.set_estimated_transfers({"S2": {"S4": 600}, "S5": {"S4": 600}})

    [(_, _, found), *_] = _next_journeys(planner, with_estimates=True)

    assert found == trips


def test_after_a_missed_connection_the_last_to_leave_of_equal_ways_is_given(
    tmp_path: Path,
) -> None:
    planner = _write_lines(
        tmp_path / "GTFS",
        {
            # Both catch the bus at S4, and by R1 one is there first.
            "R1": [[("S2", "08:11"), ("S1", "08:15")]],
            "R3": [[("S2", "08:13"), ("S5", "08:18")]],
            "R2": TWO_WAYS_TO_THE_BUS["R2"],
        },
        [_transfer_row("S1", "S4", 2, 300), _transfer_row("S5", "S4", 2, 300)],
    )

    assert _missed(planner, "08:10") == ("08:13", "08:40", ["R3-0", "R2-0"])


@pytest.mark.parametrize("limit", [1, 2])
def test_a_direct_ride_by_way_of_a_platform_hides_no_change_to_it_there(
    tmp_path: Path, limit: int
) -> None:
    planner = _write_lines(
        tmp_path / "GTFS",
        {
            # Whoever gets off at S2 is at S4 before those of R3, but only they change into it.
            "R1": [[("S1", "08:10"), ("S2", "08:12"), ("S4", "08:20"), ("S3", "09:00")]],
            "R3": [[("S1", "08:00"), ("S5", "08:14")]],
        },
        [],
    )
    planner.set_estimated_transfers({"S2": {"S4": 180}, "S5": {"S4": 300}})

    assert _next_journeys(planner, limit=limit, least_transfers=1, with_estimates=True) == [
        ("08:00", "09:00", ["R3-0", "R1-0"])
    ]


def test_random_rules_for_everyone_give_the_journeys_of_the_same_rules_for_each_line(
    tmp_path: Path,
) -> None:
    """Where every line has a rule of its own, each platform is looked at for everyone."""
    rng = random.Random(8)
    stops = ["S1", "S2", "S3", "S4", "S5"]
    routes = ["R1", "R2", "R3", "R4", "R5", "R6"]
    with_a_change = 0
    for number in range(15):
        lines: dict[str, list[list[tuple[str, str]]]] = {}
        for route_id in routes:
            calls = rng.sample(stops, rng.randint(2, 4))
            lines[route_id] = []
            for _ in range(rng.randint(2, 12)):
                minute = rng.randint(8 * 60, 11 * 60)
                trip = []
                for stop_id in calls:
                    trip.append((stop_id, f"{minute // 60:02d}:{minute % 60:02d}"))
                    minute += rng.choice([2, 5, 10, 25])
                lines[route_id].append(trip)
        rules = [
            (from_stop_id, to_stop_id, 2, rng.choice([60, 180, 300, 600]))
            for from_stop_id in stops
            for to_stop_id in stops
            if rng.random() < 0.7
        ]
        for_everyone = _write_lines(
            tmp_path / f"{number}-everyone", lines, [_transfer_row(*rule) for rule in rules]
        )
        for_each_line = _write_lines(
            tmp_path / f"{number}-lines",
            lines,
            [
                _transfer_row(*rule, from_route_id=route_id)
                for rule in rules
                for route_id in routes
            ],
        )

        def found(
            planner: LocalGtfsSchedulePlanner, origin: str, destination: str
        ) -> list[list[tuple[str, str, int]]]:
            search = {
                "origin_stop_ids": (origin,),
                "destination_stop_ids": (destination,),
                "service_date": SERVICE_DATE,
            }
            answers = [
                planner.find_next_journeys_between(
                    **search,
                    departure_after="08:00:00",
                    limit=limit,
                    most_transfers=most_transfers,
                    with_variants=True,
                )
                for limit in (1, 4)
                for most_transfers in (None, 1)
            ]
            answers.append(
                planner.find_latest_journeys_between(**search, arrive_by="11:00:00", limit=4)
            )
            # Of equally good journeys either may be given.
            return [
                [
                    (journey.departure_time, journey.arrival_time, len(journey.transfers))
                    for journey in answer
                ]
                for answer in answers
            ]

        for origin in stops:
            for destination in set(stops) - {origin}:
                answers = found(for_everyone, origin, destination)
                assert answers == found(for_each_line, origin, destination), (
                    number,
                    origin,
                    destination,
                )
                with_a_change += any(changes for answer in answers for *_, changes in answer)
    assert with_a_change >= 100
