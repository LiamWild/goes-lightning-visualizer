from __future__ import annotations

import sqlite3
from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
from pathlib import Path

from .models import LightningEvent


def _utc(value: datetime) -> datetime:
    return value.astimezone(timezone.utc) if value.tzinfo else value.replace(tzinfo=timezone.utc)


def _timestamp_ms(value: datetime) -> int:
    return int(_utc(value).timestamp() * 1000)


class LightningArchive:
    """Small SQLite archive for the rolling local NOAA GLM replay window."""

    def __init__(self, path: Path, retention_hours: int = 24) -> None:
        self.path = path
        self.retention = timedelta(hours=retention_hours)

    def initialize(self) -> None:
        self.path.parent.mkdir(parents=True, exist_ok=True)
        with self._connection() as connection:
            connection.executescript(
                """
                CREATE TABLE IF NOT EXISTS lightning_flashes (
                    id TEXT PRIMARY KEY,
                    timestamp TEXT NOT NULL,
                    timestamp_ms INTEGER NOT NULL,
                    latitude REAL NOT NULL,
                    longitude REAL NOT NULL,
                    source TEXT NOT NULL,
                    intensity REAL,
                    energy REAL
                );
                CREATE INDEX IF NOT EXISTS idx_lightning_flashes_timestamp
                    ON lightning_flashes(timestamp_ms);
                """
            )

    def insert(self, event: LightningEvent) -> bool:
        if event.source != "goes-glm":
            return False
        timestamp = _utc(event.timestamp)
        with self._connection() as connection:
            cursor = connection.execute(
                """
                INSERT OR IGNORE INTO lightning_flashes (
                    id, timestamp, timestamp_ms, latitude, longitude,
                    source, intensity, energy
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    event.id,
                    timestamp.isoformat().replace("+00:00", "Z"),
                    _timestamp_ms(timestamp),
                    event.latitude,
                    event.longitude,
                    event.source,
                    event.intensity,
                    event.energy,
                ),
            )
            return cursor.rowcount == 1

    def events_between(
        self,
        start: datetime,
        end: datetime,
        limit: int,
    ) -> tuple[list[dict[str, object]], bool]:
        start_ms = _timestamp_ms(start)
        end_ms = _timestamp_ms(end)
        with self._connection() as connection:
            rows = connection.execute(
                """
                SELECT id, timestamp, latitude, longitude, source, intensity, energy
                FROM lightning_flashes
                WHERE timestamp_ms >= ? AND timestamp_ms <= ?
                ORDER BY timestamp_ms ASC, id ASC
                LIMIT ?
                """,
                (start_ms, end_ms, limit + 1),
            ).fetchall()

        truncated = len(rows) > limit
        return [self._row_payload(row) for row in rows[:limit]], truncated

    def summary(self, windows_minutes: list[int], now: datetime | None = None) -> dict[str, int]:
        observed_at = _utc(now or datetime.now(timezone.utc))
        with self._connection() as connection:
            totals = {
                str(window): int(connection.execute(
                    "SELECT COUNT(*) FROM lightning_flashes WHERE timestamp_ms >= ?",
                    (_timestamp_ms(observed_at - timedelta(minutes=window)),),
                ).fetchone()[0])
                for window in windows_minutes
            }
        return totals

    def range(self) -> dict[str, object | None]:
        with self._connection() as connection:
            row = connection.execute(
                """
                SELECT MIN(timestamp), MAX(timestamp), COUNT(*)
                FROM lightning_flashes
                """
            ).fetchone()
        return {
            "oldest": row[0],
            "newest": row[1],
            "count": int(row[2]),
        }

    def delete_expired(self, now: datetime | None = None) -> int:
        cutoff = _utc(now or datetime.now(timezone.utc)) - self.retention
        with self._connection() as connection:
            cursor = connection.execute(
                "DELETE FROM lightning_flashes WHERE timestamp_ms < ?",
                (_timestamp_ms(cutoff),),
            )
            return cursor.rowcount

    def _connect(self) -> sqlite3.Connection:
        connection = sqlite3.connect(self.path, timeout=15)
        connection.row_factory = sqlite3.Row
        connection.execute("PRAGMA journal_mode=WAL")
        connection.execute("PRAGMA synchronous=NORMAL")
        return connection

    @contextmanager
    def _connection(self):
        connection = self._connect()
        try:
            with connection:
                yield connection
        finally:
            connection.close()

    @staticmethod
    def _row_payload(row: sqlite3.Row) -> dict[str, object]:
        payload: dict[str, object] = {
            "id": row["id"],
            "timestamp": row["timestamp"],
            "latitude": row["latitude"],
            "longitude": row["longitude"],
            "source": row["source"],
        }
        if row["intensity"] is not None:
            payload["intensity"] = row["intensity"]
        if row["energy"] is not None:
            payload["energy"] = row["energy"]
        return payload
