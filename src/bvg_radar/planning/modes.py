"""Map GTFS ``route_type`` values to the planner's transport modes."""

from __future__ import annotations

_MODE_BY_ROUTE_TYPE: dict[int, str] = {
    400: "u_bahn",
    109: "s_bahn",
    900: "tram",
    3: "bus",
    700: "bus",
    2: "regional",
    100: "regional",
    106: "regional",
    4: "ferry",
    1000: "ferry",
}


def route_mode(route_type: int | None) -> str:
    """Return the mode for a GTFS route_type, never inferred from the short name."""
    if route_type is None:
        return "other"
    return _MODE_BY_ROUTE_TYPE.get(route_type, "other")
