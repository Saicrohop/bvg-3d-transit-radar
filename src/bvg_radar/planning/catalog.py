"""Manual, local-only search over boardable static GTFS stops."""

from __future__ import annotations

import csv
from dataclasses import dataclass
from pathlib import Path

from bvg_radar.planning.local_gtfs import LocalGtfsDataError


_DEFAULT_LIMIT = 20
_MAX_LIMIT = 50
_REQUIRED_STOP_COLUMNS = ("stop_id", "stop_name")


@dataclass(frozen=True, slots=True)
class StopEntry:
    stop_id: str
    stop_name: str
    location_type: int
    parent_station_id: str | None
    platform_code: str | None


class StopCatalog:
    """Index stop IDs and search only stops where a passenger can board."""

    def __init__(self, stops_path: Path) -> None:
        self._stops_by_id = _read_stop_entries(Path(stops_path))

    def search(
        self,
        query: str,
        *,
        limit: int = _DEFAULT_LIMIT,
    ) -> tuple[StopEntry, ...]:
        normalized_query = _validate_query(query)
        _validate_limit(limit)
        matches = (
            stop
            for stop in self._stops_by_id.values()
            if stop.location_type == 0
            and normalized_query in stop.stop_name.casefold()
        )
        return tuple(
            sorted(
                matches,
                key=lambda stop: (stop.stop_name.casefold(), stop.stop_id),
            )[:limit]
        )

    def get_stop(self, stop_id: str) -> StopEntry | None:
        return self._stops_by_id.get(stop_id)


def _read_stop_entries(stops_path: Path) -> dict[str, StopEntry]:
    try:
        stream = stops_path.open(encoding="utf-8-sig", newline="")
    except OSError as error:
        raise LocalGtfsDataError("Cannot open required GTFS file: stops.txt") from error

    stops: dict[str, StopEntry] = {}
    with stream:
        try:
            reader = csv.DictReader(stream, strict=True)
            fields = reader.fieldnames or []
            if any(column not in fields for column in _REQUIRED_STOP_COLUMNS):
                raise LocalGtfsDataError("GTFS file stops.txt is missing required columns")
            for row in reader:
                stop_id = row.get("stop_id", "")
                stop_name = row.get("stop_name", "")
                if not stop_id or not stop_name or stop_id in stops:
                    raise LocalGtfsDataError("Invalid or duplicate stop in stops.txt")
                location_type = _parse_location_type(row.get("location_type"))
                stops[stop_id] = StopEntry(
                    stop_id=stop_id,
                    stop_name=stop_name,
                    location_type=location_type,
                    parent_station_id=row.get("parent_station") or None,
                    platform_code=row.get("platform_code") or None,
                )
        except (UnicodeError, csv.Error) as error:
            raise LocalGtfsDataError("Cannot parse GTFS file: stops.txt") from error
    return stops


def _parse_location_type(value: str | None) -> int:
    if value in (None, ""):
        return 0
    try:
        location_type = int(value)
    except ValueError as error:
        raise LocalGtfsDataError("Invalid location_type in stops.txt") from error
    if location_type not in range(5):
        raise LocalGtfsDataError("Invalid location_type in stops.txt")
    return location_type


def _validate_query(query: str) -> str:
    if not isinstance(query, str):
        raise ValueError("query must be text")
    normalized_query = query.strip()
    if not 2 <= len(normalized_query) <= 80:
        raise ValueError("query must contain between 2 and 80 characters")
    return normalized_query.casefold()


def _validate_limit(limit: int) -> None:
    if type(limit) is not int or not 1 <= limit <= _MAX_LIMIT:
        raise ValueError(f"limit must be between 1 and {_MAX_LIMIT}")
