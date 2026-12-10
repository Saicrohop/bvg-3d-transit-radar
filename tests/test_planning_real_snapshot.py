"""Opt-in checks against the installed real VBB static GTFS snapshot.

Skipped unless BVG_PLANNER_REAL_SNAPSHOT=1 and data/gtfs-static/GTFS exists.
Loading and warming the snapshot takes about a minute and a lot of memory, so
the planner is built once per module.
"""

import math
import os
import time
from datetime import date
from pathlib import Path

import pytest

from bvg_radar.planning.local_gtfs import LocalGtfsSchedulePlanner
from bvg_radar.planning.stations import build_station_directory

SNAPSHOT_DIRECTORY = Path(__file__).resolve().parents[1] / "data" / "gtfs-static" / "GTFS"
SERVICE_DATE = date(2026, 12, 15)
NOLLENDORFPLATZ = "de:11000:900056102"
ALEXANDERPLATZ = "de:11000:900100003"
QUERY_COUNT = 20
P95_BUDGET_SECONDS = 2.0

pytestmark = pytest.mark.skipif(
    os.environ.get("BVG_PLANNER_REAL_SNAPSHOT") != "1"
    or not SNAPSHOT_DIRECTORY.is_dir(),
    reason="set BVG_PLANNER_REAL_SNAPSHOT=1 with data/gtfs-static/GTFS installed",
)


@pytest.fixture(scope="module")
def planner() -> LocalGtfsSchedulePlanner:
    instance = LocalGtfsSchedulePlanner(SNAPSHOT_DIRECTORY)
    instance.warm_up()
    return instance


def _query_times() -> list[str]:
    span_minutes = (22 - 6) * 60
    minutes = [
        6 * 60 + round(index * span_minutes / (QUERY_COUNT - 1))
        for index in range(QUERY_COUNT)
    ]
    return [f"{value // 60:02d}:{value % 60:02d}:00" for value in minutes]


def test_station_query_p95_under_two_seconds(
    planner: LocalGtfsSchedulePlanner,
) -> None:
    stations = {
        station.station_id: station
        for station in build_station_directory(
            planner.stop_records(),
            planner.served_route_ids_by_stop(),
            planner.route_details,
        )
    }
    nollendorfplatz = stations[NOLLENDORFPLATZ].child_stop_ids
    alexanderplatz = stations[ALEXANDERPLATZ].child_stop_ids

    durations: list[float] = []
    direct_route_names: set[str | None] = set()
    earliest_found = 0
    for index, departure_after in enumerate(_query_times()):
        origins, destinations = (
            (nollendorfplatz, alexanderplatz)
            if index % 2 == 0
            else (alexanderplatz, nollendorfplatz)
        )
        started = time.perf_counter()
        direct = planner.find_direct_journeys_between(
            origin_stop_ids=origins,
            destination_stop_ids=destinations,
            service_date=SERVICE_DATE,
            departure_after=departure_after,
        )
        earliest = planner.find_earliest_journey_between(
            origin_stop_ids=origins,
            destination_stop_ids=destinations,
            service_date=SERVICE_DATE,
            departure_after=departure_after,
        )
        durations.append(time.perf_counter() - started)
        direct_route_names.update(journey.route_short_name for journey in direct)
        earliest_found += earliest is not None

    ordered = sorted(durations)
    p95 = ordered[math.ceil(0.95 * len(ordered)) - 1]
    print(
        f"\nstation query (direct + earliest) over {len(ordered)} runs: "
        f"p95={p95:.3f}s max={ordered[-1]:.3f}s "
        f"median={ordered[len(ordered) // 2]:.3f}s "
        f"origins/destinations={len(nollendorfplatz)}/{len(alexanderplatz)} platforms "
        f"earliest_found={earliest_found} direct_routes={sorted(filter(None, direct_route_names))}"
    )

    assert p95 <= P95_BUDGET_SECONDS
    assert "U2" in direct_route_names
