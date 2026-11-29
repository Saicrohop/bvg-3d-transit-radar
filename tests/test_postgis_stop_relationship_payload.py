import asyncio
import json
from datetime import date, datetime, timezone

from bvg_radar.realtime.models import (
    StopScheduleRelationship,
    StopTimeUpdate,
    TripUpdate,
)
from bvg_radar.realtime.postgis import PostgisTripPositionEstimator


class RecordingEstimatorConnection:
    def __init__(self) -> None:
        self.single_arguments: tuple[object, ...] | None = None
        self.batch_arguments: tuple[object, ...] | None = None

    async def fetchrow(self, _query: str, *arguments: object) -> None:
        self.single_arguments = arguments
        return None

    async def fetch(self, _query: str, *arguments: object) -> list[object]:
        self.batch_arguments = arguments
        return []


def test_single_and_batch_estimators_preserve_stop_relationships_in_sql_payloads() -> None:
    connection = RecordingEstimatorConnection()
    estimator = PostgisTripPositionEstimator(connection)
    update = TripUpdate(
        entity_id="entity-42",
        trip_id="trip-42",
        route_id="route-7",
        service_date=date(2026, 10, 21),
        trip_update_timestamp=None,
        stop_time_updates=(
            StopTimeUpdate(
                stop_sequence=3,
                stop_id="stop-skipped",
                arrival_time=None,
                arrival_delay_seconds=None,
                departure_time=None,
                departure_delay_seconds=None,
                schedule_relationship=StopScheduleRelationship.SKIPPED,
            ),
            StopTimeUpdate(
                stop_sequence=4,
                stop_id="stop-no-data",
                arrival_time=1_792_576_200,
                arrival_delay_seconds=90,
                departure_time=None,
                departure_delay_seconds=None,
                schedule_relationship=StopScheduleRelationship.NO_DATA,
            ),
        ),
    )
    observed_at = datetime(2026, 10, 21, 8, 0, tzinfo=timezone.utc)

    asyncio.run(estimator.estimate(update, observed_at))
    asyncio.run(estimator.estimate_many((update,), observed_at))

    assert connection.single_arguments is not None
    single_payload = json.loads(str(connection.single_arguments[3]))
    assert single_payload == [
        {
            "stop_sequence": 3,
            "stop_id": "stop-skipped",
            "schedule_relationship": "SKIPPED",
        },
        {
            "stop_sequence": 4,
            "stop_id": "stop-no-data",
            "schedule_relationship": "NO_DATA",
        },
    ]

    assert connection.batch_arguments is not None
    batch_payload = json.loads(str(connection.batch_arguments[1]))
    assert batch_payload[0]["stop_time_updates"] == single_payload


def test_non_scheduled_stop_relationships_omit_realtime_timings_and_empty_stop_id() -> None:
    from google.transit import gtfs_realtime_pb2
    from bvg_radar.realtime.normalization import trip_updates_from_feed

    unscheduled = StopTimeUpdate(
        stop_sequence=5,
        stop_id="stop-unscheduled",
        arrival_time=1_792_576_200,
        arrival_delay_seconds=30,
        departure_time=1_792_576_260,
        departure_delay_seconds=30,
        schedule_relationship=StopScheduleRelationship.UNSCHEDULED,
    )
    unknown = StopTimeUpdate(
        stop_sequence=6,
        stop_id="stop-unknown",
        arrival_time=1_792_576_300,
        arrival_delay_seconds=45,
        departure_time=None,
        departure_delay_seconds=None,
        schedule_relationship=StopScheduleRelationship.UNKNOWN,
    )
    assert unscheduled.to_estimator_payload() == {
        "stop_sequence": 5,
        "stop_id": "stop-unscheduled",
        "schedule_relationship": "UNSCHEDULED",
    }
    assert unknown.to_estimator_payload() == {
        "stop_sequence": 6,
        "stop_id": "stop-unknown",
        "schedule_relationship": "UNKNOWN",
    }

    feed = gtfs_realtime_pb2.FeedMessage()
    feed.header.gtfs_realtime_version = "2.0"
    entity = feed.entity.add()
    entity.id = "entity-empty-stop"
    entity.trip_update.trip.trip_id = "trip-1"
    entity.trip_update.trip.route_id = "route-1"
    entity.trip_update.trip.start_date = "20261021"
    empty_stop = entity.trip_update.stop_time_update.add()
    empty_stop.stop_id = ""
    updates = trip_updates_from_feed(feed)
    assert len(updates) == 1
    assert updates[0].stop_time_updates == ()

