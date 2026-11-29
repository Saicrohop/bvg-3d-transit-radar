import asyncio
import logging

from bvg_radar import server
from bvg_radar.server import RealtimeServerSettings, create_app


def test_app_exposes_operational_status_store_only_as_internal_state() -> None:
    app = create_app(RealtimeServerSettings(database_url="not-used-before-lifespan"))

    store = app.state.operational_status_store

    assert store.source_id == "vbb_gtfs_rt"
    assert store.read().snapshot is None
    route_paths = {getattr(route, "path", None) for route in app.routes}
    assert "/api/service-status" not in route_paths
    assert "/ws/positions" in route_paths


def test_custom_feed_uses_non_sensitive_source_alias_in_internal_store() -> None:
    app = create_app(
        RealtimeServerSettings(
            database_url="not-used-before-lifespan",
            feed_url="https://example.invalid/realtime?key=test-only",
        )
    )

    store = app.state.operational_status_store

    assert store.source_id == "configured_gtfs_rt"
    assert "example.invalid" not in repr(store.read())
    assert "test-only" not in repr(store.read())


def test_app_lifespan_passes_internal_store_to_worker_without_real_services(
    monkeypatch,
) -> None:
    captured: dict[str, object] = {}

    class FakeSession:
        def __init__(self, **_kwargs) -> None:
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, *_args) -> None:
            return None

    class FakePool:
        async def close(self) -> None:
            return None

    class FakeWorker:
        def __init__(self, **kwargs) -> None:
            captured["status_store"] = kwargs["operational_status_store"]

        async def run_forever(self, *, stop_event, **_kwargs) -> None:
            await stop_event.wait()

    async def create_fake_pool(**_kwargs) -> FakePool:
        return FakePool()

    monkeypatch.setattr(server.aiohttp, "ClientSession", FakeSession)
    monkeypatch.setattr(server.asyncpg, "create_pool", create_fake_pool)
    monkeypatch.setattr(server, "TripUpdateIngestionWorker", FakeWorker)
    app = create_app(RealtimeServerSettings(database_url="not-used-before-lifespan"))

    async def exercise_lifespan() -> None:
        async with app.router.lifespan_context(app):
            assert captured["status_store"] is app.state.operational_status_store

    asyncio.run(exercise_lifespan())


def test_ingestion_error_log_does_not_expose_configured_feed_url(caplog) -> None:
    error = RuntimeError(
        "request failed for https://example.invalid/feed?access_token=dummy-test-value"
    )

    with caplog.at_level(logging.WARNING, logger="bvg_radar.server"):
        asyncio.run(server._log_ingestion_error(error))

    assert "RuntimeError" in caplog.text
    assert "example.invalid" not in caplog.text
    assert "dummy-test-value" not in caplog.text
