import csv
from pathlib import Path

import pytest

from bvg_radar.planning.catalog import StopCatalog
from bvg_radar.planning.local_gtfs import LocalGtfsDataError


STOP_COLUMNS = [
    "stop_id",
    "stop_name",
    "location_type",
    "parent_station",
    "platform_code",
]


def _write_stops(path: Path, rows: list[dict[str, str]]) -> Path:
    with path.open("w", encoding="utf-8", newline="") as stream:
        writer = csv.DictWriter(stream, fieldnames=STOP_COLUMNS)
        writer.writeheader()
        writer.writerows(rows)
    return path


def test_search_matches_trimmed_query_case_insensitively_and_literally(
    tmp_path: Path,
) -> None:
    catalog = StopCatalog(
        _write_stops(
            tmp_path / "stops.txt",
            [
                {
                    "stop_id": "literal",
                    "stop_name": "U.+? Sonderbahn",
                    "location_type": "0",
                    "parent_station": "station",
                    "platform_code": "4",
                },
                {
                    "stop_id": "regex-only",
                    "stop_name": "U-Bahn Sonderbahn",
                    "location_type": "0",
                    "parent_station": "station",
                    "platform_code": "5",
                },
            ],
        )
    )

    matches = catalog.search("  u.+?  ")

    assert [match.stop_id for match in matches] == ["literal"]


def test_search_returns_boardable_platforms_with_distinct_ids_and_optional_codes(
    tmp_path: Path,
) -> None:
    catalog = StopCatalog(
        _write_stops(
            tmp_path / "stops.txt",
            [
                {
                    "stop_id": "station",
                    "stop_name": "Central",
                    "location_type": "1",
                    "parent_station": "",
                    "platform_code": "",
                },
                {
                    "stop_id": "platform-a",
                    "stop_name": "Central",
                    "location_type": "0",
                    "parent_station": "station",
                    "platform_code": "A",
                },
                {
                    "stop_id": "platform-b",
                    "stop_name": "Central",
                    "location_type": "0",
                    "parent_station": "station",
                    "platform_code": "",
                },
                {
                    "stop_id": "entrance",
                    "stop_name": "Central Entrance",
                    "location_type": "2",
                    "parent_station": "station",
                    "platform_code": "",
                },
            ],
        )
    )

    matches = catalog.search("Central")

    assert [match.stop_id for match in matches] == ["platform-a", "platform-b"]
    assert matches[0].location_type == 0
    assert matches[0].parent_station_id == "station"
    assert matches[0].platform_code == "A"
    assert matches[1].platform_code is None
    assert catalog.get_stop("station").location_type == 1
    assert catalog.get_stop("entrance").location_type == 2
    assert catalog.get_stop("missing") is None


def test_search_defaults_to_twenty_and_allows_at_most_fifty_results(
    tmp_path: Path,
) -> None:
    catalog = StopCatalog(
        _write_stops(
            tmp_path / "stops.txt",
            [
                {
                    "stop_id": f"stop-{index:02}",
                    "stop_name": f"Central {index:02}",
                    "location_type": "0",
                    "parent_station": "",
                    "platform_code": "",
                }
                for index in range(55)
            ],
        )
    )

    assert len(catalog.search("Central")) == 20
    assert len(catalog.search("Central", limit=50)) == 50


@pytest.mark.parametrize("query", ["x", " " + "x" * 81 + " ", ""])
def test_search_rejects_queries_shorter_than_two_or_longer_than_eighty(
    tmp_path: Path,
    query: str,
) -> None:
    catalog = StopCatalog(_write_stops(tmp_path / "stops.txt", []))

    with pytest.raises(ValueError, match="query"):
        catalog.search(query)


@pytest.mark.parametrize("limit", [0, 51, True])
def test_search_rejects_limits_outside_one_to_fifty(
    tmp_path: Path,
    limit: int,
) -> None:
    catalog = StopCatalog(_write_stops(tmp_path / "stops.txt", []))

    with pytest.raises(ValueError, match="limit"):
        catalog.search("AB", limit=limit)


def test_invalid_stops_feed_fails_as_local_gtfs_data_error(tmp_path: Path) -> None:
    path = tmp_path / "stops.txt"
    path.write_text("stop_id\nS1\n", encoding="utf-8")

    with pytest.raises(LocalGtfsDataError):
        StopCatalog(path)
