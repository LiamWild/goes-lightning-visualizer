from __future__ import annotations

import tempfile
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path

from app.archive import LightningArchive
from app.models import LightningEvent


class LightningArchiveTests(unittest.TestCase):
    def setUp(self) -> None:
        self.directory = tempfile.TemporaryDirectory()
        self.archive = LightningArchive(Path(self.directory.name) / "archive.sqlite3")
        self.archive.initialize()
        self.now = datetime(2026, 7, 14, 2, 0, tzinfo=timezone.utc)

    def tearDown(self) -> None:
        self.directory.cleanup()

    def event(self, event_id: str, minutes_ago: int) -> LightningEvent:
        return LightningEvent(
            id=event_id,
            timestamp=self.now - timedelta(minutes=minutes_ago),
            latitude=28.5383,
            longitude=-81.3792,
            source="goes-glm",
            intensity=0.72,
            energy=3.4e-15,
        )

    def test_prevents_duplicates_and_queries_ordered_range(self) -> None:
        self.assertTrue(self.archive.insert(self.event("newer", 2)))
        self.assertTrue(self.archive.insert(self.event("older", 10)))
        self.assertFalse(self.archive.insert(self.event("newer", 2)))

        events, truncated = self.archive.events_between(
            self.now - timedelta(minutes=15),
            self.now,
            10,
        )

        self.assertFalse(truncated)
        self.assertEqual([event["id"] for event in events], ["older", "newer"])
        self.assertEqual(events[0]["source"], "goes-glm")
        self.assertEqual(events[0]["energy"], 3.4e-15)

    def test_summary_range_and_retention_cleanup(self) -> None:
        self.archive.insert(self.event("recent", 3))
        self.archive.insert(self.event("hour", 45))
        self.archive.insert(self.event("expired", 24 * 60 + 1))

        self.assertEqual(self.archive.summary([5, 60, 1440], self.now), {
            "5": 1,
            "60": 2,
            "1440": 2,
        })
        self.assertEqual(self.archive.range()["count"], 3)
        self.assertEqual(self.archive.delete_expired(self.now), 1)
        self.assertEqual(self.archive.range()["count"], 2)

    def test_ignores_non_glm_events(self) -> None:
        event = self.event("not-glm", 1).model_copy(update={"source": "live"})
        self.assertFalse(self.archive.insert(event))
        self.assertEqual(self.archive.range()["count"], 0)


if __name__ == "__main__":
    unittest.main()
