from __future__ import annotations

import asyncio
from collections.abc import Awaitable, Callable
from pathlib import Path
from typing import TypeVar

import httpx2
import pytest
from starlette.types import ASGIApp, Message

GTFS_DIRECTORY = Path("tests/fixtures/mobile_planner_gtfs/GTFS")
MANIFEST_PATH = Path("tests/fixtures/mobile_planner_gtfs/manifest.json")
JOURNEY_REQUEST = {
    "origin_stop_id": "S1",
    "destination_stop_id": "S4",
    "service_date": "2026-11-03",
    "departure_after": "08:00:00",
}

T = TypeVar("T")


async def _run_with_lifespan(
    app: ASGIApp,
    interaction: Callable[[], Awaitable[T]],
) -> T:
    """Drive the ASGI lifespan protocol around an interaction, like a server."""
    inbound: asyncio.Queue[Message] = asyncio.Queue()
    outbound: asyncio.Queue[Message] = asyncio.Queue()
    lifespan = asyncio.create_task(
        app(
            {"type": "lifespan", "asgi": {"version": "3.0"}, "state": {}},
            inbound.get,
            outbound.put,
        )
    )
    await inbound.put({"type": "lifespan.startup"})
    started = await outbound.get()
    assert started["type"] == "lifespan.startup.complete"
    try:
        return await interaction()
    finally:
        await inbound.put({"type": "lifespan.shutdown"})
        stopped = await outbound.get()
        assert stopped["type"] == "lifespan.shutdown.complete"
        await lifespan


def test_planner_app_warms_before_serving(monkeypatch: pytest.MonkeyPatch) -> None:
    from bvg_radar.planning import api

    events: list[str] = []
    real_warm_up = api.LocalGtfsSchedulePlanner.warm_up

    def recording_warm_up(self: object) -> None:
        events.append("warm_up")
        real_warm_up(self)

    monkeypatch.setattr(api.LocalGtfsSchedulePlanner, "warm_up", recording_warm_up)
    app = api.create_planner_app(GTFS_DIRECTORY, MANIFEST_PATH, warm_on_startup=True)

    async def first_request() -> httpx2.Response:
        events.append("request")
        transport = httpx2.ASGITransport(app=app, raise_app_exceptions=False)
        async with httpx2.AsyncClient(
            transport=transport, base_url="http://planner.test"
        ) as client:
            return await client.post("/api/planner/journeys", json=JOURNEY_REQUEST)

    response = asyncio.run(_run_with_lifespan(app, first_request))

    assert response.status_code == 200
    assert events == ["warm_up", "request"]


def test_planner_app_does_not_warm_unless_asked(monkeypatch: pytest.MonkeyPatch) -> None:
    from bvg_radar.planning import api

    calls: list[object] = []
    monkeypatch.setattr(
        api.LocalGtfsSchedulePlanner, "warm_up", lambda self: calls.append(self)
    )
    app = api.create_planner_app(GTFS_DIRECTORY, MANIFEST_PATH)

    async def nothing() -> None:
        return None

    asyncio.run(_run_with_lifespan(app, nothing))

    assert calls == []


def test_warm_startup_tolerates_a_missing_snapshot(tmp_path: Path) -> None:
    from bvg_radar.planning import api

    app = api.create_planner_app(
        tmp_path / "GTFS", tmp_path / "manifest.json", warm_on_startup=True
    )

    async def stations() -> httpx2.Response:
        transport = httpx2.ASGITransport(app=app, raise_app_exceptions=False)
        async with httpx2.AsyncClient(
            transport=transport, base_url="http://planner.test"
        ) as client:
            return await client.get("/api/planner/stations")

    response = asyncio.run(_run_with_lifespan(app, stations))

    assert response.status_code == 503
    assert response.json()["error"]["code"] == "snapshot_unavailable"


def test_serve_uses_loopback_and_warm_startup(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from bvg_radar.planning import serve

    sentinel_app = object()
    factory_kwargs: dict[str, object] = {}
    calls: dict[str, object] = {}

    def fake_factory(*args: object, **kwargs: object) -> object:
        assert args == ()
        factory_kwargs.update(kwargs)
        return sentinel_app

    def fake_run(app: object, **kwargs: object) -> None:
        calls["app"] = app
        calls.update(kwargs)

    monkeypatch.setattr(serve, "create_planner_app", fake_factory)
    monkeypatch.setattr(serve.uvicorn, "run", fake_run)

    serve.main()

    assert factory_kwargs == {"warm_on_startup": True}
    assert calls["app"] is sentinel_app
    assert calls["host"] == "127.0.0.1"
    assert calls["port"] == 8012
    assert calls["access_log"] is False
