"""Opt-in checks against the installed real VBB static GTFS snapshot.

Skipped unless BVG_PLANNER_REAL_SNAPSHOT=1 and data/gtfs-static/GTFS exists.
Loading and warming the snapshot takes about a minute and a lot of memory, so
the planner is built once per module.
"""

import asyncio
import gzip
import json
import math
import os
import time
from datetime import date, timedelta
from pathlib import Path

import httpx2
import pytest

from bvg_radar.planning import api
from bvg_radar.planning.local_gtfs import LocalGtfsSchedulePlanner
from bvg_radar.planning.stations import build_station_directory

SNAPSHOT_DIRECTORY = Path(__file__).resolve().parents[1] / "data" / "gtfs-static" / "GTFS"
MANIFEST_PATH = SNAPSHOT_DIRECTORY.parent / "manifest.json"
STATIONS_GZIP_BUDGET_BYTES = 1_500_000
NOLLENDORFPLATZ = "de:11000:900056102"
ALEXANDERPLATZ = "de:11000:900100003"
ALEXANDERPLATZ_TRAM = "de:11000:900100005"
BRANDENBURGER_TOR = "S+U Brandenburger Tor (Berlin)"
QUERY_COUNT = 20
P95_BUDGET_SECONDS = 2.0


def _service_date() -> date | None:
    """First Tuesday two weeks into the installed timetable, past the holidays."""
    if not MANIFEST_PATH.is_file():
        return None
    manifest = json.loads(MANIFEST_PATH.read_text(encoding="utf-8"))
    earliest = date.fromisoformat(manifest["calendar_min_date"]) + timedelta(days=14)
    return earliest + timedelta(days=(1 - earliest.weekday()) % 7)


OPTED_IN = os.environ.get("BVG_PLANNER_REAL_SNAPSHOT") == "1"
# Read only when asked for: a broken manifest must not stop the default run.
SERVICE_DATE = _service_date() if OPTED_IN else None

pytestmark = pytest.mark.skipif(
    not OPTED_IN
    or not SNAPSHOT_DIRECTORY.is_dir()
    or SERVICE_DATE is None,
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


def test_next_journeys_with_a_change_under_two_seconds(
    planner: LocalGtfsSchedulePlanner,
) -> None:
    stations = build_station_directory(
        planner.stop_records(),
        planner.served_route_ids_by_stop(),
        planner.route_details,
    )
    origins = next(s for s in stations if s.station_id == NOLLENDORFPLATZ).child_stop_ids
    destinations = next(s for s in stations if s.name == BRANDENBURGER_TOR).child_stop_ids

    durations: list[float] = []
    for departure_after in _query_times():
        started = time.perf_counter()
        journeys = planner.find_next_journeys_between(
            origin_stop_ids=origins,
            destination_stop_ids=destinations,
            service_date=SERVICE_DATE,
            departure_after=departure_after,
            limit=4,
        )
        durations.append(time.perf_counter() - started)
        assert len(journeys) == 4
        departures = [journey.departure_time for journey in journeys]
        arrivals = [journey.arrival_time for journey in journeys]
        assert departures == sorted(set(departures))
        assert arrivals == sorted(arrivals)

    ordered = sorted(durations)
    p95 = ordered[math.ceil(0.95 * len(ordered)) - 1]
    print(f"\nnext four with a change: p95={p95:.3f}s max={ordered[-1]:.3f}s")
    assert p95 <= P95_BUDGET_SECONDS


def test_tram_stop_of_alexanderplatz_leads_to_the_direct_u2(
    planner: LocalGtfsSchedulePlanner,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(api, "LocalGtfsSchedulePlanner", lambda directory: planner)
    app = api.create_planner_app(SNAPSHOT_DIRECTORY, MANIFEST_PATH)

    async def search() -> httpx2.Response:
        transport = httpx2.ASGITransport(app=app, raise_app_exceptions=False)
        async with httpx2.AsyncClient(
            transport=transport, base_url="http://planner.test"
        ) as client:
            return await client.post(
                "/api/planner/journeys",
                json={
                    "origin_station_id": ALEXANDERPLATZ_TRAM,
                    "destination_station_id": NOLLENDORFPLATZ,
                    "service_date": SERVICE_DATE.isoformat(),
                    "departure_after": "12:03:00",
                },
            )

    response = asyncio.run(search())

    assert response.status_code == 200
    assert "U2" in {
        journey["route_short_name"] for journey in response.json()["direct_journeys"]
    }


def test_stations_payload_under_budget(
    planner: LocalGtfsSchedulePlanner,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # Reuse the module's warmed planner instead of loading the snapshot again.
    monkeypatch.setattr(api, "LocalGtfsSchedulePlanner", lambda directory: planner)
    app = api.create_planner_app(SNAPSHOT_DIRECTORY, MANIFEST_PATH)

    async def fetch() -> httpx2.Response:
        transport = httpx2.ASGITransport(app=app, raise_app_exceptions=False)
        async with httpx2.AsyncClient(
            transport=transport, base_url="http://planner.test"
        ) as client:
            return await client.get(
                "/api/planner/stations", headers={"Accept-Encoding": "gzip"}
            )

    started = time.perf_counter()
    response = asyncio.run(fetch())
    elapsed = time.perf_counter() - started

    assert response.status_code == 200
    assert response.headers["content-encoding"] == "gzip"
    body = response.content
    compressed_size = len(gzip.compress(body))
    stations = {station["station_id"]: station for station in response.json()["stations"]}
    print(
        f"\n/stations: {len(stations)} stations, raw={len(body)} bytes, "
        f"gzip={compressed_size} bytes (budget {STATIONS_GZIP_BUDGET_BYTES}), "
        f"wire={response.headers.get('content-length')} bytes, first call {elapsed:.2f}s"
    )

    assert compressed_size <= STATIONS_GZIP_BUDGET_BYTES
    nollendorfplatz_lines = stations[NOLLENDORFPLATZ]["lines"]
    assert {"short_name": "U2", "mode": "u_bahn"} in [
        {"short_name": line["short_name"], "mode": line["mode"]}
        for line in nollendorfplatz_lines
    ]
