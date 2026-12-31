"""Launch the private static-GTFS planner on loopback only."""

from __future__ import annotations

import uvicorn

from bvg_radar.planning.api import create_planner_app


def main() -> None:
    """Run the isolated planner without request access logs."""
    uvicorn.run(
        create_planner_app(warm_on_startup=True),
        host="127.0.0.1",
        port=8012,
        access_log=False,
    )


if __name__ == "__main__":
    main()
