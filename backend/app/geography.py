from __future__ import annotations

import json
import math
from dataclasses import dataclass
from pathlib import Path
from typing import TypeAlias


GeoPosition: TypeAlias = tuple[float, float]
GeoRing: TypeAlias = tuple[GeoPosition, ...]
GeoPolygon: TypeAlias = tuple[GeoRing, ...]
GeoBounds: TypeAlias = tuple[float, float, float, float]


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


def _point_in_bounds(point: GeoPosition, bounds: GeoBounds) -> bool:
    longitude, latitude = point
    minimum_longitude, minimum_latitude, maximum_longitude, maximum_latitude = bounds
    return (
        minimum_longitude <= longitude <= maximum_longitude
        and minimum_latitude <= latitude <= maximum_latitude
    )


def _expanded_bounds_contains(
    point: GeoPosition,
    bounds: GeoBounds,
    buffer_km: float,
) -> bool:
    longitude, latitude = point
    latitude_margin = buffer_km / 111.32
    longitude_margin = buffer_km / max(1.0, 111.32 * math.cos(math.radians(latitude)))
    minimum_longitude, minimum_latitude, maximum_longitude, maximum_latitude = bounds
    return (
        minimum_longitude - longitude_margin <= longitude <= maximum_longitude + longitude_margin
        and minimum_latitude - latitude_margin <= latitude <= maximum_latitude + latitude_margin
    )


def _ring_distance_km(point: GeoPosition, ring: GeoRing) -> float:
    longitude, latitude = point
    latitude_scale = 111.32
    longitude_scale = max(1.0, 111.32 * math.cos(math.radians(latitude)))
    minimum_distance = math.inf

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
        minimum_distance = min(minimum_distance, distance)

    return minimum_distance


def _normalize_polygons(geometry: object) -> tuple[GeoPolygon, ...]:
    if not isinstance(geometry, dict):
        raise ValueError("State boundary feature is missing geometry")
    geometry_type = geometry.get("type")
    coordinates = geometry.get("coordinates")
    if not isinstance(coordinates, list):
        raise ValueError("State boundary feature has invalid coordinates")
    raw_polygons = [coordinates] if geometry_type == "Polygon" else coordinates
    if geometry_type not in {"Polygon", "MultiPolygon"}:
        raise ValueError(f"Unsupported state geometry: {geometry_type}")

    return tuple(
        tuple(
            tuple((float(point[0]), float(point[1])) for point in ring)
            for ring in polygon
        )
        for polygon in raw_polygons
    )


@dataclass(frozen=True)
class StateRegion:
    state_id: str
    abbreviation: str
    name: str
    polygons: tuple[GeoPolygon, ...]
    bounds: GeoBounds

    def contains(self, point: GeoPosition) -> bool:
        if not _point_in_bounds(point, self.bounds):
            return False
        return any(
            _point_in_ring(point, polygon[0])
            and not any(_point_in_ring(point, hole) for hole in polygon[1:])
            for polygon in self.polygons
        )

    def is_within_buffer(self, point: GeoPosition, buffer_km: float) -> bool:
        if not _expanded_bounds_contains(point, self.bounds, buffer_km):
            return False
        return any(
            _ring_distance_km(point, ring) <= buffer_km
            for polygon in self.polygons
            for ring in polygon
        )


class StateBoundaryIndex:
    """Point-in-polygon index for the checked-in contiguous-US state asset."""

    def __init__(self, source: Path) -> None:
        payload = json.loads(source.read_text(encoding="utf-8"))
        features = payload.get("features")
        if not isinstance(features, list) or not features:
            raise ValueError("State boundary GeoJSON contains no features")

        regions: list[StateRegion] = []
        for feature in features:
            properties = feature.get("properties", {})
            polygons = _normalize_polygons(feature.get("geometry"))
            points = [
                point
                for polygon in polygons
                for ring in polygon
                for point in ring
            ]
            regions.append(StateRegion(
                state_id=str(properties.get("STATEFP") or properties["GEOID"]),
                abbreviation=str(properties.get("STUSPS") or properties["STUSAB"]),
                name=str(properties["NAME"]),
                polygons=polygons,
                bounds=(
                    min(point[0] for point in points),
                    min(point[1] for point in points),
                    max(point[0] for point in points),
                    max(point[1] for point in points),
                ),
            ))

        self.regions = tuple(sorted(regions, key=lambda region: region.state_id))

    def locate(self, point: GeoPosition) -> StateRegion | None:
        return next((region for region in self.regions if region.contains(point)), None)

    def contains_with_buffer(self, point: GeoPosition, buffer_km: float) -> bool:
        if self.locate(point) is not None:
            return True
        if buffer_km <= 0:
            return False
        return any(region.is_within_buffer(point, buffer_km) for region in self.regions)
