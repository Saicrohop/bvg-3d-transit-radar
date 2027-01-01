"""The track a vehicle follows between two stops, from GTFS shapes.txt.

A track only makes the map nicer. Whatever is wrong with a shape, the answer
here is None and the caller draws straight lines: nothing in it raises.
"""

from __future__ import annotations

import csv
import logging
import math
import threading
from collections.abc import Sequence
from pathlib import Path

Point = tuple[float, float]  # (lat, lon)
# Between two neighbouring stops: the track, or None to join them straight.
Stretch = tuple[Point, ...] | None
_Metres = tuple[float, float]  # (east, north)
# A place on the track: the index of a segment and how far along it, 0 to 1.
_Place = tuple[int, float]

_LOGGER = logging.getLogger(__name__)
_ID_COLUMN = "shape_id"
_VALUE_COLUMNS = ("shape_pt_lat", "shape_pt_lon", "shape_pt_sequence")
_METRES_PER_DEGREE = 111_195.0
_FARTHEST_STOP_METRES = 150.0
# An earlier pass of the track counts as the stop's when it is this much farther.
_EARLIER_PASS_METRES = 15.0
_SIMPLIFY_METRES = 5.0


class ShapeStore:
    """Tracks of shapes.txt, read one at a time; memory holds only where each one starts."""

    def __init__(self, path: Path) -> None:
        self._path = Path(path)
        self._lock = threading.Lock()
        self._index: dict[str, tuple[int, int]] | None = None
        self._columns: tuple[int, ...] = ()
        self._warned = False

    def warm_up(self) -> None:
        """Find the bytes of every shape now so the first track is not slow."""
        self._ensure_index()

    def points(self, shape_id: str) -> tuple[Point, ...] | None:
        """The points of a shape in order, or None when it cannot be trusted."""
        place = self._ensure_index().get(shape_id)
        if place is None:
            return None
        start, end = place
        try:
            with self._path.open("rb") as stream:
                stream.seek(start)
                lines = stream.read(end - start).decode("utf-8").splitlines()
            return self._read_points(shape_id, lines)
        except (OSError, ValueError, IndexError, csv.Error):
            return None

    def _read_points(self, shape_id: str, lines: list[str]) -> tuple[Point, ...]:
        id_column, lat_column, lon_column, sequence_column = self._columns
        points: list[Point] = []
        last_sequence = -1
        for row in csv.reader(lines, strict=True):
            lat, lon = float(row[lat_column]), float(row[lon_column])
            sequence = int(row[sequence_column])
            # Another id here means that the file changed after the index.
            if row[id_column] != shape_id or sequence <= last_sequence:
                raise ValueError("The rows of the shape are not in order")
            # Also refuses nan, which compares false with everything.
            if not (-90 <= lat <= 90 and -180 <= lon <= 180):
                raise ValueError("A point of the shape is not on Earth")
            last_sequence = sequence
            points.append((lat, lon))
        return tuple(points)

    def _ensure_index(self) -> dict[str, tuple[int, int]]:
        index = self._index
        if index is not None:
            return index
        with self._lock:
            if self._index is None:
                try:
                    self._index = self._load_index()
                except OSError:
                    # Not kept: the file may be readable at the next search.
                    self._warn_once()
                    return {}
                except (ValueError, csv.Error):
                    self._warn_once()
                    self._index = {}
            return self._index

    def _warn_once(self) -> None:
        if not self._warned:
            self._warned = True
            _LOGGER.warning("GTFS shapes.txt cannot be read; tracks are drawn straight")

    def _load_index(self) -> dict[str, tuple[int, int]]:
        """Map each shape to its first byte and the one after its last."""
        with self._path.open("rb") as stream:
            first_line = stream.readline()
            header = next(csv.reader([first_line.decode("utf-8-sig")], strict=True), [])
            self._columns = tuple(
                header.index(name) for name in (_ID_COLUMN, *_VALUE_COLUMNS)
            )
            id_column = self._columns[0]
            runs: list[tuple[bytes, int]] = []
            current = None
            # Millions of lines: the ones that start like the last read id are skipped.
            same_id: bytes | tuple[()] = ()
            for line in stream:
                if line.startswith(same_id):
                    continue
                if b'"' in line:
                    key = _quoted_field(line, id_column)
                    same_id = ()
                else:
                    fields = line.rstrip(b"\r\n").split(b",", id_column + 1)
                    key = fields[id_column] if len(fields) > id_column else b""
                    if id_column == 0:
                        same_id = key + b","
                if key != current:
                    runs.append((key, stream.tell() - len(line)))
                    current = key
            file_end = stream.tell()

        index: dict[str, tuple[int, int]] = {}
        split: set[str] = set()
        ends = [start for _, start in runs[1:]] + [file_end]
        for (key, start), end in zip(runs, ends):
            shape_id = key.decode("utf-8", "replace")
            if shape_id in index:
                split.add(shape_id)
            index[shape_id] = (start, end)
        for shape_id in split:
            del index[shape_id]
        return index


def _quoted_field(line: bytes, column: int) -> bytes:
    try:
        return next(csv.reader([line.decode("utf-8")]))[column].encode("utf-8")
    except (ValueError, IndexError, csv.Error):
        return b""


def ride_track(
    shape: Sequence[Point], stops: Sequence[Point | None], board: int, alight: int
) -> tuple[Point, ...] | None:
    """The track from stop `board` to stop `alight` of a trip along the shape.

    None when no stretch of the ride follows the shape.
    """
    return join_stretches(trip_stretches(shape, stops), stops, board, alight)


def join_stretches(
    stretches: Sequence[Stretch], stops: Sequence[Point | None], board: int, alight: int
) -> tuple[Point, ...] | None:
    """Join the stretches of a ride, straight from stop to stop where there is none."""
    ride = stretches[board:alight]
    if not any(ride):
        return None
    track: list[Point] = []
    previous: int | None = None
    for index in range(board, alight + 1):
        stop = stops[index]
        if stop is None:
            continue
        if previous is not None:
            stretch = stretches[previous] if previous == index - 1 else None
            for point in stretch or (stops[previous], stop):
                if not track or point != track[-1]:
                    track.append(point)
        previous = index
    return tuple(track)


def trip_stretches(
    shape: Sequence[Point], stops: Sequence[Point | None]
) -> tuple[Stretch, ...]:
    """The simplified track from each stop of a trip to the next one."""
    if len(shape) < 2:
        return (None,) * (len(stops) - 1)
    first_lat, first_lon = shape[0]
    metres_per_lon_degree = _METRES_PER_DEGREE * math.cos(math.radians(first_lat))

    def on_plane(point: Point) -> _Metres:
        return (
            (point[1] - first_lon) * metres_per_lon_degree,
            (point[0] - first_lat) * _METRES_PER_DEGREE,
        )

    line = [on_plane(point) for point in shape]
    places: list[_Place | None] = []
    start: _Place = (0, 0.0)
    last_placed: Point | None = None
    for stop in stops:
        # Without a placed stop in between, a repeat would find the same pass
        # again and the ride from it would draw the loop already travelled.
        if stop is None or stop == last_placed:
            places.append(None)
            continue
        place = _place_after(line, start, on_plane(stop))
        places.append(place)
        if place is not None:
            start, last_placed = place, stop

    stretches: list[Stretch] = []
    for one, other in zip(places, places[1:]):
        if one is None or other is None:
            stretches.append(None)
            continue
        between = range(one[0] + 1, other[0] + 1)
        points = [_along(shape, one), *(shape[i] for i in between), _along(shape, other)]
        kept = _simplified([on_plane(point) for point in points])
        # Two stops at the same place of the track have nothing to follow.
        moves = any(point != points[0] for point in points)
        stretches.append(tuple(points[i] for i in kept) if moves else None)
    return tuple(stretches)


def _along(points: Sequence[tuple[float, float]], place: _Place) -> tuple[float, float]:
    segment, share = place
    (a, b), (c, d) = points[segment], points[segment + 1]
    # Exactly the end of the segment, so that it is the same as the next one's start.
    return (c, d) if share == 1 else (a + share * (c - a), b + share * (d - b))


def _nearest_on_segment(
    a: _Metres, b: _Metres, point: _Metres, least_share: float = 0.0
) -> tuple[float, float]:
    """The distance to the segment and the share of it where that is."""
    along_x, along_y = b[0] - a[0], b[1] - a[1]
    to_x, to_y = point[0] - a[0], point[1] - a[1]
    square = along_x * along_x + along_y * along_y
    share = (to_x * along_x + to_y * along_y) / square if square else 1.0
    share = min(1.0, max(least_share, share))
    return math.hypot(to_x - share * along_x, to_y - share * along_y), share


def _place_after(line: Sequence[_Metres], start: _Place, stop: _Metres) -> _Place | None:
    """Place a stop on the part of the track after `start`, or None when it is too far.

    A track can pass a stop more than once: the first pass that is about as
    close as the closest one counts, so that a loop is not cut short.
    """
    first, first_share = start
    nearest = [
        _nearest_on_segment(line[i], line[i + 1], stop, first_share if i == first else 0.0)
        for i in range(first, len(line) - 1)
    ]
    least = min(distance for distance, _ in nearest)
    if least > _FARTHEST_STOP_METRES:
        return None
    limit = least + _EARLIER_PASS_METRES
    reached = next(i for i, (distance, _) in enumerate(nearest) if distance <= limit)
    # This pass goes on while the track stays in reach from one segment to the next.
    last = reached
    while last + 1 < len(nearest) and math.dist(line[first + last + 1], stop) <= limit:
        last += 1
    index = min(range(reached, last + 1), key=lambda i: nearest[i][0])
    return first + index, nearest[index][1]


def _simplified(line: Sequence[_Metres]) -> list[int]:
    """The indexes that Douglas-Peucker keeps, the two ends always among them."""
    kept = {0, len(line) - 1}
    open_parts = [(0, len(line) - 1)]
    while open_parts:
        start, end = open_parts.pop()
        farthest, index = max(
            (
                (_nearest_on_segment(line[start], line[end], line[i])[0], i)
                for i in range(start + 1, end)
            ),
            default=(0.0, start),
        )
        if farthest > _SIMPLIFY_METRES:
            kept.add(index)
            open_parts += [(start, index), (index, end)]
    return sorted(kept)
