from __future__ import annotations

import os
import unittest
from unittest.mock import patch

from app.config import Settings
from app.providers import RealProvider


def xweather_record(
    event_id: str = "xw-test-1",
    latitude: float = 28.5383,
    longitude: float = -81.3792,
) -> dict[str, object]:
    return {
        "id": event_id,
        "loc": {"lat": latitude, "long": longitude},
        "ob": {
            "timestampMS": 1783990800123,
            "dateTimeISOMS": "2026-07-13T21:00:00.123+00:00",
            "pulse": {"type": "cg", "peakamp": -18300},
        },
    }


class RealProviderTests(unittest.TestCase):
    def settings(self, **overrides: str) -> Settings:
        values = {
            "LIGHTNING_MODE": "real",
            "LIGHTNING_REAL_PROVIDER": "xweather",
            "XWEATHER_CLIENT_ID": "test-client",
            "XWEATHER_CLIENT_SECRET": "test-secret",
            "LIGHTNING_REAL_BUFFER_KM": "50",
        }
        values.update(overrides)
        with patch.dict(os.environ, values, clear=False):
            return Settings.from_environment()

    def test_normalizes_and_deduplicates_xweather_events(self) -> None:
        provider = RealProvider(self.settings())
        record = xweather_record()
        events, received, rejected, duplicates = provider.normalize_payload({
            "success": True,
            "response": [record, record],
        })

        self.assertEqual(received, 2)
        self.assertEqual(rejected, 0)
        self.assertEqual(duplicates, 1)
        self.assertEqual(len(events), 1)
        self.assertEqual(events[0].event_type, "cloud_to_ground")
        self.assertEqual(events[0].amperage, -18300)
        self.assertEqual(events[0].source, "live")

    def test_rejects_events_outside_florida_buffer(self) -> None:
        provider = RealProvider(self.settings(LIGHTNING_REAL_BUFFER_KM="10"))
        events, received, rejected, duplicates = provider.normalize_payload({
            "success": True,
            "response": [xweather_record(latitude=33.749, longitude=-84.388)],
        })

        self.assertEqual(received, 1)
        self.assertEqual(rejected, 1)
        self.assertEqual(duplicates, 0)
        self.assertEqual(events, [])

    def test_missing_credentials_reports_unavailable(self) -> None:
        with patch.dict(
            os.environ,
            {
                "LIGHTNING_MODE": "real",
                "LIGHTNING_REAL_PROVIDER": "xweather",
                "XWEATHER_CLIENT_ID": "",
                "XWEATHER_CLIENT_SECRET": "",
            },
            clear=False,
        ):
            provider = RealProvider(Settings.from_environment())

        health = provider.health_snapshot()
        self.assertFalse(provider.configured)
        self.assertEqual(health["status"], "unavailable")
        self.assertIn("not configured", str(health["detail"]))


if __name__ == "__main__":
    unittest.main()
