import math
from pathlib import Path

import pytest

from bvg_radar.planning.shapes import Point, ShapeStore, ride_track

HEADER = "shape_id,shape_pt_lat,shape_pt_lon,shape_pt_sequence"
_METRES_PER_DEGREE = 111_195.0
_ORIGIN = (52.5, 13.4)
_METRES_PER_LON_DEGREE = _METRES_PER_DEGREE * math.cos(math.radians(_ORIGIN[0]))


def _at(east: float, north: float) -> Point:
    """The point this many metres from the origin of these tests."""
    return (
        _ORIGIN[0] + north / _METRES_PER_DEGREE,
        _ORIGIN[1] + east / _METRES_PER_LON_DEGREE,
    )


def _points(*metres: tuple[float, float]) -> list[Point]:
    return [_at(east, north) for east, north in metres]


def _metres(track: tuple[Point, ...] | None) -> list[tuple[int, int]] | None:
    if track is None:
        return None
    return [
        (
            round((lon - _ORIGIN[1]) * _METRES_PER_LON_DEGREE),
            round((lat - _ORIGIN[0]) * _METRES_PER_DEGREE),
        )
        for lat, lon in track
    ]


def _store(directory: Path, *lines: str, header: str = HEADER) -> ShapeStore:
    path = directory / "shapes.txt"
    path.write_bytes("\r\n".join([header, *lines, ""]).encode("utf-8"))
    return ShapeStore(path)


def test_the_store_gives_the_points_of_each_shape_in_order(tmp_path: Path) -> None:
    store = _store(
        tmp_path,
        "a,52.1,13.1,0",
        "a,52.2,13.2,1",
        "a,52.3,13.3,5",
        "b,52.4,13.4,0",
        "b,52.5,13.5,1",
    )
    store.warm_up()

    assert store.points("b") == ((52.4, 13.4), (52.5, 13.5))
    assert store.points("a") == ((52.1, 13.1), (52.2, 13.2), (52.3, 13.3))
    assert store.points("unknown") is None


def test_the_store_works_without_a_warm_up(tmp_path: Path) -> None:
    assert _store(tmp_path, "a,52.1,13.1,0").points("a") == ((52.1, 13.1),)


def test_the_store_accepts_columns_in_another_order(tmp_path: Path) -> None:
    store = _store(
        tmp_path,
        '0,"13.1",x,52.1,"a"',
        "1,13.2,x,52.2,a",
        '0,13.3,x,52.3,"b, c"',
        header='\ufeff"shape_pt_sequence",shape_pt_lon,extra,shape_pt_lat,shape_id',
    )

    assert store.points("a") == ((52.1, 13.1), (52.2, 13.2))
    assert store.points("b, c") == ((52.3, 13.3),)


@pytest.mark.parametrize(
    "rows",
    [
        ["bad,52.1,13.1,0", "bad,north,13.2,1"],
        ["bad,52.1,13.1,0", "bad,nan,13.2,1"],
        ["bad,52.1,13.1,0", "bad,152.1,13.2,1"],
        ["bad,52.1,,0"],
        ["bad,52.1,13.1,first"],
        ["bad,52.1,13.1,0", "bad,52.2"],
        ['bad,52.1,13.1,0', 'bad,"52.2,13.2,1'],
        ["bad,52.1,13.1,1", "bad,52.2,13.2,0"],
        ["bad,52.1,13.1,1", "bad,52.2,13.2,1"],
        ["bad,52.1,13.1,0", "between,52.2,13.2,0", "bad,52.3,13.3,1"],
    ],
)
def test_a_shape_that_cannot_be_trusted_leaves_the_others_readable(
    tmp_path: Path, rows: list[str]
) -> None:
    store = _store(tmp_path, "a,52.1,13.1,0", *rows, "z,52.9,13.9,0")

    assert store.points("bad") is None
    assert store.points("a") == ((52.1, 13.1),)
    assert store.points("z") == ((52.9, 13.9),)


def test_a_missing_or_foreign_file_has_no_shapes(tmp_path: Path) -> None:
    missing = ShapeStore(tmp_path / "shapes.txt")
    missing.warm_up()

    assert missing.points("a") is None
    assert _store(tmp_path, "a,52.1", header="shape_id,shape_pt_lat").points("a") is None


@pytest.mark.parametrize("header", [None, "shape_id,shape_pt_lat"])
def test_shapes_that_cannot_be_indexed_give_one_warning(
    tmp_path: Path, caplog: pytest.LogCaptureFixture, header: str | None
) -> None:
    if header is None:
        store = ShapeStore(tmp_path / "shapes.txt")
    else:
        store = _store(tmp_path, "secret-id,52.1", header=header)

    store.warm_up()
    assert store.points("secret-id") is None

    assert [record.levelname for record in caplog.records] == ["WARNING"]
    assert "secret-id" not in caplog.text


def test_a_file_that_could_not_be_read_is_tried_again(tmp_path: Path) -> None:
    store = ShapeStore(tmp_path / "shapes.txt")
    assert store.points("a") is None
    _store(tmp_path, "a,52.1,13.1,0")

    assert store.points("a") == ((52.1, 13.1),)


def test_a_file_changed_after_the_index_gives_no_foreign_points(tmp_path: Path) -> None:
    store = _store(tmp_path, "a,52.1,13.1,0", "b,52.2,13.2,0")
    store.warm_up()
    _store(tmp_path, "c,52.1,13.1,0", "d,52.2,13.2,0")

    assert store.points("a") is None
    (tmp_path / "shapes.txt").unlink()
    assert store.points("b") is None


CORNER = _points((0, 0), (1000, 0), (1000, 1000))


def test_a_ride_follows_the_corner_of_its_track() -> None:
    track = ride_track(CORNER, _points((0, 3), (1003, 1000)), 0, 1)

    assert _metres(track) == [(0, 0), (1000, 0), (1000, 1000)]


def test_points_within_five_metres_of_a_line_are_dropped() -> None:
    shape = _points((0, 0), (300, 4), (500, 0), (700, 6), (1000, 0))

    track = ride_track(shape, _points((0, 0), (1000, 0)), 0, 1)

    assert _metres(track) == [(0, 0), (700, 6), (1000, 0)]


def test_boarding_in_the_middle_gives_only_that_part() -> None:
    stops = _points((0, 0), (600, 0), (1000, 400), (1000, 1000))

    assert _metres(ride_track(CORNER, stops, 1, 2)) == [(600, 0), (1000, 0), (1000, 400)]


def test_a_ride_starts_beside_its_stop_and_not_before_it() -> None:
    shape = _points(*((east, 0) for east in range(0, 1001, 10)))

    track = ride_track(shape, _points((0, 0), (505, 60), (1000, 0)), 1, 2)

    assert _metres(track) == [(505, 0), (1000, 0)]


def test_a_stop_inside_a_bend_is_placed_at_its_closest_point() -> None:
    # The track goes round the stop at 62 m to 50 m, one chord every 10 degrees.
    stop = (0, 0)
    bend = [
        (radius * math.cos(math.radians(angle)), radius * math.sin(math.radians(angle)))
        for angle in range(-180, 1, 10)
        for radius in [50 + 12 * abs(angle) / 180]
    ]
    shape = _points((-62, 1000), *bend, (50, 1000))

    track = ride_track(shape, _points((-62, 1000), stop, (50, 1000)), 1, 2)

    assert track is not None
    ((east, north),) = _metres(track[:1])
    assert math.hypot(east, north) < 51
    assert east > 45


def test_a_loop_boards_at_the_first_pass_of_its_stop() -> None:
    # The second pass is a little closer to the stop.
    shape = _points((0, 5), (500, 5), (500, 500), (0, 500), (0, -1000))

    track = ride_track(shape, _points((0, 0), (0, -1000)), 0, 1)

    assert _metres(track) == [(0, 5), (500, 5), (500, 500), (0, 500), (0, -1000)]


def test_a_stop_visited_twice_uses_its_second_pass_for_the_second_visit() -> None:
    shape = _points((0, 0), (500, 0), (500, 500), (0, 500), (0, 0))
    stops = _points((0, 0), (500, 500), (0, 0))

    assert _metres(ride_track(shape, stops, 0, 1)) == [(0, 0), (500, 0), (500, 500)]
    assert _metres(ride_track(shape, stops, 1, 2)) == [(500, 500), (0, 500), (0, 0)]


def test_a_repeated_stop_with_only_unplaced_stops_between_draws_no_loop() -> None:
    shape = _points((0, 0), (500, 0), (500, 500), (0, 500), (0, 0), (0, -400), (300, -400))
    stops = _points((0, 0), (900, 900), (0, 0), (0, -400), (300, -400))

    assert ride_track(shape, stops, 2, 3) is None
    # The rest of the ride follows its track again.
    assert _metres(ride_track(shape, stops, 2, 4)) == [(0, 0), (0, -400), (300, -400)]
    unknown = [stops[0], None, *stops[2:]]
    assert ride_track(shape, unknown, 2, 3) is None


STEPS = _points((0, 0), (2500, 0), (2500, 500), (3000, 500))


def test_a_stop_far_from_the_track_is_joined_straight_on_both_sides() -> None:
    stops = _points((0, 0), (1000, 200), (2000, 0), (3000, 500))

    assert _metres(ride_track(STEPS, stops, 0, 3)) == [
        (0, 0),
        (1000, 200),
        (2000, 0),
        (2500, 0),
        (2500, 500),
        (3000, 500),
    ]
    assert ride_track(STEPS, stops, 0, 2) is None


def test_a_stop_without_coordinates_is_skipped() -> None:
    first, second, last = _points((0, 0), (2000, 0), (3000, 500))

    track = ride_track(STEPS, [first, None, second, last], 0, 3)

    # No point at the track's own corner between the neighbours of the skipped stop.
    assert _metres(track) == [(0, 0), (2000, 0), (2500, 0), (2500, 500), (3000, 500)]
    assert ride_track(CORNER, [CORNER[0], None, CORNER[2]], 0, 2) is None


def test_a_stop_past_the_end_of_the_track_is_joined_straight() -> None:
    stops = _points((0, 0), (1000, 1000), (1000, 1100))

    assert _metres(ride_track(CORNER, stops, 0, 2)) == [
        (0, 0),
        (1000, 0),
        (1000, 1000),
        (1000, 1100),
    ]
    assert ride_track(CORNER, stops, 1, 2) is None


@pytest.mark.parametrize("shape", [[], [CORNER[0]], [CORNER[0], CORNER[0]]])
def test_a_shape_without_length_gives_no_track(shape: list[Point]) -> None:
    assert ride_track(shape, [CORNER[0], CORNER[1]], 0, 1) is None
