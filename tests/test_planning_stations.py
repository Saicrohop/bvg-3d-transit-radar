from __future__ import annotations

from bvg_radar.planning.local_gtfs import RouteDetails, StopRecord
from bvg_radar.planning.stations import (
    StationLine,
    build_station_directory,
    station_area_id,
)

PARENT = "de:11000:900056102"


def _stop(stop_id: str, name: str, location_type: int = 0) -> StopRecord:
    return StopRecord(stop_id, name, location_type, None, 52.5, 13.3)


def _route(route_id: str, short: str | None, rtype: int | None, color: str | None = None):
    return RouteDetails(route_id, short, rtype, color)


def _lookup(*routes: RouteDetails):
    table = {r.route_id: r for r in routes}
    return lambda route_id: table[route_id]


def test_area_id_groups_platform_bus_and_replacement_stop():
    ids = [f"{PARENT}::4", f"{PARENT}::10", PARENT, "de:11000:900100003:2:52"]
    assert {station_area_id(i) for i in ids[:3]} == {PARENT}
    assert station_area_id(ids[3]) == "de:11000:900100003"
    assert station_area_id("000300720003") == "000300720003"


def test_station_uses_parent_name_and_only_served_boardable_children():
    stops = [
        _stop(PARENT, "U Nollendorfplatz", 1),
        _stop(f"{PARENT}::4", "Nollendorfplatz"),
        _stop(f"{PARENT}::10", "Nollendorfplatz"),
        _stop(f"{PARENT}::12_G", "Nollendorfplatz"),
    ]
    served = {
        f"{PARENT}::4": frozenset({"r1"}),
        f"{PARENT}::10": frozenset({"r1"}),
    }
    (station,) = build_station_directory(stops, served, _lookup(_route("r1", "U2", 400)))
    assert station.station_id == PARENT
    assert station.name == "U Nollendorfplatz"
    assert station.child_stop_ids == (f"{PARENT}::10", f"{PARENT}::4")


def test_group_without_parent_uses_most_frequent_child_name():
    stops = [
        _stop(f"{PARENT}::1", "Beta"),
        _stop(f"{PARENT}::2", "Alpha"),
        _stop(f"{PARENT}::3", "Beta"),
        _stop(f"{PARENT}::4", "Alpha"),
        _stop(f"{PARENT}::5", "Zed"),
    ]
    served = {s.stop_id: frozenset({"r1"}) for s in stops}
    (station,) = build_station_directory(stops, served, _lookup(_route("r1", "100", 3)))
    assert station.name == "Alpha"


def test_group_without_any_served_child_is_omitted():
    stops = [_stop(PARENT, "P", 1), _stop(f"{PARENT}::4", "P")]
    assert build_station_directory(stops, {}, _lookup()) == ()
    assert build_station_directory(stops, {f"{PARENT}::4": frozenset()}, _lookup()) == ()


def test_lines_distinguish_mode_and_dedupe():
    a, b = f"{PARENT}::4", f"{PARENT}::5"
    stops = [_stop(a, "X"), _stop(b, "X")]
    served = {
        a: frozenset({"u2", "bus2", "m19", "m10", "l187", "l100"}),
        b: frozenset({"u2", "bus2", "tram"}),
    }
    lookup = _lookup(
        _route("u2", "U2", 400, "ff0000"),
        _route("bus2", "U2", 700),
        _route("m19", "M19", 3),
        _route("m10", "M10", 3),
        _route("l187", "187", 3),
        _route("l100", "100", 3),
        _route("tram", "M10", 900),
    )
    (station,) = build_station_directory(stops, served, lookup)
    assert [(l.short_name, l.mode) for l in station.lines] == [
        ("U2", "u_bahn"),
        ("M10", "tram"),
        ("100", "bus"),
        ("187", "bus"),
        ("M10", "bus"),
        ("M19", "bus"),
        ("U2", "bus"),
    ]
    assert station.lines[0] == StationLine("U2", "u_bahn", "ff0000")


def test_line_without_short_name_is_omitted():
    stop = _stop(f"{PARENT}::4", "X")
    served = {stop.stop_id: frozenset({"r1", "r2"})}
    lookup = _lookup(_route("r1", None, 3), _route("r2", "U2", 400))
    (station,) = build_station_directory([stop], served, lookup)
    assert [l.short_name for l in station.lines] == ["U2"]


def test_same_short_name_and_mode_with_different_colors_keeps_first_sorted_color():
    stop = _stop(f"{PARENT}::4", "X")
    served = {stop.stop_id: frozenset({"b", "a", "c"})}
    lookup = _lookup(
        _route("a", "U2", 400, None),
        _route("b", "U2", 400, "bbbbbb"),
        _route("c", "U2", 400, "cccccc"),
    )
    (station,) = build_station_directory([stop], served, lookup)
    assert station.lines == (StationLine("U2", "u_bahn", "bbbbbb"),)


def test_stations_sorted_by_casefolded_name():
    stops = [
        _stop("de:11000:2::1", "zoo"),
        _stop("de:11000:1::1", "Alex"),
        _stop("de:11000:3::1", "Berlin"),
    ]
    served = {s.stop_id: frozenset({"r"}) for s in stops}
    result = build_station_directory(stops, served, _lookup(_route("r", "1", 3)))
    assert [s.name for s in result] == ["Alex", "Berlin", "zoo"]
