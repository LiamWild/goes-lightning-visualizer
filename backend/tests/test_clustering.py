from __future__ import annotations

import unittest
from datetime import datetime, timedelta, timezone

from app.clustering import StormClusterTracker
from app.models import LightningEvent


class StormClusterTrackerTests(unittest.TestCase):
    def setUp(self) -> None:
        self.now = datetime(2026, 7, 14, 2, 0, tzinfo=timezone.utc)

    def event(
        self,
        event_id: str,
        latitude: float,
        longitude: float,
        *,
        minutes: float = 0,
    ) -> LightningEvent:
        return LightningEvent(
            id=event_id,
            timestamp=self.now + timedelta(minutes=minutes),
            latitude=latitude,
            longitude=longitude,
            source="goes-glm",
        )

    def tracker(self, **overrides: float | int) -> StormClusterTracker:
        values: dict[str, float | int] = {
            "distance_km": 22,
            "active_window_minutes": 15,
            "minimum_flashes": 3,
            "expiration_minutes": 20,
            "tracking_tolerance_km": 45,
        }
        values.update(overrides)
        return StormClusterTracker(**values)

    def add_compact_group(
        self,
        tracker: StormClusterTracker,
        prefix: str,
        latitude: float,
        longitude: float,
        *,
        minutes: float = 0,
    ) -> None:
        for index, (latitude_offset, longitude_offset) in enumerate((
            (0.0, 0.0),
            (0.025, 0.018),
            (-0.018, -0.022),
            (0.012, -0.016),
        )):
            tracker.ingest(self.event(
                f"{prefix}-{index}",
                latitude + latitude_offset,
                longitude + longitude_offset,
                minutes=minutes,
            ))

    def test_one_cluster_has_expected_metrics_and_label(self) -> None:
        tracker = self.tracker()
        self.add_compact_group(tracker, "orlando", 28.5383, -81.3792)

        snapshot = tracker.snapshot(self.now)
        clusters = snapshot["clusters"]

        self.assertEqual(len(clusters), 1)
        self.assertEqual(clusters[0]["id"], "storm-0001")
        self.assertEqual(clusters[0]["flashes5m"], 4)
        self.assertEqual(clusters[0]["flashes15m"], 4)
        self.assertEqual(clusters[0]["flashes60m"], 4)
        self.assertEqual(clusters[0]["label"], "Near Orlando")

    def test_multiple_distant_clusters_remain_separate(self) -> None:
        tracker = self.tracker()
        self.add_compact_group(tracker, "orlando", 28.5383, -81.3792)
        self.add_compact_group(tracker, "miami", 25.7617, -80.1918)

        clusters = tracker.snapshot(self.now)["clusters"]

        self.assertEqual(len(clusters), 2)
        self.assertEqual({cluster["label"] for cluster in clusters}, {"Near Orlando", "Near Miami"})

    def test_cluster_id_stays_stable_as_activity_moves(self) -> None:
        tracker = self.tracker()
        self.add_compact_group(tracker, "first", 28.50, -81.50)
        first_id = tracker.snapshot(self.now)["clusters"][0]["id"]

        self.add_compact_group(tracker, "second", 28.53, -81.42, minutes=2)
        updated = tracker.snapshot(self.now + timedelta(minutes=2))["clusters"]

        self.assertEqual(len(updated), 1)
        self.assertEqual(updated[0]["id"], first_id)
        self.assertIsNotNone(updated[0].get("movementDirectionDegrees"))
        self.assertIsNotNone(updated[0].get("movementSpeedKph"))

    def test_two_clusters_merge_when_dense_bridge_forms(self) -> None:
        tracker = self.tracker(distance_km=18, tracking_tolerance_km=55)
        self.add_compact_group(tracker, "west", 28.45, -81.65)
        self.add_compact_group(tracker, "east", 28.45, -80.95)
        self.assertEqual(len(tracker.snapshot(self.now)["clusters"]), 2)

        bridge_longitudes = (-81.50, -81.35, -81.20, -81.08)
        for group_index, longitude in enumerate(bridge_longitudes):
            self.add_compact_group(
                tracker,
                f"bridge-{group_index}",
                28.45,
                longitude,
                minutes=1,
            )

        merged = tracker.snapshot(self.now + timedelta(minutes=1))["clusters"]
        self.assertEqual(len(merged), 1)

    def test_cluster_dissipates_then_expires(self) -> None:
        tracker = self.tracker(
            active_window_minutes=2,
            expiration_minutes=4,
        )
        self.add_compact_group(tracker, "short", 27.95, -82.45)
        stable_id = tracker.snapshot(self.now)["clusters"][0]["id"]

        fading = tracker.snapshot(self.now + timedelta(minutes=3))["clusters"]
        self.assertEqual([cluster["id"] for cluster in fading], [stable_id])
        self.assertEqual(fading[0]["flashes5m"], 4)

        expired = tracker.snapshot(self.now + timedelta(minutes=5))["clusters"]
        self.assertEqual(expired, [])


if __name__ == "__main__":
    unittest.main()
