from __future__ import annotations

import unittest
from pathlib import Path

from app.geography import StateBoundaryIndex


class StateBoundaryIndexTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.index = StateBoundaryIndex(
            Path(__file__).resolve().parents[2]
            / "public"
            / "data"
            / "us-contiguous-states.geo.json"
        )

    def test_locates_points_across_contiguous_united_states(self) -> None:
        expected = {
            (-81.3792, 28.5383): "FL",
            (-84.3880, 33.7490): "GA",
            (-104.9903, 39.7392): "CO",
            (-77.0369, 38.9072): "DC",
            (-74.0060, 40.7128): "NY",
        }
        for point, abbreviation in expected.items():
            with self.subTest(abbreviation=abbreviation):
                region = self.index.locate(point)
                self.assertIsNotNone(region)
                self.assertEqual(region.abbreviation, abbreviation)

    def test_excludes_alaska_hawaii_territories_and_foreign_points(self) -> None:
        excluded = [
            (-149.9003, 61.2181),  # Anchorage
            (-157.8583, 21.3069),  # Honolulu
            (-66.1057, 18.4655),  # San Juan
            (-79.3832, 43.6532),  # Toronto
        ]
        self.assertTrue(all(self.index.locate(point) is None for point in excluded))

    def test_buffer_accepts_near_coastal_activity_without_crossing_far_ocean(self) -> None:
        self.assertTrue(self.index.contains_with_buffer((-80.0, 27.0), 30))
        self.assertFalse(self.index.contains_with_buffer((-78.0, 27.0), 30))


if __name__ == "__main__":
    unittest.main()
