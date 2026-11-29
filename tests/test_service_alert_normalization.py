from google.transit import gtfs_realtime_pb2

from bvg_radar.realtime.models import (
    AlertInformedEntity,
    AlertPeriod,
    AlertTripSelector,
    GtfsRealtimeAlert,
    GtfsRealtimeEntityCounts,
    GtfsRealtimeSnapshot,
    TranslatedText,
)
from bvg_radar.realtime.normalization import snapshot_from_feed


def _encode_varint(value: int) -> bytes:
    encoded = bytearray()
    while value > 0x7F:
        encoded.append((value & 0x7F) | 0x80)
        value >>= 7
    encoded.append(value)
    return bytes(encoded)


def _encode_length_delimited(field_number: int, payload: bytes) -> bytes:
    return (
        _encode_varint((field_number << 3) | 2)
        + _encode_varint(len(payload))
        + payload
    )


def _encode_varint_field(field_number: int, value: int) -> bytes:
    return _encode_varint(field_number << 3) + _encode_varint(value)


def test_normalizes_alert_periods_targets_text_and_counts_without_reinterpreting_scope() -> None:
    feed = gtfs_realtime_pb2.FeedMessage()
    feed.header.timestamp = 1_792_563_112
    entity = feed.entity.add()
    entity.id = "alert-42"
    alert = entity.alert
    alert.cause = gtfs_realtime_pb2.Alert.CONSTRUCTION
    alert.effect = gtfs_realtime_pb2.Alert.DETOUR
    alert.severity_level = gtfs_realtime_pb2.Alert.WARNING
    alert.active_period.add(start=1_792_563_000, end=1_792_564_000)
    route_target = alert.informed_entity.add()
    route_target.route_id = "route-7"
    route_target.direction_id = 1
    trip_target = alert.informed_entity.add()
    trip_target.stop_id = "stop-3"
    trip_target.trip.trip_id = "trip-42"
    trip_target.trip.route_id = "route-7"
    trip_target.trip.start_date = "20261021"
    trip_target.trip.start_time = "08:03:00"
    header = alert.header_text.translation.add()
    header.text = "Diversion near Central Station"
    header.language = "en"
    description = alert.description_text.translation.add()
    description.text = "Board at the temporary stop."
    description.language = "en"

    communication = gtfs_realtime_pb2.TimeRange(start=1_792_563_000, end=1_792_565_000)
    impact = gtfs_realtime_pb2.TimeRange(start=1_792_563_300, end=1_792_564_300)
    cause_detail = gtfs_realtime_pb2.TranslatedString()
    cause_detail.translation.add(text="Track maintenance", language="en")
    effect_detail = gtfs_realtime_pb2.TranslatedString()
    effect_detail.translation.add(text="Trams use a temporary stop", language="en")
    image_alternative_text = gtfs_realtime_pb2.TranslatedString()
    image_alternative_text.translation.add(text="Temporary stop sign", language="en")
    alert.MergeFromString(
        _encode_length_delimited(2, communication.SerializeToString())
        + _encode_length_delimited(3, impact.SerializeToString())
        + _encode_length_delimited(16, image_alternative_text.SerializeToString())
        + _encode_length_delimited(17, cause_detail.SerializeToString())
        + _encode_length_delimited(18, effect_detail.SerializeToString())
    )

    snapshot = snapshot_from_feed(feed)

    assert snapshot.entity_counts == GtfsRealtimeEntityCounts(
        total_entities=1,
        trip_updates=0,
        vehicle_positions=0,
        alerts=1,
        deleted_entities=0,
        unclassified=0,
    )
    assert snapshot.alerts == (
        GtfsRealtimeAlert(
            entity_id="alert-42",
            active_periods=(AlertPeriod(1_792_563_000, 1_792_564_000),),
            communication_periods=(AlertPeriod(1_792_563_000, 1_792_565_000),),
            impact_periods=(AlertPeriod(1_792_563_300, 1_792_564_300),),
            informed_entities=(
                AlertInformedEntity(route_id="route-7", direction_id=1),
                AlertInformedEntity(
                    stop_id="stop-3",
                    trip=AlertTripSelector(
                        trip_id="trip-42",
                        route_id="route-7",
                        start_date="20261021",
                        start_time="08:03:00",
                    ),
                ),
            ),
            cause="CONSTRUCTION",
            cause_value=gtfs_realtime_pb2.Alert.CONSTRUCTION,
            effect="DETOUR",
            effect_value=gtfs_realtime_pb2.Alert.DETOUR,
            severity_level="WARNING",
            severity_value=gtfs_realtime_pb2.Alert.WARNING,
            url=(),
            header_text=(TranslatedText("Diversion near Central Station", "en"),),
            description_text=(TranslatedText("Board at the temporary stop.", "en"),),
            tts_header_text=(),
            tts_description_text=(),
            cause_detail=(TranslatedText("Track maintenance", "en"),),
            effect_detail=(TranslatedText("Trams use a temporary stop", "en"),),
            image_alternative_text=(TranslatedText("Temporary stop sign", "en"),),
        ),
    )
    assert snapshot.alerts[0].impact_periods_within_communication_period is True


def test_preserves_unknown_alert_enum_values_and_incomplete_unscoped_alerts() -> None:
    feed = gtfs_realtime_pb2.FeedMessage()
    entity = feed.entity.add()
    entity.id = "alert-future"
    entity.alert.MergeFromString(
        _encode_varint_field(6, 99) + _encode_varint_field(7, 98)
    )

    snapshot = snapshot_from_feed(feed)

    assert snapshot.alerts == (
        GtfsRealtimeAlert(
            entity_id="alert-future",
            active_periods=(),
            communication_periods=(),
            impact_periods=(),
            informed_entities=(),
            cause=None,
            cause_value=99,
            effect=None,
            effect_value=98,
            severity_level=None,
            severity_value=None,
            url=(),
            header_text=(),
            description_text=(),
            tts_header_text=(),
            tts_description_text=(),
            cause_detail=(),
            effect_detail=(),
            image_alternative_text=(),
        ),
    )
    assert snapshot.alerts[0].impact_periods_within_communication_period is None


def test_keeps_feed_entity_tombstones_separate_from_trip_cancellation() -> None:
    feed = gtfs_realtime_pb2.FeedMessage()
    entity = feed.entity.add()
    entity.id = "deleted-entity"
    entity.is_deleted = True

    snapshot = snapshot_from_feed(feed)

    assert snapshot.deleted_entities[0].entity_id == "deleted-entity"
    assert snapshot.alerts == ()
    assert snapshot.trip_updates == ()
    assert snapshot.entity_counts.deleted_entities == 1


def test_alert_period_requires_one_boundary_but_allows_open_ranges() -> None:
    assert AlertPeriod(None, None).is_valid is False
    assert AlertPeriod(None, 1_792_564_000).is_valid is True
    assert AlertPeriod(1_792_563_000, None).is_valid is True
    assert AlertPeriod(1_792_563_000, 1_792_563_000).is_valid is True
    assert AlertPeriod(1_792_564_000, 1_792_563_000).is_valid is False
    assert AlertPeriod(-1, 1_792_564_000).is_valid is False
    assert AlertPeriod(
        1_792_563_000,
        1_792_564_000,
        is_parseable=False,
    ).is_valid is False


def test_alert_period_containment_respects_inclusive_start_exclusive_end() -> None:
    communication = AlertPeriod(100, 200)

    assert communication.contains(AlertPeriod(100, 200))
    assert communication.contains(AlertPeriod(100, 150))
    assert communication.contains(AlertPeriod(150, 200))
    assert not communication.contains(AlertPeriod(99, 100))
    assert not communication.contains(AlertPeriod(200, 201))
    assert not AlertPeriod(100, 100).contains(AlertPeriod(100, 101))


def test_unrepresentable_alert_timestamp_is_preserved_as_unparseable() -> None:
    feed = gtfs_realtime_pb2.FeedMessage()
    entity = feed.entity.add()
    entity.id = "alert-unrepresentable-period"
    entity.alert.active_period.add(start=(1 << 64) - 1)

    period = snapshot_from_feed(feed).alerts[0].active_periods[0]

    assert period.start == (1 << 64) - 1
    assert period.is_parseable is False
    assert period.is_valid is False


def test_malformed_unknown_alert_period_is_retained_as_unparseable() -> None:
    feed = gtfs_realtime_pb2.FeedMessage()
    entity = feed.entity.add()
    entity.id = "alert-malformed-period"
    entity.alert.MergeFromString(_encode_length_delimited(2, b"\x0a\xff"))

    period = snapshot_from_feed(feed).alerts[0].communication_periods[0]

    assert period.is_parseable is False
    assert period.is_valid is False


def test_absent_alerts_do_not_create_a_normal_service_assertion() -> None:
    snapshot = GtfsRealtimeSnapshot(feed_timestamp=None, trip_updates=())

    assert snapshot.alerts == ()
    assert snapshot.entity_counts.alerts == 0
    assert not hasattr(snapshot, "service_is_normal")
