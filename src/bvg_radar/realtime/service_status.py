"""Internal operational status projection and latest-snapshot store.

This module is not an HTTP or WebSocket contract. It retains only explicit
service states and alerts, with source and collection provenance kept separate.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import UTC, datetime
import re
from typing import Protocol

from .models import (
    DeletedFeedEntity,
    GtfsRealtimeAlert,
    GtfsRealtimeEntityCounts,
    GtfsRealtimeSnapshot,
    StopScheduleRelationship,
    TripScheduleRelationship,
    TripUpdate,
)
from .normalization import timestamp_as_utc

_SOURCE_ID_PATTERN = re.compile(r"^[a-z0-9][a-z0-9_-]{0,63}$")
_ERROR_TYPE_PATTERN = re.compile(r"^[A-Za-z][A-Za-z0-9_]{0,63}$")


def _as_utc(value: datetime) -> datetime:
    if not isinstance(value, datetime) or value.tzinfo is None:
        raise ValueError("operational status timestamps must be timezone-aware")
    try:
        if value.utcoffset() is None:
            raise ValueError("missing UTC offset")
        return value.astimezone(UTC)
    except (OverflowError, ValueError) as error:
        raise ValueError("operational status timestamp is invalid") from error


def build_operational_status_snapshot(
    snapshot: GtfsRealtimeSnapshot,
    *,
    source_id: str,
    collected_at: datetime,
) -> OperationalStatusSnapshot:
    """Project explicit service states without inferring normal operation."""
    if not isinstance(source_id, str) or not _SOURCE_ID_PATTERN.fullmatch(source_id):
        raise ValueError("source_id must be a stable, non-URL identifier")
    timestamp_as_utc(snapshot.feed_timestamp)
    status_updates = tuple(
        update
        for update in snapshot.trip_updates
        if update.schedule_relationship is not TripScheduleRelationship.SCHEDULED
        or any(
            stop.schedule_relationship is not StopScheduleRelationship.SCHEDULED
            for stop in update.stop_time_updates
        )
    )
    return OperationalStatusSnapshot(
        source_id=source_id,
        feed_timestamp=snapshot.feed_timestamp,
        collected_at=_as_utc(collected_at),
        entity_counts=snapshot.entity_counts,
        trip_updates=status_updates,
        service_alerts=snapshot.alerts,
        deleted_entities=snapshot.deleted_entities,
    )


@dataclass(frozen=True, slots=True)
class OperationalStatusSnapshot:
    """One accepted full-feed view; empty statuses do not mean normal service."""

    source_id: str
    feed_timestamp: int | None
    collected_at: datetime
    entity_counts: GtfsRealtimeEntityCounts
    trip_updates: tuple[TripUpdate, ...]
    service_alerts: tuple[GtfsRealtimeAlert, ...]
    deleted_entities: tuple[DeletedFeedEntity, ...]

    def feed_age_seconds(self, as_of: datetime) -> float | None:
        feed_at = timestamp_as_utc(self.feed_timestamp)
        if feed_at is None:
            return None
        return (_as_utc(as_of) - feed_at).total_seconds()

    def collection_age_seconds(self, as_of: datetime) -> float:
        return (_as_utc(as_of) - self.collected_at).total_seconds()


@dataclass(frozen=True, slots=True)
class OperationalStatusRead:
    """Latest known source state and freshness evidence, not an operating verdict."""

    source_id: str
    snapshot: OperationalStatusSnapshot | None
    last_attempt_at: datetime | None
    last_successful_response_at: datetime | None
    last_error_type: str | None
    out_of_order_snapshots: int


class OperationalStatusRecorder(Protocol):
    @property
    def source_id(self) -> str: ...

    def record_attempt(self, attempted_at: datetime) -> None: ...

    def accept_snapshot(
        self,
        snapshot: GtfsRealtimeSnapshot,
        *,
        collected_at: datetime,
    ) -> bool: ...

    def record_not_modified(self, checked_at: datetime) -> None: ...

    def record_failure(self, attempted_at: datetime, error: Exception) -> None: ...


class InMemoryOperationalStatusStore:
    """Replace-only latest full-feed store; not durable and not passenger-facing."""

    def __init__(self, source_id: str) -> None:
        if not isinstance(source_id, str) or not _SOURCE_ID_PATTERN.fullmatch(source_id):
            raise ValueError("source_id must be a stable, non-URL identifier")
        self._source_id = source_id
        self._snapshot: OperationalStatusSnapshot | None = None
        self._last_attempt_at: datetime | None = None
        self._last_successful_response_at: datetime | None = None
        self._last_error_type: str | None = None
        self._out_of_order_snapshots = 0

    @property
    def source_id(self) -> str:
        return self._source_id

    def record_attempt(self, attempted_at: datetime) -> None:
        self._last_attempt_at = _as_utc(attempted_at)

    def accept_snapshot(
        self,
        snapshot: GtfsRealtimeSnapshot,
        *,
        collected_at: datetime,
    ) -> bool:
        status_snapshot = build_operational_status_snapshot(
            snapshot,
            source_id=self._source_id,
            collected_at=collected_at,
        )
        self._last_attempt_at = status_snapshot.collected_at
        self._last_successful_response_at = status_snapshot.collected_at
        self._last_error_type = None
        current_timestamp = (
            None if self._snapshot is None else self._snapshot.feed_timestamp
        )
        if (
            current_timestamp is not None
            and status_snapshot.feed_timestamp is not None
            and status_snapshot.feed_timestamp < current_timestamp
        ):
            self._out_of_order_snapshots += 1
            return False
        self._snapshot = status_snapshot
        return True

    def record_not_modified(self, checked_at: datetime) -> None:
        checked_at_utc = _as_utc(checked_at)
        self._last_attempt_at = checked_at_utc
        self._last_successful_response_at = checked_at_utc
        self._last_error_type = None

    def record_failure(self, attempted_at: datetime, error: Exception) -> None:
        self._last_attempt_at = _as_utc(attempted_at)
        error_type = type(error).__name__
        self._last_error_type = (
            error_type if _ERROR_TYPE_PATTERN.fullmatch(error_type) else "UnknownError"
        )

    def read(self) -> OperationalStatusRead:
        return OperationalStatusRead(
            source_id=self._source_id,
            snapshot=self._snapshot,
            last_attempt_at=self._last_attempt_at,
            last_successful_response_at=self._last_successful_response_at,
            last_error_type=self._last_error_type,
            out_of_order_snapshots=self._out_of_order_snapshots,
        )
