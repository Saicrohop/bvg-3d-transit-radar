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
from collections.abc import Callable, Iterator
from dataclasses import dataclass
from datetime import date, datetime, timedelta
from pathlib import Path
from typing import Any

import httpx2
import pytest

from bvg_radar.planning import api
from bvg_radar.planning.journey_search import service_days_between
from bvg_radar.planning.local_gtfs import (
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
ARRIVAL_WINDOW = timedelta(hours=4)
FARTHEST_TRACK_END_METRES = 150.0
METRES_PER_DEGREE = 111_195.0
FARTHEST_ESTIMATED_CHANGE_METRES = 500.0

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


Json = dict[str, Any]
# As the site asks for 09:00: to the end of the minute.
ARRIVE_BY_NINE = "09:00:59"
AS_THE_SITE: Json = {"estimated_transfers": True}


@dataclass(frozen=True)
class Kind:
    """One way of asking, the same for all pairs: what the request says besides them."""

    fields: Json
    p95_budget_seconds: float | None = OPTIONS_P95_BUDGET_SECONDS

    @property
    def is_arrival(self) -> bool:
        return "arrival_by" in self.fields

    @property
    def with_estimates(self) -> bool:
        return "estimated_transfers" in self.fields

    @property
    def is_ordinary(self) -> bool:
        """As the site asks when no option is chosen."""
        return self.with_estimates and len(self.fields) == 2

    @property
    def asked_time(self) -> str:
        if self.is_arrival:
            return f"arriving by {self.fields['arrival_by']}"
        return f"leaving at {self.fields['departure_after']}"


KINDS = {
    "departing": Kind({"departure_after": "08:00:00", **AS_THE_SITE}, P95_BUDGET_SECONDS),
    "fewer changes": Kind({"departure_after": "08:00:00", "fewer_changes": True, **AS_THE_SITE}),
    "without buses": Kind({"departure_after": "08:00:00", "without_bus": True, **AS_THE_SITE}),
    "arriving": Kind({"arrival_by": ARRIVE_BY_NINE, **AS_THE_SITE}),
    "arriving, fewer changes": Kind(
        {"arrival_by": ARRIVE_BY_NINE, "fewer_changes": True, **AS_THE_SITE}
    ),
    "arriving, without buses": Kind(
        {"arrival_by": ARRIVE_BY_NINE, "without_bus": True, **AS_THE_SITE}
    ),
    "late evening": Kind({"departure_after": "23:50:00", **AS_THE_SITE}),
    # To compare with; the site does not ask so.
    "departing, official only": Kind({"departure_after": "08:00:00"}, None),
    "arriving, official only": Kind({"arrival_by": ARRIVE_BY_NINE}, None),
}
WITHOUT_BUSES = ("without buses", "arriving, without buses")


@dataclass(frozen=True)
class Answer:
    # With the alternatives.
    body: Json
    # Until the list is there, and then until its alternatives are.
    seconds: float
    alternatives_seconds: float


# By kind, then by pair.
Answers = dict[str, dict[str, Answer]]
# Sends a request to the planner's API; gives the answer and how long it took.
Ask = Callable[[str, Json], tuple[Json, float]]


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
def ask(planner: LocalGtfsSchedulePlanner) -> Iterator[Ask]:
    """The API as it is served, warmed up at its start, with the module's planner."""
    with pytest.MonkeyPatch.context() as patch, asyncio.Runner() as runner:
        patch.setattr(api, "LocalGtfsSchedulePlanner", lambda directory: planner)
        app = api.create_planner_app(SNAPSHOT_DIRECTORY, MANIFEST_PATH, warm_on_startup=True)

        async def start() -> None:
            async with app.router.lifespan_context(app):
                pass

        async def post(path: str, body: Json) -> httpx2.Response:
            transport = httpx2.ASGITransport(app=app, raise_app_exceptions=False)
            async with httpx2.AsyncClient(
                transport=transport, base_url="http://planner.test"
            ) as client:
                return await client.post(path, json=body)

        def ask(path: str, body: Json) -> tuple[Json, float]:
            started = time.perf_counter()
            response = runner.run(post(path, body))
            seconds = time.perf_counter() - started
            assert response.status_code == 200, response.text
            return response.json(), seconds

        runner.run(start())
        yield ask


@pytest.fixture(scope="module")
def answers(ask: Ask) -> Answers:
    """Every search once, for all the checks below."""
    # Kind by kind: the planner remembers its last destinations, and one pair asked
    # several times in a row would be faster than a passenger's first search.
    return {
        name: {pair: _answer(ask, pair, kind) for pair in PAIRS}
        for name, kind in KINDS.items()
    }


def _answer(ask: Ask, pair: str, kind: Kind) -> Answer:
    """As the site asks: the search and, once its list is shown, its alternatives."""
    request = _journey_request(pair, kind, direct_limit=5)
    _, seconds = ask("/api/planner/journeys", request)
    body, alternatives_seconds = ask(
        "/api/planner/journeys", {**request, "include_alternatives": True}
    )
    return Answer(body, seconds, alternatives_seconds)


def _journey_request(pair: str, kind: Kind, direct_limit: int) -> Json:
    origin, destination = PAIRS[pair]
    return {
        "origin_station_id": origin,
        "destination_station_id": destination,
        "service_date": SERVICE_DATE.isoformat(),
        "direct_limit": direct_limit,
        **kind.fields,
    }


def _changes(body: Json) -> list[Json]:
    first = body["transfer_suggestion"]
    return [first, *body["later_transfer_suggestions"]] if first is not None else []


def _journeys(body: Json) -> list[Json]:
    return [*body["direct_journeys"], *_changes(body)]


def _departure(journey: Json) -> datetime:
    return scheduled_instant(
        date.fromisoformat(journey["service_date"]), journey["departure_time"]
    )


def _arrival(journey: Json) -> datetime:
    return scheduled_instant(
        date.fromisoformat(journey["service_date"]), journey["arrival_time"]
    )


def _rides(body: Json) -> Iterator[Json]:
    """Every ride of the answer that is drawn on the map, the other ways too."""
    yield from body["direct_journeys"]
    for journey in (*_changes(body), *body["other_ways"]):
        yield from journey["legs"]


def _p95(values: list[float]) -> float:
    return sorted(values)[math.ceil(0.95 * len(values)) - 1]


def _metres_between(one: tuple[float, float], other: tuple[float, float]) -> float:
    north = (other[0] - one[0]) * METRES_PER_DEGREE
    east = (other[1] - one[1]) * METRES_PER_DEGREE * math.cos(math.radians(one[0]))
    return math.hypot(north, east)


def test_first_answer_after_loading(ask: Ask) -> None:
    """Stays the first test: any search before it would fill what the planner remembers."""
    # Other limits than the site's, or the API would keep these answers for the pairs below.
    [first, again] = [
        ask(
            "/api/planner/journeys",
            _journey_request("Lichtenrade - Pankow", KINDS["departing"], direct_limit),
        )
        for direct_limit in (4, 3)
    ]
    print(
        f"\nfirst answer after loading (no target), {KINDS['departing'].asked_time}: "
        f"{first[1]:.2f}s, the same search again {again[1]:.2f}s"
    )
    assert _journeys(first[0])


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
        f"\nstation query (direct + earliest), leaving from 06:00 to 22:00, {len(ordered)} runs: "
        f"p95={p95:.3f}s (target <= {P95_BUDGET_SECONDS:.0f}s) max={ordered[-1]:.3f}s "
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
    print(
        f"\nnext four with a change, leaving from 06:00 to 22:00: p95={p95:.3f}s "
        f"(target <= {P95_BUDGET_SECONDS:.0f}s) max={ordered[-1]:.3f}s"
    )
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
    """The time until the list is there; the site shows it without its alternatives."""
    by_pair = answers[name]
    seconds = [answer.seconds for answer in by_pair.values()]
    alternatives = [answer.alternatives_seconds for answer in by_pair.values()]
    both = [answer.seconds + answer.alternatives_seconds for answer in by_pair.values()]
    budget = KINDS[name].p95_budget_seconds
    target = f"target p95 <= {budget:.0f}s" if budget is not None else "no target"
    print(f"\n{name}, {KINDS[name].asked_time}, {len(by_pair)} pairs:")
    for label, values in (
        (f"list ({target})", seconds),
        ("alternatives (no target)", alternatives),
        ("both (no target)", both),
    ):
        slowest = sorted(zip(values, by_pair), reverse=True)[:3]
        print(
            f"  {label}: p95={_p95(values):.2f}s max={max(values):.2f}s "
            f"median={sorted(values)[len(values) // 2]:.2f}s; slowest: "
            + ", ".join(f"{pair} {value:.2f}s" for value, pair in slowest)
        )
    assert budget is None or _p95(seconds) <= budget


def test_the_pairs_have_answers(answers: Answers) -> None:
    """The checks below would say nothing about empty answers."""
    without_answer = {
        name: [pair for pair, answer in by_pair.items() if not _journeys(answer.body)]
        for name, by_pair in answers.items()
    }
    print(f"\nwithout an answer: {without_answer}")
    # Without buses some have none: a stop with only buses, a line replaced by buses that
    # day, a pier that the timetable does not link to the trains.
    for name in WITHOUT_BUSES:
        assert len(without_answer.pop(name)) <= len(PAIRS) // 4
    assert not any(without_answer.values()), without_answer


def test_the_ordinary_answers_have_alternatives(answers: Answers) -> None:
    """The checks of the alternatives would say nothing without any."""
    counts = {
        name: (
            sum(len(answer.body["other_ways"]) for answer in by_pair.values()),
            sum(len(list(_connections_after_missed(answer.body))) for answer in by_pair.values()),
        )
        for name, by_pair in answers.items()
    }
    print(f"\nother ways and connections after a missed one: {counts}")
    for name, kind in KINDS.items():
        if kind.is_ordinary:
            assert min(counts[name]) >= 1, name


@pytest.mark.parametrize(
    "name", ["arriving", "arriving, without buses", "arriving, official only"]
)
def test_nothing_leaves_after_the_latest_departure_and_arrives_in_time(
    name: str,
    planner: LocalGtfsSchedulePlanner,
    metadata: SnapshotMetadata,
    stations: dict[str, Station],
    answers: Answers,
) -> None:
    wanted = scheduled_instant(SERVICE_DATE, KINDS[name].fields["arrival_by"])
    without_route_ids = frozenset(
        route_id
        for route_id in planner.route_ids()
        if name in WITHOUT_BUSES
        and route_mode(planner.route_details(route_id).route_type) == "bus"
    )
    later: dict[str, list[ScheduledJourney]] = {}
    for pair, answer in answers[name].items():
        journeys = _journeys(answer.body)
        assert all(_arrival(journey) <= wanted for journey in journeys), pair
        # Without an answer there is nothing in the whole window.
        after = (
            max(map(_departure, journeys)) + timedelta(seconds=1)
            if journeys
            else wanted - ARRIVAL_WINDOW
        )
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
                without_route_ids=without_route_ids,
                with_estimates=KINDS[name].with_estimates,
            )
        ]
    assert not any(later.values()), later


def test_without_buses_no_ride_is_a_bus(answers: Answers) -> None:
    def buses(name: str) -> int:
        lines = [
            line
            for answer in answers[name].values()
            for line in (*_rides(answer.body), *_lines_after_missed(answer.body))
        ]
        return sum(line["route_mode"] == "bus" for line in lines)

    counts = {name: buses(name) for name in ("departing", "arriving", *WITHOUT_BUSES)}
    print(f"\nbus rides, also in the alternatives: {counts}")
    assert counts["departing"] > 0 and counts["arriving"] > 0
    assert not any(counts[name] for name in WITHOUT_BUSES)


def _connections_after_missed(body: Json) -> Iterator[Json]:
    for journey in (*_changes(body), *body["other_ways"]):
        for transfer in journey["transfers"]:
            if transfer["if_missed"] is not None:
                yield transfer["if_missed"]


def _lines_after_missed(body: Json) -> Iterator[Json]:
    for connection in _connections_after_missed(body):
        yield from connection["lines"]


@pytest.mark.parametrize(
    ("name", "ordinary"),
    [("fewer changes", "departing"), ("arriving, fewer changes", "arriving")],
)
def test_fewer_changes_cost_at_most_half_an_hour(
    name: str, ordinary: str, answers: Answers
) -> None:
    def behind(journey: Json, fastest: list[Json]) -> timedelta:
        if KINDS[name].is_arrival:
            return max(map(_departure, fastest)) - _departure(journey)
        return _arrival(journey) - min(map(_arrival, fastest))

    costs: dict[str, tuple[int, int, int]] = {}
    for pair, answer in answers[name].items():
        fastest = answers[ordinary][pair].body
        body = answer.body
        if any(
            behind(journey, _journeys(fastest)) <= FEWER_CHANGES_MARGIN
            for journey in body["direct_journeys"]
        ):
            assert not _changes(body), f"{pair}: a change beside a good direct journey"
            continue
        assert _changes(body), f"{pair}: only direct journeys, all far behind the fastest"
        first = _changes(body)[0]
        cost = behind(first, _journeys(fastest))
        assert cost <= FEWER_CHANGES_MARGIN, f"{pair}: {cost} behind the fastest"
        changes = [len(journey["transfers"]) for journey in _changes(body)]
        most_changes = len(_changes(fastest)[0]["transfers"])
        assert max(changes) == changes[0] <= most_changes, pair
        costs[pair] = (most_changes, changes[0], round(cost.total_seconds() / 60))
    fewer = {pair: cost for pair, cost in costs.items() if cost[1] < cost[0]}
    print(
        f"\n{name}: {len(answers[name]) - len(costs)} pairs with direct journeys alone, "
        f"{len(fewer)} with fewer changes (before, after, minutes behind): {fewer}"
    )
    assert fewer


def test_estimated_changes_make_no_pair_worse(answers: Answers) -> None:
    def minutes_gained(name: str, best: Callable[[Json], datetime]) -> dict[str, float]:
        """The pairs with another best time than without estimates, below 0 a worse one."""
        sign = 1 if KINDS[name].is_arrival else -1
        gained = {
            pair: sign
            * (best(answer.body) - best(answers[f"{name}, official only"][pair].body))
            / timedelta(minutes=1)
            for pair, answer in answers[name].items()
        }
        return {pair: minutes for pair, minutes in gained.items() if minutes}

    gains = {
        "departing": minutes_gained(
            "departing", lambda body: min(map(_arrival, _journeys(body)))
        ),
        "arriving": minutes_gained(
            "arriving", lambda body: max(map(_departure, _journeys(body)))
        ),
    }
    print(f"\nminutes gained by estimated changes: {gains}")
    for name, by_pair in gains.items():
        assert by_pair and min(by_pair.values()) > 0, name


def test_alt_kladow_reaches_hauptbahnhof_by_one_past_nine(answers: Answers) -> None:
    body = answers["departing"]["Alt-Kladow - Hauptbahnhof"].body

    assert min(map(_arrival, _journeys(body))) <= scheduled_instant(SERVICE_DATE, "09:01:00")


@pytest.mark.parametrize("name", KINDS)
def test_every_change_is_either_official_or_estimated(name: str, answers: Answers) -> None:
    bodies = [answer.body for answer in answers[name].values()]
    transfers = [
        transfer
        for body in bodies
        for journey in (*_changes(body), *body["other_ways"])
        for transfer in journey["transfers"]
    ]
    estimated = [
        transfer for transfer in transfers if transfer["estimated_transfer_seconds"] is not None
    ]
    after_missed = [
        connection["has_estimated_transfer"]
        for body in bodies
        for connection in _connections_after_missed(body)
    ]
    print(
        f"\n{name}: {len(estimated)} of {len(transfers)} changes estimated, "
        f"and {sum(after_missed)} of {len(after_missed)} ways after a missed one"
    )
    for transfer in transfers:
        is_official = any(
            transfer[field] is not None
            for field in (
                "transfer_type",
                "min_transfer_time_seconds",
                "pathway_traversal_seconds",
            )
        )
        assert is_official is (transfer["estimated_transfer_seconds"] is None), transfer
    if KINDS[name].with_estimates:
        assert estimated
    else:
        assert not estimated and not any(after_missed)


def test_no_estimated_change_is_far(planner: LocalGtfsSchedulePlanner, ask: Ask) -> None:
    """Of all that there are; ``ask`` has them made, as at the start of the API."""
    positions = {stop.stop_id: (stop.lat, stop.lon) for stop in planner.stop_records()}
    metres = [
        _metres_between(positions[from_stop_id], positions[to_stop_id])
        for from_stop_id, targets in planner._estimates.seconds.items()
        for to_stop_id in targets
        if to_stop_id != from_stop_id
    ]
    print(f"\nestimated changes to another platform: {len(metres)}, farthest {max(metres):.0f} m")
    assert max(metres) <= FARTHEST_ESTIMATED_CHANGE_METRES


def test_every_ride_has_a_track_between_its_stops(answers: Answers) -> None:
    rides = {
        (ride["trip_id"], *(stop["stop_id"] for stop in ride["path_stops"])): ride
        for by_pair in answers.values()
        for answer in by_pair.values()
        for ride in _rides(answer.body)
    }
    farthest = 0.0
    wrong: list[tuple[object, ...]] = []
    for ride_id, ride in rides.items():
        if ride["shape"] is None:
            wrong.append((*ride_id, "no track"))
            continue
        metres = max(
            _metres_between((stop["lat"], stop["lon"]), (lat, lon))
            for stop, (lon, lat) in (
                (ride["path_stops"][0], ride["shape"][0]),
                (ride["path_stops"][-1], ride["shape"][-1]),
            )
        )
        farthest = max(farthest, metres)
        if metres > FARTHEST_TRACK_END_METRES:
            wrong.append((*ride_id, metres))
    print(f"\ntracks: {len(rides)} rides, farthest end {farthest:.0f} m from its stop")
    assert rides
    assert not wrong


def test_boards_of_the_big_stations_in_time(ask: Ask) -> None:
    durations: dict[tuple[str, str], float] = {}
    for departure_after in ("08:00:00", "17:00:00", "23:50:00"):
        for name, station_id in (
            ("Alexanderplatz", ALEXANDERPLATZ),
            ("Hauptbahnhof", HAUPTBAHNHOF),
            ("Zoologischer Garten", ZOOLOGISCHER_GARTEN),
        ):
            body, seconds = ask(
                "/api/planner/departures",
                {
                    "station_id": station_id,
                    "service_date": SERVICE_DATE.isoformat(),
                    "departure_after": departure_after,
                },
            )
            durations[name, departure_after] = seconds
            assert body["rows"]
    print(f"\nboards (target for each <= {BOARD_BUDGET_SECONDS * 1000:.0f}ms): " + ", ".join(
        f"{name} {at} {seconds * 1000:.0f}ms" for (name, at), seconds in durations.items()
    ))
    assert max(durations.values()) <= BOARD_BUDGET_SECONDS
