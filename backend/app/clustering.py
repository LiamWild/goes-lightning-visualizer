from __future__ import annotations

from collections import defaultdict, deque
from dataclasses import dataclass, field
from datetime import datetime, timedelta, timezone
from math import asin, atan2, cos, degrees, floor, radians, sin, sqrt

from .models import LightningEvent, StormCluster

EARTH_RADIUS_KM = 6_371.0088


def _utc(value: datetime) -> datetime:
    return value.astimezone(timezone.utc) if value.tzinfo else value.replace(tzinfo=timezone.utc)


def geographic_distance_km(
    latitude_a: float,
    longitude_a: float,
    latitude_b: float,
    longitude_b: float,
) -> float:
    latitude_delta = radians(latitude_b - latitude_a)
    longitude_delta = radians(longitude_b - longitude_a)
    latitude_a_radians = radians(latitude_a)
    latitude_b_radians = radians(latitude_b)
    haversine = (
        sin(latitude_delta / 2) ** 2
        + cos(latitude_a_radians) * cos(latitude_b_radians) * sin(longitude_delta / 2) ** 2
    )
    return 2 * EARTH_RADIUS_KM * asin(min(1.0, sqrt(haversine)))


def movement_bearing_degrees(
    latitude_a: float,
    longitude_a: float,
    latitude_b: float,
    longitude_b: float,
) -> float:
    latitude_a_radians = radians(latitude_a)
    latitude_b_radians = radians(latitude_b)
    longitude_delta = radians(longitude_b - longitude_a)
    y = sin(longitude_delta) * cos(latitude_b_radians)
    x = (
        cos(latitude_a_radians) * sin(latitude_b_radians)
        - sin(latitude_a_radians) * cos(latitude_b_radians) * cos(longitude_delta)
    )
    return (degrees(atan2(y, x)) + 360) % 360


LANDMARKS: tuple[tuple[str, float, float], ...] = (
    ("Lake Okeechobee", 26.9342, -80.8003),
    ("Orlando", 28.5383, -81.3792),
    ("Tampa", 27.9506, -82.4572),
    ("Jacksonville", 30.3322, -81.6557),
    ("Miami", 25.7617, -80.1918),
    ("Tallahassee", 30.4383, -84.2807),
    ("Fort Myers", 26.6406, -81.8723),
    ("Key West", 24.5551, -81.7800),
)

CARDINALS = ("North", "Northeast", "East", "Southeast", "South", "Southwest", "West", "Northwest")


def geographic_label(latitude: float, longitude: float) -> str:
    name, landmark_latitude, landmark_longitude = min(
        LANDMARKS,
        key=lambda landmark: geographic_distance_km(
            latitude,
            longitude,
            landmark[1],
            landmark[2],
        ),
    )
    distance = geographic_distance_km(latitude, longitude, landmark_latitude, landmark_longitude)
    if distance <= 28:
        return f"Near {name}"
    if distance <= 125:
        bearing = movement_bearing_degrees(
            landmark_latitude,
            landmark_longitude,
            latitude,
            longitude,
        )
        direction = CARDINALS[int((bearing + 22.5) // 45) % 8]
        return f"{direction} of {name}"
    if latitude >= 30:
        return "Florida Panhandle" if longitude < -83 else "Northeast Florida"
    if latitude >= 28.7:
        return "North Florida"
    if latitude >= 26.8:
        return "Central Florida"
    if latitude >= 24.9:
        return "South Florida"
    return "Florida Keys"


@dataclass
class ClusterDetection:
    events: list[LightningEvent]
    latitude: float
    longitude: float
    radius_km: float
    first_seen: datetime
    last_seen: datetime


@dataclass
class ClusterTrack:
    id: str
    latitude: float
    longitude: float
    radius_km: float
    first_seen: datetime
    last_seen: datetime
    history: deque[tuple[datetime, float, float]] = field(default_factory=lambda: deque(maxlen=24))


class StormClusterTracker:
    """A small spatiotemporal DBSCAN tracker for recent lightning flashes."""

    def __init__(
        self,
        *,
        distance_km: float = 28,
        active_window_minutes: int = 15,
        minimum_flashes: int = 4,
        expiration_minutes: int = 20,
        tracking_tolerance_km: float = 55,
    ) -> None:
        self.distance_km = distance_km
        self.active_window = timedelta(minutes=active_window_minutes)
        self.minimum_flashes = minimum_flashes
        self.expiration = timedelta(minutes=expiration_minutes)
        self.tracking_tolerance_km = tracking_tolerance_km
        self._events: dict[str, LightningEvent] = {}
        self._tracks: dict[str, ClusterTrack] = {}
        self._next_id = 1

    @classmethod
    def from_settings(cls, settings: object) -> "StormClusterTracker":
        return cls(
            distance_km=getattr(settings, "cluster_distance_km"),
            active_window_minutes=getattr(settings, "cluster_active_window_minutes"),
            minimum_flashes=getattr(settings, "cluster_minimum_flashes"),
            expiration_minutes=getattr(settings, "cluster_expiration_minutes"),
            tracking_tolerance_km=getattr(settings, "cluster_tracking_tolerance_km"),
        )

    def ingest(self, event: LightningEvent) -> bool:
        if event.id in self._events:
            return False
        self._events[event.id] = event.model_copy(update={"timestamp": _utc(event.timestamp)})
        return True

    def ingest_many(self, events: list[LightningEvent]) -> int:
        return sum(1 for event in events if self.ingest(event))

    def snapshot(self, observed_at: datetime | None = None) -> dict[str, object]:
        now = _utc(observed_at or datetime.now(timezone.utc))
        self._prune(now)
        detections = self._detect(now)
        clusters = self._track(detections, now)
        return {
            "generatedAt": now.isoformat(),
            "clusters": [cluster.api_payload() for cluster in clusters],
            "configuration": {
                "distanceKm": self.distance_km,
                "activeWindowMinutes": int(self.active_window.total_seconds() / 60),
                "minimumFlashes": self.minimum_flashes,
                "expirationMinutes": int(self.expiration.total_seconds() / 60),
                "trackingToleranceKm": self.tracking_tolerance_km,
            },
        }

    def _prune(self, now: datetime) -> None:
        retention = max(timedelta(minutes=60), self.active_window, self.expiration)
        cutoff = now - retention
        self._events = {
            event_id: event
            for event_id, event in self._events.items()
            if event.timestamp >= cutoff
        }
        self._tracks = {
            cluster_id: track
            for cluster_id, track in self._tracks.items()
            if now - track.last_seen <= self.expiration
        }

    def _detect(self, now: datetime) -> list[ClusterDetection]:
        cutoff = now - self.active_window
        active = [
            event for event in self._events.values()
            if cutoff <= event.timestamp <= now + timedelta(minutes=1)
        ]
        if len(active) < self.minimum_flashes:
            return []

        labels = self._dbscan(active)
        detections: list[ClusterDetection] = []
        for indices in labels:
            members = [active[index] for index in indices]
            latitude = sum(event.latitude for event in members) / len(members)
            longitude = sum(event.longitude for event in members) / len(members)
            distances = sorted(
                geographic_distance_km(latitude, longitude, event.latitude, event.longitude)
                for event in members
            )
            percentile_index = min(len(distances) - 1, int(len(distances) * 0.9))
            radius = max(5.0, distances[percentile_index] + self.distance_km * 0.35)
            detections.append(ClusterDetection(
                events=members,
                latitude=latitude,
                longitude=longitude,
                radius_km=min(180.0, radius),
                first_seen=min(event.timestamp for event in members),
                last_seen=max(event.timestamp for event in members),
            ))
        return sorted(detections, key=lambda detection: len(detection.events), reverse=True)

    def _dbscan(self, events: list[LightningEvent]) -> list[list[int]]:
        latitude_step = self.distance_km / 111.32
        longitude_step = self.distance_km / (111.32 * cos(radians(28)))
        buckets: dict[tuple[int, int], list[int]] = defaultdict(list)
        for index, event in enumerate(events):
            buckets[(floor(event.latitude / latitude_step), floor(event.longitude / longitude_step))].append(index)

        def neighbors(index: int) -> list[int]:
            event = events[index]
            cell = (floor(event.latitude / latitude_step), floor(event.longitude / longitude_step))
            nearby: list[int] = []
            for latitude_offset in (-1, 0, 1):
                for longitude_offset in (-1, 0, 1):
                    for candidate_index in buckets.get(
                        (cell[0] + latitude_offset, cell[1] + longitude_offset),
                        (),
                    ):
                        candidate = events[candidate_index]
                        if abs((candidate.timestamp - event.timestamp).total_seconds()) > self.active_window.total_seconds():
                            continue
                        if geographic_distance_km(
                            event.latitude,
                            event.longitude,
                            candidate.latitude,
                            candidate.longitude,
                        ) <= self.distance_km:
                            nearby.append(candidate_index)
            return nearby

        visited: set[int] = set()
        assigned: set[int] = set()
        clusters: list[list[int]] = []
        for index in range(len(events)):
            if index in visited:
                continue
            visited.add(index)
            adjacent = neighbors(index)
            if len(adjacent) < self.minimum_flashes:
                continue

            cluster: list[int] = []
            queue = deque(adjacent)
            queued = set(adjacent)
            while queue:
                candidate_index = queue.popleft()
                if candidate_index not in visited:
                    visited.add(candidate_index)
                    candidate_neighbors = neighbors(candidate_index)
                    if len(candidate_neighbors) >= self.minimum_flashes:
                        for neighbor_index in candidate_neighbors:
                            if neighbor_index not in queued:
                                queue.append(neighbor_index)
                                queued.add(neighbor_index)
                if candidate_index not in assigned:
                    assigned.add(candidate_index)
                    cluster.append(candidate_index)
            if cluster:
                clusters.append(cluster)
        return clusters

    def _track(self, detections: list[ClusterDetection], now: datetime) -> list[StormCluster]:
        available_tracks = set(self._tracks)
        output_tracks: list[ClusterTrack] = []

        for detection in detections:
            candidates: list[tuple[float, str]] = []
            for cluster_id in available_tracks:
                track = self._tracks[cluster_id]
                distance = geographic_distance_km(
                    track.latitude,
                    track.longitude,
                    detection.latitude,
                    detection.longitude,
                )
                tolerance = self.tracking_tolerance_km + max(track.radius_km, detection.radius_km) * 0.35
                if distance <= tolerance:
                    candidates.append((distance, cluster_id))

            if candidates:
                _, cluster_id = min(candidates)
                available_tracks.remove(cluster_id)
                track = self._tracks[cluster_id]
                for candidate_distance, merged_id in candidates:
                    if merged_id == cluster_id:
                        continue
                    merged_track = self._tracks[merged_id]
                    merge_extent = detection.radius_km + merged_track.radius_km + self.distance_km * 0.5
                    if candidate_distance <= merge_extent:
                        available_tracks.discard(merged_id)
                        self._tracks.pop(merged_id, None)
                track.latitude = detection.latitude
                track.longitude = detection.longitude
                track.radius_km = detection.radius_km
                track.first_seen = min(track.first_seen, detection.first_seen)
                track.last_seen = max(track.last_seen, detection.last_seen)
            else:
                cluster_id = f"storm-{self._next_id:04d}"
                self._next_id += 1
                track = ClusterTrack(
                    id=cluster_id,
                    latitude=detection.latitude,
                    longitude=detection.longitude,
                    radius_km=detection.radius_km,
                    first_seen=detection.first_seen,
                    last_seen=detection.last_seen,
                )
                self._tracks[cluster_id] = track

            if not track.history or (
                detection.last_seen - track.history[-1][0]
            ).total_seconds() >= 30:
                track.history.append((detection.last_seen, detection.latitude, detection.longitude))
            output_tracks.append(track)

        for cluster_id in available_tracks:
            track = self._tracks[cluster_id]
            if now - track.last_seen <= self.expiration:
                output_tracks.append(track)

        clusters = [self._to_model(track, now) for track in output_tracks]
        clusters.sort(key=lambda cluster: (cluster.flashes_per_minute, cluster.flashes_15m), reverse=True)
        return clusters

    def _to_model(self, track: ClusterTrack, now: datetime) -> StormCluster:
        radius = max(track.radius_km, self.distance_km)

        def count(minutes: int) -> int:
            cutoff = now - timedelta(minutes=minutes)
            return sum(
                1
                for event in self._events.values()
                if cutoff <= event.timestamp <= now + timedelta(minutes=1)
                and geographic_distance_km(
                    track.latitude,
                    track.longitude,
                    event.latitude,
                    event.longitude,
                ) <= radius + self.tracking_tolerance_km * 0.25
            )

        flashes_5m = count(5)
        flashes_15m = count(15)
        flashes_60m = count(60)
        prior_cutoff = now - timedelta(minutes=10)
        recent_cutoff = now - timedelta(minutes=5)
        previous_5m = sum(
            1
            for event in self._events.values()
            if prior_cutoff <= event.timestamp < recent_cutoff
            and geographic_distance_km(
                track.latitude,
                track.longitude,
                event.latitude,
                event.longitude,
            ) <= radius + self.tracking_tolerance_km * 0.25
        )
        trend = max(-2.0, min(2.0, (flashes_5m - previous_5m) / max(previous_5m, 1)))

        direction: float | None = None
        speed: float | None = None
        if len(track.history) >= 2:
            start_time, start_latitude, start_longitude = track.history[0]
            end_time, end_latitude, end_longitude = track.history[-1]
            hours = (end_time - start_time).total_seconds() / 3_600
            if hours >= 1 / 60:
                distance = geographic_distance_km(
                    start_latitude,
                    start_longitude,
                    end_latitude,
                    end_longitude,
                )
                direction = movement_bearing_degrees(
                    start_latitude,
                    start_longitude,
                    end_latitude,
                    end_longitude,
                )
                speed = min(250.0, distance / hours)

        return StormCluster(
            id=track.id,
            label=geographic_label(track.latitude, track.longitude),
            latitude=track.latitude,
            longitude=track.longitude,
            radiusKm=track.radius_km,
            flashes5m=flashes_5m,
            flashes15m=flashes_15m,
            flashes60m=flashes_60m,
            flashesPerMinute=flashes_5m / 5,
            activityTrend=trend,
            firstSeen=track.first_seen,
            lastSeen=track.last_seen,
            movementDirectionDegrees=direction,
            movementSpeedKph=speed,
        )
