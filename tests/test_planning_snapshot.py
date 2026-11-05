import json
from datetime import date
from pathlib import Path

import pytest

from bvg_radar.planning.snapshot import (
    ServiceDateOutOfCoverage,
    SnapshotUnavailable,
    load_snapshot_metadata,
    require_service_date_coverage,
)


MANIFEST = {
    "archive_sha256": "a" * 64,
    "downloaded_at_utc": "2026-10-18T18:07:48Z",
    "calendar_min_date": "2026-10-15",
    "calendar_max_date": "2026-12-12",
}


def _write_manifest(path: Path, content: object = MANIFEST) -> Path:
    path.write_text(json.dumps(content), encoding="utf-8")
    return path


def test_loads_snapshot_identity_and_inclusive_calendar_bounds(tmp_path: Path) -> None:
    manifest_path = _write_manifest(tmp_path / "manifest.json")

    metadata = load_snapshot_metadata(manifest_path)

    assert metadata.schedule_hash == "a" * 64
    assert metadata.downloaded_at == "2026-10-18T18:07:48Z"
    assert metadata.calendar_min_date == date(2026, 10, 15)
    assert metadata.calendar_max_date == date(2026, 12, 12)
    require_service_date_coverage(metadata, date(2026, 10, 15))
    require_service_date_coverage(metadata, date(2026, 12, 12))


def test_missing_manifest_is_snapshot_unavailable(tmp_path: Path) -> None:
    with pytest.raises(SnapshotUnavailable):
        load_snapshot_metadata(tmp_path / "missing.json")


def test_corrupt_manifest_is_snapshot_unavailable(tmp_path: Path) -> None:
    path = tmp_path / "manifest.json"
    path.write_text("{broken", encoding="utf-8")

    with pytest.raises(SnapshotUnavailable):
        load_snapshot_metadata(path)


@pytest.mark.parametrize(
    "missing_field",
    ["archive_sha256", "downloaded_at_utc", "calendar_min_date", "calendar_max_date"],
)
def test_manifest_requires_hash_download_time_and_calendar_bounds(
    tmp_path: Path,
    missing_field: str,
) -> None:
    content = dict(MANIFEST)
    del content[missing_field]
    path = _write_manifest(tmp_path / "manifest.json", content)

    with pytest.raises(SnapshotUnavailable):
        load_snapshot_metadata(path)


@pytest.mark.parametrize(
    "bounds",
    [
        ("2026-02-30", "2026-12-12"),
        ("2026-12-12", "2026-10-15"),
        ("2026-10-15", "not-a-date"),
    ],
)
def test_invalid_calendar_bounds_make_snapshot_unavailable(
    tmp_path: Path,
    bounds: tuple[str, str],
) -> None:
    content = dict(MANIFEST)
    content["calendar_min_date"], content["calendar_max_date"] = bounds
    path = _write_manifest(tmp_path / "manifest.json", content)

    with pytest.raises(SnapshotUnavailable):
        load_snapshot_metadata(path)


def test_naive_download_timestamp_makes_snapshot_unavailable(tmp_path: Path) -> None:
    content = dict(MANIFEST)
    content["downloaded_at_utc"] = "2026-10-18T18:07:48"
    path = _write_manifest(tmp_path / "manifest.json", content)

    with pytest.raises(SnapshotUnavailable):
        load_snapshot_metadata(path)


@pytest.mark.parametrize("service_date", [date(2026, 10, 14), date(2026, 12, 13)])
def test_service_date_outside_calendar_bounds_has_a_distinct_error(
    tmp_path: Path,
    service_date: date,
) -> None:
    metadata = load_snapshot_metadata(_write_manifest(tmp_path / "manifest.json"))

    with pytest.raises(ServiceDateOutOfCoverage):
        require_service_date_coverage(metadata, service_date)
