from dataclasses import dataclass, field
from datetime import date
from enum import Enum


class TripScheduleRelationship(str, Enum):
    """Normalized GTFS-RT TripDescriptor schedule relationships."""

    SCHEDULED = "SCHEDULED"
    ADDED = "ADDED"
    UNSCHEDULED = "UNSCHEDULED"
    CANCELED = "CANCELED"
    REPLACEMENT = "REPLACEMENT"
    DUPLICATED = "DUPLICATED"
    DELETED = "DELETED"
    NEW = "NEW"
    UNKNOWN = "UNKNOWN"


class StopScheduleRelationship(str, Enum):
    """Normalized GTFS-RT StopTimeUpdate schedule relationships."""

    SCHEDULED = "SCHEDULED"
    SKIPPED = "SKIPPED"
    NO_DATA = "NO_DATA"
    UNSCHEDULED = "UNSCHEDULED"
    UNKNOWN = "UNKNOWN"


class GtfsRealtimeFetchStatus(str, Enum):
    """Whether a source returned a decoded snapshot or HTTP not-modified."""

    UPDATED = "UPDATED"
    NOT_MODIFIED = "NOT_MODIFIED"


_NON_TIMING_STOP_RELATIONSHIPS = frozenset(
    {
        StopScheduleRelationship.SKIPPED,
        StopScheduleRelationship.NO_DATA,
        StopScheduleRelationship.UNSCHEDULED,
        StopScheduleRelationship.UNKNOWN,
    }
)


@dataclass(frozen=True, slots=True)
class StopTimeUpdate:
    """A normalized GTFS-RT update for one scheduled stop."""

    stop_sequence: int | None
    stop_id: str | None
    arrival_time: int | None
    arrival_delay_seconds: int | None
    departure_time: int | None
    departure_delay_seconds: int | None
    schedule_relationship: StopScheduleRelationship = (
        StopScheduleRelationship.SCHEDULED
    )

    def to_estimator_payload(self) -> dict[str, int | str]:
        values: dict[str, int | str | None] = {
            "stop_sequence": self.stop_sequence,
            "stop_id": self.stop_id,
        }
        if self.schedule_relationship is not StopScheduleRelationship.SCHEDULED:
            values["schedule_relationship"] = self.schedule_relationship.value
        if self.schedule_relationship not in _NON_TIMING_STOP_RELATIONSHIPS:
            values.update(
                {
                    "arrival_time": self.arrival_time,
                    "arrival_delay_seconds": self.arrival_delay_seconds,
                    "departure_time": self.departure_time,
                    "departure_delay_seconds": self.departure_delay_seconds,
                }
            )
        return {key: value for key, value in values.items() if value is not None}


@dataclass(frozen=True, slots=True)
class TripUpdate:
    """A GTFS-RT TripUpdate independent of its Protobuf transport encoding."""

    entity_id: str
    trip_id: str | None
    route_id: str | None
    service_date: date | None
    trip_update_timestamp: int | None
    stop_time_updates: tuple[StopTimeUpdate, ...]
    schedule_relationship: TripScheduleRelationship = (
        TripScheduleRelationship.SCHEDULED
    )
    start_time: str | None = None

    @property
    def is_static_schedule_matchable(self) -> bool:
        return (
            self.schedule_relationship is TripScheduleRelationship.SCHEDULED
            and bool(self.trip_id)
            and bool(self.route_id)
            and self.service_date is not None
        )


@dataclass(frozen=True, slots=True)
class DeletedFeedEntity:
    """The stable identifier of a GTFS-RT entity explicitly deleted by its feed."""

    entity_id: str


@dataclass(frozen=True, slots=True)
class AlertPeriod:
    """A GTFS-Realtime interval with an inclusive start and exclusive end."""

    start: int | None
    end: int | None
    is_parseable: bool = True

    @property
    def is_valid(self) -> bool:
        return (
            self.is_parseable
            and (self.start is not None or self.end is not None)
            and all(
                value is None or (type(value) is int and value >= 0)
                for value in (self.start, self.end)
            )
            and (self.start is None or self.end is None or self.start <= self.end)
        )

    def contains(self, other: AlertPeriod) -> bool:
        return (
            self.is_valid
            and other.is_valid
            and (self.start is None or (other.start is not None and self.start <= other.start))
            and (self.end is None or (other.end is not None and other.end <= self.end))
        )


@dataclass(frozen=True, slots=True)
class TranslatedText:
    text: str
    language: str | None


@dataclass(frozen=True, slots=True)
class AlertTripSelector:
    trip_id: str | None = None
    route_id: str | None = None
    start_date: str | None = None
    start_time: str | None = None
    schedule_relationship: TripScheduleRelationship | None = None


@dataclass(frozen=True, slots=True)
class AlertInformedEntity:
    agency_id: str | None = None
    route_id: str | None = None
    route_type: int | None = None
    direction_id: int | None = None
    stop_id: str | None = None
    trip: AlertTripSelector | None = None


@dataclass(frozen=True, slots=True)
class GtfsRealtimeAlert:
    entity_id: str
    active_periods: tuple[AlertPeriod, ...]
    communication_periods: tuple[AlertPeriod, ...]
    impact_periods: tuple[AlertPeriod, ...]
    informed_entities: tuple[AlertInformedEntity, ...]
    cause: str | None
    cause_value: int | None
    effect: str | None
    effect_value: int | None
    severity_level: str | None
    severity_value: int | None
    url: tuple[TranslatedText, ...]
    header_text: tuple[TranslatedText, ...]
    description_text: tuple[TranslatedText, ...]
    tts_header_text: tuple[TranslatedText, ...]
    tts_description_text: tuple[TranslatedText, ...]
    cause_detail: tuple[TranslatedText, ...]
    effect_detail: tuple[TranslatedText, ...]
    image_alternative_text: tuple[TranslatedText, ...]

    @property
    def impact_periods_within_communication_period(self) -> bool | None:
        if not self.communication_periods or not self.impact_periods:
            return None
        return all(
            any(communication.contains(impact) for communication in self.communication_periods)
            for impact in self.impact_periods
        )


@dataclass(frozen=True, slots=True)
class GtfsRealtimeEntityCounts:
    total_entities: int = 0
    trip_updates: int = 0
    vehicle_positions: int = 0
    alerts: int = 0
    deleted_entities: int = 0
    unclassified: int = 0

    def __post_init__(self) -> None:
        if any(
            type(value) is not int or value < 0
            for value in (
                self.total_entities,
                self.trip_updates,
                self.vehicle_positions,
                self.alerts,
                self.deleted_entities,
                self.unclassified,
            )
        ):
            raise ValueError("GTFS-RT entity counts must be nonnegative integers")


@dataclass(frozen=True, slots=True)
class GtfsRealtimeSnapshot:
    """One successfully decoded GTFS-Realtime feed snapshot."""

    feed_timestamp: int | None
    trip_updates: tuple[TripUpdate, ...]
    deleted_entities: tuple[DeletedFeedEntity, ...] = ()
    alerts: tuple[GtfsRealtimeAlert, ...] = ()
    entity_counts: GtfsRealtimeEntityCounts = field(
        default_factory=GtfsRealtimeEntityCounts
    )


@dataclass(frozen=True, slots=True)
class GtfsRealtimeFetchResult:
    """Result of one conditional GTFS-Realtime fetch."""

    status: GtfsRealtimeFetchStatus
    snapshot: GtfsRealtimeSnapshot | None

    def __post_init__(self) -> None:
        has_updated_snapshot = (
            self.status is GtfsRealtimeFetchStatus.UPDATED
            and self.snapshot is not None
        )
        is_not_modified = (
            self.status is GtfsRealtimeFetchStatus.NOT_MODIFIED
            and self.snapshot is None
        )
        if not (has_updated_snapshot or is_not_modified):
            raise ValueError("fetch status and snapshot contradict each other")
