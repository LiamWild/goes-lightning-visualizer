"""Read recent public GOES-East GLM files and report flash extraction results."""

from __future__ import annotations

import json
import os

from app.config import Settings
from app.goes_glm import GOESGLMProvider


def main() -> None:
    os.environ.setdefault("LIGHTNING_MODE", "real")
    os.environ.setdefault("LIGHTNING_REAL_PROVIDER", "goes-glm")
    settings = Settings.from_environment()
    provider = GOESGLMProvider(settings)
    keys = provider._list_recent_files()
    checked: list[dict[str, object]] = []
    first_event: dict[str, object] | None = None

    for key in reversed(keys[-settings.goes_glm_initial_files:]):
        events, received, rejected, duplicates = provider._download_and_extract(key)
        checked.append({
            "key": key,
            "flashes": received,
            "accepted": len(events),
            "rejected": rejected,
            "duplicates": duplicates,
        })
        if events:
            first_event = events[0].websocket_payload()
            break

    print(json.dumps({
        "provider": provider.name,
        "bucket": settings.goes_glm_bucket_url,
        "filesAvailable": len(keys),
        "filesChecked": checked,
        "sampleEvent": first_event,
    }, indent=2))


if __name__ == "__main__":
    main()
