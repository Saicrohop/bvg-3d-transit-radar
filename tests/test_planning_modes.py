import pytest

from bvg_radar.planning.modes import route_mode


@pytest.mark.parametrize(
    "route_type,mode",
    [
        (400, "u_bahn"),
        (109, "s_bahn"),
        (900, "tram"),
        (3, "bus"),
        (699, "other"),
        (700, "bus"),
        (701, "bus"),
        # Rail replacement.
        (714, "bus"),
        (799, "bus"),
        (800, "other"),
        (2, "regional"),
        (100, "regional"),
        (106, "regional"),
        (4, "ferry"),
        (1000, "ferry"),
        (1100, "other"),
        (None, "other"),
    ],
)
def test_route_mode_maps_extended_types(route_type: int | None, mode: str) -> None:
    assert route_mode(route_type) == mode
