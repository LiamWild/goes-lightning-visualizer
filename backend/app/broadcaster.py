from __future__ import annotations

import asyncio
from collections import deque

from fastapi import WebSocket

from .models import LightningEvent


class EventDeduplicator:
    def __init__(self, capacity: int = 20_000) -> None:
        self._capacity = capacity
        self._ids: set[str] = set()
        self._order: deque[str] = deque()

    def accept(self, event_id: str) -> bool:
        if event_id in self._ids:
            return False

        self._ids.add(event_id)
        self._order.append(event_id)
        while len(self._order) > self._capacity:
            self._ids.discard(self._order.popleft())
        return True


class ConnectionManager:
    def __init__(self) -> None:
        self._clients: set[WebSocket] = set()
        self._deduplicator = EventDeduplicator()

    @property
    def client_count(self) -> int:
        return len(self._clients)

    async def connect(self, websocket: WebSocket) -> None:
        await websocket.accept()
        self._clients.add(websocket)

    def disconnect(self, websocket: WebSocket) -> None:
        self._clients.discard(websocket)

    async def broadcast(self, event: LightningEvent) -> None:
        if not self._deduplicator.accept(event.id) or not self._clients:
            return

        clients = tuple(self._clients)
        results = await asyncio.gather(
            *(client.send_json(event.websocket_payload()) for client in clients),
            return_exceptions=True,
        )
        for client, result in zip(clients, results, strict=True):
            if isinstance(result, BaseException):
                self.disconnect(client)
