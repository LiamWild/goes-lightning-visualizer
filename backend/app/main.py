from __future__ import annotations

from contextlib import asynccontextmanager

import asyncio
from datetime import datetime, timezone

from fastapi import FastAPI, HTTPException, Query, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware

from .broadcaster import ConnectionManager
from .archive import LightningArchive
from .config import Settings
from .geography import StateBoundaryIndex
from .goes_abi_clouds import GOESABICloudService
from .service import LightningService


def create_app(settings: Settings | None = None) -> FastAPI:
    active_settings = settings or Settings.from_environment()
    manager = ConnectionManager()
    state_index = StateBoundaryIndex(active_settings.states_file)
    archive = LightningArchive(
        active_settings.archive_database,
        active_settings.archive_retention_hours,
        state_index,
    )
    service = LightningService(active_settings, manager, archive)
    cloud_service = GOESABICloudService(active_settings)

    @asynccontextmanager
    async def lifespan(_: FastAPI):
        await service.start()
        await cloud_service.start()
        yield
        await cloud_service.stop()
        await service.stop()

    app = FastAPI(title="United States Lightning Development Stream", lifespan=lifespan)
    app.add_middleware(
        CORSMiddleware,
        allow_origins=list(active_settings.cors_origins),
        allow_credentials=False,
        allow_methods=["GET", "OPTIONS"],
        allow_headers=["*"],
    )

    @app.get("/health")
    async def health() -> dict[str, object]:
        return {
            "status": "ok",
            "mode": active_settings.mode,
            "clients": manager.client_count,
            "provider": service.health_snapshot(),
            "clouds": cloud_service.health_snapshot(),
        }

    @app.get("/clouds/current")
    async def current_clouds() -> dict[str, object]:
        return cloud_service.current_snapshot()

    @app.get("/archive/events")
    async def archive_events(
        start: datetime,
        end: datetime,
        limit: int | None = Query(default=None, ge=1),
    ) -> dict[str, object]:
        start_utc = start.astimezone(timezone.utc) if start.tzinfo else start.replace(tzinfo=timezone.utc)
        end_utc = end.astimezone(timezone.utc) if end.tzinfo else end.replace(tzinfo=timezone.utc)
        if end_utc <= start_utc:
            raise HTTPException(status_code=400, detail="end must be later than start")
        query_limit = min(limit or active_settings.archive_query_limit, active_settings.archive_query_limit)
        events, truncated = await asyncio.to_thread(
            archive.events_between,
            start_utc,
            end_utc,
            query_limit,
        )
        return {
            "start": start_utc.isoformat(),
            "end": end_utc.isoformat(),
            "events": events,
            "count": len(events),
            "truncated": truncated,
        }

    @app.get("/archive/summary")
    async def archive_summary(
        windows: str = "5,15,60,1440",
    ) -> dict[str, object]:
        try:
            parsed_windows = sorted({int(value) for value in windows.split(",")})
        except ValueError as error:
            raise HTTPException(status_code=400, detail="windows must be comma-separated minutes") from error
        if not parsed_windows or any(window < 1 or window > 1440 for window in parsed_windows):
            raise HTTPException(status_code=400, detail="windows must be between 1 and 1440 minutes")
        return {
            "observedAt": datetime.now(timezone.utc).isoformat(),
            "totals": await asyncio.to_thread(archive.summary, parsed_windows),
        }

    @app.get("/archive/range")
    async def archive_range() -> dict[str, object | None]:
        return await asyncio.to_thread(archive.range)

    @app.get("/archive/states/summary")
    async def archive_state_summary() -> dict[str, object]:
        observed_at = datetime.now(timezone.utc)
        windows = [5, 15, 60]
        summary = await asyncio.to_thread(
            archive.state_summary,
            windows,
            observed_at,
        )
        return {
            "observedAt": observed_at.isoformat(),
            "windowsMinutes": windows,
            **summary,
        }

    @app.get("/clusters")
    async def storm_clusters() -> dict[str, object]:
        return service.cluster_snapshot()

    @app.websocket("/ws/lightning")
    async def lightning_socket(websocket: WebSocket) -> None:
        await manager.connect(websocket)
        await websocket.send_json({
            "kind": "status",
            "status": "connected",
            "mode": active_settings.mode,
        })

        try:
            while True:
                await websocket.receive_text()
        except WebSocketDisconnect:
            pass
        except RuntimeError:
            pass
        finally:
            manager.disconnect(websocket)

    return app


app = create_app()
