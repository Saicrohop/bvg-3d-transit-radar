"""Isolated FastAPI service for local static-GTFS journey planning."""

from __future__ import annotations

from collections import OrderedDict
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from datetime import date
import logging
from pathlib import Path
import threading
from typing import Annotated, Any

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from pydantic import (
    AfterValidator,
    BaseModel,
    ConfigDict,
    Field,
    field_validator,
    model_validator,
)
from starlette.concurrency import run_in_threadpool
from starlette.middleware.gzip import GZipMiddleware
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from bvg_radar.planning.catalog import StopCatalog
from bvg_radar.planning.departure_board import BoardRow, departure_board
from bvg_radar.planning.estimated_transfers import estimate_transfers
from bvg_radar.planning.journey_search import FoundJourneys, JourneySearch, SearchOptions
from bvg_radar.planning.local_gtfs import (
    DirectScheduledJourney,
    LocalGtfsDataError,
    LocalGtfsSchedulePlanner,
    OPERATION_UNCONFIRMED_MESSAGE,
    ScheduledJourney,
    ScheduledLeg,
    ScheduledPathStop,
    ScheduledTransfer,
    UnsupportedFrequencyService,
    UnsupportedStopLocation,
)
from bvg_radar.planning.modes import route_mode
from bvg_radar.planning.snapshot import (
    ServiceDateOutOfCoverage,
    SnapshotMetadata,
    SnapshotUnavailable,
    load_snapshot_metadata,
    require_service_date_coverage,
)
from bvg_radar.planning.stations import Station, build_station_directory


# The local website (Vite dev and preview ports) calls the planner from a browser.
PLANNER_CORS_ORIGINS = (
    "http://localhost:5173",
    "http://127.0.0.1:5173",
    "http://localhost:5175",
    "http://127.0.0.1:5175",
)
_INTERNAL_MESSAGE = "Internal server error"
_DEFAULT_GTFS_DIRECTORY = Path("data/gtfs-static/GTFS")
_GZIP_MINIMUM_SIZE_BYTES = 1024
_STOP_NOT_FOUND = "stop_not_found"
_STOP_NOT_BOARDABLE = "stop_not_boardable"
_GTFS_TIME_PATTERN = r"^[0-9]{1,3}:[0-5][0-9]:[0-5][0-9]$"
_LOGGER = logging.getLogger(__name__)
# A client asks for the alternatives right after the same search without them.
_KEPT_SEARCHES = 8


class _SanitizedServerErrorBoundary:
    """Prevent Starlette's sanitized 500 from being re-raised to Uvicorn."""

    def __init__(self, app: ASGIApp) -> None:
        self._app = app

    def __getattr__(self, name: str) -> Any:
        return getattr(self._app, name)

    async def __call__(
        self,
        scope: Scope,
        receive: Receive,
        send: Send,
    ) -> None:
        if scope["type"] != "http":
            await self._app(scope, receive, send)
            return

        response_started = False

        async def track_response_start(message: Message) -> None:
            nonlocal response_started
            if message["type"] == "http.response.start":
                response_started = True
            await send(message)

        try:
            await self._app(scope, receive, track_response_start)
        except Exception:
            if response_started:
                return
            fallback = JSONResponse(
                status_code=500,
                content=_error_body("internal_error", _INTERNAL_MESSAGE),
            )
            await fallback(scope, receive, send)


class _StopSearchRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    query: str = Field(min_length=2, max_length=80, strict=True)
    limit: int = Field(default=20, ge=1, le=50, strict=True)

    @field_validator("query", mode="before")
    @classmethod
    def trim_query(cls, value: Any) -> Any:
        return value.strip() if isinstance(value, str) else value


def _not_blank(value: str) -> str:
    if not value.strip():
        raise ValueError("stop and station IDs must not be blank")
    return value


def _real_date(value: str) -> str:
    try:
        date.fromisoformat(value)
    except ValueError as error:
        raise ValueError("service_date must be a real calendar date") from error
    return value


_GtfsId = Annotated[str, Field(min_length=1, strict=True), AfterValidator(_not_blank)]
_ServiceDate = Annotated[
    str,
    Field(pattern=r"^[0-9]{4}-[0-9]{2}-[0-9]{2}$", strict=True),
    AfterValidator(_real_date),
]
_GtfsTime = Annotated[str, Field(pattern=_GTFS_TIME_PATTERN, strict=True)]


class _JourneyRequest(BaseModel):
    """Each side names exactly one platform stop_id or one station_id.

    The time is either departure_after or arrival_by.
    """

    model_config = ConfigDict(extra="forbid")

    origin_stop_id: _GtfsId | None = None
    origin_station_id: _GtfsId | None = None
    destination_stop_id: _GtfsId | None = None
    destination_station_id: _GtfsId | None = None
    service_date: _ServiceDate
    departure_after: _GtfsTime | None = None
    arrival_by: _GtfsTime | None = None
    direct_limit: int = Field(default=5, ge=1, le=20, strict=True)
    include_alternatives: bool = Field(default=False, strict=True)
    fewer_changes: bool = Field(default=False, strict=True)
    without_bus: bool = Field(default=False, strict=True)
    estimated_transfers: bool = Field(default=False, strict=True)

    @model_validator(mode="after")
    def require_one_id_per_side(self) -> _JourneyRequest:
        for stop_id, station_id in (
            (self.origin_stop_id, self.origin_station_id),
            (self.destination_stop_id, self.destination_station_id),
        ):
            if (stop_id is None) == (station_id is None):
                raise ValueError("give exactly one stop_id or station_id per side")
        return self

    @model_validator(mode="after")
    def require_one_time(self) -> _JourneyRequest:
        if (self.departure_after is None) == (self.arrival_by is None):
            raise ValueError("give exactly one of departure_after and arrival_by")
        return self


class _DeparturesRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    station_id: _GtfsId
    service_date: _ServiceDate
    departure_after: _GtfsTime


class _StationDirectory:
    """Stations of one snapshot, in response order and indexed by station_id.

    A station answers to the id of every area joined in it, so an id saved
    before the areas were joined still works.
    """

    def __init__(self, stations: tuple[Station, ...]) -> None:
        self.stations = stations
        self._by_id = {
            station_id: station
            for station in stations
            for station_id in station.member_ids
        }

    def get(self, station_id: str) -> Station | None:
        return self._by_id.get(station_id)


def create_planner_app(
    gtfs_directory: Path = _DEFAULT_GTFS_DIRECTORY,
    manifest_path: Path | None = None,
    *,
    warm_on_startup: bool = False,
) -> _SanitizedServerErrorBoundary:
    """Create the planner API without starting realtime or database services.

    With ``warm_on_startup`` the catalog, planner, stop-time index, station
    directory and estimated changes are loaded before the server accepts
    connections. A missing or corrupt snapshot does not stop startup; requests
    then answer 503.
    """

    @asynccontextmanager
    async def lifespan(_: FastAPI) -> AsyncIterator[None]:
        if warm_on_startup:
            await run_in_threadpool(warm_caches)
        yield

    app = FastAPI(
        title="Static GTFS Planner",
        docs_url=None,
        redoc_url=None,
        openapi_url=None,
        lifespan=lifespan,
    )
    app.add_middleware(GZipMiddleware, minimum_size=_GZIP_MINIMUM_SIZE_BYTES)
    app.add_middleware(
        CORSMiddleware,
        allow_origins=list(PLANNER_CORS_ORIGINS),
        allow_methods=["GET", "POST"],
        allow_headers=["Accept", "Content-Type"],
    )
    app.state.gtfs_directory = Path(gtfs_directory)
    app.state.manifest_path = (
        Path(manifest_path)
        if manifest_path is not None
        else Path(gtfs_directory).parent / "manifest.json"
    )
    cache_lock = threading.Lock()
    cached_schedule_hash: str | None = None
    catalog: StopCatalog | None = None
    planner: LocalGtfsSchedulePlanner | None = None
    station_directory: _StationDirectory | None = None
    kept_searches: OrderedDict[tuple[str, ...], FoundJourneys] = OrderedDict()

    def forget_other_snapshot(schedule_hash: str) -> None:
        # Caller holds cache_lock.
        nonlocal cached_schedule_hash, catalog, planner, station_directory
        if cached_schedule_hash != schedule_hash:
            catalog = None
            planner = None
            station_directory = None
            cached_schedule_hash = schedule_hash

    def cached_planner() -> LocalGtfsSchedulePlanner:
        # Caller holds cache_lock.
        nonlocal planner
        if planner is None:
            planner = LocalGtfsSchedulePlanner(app.state.gtfs_directory)
        return planner

    def get_catalog(schedule_hash: str) -> StopCatalog:
        nonlocal catalog
        with cache_lock:
            forget_other_snapshot(schedule_hash)
            if catalog is None:
                catalog = StopCatalog(app.state.gtfs_directory / "stops.txt")
            return catalog

    def cached_station_directory() -> _StationDirectory:
        # Caller holds cache_lock. The planner gets the estimated changes with its
        # directory, for they are made from the stations.
        nonlocal station_directory
        if station_directory is None:
            schedule_planner = cached_planner()
            stops = schedule_planner.stop_records()
            served_route_ids = schedule_planner.served_route_ids_by_stop()
            stations = build_station_directory(
                stops, served_route_ids, schedule_planner.route_details
            )
            schedule_planner.set_estimated_transfers(
                estimate_transfers(
                    stations,
                    stops,
                    served_route_ids,
                    schedule_planner.route_details,
                    schedule_planner.official_transfers_from,
                )
            )
            station_directory = _StationDirectory(stations)
        return station_directory

    def get_planner(
        schedule_hash: str, *, with_estimates: bool = False
    ) -> LocalGtfsSchedulePlanner:
        with cache_lock:
            forget_other_snapshot(schedule_hash)
            if with_estimates:
                cached_station_directory()
            return cached_planner()

    def get_station_directory(schedule_hash: str) -> _StationDirectory:
        """One directory per snapshot serves /stations and station-id lookups."""
        with cache_lock:
            forget_other_snapshot(schedule_hash)
            return cached_station_directory()

    def warm_caches() -> None:
        try:
            metadata = load_snapshot_metadata(app.state.manifest_path)
            get_catalog(metadata.schedule_hash)
            get_planner(metadata.schedule_hash).warm_up()
            get_station_directory(metadata.schedule_hash)
        except (SnapshotUnavailable, LocalGtfsDataError):
            _LOGGER.warning(
                "Static GTFS snapshot unavailable; planner warm-up skipped"
            )

    def resolve_side(
        stop_id: str | None,
        station_id: str | None,
        schedule_hash: str,
        catalog_instance: StopCatalog,
    ) -> tuple[str, ...] | str:
        """Return the side's platform stop ids, or an error code."""
        if station_id is not None:
            station = get_station_directory(schedule_hash).get(station_id)
            return _STOP_NOT_FOUND if station is None else station.child_stop_ids
        assert stop_id is not None
        stop = catalog_instance.get_stop(stop_id)
        if stop is None:
            return _STOP_NOT_FOUND
        if stop.location_type != 0:
            return _STOP_NOT_BOARDABLE
        return (stop_id,)

    @app.exception_handler(RequestValidationError)
    async def request_validation_error_handler(
        request: Request,
        error: RequestValidationError,
    ) -> JSONResponse:
        del request
        malformed_json = any(
            detail.get("type") in {"json_invalid", "value_error.jsondecode"}
            for detail in error.errors()
        )
        status_code = 400 if malformed_json else 422
        code = "invalid_json" if malformed_json else "invalid_request"
        message = "Malformed JSON request" if malformed_json else "Invalid request"
        return JSONResponse(
            status_code=status_code,
            content={"error": {"code": code, "message": message}},
        )

    @app.exception_handler(Exception)
    async def unexpected_exception_handler(
        request: Request,
        error: Exception,
    ) -> JSONResponse:
        del error
        # This handler runs outside CORSMiddleware, so without these headers
        # the website could not read the 500 and would report the planner off.
        origin = request.headers.get("origin")
        headers = (
            {"Access-Control-Allow-Origin": origin, "Vary": "Origin"}
            if origin in PLANNER_CORS_ORIGINS
            else None
        )
        return JSONResponse(
            status_code=500,
            content=_error_body("internal_error", _INTERNAL_MESSAGE),
            headers=headers,
        )

    @app.post("/api/planner/stops/search", response_model=None)
    def search_stops(payload: _StopSearchRequest) -> JSONResponse:
        try:
            metadata = load_snapshot_metadata(app.state.manifest_path)
            matches = get_catalog(metadata.schedule_hash).search(
                payload.query,
                limit=payload.limit,
            )
            return JSONResponse(
                status_code=200,
                content={
                    "snapshot": {
                        "schedule_hash": metadata.schedule_hash,
                        "downloaded_at": metadata.downloaded_at,
                    },
                    "matches": [
                        {
                            "stop_id": stop.stop_id,
                            "stop_name": stop.stop_name,
                            "location_type": stop.location_type,
                            "parent_station_id": stop.parent_station_id,
                            "platform_code": stop.platform_code,
                        }
                        for stop in matches
                    ],
                },
            )
        except (SnapshotUnavailable, LocalGtfsDataError):
            return _error_response(
                503,
                "snapshot_unavailable",
                "Static GTFS snapshot is unavailable",
            )
        except Exception:
            return _error_response(500, "internal_error", _INTERNAL_MESSAGE)

    @app.get("/api/planner/stations", response_model=None)
    def list_stations() -> JSONResponse:
        try:
            metadata = load_snapshot_metadata(app.state.manifest_path)
            directory = get_station_directory(metadata.schedule_hash)
            return JSONResponse(
                status_code=200,
                content={
                    "snapshot": _serialize_snapshot(metadata),
                    "stations": [
                        _serialize_station(station) for station in directory.stations
                    ],
                },
            )
        except (SnapshotUnavailable, LocalGtfsDataError):
            return _error_response(
                503,
                "snapshot_unavailable",
                "Static GTFS snapshot is unavailable",
            )
        except Exception:
            return _error_response(500, "internal_error", _INTERNAL_MESSAGE)

    @app.post("/api/planner/journeys", response_model=None)
    def plan_journey(payload: _JourneyRequest) -> dict[str, Any] | JSONResponse:
        try:
            metadata = load_snapshot_metadata(app.state.manifest_path)
            require_service_date_coverage(
                metadata,
                date.fromisoformat(payload.service_date),
            )
            catalog_instance = get_catalog(metadata.schedule_hash)
            origin = resolve_side(
                payload.origin_stop_id,
                payload.origin_station_id,
                metadata.schedule_hash,
                catalog_instance,
            )
            destination = resolve_side(
                payload.destination_stop_id,
                payload.destination_station_id,
                metadata.schedule_hash,
                catalog_instance,
            )
        except ServiceDateOutOfCoverage:
            return _error_response(
                422,
                "service_date_out_of_coverage",
                "Service date is outside snapshot calendar coverage",
            )
        except (SnapshotUnavailable, LocalGtfsDataError):
            return _error_response(
                503,
                "snapshot_unavailable",
                "Static GTFS snapshot is unavailable",
            )
        except Exception:
            return _error_response(500, "internal_error", _INTERNAL_MESSAGE)
        if _STOP_NOT_FOUND in (origin, destination):
            return _error_response(404, _STOP_NOT_FOUND, "Stop not found")
        if _STOP_NOT_BOARDABLE in (origin, destination):
            return _error_response(
                422,
                _STOP_NOT_BOARDABLE,
                "Choose a boardable platform stop",
            )
        assert isinstance(origin, tuple) and isinstance(destination, tuple)
        service_date = date.fromisoformat(payload.service_date)
        try:
            schedule_planner = get_planner(
                metadata.schedule_hash, with_estimates=payload.estimated_transfers
            )
            search = JourneySearch(
                schedule_planner,
                metadata,
                origin=origin,
                destination=destination,
                options=SearchOptions(
                    fewer_changes=payload.fewer_changes,
                    without_bus=payload.without_bus,
                    estimated_transfers=payload.estimated_transfers,
                ),
            )
            search_key = (
                metadata.schedule_hash,
                payload.model_dump_json(exclude={"include_alternatives"}),
            )
            with cache_lock:
                found = kept_searches.get(search_key)
            if found is None:
                if payload.arrival_by is not None:
                    found = search.arriving(
                        service_date, payload.arrival_by, direct_limit=payload.direct_limit
                    )
                else:
                    assert payload.departure_after is not None
                    found = search.departing(
                        service_date, payload.departure_after, direct_limit=payload.direct_limit
                    )
                with cache_lock:
                    kept_searches[search_key] = found
                    if len(kept_searches) > _KEPT_SEARCHES:
                        kept_searches.popitem(last=False)

            def suggestion(journey: ScheduledJourney) -> dict[str, Any] | None:
                if len(journey.legs) < 2:
                    return None
                serialized = _serialize_transfer_suggestion(
                    journey, catalog_instance, schedule_planner
                )
                if payload.include_alternatives:
                    for leg_index, transfer in enumerate(serialized["transfers"], start=1):
                        transfer["if_missed"] = _serialize_after_missed(
                            search.after_missed(journey, leg_index),
                            journey.legs[leg_index].from_stop_id,
                            catalog_instance,
                            schedule_planner,
                        )
                return serialized

            other_ways: dict[str, Any] = {}
            if payload.include_alternatives:
                other_ways["other_ways"] = [
                    suggestion(journey) for journey in search.other_ways(found)
                ]
            return JSONResponse(
                status_code=200,
                content={
                    "snapshot": _serialize_snapshot(metadata),
                    "operation_confirmed": False,
                    "operation_message": OPERATION_UNCONFIRMED_MESSAGE,
                    "direct_journeys": [
                        _serialize_direct_journey(
                            journey, catalog_instance, schedule_planner
                        )
                        for journey in found.direct
                    ],
                    "transfer_suggestion": (
                        suggestion(found.changes[0]) if found.changes else None
                    ),
                    "later_transfer_suggestions": [
                        later
                        for journey in found.changes[1:]
                        if (later := suggestion(journey)) is not None
                    ],
                    **other_ways,
                },
            )
        except UnsupportedFrequencyService:
            return _error_response(
                422,
                "unsupported_frequency_service",
                "GTFS service type not supported",
            )
        except UnsupportedStopLocation:
            return _error_response(
                422,
                "stop_not_boardable",
                "Choose a boardable platform stop",
            )
        except LocalGtfsDataError:
            return _error_response(
                503,
                "snapshot_unavailable",
                "Static GTFS snapshot is unavailable",
            )
        except Exception:
            return _error_response(500, "internal_error", _INTERNAL_MESSAGE)

    @app.post("/api/planner/departures", response_model=None)
    def list_departures(payload: _DeparturesRequest) -> JSONResponse:
        try:
            metadata = load_snapshot_metadata(app.state.manifest_path)
            service_date = date.fromisoformat(payload.service_date)
            require_service_date_coverage(metadata, service_date)
            station = get_station_directory(metadata.schedule_hash).get(payload.station_id)
            if station is None:
                return _error_response(404, _STOP_NOT_FOUND, "Stop not found")
            catalog_instance = get_catalog(metadata.schedule_hash)
            schedule_planner = get_planner(metadata.schedule_hash)
            board = departure_board(
                schedule_planner,
                metadata,
                stop_ids=station.child_stop_ids,
                service_date=service_date,
                departure_after=payload.departure_after,
            )
            return JSONResponse(
                status_code=200,
                content={
                    "snapshot": _serialize_snapshot(metadata),
                    "operation_confirmed": False,
                    "operation_message": OPERATION_UNCONFIRMED_MESSAGE,
                    "within_the_hour": board.within_the_hour,
                    "rows": [
                        _serialize_board_row(row, catalog_instance, schedule_planner)
                        for row in board.rows
                    ],
                },
            )
        except ServiceDateOutOfCoverage:
            return _error_response(
                422,
                "service_date_out_of_coverage",
                "Service date is outside snapshot calendar coverage",
            )
        except UnsupportedFrequencyService:
            return _error_response(
                422,
                "unsupported_frequency_service",
                "GTFS service type not supported",
            )
        except (SnapshotUnavailable, LocalGtfsDataError):
            return _error_response(
                503,
                "snapshot_unavailable",
                "Static GTFS snapshot is unavailable",
            )
        except Exception:
            return _error_response(500, "internal_error", _INTERNAL_MESSAGE)

    return _SanitizedServerErrorBoundary(app)


def _error_body(code: str, message: str) -> dict[str, dict[str, str]]:
    return {"error": {"code": code, "message": message}}


def _error_response(status_code: int, code: str, message: str) -> JSONResponse:
    return JSONResponse(status_code=status_code, content=_error_body(code, message))


def _serialize_snapshot(metadata: SnapshotMetadata) -> dict[str, str]:
    return {
        "schedule_hash": metadata.schedule_hash,
        "downloaded_at": metadata.downloaded_at,
        "calendar_min_date": metadata.calendar_min_date.isoformat(),
        "calendar_max_date": metadata.calendar_max_date.isoformat(),
    }


def _serialize_station(station: Station) -> dict[str, Any]:
    other_station_ids = station.member_ids[1:]
    return {
        "station_id": station.station_id,
        "name": station.name,
        "child_stop_ids": list(station.child_stop_ids),
        "lines": [
            {"short_name": line.short_name, "mode": line.mode, "color": line.color}
            for line in station.lines
        ],
        # Only the few hundred joined stations carry these, to keep the list small.
        **({"other_station_ids": list(other_station_ids)} if other_station_ids else {}),
        **({"other_names": list(station.other_names)} if station.other_names else {}),
    }


def _serialize_board_row(
    row: BoardRow,
    catalog: StopCatalog,
    planner: LocalGtfsSchedulePlanner,
) -> dict[str, Any]:
    details = planner.route_details(row.route_id)
    stop = catalog.get_stop(row.stop_id)
    return {
        "route_short_name": row.route_short_name,
        "route_mode": route_mode(details.route_type),
        "route_color": details.color,
        "headsign": row.headsign,
        "stop_id": row.stop_id,
        "stop_name": row.stop_name,
        "platform_code": stop.platform_code if stop is not None else None,
        "departures": [
            {
                "service_date": departure.service_date.isoformat(),
                "departure_time": departure.departure_time,
                "trip_id": departure.trip_id,
            }
            for departure in row.departures
        ],
    }


def _serialize_route_and_path(
    planner: LocalGtfsSchedulePlanner,
    *,
    route_id: str,
    trip_id: str,
    from_stop_id: str,
    to_stop_id: str,
    departure_time: str,
) -> dict[str, Any]:
    details = planner.route_details(route_id)
    ride = {
        "trip_id": trip_id,
        "from_stop_id": from_stop_id,
        "to_stop_id": to_stop_id,
        "departure_time": departure_time,
    }
    path = planner.scheduled_path(**ride)
    track = planner.ride_shape(**ride)
    return {
        "agency_id": details.agency_id,
        "route_mode": route_mode(details.route_type),
        "route_color": details.color,
        "path_stops": [_serialize_path_stop(stop) for stop in path],
        # GeoJSON order; five decimals are about a metre.
        "shape": (
            None
            if track is None
            else [[round(lon, 5), round(lat, 5)] for lat, lon in track]
        ),
    }


def _serialize_path_stop(stop: ScheduledPathStop) -> dict[str, Any]:
    return {
        "stop_id": stop.stop_id,
        "stop_name": stop.stop_name,
        "lat": stop.lat,
        "lon": stop.lon,
        "arrival_time": stop.arrival_time,
        "departure_time": stop.departure_time,
    }


def _serialize_direct_journey(
    journey: DirectScheduledJourney,
    catalog: StopCatalog,
    planner: LocalGtfsSchedulePlanner,
) -> dict[str, Any]:
    origin_stop = catalog.get_stop(journey.origin_stop_id)
    destination_stop = catalog.get_stop(journey.destination_stop_id)
    return {
        "trip_id": journey.trip_id,
        "route_id": journey.route_id,
        "route_short_name": journey.route_short_name,
        "trip_headsign": journey.trip_headsign,
        "direction_id": journey.direction_id,
        "service_date": journey.service_date.isoformat(),
        "origin_stop_id": journey.origin_stop_id,
        "origin_stop_name": journey.origin_stop_name,
        "origin_platform_code": (
            origin_stop.platform_code if origin_stop is not None else None
        ),
        "destination_stop_id": journey.destination_stop_id,
        "destination_stop_name": journey.destination_stop_name,
        "destination_platform_code": (
            destination_stop.platform_code if destination_stop is not None else None
        ),
        "departure_time": journey.departure_time,
        "arrival_time": journey.arrival_time,
        "duration_seconds": journey.duration_seconds,
        "operation_confirmed": False,
        **_serialize_route_and_path(
            planner,
            route_id=journey.route_id,
            trip_id=journey.trip_id,
            from_stop_id=journey.origin_stop_id,
            to_stop_id=journey.destination_stop_id,
            departure_time=journey.departure_time,
        ),
    }


def _serialize_transfer_suggestion(
    journey: ScheduledJourney,
    catalog: StopCatalog,
    planner: LocalGtfsSchedulePlanner,
) -> dict[str, Any]:
    return {
        "service_date": journey.service_date.isoformat(),
        "departure_time": journey.departure_time,
        "arrival_time": journey.arrival_time,
        "duration_seconds": journey.duration_seconds,
        "legs": [_serialize_leg(leg, catalog, planner) for leg in journey.legs],
        "transfers": [_serialize_transfer(transfer) for transfer in journey.transfers],
        "operation_confirmed": False,
    }


def _serialize_after_missed(
    journey: ScheduledJourney | None,
    missed_stop_id: str,
    catalog: StopCatalog,
    planner: LocalGtfsSchedulePlanner,
) -> dict[str, Any] | None:
    if journey is None:
        return None
    first = journey.legs[0]
    from_stop = catalog.get_stop(first.from_stop_id)
    lines = []
    for leg in journey.legs:
        details = planner.route_details(leg.route_id)
        lines.append(
            {
                "route_short_name": leg.route_short_name,
                "route_mode": route_mode(details.route_type),
                "route_color": details.color,
            }
        )
    return {
        "service_date": journey.service_date.isoformat(),
        "departure_time": journey.departure_time,
        "arrival_time": journey.arrival_time,
        "from_stop_id": first.from_stop_id,
        "from_stop_name": first.from_stop_name,
        "from_platform_code": from_stop.platform_code if from_stop is not None else None,
        "lines": lines,
        # The change to another platform to board first is not one of the transfers.
        # Only a pair without a pathway and without a rule for every line has an estimate.
        "has_estimated_transfer": (
            first.from_stop_id != missed_stop_id
            and planner.estimated_transfer_seconds(missed_stop_id, first.from_stop_id)
            is not None
        )
        or any(transfer.estimated_seconds is not None for transfer in journey.transfers),
    }


def _serialize_leg(
    leg: ScheduledLeg,
    catalog: StopCatalog,
    planner: LocalGtfsSchedulePlanner,
) -> dict[str, Any]:
    from_stop = catalog.get_stop(leg.from_stop_id)
    to_stop = catalog.get_stop(leg.to_stop_id)
    return {
        "trip_id": leg.trip_id,
        "route_id": leg.route_id,
        "route_short_name": leg.route_short_name,
        "trip_headsign": leg.trip_headsign,
        "direction_id": leg.direction_id,
        "from_stop_id": leg.from_stop_id,
        "from_stop_name": leg.from_stop_name,
        "from_platform_code": (
            from_stop.platform_code if from_stop is not None else None
        ),
        "to_stop_id": leg.to_stop_id,
        "to_stop_name": leg.to_stop_name,
        "to_platform_code": to_stop.platform_code if to_stop is not None else None,
        "departure_time": leg.departure_time,
        "arrival_time": leg.arrival_time,
        "duration_seconds": leg.duration_seconds,
        **_serialize_route_and_path(
            planner,
            route_id=leg.route_id,
            trip_id=leg.trip_id,
            from_stop_id=leg.from_stop_id,
            to_stop_id=leg.to_stop_id,
            departure_time=leg.departure_time,
        ),
    }


def _serialize_transfer(transfer: ScheduledTransfer) -> dict[str, Any]:
    return {
        "from_stop_id": transfer.from_stop_id,
        "from_stop_name": transfer.from_stop_name,
        "to_stop_id": transfer.to_stop_id,
        "to_stop_name": transfer.to_stop_name,
        "transfer_type": transfer.transfer_type,
        "min_transfer_time_seconds": transfer.min_transfer_time_seconds,
        "scheduled_gap_seconds": transfer.scheduled_gap_seconds,
        "pathway_traversal_seconds": transfer.pathway_traversal_seconds,
        "pathway_stop_ids": list(transfer.pathway_stop_ids),
        "pathway_ids": list(transfer.pathway_ids),
        "pathway_modes": list(transfer.pathway_modes),
        "estimated_transfer_seconds": transfer.estimated_seconds,
    }
