"""Map GTFS ``route_type`` values to the planner's transport modes."""

from __future__ import annotations

_MODE_BY_ROUTE_TYPE: dict[int, str] = {
    400: "u_bahn",
    109: "s_bahn",
    900: "tram",
    3: "bus",
    2: "regional",
    100: "regional",
    106: "regional",
    4: "ferry",
    1000: "ferry",
}
# Every kind of bus, such as 714 for rail replacement.
_BUS_ROUTE_TYPES = range(700, 800)


def route_mode(route_type: int | None) -> str:
    """Return the mode for a GTFS route_type, never inferred from the short name."""
    if route_type is None:
        return "other"
    if route_type in _BUS_ROUTE_TYPES:
        return "bus"
    return _MODE_BY_ROUTE_TYPE.get(route_type, "other")
