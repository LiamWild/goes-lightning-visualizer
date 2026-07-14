from __future__ import annotations

import sqlite3
import tempfile
import unittest
from contextlib import closing
from datetime import datetime, timedelta, timezone
from pathlib import Path

from app.archive import LightningArchive
from app.geography import StateBoundaryIndex
from app.models import LightningEvent


class LightningArchiveTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.state_index = StateBoundaryIndex(
            Path(__file__).resolve().parents[2]
            / "public"
            / "data"
            / "us-contiguous-states.geo.json"
        )

    def setUp(self) -> None:
        self.directory = tempfile.TemporaryDirectory()
        self.archive = LightningArchive(
            Path(self.directory.name) / "archive.sqlite3",
            state_index=self.state_index,
        )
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

    def event_at(
        self,
        event_id: str,
        minutes_ago: int,
        latitude: float,
        longitude: float,
    ) -> LightningEvent:
        return self.event(event_id, minutes_ago).model_copy(update={
            "latitude": latitude,
            "longitude": longitude,
        })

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

    def test_summarizes_recent_flashes_by_contiguous_state(self) -> None:
        self.archive.insert(self.event_at("fl", 3, 28.5383, -81.3792))
        self.archive.insert(self.event_at("ga", 10, 33.7490, -84.3880))
        self.archive.insert(self.event_at("ny", 50, 40.7128, -74.0060))
        self.archive.insert(self.event_at("old-ca", 61, 34.0522, -118.2437))
        self.archive.insert(self.event_at("hi", 2, 21.3069, -157.8583))

        summary = self.archive.state_summary([5, 15, 60], self.now)
        states = {state["abbreviation"]: state for state in summary["states"]}

        self.assertEqual(len(states), 49)
        self.assertEqual(states["FL"]["totals"], {"5": 1, "15": 1, "60": 1})
        self.assertEqual(states["GA"]["totals"], {"5": 0, "15": 1, "60": 1})
        self.assertEqual(states["NY"]["totals"], {"5": 0, "15": 0, "60": 1})
        self.assertEqual(states["CA"]["totals"], {"5": 0, "15": 0, "60": 0})
        self.assertEqual(summary["unassigned"], {"5": 1, "15": 1, "60": 1})

    def test_initialization_backfills_state_ids_in_existing_database(self) -> None:
        path = Path(self.directory.name) / "legacy.sqlite3"
        event = self.event("legacy-fl", 2)
        with closing(sqlite3.connect(path)) as connection:
            with connection:
                connection.executescript(
                    """
                    CREATE TABLE lightning_flashes (
                        id TEXT PRIMARY KEY,
                        timestamp TEXT NOT NULL,
                        timestamp_ms INTEGER NOT NULL,
                        latitude REAL NOT NULL,
                        longitude REAL NOT NULL,
                        source TEXT NOT NULL,
                        intensity REAL,
                        energy REAL
                    );
                    """
                )
                connection.execute(
                    """
                    INSERT INTO lightning_flashes VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        event.id,
                        event.timestamp.isoformat(),
                        int(event.timestamp.timestamp() * 1000),
                        event.latitude,
                        event.longitude,
                        event.source,
                        event.intensity,
                        event.energy,
                    ),
                )

        migrated = LightningArchive(path, state_index=self.state_index)
        migrated.initialize()
        with closing(sqlite3.connect(path)) as connection:
            state_id = connection.execute(
                "SELECT state_id FROM lightning_flashes WHERE id = ?",
                (event.id,),
            ).fetchone()[0]

        self.assertEqual(state_id, "12")
        summary = migrated.state_summary([5, 15, 60], self.now)
        florida = next(
            state for state in summary["states"] if state["abbreviation"] == "FL"
        )
        self.assertEqual(florida["totals"], {"5": 1, "15": 1, "60": 1})


if __name__ == "__main__":
    unittest.main()
