from __future__ import annotations

import pytest


def test_planner_launcher_binds_loopback_with_access_logs_disabled(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from bvg_radar.planning import serve

    calls: dict[str, object] = {}

    def fake_run(app: object, **kwargs: object) -> None:
        calls["app"] = app
        calls.update(kwargs)

    monkeypatch.setattr(serve.uvicorn, "run", fake_run)

    serve.main()

    assert calls["host"] == "127.0.0.1"
    assert calls["port"] == 8012
    assert calls["access_log"] is False
