"""Totals-only readings of today's delays, to choose the "very late" limit."""

from __future__ import annotations

import argparse
import asyncio
import json
import statistics
import sys
import time
from collections import Counter
from collections.abc import Awaitable, Callable, Iterable, Mapping, Sequence
from datetime import datetime
from pathlib import Path
from typing import Protocol, TextIO
from zoneinfo import ZoneInfo

import aiohttp

from bvg_radar.alerts.line_delays import PlannedTrip, line_delays, load_planned_trips
from bvg_radar.planning.local_gtfs import LocalGtfsDataError
from bvg_radar.realtime.models import (
    GtfsRealtimeFetchResult,
    GtfsRealtimeFetchStatus,
    GtfsRealtimeSnapshot,
    TripScheduleRelationship,
)
from bvg_radar.realtime.source import (
    AiohttpGtfsRealtimeSource,
    GtfsRealtimeFetchError,
)

FEED_URL = "https://production.gtfsrt.vbb.de/data"
DEFAULT_GTFS_DIRECTORY = Path("data/gtfs-static/GTFS")
DEFAULT_INTERVAL_SECONDS = 600
MINIMUM_INTERVAL_SECONDS = 60
MINIMUM_MATCHED_RATIO = 0.99
LATE_LIMITS_MINUTES = (5, 8, 10, 12, 15)
MODE_LIMIT_MINUTES = 10
MISMATCH_WARNING = (
    "timetable does not match the feed; run npm run gtfs:update-static"
)
_BERLIN = ZoneInfo("Europe/Berlin")


class _Source(Protocol):
    async def fetch(self) -> GtfsRealtimeFetchResult: ...


def summarize(
    snapshot: GtfsRealtimeSnapshot,
    planned: Mapping[str, PlannedTrip],
    now: int,
) -> dict[str, object]:
    """Describe one snapshot with totals only; no trip is identified."""
    updates = snapshot.trip_updates
    scheduled = [
        update
        for update in updates
        if update.schedule_relationship is TripScheduleRelationship.SCHEDULED
    ]
    matched = sum(update.trip_id in planned for update in scheduled)
    lines = line_delays(updates, planned, now)
    delays = sorted(delay for values in lines.values() for delay in values)
    # (mode, running trips, median delay in seconds) of each line and direction.
    medians = [
        (line.mode, len(values), statistics.median(values))
        for line, values in lines.items()
    ]
    return {
        "read_at": _read_at(now),
        "feed_age_seconds": (
            None
            if snapshot.feed_timestamp is None
            else now - snapshot.feed_timestamp
        ),
        "trips": len(updates),
        "matched_ratio": matched / len(scheduled) if scheduled else 0.0,
        "canceled": sum(
            update.schedule_relationship is TripScheduleRelationship.CANCELED
            for update in updates
        ),
        "running": len(delays),
        "delay_minutes": {
            **{
                f"p{percent}": _minutes(delays, percent)
                for percent in (50, 75, 90, 95)
            },
            "max": _minutes(delays, 100),
        },
        "lines_with_two_or_more": sum(count >= 2 for _, count, _ in medians),
        "late_lines": _late_counts(
            median for _, count, median in medians if count >= 2
        ),
        "late_single_trip_lines": _late_counts(
            median for _, count, median in medians if count == 1
        ),
        "late_lines_by_mode": dict(
            Counter(
                mode
                for mode, count, median in medians
                if count >= 2 and median >= MODE_LIMIT_MINUTES * 60
            )
        ),
    }


def cli_main(
    argv: Sequence[str] | None = None,
    *,
    source: _Source | None = None,
    sleep: Callable[[float], Awaitable[object]] = asyncio.sleep,
    clock: Callable[[], float] = time.time,
    stdout: TextIO | None = None,
) -> int:
    """Return 0 when every read is valid, 1 on a mismatch, 2 when it had to stop."""
    args = _parse_args(argv)
    return asyncio.run(_run(args, source, sleep, clock, stdout or sys.stdout))


async def _run(
    args: argparse.Namespace,
    source: _Source | None,
    sleep: Callable[[float], Awaitable[object]],
    clock: Callable[[], float],
    stdout: TextIO,
) -> int:
    if source is None:
        timeout = aiohttp.ClientTimeout(total=60)
        async with aiohttp.ClientSession(timeout=timeout) as session:
            live_source = AiohttpGtfsRealtimeSource(session, FEED_URL)
            return await _run(args, live_source, sleep, clock, stdout)

    planned: dict[str, PlannedTrip] = {}
    looked_up: set[str] = set()
    mismatched = False
    warned = False
    failure: str | None = None
    for read in range(args.reads):
        if read:
            await sleep(args.interval)
        try:
            result = await source.fetch()
            now = int(clock())
            if result.status is GtfsRealtimeFetchStatus.NOT_MODIFIED:
                line = {"read_at": _read_at(now), "not_modified": True}
            else:
                new_ids = {
                    update.trip_id
                    for update in result.snapshot.trip_updates
                    if update.trip_id
                    and update.schedule_relationship
                    is TripScheduleRelationship.SCHEDULED
                } - looked_up
                if new_ids:
                    planned.update(
                        load_planned_trips(args.gtfs_directory, new_ids)
                    )
                    looked_up |= new_ids
                line = summarize(result.snapshot, planned, now)
                mismatched |= line["matched_ratio"] < MINIMUM_MATCHED_RATIO
        except GtfsRealtimeFetchError as error:
            failure = f"the feed could not be used: {error}"
            if error.detail:
                failure += f"\nserver explanation: {error.detail}"
            break
        except (aiohttp.ClientError, TimeoutError) as error:
            failure = f"the feed could not be read: {type(error).__name__} {error}"
            break
        except LocalGtfsDataError as error:
            failure = f"the static timetable could not be read: {error}"
            break
        print(json.dumps(line), file=stdout, flush=True)
        # Said at once, since the remaining reads can take hours, and only once.
        if mismatched and not warned:
            print(MISMATCH_WARNING, file=stdout, flush=True)
            warned = True

    if failure:
        # The server's text may not fit the encoding of a redirected console.
        safe = failure.encode("ascii", "backslashreplace").decode("ascii")
        print(safe, file=stdout, flush=True)
        return 2
    return 1 if mismatched else 0


def _parse_args(argv: Sequence[str] | None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Measure how late the lines are, printing totals only."
    )
    parser.add_argument("--reads", type=int, default=1)
    parser.add_argument(
        "--interval",
        type=int,
        default=DEFAULT_INTERVAL_SECONDS,
        help=f"seconds between reads, at least {MINIMUM_INTERVAL_SECONDS}",
    )
    parser.add_argument(
        "--gtfs-directory", type=Path, default=DEFAULT_GTFS_DIRECTORY
    )
    args = parser.parse_args(argv)
    if args.reads < 1:
        parser.error("--reads must be at least 1")
    if args.interval < MINIMUM_INTERVAL_SECONDS:
        parser.error(f"--interval must be at least {MINIMUM_INTERVAL_SECONDS}")
    return args


def _read_at(now: int) -> str:
    return datetime.fromtimestamp(now, _BERLIN).isoformat()


def _minutes(delays: Sequence[int], percent: int) -> float | None:
    """Interpolated percentile of sorted delays in seconds, as rounded minutes."""
    if not delays:
        return None
    position = (len(delays) - 1) * percent / 100
    lower = int(position)
    upper = min(lower + 1, len(delays) - 1)
    value = delays[lower] + (delays[upper] - delays[lower]) * (position - lower)
    return round(value / 60, 1)


def _late_counts(medians: Iterable[float]) -> dict[str, int]:
    values = list(medians)
    return {
        str(limit): sum(median >= limit * 60 for median in values)
        for limit in LATE_LIMITS_MINUTES
    }
