from __future__ import annotations

import asyncio
import json
import math
import random
from collections.abc import AsyncIterator
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path
from typing import TypeAlias
from uuid import uuid4

from .config import Settings
from .models import LightningEvent

GeoPosition: TypeAlias = tuple[float, float]
GeoRing: TypeAlias = list[list[float]]
GeoPolygon: TypeAlias = list[GeoRing]


async def _sleep_or_stop(stop: asyncio.Event, duration: float) -> bool:
    if duration <= 0:
        return stop.is_set()
    try:
        await asyncio.wait_for(stop.wait(), timeout=duration)
        return True
    except TimeoutError:
        return False


async def recorded_events(settings: Settings, stop: asyncio.Event) -> AsyncIterator[LightningEvent]:
    payload = json.loads(settings.recorded_file.read_text(encoding="utf-8"))
    if not isinstance(payload, list):
        raise ValueError("Recorded lightning file must contain a JSON array")

    events = sorted(
        (LightningEvent.model_validate(item) for item in payload),
        key=lambda event: event.timestamp,
    )
    if not events:
        raise ValueError("Recorded lightning file contains no events")

    run_id = uuid4().hex[:10]
    iteration = 0
    while not stop.is_set():
        previous_offset = 0.0
        first_timestamp = events[0].timestamp

        for event in events:
            offset = (event.timestamp - first_timestamp).total_seconds() / settings.recorded_speed
            if await _sleep_or_stop(stop, max(0.0, offset - previous_offset)):
                return
            previous_offset = offset
            yield event.model_copy(update={
                "id": f"{event.id}-{run_id}-loop-{iteration}",
                "source": "live",
            })

        if not settings.recorded_loop:
            return
        iteration += 1
        if await _sleep_or_stop(stop, 1.2):
            return


def _point_in_ring(point: GeoPosition, ring: GeoRing) -> bool:
    longitude, latitude = point
    inside = False
    previous = len(ring) - 1
    for current in range(len(ring)):
        current_longitude, current_latitude = ring[current]
        previous_longitude, previous_latitude = ring[previous]
        crosses = (current_latitude > latitude) != (previous_latitude > latitude)
        if crosses:
            edge_longitude = (
                (previous_longitude - current_longitude)
                * (latitude - current_latitude)
                / (previous_latitude - current_latitude)
                + current_longitude
            )
            if longitude < edge_longitude:
                inside = not inside
        previous = current
    return inside


class FloridaMask:
    def __init__(self, source: Path) -> None:
        payload = json.loads(source.read_text(encoding="utf-8"))
        coordinates = payload["features"][0]["geometry"]["coordinates"]
        self._polygons: list[GeoPolygon] = coordinates
        points = [point for polygon in self._polygons for ring in polygon for point in ring]
        self._bounds = (
            min(point[0] for point in points),
            min(point[1] for point in points),
            max(point[0] for point in points),
            max(point[1] for point in points),
        )
        self._rings = [ring for polygon in self._polygons for ring in polygon]

    def contains(self, point: GeoPosition) -> bool:
        return any(
            _point_in_ring(point, polygon[0])
            and not any(_point_in_ring(point, hole) for hole in polygon[1:])
            for polygon in self._polygons
        )

    def contains_with_buffer(self, point: GeoPosition, buffer_km: float) -> bool:
        if self.contains(point):
            return True
        if buffer_km <= 0:
            return False

        longitude, latitude = point
        minimum_longitude, minimum_latitude, maximum_longitude, maximum_latitude = self._bounds
        latitude_margin = buffer_km / 111.32
        longitude_margin = buffer_km / max(1.0, 111.32 * math.cos(math.radians(latitude)))
        if not (
            minimum_longitude - longitude_margin <= longitude <= maximum_longitude + longitude_margin
            and minimum_latitude - latitude_margin <= latitude <= maximum_latitude + latitude_margin
        ):
            return False

        latitude_scale = 111.32
        longitude_scale = max(1.0, 111.32 * math.cos(math.radians(latitude)))
        for ring in self._rings:
            for start, end in zip(ring, ring[1:]):
                start_x = (start[0] - longitude) * longitude_scale
                start_y = (start[1] - latitude) * latitude_scale
                end_x = (end[0] - longitude) * longitude_scale
                end_y = (end[1] - latitude) * latitude_scale
                delta_x = end_x - start_x
                delta_y = end_y - start_y
                length_squared = delta_x * delta_x + delta_y * delta_y
                if length_squared == 0:
                    distance = math.hypot(start_x, start_y)
                else:
                    projection = max(
                        0.0,
                        min(1.0, -(start_x * delta_x + start_y * delta_y) / length_squared),
                    )
                    distance = math.hypot(
                        start_x + projection * delta_x,
                        start_y + projection * delta_y,
                    )
                if distance <= buffer_km:
                    return True
        return False

    def random_position(self) -> GeoPosition:
        minimum_longitude, minimum_latitude, maximum_longitude, maximum_latitude = self._bounds
        for _ in range(500):
            point = (
                random.uniform(minimum_longitude, maximum_longitude),
                random.uniform(minimum_latitude, maximum_latitude),
            )
            if self.contains(point):
                return point
        return (-81.5158, 27.6648)


def _offset(point: GeoPosition, east_km: float, north_km: float) -> GeoPosition:
    longitude, latitude = point
    latitude_offset = north_km / 111.32
    longitude_offset = east_km / (111.32 * math.cos(math.radians(latitude)))
    return longitude + longitude_offset, latitude + latitude_offset


@dataclass
class StormCell:
    center: GeoPosition
    radius_km: float
    direction_degrees: float
    speed_kph: float
    intensity: float
    trend: float
    age_seconds: float
    lifetime_seconds: float


def _create_cell(mask: FloridaMask) -> StormCell:
    return StormCell(
        center=mask.random_position(),
        radius_km=random.uniform(30, 70),
        direction_degrees=random.uniform(25, 125),
        speed_kph=random.uniform(22, 52),
        intensity=random.uniform(0.35, 0.75),
        trend=random.uniform(0.015, 0.05),
        age_seconds=0,
        lifetime_seconds=random.uniform(90, 180),
    )


def _update_cell(cell: StormCell, settings: Settings, mask: FloridaMask) -> None:
    tick = settings.simulated_tick_seconds
    cell.age_seconds += tick
    lifecycle = cell.age_seconds / cell.lifetime_seconds
    if lifecycle > 0.7:
        cell.trend = -abs(cell.trend)
    elif random.random() < tick / 18:
        cell.trend = random.uniform(-0.035, 0.05)

    movement_hours = tick / 3600 * settings.simulated_movement_scale
    distance = cell.speed_kph * movement_hours
    direction = math.radians(cell.direction_degrees)
    candidate = _offset(
        cell.center,
        math.sin(direction) * distance,
        math.cos(direction) * distance,
    )
    if mask.contains(candidate):
        cell.center = candidate
    else:
        cell.trend = -abs(cell.trend)

    cell.intensity = min(1.0, max(0.02, cell.intensity + cell.trend * tick))
    cell.radius_km = min(90, max(22, cell.radius_km + cell.trend * tick * 3))


def _strike_position(cell: StormCell, mask: FloridaMask) -> GeoPosition | None:
    for _ in range(30):
        angle = random.random() * math.tau
        distance = cell.radius_km * random.random() ** 1.8
        point = _offset(
            cell.center,
            math.cos(angle) * distance,
            math.sin(angle) * distance,
        )
        if mask.contains(point):
            return point
    return cell.center if mask.contains(cell.center) else None


async def simulated_events(settings: Settings, stop: asyncio.Event) -> AsyncIterator[LightningEvent]:
    mask = FloridaMask(settings.florida_file)
    cells = [_create_cell(mask) for _ in range(settings.simulated_cells)]

    while not stop.is_set():
        tick = settings.simulated_tick_seconds
        for cell in cells:
            _update_cell(cell, settings, mask)
            expected = (
                settings.simulated_events_per_minute
                * cell.intensity ** 1.35
                * tick
                / 60
            )
            strike_count = int(expected) + (1 if random.random() < expected % 1 else 0)

            for _ in range(strike_count):
                position = _strike_position(cell, mask)
                if position is None:
                    continue
                longitude, latitude = position
                polarity = -1 if random.random() < 0.78 else 1
                yield LightningEvent(
                    id=f"backend-sim-{uuid4().hex}",
                    timestamp=datetime.now(timezone.utc),
                    latitude=latitude,
                    longitude=longitude,
                    eventType="cloud_to_ground" if random.random() < 0.42 else "in_cloud",
                    intensity=min(1.0, max(0.2, cell.intensity * random.uniform(0.78, 1.18))),
                    amperage=polarity * random.uniform(9_000, 42_000),
                    source="live",
                )

        cells = [
            cell
            for cell in cells
            if cell.age_seconds < cell.lifetime_seconds and cell.intensity > 0.025
        ]
        while len(cells) < settings.simulated_cells:
            cells.append(_create_cell(mask))

        if await _sleep_or_stop(stop, tick):
            return
