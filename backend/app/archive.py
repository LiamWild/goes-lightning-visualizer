from __future__ import annotations

import sqlite3
from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import TYPE_CHECKING

from .models import LightningEvent

if TYPE_CHECKING:
    from .geography import StateBoundaryIndex


def _utc(value: datetime) -> datetime:
    return value.astimezone(timezone.utc) if value.tzinfo else value.replace(tzinfo=timezone.utc)


def _timestamp_ms(value: datetime) -> int:
    return int(_utc(value).timestamp() * 1000)


class LightningArchive:
    """Small SQLite archive for the rolling local NOAA GLM replay window."""

    def __init__(
        self,
        path: Path,
        retention_hours: int = 24,
        state_index: StateBoundaryIndex | None = None,
    ) -> None:
        self.path = path
        self.retention = timedelta(hours=retention_hours)
        self._state_index = state_index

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
                    energy REAL,
                    state_id TEXT
                );
                CREATE INDEX IF NOT EXISTS idx_lightning_flashes_timestamp
                    ON lightning_flashes(timestamp_ms);
                """
            )
            columns = {
                str(row[1])
                for row in connection.execute("PRAGMA table_info(lightning_flashes)")
            }
            if "state_id" not in columns:
                connection.execute("ALTER TABLE lightning_flashes ADD COLUMN state_id TEXT")
            connection.execute(
                """
                CREATE INDEX IF NOT EXISTS idx_lightning_flashes_state_timestamp
                ON lightning_flashes(state_id, timestamp_ms)
                """
            )
            self._backfill_state_ids(connection)

    def insert(self, event: LightningEvent) -> bool:
        if event.source != "goes-glm":
            return False
        timestamp = _utc(event.timestamp)
        state_id = self._locate_state_id(event.longitude, event.latitude)
        with self._connection() as connection:
            cursor = connection.execute(
                """
                INSERT OR IGNORE INTO lightning_flashes (
                    id, timestamp, timestamp_ms, latitude, longitude,
                    source, intensity, energy, state_id
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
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
                    state_id,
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

    def state_summary(
        self,
        windows_minutes: list[int],
        now: datetime | None = None,
        state_index: StateBoundaryIndex | None = None,
    ) -> dict[str, object]:
        index = state_index or self._state_index
        if index is None:
            raise ValueError("State summary requires a StateBoundaryIndex")
        observed_at = _utc(now or datetime.now(timezone.utc))
        windows = sorted(set(windows_minutes))
        oldest_cutoff = observed_at - timedelta(minutes=max(windows))
        with self._connection() as connection:
            rows = connection.execute(
                """
                SELECT timestamp_ms, latitude, longitude, state_id
                FROM lightning_flashes
                WHERE timestamp_ms >= ? AND timestamp_ms <= ?
                ORDER BY timestamp_ms ASC
                """,
                (_timestamp_ms(oldest_cutoff), _timestamp_ms(observed_at)),
            ).fetchall()

        totals_by_state = {
            region.state_id: {str(window): 0 for window in windows}
            for region in index.regions
        }
        unassigned = {str(window): 0 for window in windows}
        observed_at_ms = _timestamp_ms(observed_at)

        for row in rows:
            state_id = row["state_id"]
            if state_id is None:
                state_id = self._locate_state_id(
                    float(row["longitude"]),
                    float(row["latitude"]),
                    index,
                )
            target = totals_by_state.get(str(state_id), unassigned)
            age_ms = observed_at_ms - int(row["timestamp_ms"])
            for window in windows:
                if age_ms <= window * 60_000:
                    target[str(window)] += 1

        states = [
            {
                "stateId": region.state_id,
                "abbreviation": region.abbreviation,
                "name": region.name,
                "totals": totals_by_state[region.state_id],
            }
            for region in sorted(index.regions, key=lambda item: item.name)
        ]
        return {"states": states, "unassigned": unassigned}

    def _locate_state_id(
        self,
        longitude: float,
        latitude: float,
        state_index: StateBoundaryIndex | None = None,
    ) -> str:
        index = state_index or self._state_index
        if index is None:
            return ""
        state = index.locate((longitude, latitude))
        return state.state_id if state else ""

    def _backfill_state_ids(self, connection: sqlite3.Connection) -> None:
        if self._state_index is None:
            return
        rows = connection.execute(
            """
            SELECT id, latitude, longitude
            FROM lightning_flashes
            WHERE state_id IS NULL
            """
        ).fetchall()
        if not rows:
            return
        connection.executemany(
            "UPDATE lightning_flashes SET state_id = ? WHERE id = ?",
            [
                (
                    self._locate_state_id(float(row["longitude"]), float(row["latitude"])),
                    str(row["id"]),
                )
                for row in rows
            ],
        )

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
