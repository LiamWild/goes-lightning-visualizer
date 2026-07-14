"""Local smoke test for health, status handshake, and multi-client broadcast."""

from __future__ import annotations

import asyncio
import json
import os
from urllib.request import urlopen

import websockets


async def validate_websocket() -> dict[str, object]:
    url = os.getenv("LIGHTNING_TEST_WS_URL", "ws://localhost:8000/ws/lightning")
    event_timeout = float(os.getenv("LIGHTNING_TEST_EVENT_TIMEOUT_SECONDS", "10"))
    async with (
        websockets.connect(url) as first,
        websockets.connect(url) as second,
    ):
        first_status = json.loads(await first.recv())
        second_status = json.loads(await second.recv())
        await first.send("{ definitely-not-valid-json")
        first_event = json.loads(await asyncio.wait_for(first.recv(), timeout=event_timeout))
        second_event = json.loads(await asyncio.wait_for(second.recv(), timeout=event_timeout))
        required_fields = {"id", "timestamp", "latitude", "longitude", "source"}
        return {
            "firstStatus": first_status,
            "secondStatus": second_status,
            "malformedClientMessageIgnored": True,
            "sameEvent": first_event["id"] == second_event["id"],
            "normalizedPayload": required_fields.issubset(first_event),
            "event": first_event,
        }


def main() -> None:
    health_url = os.getenv("LIGHTNING_TEST_HEALTH_URL", "http://localhost:8000/health")
    with urlopen(health_url, timeout=5) as response:
        health = json.load(response)
    result = {
        "health": health,
        "websocket": asyncio.run(validate_websocket()),
    }
    print(json.dumps(result, indent=2))


if __name__ == "__main__":
    main()
