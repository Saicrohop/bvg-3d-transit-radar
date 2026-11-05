"""Validated metadata for the local static GTFS snapshot."""

from __future__ import annotations

import json
import re
from dataclasses import dataclass
from datetime import date, datetime, timedelta
from pathlib import Path
from typing import Any


_ARCHIVE_SHA256 = re.compile(r"^[0-9a-fA-F]{64}$")


class SnapshotUnavailable(RuntimeError):
    """The local snapshot manifest is missing, unreadable, or invalid."""


class ServiceDateOutOfCoverage(ValueError):
    """The requested service date is outside the snapshot calendar bounds."""


@dataclass(frozen=True, slots=True)
class SnapshotMetadata:
    schedule_hash: str
    downloaded_at: str
    calendar_min_date: date
    calendar_max_date: date


def load_snapshot_metadata(manifest_path: Path) -> SnapshotMetadata:
    """Read required identity and service-date coverage from the local manifest."""
    try:
        raw_manifest = Path(manifest_path).read_text(encoding="utf-8")
        manifest = json.loads(raw_manifest)
    except (OSError, UnicodeError, json.JSONDecodeError) as error:
        raise SnapshotUnavailable("Static GTFS snapshot manifest is unavailable") from error

    if not isinstance(manifest, dict):
        raise SnapshotUnavailable("Static GTFS snapshot manifest is invalid")

    schedule_hash = manifest.get("archive_sha256")
    if not isinstance(schedule_hash, str) or not _ARCHIVE_SHA256.fullmatch(schedule_hash):
        raise SnapshotUnavailable("Static GTFS snapshot hash is missing or invalid")

    downloaded_at = manifest.get("downloaded_at_utc")
    if not isinstance(downloaded_at, str) or not _is_utc_timestamp(downloaded_at):
        raise SnapshotUnavailable("Static GTFS snapshot download time is missing or invalid")

    calendar_min_date = _parse_manifest_date(manifest.get("calendar_min_date"))
    calendar_max_date = _parse_manifest_date(manifest.get("calendar_max_date"))
    if calendar_min_date > calendar_max_date:
        raise SnapshotUnavailable("Static GTFS snapshot calendar bounds are invalid")

    return SnapshotMetadata(
        schedule_hash=schedule_hash,
        downloaded_at=downloaded_at,
        calendar_min_date=calendar_min_date,
        calendar_max_date=calendar_max_date,
    )


def require_service_date_coverage(
    metadata: SnapshotMetadata,
    service_date: date,
) -> None:
    if type(service_date) is not date:
        raise TypeError("service_date must be a date")
    if not metadata.calendar_min_date <= service_date <= metadata.calendar_max_date:
        raise ServiceDateOutOfCoverage("Service date is outside snapshot calendar coverage")


def _parse_manifest_date(value: Any) -> date:
    if not isinstance(value, str):
        raise SnapshotUnavailable("Static GTFS snapshot calendar bounds are missing or invalid")
    try:
        parsed = date.fromisoformat(value)
    except ValueError as error:
        raise SnapshotUnavailable(
            "Static GTFS snapshot calendar bounds are missing or invalid"
        ) from error
    if parsed.isoformat() != value:
        raise SnapshotUnavailable("Static GTFS snapshot calendar bounds are not canonical")
    return parsed


def _is_utc_timestamp(value: str) -> bool:
    try:
        parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError:
        return False
    return parsed.tzinfo is not None and parsed.utcoffset() == timedelta(0)
