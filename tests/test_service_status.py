from datetime import UTC, date, datetime

from bvg_radar.realtime.models import (
    AlertInformedEntity,
    AlertPeriod,
    DeletedFeedEntity,
    GtfsRealtimeAlert,
    GtfsRealtimeEntityCounts,
    GtfsRealtimeSnapshot,
    StopScheduleRelationship,
    StopTimeUpdate,
    TripScheduleRelationship,
    TripUpdate,
)
from bvg_radar.realtime.service_status import (
    InMemoryOperationalStatusStore,
    build_operational_status_snapshot,
)


COLLECTED_AT = datetime(2026, 10, 21, 8, 0, tzinfo=UTC)


def _alert(entity_id: str = "alert-1") -> GtfsRealtimeAlert:
    return GtfsRealtimeAlert(
        entity_id=entity_id,
        active_periods=(AlertPeriod(1_792_563_000, 1_792_564_000),),
        communication_periods=(AlertPeriod(1_792_563_000, 1_792_565_000),),
        impact_periods=(AlertPeriod(1_792_563_300, 1_792_564_300),),
        informed_entities=(AlertInformedEntity(route_id="route-7"),),
        cause="CONSTRUCTION",
        cause_value=10,
        effect="DETOUR",
        effect_value=4,
        severity_level="WARNING",
        severity_value=3,
        url=(),
        header_text=(),
        description_text=(),
        tts_header_text=(),
        tts_description_text=(),
        cause_detail=(),
        effect_detail=(),
        image_alternative_text=(),
    )


def _snapshot(feed_timestamp: int | None) -> GtfsRealtimeSnapshot:
    canceled = TripUpdate(
        entity_id="entity-canceled",
        trip_id="trip-canceled",
        route_id="route-7",
        service_date=date(2026, 10, 21),
        trip_update_timestamp=feed_timestamp,
        stop_time_updates=(),
        schedule_relationship=TripScheduleRelationship.CANCELED,
        start_time="08:03:00",
    )
    skipped = TripUpdate(
        entity_id="entity-skipped",
        trip_id="trip-42",
        route_id="route-7",
        service_date=date(2026, 10, 21),
        trip_update_timestamp=feed_timestamp,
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
            StopTimeUpdate(
                stop_sequence=4,
                stop_id="stop-4",
                arrival_time=None,
                arrival_delay_seconds=None,
                departure_time=None,
                departure_delay_seconds=None,
                schedule_relationship=StopScheduleRelationship.NO_DATA,
            ),
        ),
    )
    scheduled = TripUpdate(
        entity_id="entity-scheduled",
        trip_id="trip-scheduled",
        route_id="route-7",
        service_date=date(2026, 10, 21),
        trip_update_timestamp=feed_timestamp,
        stop_time_updates=(),
    )
    return GtfsRealtimeSnapshot(
        feed_timestamp=feed_timestamp,
        trip_updates=(canceled, skipped, scheduled),
        deleted_entities=(DeletedFeedEntity("deleted-entity"),),
        alerts=(_alert(),),
        entity_counts=GtfsRealtimeEntityCounts(
            total_entities=5,
            trip_updates=3,
            vehicle_positions=0,
            alerts=1,
            deleted_entities=1,
            unclassified=0,
        ),
    )


def test_operational_projection_keeps_only_explicit_non_normal_states() -> None:
    status = build_operational_status_snapshot(
        _snapshot(1_792_563_112),
        source_id="vbb_gtfs_rt",
        collected_at=COLLECTED_AT,
    )

    assert status.source_id == "vbb_gtfs_rt"
    assert status.feed_timestamp == 1_792_563_112
    assert status.collected_at == COLLECTED_AT
    assert [update.schedule_relationship for update in status.trip_updates] == [
        TripScheduleRelationship.CANCELED,
        TripScheduleRelationship.SCHEDULED,
    ]
    assert status.trip_updates[1].stop_time_updates[0].schedule_relationship is (
        StopScheduleRelationship.SKIPPED
    )
    assert status.trip_updates[1].stop_time_updates[1].schedule_relationship is (
        StopScheduleRelationship.NO_DATA
    )
    assert status.service_alerts == (_alert(),)
    assert status.deleted_entities == (DeletedFeedEntity("deleted-entity"),)
    assert status.entity_counts.alerts == 1
    assert not hasattr(status, "service_is_normal")


def test_operational_store_does_not_treat_an_empty_status_set_as_normal() -> None:
    store = InMemoryOperationalStatusStore(source_id="vbb_gtfs_rt")
    empty = GtfsRealtimeSnapshot(
        feed_timestamp=1_792_563_112,
        trip_updates=(),
        entity_counts=GtfsRealtimeEntityCounts(
            total_entities=4,
            trip_updates=4,
            vehicle_positions=0,
            alerts=0,
            deleted_entities=0,
            unclassified=0,
        ),
    )

    store.accept_snapshot(empty, collected_at=COLLECTED_AT)
    read = store.read()

    assert read.snapshot is not None
    assert read.snapshot.trip_updates == ()
    assert read.snapshot.service_alerts == ()
    assert read.last_successful_response_at == COLLECTED_AT
    assert read.snapshot.collected_at == COLLECTED_AT


def test_not_modified_updates_check_time_without_refreshing_feed_age() -> None:
    store = InMemoryOperationalStatusStore(source_id="vbb_gtfs_rt")
    store.accept_snapshot(_snapshot(1_792_563_112), collected_at=COLLECTED_AT)
    checked_at = datetime(2026, 10, 21, 8, 0, 15, tzinfo=UTC)

    store.record_not_modified(checked_at)
    read = store.read()

    assert read.last_attempt_at == checked_at
    assert read.last_successful_response_at == checked_at
    assert read.snapshot is not None
    assert read.snapshot.collected_at == COLLECTED_AT
    assert read.snapshot.feed_timestamp == 1_792_563_112
    assert read.snapshot.feed_age_seconds(checked_at) > 0


def test_fetch_failure_preserves_last_status_and_exposes_only_error_type() -> None:
    store = InMemoryOperationalStatusStore(source_id="vbb_gtfs_rt")
    store.accept_snapshot(_snapshot(1_792_563_112), collected_at=COLLECTED_AT)
    attempted_at = datetime(2026, 10, 21, 8, 1, tzinfo=UTC)

    store.record_failure(attempted_at, RuntimeError("secret url value"))
    read = store.read()

    assert read.snapshot is not None
    assert read.snapshot.feed_timestamp == 1_792_563_112
    assert read.last_attempt_at == attempted_at
    assert read.last_error_type == "RuntimeError"
    assert "secret" not in repr(read)
    assert read.last_successful_response_at == COLLECTED_AT


def test_older_full_snapshot_does_not_replace_newer_operational_status() -> None:
    store = InMemoryOperationalStatusStore(source_id="vbb_gtfs_rt")
    store.accept_snapshot(_snapshot(1_792_563_112), collected_at=COLLECTED_AT)

    accepted = store.accept_snapshot(
        _snapshot(1_792_563_100),
        collected_at=datetime(2026, 10, 21, 8, 0, 20, tzinfo=UTC),
    )

    assert accepted is False
    assert store.read().snapshot is not None
    assert store.read().snapshot.feed_timestamp == 1_792_563_112
    assert store.read().out_of_order_snapshots == 1
