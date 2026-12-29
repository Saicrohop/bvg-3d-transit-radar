import io
import json
from datetime import date, datetime
from pathlib import Path
from zoneinfo import ZoneInfo

import aiohttp
import pytest

from bvg_radar.alerts import calibration
from bvg_radar.realtime.models import (
    GtfsRealtimeFetchResult,
    GtfsRealtimeFetchStatus,
    GtfsRealtimeSnapshot,
    StopScheduleRelationship,
    StopTimeUpdate,
    TripScheduleRelationship,
    TripUpdate,
)
from bvg_radar.realtime.source import GtfsRealtimeFetchError

SERVICE_DATE = date(2026, 12, 29)
NOW = int(datetime(2026, 12, 29, 8, 5, tzinfo=ZoneInfo("Europe/Berlin")).timestamp())
WARNING = "timetable does not match the feed; run npm run gtfs:update-static"
NOT_MODIFIED = GtfsRealtimeFetchResult(GtfsRealtimeFetchStatus.NOT_MODIFIED, None)


def _update(
    trip_id: str,
    delay_minutes: float = 0,
    relationship: TripScheduleRelationship = TripScheduleRelationship.SCHEDULED,
) -> TripUpdate:
    stop = StopTimeUpdate(
        stop_sequence=2,
        stop_id=None,
        arrival_time=None,
        arrival_delay_seconds=None,
        departure_time=None,
        departure_delay_seconds=round(delay_minutes * 60),
        schedule_relationship=StopScheduleRelationship.SCHEDULED,
    )
    return TripUpdate(
        entity_id=trip_id,
        trip_id=trip_id,
        route_id="r",
        service_date=SERVICE_DATE,
        trip_update_timestamp=None,
        stop_time_updates=(stop,),
        schedule_relationship=relationship,
    )


def _result(*updates: TripUpdate) -> GtfsRealtimeFetchResult:
    return GtfsRealtimeFetchResult(
        GtfsRealtimeFetchStatus.UPDATED,
        GtfsRealtimeSnapshot(feed_timestamp=NOW - 30, trip_updates=updates),
    )


class _Source:
    """Returns the given results in order, repeating the last one."""

    def __init__(self, *results: object) -> None:
        self._results = list(results)
        self.fetches = 0

    async def fetch(self) -> GtfsRealtimeFetchResult:
        result = self._results[min(self.fetches, len(self._results) - 1)]
        self.fetches += 1
        if isinstance(result, BaseException):
            raise result
        return result


def _timetable(directory: Path, lines: dict[str, list[str]]) -> Path:
    """Write bus lines (short name -> trip ids) leaving at 08:00 and 08:10."""
    for filename, header, rows in (
        (
            "routes.txt",
            "route_id,agency_id,route_short_name,route_type",
            [f"r{name},1,{name},3" for name in lines],
        ),
        (
            "trips.txt",
            "route_id,trip_id,direction_id",
            [f"r{name},{trip},0" for name, trips in lines.items() for trip in trips],
        ),
        (
            "stop_times.txt",
            "trip_id,arrival_time,departure_time,stop_sequence",
            [
                f"{trip},{time},{time},{sequence}"
                for trips in lines.values()
                for trip in trips
                for sequence, time in ((1, "08:00:00"), (2, "08:10:00"))
            ],
        ),
    ):
        (directory / filename).write_text(
            "\n".join([header, *rows]) + "\n", encoding="utf-8"
        )
    return directory


def _run(
    directory: Path, source: _Source, *arguments: str
) -> tuple[int, str, list[float]]:
    sleeps: list[float] = []

    async def sleep(seconds: float) -> None:
        sleeps.append(seconds)

    stdout = io.StringIO()
    code = calibration.cli_main(
        ["--gtfs-directory", str(directory), *arguments],
        source=source,
        sleep=sleep,
        clock=lambda: float(NOW),
        stdout=stdout,
    )
    return code, stdout.getvalue(), sleeps


def test_summary_has_totals_only(tmp_path: Path) -> None:
    trips = ["secret-a", "secret-b", "secret-c"]
    source = _Source(_result(*map(_update, trips, (9, 10, 11))))

    code, output, _ = _run(_timetable(tmp_path, {"M1": trips}), source)

    assert code == 0
    assert json.loads(output) == {
        "read_at": "2026-12-29T08:05:00+01:00",
        "feed_age_seconds": 30,
        "trips": 3,
        "matched_ratio": 1.0,
        "canceled": 0,
        "running": 3,
        "delay_minutes": {
            "p50": 10.0,
            "p75": 10.5,
            "p90": 10.8,
            "p95": 10.9,
            "max": 11.0,
        },
        "lines_with_two_or_more": 1,
        "late_lines": {"5": 1, "8": 1, "10": 1, "12": 0, "15": 0},
        "late_single_trip_lines": {"5": 0, "8": 0, "10": 0, "12": 0, "15": 0},
        "late_lines_by_mode": {"bus": 1},
    }
    assert "secret" not in output


def test_single_trip_lines_are_reported_apart(tmp_path: Path) -> None:
    source = _Source(_result(_update("a", 20)))

    _, output, _ = _run(_timetable(tmp_path, {"M1": ["a"]}), source)

    summary = json.loads(output)
    assert summary["late_lines"]["10"] == 0
    assert summary["late_single_trip_lines"]["10"] == 1
    assert summary["lines_with_two_or_more"] == 0
    assert summary["late_lines_by_mode"] == {}


def test_limits_use_the_unrounded_median(tmp_path: Path) -> None:
    source = _Source(_result(_update("a", 9.96), _update("b", 9.96)))

    _, output, _ = _run(_timetable(tmp_path, {"M1": ["a", "b"]}), source)

    summary = json.loads(output)
    assert summary["delay_minutes"]["p50"] == 10.0
    assert summary["late_lines"]["10"] == 0


def test_no_running_trip_gives_null_delays(tmp_path: Path) -> None:
    source = _Source(
        _result(
            _update("a"),
            _update("b", relationship=TripScheduleRelationship.CANCELED),
        )
    )
    directory = _timetable(tmp_path, {"M1": ["a", "b"]})
    (directory / "stop_times.txt").write_text(
        "trip_id,arrival_time,departure_time,stop_sequence\n"
        "a,09:00:00,09:00:00,1\n",
        encoding="utf-8",
    )

    code, output, _ = _run(directory, source)

    summary = json.loads(output)
    assert code == 0
    assert (summary["trips"], summary["canceled"], summary["running"]) == (2, 1, 0)
    assert summary["delay_minutes"] == dict.fromkeys(
        ("p50", "p75", "p90", "p95", "max")
    )


def test_waits_between_reads(tmp_path: Path) -> None:
    source = _Source(_result(_update("a")))

    code, output, sleeps = _run(
        _timetable(tmp_path, {"M1": ["a"]}),
        source,
        "--reads",
        "3",
        "--interval",
        "600",
    )

    assert code == 0
    assert sleeps == [600, 600]
    assert source.fetches == 3
    assert len(output.splitlines()) == 3


@pytest.mark.parametrize("arguments", [("--interval", "59"), ("--reads", "0")])
def test_rejects_a_short_interval_or_no_reads(tmp_path: Path, arguments: tuple[str, str]) -> None:
    source = _Source(_result())

    with pytest.raises(SystemExit):
        _run(tmp_path, source, *arguments)

    assert source.fetches == 0


def test_timetable_is_reread_only_for_new_trips(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    loads: list[set[str]] = []
    load = calibration.load_planned_trips

    def recording_load(directory, trip_ids):
        loads.append(set(trip_ids))
        return load(directory, trip_ids)

    monkeypatch.setattr(calibration, "load_planned_trips", recording_load)
    source = _Source(
        _result(_update("a"), _update("unknown")),
        _result(_update("a"), _update("unknown")),
        _result(_update("a"), _update("b"), _update("unknown")),
    )

    _run(_timetable(tmp_path, {"M1": ["a", "b"]}), source, "--reads", "3")

    assert loads == [{"a", "unknown"}, {"b"}]


@pytest.mark.parametrize("updates", [("a", "missing"), ()])
def test_mismatched_timetable_exits_with_one(
    tmp_path: Path, updates: tuple[str, ...]
) -> None:
    source = _Source(_result(*map(_update, updates)), _result(_update("a")))

    code, output, _ = _run(
        _timetable(tmp_path, {"M1": ["a"]}), source, "--reads", "2"
    )

    lines = output.splitlines()
    assert code == 1
    assert json.loads(lines[0])["matched_ratio"] == (0.5 if updates else 0.0)
    # Said at once: the remaining reads can take hours.
    assert lines[1] == WARNING
    assert json.loads(lines[2])["matched_ratio"] == 1.0
    assert len(lines) == 3


def test_mismatch_is_warned_once(tmp_path: Path) -> None:
    source = _Source(_result(_update("missing")))

    code, output, _ = _run(
        _timetable(tmp_path, {"M1": ["a"]}), source, "--reads", "3"
    )

    assert code == 1
    assert output.splitlines().count(WARNING) == 1


def test_read_time_is_taken_before_the_timetable_is_loaded(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    now = [float(NOW)]
    load = calibration.load_planned_trips

    def slow_load(directory, trip_ids):
        now[0] += 120
        return load(directory, trip_ids)

    monkeypatch.setattr(calibration, "load_planned_trips", slow_load)
    stdout = io.StringIO()

    calibration.cli_main(
        ["--gtfs-directory", str(_timetable(tmp_path, {"M1": ["a"]}))],
        source=_Source(_result(_update("a"))),
        clock=lambda: now[0],
        stdout=stdout,
    )

    summary = json.loads(stdout.getvalue())
    assert summary["read_at"] == "2026-12-29T08:05:00+01:00"
    assert summary["feed_age_seconds"] == 30


def test_refusal_stops_at_once(tmp_path: Path) -> None:
    source = _Source(
        _result(_update("missing")),
        GtfsRealtimeFetchError(
            "GTFS-RT request failed with HTTP 403",
            status=403,
            detail="lacks contact — Überlast �",
        ),
    )

    code, output, sleeps = _run(
        _timetable(tmp_path, {"M1": ["a"]}), source, "--reads", "5"
    )

    assert code == 2
    assert source.fetches == 2
    assert sleeps == [600]
    assert "HTTP 403" in output
    assert "lacks contact" in output
    assert WARNING in output
    # A redirected Windows console must be able to write it.
    assert output.isascii()


@pytest.mark.parametrize(
    "error", [aiohttp.ClientConnectionError("no route"), TimeoutError()]
)
def test_network_failure_exits_with_two(tmp_path: Path, error: Exception) -> None:
    source = _Source(error)

    code, output, _ = _run(tmp_path, source, "--reads", "3")

    assert code == 2
    assert source.fetches == 1
    assert "could not be read" in output
    assert type(error).__name__ in output


def test_unreadable_timetable_exits_with_two(tmp_path: Path) -> None:
    code, output, _ = _run(tmp_path, _Source(_result(_update("a"))))

    assert code == 2
    assert "Cannot open required GTFS file: trips.txt" in output


def test_not_modified_is_not_counted_as_a_read(tmp_path: Path) -> None:
    source = _Source(_result(_update("a")), NOT_MODIFIED, _result(_update("a")))

    code, output, _ = _run(
        _timetable(tmp_path, {"M1": ["a"]}), source, "--reads", "3"
    )

    lines = [json.loads(line) for line in output.splitlines()]
    assert code == 0
    assert lines[1] == {"read_at": "2026-12-29T08:05:00+01:00", "not_modified": True}
    assert lines[2]["running"] == 1
