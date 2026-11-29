import asyncio
import math
import os
from dataclasses import replace
from datetime import timedelta

import asyncpg
import pytest

from bvg_radar.realtime.benchmark import validate_local_database_url
from bvg_radar.realtime.models import (
    StopScheduleRelationship,
    StopTimeUpdate,
    TripUpdate,
)
from bvg_radar.realtime.postgis import PostgisTripPositionEstimator

pytestmark = pytest.mark.integration

CANDIDATE_SEGMENT_SQL = """
SELECT
    stop_time.trip_id,
    trip.route_id,
    trip.shape_id,
    stop_time.stop_id AS previous_stop_id,
    next_stop.stop_id AS next_stop_id,
    next_stop.stop_sequence AS next_stop_sequence,
    CURRENT_DATE AS service_date,
    (
        CURRENT_DATE
        + gtfs.gtfs_time_to_interval(stop_time.departure_time)
    ) AT TIME ZONE 'Europe/Berlin' AS departure_at,
    (
        CURRENT_DATE
        + gtfs.gtfs_time_to_interval(next_stop.arrival_time)
    ) AT TIME ZONE 'Europe/Berlin' AS next_arrival_at
FROM gtfs.stop_times AS stop_time
JOIN gtfs.trips AS trip ON trip.trip_id = stop_time.trip_id
JOIN LATERAL (
    SELECT
        following.stop_id,
        following.stop_sequence,
        following.shape_fraction,
        following.arrival_time
    FROM gtfs.stop_times AS following
    WHERE following.trip_id = stop_time.trip_id
      AND following.stop_sequence > stop_time.stop_sequence
    ORDER BY following.stop_sequence
    LIMIT 1
) AS next_stop ON TRUE
WHERE stop_time.shape_fraction IS NOT NULL
  AND next_stop.shape_fraction > stop_time.shape_fraction
  AND gtfs.gtfs_time_to_interval(next_stop.arrival_time)
      - gtfs.gtfs_time_to_interval(stop_time.departure_time)
      >= INTERVAL '2 minutes'
ORDER BY stop_time.trip_id, stop_time.stop_sequence
LIMIT 1;
"""

SKIPPED_STOP_CANDIDATE_SQL = """
SELECT
    previous.trip_id,
    trip.route_id,
    previous.stop_id AS previous_stop_id,
    previous.stop_sequence AS previous_stop_sequence,
    skipped.stop_id AS skipped_stop_id,
    skipped.stop_sequence AS skipped_stop_sequence,
    next_stop.stop_id AS served_next_stop_id,
    next_stop.stop_sequence AS served_next_stop_sequence,
    CURRENT_DATE AS service_date,
    (
        CURRENT_DATE
        + gtfs.gtfs_time_to_interval(previous.departure_time)
    ) AT TIME ZONE 'Europe/Berlin' AS previous_departure_at,
    (
        CURRENT_DATE
        + gtfs.gtfs_time_to_interval(skipped.arrival_time)
    ) AT TIME ZONE 'Europe/Berlin' AS skipped_arrival_at
FROM gtfs.stop_times AS previous
JOIN gtfs.trips AS trip ON trip.trip_id = previous.trip_id
JOIN LATERAL (
    SELECT
        candidate.stop_id,
        candidate.stop_sequence,
        candidate.arrival_time,
        candidate.shape_fraction
    FROM gtfs.stop_times AS candidate
    WHERE candidate.trip_id = previous.trip_id
      AND candidate.stop_sequence > previous.stop_sequence
    ORDER BY candidate.stop_sequence
    LIMIT 1
) AS skipped ON TRUE
JOIN LATERAL (
    SELECT
        candidate.stop_id,
        candidate.stop_sequence,
        candidate.shape_fraction
    FROM gtfs.stop_times AS candidate
    WHERE candidate.trip_id = previous.trip_id
      AND candidate.stop_sequence > skipped.stop_sequence
    ORDER BY candidate.stop_sequence
    LIMIT 1
) AS next_stop ON TRUE
WHERE previous.shape_fraction IS NOT NULL
  AND skipped.shape_fraction > previous.shape_fraction
  AND next_stop.shape_fraction > skipped.shape_fraction
  AND gtfs.gtfs_time_to_interval(skipped.arrival_time)
      > gtfs.gtfs_time_to_interval(previous.departure_time)
ORDER BY previous.trip_id, previous.stop_sequence
LIMIT 1;
"""


def _local_database_url() -> str:
    database_url = os.environ.get("BVG_DATABASE_URL")
    if not database_url:
        pytest.skip(
            "BVG_DATABASE_URL is not set; local PostGIS integration was not run"
        )

    try:
        return validate_local_database_url(database_url)
    except ValueError as error:
        pytest.fail(str(error), pytrace=False)


async def _exercise_real_postgis_adapter(database_url: str) -> None:
    connection = await asyncpg.connect(dsn=database_url, command_timeout=60)
    try:
        async with connection.transaction(readonly=True):
            candidate = await connection.fetchrow(CANDIDATE_SEGMENT_SQL)
            assert candidate is not None, (
                "no safe segment exists in the current GTFS snapshot"
            )

            observed_at = (
                candidate["departure_at"]
                + (candidate["next_arrival_at"] - candidate["departure_at"]) / 2
            )
            update = TripUpdate(
                entity_id="postgis-integration-probe",
                trip_id=str(candidate["trip_id"]),
                route_id=str(candidate["route_id"]),
                service_date=candidate["service_date"],
                trip_update_timestamp=int(observed_at.timestamp()),
                stop_time_updates=(
                    StopTimeUpdate(
                        stop_sequence=int(candidate["next_stop_sequence"]),
                        stop_id=str(candidate["next_stop_id"]),
                        arrival_time=None,
                        arrival_delay_seconds=120,
                        departure_time=None,
                        departure_delay_seconds=None,
                    ),
                ),
            )

            result = await PostgisTripPositionEstimator(connection).estimate(
                update,
                observed_at,
            )

            assert result is not None
            assert result.entity_id == "postgis-integration-probe"
            assert result.trip_id == candidate["trip_id"]
            assert result.route_id == candidate["route_id"]
            assert result.shape_id == candidate["shape_id"]
            assert result.previous_stop_id == candidate["previous_stop_id"]
            assert result.next_stop_id == candidate["next_stop_id"]
            assert result.delay_seconds == 120
            assert result.timing_source == "realtime_delay"
            assert result.trip_update_timestamp is not None
            assert int(result.trip_update_timestamp.timestamp()) == int(
                observed_at.timestamp()
            )
            assert result.service_date == candidate["service_date"]
            assert result.feed_timestamp is None
            assert result.is_estimated is True
            assert result.position_status == "estimated_from_trip_update"
            assert result.estimated_next_arrival == candidate[
                "next_arrival_at"
            ] + timedelta(seconds=120)
            assert result.observed_at == observed_at
            assert math.isfinite(result.longitude)
            assert math.isfinite(result.latitude)
            assert math.isfinite(result.bearing_degrees)
            assert math.isfinite(result.speed_mps)
            assert -180.0 <= result.longitude <= 180.0
            assert -90.0 <= result.latitude <= 90.0
            assert 0.0 <= result.bearing_degrees < 360.0
            assert result.speed_mps >= 0.0

            schedule_only_update = TripUpdate(
                entity_id="postgis-schedule-only-probe",
                trip_id=str(candidate["trip_id"]),
                route_id=str(candidate["route_id"]),
                service_date=candidate["service_date"],
                trip_update_timestamp=None,
                stop_time_updates=(),
            )
            schedule_only_result = await PostgisTripPositionEstimator(
                connection
            ).estimate(schedule_only_update, observed_at)

            assert schedule_only_result is not None
            assert schedule_only_result.timing_source == "schedule_only"
            assert schedule_only_result.delay_seconds is None
            assert schedule_only_result.trip_update_timestamp is None

            absolute_arrival = candidate["next_arrival_at"] + timedelta(seconds=90)
            absolute_time_update = TripUpdate(
                entity_id="postgis-absolute-time-probe",
                trip_id=str(candidate["trip_id"]),
                route_id=str(candidate["route_id"]),
                service_date=candidate["service_date"],
                trip_update_timestamp=int(observed_at.timestamp()),
                stop_time_updates=(
                    StopTimeUpdate(
                        stop_sequence=int(candidate["next_stop_sequence"]),
                        stop_id=str(candidate["next_stop_id"]),
                        arrival_time=int(absolute_arrival.timestamp()),
                        arrival_delay_seconds=None,
                        departure_time=None,
                        departure_delay_seconds=None,
                    ),
                ),
            )
            absolute_time_result = await PostgisTripPositionEstimator(
                connection
            ).estimate(absolute_time_update, observed_at)

            assert absolute_time_result is not None
            assert absolute_time_result.timing_source == "absolute_realtime_time"
            assert absolute_time_result.delay_seconds == 90
            assert absolute_time_result.estimated_next_arrival == absolute_arrival

            batch_results = await PostgisTripPositionEstimator(
                connection,
                batch_size=3,
            ).estimate_many(
                (update, schedule_only_update, absolute_time_update),
                observed_at,
            )

            assert len(batch_results) == 3
            assert (
                replace(
                    batch_results[0],
                    vehicle_category=None,
                    route_short_name=None,
                )
                == result
            )
            assert (
                replace(
                    batch_results[1],
                    vehicle_category=None,
                    route_short_name=None,
                )
                == schedule_only_result
            )
            assert (
                replace(
                    batch_results[2],
                    vehicle_category=None,
                    route_short_name=None,
                )
                == absolute_time_result
            )
    finally:
        await connection.close()


def test_realtime_adapter_estimates_a_position_with_local_postgis() -> None:
    asyncio.run(_exercise_real_postgis_adapter(_local_database_url()))


async def _exercise_skipped_stop_is_not_reported_as_next_stop(
    database_url: str,
    identifier_field: str,
) -> None:
    connection = await asyncpg.connect(dsn=database_url, command_timeout=60)
    try:
        async with connection.transaction(readonly=True):
            candidate = await connection.fetchrow(SKIPPED_STOP_CANDIDATE_SQL)
            assert candidate is not None, "no three-stop increasing-shape segment exists"

            observed_at = candidate["previous_departure_at"] + (
                candidate["skipped_arrival_at"]
                - candidate["previous_departure_at"]
            ) / 2
            stop_sequence = (
                int(candidate["skipped_stop_sequence"])
                if identifier_field == "stop_sequence"
                else None
            )
            stop_id = (
                str(candidate["skipped_stop_id"])
                if identifier_field == "stop_id"
                else None
            )

            def update_for(relationship: StopScheduleRelationship) -> TripUpdate:
                return TripUpdate(
                    entity_id=f"skipped-stop-{identifier_field}",
                    trip_id=str(candidate["trip_id"]),
                    route_id=str(candidate["route_id"]),
                    service_date=candidate["service_date"],
                    trip_update_timestamp=None,
                    stop_time_updates=(
                        StopTimeUpdate(
                            stop_sequence=stop_sequence,
                            stop_id=stop_id,
                            arrival_time=None,
                            arrival_delay_seconds=None,
                            departure_time=None,
                            departure_delay_seconds=None,
                            schedule_relationship=relationship,
                        ),
                    ),
                )

            estimator = PostgisTripPositionEstimator(connection)
            skipped_update = update_for(StopScheduleRelationship.SKIPPED)
            skipped_single = await estimator.estimate(skipped_update, observed_at)
            skipped_batch = await estimator.estimate_many(
                (skipped_update,), observed_at
            )
            assert skipped_single is not None
            assert skipped_batch and skipped_batch[0].next_stop_id == candidate[
                "served_next_stop_id"
            ]
            assert skipped_single.next_stop_id == candidate["served_next_stop_id"]
            assert skipped_single.next_stop_id != candidate["skipped_stop_id"]

            no_data_update = update_for(StopScheduleRelationship.NO_DATA)
            no_data_single = await estimator.estimate(no_data_update, observed_at)
            no_data_batch = await estimator.estimate_many((no_data_update,), observed_at)
            assert no_data_single is not None
            assert no_data_batch
            assert no_data_single.next_stop_id == candidate["skipped_stop_id"]
            assert no_data_batch[0].next_stop_id == candidate["skipped_stop_id"]
            assert no_data_single.timing_source == "schedule_only"
            assert no_data_batch[0].timing_source == "schedule_only"
    finally:
        await connection.close()


@pytest.mark.parametrize("identifier_field", ["stop_sequence", "stop_id"])
def test_postgis_estimators_skip_only_explicitly_unserved_stops(
    identifier_field: str,
) -> None:
    asyncio.run(
        _exercise_skipped_stop_is_not_reported_as_next_stop(
            _local_database_url(),
            identifier_field,
        )
    )
