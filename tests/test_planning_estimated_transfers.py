from __future__ import annotations

import pytest

from bvg_radar.planning.estimated_transfers import estimate_transfers
from bvg_radar.planning.local_gtfs import OfficialTransfer, RouteDetails, StopRecord
from bvg_radar.planning.stations import Station

_LAT, _LON = 52.5, 13.4
_METRES_PER_DEGREE = 111_195.0
_ROUTES = {
    route.route_id: route
    for route in (
        RouteDetails("bus-100", "100", 3, None),
        RouteDetails("bus-200", "200", 3, None),
        RouteDetails("bus-100-night", "100", 3, None),
        RouteDetails("u2", "U2", 400, None),
        RouteDetails("u5", "U5", 400, None),
        RouteDetails("s1", "S1", 109, None),
        RouteDetails("re1", "RE1", 106, None),
        RouteDetails("rb2", "RB2", 100, None),
        RouteDetails("nameless", None, 3, None),
    )
}


def _stop(stop_id: str, metres_north: float | None = 0) -> StopRecord:
    if metres_north is None:
        return StopRecord(stop_id, stop_id, 0, None, None, None)
    latitude = _LAT + metres_north / _METRES_PER_DEGREE
    return StopRecord(stop_id, stop_id, 0, None, latitude, _LON)


def _general(seconds: int = 0, *, is_possible: bool = True) -> OfficialTransfer:
    return OfficialTransfer(is_general=True, is_possible=is_possible, seconds=seconds)


def _estimates(
    stations: list[list[str]],
    stops: list[StopRecord],
    official: dict[tuple[str, str], OfficialTransfer] | None = None,
    routes: dict[str, set[str]] | None = None,
) -> dict[str, dict[str, int]]:
    """Each station is the list of its platforms, each with one bus line unless told."""
    official = official or {}
    served = {stop.stop_id: frozenset({"bus-100"}) for stop in stops}
    served.update({stop_id: frozenset(ids) for stop_id, ids in (routes or {}).items()})
    return estimate_transfers(
        [
            Station(f"station-{number}", "Station", tuple(platforms), ())
            for number, platforms in enumerate(stations)
        ],
        stops,
        served,
        _ROUTES.__getitem__,
        lambda stop_id: {
            to: transfer for (from_, to), transfer in official.items() if from_ == stop_id
        },
    )


@pytest.mark.parametrize(
    ("metres", "seconds"),
    [(0, 120), (50, 180), (150, 300), (300, 420), (499, 660)],
)
def test_the_time_is_two_minutes_and_a_second_per_metre_in_whole_minutes(
    metres: int, seconds: int
) -> None:
    assert _estimates([["a", "b"]], [_stop("a"), _stop("b", metres)]) == {
        "a": {"b": seconds},
        "b": {"a": seconds},
    }


def test_platforms_more_than_500_metres_apart_get_none() -> None:
    assert _estimates([["a", "b"]], [_stop("a"), _stop("b", 501)]) == {}


@pytest.mark.parametrize(("official_seconds", "expected"), [(600, 600), (60, 180)])
def test_the_official_time_of_the_other_direction_counts_when_larger(
    official_seconds: int, expected: int
) -> None:
    estimates = _estimates(
        [["a", "b"]],
        [_stop("a"), _stop("b", 50)],
        official={("b", "a"): _general(official_seconds)},
    )

    assert estimates == {"a": {"b": expected}}


@pytest.mark.parametrize("is_possible", [True, False])
def test_a_general_official_transfer_gets_none(is_possible: bool) -> None:
    estimates = _estimates(
        [["a", "b"]],
        [_stop("a"), _stop("b", 50)],
        official={
            ("a", "b"): _general(is_possible=is_possible),
            ("b", "a"): _general(is_possible=is_possible),
        },
    )

    assert estimates == {}


def test_a_transfer_for_some_lines_only_leaves_the_estimate() -> None:
    by_route = OfficialTransfer(is_general=False, is_possible=True, seconds=0)

    estimates = _estimates(
        [["a", "b"]], [_stop("a"), _stop("b", 50)], official={("a", "b"): by_route}
    )

    assert estimates == {"a": {"b": 180}, "b": {"a": 180}}


def test_a_platform_without_coordinates_gets_none() -> None:
    assert _estimates([["a", "b"]], [_stop("a"), _stop("b", None)]) == {}


def test_a_platform_without_coordinates_still_has_its_own_change() -> None:
    estimates = _estimates(
        [["a", "b"]],
        [_stop("a", None), _stop("b")],
        routes={"a": {"bus-100", "bus-200"}},
    )

    assert estimates == {"a": {"a": 180}}


def test_stations_that_nothing_links_get_none() -> None:
    assert _estimates([["a"], ["b"]], [_stop("a"), _stop("b", 50)]) == {}


@pytest.mark.parametrize("link", [("a", "c"), ("c", "a")])
def test_one_official_link_makes_two_stations_neighbours(link: tuple[str, str]) -> None:
    estimates = _estimates(
        [["a", "b"], ["c", "d"]],
        [_stop("a"), _stop("b"), _stop("c"), _stop("d")],
        official={link: _general()},
    )

    expected = {
        from_: {to: 120 for to in "abcd" if to != from_} for from_ in "abcd"
    }
    del expected[link[0]][link[1]]
    assert estimates == expected


def test_a_forbidden_transfer_does_not_make_stations_neighbours() -> None:
    estimates = _estimates(
        [["a"], ["b"]],
        [_stop("a"), _stop("b", 50)],
        official={("a", "b"): _general(is_possible=False)},
    )

    assert estimates == {}


def test_the_neighbour_of_a_neighbour_gets_none() -> None:
    estimates = _estimates(
        [["a"], ["b"], ["c"]],
        [_stop("a"), _stop("b"), _stop("c")],
        official={("a", "b"): _general(), ("b", "c"): _general()},
    )

    assert estimates == {"b": {"a": 120}, "c": {"b": 120}}


@pytest.mark.parametrize(
    ("route_ids", "seconds"),
    [
        ({"bus-100", "bus-200"}, 180),
        ({"u2", "u5"}, 180),
        ({"s1", "bus-100"}, 300),
        ({"re1", "rb2"}, 300),
    ],
)
def test_changing_on_a_platform_of_two_lines(route_ids: set[str], seconds: int) -> None:
    estimates = _estimates([["a"]], [_stop("a")], routes={"a": route_ids})

    assert estimates == {"a": {"a": seconds}}


@pytest.mark.parametrize(
    "route_ids", [{"bus-100"}, {"bus-100", "bus-100-night"}, {"bus-100", "nameless"}]
)
def test_a_platform_of_one_line_has_no_change_of_its_own(route_ids: set[str]) -> None:
    assert _estimates([["a"]], [_stop("a")], routes={"a": route_ids}) == {}


def test_a_general_official_transfer_on_a_platform_gets_none() -> None:
    estimates = _estimates(
        [["a"]],
        [_stop("a")],
        official={("a", "a"): _general(60)},
        routes={"a": {"bus-100", "bus-200"}},
    )

    assert estimates == {}
