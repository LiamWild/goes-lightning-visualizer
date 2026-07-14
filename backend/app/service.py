from __future__ import annotations

import asyncio
from datetime import datetime, timedelta, timezone

from .archive import LightningArchive
from .broadcaster import ConnectionManager
from .clustering import StormClusterTracker
from .config import Settings
from .models import LightningEvent
from .providers import LightningProvider, create_provider


class LightningService:
    def __init__(
        self,
        settings: Settings,
        manager: ConnectionManager,
        archive: LightningArchive,
    ) -> None:
        self._settings = settings
        self._manager = manager
        self._provider: LightningProvider = create_provider(settings)
        self._archive = archive
        self._clusters = StormClusterTracker.from_settings(settings)
        self._stop = asyncio.Event()
        self._task: asyncio.Task[None] | None = None
        self._cleanup_task: asyncio.Task[None] | None = None

    async def start(self) -> None:
        if self._task is not None:
            return
        self._stop.clear()
        await asyncio.to_thread(self._archive.initialize)
        await asyncio.to_thread(self._archive.delete_expired)
        await self._seed_clusters_from_archive()
        self._task = asyncio.create_task(self._run(), name="lightning-producer")
        self._cleanup_task = asyncio.create_task(
            self._cleanup_archive(),
            name="lightning-archive-cleanup",
        )

    async def stop(self) -> None:
        self._stop.set()
        if self._task is None:
            return
        self._task.cancel()
        try:
            await self._task
        except asyncio.CancelledError:
            pass
        self._task = None
        if self._cleanup_task is not None:
            self._cleanup_task.cancel()
            try:
                await self._cleanup_task
            except asyncio.CancelledError:
                pass
            self._cleanup_task = None
        self._provider.mark_stopped()

    def health_snapshot(self) -> dict[str, object | None]:
        return self._provider.health_snapshot()

    def cluster_snapshot(self) -> dict[str, object]:
        return self._clusters.snapshot()

    async def _run(self) -> None:
        try:
            async for event in self._provider.events(self._stop):
                await asyncio.to_thread(self._archive.insert, event)
                self._clusters.ingest(event)
                await self._manager.broadcast(event)
        except asyncio.CancelledError:
            raise
        except Exception as error:
            # The API stays available even if its development producer fails.
            print(f"Lightning producer stopped: {error}")

    async def _cleanup_archive(self) -> None:
        while not self._stop.is_set():
            try:
                await asyncio.wait_for(
                    self._stop.wait(),
                    timeout=self._settings.archive_cleanup_interval_seconds,
                )
            except TimeoutError:
                await asyncio.to_thread(self._archive.delete_expired)

    async def _seed_clusters_from_archive(self) -> None:
        end = datetime.now(timezone.utc) + timedelta(minutes=1)
        start = end - timedelta(minutes=61)
        payloads, _ = await asyncio.to_thread(
            self._archive.events_between,
            start,
            end,
            self._settings.archive_query_limit,
        )
        events = [LightningEvent.model_validate(payload) for payload in payloads]
        self._clusters.ingest_many(events)
