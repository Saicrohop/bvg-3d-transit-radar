import asyncio
import csv
import json
import logging
import math
import shutil
from dataclasses import replace
from pathlib import Path

import httpx2
import pytest
from starlette.types import ASGIApp, Receive, Scope, Send

from bvg_radar.planning.api import create_planner_app
from bvg_radar.planning.catalog import StopEntry
from bvg_radar.planning.local_gtfs import (
    LocalGtfsSchedulePlanner,
    OPERATION_UNCONFIRMED_MESSAGE,
    ScheduledJourney,
)


GTFS_DIRECTORY = Path("tests/fixtures/mobile_planner_gtfs/GTFS")
MANIFEST_PATH = Path("tests/fixtures/mobile_planner_gtfs/manifest.json")
SITE_ORIGINS = (
    "http://localhost:5173",
    "http://127.0.0.1:5173",
    "http://localhost:5175",
    "http://127.0.0.1:5175",
)
JOURNEY_REQUEST = {
    "origin_stop_id": "S1",
    "destination_stop_id": "S4",
    "service_date": "2026-11-03",
    "departure_after": "08:00:00",
}
ARRIVAL_REQUEST = {
    "origin_stop_id": "S5",
    "destination_stop_id": "S4",
    "service_date": "2026-11-03",
    "arrival_by": "09:25:00",
}


def _post(app: ASGIApp, path: str, **kwargs: object) -> httpx2.Response:
    async def send() -> httpx2.Response:
        transport = httpx2.ASGITransport(app=app, raise_app_exceptions=False)
        async with httpx2.AsyncClient(
            transport=transport,
            base_url="http://planner.test",
        ) as client:
            return await client.post(path, **kwargs)

    return asyncio.run(send())


def _get(app: ASGIApp, path: str, **kwargs: object) -> httpx2.Response:
    async def send() -> httpx2.Response:
        transport = httpx2.ASGITransport(app=app, raise_app_exceptions=False)
        async with httpx2.AsyncClient(
            transport=transport,
            base_url="http://planner.test",
        ) as client:
            return await client.get(path, **kwargs)

    return asyncio.run(send())


def _options(app: ASGIApp, path: str, **kwargs: object) -> httpx2.Response:
    async def send() -> httpx2.Response:
        transport = httpx2.ASGITransport(app=app, raise_app_exceptions=False)
        async with httpx2.AsyncClient(
            transport=transport,
            base_url="http://planner.test",
        ) as client:
            return await client.options(path, **kwargs)

    return asyncio.run(send())


NOLLENDORFPLATZ = "de:11000:900056102"
MOHRENSTRASSE = "de:11000:900070101"
ALEXANDERPLATZ = "de:11000:900100003"
STATION_JOURNEY_REQUEST = {
    "origin_station_id": NOLLENDORFPLATZ,
    "destination_station_id": ALEXANDERPLATZ,
    "service_date": "2026-11-03",
    "departure_after": "08:00:00",
}


def _write_rows(path: Path, fieldnames: list[str], rows: list[dict[str, str]]) -> None:
    with path.open("w", encoding="utf-8", newline="") as stream:
        writer = csv.DictWriter(stream, fieldnames=fieldnames)
        writer.writeheader()
        writer.writerows(rows)


def _append_row(path: Path, **values: str) -> None:
    with path.open(encoding="utf-8", newline="") as stream:
        columns = next(csv.reader(stream))
    with path.open("a", encoding="utf-8", newline="") as stream:
        csv.DictWriter(stream, columns, restval="").writerow(values)


def _write_station_snapshot(directory: Path, *, extra_bus_stops: int = 0) -> Path:
    """Write a DHID-style snapshot: U2 Nollendorfplatz -> Alexanderplatz.

    Returns the GTFS directory; the manifest sits next to it.
    """
    gtfs = directory / "GTFS"
    gtfs.mkdir(parents=True)
    shutil.copy(MANIFEST_PATH, directory / "manifest.json")
    shutil.copy(GTFS_DIRECTORY / "calendar.txt", gtfs / "calendar.txt")
    shutil.copy(GTFS_DIRECTORY / "calendar_dates.txt", gtfs / "calendar_dates.txt")
    _write_rows(
        gtfs / "routes.txt",
        ["route_id", "agency_id", "route_short_name", "route_type", "route_color"],
        [
            {"route_id": "U2R", "agency_id": "796", "route_short_name": "U2", "route_type": "400", "route_color": "da421e"},
            {"route_id": "M48R", "agency_id": "", "route_short_name": "M48", "route_type": "700", "route_color": ""},
        ],
    )

    def stop(
        stop_id: str,
        name: str,
        location_type: str,
        parent: str = "",
        platform: str = "",
        lat: str = "",
        lon: str = "",
    ) -> dict[str, str]:
        return {
            "stop_id": stop_id,
            "stop_name": name,
            "location_type": location_type,
            "parent_station": parent,
            "platform_code": platform,
            "stop_lat": lat,
            "stop_lon": lon,
        }

    stops = [
        stop(NOLLENDORFPLATZ, "S+U Nollendorfplatz (Berlin)", "1"),
        stop(f"{NOLLENDORFPLATZ}::1", "U Nollendorfplatz (Berlin)", "0", NOLLENDORFPLATZ, "1", "52.4994", "13.3537"),
        stop(f"{NOLLENDORFPLATZ}::2", "U Nollendorfplatz (Berlin)", "0", NOLLENDORFPLATZ, "2", "52.4992", "13.3535"),
        stop(f"{NOLLENDORFPLATZ}::9", "U Nollendorfplatz (Berlin)", "0", NOLLENDORFPLATZ, "9", "52.4990", "13.3530"),
        stop(MOHRENSTRASSE, "U Mohrenstr. (Berlin)", "1"),
        stop(f"{MOHRENSTRASSE}::1", "U Mohrenstr. (Berlin)", "0", MOHRENSTRASSE, "1", "52.5118", "13.3842"),
        stop(ALEXANDERPLATZ, "S+U Alexanderplatz Bhf (Berlin)", "1"),
        stop(f"{ALEXANDERPLATZ}::2", "S+U Alexanderplatz Bhf (Berlin)", "0", ALEXANDERPLATZ, "2", "52.5215", "13.4113"),
        stop(f"{ALEXANDERPLATZ}:2:52", "S+U Alexanderplatz Bhf (Berlin)", "0", ALEXANDERPLATZ, "52", "52.5220", "13.4120"),
    ]
    extra_stop_ids = [f"de:11000:9009{index:05d}::1" for index in range(extra_bus_stops)]
    stops.extend(
        stop(stop_id, f"Bus stop number {index:05d} (Berlin)", "0", "", "1", "52.5", "13.4")
        for index, stop_id in enumerate(extra_stop_ids)
    )
    _write_rows(
        gtfs / "stops.txt",
        ["stop_id", "stop_name", "location_type", "parent_station", "platform_code", "stop_lat", "stop_lon"],
        stops,
    )
    _write_rows(
        gtfs / "trips.txt",
        ["route_id", "service_id", "trip_id", "trip_headsign", "direction_id"],
        [
            {"route_id": "U2R", "service_id": "WEEKDAY", "trip_id": "u2-a", "trip_headsign": "Pankow", "direction_id": "0"},
            {"route_id": "U2R", "service_id": "WEEKDAY", "trip_id": "u2-b", "trip_headsign": "Pankow", "direction_id": "0"},
            {"route_id": "M48R", "service_id": "WEEKDAY", "trip_id": "m48-a", "trip_headsign": "Zehlendorf", "direction_id": "1"},
        ],
    )

    def event(trip_id: str, stop_id: str, sequence: int, time: str) -> dict[str, str]:
        return {
            "trip_id": trip_id,
            "stop_id": stop_id,
            "stop_sequence": str(sequence),
            "arrival_time": time,
            "departure_time": time,
            "pickup_type": "0",
            "drop_off_type": "0",
        }

    stop_times = [
        event("u2-a", f"{NOLLENDORFPLATZ}::2", 1, "08:10:00"),
        event("u2-a", f"{MOHRENSTRASSE}::1", 2, "08:16:00"),
        event("u2-a", f"{ALEXANDERPLATZ}::2", 3, "08:24:00"),
        event("u2-b", f"{NOLLENDORFPLATZ}::2", 1, "08:14:00"),
        event("u2-b", f"{MOHRENSTRASSE}::1", 2, "08:20:00"),
        event("u2-b", f"{ALEXANDERPLATZ}::2", 3, "08:28:00"),
        event("m48-a", f"{ALEXANDERPLATZ}:2:52", 1, "08:05:00"),
        event("m48-a", f"{NOLLENDORFPLATZ}::1", 2, "08:35:00"),
    ]
    stop_times.extend(
        event("m48-a", stop_id, 3 + index, "08:40:00")
        for index, stop_id in enumerate(extra_stop_ids)
    )
    _write_rows(
        gtfs / "stop_times.txt",
        ["trip_id", "stop_id", "stop_sequence", "arrival_time", "departure_time", "pickup_type", "drop_off_type"],
        stop_times,
    )
    return gtfs


def test_planner_app_has_only_the_isolated_planning_routes() -> None:
    app = create_planner_app(
        gtfs_directory=GTFS_DIRECTORY,
        manifest_path=MANIFEST_PATH,
    )

    assert {
        route.path
        for route in app.routes
        if getattr(route, "methods", None) and "POST" in route.methods
    } == {
        "/api/planner/stops/search",
        "/api/planner/journeys",
        "/api/planner/departures",
    }
    assert {
        route.path
        for route in app.routes
        if getattr(route, "methods", None) and "GET" in route.methods
    } == {"/api/planner/stations"}
    assert not any(route.path.startswith("/ws/") for route in app.routes)
    assert not {"/docs", "/redoc", "/openapi.json"} & {
        route.path for route in app.routes
    }


def test_planner_app_defaults_to_the_local_static_gtfs_snapshot() -> None:
    app = create_planner_app()

    assert app.state.gtfs_directory == Path("data/gtfs-static/GTFS")
    assert app.state.manifest_path == Path("data/gtfs-static/manifest.json")


def test_malformed_json_has_a_safe_400_error_envelope(tmp_path: Path) -> None:
    app = create_planner_app(
        gtfs_directory=tmp_path / "GTFS",
        manifest_path=tmp_path / "manifest.json",
    )

    response = _post(
        app,
        "/api/planner/stops/search",
        content=b'{"query":',
        headers={"content-type": "application/json"},
    )

    assert response.status_code == 400
    assert response.json() == {
        "error": {"code": "invalid_json", "message": "Malformed JSON request"}
    }


def test_invalid_request_has_a_safe_422_error_envelope(tmp_path: Path) -> None:
    app = create_planner_app(
        gtfs_directory=tmp_path / "GTFS",
        manifest_path=tmp_path / "manifest.json",
    )

    response = _post(
        app,
        "/api/planner/stops/search",
        json={"query": "SENSITIVE-STOP-ID", "limit": 51},
    )

    assert response.status_code == 422
    assert response.json() == {
        "error": {"code": "invalid_request", "message": "Invalid request"}
    }
    assert "SENSITIVE-STOP-ID" not in response.text


def test_stop_search_returns_snapshot_and_boardable_platform_contract() -> None:
    app = create_planner_app(
        gtfs_directory=GTFS_DIRECTORY,
        manifest_path=MANIFEST_PATH,
    )

    response = _post(app, "/api/planner/stops/search", json={"query": "  ALPHA  "})

    assert response.status_code == 200
    assert response.json() == {
        "snapshot": {
            "schedule_hash": "a" * 64,
            "downloaded_at": "2026-10-18T18:07:48Z",
        },
        "matches": [
            {
                "stop_id": "S1",
                "stop_name": "Alpha Platform",
                "location_type": 0,
                "parent_station_id": "STATION",
                "platform_code": "2",
            },
            {
                "stop_id": "S2",
                "stop_name": "Alpha Platform",
                "location_type": 0,
                "parent_station_id": "STATION",
                "platform_code": None,
            },
        ],
    }


def test_stop_search_returns_empty_matches_for_valid_query_without_hits() -> None:
    app = create_planner_app(
        gtfs_directory=GTFS_DIRECTORY,
        manifest_path=MANIFEST_PATH,
    )

    response = _post(app, "/api/planner/stops/search", json={"query": "ZZ"})

    assert response.status_code == 200
    assert response.json()["matches"] == []


@pytest.mark.parametrize(
    "payload",
    [
        {"query": "x"},
        {"query": "Alpha", "limit": 0},
        {"query": "Alpha", "limit": 51},
        {"query": "Alpha", "limit": True},
    ],
)
def test_stop_search_rejects_invalid_query_and_result_limits(
    payload: dict[str, object],
) -> None:
    app = create_planner_app(
        gtfs_directory=GTFS_DIRECTORY,
        manifest_path=MANIFEST_PATH,
    )

    response = _post(app, "/api/planner/stops/search", json=payload)

    assert response.status_code == 422
    assert response.json()["error"]["code"] == "invalid_request"


@pytest.mark.parametrize("manifest_text", [None, "{broken"])
def test_stop_search_maps_missing_or_corrupt_manifest_to_safe_503(
    tmp_path: Path,
    manifest_text: str | None,
) -> None:
    gtfs_directory = tmp_path / "GTFS"
    gtfs_directory.mkdir()
    manifest_path = tmp_path / "manifest.json"
    if manifest_text is not None:
        manifest_path.write_text(manifest_text, encoding="utf-8")
    app = create_planner_app(gtfs_directory, manifest_path)

    response = _post(app, "/api/planner/stops/search", json={"query": "AB"})

    assert response.status_code == 503
    assert response.json() == {
        "error": {
            "code": "snapshot_unavailable",
            "message": "Static GTFS snapshot is unavailable",
        }
    }
    assert str(tmp_path) not in response.text


def test_unexpected_internal_failure_has_a_safe_500_envelope(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from bvg_radar.planning import api

    def fail_with_private_details(manifest_path: Path) -> object:
        raise RuntimeError(f"private path {manifest_path} SENSITIVE-STOP-ID")

    monkeypatch.setattr(api, "load_snapshot_metadata", fail_with_private_details)
    app = create_planner_app(GTFS_DIRECTORY, MANIFEST_PATH)

    response = _post(app, "/api/planner/stops/search", json={"query": "Alpha"})

    assert response.status_code == 500
    assert response.json() == {
        "error": {"code": "internal_error", "message": "Internal server error"}
    }
    assert "SENSITIVE-STOP-ID" not in response.text
    assert str(MANIFEST_PATH) not in response.text


def test_uncaught_server_exception_does_not_escape_to_asgi_server_logs(
    monkeypatch: pytest.MonkeyPatch,
    caplog: pytest.LogCaptureFixture,
) -> None:
    from bvg_radar.planning import api

    def fail_with_private_details(manifest_path: Path) -> object:
        raise RuntimeError(f"PRIVATE-SERVER-DETAIL {manifest_path} SENSITIVE-STOP-ID")

    def fail_error_response(*args: object, **kwargs: object) -> object:
        del args, kwargs
        raise RuntimeError("PRIVATE-ERROR-HANDLER-DETAIL")

    monkeypatch.setattr(api, "load_snapshot_metadata", fail_with_private_details)
    monkeypatch.setattr(api, "_error_response", fail_error_response)
    caplog.set_level(logging.ERROR, logger="uvicorn.error")
    app = create_planner_app(GTFS_DIRECTORY, MANIFEST_PATH)

    async def log_asgi_exception(
        scope: Scope,
        receive: Receive,
        send: Send,
    ) -> None:
        try:
            await app(scope, receive, send)
        except Exception:
            logging.getLogger("uvicorn.error").exception(
                "Exception in ASGI application"
            )
            raise

    async def send_request() -> httpx2.Response:
        transport = httpx2.ASGITransport(
            app=log_asgi_exception,
            raise_app_exceptions=False,
        )
        async with httpx2.AsyncClient(
            transport=transport,
            base_url="http://planner.test",
        ) as client:
            return await client.post(
                "/api/planner/stops/search",
                json={"query": "Alpha"},
            )

    response = asyncio.run(send_request())

    assert response.status_code == 500
    assert response.json() == {
        "error": {"code": "internal_error", "message": "Internal server error"}
    }
    assert "PRIVATE-SERVER-DETAIL" not in caplog.text
    assert "PRIVATE-ERROR-HANDLER-DETAIL" not in caplog.text
    assert "SENSITIVE-STOP-ID" not in caplog.text


@pytest.mark.parametrize("origin", SITE_ORIGINS)
def test_site_origins_can_read_and_plan(origin: str) -> None:
    app = create_planner_app(GTFS_DIRECTORY, MANIFEST_PATH)

    preflight = _options(
        app,
        "/api/planner/journeys",
        headers={
            "Origin": origin,
            "Access-Control-Request-Method": "POST",
            "Access-Control-Request-Headers": "content-type",
        },
    )
    planned = _post(
        app,
        "/api/planner/journeys",
        json=JOURNEY_REQUEST,
        headers={"Origin": origin},
    )

    assert preflight.status_code == 200
    assert preflight.headers["access-control-allow-origin"] == origin
    assert "access-control-allow-credentials" not in preflight.headers
    assert planned.status_code == 200
    assert planned.headers["access-control-allow-origin"] == origin
    assert "access-control-allow-credentials" not in planned.headers


@pytest.mark.parametrize(
    "origin", ["http://evil.test", "http://localhost:3000", "null"]
)
def test_other_origins_are_not_allowed(origin: str) -> None:
    app = create_planner_app(GTFS_DIRECTORY, MANIFEST_PATH)

    preflight = _options(
        app,
        "/api/planner/journeys",
        headers={
            "Origin": origin,
            "Access-Control-Request-Method": "POST",
            "Access-Control-Request-Headers": "content-type",
        },
    )
    planned = _post(
        app,
        "/api/planner/journeys",
        json=JOURNEY_REQUEST,
        headers={"Origin": origin},
    )

    assert "access-control-allow-origin" not in preflight.headers
    assert "access-control-allow-origin" not in planned.headers


@pytest.mark.parametrize(
    ("origin", "allowed"),
    [("http://localhost:5173", True), ("http://evil.test", False)],
)
def test_internal_error_stays_readable_for_the_site(
    monkeypatch: pytest.MonkeyPatch,
    origin: str,
    allowed: bool,
) -> None:
    from bvg_radar.planning import api

    def fail(*args: object, **kwargs: object) -> object:
        del args, kwargs
        raise RuntimeError("PRIVATE-SERVER-DETAIL")

    # Failing the route's own error response reaches the Exception handler,
    # which runs outside the CORS middleware.
    monkeypatch.setattr(api, "load_snapshot_metadata", fail)
    monkeypatch.setattr(api, "_error_response", fail)
    app = create_planner_app(GTFS_DIRECTORY, MANIFEST_PATH)

    response = _post(
        app,
        "/api/planner/stops/search",
        json={"query": "Alpha"},
        headers={"Origin": origin},
    )

    assert response.status_code == 500
    assert response.json()["error"]["code"] == "internal_error"
    if allowed:
        assert response.headers["access-control-allow-origin"] == origin
        assert "Origin" in response.headers["vary"]
    else:
        assert "access-control-allow-origin" not in response.headers


def test_stop_search_serialization_failure_returns_safe_500_without_asgi_logging(
    monkeypatch: pytest.MonkeyPatch,
    caplog: pytest.LogCaptureFixture,
) -> None:
    from bvg_radar.planning import api

    private_value = "PRIVATE-PLATFORM-CODE-97F0"
    invalid_platform_code = type(private_value, (), {"__slots__": ()})()

    def return_malformed_platform(
        catalog: object,
        query: str,
        *,
        limit: int = 20,
    ) -> tuple[StopEntry, ...]:
        del catalog, query, limit
        return (
            StopEntry(
                stop_id="SENSITIVE-STOP-ID",
                stop_name="Private platform",
                location_type=0,
                parent_station_id=None,
                platform_code=invalid_platform_code,
            ),
        )

    monkeypatch.setattr(api.StopCatalog, "search", return_malformed_platform)
    caplog.set_level(logging.ERROR, logger="uvicorn.error")
    app = create_planner_app(GTFS_DIRECTORY, MANIFEST_PATH)

    async def log_asgi_exception(
        scope: Scope,
        receive: Receive,
        send: Send,
    ) -> None:
        try:
            await app(scope, receive, send)
        except Exception:
            logging.getLogger("uvicorn.error").exception(
                "Exception in ASGI application"
            )
            raise

    async def send_request() -> httpx2.Response:
        transport = httpx2.ASGITransport(
            app=log_asgi_exception,
            raise_app_exceptions=False,
        )
        async with httpx2.AsyncClient(
            transport=transport,
            base_url="http://planner.test",
        ) as client:
            return await client.post(
                "/api/planner/stops/search",
                json={"query": "Alpha"},
            )

    response = asyncio.run(send_request())

    assert response.status_code == 500
    assert response.json() == {
        "error": {"code": "internal_error", "message": "Internal server error"}
    }
    assert private_value not in response.text
    assert "SENSITIVE-STOP-ID" not in response.text
    assert private_value not in caplog.text


def test_journey_serialization_failure_returns_safe_500_without_asgi_logging(
    monkeypatch: pytest.MonkeyPatch,
    caplog: pytest.LogCaptureFixture,
) -> None:
    from bvg_radar.planning import api

    def fail_serialization(*args: object) -> dict[str, object]:
        del args
        raise RuntimeError("PRIVATE-JOURNEY-RESULT")

    monkeypatch.setattr(api, "_serialize_direct_journey", fail_serialization)
    caplog.set_level(logging.ERROR, logger="uvicorn.error")
    app = create_planner_app(GTFS_DIRECTORY, MANIFEST_PATH)

    async def log_asgi_exception(
        scope: Scope,
        receive: Receive,
        send: Send,
    ) -> None:
        try:
            await app(scope, receive, send)
        except Exception:
            logging.getLogger("uvicorn.error").exception(
                "Exception in ASGI application"
            )
            raise

    async def send_request() -> httpx2.Response:
        transport = httpx2.ASGITransport(
            app=log_asgi_exception,
            raise_app_exceptions=False,
        )
        async with httpx2.AsyncClient(
            transport=transport,
            base_url="http://planner.test",
        ) as client:
            return await client.post("/api/planner/journeys", json=JOURNEY_REQUEST)

    response = asyncio.run(send_request())

    assert response.status_code == 500
    assert response.json() == {
        "error": {"code": "internal_error", "message": "Internal server error"}
    }
    assert "PRIVATE-JOURNEY-RESULT" not in response.text
    assert "direct-early" not in response.text
    assert "PRIVATE-JOURNEY-RESULT" not in caplog.text


@pytest.mark.parametrize(
    ("origin_stop_id", "status_code", "error_code"),
    [
        ("UNKNOWN-STOP", 404, "stop_not_found"),
        ("STATION", 422, "stop_not_boardable"),
    ],
)
def test_journey_stop_ids_are_checked_against_catalog_before_planner_mapping(
    origin_stop_id: str,
    status_code: int,
    error_code: str,
) -> None:
    app = create_planner_app(GTFS_DIRECTORY, MANIFEST_PATH)
    request = {**JOURNEY_REQUEST, "origin_stop_id": origin_stop_id}

    response = _post(app, "/api/planner/journeys", json=request)

    assert response.status_code == status_code
    assert response.json()["error"]["code"] == error_code
    assert origin_stop_id not in response.text


@pytest.mark.parametrize(
    "field,value",
    [
        ("service_date", "2026-1-03"),
        ("service_date", "2026-02-30"),
        ("service_date", "2026-11-03\n"),
        ("departure_after", "08:00"),
        ("departure_after", "08:0:00"),
        ("departure_after", "08:60:00"),
        ("departure_after", "08:00:00\n"),
        ("departure_after", "1000:00:00"),
        ("departure_after", "٠٨:00:00"),
        ("departure_after", None),
        ("direct_limit", 21),
        ("direct_limit", True),
    ],
)
def test_journey_request_rejects_noncanonical_dates_times_and_limits(
    field: str,
    value: object,
) -> None:
    app = create_planner_app(GTFS_DIRECTORY, MANIFEST_PATH)
    request = {**JOURNEY_REQUEST, field: value}

    response = _post(app, "/api/planner/journeys", json=request)

    assert response.status_code == 422
    assert response.json() == {
        "error": {"code": "invalid_request", "message": "Invalid request"}
    }


@pytest.mark.parametrize("arrival_by", ["08:00", "08:60:00", "08:00:00\n", "1000:00:00", 8, None])
def test_journey_request_rejects_noncanonical_arrival_times(arrival_by: object) -> None:
    app = create_planner_app(GTFS_DIRECTORY, MANIFEST_PATH)

    response = _post(app, "/api/planner/journeys", json={**ARRIVAL_REQUEST, "arrival_by": arrival_by})

    assert response.status_code == 422
    assert response.json()["error"]["code"] == "invalid_request"


@pytest.mark.parametrize("times", [{}, {"departure_after": "08:00:00", "arrival_by": "09:00:00"}])
def test_journey_request_has_exactly_one_time(times: dict[str, str]) -> None:
    app = create_planner_app(GTFS_DIRECTORY, MANIFEST_PATH)
    request = {key: value for key, value in JOURNEY_REQUEST.items() if key != "departure_after"}

    response = _post(app, "/api/planner/journeys", json={**request, **times})

    assert response.status_code == 422
    assert response.json() == {
        "error": {"code": "invalid_request", "message": "Invalid request"}
    }


@pytest.mark.parametrize("stop_id", ["", "   "])
def test_journey_request_rejects_blank_opaque_stop_ids(stop_id: str) -> None:
    app = create_planner_app(GTFS_DIRECTORY, MANIFEST_PATH)
    request = {**JOURNEY_REQUEST, "origin_stop_id": stop_id}

    response = _post(app, "/api/planner/journeys", json=request)

    assert response.status_code == 422
    assert response.json()["error"]["code"] == "invalid_request"


def test_out_of_coverage_service_date_has_a_distinct_422_error() -> None:
    app = create_planner_app(GTFS_DIRECTORY, MANIFEST_PATH)
    request = {**JOURNEY_REQUEST, "service_date": "2026-10-14"}

    response = _post(app, "/api/planner/journeys", json=request)

    assert response.status_code == 422
    assert response.json() == {
        "error": {
            "code": "service_date_out_of_coverage",
            "message": "Service date is outside snapshot calendar coverage",
        }
    }
    assert "2026-10-14" not in response.text


def test_journey_route_returns_direct_journeys_in_departure_order_with_limit() -> None:
    app = create_planner_app(GTFS_DIRECTORY, MANIFEST_PATH)
    request = {**JOURNEY_REQUEST, "direct_limit": 2}

    response = _post(app, "/api/planner/journeys", json=request)

    assert response.status_code == 200
    body = response.json()
    assert body["snapshot"] == {
        "schedule_hash": "a" * 64,
        "downloaded_at": "2026-10-18T18:07:48Z",
        "calendar_min_date": "2026-10-15",
        "calendar_max_date": "2026-12-12",
    }
    assert body["operation_confirmed"] is False
    assert body["operation_message"] == (
        "Há previsão de passagem, mas não conseguimos confirmar se o serviço está operando."
    )
    assert [journey["trip_id"] for journey in body["direct_journeys"]] == [
        "direct-early",
        "direct-late",
    ]
    assert body["direct_journeys"][0] == {
        "trip_id": "direct-early",
        "route_id": "R1",
        "route_short_name": "U1",
        "agency_id": None,
        "trip_headsign": "Destination",
        "direction_id": 0,
        "service_date": "2026-11-03",
        "origin_stop_id": "S1",
        "origin_stop_name": "Alpha Platform",
        "origin_platform_code": "2",
        "destination_stop_id": "S4",
        "destination_stop_name": "Destination Platform",
        "destination_platform_code": "1",
        "departure_time": "08:10:00",
        "arrival_time": "08:30:00",
        "duration_seconds": 1200,
        "operation_confirmed": False,
        "route_mode": "other",
        "route_color": None,
        "path_stops": [
            {
                "stop_id": "S1",
                "stop_name": "Alpha Platform",
                "lat": None,
                "lon": None,
                "arrival_time": "08:10:00",
                "departure_time": "08:10:00",
            },
            {
                "stop_id": "S4",
                "stop_name": "Destination Platform",
                "lat": None,
                "lon": None,
                "arrival_time": "08:30:00",
                "departure_time": "08:30:00",
            },
        ],
        "shape": None,
    }
    assert body["transfer_suggestion"] is None


def test_journey_route_uses_default_five_and_accepts_limit_twenty() -> None:
    app = create_planner_app(GTFS_DIRECTORY, MANIFEST_PATH)

    default_response = _post(
        app,
        "/api/planner/journeys",
        json=JOURNEY_REQUEST,
    )
    maximum_response = _post(
        app,
        "/api/planner/journeys",
        json={**JOURNEY_REQUEST, "direct_limit": 20},
    )

    assert default_response.status_code == maximum_response.status_code == 200
    assert [journey["trip_id"] for journey in default_response.json()["direct_journeys"]] == [
        "direct-early",
        "direct-late",
        "direct-mid",
        "direct-late-2",
        "direct-last",
    ]
    assert len(maximum_response.json()["direct_journeys"]) == 6


def test_journey_route_serializes_one_non_exhaustive_multileg_suggestion() -> None:
    app = create_planner_app(GTFS_DIRECTORY, MANIFEST_PATH)
    request = {
        **JOURNEY_REQUEST,
        "origin_stop_id": "S5",
    }

    response = _post(app, "/api/planner/journeys", json=request)

    assert response.status_code == 200
    body = response.json()
    assert body["direct_journeys"] == []
    assert body["transfer_suggestion"] == {
        "service_date": "2026-11-03",
        "departure_time": "08:10:00",
        "arrival_time": "08:50:00",
        "duration_seconds": 2400,
        "legs": [
            {
                "trip_id": "transfer-first",
                "route_id": "R1",
                "route_short_name": "U1",
                "trip_headsign": "Transfer",
                "agency_id": None,
                "direction_id": 0,
                "from_stop_id": "S5",
                "from_stop_name": "Alternate Origin Platform",
                "from_platform_code": "1",
                "to_stop_id": "S3",
                "to_stop_name": "Transfer Platform",
                "to_platform_code": "3",
                "departure_time": "08:10:00",
                "arrival_time": "08:20:00",
                "duration_seconds": 600,
                "route_mode": "other",
                "route_color": None,
                "path_stops": [
                    {
                        "stop_id": "S5",
                        "stop_name": "Alternate Origin Platform",
                        "lat": None,
                        "lon": None,
                        "arrival_time": "08:10:00",
                        "departure_time": "08:10:00",
                    },
                    {
                        "stop_id": "S3",
                        "stop_name": "Transfer Platform",
                        "lat": None,
                        "lon": None,
                        "arrival_time": "08:20:00",
                        "departure_time": "08:20:00",
                    },
                ],
                "shape": None,
            },
            {
                "trip_id": "transfer-second",
                "route_id": "R2",
                "route_short_name": "U2",
                "trip_headsign": "Destination",
                "agency_id": None,
                "direction_id": 1,
                "from_stop_id": "S3",
                "from_stop_name": "Transfer Platform",
                "from_platform_code": "3",
                "to_stop_id": "S4",
                "to_stop_name": "Destination Platform",
                "to_platform_code": "1",
                "departure_time": "08:30:00",
                "arrival_time": "08:50:00",
                "duration_seconds": 1200,
                "route_mode": "other",
                "route_color": None,
                "path_stops": [
                    {
                        "stop_id": "S3",
                        "stop_name": "Transfer Platform",
                        "lat": None,
                        "lon": None,
                        "arrival_time": "08:30:00",
                        "departure_time": "08:30:00",
                    },
                    {
                        "stop_id": "S4",
                        "stop_name": "Destination Platform",
                        "lat": None,
                        "lon": None,
                        "arrival_time": "08:50:00",
                        "departure_time": "08:50:00",
                    },
                ],
                "shape": None,
            },
        ],
        "transfers": [
            {
                "from_stop_id": "S3",
                "from_stop_name": "Transfer Platform",
                "to_stop_id": "S3",
                "to_stop_name": "Transfer Platform",
                "transfer_type": 2,
                "min_transfer_time_seconds": 300,
                "scheduled_gap_seconds": 600,
                "pathway_traversal_seconds": None,
                "pathway_stop_ids": [],
                "pathway_ids": [],
                "pathway_modes": [],
                "estimated_transfer_seconds": None,
            }
        ],
        "operation_confirmed": False,
    }


def _write_change_snapshot(directory: Path, first_legs: list[str], second_legs: list[str]) -> Path:
    """A copy of the fixture with S5 -> S3 (10 min) and S3 -> S4 (10 min) at these times."""
    shutil.copytree(GTFS_DIRECTORY.parent, directory)
    gtfs = directory / "GTFS"
    trips = (gtfs / "trips.txt").read_text(encoding="utf-8").splitlines()
    columns = trips[0].split(",")
    like_first = next(row for row in trips if "transfer-first" in row.split(","))
    like_second = next(row for row in trips if "transfer-second" in row.split(","))
    stop_times: list[str] = []
    new_trips: list[str] = []
    for like, name, origin, destination, times in (
        (like_first, "transfer-first", "S5", "S3", first_legs),
        (like_second, "transfer-second", "S3", "S4", second_legs),
    ):
        for index, departure in enumerate(times):
            trip_id = f"{name}-{index}"
            row = like.split(",")
            row[columns.index("trip_id")] = trip_id
            new_trips.append(",".join(row))
            hours, minutes = map(int, departure.split(":"))
            arrival = f"{hours + (minutes + 10) // 60:02d}:{(minutes + 10) % 60:02d}:00"
            stop_times += [
                f"{trip_id},{origin},1,{departure}:00,{departure}:00,0,0",
                f"{trip_id},{destination},2,{arrival},{arrival},0,0",
            ]
    kept = [row for row in trips if "transfer-first" not in row and "transfer-second" not in row]
    (gtfs / "trips.txt").write_text("\n".join(kept + new_trips) + "\n", encoding="utf-8")
    rows = [
        row
        for row in (gtfs / "stop_times.txt").read_text(encoding="utf-8").splitlines()
        if not row.startswith("transfer-")
    ]
    (gtfs / "stop_times.txt").write_text("\n".join(rows + stop_times) + "\n", encoding="utf-8")
    return gtfs


def _write_estimate_snapshot(
    directory: Path, *trips: tuple[str, str], official: tuple[str, ...] = ("S3,S3,2,300",)
) -> Path:
    """A copy of the fixture with these trips, each a route and its "stop time" calls.

    S6 is another platform of the station of S3, about 100 m away; S7 and S8 are the
    same at another station. The timetable links only what ``official`` says.
    """
    shutil.copytree(GTFS_DIRECTORY.parent, directory)
    gtfs = directory / "GTFS"
    _write_rows(
        gtfs / "routes.txt",
        ["route_id", "route_short_name", "route_type"],
        [
            {"route_id": f"R{line}", "route_short_name": f"U{line}", "route_type": "400"}
            for line in (1, 2, 3)
        ],
    )
    (gtfs / "stops.txt").write_text(
        "stop_id,stop_name,location_type,parent_station,platform_code,stop_lat,stop_lon\n"
        "TRANSFER_STATION,Transfer Station,1,,,,\n"
        "MIDDLE_STATION,Middle Station,1,,,,\n"
        "S3,Transfer Platform,0,TRANSFER_STATION,3,52.5000,13.4\n"
        "S6,Transfer Platform,0,TRANSFER_STATION,,52.5009,13.4\n"
        "S4,Destination Platform,0,,1,52.6000,13.4\n"
        "S5,Origin Platform,0,,1,52.4000,13.4\n"
        "S7,Middle Platform,0,MIDDLE_STATION,,52.5500,13.4\n"
        "S8,Middle Platform,0,MIDDLE_STATION,,52.5509,13.4\n",
        encoding="utf-8",
    )
    trip_rows = ["route_id,service_id,trip_id,trip_headsign,direction_id"]
    stop_times = [
        "trip_id,stop_id,stop_sequence,arrival_time,departure_time,pickup_type,drop_off_type"
    ]
    for number, (route_id, calls) in enumerate(trips):
        trip_rows.append(f"{route_id},WEEKDAY,trip-{number},Destination,0")
        for sequence, call in enumerate(calls.split(", "), start=1):
            stop_id, time = call.split()
            stop_times.append(f"trip-{number},{stop_id},{sequence},{time}:00,{time}:00,0,0")
    (gtfs / "trips.txt").write_text("\n".join(trip_rows) + "\n", encoding="utf-8")
    (gtfs / "stop_times.txt").write_text("\n".join(stop_times) + "\n", encoding="utf-8")
    (gtfs / "transfers.txt").write_text(
        "\n".join(["from_stop_id,to_stop_id,transfer_type,min_transfer_time", *official]) + "\n",
        encoding="utf-8",
    )
    return gtfs


FIRST_RIDE = ("R1", "S5 08:05, S3 08:15")
ESTIMATE_REQUEST = {**JOURNEY_REQUEST, "origin_stop_id": "S5"}
ESTIMATES_ASKED = {**ESTIMATE_REQUEST, "estimated_transfers": True}


def _changes_of(body: dict) -> list[tuple[str, str, int | None]]:
    suggestion = body["transfer_suggestion"]
    return [
        (suggestion["arrival_time"], change["to_stop_id"], change["estimated_transfer_seconds"])
        for change in suggestion["transfers"]
    ]


def test_estimated_changes_come_only_when_asked_for(tmp_path: Path) -> None:
    gtfs = _write_estimate_snapshot(
        tmp_path / "snapshot",
        FIRST_RIDE,
        ("R2", "S6 08:20, S4 08:30"),
        ("R2", "S3 08:40, S4 08:50"),
    )
    app = create_planner_app(gtfs, gtfs.parent / "manifest.json")

    def answer(request: dict[str, object]) -> dict:
        response = _post(app, "/api/planner/journeys", json=request)
        assert response.status_code == 200
        return response.json()

    plain = answer(ESTIMATE_REQUEST)

    assert _changes_of(plain) == [("08:50:00", "S3", None)]
    # The second time the kept searches answer: each kind of request has its own.
    for _ in range(2):
        assert answer({**ESTIMATE_REQUEST, "estimated_transfers": False}) == plain
        asked = answer(ESTIMATES_ASKED)
        assert _changes_of(asked) == [("08:30:00", "S6", 240)]
    # Nothing of the estimate takes the place of an official value.
    [change] = asked["transfer_suggestion"]["transfers"]
    assert change["transfer_type"] is None
    assert change["min_transfer_time_seconds"] is None
    assert change["pathway_traversal_seconds"] is None


def test_the_first_request_by_platform_already_has_the_estimates(tmp_path: Path) -> None:
    gtfs = _write_estimate_snapshot(
        tmp_path / "snapshot", FIRST_RIDE, ("R2", "S6 08:20, S4 08:30")
    )
    app = create_planner_app(gtfs, gtfs.parent / "manifest.json")

    body = _post(app, "/api/planner/journeys", json=ESTIMATES_ASKED).json()

    assert _changes_of(body) == [("08:30:00", "S6", 240)]


def test_a_new_timetable_has_estimates_of_its_own(tmp_path: Path) -> None:
    gtfs = _write_estimate_snapshot(
        tmp_path / "snapshot", FIRST_RIDE, ("R2", "S6 08:30, S4 08:40")
    )
    manifest_path = gtfs.parent / "manifest.json"
    app = create_planner_app(gtfs, manifest_path)
    first = _post(app, "/api/planner/journeys", json=ESTIMATES_ASKED).json()

    stops_path = gtfs / "stops.txt"
    stops_path.write_text(
        stops_path.read_text(encoding="utf-8").replace("52.5009", "52.5025"), encoding="utf-8"
    )
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    manifest["archive_sha256"] = "b" * 64
    manifest_path.write_text(json.dumps(manifest), encoding="utf-8")
    second = _post(app, "/api/planner/journeys", json=ESTIMATES_ASKED).json()

    assert _changes_of(first) == [("08:40:00", "S6", 240)]
    assert _changes_of(second) == [("08:40:00", "S6", 420)]


@pytest.mark.parametrize(
    ("next_trips", "official", "from_stop_id", "is_estimated"),
    [
        # The next one leaves from another platform, which only an estimate reaches...
        ([("R2", "S6 08:35, S4 08:45")], ("S3,S3,2,300",), "S6", True),
        # ...or needs an estimated change later on...
        (
            [("R3", "S3 08:35, S7 08:40"), ("R2", "S8 08:50, S4 09:00")],
            ("S3,S3,2,300",),
            "S3",
            True,
        ),
        # ...or the timetable has the way to that platform...
        ([("R2", "S6 08:35, S4 08:45")], ("S3,S3,2,300", "S3,S6,2,240"), "S6", False),
        # ...or it leaves from the same one, where changing lines has an estimate too.
        ([("R2", "S3 08:35, S4 08:45")], (), "S3", False),
    ],
)
def test_the_way_on_after_a_missed_connection_says_if_it_has_an_estimated_change(
    tmp_path: Path,
    next_trips: list[tuple[str, str]],
    official: tuple[str, ...],
    from_stop_id: str,
    is_estimated: bool,
) -> None:
    gtfs = _write_estimate_snapshot(
        tmp_path / "snapshot",
        FIRST_RIDE,
        ("R2", "S3 08:20, S4 08:30"),
        *next_trips,
        official=official,
    )
    app = create_planner_app(gtfs, gtfs.parent / "manifest.json")

    body = _post(
        app, "/api/planner/journeys", json={**ESTIMATES_ASKED, "include_alternatives": True}
    ).json()

    after = body["transfer_suggestion"]["transfers"][0]["if_missed"]
    assert (after["from_stop_id"], after["has_estimated_transfer"]) == (from_stop_id, is_estimated)


def _change_times(body: dict) -> list[tuple[str, str]]:
    return [
        (suggestion["departure_time"][:5], suggestion["arrival_time"][:5])
        for suggestion in [body["transfer_suggestion"], *body["later_transfer_suggestions"]]
    ]


def test_without_a_direct_journey_the_next_four_with_a_change_are_given(
    tmp_path: Path,
) -> None:
    gtfs = _write_change_snapshot(
        tmp_path / "snapshot",
        ["08:00", "08:05", "08:20", "08:40", "09:00", "09:20"],
        ["08:20", "08:35", "08:55", "09:15", "09:35"],
    )
    app = create_planner_app(gtfs, gtfs.parent / "manifest.json")

    response = _post(app, "/api/planner/journeys", json={**JOURNEY_REQUEST, "origin_stop_id": "S5"})

    assert response.status_code == 200
    body = response.json()
    assert body["direct_journeys"] == []
    # 08:00 is left out: it only waits longer for the same connection as 08:05.
    assert _change_times(body) == [
        ("08:05", "08:30"),
        ("08:20", "08:45"),
        ("08:40", "09:05"),
        ("09:00", "09:25"),
    ]
    assert all(len(later["legs"]) == 2 for later in body["later_transfer_suggestions"])


WITH_ALTERNATIVES = {**JOURNEY_REQUEST, "origin_stop_id": "S5", "include_alternatives": True}


def test_alternatives_only_come_when_asked_for_and_reuse_the_search(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    app = create_planner_app(GTFS_DIRECTORY, MANIFEST_PATH)
    searches = 0
    search = LocalGtfsSchedulePlanner.find_next_journeys_between

    def counted(self: LocalGtfsSchedulePlanner, **request: object) -> object:
        nonlocal searches
        searches += 1
        return search(self, **request)

    monkeypatch.setattr(LocalGtfsSchedulePlanner, "find_next_journeys_between", counted)
    plain_request = {**WITH_ALTERNATIVES, "include_alternatives": False}
    plain = _post(app, "/api/planner/journeys", json=plain_request).json()
    full = _post(app, "/api/planner/journeys", json=WITH_ALTERNATIVES).json()

    assert searches == 1
    assert "other_ways" not in plain
    assert "if_missed" not in plain["transfer_suggestion"]["transfers"][0]
    # The fixture has no later connection and no other line.
    assert full.pop("other_ways") == []
    assert full["transfer_suggestion"]["transfers"][0].pop("if_missed") is None
    assert full == plain

    _post(app, "/api/planner/journeys", json={**plain_request, "departure_after": "08:05:00"})
    assert searches == 2


def test_a_change_says_what_comes_next_if_its_connection_is_missed(tmp_path: Path) -> None:
    gtfs = _write_change_snapshot(tmp_path / "snapshot", ["08:05"], ["08:20", "08:35"])
    app = create_planner_app(gtfs, gtfs.parent / "manifest.json")

    response = _post(app, "/api/planner/journeys", json=WITH_ALTERNATIVES)

    suggestion = response.json()["transfer_suggestion"]
    second_leg = suggestion["legs"][1]
    assert second_leg["departure_time"] == "08:20:00"
    assert suggestion["transfers"][0]["if_missed"] == {
        "service_date": "2026-11-03",
        "departure_time": "08:35:00",
        "arrival_time": "08:45:00",
        "from_stop_id": "S3",
        "from_stop_name": "Transfer Platform",
        "from_platform_code": second_leg["from_platform_code"],
        "lines": [
            {
                key: second_leg[key]
                for key in ("route_short_name", "route_mode", "route_color")
            }
        ],
        "has_estimated_transfer": False,
    }


@pytest.mark.parametrize(
    ("second_legs", "service_date", "departure_time"),
    [
        # The next one runs past midnight on the same service day...
        (["23:50", "24:20"], "2026-11-03", "24:20:00"),
        # ...or early on the next service day.
        (["23:50", "00:10"], "2026-11-04", "00:10:00"),
    ],
)
def test_after_a_connection_missed_near_midnight_both_service_days_count(
    tmp_path: Path, second_legs: list[str], service_date: str, departure_time: str
) -> None:
    gtfs = _write_change_snapshot(tmp_path / "snapshot", ["23:30"], second_legs)
    app = create_planner_app(gtfs, gtfs.parent / "manifest.json")

    response = _post(
        app,
        "/api/planner/journeys",
        json={**WITH_ALTERNATIVES, "departure_after": "23:00:00"},
    )

    after = response.json()["transfer_suggestion"]["transfers"][0]["if_missed"]
    assert (after["service_date"], after["departure_time"]) == (service_date, departure_time)


def test_at_night_the_changes_go_on_with_the_next_service_day(tmp_path: Path) -> None:
    gtfs = _write_change_snapshot(
        tmp_path / "snapshot", ["23:55", "03:30"], ["24:10", "03:45"]
    )
    app = create_planner_app(gtfs, gtfs.parent / "manifest.json")

    response = _post(
        app,
        "/api/planner/journeys",
        json={**WITH_ALTERNATIVES, "departure_after": "23:50:00"},
    )

    body = response.json()
    tonight = body["transfer_suggestion"]
    [tomorrow] = body["later_transfer_suggestions"]
    assert [
        (suggestion["service_date"], suggestion["departure_time"], suggestion["arrival_time"])
        for suggestion in (tonight, tomorrow)
    ] == [("2026-11-03", "23:55:00", "24:20:00"), ("2026-11-04", "03:30:00", "03:55:00")]
    after = tonight["transfers"][0]["if_missed"]
    assert (after["service_date"], after["departure_time"]) == ("2026-11-04", "03:45:00")


def test_other_ways_are_the_ones_by_other_lines(monkeypatch: pytest.MonkeyPatch) -> None:
    app = create_planner_app(GTFS_DIRECTORY, MANIFEST_PATH)

    def ways(
        self: LocalGtfsSchedulePlanner, *, best: ScheduledJourney, **_: object
    ) -> tuple[ScheduledJourney, ...]:
        first, second = best.legs
        by_bus = replace(best, legs=(replace(first, route_short_name="M19"), second))
        direct = replace(best, legs=(replace(first, route_short_name="M85"),), transfers=())
        # The same lines as the best one, a direct one, and another way found twice.
        return (best, direct, by_bus, by_bus)

    monkeypatch.setattr(LocalGtfsSchedulePlanner, "find_other_ways_between", ways)
    [way] = _post(app, "/api/planner/journeys", json=WITH_ALTERNATIVES).json()["other_ways"]

    assert way["legs"][0]["route_short_name"] == "M19"
    assert len(way["legs"]) == 2
    assert "if_missed" in way["transfers"][0]


def test_arriving_gives_the_latest_departure_and_the_ones_before_it(tmp_path: Path) -> None:
    gtfs = _write_change_snapshot(
        tmp_path / "snapshot",
        ["08:00", "08:05", "08:20", "08:40", "09:00", "09:20"],
        ["08:20", "08:35", "08:55", "09:15", "09:35"],
    )
    app = create_planner_app(gtfs, gtfs.parent / "manifest.json")

    response = _post(app, "/api/planner/journeys", json=ARRIVAL_REQUEST)

    assert response.status_code == 200
    body = response.json()
    assert body["direct_journeys"] == []
    # 09:00 arrives at the wanted minute itself.
    assert _change_times(body) == [
        ("09:00", "09:25"),
        ("08:40", "09:05"),
        ("08:20", "08:45"),
        ("08:05", "08:30"),
    ]


def test_direct_arrivals_have_the_latest_departure_first() -> None:
    app = create_planner_app(GTFS_DIRECTORY, MANIFEST_PATH)
    departing = _post(app, "/api/planner/journeys", json=JOURNEY_REQUEST).json()["direct_journeys"]
    request = {key: value for key, value in JOURNEY_REQUEST.items() if key != "departure_after"}
    last = departing[-1]

    body = _post(
        app, "/api/planner/journeys", json={**request, "arrival_by": last["arrival_time"]}
    ).json()

    times = [journey["departure_time"] for journey in body["direct_journeys"]]
    assert len(times) > 1
    assert body["direct_journeys"][0] == last
    assert times == sorted(times, reverse=True)
    assert body["later_transfer_suggestions"] == []


def test_the_alternatives_of_an_arrival_reuse_its_search(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    gtfs = _write_change_snapshot(tmp_path / "snapshot", ["08:05"], ["08:20", "08:35"])
    app = create_planner_app(gtfs, gtfs.parent / "manifest.json")
    searches = 0
    search = LocalGtfsSchedulePlanner.find_latest_journeys_between

    def counted(self: LocalGtfsSchedulePlanner, **request: object) -> object:
        nonlocal searches
        searches += 1
        return search(self, **request)

    monkeypatch.setattr(LocalGtfsSchedulePlanner, "find_latest_journeys_between", counted)
    request = {**ARRIVAL_REQUEST, "arrival_by": "08:30:00"}
    plain = _post(app, "/api/planner/journeys", json=request).json()
    asked = searches
    full = _post(
        app, "/api/planner/journeys", json={**request, "include_alternatives": True}
    ).json()

    assert asked > 0
    assert searches == asked
    assert full.pop("other_ways") == []
    # After a missed connection the arrival may be later than the wanted time.
    after = full["transfer_suggestion"]["transfers"][0].pop("if_missed")
    assert (after["departure_time"], after["arrival_time"]) == ("08:35:00", "08:45:00")
    assert full == plain

    # Another arrival is another search, and so is the same time asked as a departure.
    _post(app, "/api/planner/journeys", json={**request, "arrival_by": "08:31:00"})
    assert searches > asked
    departure = {**request, "departure_after": request["arrival_by"]}
    del departure["arrival_by"]
    departing = _post(app, "/api/planner/journeys", json=departure).json()
    assert plain["transfer_suggestion"]["departure_time"] == "08:05:00"
    assert departing["transfer_suggestion"] is None


@pytest.mark.parametrize("field", ["fewer_changes", "without_bus", "estimated_transfers"])
@pytest.mark.parametrize("value", ["true", 1, None])
def test_journey_request_takes_the_options_only_as_booleans(field: str, value: object) -> None:
    app = create_planner_app(GTFS_DIRECTORY, MANIFEST_PATH)

    response = _post(app, "/api/planner/journeys", json={**JOURNEY_REQUEST, field: value})

    assert response.status_code == 422
    assert response.json()["error"]["code"] == "invalid_request"


@pytest.mark.parametrize("request_body", [JOURNEY_REQUEST, WITH_ALTERNATIVES, ARRIVAL_REQUEST])
def test_both_options_off_give_the_answer_of_a_request_without_them(
    request_body: dict[str, object],
) -> None:
    app = create_planner_app(GTFS_DIRECTORY, MANIFEST_PATH)
    options_off = {**request_body, "fewer_changes": False, "without_bus": False}

    plain = _post(app, "/api/planner/journeys", json=request_body)
    off = _post(app, "/api/planner/journeys", json=options_off)

    assert plain.status_code == off.status_code == 200
    assert off.json() == plain.json()


def test_each_option_has_a_search_of_its_own(tmp_path: Path) -> None:
    gtfs = _write_change_snapshot(tmp_path / "snapshot", ["08:05"], ["08:20", "08:35"])
    # A direct bus, slower by 20 minutes than the change between R1 and R2.
    (gtfs / "routes.txt").write_text(
        "route_id,route_short_name,route_type\nR1,U1,400\nR2,U2,400\nR3,100,700\n",
        encoding="utf-8",
    )
    trips = (gtfs / "trips.txt").read_text(encoding="utf-8").splitlines()
    slow = next(row for row in trips if "transfer-first-0" in row).split(",")
    columns = trips[0].split(",")
    slow[columns.index("trip_id")] = "slow"
    slow[columns.index("route_id")] = "R3"
    with (gtfs / "trips.txt").open("a", encoding="utf-8") as stream:
        stream.write(",".join(slow) + "\n")
    with (gtfs / "stop_times.txt").open("a", encoding="utf-8") as stream:
        stream.write("slow,S5,1,08:06:00,08:06:00,0,0\nslow,S4,2,08:50:00,08:50:00,0,0\n")
    app = create_planner_app(gtfs, gtfs.parent / "manifest.json")

    def answer(**options: bool) -> tuple[list[str], bool]:
        body = _post(app, "/api/planner/journeys", json={**WITH_ALTERNATIVES, **options}).json()
        return (
            [journey["trip_id"] for journey in body["direct_journeys"]],
            body["transfer_suggestion"] is not None,
        )

    # The second time the kept searches answer.
    for _ in range(2):
        assert answer() == (["slow"], True)
        assert answer(fewer_changes=True) == (["slow"], False)
        assert answer(without_bus=True) == ([], True)
        assert answer(fewer_changes=True, without_bus=True) == ([], True)


def test_next_to_direct_journeys_no_later_changes_are_given() -> None:
    app = create_planner_app(GTFS_DIRECTORY, MANIFEST_PATH)

    response = _post(app, "/api/planner/journeys", json=JOURNEY_REQUEST)

    assert response.json()["direct_journeys"] != []
    assert response.json()["later_transfer_suggestions"] == []


def test_journey_route_preserves_times_above_twenty_four_hours() -> None:
    app = create_planner_app(GTFS_DIRECTORY, MANIFEST_PATH)
    request = {**JOURNEY_REQUEST, "departure_after": "24:00:00"}

    response = _post(app, "/api/planner/journeys", json=request)

    assert response.status_code == 200
    assert [journey["departure_time"] for journey in response.json()["direct_journeys"]] == [
        "25:10:00"
    ]
    assert response.json()["direct_journeys"][0]["arrival_time"] == "25:40:00"
    assert response.json()["transfer_suggestion"] is None


def test_valid_in_coverage_date_with_no_service_is_success_with_empty_results() -> None:
    app = create_planner_app(GTFS_DIRECTORY, MANIFEST_PATH)
    request = {
        **JOURNEY_REQUEST,
        "origin_stop_id": "S1",
        "destination_stop_id": "S3",
    }

    response = _post(app, "/api/planner/journeys", json=request)

    assert response.status_code == 200
    assert response.json()["direct_journeys"] == []
    assert response.json()["transfer_suggestion"] is None


def test_frequency_service_returns_the_explicit_unsupported_error(
    tmp_path: Path,
) -> None:
    fixture = tmp_path / "snapshot"
    shutil.copytree(GTFS_DIRECTORY.parent, fixture)
    (fixture / "GTFS" / "frequencies.txt").write_text(
        "trip_id,start_time,end_time,headway_secs,exact_times\n"
        "direct-early,08:00:00,09:00:00,600,0\n",
        encoding="utf-8",
    )
    app = create_planner_app(fixture / "GTFS", fixture / "manifest.json")

    response = _post(app, "/api/planner/journeys", json=JOURNEY_REQUEST)

    assert response.status_code == 422
    assert response.json() == {
        "error": {
            "code": "unsupported_frequency_service",
            "message": "GTFS service type not supported",
        }
    }


def test_journey_route_maps_corrupt_gtfs_data_to_safe_503(tmp_path: Path) -> None:
    fixture = tmp_path / "snapshot"
    shutil.copytree(GTFS_DIRECTORY.parent, fixture)
    (fixture / "GTFS" / "stop_times.txt").write_text(
        "trip_id,stop_id\nunknown-column-value,S1\n",
        encoding="utf-8",
    )
    app = create_planner_app(fixture / "GTFS", fixture / "manifest.json")

    response = _post(app, "/api/planner/journeys", json=JOURNEY_REQUEST)

    assert response.status_code == 503
    assert response.json() == {
        "error": {
            "code": "snapshot_unavailable",
            "message": "Static GTFS snapshot is unavailable",
        }
    }
    assert str(fixture) not in response.text
    assert "unknown-column-value" not in response.text


@pytest.mark.parametrize("calendar_state", ["missing", "empty"])
def test_journey_route_requires_nonempty_calendar_feed(
    tmp_path: Path,
    calendar_state: str,
) -> None:
    fixture = tmp_path / "snapshot"
    shutil.copytree(GTFS_DIRECTORY.parent, fixture)
    calendar_path = fixture / "GTFS" / "calendar.txt"
    if calendar_state == "missing":
        calendar_path.unlink()
    else:
        calendar_path.write_text(
            "service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date\n",
            encoding="utf-8",
        )
    app = create_planner_app(fixture / "GTFS", fixture / "manifest.json")

    response = _post(app, "/api/planner/journeys", json=JOURNEY_REQUEST)

    assert response.status_code == 503
    assert response.json() == {
        "error": {
            "code": "snapshot_unavailable",
            "message": "Static GTFS snapshot is unavailable",
        }
    }


def test_planning_requests_and_results_are_not_written_to_application_logs(
    caplog: pytest.LogCaptureFixture,
) -> None:
    caplog.set_level(logging.DEBUG)
    app = create_planner_app(GTFS_DIRECTORY, MANIFEST_PATH)

    search_response = _post(
        app,
        "/api/planner/stops/search",
        json={"query": "Alpha"},
    )
    journey_response = _post(
        app,
        "/api/planner/journeys",
        json=JOURNEY_REQUEST,
    )

    assert search_response.status_code == journey_response.status_code == 200
    for private_value in ("Alpha", "S1", "S4", "direct-early", "08:10:00"):
        assert private_value not in caplog.text


def test_planner_api_reloads_catalog_when_snapshot_hash_changes(tmp_path: Path) -> None:
    import json

    fixture = tmp_path / "snapshot"
    shutil.copytree(GTFS_DIRECTORY.parent, fixture)
    manifest_path = fixture / "manifest.json"
    stops_path = fixture / "GTFS" / "stops.txt"
    app = create_planner_app(fixture / "GTFS", manifest_path)

    initial = _post(app, "/api/planner/stops/search", json={"query": "Alpha"})
    assert initial.status_code == 200
    assert len(initial.json()["matches"]) == 2

    stops_text = stops_path.read_text(encoding="utf-8").replace(
        "Alpha Platform", "Renamed Platform"
    )
    stops_path.write_text(stops_text, encoding="utf-8")
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    manifest["archive_sha256"] = "b" * 64
    manifest_path.write_text(json.dumps(manifest), encoding="utf-8")

    refreshed = _post(app, "/api/planner/stops/search", json={"query": "Renamed"})
    assert refreshed.status_code == 200
    assert refreshed.json()["snapshot"]["schedule_hash"] == "b" * 64
    assert len(refreshed.json()["matches"]) == 2



EXISTING_DIRECT_JOURNEY_FIELDS = {
    "trip_id": "direct-early",
    "route_id": "R1",
    "route_short_name": "U1",
    "trip_headsign": "Destination",
    "direction_id": 0,
    "service_date": "2026-11-03",
    "origin_stop_id": "S1",
    "origin_stop_name": "Alpha Platform",
    "origin_platform_code": "2",
    "destination_stop_id": "S4",
    "destination_stop_name": "Destination Platform",
    "destination_platform_code": "1",
    "departure_time": "08:10:00",
    "arrival_time": "08:30:00",
    "duration_seconds": 1200,
    "operation_confirmed": False,
}


def test_existing_stop_id_requests_unchanged() -> None:
    app = create_planner_app(GTFS_DIRECTORY, MANIFEST_PATH)

    response = _post(app, "/api/planner/journeys", json=JOURNEY_REQUEST)

    assert response.status_code == 200
    body = response.json()
    assert set(body) == {
        "snapshot",
        "operation_confirmed",
        "operation_message",
        "direct_journeys",
        "transfer_suggestion",
        "later_transfer_suggestions",
    }
    first = body["direct_journeys"][0]
    assert {key: first[key] for key in EXISTING_DIRECT_JOURNEY_FIELDS} == (
        EXISTING_DIRECT_JOURNEY_FIELDS
    )
    assert set(first) - set(EXISTING_DIRECT_JOURNEY_FIELDS) == {
        "agency_id",
        "route_mode",
        "route_color",
        "path_stops",
        "shape",
    }


def test_stations_endpoint_groups_by_area_and_reports_snapshot(tmp_path: Path) -> None:
    gtfs = _write_station_snapshot(tmp_path / "snapshot")
    app = create_planner_app(gtfs, gtfs.parent / "manifest.json")

    response = _get(app, "/api/planner/stations")

    assert response.status_code == 200
    assert response.json() == {
        "snapshot": {
            "schedule_hash": "a" * 64,
            "downloaded_at": "2026-10-18T18:07:48Z",
            "calendar_min_date": "2026-10-15",
            "calendar_max_date": "2026-12-12",
        },
        "stations": [
            {
                "station_id": ALEXANDERPLATZ,
                "name": "S+U Alexanderplatz Bhf (Berlin)",
                "child_stop_ids": [f"{ALEXANDERPLATZ}:2:52", f"{ALEXANDERPLATZ}::2"],
                "lines": [
                    {"short_name": "U2", "mode": "u_bahn", "color": "#DA421E"},
                    {"short_name": "M48", "mode": "bus", "color": None},
                ],
            },
            {
                "station_id": NOLLENDORFPLATZ,
                "name": "S+U Nollendorfplatz (Berlin)",
                "child_stop_ids": [f"{NOLLENDORFPLATZ}::1", f"{NOLLENDORFPLATZ}::2"],
                "lines": [
                    {"short_name": "U2", "mode": "u_bahn", "color": "#DA421E"},
                    {"short_name": "M48", "mode": "bus", "color": None},
                ],
            },
            {
                "station_id": MOHRENSTRASSE,
                "name": "U Mohrenstr. (Berlin)",
                "child_stop_ids": [f"{MOHRENSTRASSE}::1"],
                "lines": [
                    {"short_name": "U2", "mode": "u_bahn", "color": "#DA421E"},
                ],
            },
        ],
    }


def _add_tram_area(gtfs: Path) -> str:
    """Split a tram stop with a line of its own off Alexanderplatz; returns its area."""
    tram_area = "de:11000:900100005"
    # The tram stop of Alexanderplatz, some 100 m away and without the U2.
    _append_row(
        gtfs / "stops.txt",
        stop_id=f"{tram_area}::1",
        stop_name="U Alexanderplatz (Berlin) [Tram]",
        location_type="0",
        stop_lat="52.5225",
        stop_lon="13.4113",
    )
    _append_row(
        gtfs / "trips.txt",
        route_id="M48R", service_id="WEEKDAY", trip_id="m48-b", direction_id="0",
    )
    for sequence, (stop_id, at) in enumerate(
        [(f"{tram_area}::1", "09:00:00"), (f"{MOHRENSTRASSE}::1", "09:10:00")], start=1
    ):
        _append_row(
            gtfs / "stop_times.txt",
            trip_id="m48-b", stop_id=stop_id, stop_sequence=str(sequence),
            arrival_time=at, departure_time=at,
        )
    return tram_area


def test_split_station_is_listed_once_and_answers_to_each_of_its_ids(
    tmp_path: Path,
) -> None:
    gtfs = _write_station_snapshot(tmp_path / "snapshot")
    tram_area = _add_tram_area(gtfs)
    app = create_planner_app(gtfs, gtfs.parent / "manifest.json")

    listed = {
        station["station_id"]: station
        for station in _get(app, "/api/planner/stations").json()["stations"]
    }
    answers = [
        _post(
            app,
            "/api/planner/journeys",
            json={**STATION_JOURNEY_REQUEST, "destination_station_id": station_id},
        )
        for station_id in (ALEXANDERPLATZ, tram_area)
    ]

    assert set(listed) == {ALEXANDERPLATZ, NOLLENDORFPLATZ, MOHRENSTRASSE}
    assert f"{tram_area}::1" in listed[ALEXANDERPLATZ]["child_stop_ids"]
    assert listed[ALEXANDERPLATZ]["other_station_ids"] == [tram_area]
    assert listed[ALEXANDERPLATZ]["other_names"] == ["U Alexanderplatz (Berlin) [Tram]"]
    assert [answer.status_code for answer in answers] == [200, 200]
    assert answers[0].json()["direct_journeys"]
    assert answers[0].json() == answers[1].json()


def test_stations_response_is_gzipped_when_requested(tmp_path: Path) -> None:
    gtfs = _write_station_snapshot(tmp_path / "snapshot", extra_bus_stops=40)
    app = create_planner_app(gtfs, gtfs.parent / "manifest.json")

    response = _get(
        app,
        "/api/planner/stations",
        headers={"Accept-Encoding": "gzip"},
    )

    assert response.status_code == 200
    assert response.headers["content-encoding"] == "gzip"
    assert len(response.json()["stations"]) == 43


@pytest.mark.parametrize("manifest_text", [None, "{broken"])
def test_stations_maps_missing_or_corrupt_snapshot_to_safe_503(
    tmp_path: Path,
    manifest_text: str | None,
) -> None:
    gtfs_directory = tmp_path / "GTFS"
    gtfs_directory.mkdir()
    manifest_path = tmp_path / "manifest.json"
    if manifest_text is not None:
        manifest_path.write_text(manifest_text, encoding="utf-8")
    app = create_planner_app(gtfs_directory, manifest_path)

    response = _get(app, "/api/planner/stations")

    assert response.status_code == 503
    assert response.json()["error"]["code"] == "snapshot_unavailable"
    assert str(tmp_path) not in response.text


def test_stations_and_station_journeys_share_one_directory_per_snapshot(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from bvg_radar.planning import api

    gtfs = _write_station_snapshot(tmp_path / "snapshot")
    manifest_path = gtfs.parent / "manifest.json"
    builds: list[object] = []
    real_build = api.build_station_directory

    def counting_build(*args: object, **kwargs: object) -> object:
        directory = real_build(*args, **kwargs)
        builds.append(directory)
        return directory

    monkeypatch.setattr(api, "build_station_directory", counting_build)
    app = create_planner_app(gtfs, manifest_path)

    assert _get(app, "/api/planner/stations").status_code == 200
    assert _post(app, "/api/planner/journeys", json=STATION_JOURNEY_REQUEST).status_code == 200
    assert _get(app, "/api/planner/stations").status_code == 200
    assert len(builds) == 1

    stops_path = gtfs / "stops.txt"
    stops_path.write_text(
        stops_path.read_text(encoding="utf-8").replace("U Mohrenstr.", "U Renamed"),
        encoding="utf-8",
    )
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    manifest["archive_sha256"] = "b" * 64
    manifest_path.write_text(json.dumps(manifest), encoding="utf-8")

    refreshed = _get(app, "/api/planner/stations")

    assert refreshed.status_code == 200
    assert refreshed.json()["snapshot"]["schedule_hash"] == "b" * 64
    assert "U Renamed (Berlin)" in {station["name"] for station in refreshed.json()["stations"]}
    assert len(builds) == 2


def test_journeys_by_station_returns_platform_codes_and_path_stops(tmp_path: Path) -> None:
    gtfs = _write_station_snapshot(tmp_path / "snapshot")
    app = create_planner_app(gtfs, gtfs.parent / "manifest.json")

    response = _post(app, "/api/planner/journeys", json=STATION_JOURNEY_REQUEST)

    assert response.status_code == 200
    body = response.json()
    assert body["operation_confirmed"] is False
    assert [journey["trip_id"] for journey in body["direct_journeys"]] == ["u2-a", "u2-b"]
    first = body["direct_journeys"][0]
    assert first["origin_stop_id"] == f"{NOLLENDORFPLATZ}::2"
    assert first["destination_stop_id"] == f"{ALEXANDERPLATZ}::2"
    assert first["origin_platform_code"] == "2"
    assert first["destination_platform_code"] == "2"
    assert first["route_mode"] == "u_bahn"
    assert first["route_color"] == "#DA421E"
    assert first["operation_confirmed"] is False
    assert first["path_stops"][0]["stop_id"] == first["origin_stop_id"]
    assert first["path_stops"][-1]["stop_id"] == first["destination_stop_id"]
    assert first["path_stops"][1] == {
        "stop_id": f"{MOHRENSTRASSE}::1",
        "stop_name": "U Mohrenstr. (Berlin)",
        "lat": 52.5118,
        "lon": 13.3842,
        "arrival_time": "08:16:00",
        "departure_time": "08:16:00",
    }
    # The earliest journey is the direct U2 trip, so there is no transfer suggestion.
    assert body["transfer_suggestion"] is None


def _set_column(path: Path, key: str, column: str, values: dict[str, str]) -> None:
    with path.open(encoding="utf-8", newline="") as stream:
        rows = list(csv.DictReader(stream))
    for row in rows:
        row[column] = values.get(row[key], row.get(column, ""))
    _write_rows(path, list(rows[0]), rows)


def _write_shapes(gtfs: Path, shapes: dict[str, list[tuple[float, float]]]) -> None:
    _write_rows(
        gtfs / "shapes.txt",
        ["shape_id", "shape_pt_lat", "shape_pt_lon", "shape_pt_sequence"],
        [
            {
                "shape_id": shape_id,
                "shape_pt_lat": str(lat),
                "shape_pt_lon": str(lon),
                "shape_pt_sequence": str(sequence),
            }
            for shape_id, points in shapes.items()
            for sequence, (lat, lon) in enumerate(points)
        ],
    )


def _assert_shape_joins_the_stops(ride: dict) -> None:
    for (lon, lat), stop in (
        (ride["shape"][0], ride["path_stops"][0]),
        (ride["shape"][-1], ride["path_stops"][-1]),
    ):
        north = (lat - stop["lat"]) * 111_195
        east = (lon - stop["lon"]) * 111_195 * math.cos(math.radians(lat))
        assert math.hypot(north, east) <= 150


def test_a_direct_journey_has_the_track_of_its_ride(tmp_path: Path) -> None:
    gtfs = _write_station_snapshot(tmp_path / "snapshot")
    _set_column(gtfs / "trips.txt", "trip_id", "shape_id", {"u2-a": "u2", "u2-b": "u2"})
    # The track starts before the first stop and turns between the second and the last.
    _write_shapes(
        gtfs,
        {
            "u2": [
                (52.4950, 13.3400),
                (52.49921234, 13.35351234),
                (52.5118, 13.3842),
                (52.5118, 13.4113),
                (52.5215, 13.4113),
            ]
        },
    )
    app = create_planner_app(gtfs, gtfs.parent / "manifest.json")

    with_shapes = _post(app, "/api/planner/journeys", json=STATION_JOURNEY_REQUEST)
    (gtfs / "shapes.txt").unlink()
    app = create_planner_app(gtfs, gtfs.parent / "manifest.json")
    without_shapes = _post(app, "/api/planner/journeys", json=STATION_JOURNEY_REQUEST)

    assert with_shapes.status_code == without_shapes.status_code == 200
    body = with_shapes.json()
    plain = without_shapes.json()
    assert len(body["direct_journeys"]) == 2
    for journey in body["direct_journeys"]:
        assert journey["shape"][1:] == [
            [13.3842, 52.5118],
            [13.4113, 52.5118],
            [13.4113, 52.5215],
        ]
        assert all(round(value, 5) == value for point in journey["shape"] for value in point)
        _assert_shape_joins_the_stops(journey)
    assert [journey["shape"] for journey in plain["direct_journeys"]] == [None, None]
    for journey in (*body["direct_journeys"], *plain["direct_journeys"]):
        del journey["shape"]
    assert body == plain


def test_each_leg_has_the_track_of_its_ride(tmp_path: Path) -> None:
    fixture = tmp_path / "snapshot"
    shutil.copytree(GTFS_DIRECTORY.parent, fixture)
    gtfs = fixture / "GTFS"
    _set_column(gtfs / "stops.txt", "stop_id", "stop_lat", {"S5": "52.5", "S3": "52.5", "S4": "52.52"})
    _set_column(gtfs / "stops.txt", "stop_id", "stop_lon", {"S5": "13.4", "S3": "13.42", "S4": "13.44"})
    _set_column(
        gtfs / "trips.txt",
        "trip_id",
        "shape_id",
        {"transfer-first": "first", "transfer-second": "second"},
    )
    _write_shapes(
        gtfs,
        {
            "first": [(52.5, 13.4), (52.51, 13.41), (52.5, 13.42)],
            "second": [(52.5, 13.42), (52.5, 13.44), (52.52, 13.44)],
        },
    )
    app = create_planner_app(gtfs, fixture / "manifest.json")

    response = _post(
        app, "/api/planner/journeys", json={**JOURNEY_REQUEST, "origin_stop_id": "S5"}
    )

    assert response.status_code == 200
    legs = response.json()["transfer_suggestion"]["legs"]
    assert [leg["shape"] for leg in legs] == [
        [[13.4, 52.5], [13.41, 52.51], [13.42, 52.5]],
        [[13.42, 52.5], [13.44, 52.5], [13.44, 52.52]],
    ]
    for leg in legs:
        _assert_shape_joins_the_stops(leg)


def test_journeys_name_the_agency_and_direction(tmp_path: Path) -> None:
    gtfs = _write_station_snapshot(tmp_path / "snapshot")
    app = create_planner_app(gtfs, gtfs.parent / "manifest.json")

    response = _post(app, "/api/planner/journeys", json=STATION_JOURNEY_REQUEST)

    assert response.status_code == 200
    first = response.json()["direct_journeys"][0]
    assert first["agency_id"] == "796"
    assert first["direction_id"] == 0


def test_transfer_legs_name_their_agencies(tmp_path: Path) -> None:
    fixture = tmp_path / "snapshot"
    shutil.copytree(GTFS_DIRECTORY.parent, fixture)
    routes_path = fixture / "GTFS" / "routes.txt"
    with routes_path.open(encoding="utf-8", newline="") as stream:
        rows = list(csv.DictReader(stream))
    agencies = {"R1": "796", "R2": "1"}
    for row in rows:
        row["agency_id"] = agencies.get(row["route_id"], "")
    _write_rows(routes_path, list(rows[0]), rows)
    app = create_planner_app(fixture / "GTFS", fixture / "manifest.json")

    response = _post(
        app, "/api/planner/journeys", json={**JOURNEY_REQUEST, "origin_stop_id": "S5"}
    )

    assert response.status_code == 200
    legs = response.json()["transfer_suggestion"]["legs"]
    assert [(leg["route_id"], leg["agency_id"]) for leg in legs] == [
        ("R1", "796"),
        ("R2", "1"),
    ]


def test_journeys_accept_a_stop_on_one_side_and_a_station_on_the_other(
    tmp_path: Path,
) -> None:
    gtfs = _write_station_snapshot(tmp_path / "snapshot")
    app = create_planner_app(gtfs, gtfs.parent / "manifest.json")
    request = {
        "origin_stop_id": f"{NOLLENDORFPLATZ}::2",
        "destination_station_id": ALEXANDERPLATZ,
        "service_date": "2026-11-03",
        "departure_after": "08:12:00",
    }

    response = _post(app, "/api/planner/journeys", json=request)

    assert response.status_code == 200
    assert [journey["trip_id"] for journey in response.json()["direct_journeys"]] == ["u2-b"]


@pytest.mark.parametrize(
    "overrides",
    [
        {"destination_station_id": NOLLENDORFPLATZ},
        {
            "origin_station_id": None,
            "origin_stop_id": f"{NOLLENDORFPLATZ}::2",
            "destination_station_id": NOLLENDORFPLATZ,
        },
        {
            "origin_station_id": None,
            "origin_stop_id": f"{NOLLENDORFPLATZ}::2",
            "destination_station_id": None,
            "destination_stop_id": f"{NOLLENDORFPLATZ}::2",
        },
    ],
)
def test_journeys_with_overlapping_sides_return_empty_results(
    tmp_path: Path,
    overrides: dict[str, object],
) -> None:
    gtfs = _write_station_snapshot(tmp_path / "snapshot")
    app = create_planner_app(gtfs, gtfs.parent / "manifest.json")
    request = {
        key: value
        for key, value in {**STATION_JOURNEY_REQUEST, **overrides}.items()
        if value is not None
    }

    response = _post(app, "/api/planner/journeys", json=request)

    assert response.status_code == 200
    assert response.json()["direct_journeys"] == []
    assert response.json()["transfer_suggestion"] is None


@pytest.mark.parametrize(
    "overrides",
    [
        {"origin_stop_id": f"{NOLLENDORFPLATZ}::2"},
        {"destination_stop_id": f"{ALEXANDERPLATZ}::2"},
        {"origin_station_id": None},
        {"destination_station_id": None},
        {"origin_station_id": "   "},
    ],
)
def test_journeys_rejects_stop_and_station_on_same_side(
    tmp_path: Path,
    overrides: dict[str, object],
) -> None:
    gtfs = _write_station_snapshot(tmp_path / "snapshot")
    app = create_planner_app(gtfs, gtfs.parent / "manifest.json")
    request = {
        key: value
        for key, value in {**STATION_JOURNEY_REQUEST, **overrides}.items()
        if value is not None
    }

    response = _post(app, "/api/planner/journeys", json=request)

    assert response.status_code == 422
    assert response.json() == {
        "error": {"code": "invalid_request", "message": "Invalid request"}
    }


@pytest.mark.parametrize("side", ["origin_station_id", "destination_station_id"])
def test_journeys_unknown_station_is_404(tmp_path: Path, side: str) -> None:
    gtfs = _write_station_snapshot(tmp_path / "snapshot")
    app = create_planner_app(gtfs, gtfs.parent / "manifest.json")
    request = {**STATION_JOURNEY_REQUEST, side: "de:11000:999999999"}

    response = _post(app, "/api/planner/journeys", json=request)

    assert response.status_code == 404
    assert response.json() == {
        "error": {"code": "stop_not_found", "message": "Stop not found"}
    }
    assert "999999999" not in response.text


def _write_night_snapshot(directory: Path, *, calendar_min_date: str | None = None) -> Path:
    """Write a snapshot with Monday-only and Tuesday-only night service.

    2026-11-02 is a Monday and 2026-11-03 a Tuesday. Returns the GTFS directory.
    """
    gtfs = directory / "GTFS"
    gtfs.mkdir(parents=True)
    manifest = json.loads(MANIFEST_PATH.read_text(encoding="utf-8"))
    if calendar_min_date is not None:
        manifest["calendar_min_date"] = calendar_min_date
    (directory / "manifest.json").write_text(json.dumps(manifest), encoding="utf-8")
    weekday_flags = dict.fromkeys(
        ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"],
        "0",
    )
    _write_rows(
        gtfs / "calendar.txt",
        ["service_id", *weekday_flags, "start_date", "end_date"],
        [
            {"service_id": "MON", **weekday_flags, "monday": "1", "start_date": "20261015", "end_date": "20261212"},
            {"service_id": "TUE", **weekday_flags, "tuesday": "1", "start_date": "20261015", "end_date": "20261212"},
        ],
    )
    _write_rows(gtfs / "calendar_dates.txt", ["service_id", "date", "exception_type"], [])
    _write_rows(
        gtfs / "routes.txt",
        ["route_id", "route_short_name", "route_type"],
        [{"route_id": "N1", "route_short_name": "N1", "route_type": "700"}],
    )
    _write_rows(
        gtfs / "stops.txt",
        ["stop_id", "stop_name", "location_type", "parent_station", "platform_code"],
        [
            {"stop_id": stop_id, "stop_name": name, "location_type": "0", "parent_station": "", "platform_code": ""}
            for stop_id, name in [
                ("S1", "Alpha"),
                ("S3", "Transfer"),
                ("S4", "Destination"),
                ("S5", "Alternate"),
            ]
        ],
    )
    _write_rows(
        gtfs / "transfers.txt",
        ["from_stop_id", "to_stop_id", "transfer_type", "min_transfer_time"],
        [{"from_stop_id": "S3", "to_stop_id": "S3", "transfer_type": "2", "min_transfer_time": "120"}],
    )
    trips = [
        ("night-prev", "MON", [("S1", "24:40:00"), ("S4", "25:00:00")]),
        ("early-same", "TUE", [("S1", "05:10:00"), ("S4", "05:30:00")]),
        ("night-same", "TUE", [("S1", "24:40:00"), ("S4", "25:00:00")]),
        ("xfer-a-prev", "MON", [("S5", "24:45:00"), ("S3", "24:50:00")]),
        ("xfer-b-prev", "MON", [("S3", "24:55:00"), ("S4", "25:10:00")]),
        ("xfer-a-same", "TUE", [("S5", "00:35:00"), ("S3", "00:40:00")]),
        ("xfer-b-same", "TUE", [("S3", "00:50:00"), ("S4", "01:05:00")]),
    ]
    _write_rows(
        gtfs / "trips.txt",
        ["route_id", "service_id", "trip_id", "trip_headsign", "direction_id"],
        [
            {"route_id": "N1", "service_id": service, "trip_id": trip_id, "trip_headsign": "Night", "direction_id": "0"}
            for trip_id, service, _ in trips
        ],
    )
    _write_rows(
        gtfs / "stop_times.txt",
        ["trip_id", "stop_id", "stop_sequence", "arrival_time", "departure_time", "pickup_type", "drop_off_type"],
        [
            {
                "trip_id": trip_id,
                "stop_id": stop_id,
                "stop_sequence": str(sequence),
                "arrival_time": time,
                "departure_time": time,
                "pickup_type": "0",
                "drop_off_type": "0",
            }
            for trip_id, _, events in trips
            for sequence, (stop_id, time) in enumerate(events, start=1)
        ],
    )
    return gtfs


NIGHT_REQUEST = {
    "origin_stop_id": "S1",
    "destination_stop_id": "S4",
    "service_date": "2026-11-03",
    "departure_after": "00:30:00",
}


def _direct_summary(body: dict[str, object]) -> list[tuple[str, str, str]]:
    return [
        (journey["trip_id"], journey["service_date"], journey["departure_time"])
        for journey in body["direct_journeys"]  # type: ignore[union-attr]
    ]


def test_early_morning_search_includes_previous_service_day_night_trips(
    tmp_path: Path,
) -> None:
    gtfs = _write_night_snapshot(tmp_path / "snapshot")
    app = create_planner_app(gtfs, gtfs.parent / "manifest.json")

    response = _post(app, "/api/planner/journeys", json=NIGHT_REQUEST)

    assert response.status_code == 200
    # Ordered by absolute departure: Monday's 24:40 is Tuesday 00:40, before Tuesday 05:10.
    assert _direct_summary(response.json()) == [
        ("night-prev", "2026-11-02", "24:40:00"),
        ("early-same", "2026-11-03", "05:10:00"),
        ("night-same", "2026-11-03", "24:40:00"),
    ]
    assert all(
        journey["operation_confirmed"] is False
        for journey in response.json()["direct_journeys"]
    )


def test_night_merge_applies_direct_limit_after_sorting(tmp_path: Path) -> None:
    gtfs = _write_night_snapshot(tmp_path / "snapshot")
    app = create_planner_app(gtfs, gtfs.parent / "manifest.json")

    response = _post(
        app, "/api/planner/journeys", json={**NIGHT_REQUEST, "direct_limit": 2}
    )

    assert response.status_code == 200
    assert _direct_summary(response.json()) == [
        ("night-prev", "2026-11-02", "24:40:00"),
        ("early-same", "2026-11-03", "05:10:00"),
    ]


def test_night_merge_is_skipped_when_previous_day_is_out_of_coverage(
    tmp_path: Path,
) -> None:
    gtfs = _write_night_snapshot(tmp_path / "snapshot", calendar_min_date="2026-11-03")
    app = create_planner_app(gtfs, gtfs.parent / "manifest.json")

    response = _post(app, "/api/planner/journeys", json=NIGHT_REQUEST)

    assert response.status_code == 200
    assert _direct_summary(response.json()) == [
        ("early-same", "2026-11-03", "05:10:00"),
        ("night-same", "2026-11-03", "24:40:00"),
    ]


def test_night_merge_does_not_apply_from_six_in_the_morning(tmp_path: Path) -> None:
    gtfs = _write_night_snapshot(tmp_path / "snapshot")
    app = create_planner_app(gtfs, gtfs.parent / "manifest.json")

    response = _post(
        app,
        "/api/planner/journeys",
        json={**NIGHT_REQUEST, "service_date": "2026-11-02", "departure_after": "06:00:00"},
    )

    assert response.status_code == 200
    assert _direct_summary(response.json()) == [("night-prev", "2026-11-02", "24:40:00")]


@pytest.mark.parametrize(
    ("departure_after", "service_date", "departure_time", "arrival_time"),
    [
        # Tuesday's own suggestion arrives at 01:05, before Monday's at 25:10 (01:10).
        ("00:30:00", "2026-11-03", "00:35:00", "01:05:00"),
        # Tuesday's first leg has left; only Monday's night service remains.
        ("00:40:00", "2026-11-02", "24:45:00", "25:10:00"),
    ],
)
def test_night_merge_keeps_the_transfer_suggestion_with_the_earlier_arrival(
    tmp_path: Path,
    departure_after: str,
    service_date: str,
    departure_time: str,
    arrival_time: str,
) -> None:
    gtfs = _write_night_snapshot(tmp_path / "snapshot")
    app = create_planner_app(gtfs, gtfs.parent / "manifest.json")
    request = {
        **NIGHT_REQUEST,
        "origin_stop_id": "S5",
        "departure_after": departure_after,
    }

    response = _post(app, "/api/planner/journeys", json=request)

    assert response.status_code == 200
    suggestion = response.json()["transfer_suggestion"]
    assert suggestion is not None
    assert suggestion["service_date"] == service_date
    assert suggestion["departure_time"] == departure_time
    assert suggestion["arrival_time"] == arrival_time
    assert len(suggestion["legs"]) == 2


def test_night_merge_gives_the_changes_of_both_days_in_order(tmp_path: Path) -> None:
    gtfs = _write_night_snapshot(tmp_path / "snapshot")
    app = create_planner_app(gtfs, gtfs.parent / "manifest.json")

    response = _post(
        app, "/api/planner/journeys", json={**NIGHT_REQUEST, "origin_stop_id": "S5"}
    )

    body = response.json()
    # Tuesday's 00:35 arrives at 01:05; Monday's 24:45 leaves and arrives after it.
    assert body["transfer_suggestion"]["service_date"] == "2026-11-03"
    assert [
        (later["service_date"], later["departure_time"], later["arrival_time"])
        for later in body["later_transfer_suggestions"]
    ] == [("2026-11-02", "24:45:00", "25:10:00")]


def test_night_merge_hides_a_single_leg_earliest_journey(tmp_path: Path) -> None:
    gtfs = _write_night_snapshot(tmp_path / "snapshot")
    app = create_planner_app(gtfs, gtfs.parent / "manifest.json")

    response = _post(app, "/api/planner/journeys", json=NIGHT_REQUEST)

    # Monday's direct night trip is the earliest arrival, so there is no suggestion.
    assert response.json()["transfer_suggestion"] is None


def test_night_merge_orders_by_real_instant_across_the_autumn_clock_change() -> None:
    from datetime import date, datetime, timezone

    from bvg_radar.planning.journey_search import _absolute_time

    # Service day 2026-10-25 is 25 h long: its 00:00:00 is noon minus 12 h,
    # i.e. 23:00 UTC on the 24th, one hour after the 24th's 24:00:00.
    assert _absolute_time(date(2026, 10, 25), "00:00:00") == datetime(
        2026, 10, 24, 23, tzinfo=timezone.utc
    )
    assert _absolute_time(date(2026, 10, 24), "24:40:00") < _absolute_time(
        date(2026, 10, 25), "00:10:00"
    )


DEPARTURES_REQUEST = {
    "station_id": NOLLENDORFPLATZ,
    "service_date": "2026-11-03",
    "departure_after": "08:00:00",
}


def test_departures_of_a_station_have_the_fields_of_the_board(tmp_path: Path) -> None:
    gtfs = _write_station_snapshot(tmp_path / "snapshot", extra_bus_stops=1)
    app = create_planner_app(gtfs, gtfs.parent / "manifest.json")

    response = _post(app, "/api/planner/departures", json=DEPARTURES_REQUEST)

    assert response.status_code == 200
    assert response.json() == {
        "snapshot": {
            "schedule_hash": "a" * 64,
            "downloaded_at": "2026-10-18T18:07:48Z",
            "calendar_min_date": "2026-10-15",
            "calendar_max_date": "2026-12-12",
        },
        "operation_confirmed": False,
        "operation_message": OPERATION_UNCONFIRMED_MESSAGE,
        "within_the_hour": True,
        "rows": [
            {
                "route_short_name": "U2",
                "route_mode": "u_bahn",
                "route_color": "#DA421E",
                "headsign": "Pankow",
                "stop_id": f"{NOLLENDORFPLATZ}::2",
                "stop_name": "U Nollendorfplatz (Berlin)",
                "platform_code": "2",
                "departures": [
                    {"service_date": "2026-11-03", "departure_time": "08:10:00", "trip_id": "u2-a"},
                    {"service_date": "2026-11-03", "departure_time": "08:14:00", "trip_id": "u2-b"},
                ],
            },
            {
                "route_short_name": "M48",
                "route_mode": "bus",
                "route_color": None,
                "headsign": "Zehlendorf",
                "stop_id": f"{NOLLENDORFPLATZ}::1",
                "stop_name": "U Nollendorfplatz (Berlin)",
                "platform_code": "1",
                "departures": [
                    {"service_date": "2026-11-03", "departure_time": "08:35:00", "trip_id": "m48-a"},
                ],
            },
        ],
    }


def test_departures_have_the_colour_of_the_next_route_and_null_for_what_is_unknown(
    tmp_path: Path,
) -> None:
    gtfs = _write_station_snapshot(tmp_path / "snapshot", extra_bus_stops=1)
    # Another route of the U2 runs the second trip; the bus has no name and no platform.
    _append_row(
        gtfs / "routes.txt",
        route_id="U2X", route_short_name="U2", route_type="400", route_color="00ff00",
    )
    _set_column(gtfs / "trips.txt", "trip_id", "route_id", {"u2-b": "U2X"})
    _set_column(gtfs / "routes.txt", "route_id", "route_short_name", {"M48R": ""})
    _set_column(gtfs / "stops.txt", "stop_id", "platform_code", {f"{NOLLENDORFPLATZ}::1": ""})
    app = create_planner_app(gtfs, gtfs.parent / "manifest.json")

    both, second = (
        _post(app, "/api/planner/departures", json={**DEPARTURES_REQUEST, "departure_after": time})
        for time in ("08:00:00", "08:11:00")
    )

    assert both.status_code == second.status_code == 200
    underground, bus = both.json()["rows"]
    assert [one["trip_id"] for one in underground["departures"]] == ["u2-a", "u2-b"]
    assert underground["route_color"] == "#DA421E"
    assert second.json()["rows"][0]["route_color"] == "#00FF00"
    assert (bus["route_short_name"], bus["route_mode"], bus["platform_code"]) == (None, "bus", None)


def test_departures_of_a_quiet_stop_say_that_none_is_within_the_hour(tmp_path: Path) -> None:
    gtfs = _write_station_snapshot(tmp_path / "snapshot")
    app = create_planner_app(gtfs, gtfs.parent / "manifest.json")

    early, late = (
        _post(app, "/api/planner/departures", json={**DEPARTURES_REQUEST, "departure_after": time})
        for time in ("06:00:00", "09:00:00")
    )

    assert early.status_code == late.status_code == 200
    assert early.json()["within_the_hour"] is late.json()["within_the_hour"] is False
    assert [row["departures"][0]["departure_time"] for row in early.json()["rows"]] == ["08:10:00"]
    assert late.json()["rows"] == []


def test_departures_of_a_joined_station_come_from_all_its_parts(tmp_path: Path) -> None:
    gtfs = _write_station_snapshot(tmp_path / "snapshot")
    tram_area = _add_tram_area(gtfs)
    app = create_planner_app(gtfs, gtfs.parent / "manifest.json")

    answers = [
        _post(app, "/api/planner/departures", json={**DEPARTURES_REQUEST, "station_id": station_id})
        for station_id in (ALEXANDERPLATZ, tram_area)
    ]

    assert [answer.status_code for answer in answers] == [200, 200]
    assert [row["stop_id"] for row in answers[0].json()["rows"]] == [
        f"{ALEXANDERPLATZ}:2:52",
        f"{tram_area}::1",
    ]
    assert answers[0].json() == answers[1].json()


@pytest.mark.parametrize(
    "change",
    [
        {"station_id": ""},
        {"station_id": "   "},
        {"station_id": None},
        {"station_id": 900100003},
        {"service_date": "2026-1-03"},
        {"service_date": "2026-02-30"},
        {"departure_after": "08:00"},
        {"departure_after": "1000:00:00"},
        {"departure_after": None},
        {"limit": 5},
    ],
)
def test_departures_request_takes_only_its_three_canonical_fields(
    change: dict[str, object],
) -> None:
    app = create_planner_app(GTFS_DIRECTORY, MANIFEST_PATH)

    response = _post(app, "/api/planner/departures", json={**DEPARTURES_REQUEST, **change})

    assert response.status_code == 422
    assert response.json() == {
        "error": {"code": "invalid_request", "message": "Invalid request"}
    }


@pytest.mark.parametrize(
    ("change", "status_code", "code"),
    [
        ({"station_id": "de:11000:999999999"}, 404, "stop_not_found"),
        ({"service_date": "2026-10-14"}, 422, "service_date_out_of_coverage"),
    ],
)
def test_departures_refuse_an_unknown_station_or_day_like_the_journeys(
    tmp_path: Path, change: dict[str, str], status_code: int, code: str
) -> None:
    gtfs = _write_station_snapshot(tmp_path / "snapshot")
    app = create_planner_app(gtfs, gtfs.parent / "manifest.json")

    response = _post(app, "/api/planner/departures", json={**DEPARTURES_REQUEST, **change})

    assert response.status_code == status_code
    assert response.json()["error"]["code"] == code
    assert not any(value in response.text for value in change.values())


def test_departures_refuse_frequency_service_like_the_journeys(tmp_path: Path) -> None:
    gtfs = _write_station_snapshot(tmp_path / "snapshot")
    (gtfs / "frequencies.txt").write_text(
        "trip_id,start_time,end_time,headway_secs\nu2-a,08:00:00,09:00:00,600\n",
        encoding="utf-8",
    )
    app = create_planner_app(gtfs, gtfs.parent / "manifest.json")

    response = _post(app, "/api/planner/departures", json=DEPARTURES_REQUEST)

    assert response.status_code == 422
    assert response.json()["error"]["code"] == "unsupported_frequency_service"


@pytest.mark.parametrize("missing", ["manifest.json", "GTFS/stop_times.txt"])
def test_departures_map_an_unusable_snapshot_to_safe_503(tmp_path: Path, missing: str) -> None:
    gtfs = _write_station_snapshot(tmp_path / "snapshot")
    (gtfs.parent / missing).unlink()
    app = create_planner_app(gtfs, gtfs.parent / "manifest.json")

    response = _post(app, "/api/planner/departures", json=DEPARTURES_REQUEST)

    assert response.status_code == 503
    assert response.json() == {
        "error": {
            "code": "snapshot_unavailable",
            "message": "Static GTFS snapshot is unavailable",
        }
    }


def test_departures_map_an_unexpected_failure_to_safe_500(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
) -> None:
    from bvg_radar.planning import api

    def fail_with_private_details(*args: object, **kwargs: object) -> object:
        raise RuntimeError(f"PRIVATE-BOARD {args} {kwargs}")

    monkeypatch.setattr(api, "departure_board", fail_with_private_details)
    caplog.set_level(logging.DEBUG)
    gtfs = _write_station_snapshot(tmp_path / "snapshot")
    app = create_planner_app(gtfs, gtfs.parent / "manifest.json")

    response = _post(app, "/api/planner/departures", json=DEPARTURES_REQUEST)

    assert response.status_code == 500
    assert response.json() == {
        "error": {"code": "internal_error", "message": "Internal server error"}
    }
    assert "PRIVATE-BOARD" not in caplog.text


def test_departure_requests_and_results_are_not_written_to_application_logs(
    tmp_path: Path, caplog: pytest.LogCaptureFixture
) -> None:
    caplog.set_level(logging.DEBUG)
    gtfs = _write_station_snapshot(tmp_path / "snapshot")
    app = create_planner_app(gtfs, gtfs.parent / "manifest.json")

    response = _post(app, "/api/planner/departures", json=DEPARTURES_REQUEST)

    assert response.json()["rows"]
    for private_value in (NOLLENDORFPLATZ, "Nollendorf", "Pankow", "u2-a", "2026-11-03", "08:00", "08:10"):
        assert private_value not in caplog.text
