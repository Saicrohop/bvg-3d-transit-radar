import asyncio
from datetime import UTC, date, datetime

import pytest

from bvg_radar.realtime.models import (
    GtfsRealtimeFetchResult,
    GtfsRealtimeFetchStatus,
    GtfsRealtimeSnapshot,
    StopScheduleRelationship,
    StopTimeUpdate,
    TripScheduleRelationship,
    TripUpdate,
)
from bvg_radar.realtime.service_status import InMemoryOperationalStatusStore
from bvg_radar.realtime.worker import AsyncQueuePositionEventPublisher, TripUpdateIngestionWorker


class SequenceSource:
    def __init__(self, results: list[GtfsRealtimeFetchResult | Exception]) -> None:
        self.results = results
        self.calls = 0

    async def fetch(self) -> GtfsRealtimeFetchResult:
        self.calls += 1
        result = self.results.pop(0)
        if isinstance(result, Exception):
            raise result
        return result


class EmptyEstimator:
    async def estimate_many(self, _updates, _observed_at, max_positions=None):
        return ()


class FailingEstimator:
    async def estimate_many(self, _updates, _observed_at, max_positions=None):
        raise RuntimeError("private database details")


def _status_snapshot() -> GtfsRealtimeSnapshot:
    canceled = TripUpdate(
        entity_id="entity-canceled",
        trip_id="trip-canceled",
        route_id="route-7",
        service_date=None,
        trip_update_timestamp=None,
        stop_time_updates=(),
        schedule_relationship=TripScheduleRelationship.CANCELED,
        start_time="08:03:00",
    )
    scheduled_with_skipped_stop = TripUpdate(
        entity_id="entity-skip",
        trip_id="trip-42",
        route_id="route-7",
        service_date=date(2026, 10, 21),
        trip_update_timestamp=None,
        stop_time_updates=(
            StopTimeUpdate(
                stop_sequence=3,
                stop_id="stop-3",
                arrival_time=None,
                arrival_delay_seconds=None,
                departure_time=None,
                departure_delay_seconds=None,
                schedule_relationship=StopScheduleRelationship.SKIPPED,
            ),
        ),
    )
    return GtfsRealtimeSnapshot(
        feed_timestamp=1_792_563_112,
        trip_updates=(canceled, scheduled_with_skipped_stop),
    )


def _updated(snapshot: GtfsRealtimeSnapshot) -> GtfsRealtimeFetchResult:
    return GtfsRealtimeFetchResult(
        status=GtfsRealtimeFetchStatus.UPDATED,
        snapshot=snapshot,
    )


def _not_modified() -> GtfsRealtimeFetchResult:
    return GtfsRealtimeFetchResult(
        status=GtfsRealtimeFetchStatus.NOT_MODIFIED,
        snapshot=None,
    )


def test_worker_retains_service_status_internally_without_widening_websocket_payload() -> None:
    store = InMemoryOperationalStatusStore("vbb_gtfs_rt")
    queue: asyncio.Queue[dict[str, object]] = asyncio.Queue()
    worker = TripUpdateIngestionWorker(
        source=SequenceSource([_updated(_status_snapshot())]),
        estimator=EmptyEstimator(),
        publisher=AsyncQueuePositionEventPublisher(queue),
        operational_status_store=store,
    )
    observed_at = datetime(2026, 10, 21, 8, 0, tzinfo=UTC)

    result = asyncio.run(worker.run_once(observed_at))

    status = store.read()
    assert result.position_snapshots_published == 1
    assert status.snapshot is not None
    assert [update.schedule_relationship for update in status.snapshot.trip_updates] == [
        TripScheduleRelationship.CANCELED,
        TripScheduleRelationship.SCHEDULED,
    ]
    event = queue.get_nowait()
    assert event["type"] == "vehicle_position_snapshot"
    assert event["schema_version"] == 1
    assert "service_alerts" not in event
    assert "trip_updates" not in event


def test_worker_304_keeps_source_data_age_and_advances_only_check_provenance() -> None:
    store = InMemoryOperationalStatusStore("vbb_gtfs_rt")
    source = SequenceSource([_updated(_status_snapshot()), _not_modified()])
    worker = TripUpdateIngestionWorker(
        source=source,
        estimator=EmptyEstimator(),
        publisher=AsyncQueuePositionEventPublisher(asyncio.Queue()),
        operational_status_store=store,
    )
    first = datetime(2026, 10, 21, 8, 0, tzinfo=UTC)
    second = datetime(2026, 10, 21, 8, 0, 15, tzinfo=UTC)

    asyncio.run(worker.run_once(first))
    asyncio.run(worker.run_once(second))

    status = store.read()
    assert status.snapshot is not None
    assert status.snapshot.collected_at == first
    assert status.snapshot.feed_timestamp == 1_792_563_112
    assert status.last_attempt_at == second
    assert status.last_successful_response_at == second
    assert status.snapshot.feed_age_seconds(second) > status.snapshot.feed_age_seconds(first)


def test_worker_fetch_failure_preserves_status_and_records_sanitized_error() -> None:
    store = InMemoryOperationalStatusStore("vbb_gtfs_rt")
    source = SequenceSource([_updated(_status_snapshot()), RuntimeError("private URL")])
    worker = TripUpdateIngestionWorker(
        source=source,
        estimator=EmptyEstimator(),
        publisher=AsyncQueuePositionEventPublisher(asyncio.Queue()),
        operational_status_store=store,
    )
    first = datetime(2026, 10, 21, 8, 0, tzinfo=UTC)
    attempted = datetime(2026, 10, 21, 8, 1, tzinfo=UTC)

    asyncio.run(worker.run_once(first))
    with pytest.raises(RuntimeError):
        asyncio.run(worker.run_once(attempted))

    status = store.read()
    assert status.snapshot is not None
    assert status.snapshot.collected_at == first
    assert status.last_attempt_at == attempted
    assert status.last_error_type == "RuntimeError"
    assert "private URL" not in repr(status)


def test_worker_keeps_operational_snapshot_when_position_estimation_fails() -> None:
    store = InMemoryOperationalStatusStore("vbb_gtfs_rt")
    source = SequenceSource([_updated(_status_snapshot())])
    worker = TripUpdateIngestionWorker(
        source=source,
        estimator=FailingEstimator(),
        publisher=AsyncQueuePositionEventPublisher(asyncio.Queue()),
        operational_status_store=store,
    )
    observed_at = datetime(2026, 10, 21, 8, 0, tzinfo=UTC)

    with pytest.raises(RuntimeError):
        asyncio.run(worker.run_once(observed_at))

    status = store.read()
    assert status.snapshot is not None
    assert status.snapshot.collected_at == observed_at
    assert status.snapshot.trip_updates[0].schedule_relationship is (
        TripScheduleRelationship.CANCELED
    )
