import asyncio
import logging
import shutil
from pathlib import Path

import httpx2
import pytest
from starlette.types import ASGIApp, Receive, Scope, Send

from bvg_radar.planning.api import create_planner_app
from bvg_radar.planning.catalog import StopEntry


GTFS_DIRECTORY = Path("tests/fixtures/mobile_planner_gtfs/GTFS")
MANIFEST_PATH = Path("tests/fixtures/mobile_planner_gtfs/manifest.json")
JOURNEY_REQUEST = {
    "origin_stop_id": "S1",
    "destination_stop_id": "S4",
    "service_date": "2026-11-03",
    "departure_after": "08:00:00",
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


def test_planner_app_has_only_the_two_isolated_planning_routes() -> None:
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
    }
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

    def fail_serialization(
        journey: object,
        catalog: object,
    ) -> dict[str, object]:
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
                "from_stop_id": "S5",
                "from_stop_name": "Alternate Origin Platform",
                "from_platform_code": "1",
                "to_stop_id": "S3",
                "to_stop_name": "Transfer Platform",
                "to_platform_code": "3",
                "departure_time": "08:10:00",
                "arrival_time": "08:20:00",
                "duration_seconds": 600,
            },
            {
                "trip_id": "transfer-second",
                "route_id": "R2",
                "route_short_name": "U2",
                "trip_headsign": "Destination",
                "from_stop_id": "S3",
                "from_stop_name": "Transfer Platform",
                "from_platform_code": "3",
                "to_stop_id": "S4",
                "to_stop_name": "Destination Platform",
                "to_platform_code": "1",
                "departure_time": "08:30:00",
                "arrival_time": "08:50:00",
                "duration_seconds": 1200,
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
            }
        ],
        "operation_confirmed": False,
    }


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

