"""Opt-in checks against the installed real VBB static GTFS snapshot.

Skipped unless BVG_PLANNER_REAL_SNAPSHOT=1 and data/gtfs-static/GTFS exists.
Loading and warming the snapshot takes about a minute and a lot of memory, so
the planner is built once per module.
"""

import asyncio
import gzip
import json
import math
import os
import time
from collections.abc import Iterator
from dataclasses import dataclass
from datetime import date, datetime, timedelta
from pathlib import Path

import httpx2
import pytest

from bvg_radar.planning import api
from bvg_radar.planning.departure_board import departure_board
from bvg_radar.planning.journey_search import (
    FoundJourneys,
    JourneySearch,
    SearchOptions,
    service_days_between,
)
from bvg_radar.planning.local_gtfs import (
    DirectScheduledJourney,
    LocalGtfsSchedulePlanner,
    ScheduledJourney,
    gtfs_time_on,
    scheduled_instant,
)
from bvg_radar.planning.modes import route_mode
from bvg_radar.planning.snapshot import SnapshotMetadata, load_snapshot_metadata
from bvg_radar.planning.stations import Station, build_station_directory

SNAPSHOT_DIRECTORY = Path(__file__).resolve().parents[1] / "data" / "gtfs-static" / "GTFS"
MANIFEST_PATH = SNAPSHOT_DIRECTORY.parent / "manifest.json"
STATIONS_GZIP_BUDGET_BYTES = 1_500_000
NOLLENDORFPLATZ = "de:11000:900056102"
ALEXANDERPLATZ = "de:11000:900100003"
ALEXANDERPLATZ_TRAM = "de:11000:900100005"
BRANDENBURGER_TOR = "S+U Brandenburger Tor (Berlin)"
QUERY_COUNT = 20
P95_BUDGET_SECONDS = 2.0
OPTIONS_P95_BUDGET_SECONDS = 3.0
BOARD_BUDGET_SECONDS = 0.2
FEWER_CHANGES_MARGIN = timedelta(minutes=30)
FARTHEST_TRACK_END_METRES = 150.0
METRES_PER_DEGREE = 111_195.0

HAUPTBAHNHOF = "de:11000:900003201"
ZOOLOGISCHER_GARTEN = "de:11000:900023201"
FLUGHAFEN_BER = "de:12061:900260009"
POTSDAM_HAUPTBAHNHOF = "de:12054:900230999"
# Short and long, with and without a direct line, from every side of the city.
PAIRS = {
    "Nollendorfplatz - Alexanderplatz": (NOLLENDORFPLATZ, ALEXANDERPLATZ),
    "Osloer Str. - Flughafen BER": ("de:11000:900009202", FLUGHAFEN_BER),
    "Koepenick - Rathaus Spandau": ("de:11000:900180001", "de:11000:900029302"),
    "Potsdam Luisenplatz - Hermannplatz": ("de:12054:900230017", "de:11000:900078101"),
    "Alt-Tegel - Erkner": ("de:11000:900089301", "de:12067:900310004"),
    "Hauptbahnhof - Flughafen BER": (HAUPTBAHNHOF, FLUGHAFEN_BER),
    "Zoologischer Garten - Potsdam Hbf": (ZOOLOGISCHER_GARTEN, POTSDAM_HAUPTBAHNHOF),
    "Alexanderplatz - Wannsee": (ALEXANDERPLATZ, "de:11000:900053301"),
    "Hoenow - Rathaus Steglitz": ("de:11000:900175010", "de:11000:900062202"),
    "Buch - Alt-Mariendorf": ("de:11000:900135001", "de:11000:900070301"),
    "Frohnau - Schoeneweide": ("de:11000:900092201", "de:11000:900192001"),
    "Alt-Kladow - Hauptbahnhof": ("de:11000:900039102", HAUPTBAHNHOF),
    "Alt-Mueggelheim - Alexanderplatz": ("de:11000:900184002", ALEXANDERPLATZ),
    "Maerkisches Zentrum - Zoologischer Garten": ("de:11000:900096303", ZOOLOGISCHER_GARTEN),
    "Antonplatz - Turmstr.": ("de:11000:900140011", "de:11000:900003104"),
    "Marzahn - Dahlem-Dorf": ("de:11000:900170001", "de:11000:900051303"),
    "Rudow - Gesundbrunnen": ("de:11000:900083201", "de:11000:900007102"),
    "Flughafen BER - Potsdam Hbf": (FLUGHAFEN_BER, POTSDAM_HAUPTBAHNHOF),
    "Potsdam Campus Jungfernsee - Babelsberg": ("de:12054:900230200", "de:12054:900230000"),
    "Lichtenrade - Pankow": ("de:11000:900074201", "de:11000:900130002"),
}


@dataclass(frozen=True)
class Kind:
    """One way of asking, the same for all pairs."""

    time: str
    is_arrival: bool = False
    options: SearchOptions = SearchOptions()
    p95_budget_seconds: float = OPTIONS_P95_BUDGET_SECONDS


KINDS = {
    "departing": Kind("08:00:00", p95_budget_seconds=P95_BUDGET_SECONDS),
    "fewer changes": Kind("08:00:00", options=SearchOptions(fewer_changes=True)),
    "without buses": Kind("08:00:00", options=SearchOptions(without_bus=True)),
    "arriving": Kind("09:00:00", is_arrival=True),
    "arriving, fewer changes": Kind(
        "09:00:00", is_arrival=True, options=SearchOptions(fewer_changes=True)
    ),
    "late evening": Kind("23:50:00"),
}


@dataclass(frozen=True)
class Answer:
    found: FoundJourneys
    seconds: float


# By kind, then by pair.
Answers = dict[str, dict[str, Answer]]
Journey = DirectScheduledJourney | ScheduledJourney


def _service_date() -> date | None:
    """First Tuesday two weeks into the installed timetable, past the holidays."""
    if not MANIFEST_PATH.is_file():
        return None
    manifest = json.loads(MANIFEST_PATH.read_text(encoding="utf-8"))
    earliest = date.fromisoformat(manifest["calendar_min_date"]) + timedelta(days=14)
    return earliest + timedelta(days=(1 - earliest.weekday()) % 7)


OPTED_IN = os.environ.get("BVG_PLANNER_REAL_SNAPSHOT") == "1"
# Read only when asked for: a broken manifest must not stop the default run.
SERVICE_DATE = _service_date() if OPTED_IN else None

pytestmark = pytest.mark.skipif(
    not OPTED_IN
    or not SNAPSHOT_DIRECTORY.is_dir()
    or SERVICE_DATE is None,
    reason="set BVG_PLANNER_REAL_SNAPSHOT=1 with data/gtfs-static/GTFS installed",
)


@pytest.fixture(scope="module")
def planner() -> LocalGtfsSchedulePlanner:
    instance = LocalGtfsSchedulePlanner(SNAPSHOT_DIRECTORY)
    instance.warm_up()
    return instance


@pytest.fixture(scope="module")
def metadata() -> SnapshotMetadata:
    return load_snapshot_metadata(MANIFEST_PATH)


@pytest.fixture(scope="module")
def stations(planner: LocalGtfsSchedulePlanner) -> dict[str, Station]:
    """Every id of a station, those of the areas joined in it too."""
    return {
        member_id: station
        for station in build_station_directory(
            planner.stop_records(),
            planner.served_route_ids_by_stop(),
            planner.route_details,
        )
        for member_id in station.member_ids
    }


@pytest.fixture(scope="module")
def answers(
    planner: LocalGtfsSchedulePlanner,
    metadata: SnapshotMetadata,
    stations: dict[str, Station],
) -> Answers:
    """Every search once, for all the checks below."""
    # Kind by kind: the planner remembers its last destinations, and one pair asked
    # several times in a row would be faster than a passenger's first search.
    return {
        name: {
            pair: _answer(planner, metadata, stations[origin], stations[destination], kind)
            for pair, (origin, destination) in PAIRS.items()
        }
        for name, kind in KINDS.items()
    }


def _answer(
    planner: LocalGtfsSchedulePlanner,
    metadata: SnapshotMetadata,
    origin: Station,
    destination: Station,
    kind: Kind,
) -> Answer:
    started = time.perf_counter()
    search = JourneySearch(
        planner,
        metadata,
        origin=origin.child_stop_ids,
        destination=destination.child_stop_ids,
        options=kind.options,
    )
    ask = search.arriving if kind.is_arrival else search.departing
    found = ask(SERVICE_DATE, kind.time, direct_limit=5)
    return Answer(found, time.perf_counter() - started)


def _journeys(found: FoundJourneys) -> list[Journey]:
    return [*found.direct, *found.changes]


def _departure(journey: Journey) -> datetime:
    return scheduled_instant(journey.service_date, journey.departure_time)


def _arrival(journey: Journey) -> datetime:
    return scheduled_instant(journey.service_date, journey.arrival_time)


def _route_ids(journey: Journey) -> list[str]:
    if isinstance(journey, DirectScheduledJourney):
        return [journey.route_id]
    return [leg.route_id for leg in journey.legs]


def _rides(journey: Journey) -> Iterator[tuple[str, str, str, str]]:
    """Trip, first stop, last stop and departure of each ride."""
    if isinstance(journey, DirectScheduledJourney):
        yield (
            journey.trip_id,
            journey.origin_stop_id,
            journey.destination_stop_id,
            journey.departure_time,
        )
        return
    for leg in journey.legs:
        yield leg.trip_id, leg.from_stop_id, leg.to_stop_id, leg.departure_time


def _metres_between(one: tuple[float, float], other: tuple[float, float]) -> float:
    north = (other[0] - one[0]) * METRES_PER_DEGREE
    east = (other[1] - one[1]) * METRES_PER_DEGREE * math.cos(math.radians(one[0]))
    return math.hypot(north, east)


def _query_times() -> list[str]:
    span_minutes = (22 - 6) * 60
    minutes = [
        6 * 60 + round(index * span_minutes / (QUERY_COUNT - 1))
        for index in range(QUERY_COUNT)
    ]
    return [f"{value // 60:02d}:{value % 60:02d}:00" for value in minutes]


def test_station_query_p95_under_two_seconds(
    planner: LocalGtfsSchedulePlanner,
) -> None:
    stations = {
        station.station_id: station
        for station in build_station_directory(
            planner.stop_records(),
            planner.served_route_ids_by_stop(),
            planner.route_details,
        )
    }
    nollendorfplatz = stations[NOLLENDORFPLATZ].child_stop_ids
    alexanderplatz = stations[ALEXANDERPLATZ].child_stop_ids

    durations: list[float] = []
    direct_route_names: set[str | None] = set()
    earliest_found = 0
    for index, departure_after in enumerate(_query_times()):
        origins, destinations = (
            (nollendorfplatz, alexanderplatz)
            if index % 2 == 0
            else (alexanderplatz, nollendorfplatz)
        )
        started = time.perf_counter()
        direct = planner.find_direct_journeys_between(
            origin_stop_ids=origins,
            destination_stop_ids=destinations,
            service_date=SERVICE_DATE,
            departure_after=departure_after,
        )
        earliest = planner.find_earliest_journey_between(
            origin_stop_ids=origins,
            destination_stop_ids=destinations,
            service_date=SERVICE_DATE,
            departure_after=departure_after,
        )
        durations.append(time.perf_counter() - started)
        direct_route_names.update(journey.route_short_name for journey in direct)
        earliest_found += earliest is not None

    ordered = sorted(durations)
    p95 = ordered[math.ceil(0.95 * len(ordered)) - 1]
    print(
        f"\nstation query (direct + earliest) over {len(ordered)} runs: "
        f"p95={p95:.3f}s max={ordered[-1]:.3f}s "
        f"median={ordered[len(ordered) // 2]:.3f}s "
        f"origins/destinations={len(nollendorfplatz)}/{len(alexanderplatz)} platforms "
        f"earliest_found={earliest_found} direct_routes={sorted(filter(None, direct_route_names))}"
    )

    assert p95 <= P95_BUDGET_SECONDS
    assert "U2" in direct_route_names


def test_next_journeys_with_a_change_under_two_seconds(
    planner: LocalGtfsSchedulePlanner,
) -> None:
    stations = build_station_directory(
        planner.stop_records(),
        planner.served_route_ids_by_stop(),
        planner.route_details,
    )
    origins = next(s for s in stations if s.station_id == NOLLENDORFPLATZ).child_stop_ids
    destinations = next(s for s in stations if s.name == BRANDENBURGER_TOR).child_stop_ids

    durations: list[float] = []
    for departure_after in _query_times():
        started = time.perf_counter()
        journeys = planner.find_next_journeys_between(
            origin_stop_ids=origins,
            destination_stop_ids=destinations,
            service_date=SERVICE_DATE,
            departure_after=departure_after,
            limit=4,
        )
        durations.append(time.perf_counter() - started)
        assert len(journeys) == 4
        departures = [journey.departure_time for journey in journeys]
        arrivals = [journey.arrival_time for journey in journeys]
        assert departures == sorted(set(departures))
        assert arrivals == sorted(arrivals)

    ordered = sorted(durations)
    p95 = ordered[math.ceil(0.95 * len(ordered)) - 1]
    print(f"\nnext four with a change: p95={p95:.3f}s max={ordered[-1]:.3f}s")
    assert p95 <= P95_BUDGET_SECONDS


def test_tram_stop_of_alexanderplatz_leads_to_the_direct_u2(
    planner: LocalGtfsSchedulePlanner,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(api, "LocalGtfsSchedulePlanner", lambda directory: planner)
    app = api.create_planner_app(SNAPSHOT_DIRECTORY, MANIFEST_PATH)

    async def search() -> httpx2.Response:
        transport = httpx2.ASGITransport(app=app, raise_app_exceptions=False)
        async with httpx2.AsyncClient(
            transport=transport, base_url="http://planner.test"
        ) as client:
            return await client.post(
                "/api/planner/journeys",
                json={
                    "origin_station_id": ALEXANDERPLATZ_TRAM,
                    "destination_station_id": NOLLENDORFPLATZ,
                    "service_date": SERVICE_DATE.isoformat(),
                    "departure_after": "12:03:00",
                },
            )

    response = asyncio.run(search())

    assert response.status_code == 200
    assert "U2" in {
        journey["route_short_name"] for journey in response.json()["direct_journeys"]
    }


def test_stations_payload_under_budget(
    planner: LocalGtfsSchedulePlanner,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # Reuse the module's warmed planner instead of loading the snapshot again.
    monkeypatch.setattr(api, "LocalGtfsSchedulePlanner", lambda directory: planner)
    app = api.create_planner_app(SNAPSHOT_DIRECTORY, MANIFEST_PATH)

    async def fetch() -> httpx2.Response:
        transport = httpx2.ASGITransport(app=app, raise_app_exceptions=False)
        async with httpx2.AsyncClient(
            transport=transport, base_url="http://planner.test"
        ) as client:
            return await client.get(
                "/api/planner/stations", headers={"Accept-Encoding": "gzip"}
            )

    started = time.perf_counter()
    response = asyncio.run(fetch())
    elapsed = time.perf_counter() - started

    assert response.status_code == 200
    assert response.headers["content-encoding"] == "gzip"
    body = response.content
    compressed_size = len(gzip.compress(body))
    stations = {station["station_id"]: station for station in response.json()["stations"]}
    print(
        f"\n/stations: {len(stations)} stations, raw={len(body)} bytes, "
        f"gzip={compressed_size} bytes (budget {STATIONS_GZIP_BUDGET_BYTES}), "
        f"wire={response.headers.get('content-length')} bytes, first call {elapsed:.2f}s"
    )

    assert compressed_size <= STATIONS_GZIP_BUDGET_BYTES
    nollendorfplatz_lines = stations[NOLLENDORFPLATZ]["lines"]
    assert {"short_name": "U2", "mode": "u_bahn"} in [
        {"short_name": line["short_name"], "mode": line["mode"]}
        for line in nollendorfplatz_lines
    ]


@pytest.mark.parametrize("name", KINDS)
def test_twenty_pairs_answer_in_time(name: str, answers: Answers) -> None:
    by_time = sorted(answers[name].items(), key=lambda item: item[1].seconds)
    seconds = [answer.seconds for _, answer in by_time]
    p95 = seconds[math.ceil(0.95 * len(seconds)) - 1]
    slowest = ", ".join(
        f"{pair} {answer.seconds:.2f}s" for pair, answer in reversed(by_time[-3:])
    )
    print(
        f"\n{name} at {KINDS[name].time}, {len(seconds)} pairs: p95={p95:.2f}s "
        f"max={seconds[-1]:.2f}s median={seconds[len(seconds) // 2]:.2f}s; slowest: {slowest}"
    )
    assert p95 <= KINDS[name].p95_budget_seconds


def test_the_pairs_have_answers(answers: Answers) -> None:
    """The checks below would say nothing about empty answers."""
    without_answer = {
        name: [pair for pair, answer in by_pair.items() if not _journeys(answer.found)]
        for name, by_pair in answers.items()
    }
    print(f"\nwithout an answer: {without_answer}")
    # Without buses some have none: a stop with only buses, a line replaced by buses that
    # day, a pier that the timetable does not link to the trains.
    assert len(without_answer.pop("without buses")) <= len(PAIRS) // 4
    assert not any(without_answer.values()), without_answer


def test_nothing_leaves_after_the_latest_departure_and_arrives_in_time(
    planner: LocalGtfsSchedulePlanner,
    metadata: SnapshotMetadata,
    stations: dict[str, Station],
    answers: Answers,
) -> None:
    wanted = scheduled_instant(SERVICE_DATE, KINDS["arriving"].time)
    later: dict[str, list[ScheduledJourney]] = {}
    for pair, answer in answers["arriving"].items():
        journeys = _journeys(answer.found)
        assert all(_arrival(journey) <= wanted for journey in journeys), pair
        after = max(map(_departure, journeys)) + timedelta(seconds=1)
        origin, destination = PAIRS[pair]
        later[pair] = [
            journey
            for day in service_days_between(metadata, SERVICE_DATE, after, wanted)
            for journey in planner.find_next_journeys_between(
                origin_stop_ids=stations[origin].child_stop_ids,
                destination_stop_ids=stations[destination].child_stop_ids,
                service_date=day,
                departure_after=gtfs_time_on(day, after),
                arrive_by=gtfs_time_on(day, wanted),
                limit=1,
            )
        ]
    assert not any(later.values()), later


def test_without_buses_no_ride_is_a_bus(
    planner: LocalGtfsSchedulePlanner, answers: Answers
) -> None:
    def bus_rides(name: str) -> int:
        return sum(
            route_mode(planner.route_details(route_id).route_type) == "bus"
            for answer in answers[name].values()
            for journey in _journeys(answer.found)
            for route_id in _route_ids(journey)
        )

    print(f"\nbus rides in the ordinary answers: {bus_rides('departing')}")
    assert bus_rides("departing") > 0
    assert bus_rides("without buses") == 0


@pytest.mark.parametrize(
    ("name", "ordinary"),
    [("fewer changes", "departing"), ("arriving, fewer changes", "arriving")],
)
def test_fewer_changes_cost_at_most_half_an_hour(
    name: str, ordinary: str, answers: Answers
) -> None:
    def behind(journey: Journey, fastest: list[Journey]) -> timedelta:
        if KINDS[name].is_arrival:
            return max(map(_departure, fastest)) - _departure(journey)
        return _arrival(journey) - min(map(_arrival, fastest))

    costs: dict[str, tuple[int, int, int]] = {}
    for pair, answer in answers[name].items():
        fastest = answers[ordinary][pair].found
        found = answer.found
        if any(
            behind(journey, _journeys(fastest)) <= FEWER_CHANGES_MARGIN
            for journey in found.direct
        ):
            assert not found.changes, f"{pair}: a change beside a good direct journey"
            continue
        assert found.changes, f"{pair}: only direct journeys, all far behind the fastest"
        first = found.changes[0]
        cost = behind(first, _journeys(fastest))
        assert cost <= FEWER_CHANGES_MARGIN, f"{pair}: {cost} behind the fastest"
        changes = [len(journey.transfers) for journey in found.changes]
        assert max(changes) == changes[0] <= len(fastest.changes[0].transfers), pair
        costs[pair] = (
            len(fastest.changes[0].transfers),
            changes[0],
            round(cost.total_seconds() / 60),
        )
    fewer = {pair: cost for pair, cost in costs.items() if cost[1] < cost[0]}
    print(
        f"\n{name}: {len(answers[name]) - len(costs)} pairs with direct journeys alone, "
        f"{len(fewer)} with fewer changes (before, after, minutes behind): {fewer}"
    )
    assert fewer


def test_every_ride_has_a_track_between_its_stops(
    planner: LocalGtfsSchedulePlanner, answers: Answers
) -> None:
    places = {stop.stop_id: (stop.lat, stop.lon) for stop in planner.stop_records()}
    rides = {
        ride
        for by_pair in answers.values()
        for answer in by_pair.values()
        for journey in _journeys(answer.found)
        for ride in _rides(journey)
    }
    farthest = 0.0
    wrong: list[tuple[object, ...]] = []
    for ride in sorted(rides):
        trip_id, from_stop_id, to_stop_id, departure_time = ride
        track = planner.ride_shape(
            trip_id=trip_id,
            from_stop_id=from_stop_id,
            to_stop_id=to_stop_id,
            departure_time=departure_time,
        )
        if track is None:
            wrong.append((*ride, "no track"))
            continue
        metres = max(
            _metres_between(places[from_stop_id], track[0]),
            _metres_between(places[to_stop_id], track[-1]),
        )
        farthest = max(farthest, metres)
        if metres > FARTHEST_TRACK_END_METRES:
            wrong.append((*ride, metres))
    print(f"\ntracks: {len(rides)} rides, farthest end {farthest:.0f} m from its stop")
    assert not wrong


def test_boards_of_the_big_stations_in_time(
    planner: LocalGtfsSchedulePlanner,
    metadata: SnapshotMetadata,
    stations: dict[str, Station],
) -> None:
    durations: dict[tuple[str, str], float] = {}
    for departure_after in ("08:00:00", "17:00:00", "23:50:00"):
        for station_id in (ALEXANDERPLATZ, HAUPTBAHNHOF, ZOOLOGISCHER_GARTEN):
            station = stations[station_id]
            started = time.perf_counter()
            board = departure_board(
                planner,
                metadata,
                stop_ids=station.child_stop_ids,
                service_date=SERVICE_DATE,
                departure_after=departure_after,
            )
            durations[station.name, departure_after] = time.perf_counter() - started
            assert board.rows
    print("\nboards: " + ", ".join(
        f"{name} {at} {seconds * 1000:.0f}ms" for (name, at), seconds in durations.items()
    ))
    assert max(durations.values()) <= BOARD_BUDGET_SECONDS
