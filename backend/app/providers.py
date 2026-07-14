from __future__ import annotations

import asyncio
import json
import logging
from abc import ABC, abstractmethod
from collections.abc import AsyncIterator, Mapping
from dataclasses import dataclass
from datetime import datetime, timezone
from typing import Any
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode
from urllib.request import Request, urlopen

from pydantic import ValidationError

from .broadcaster import EventDeduplicator
from .config import Settings
from .models import LightningEvent
from .sources import FloridaMask, recorded_events, simulated_events

logger = logging.getLogger("uvicorn.error")


@dataclass
class ProviderHealth:
    name: str
    status: str = "starting"
    detail: str | None = None
    last_request_at: datetime | None = None
    last_success_at: datetime | None = None
    last_error_at: datetime | None = None
    requests_succeeded: int = 0
    requests_failed: int = 0
    events_received: int = 0
    events_rejected: int = 0
    duplicates_ignored: int = 0
    events_emitted: int = 0
    estimated_latency_seconds: float | None = None
    rate_limit_minute: int | None = None
    rate_limit_remaining_minute: int | None = None
    rate_limit_reset_minute: str | None = None
    rate_limit_period: int | None = None
    rate_limit_remaining_period: int | None = None
    rate_limit_reset_period: str | None = None

    def snapshot(self) -> dict[str, object | None]:
        return {
            "name": self.name,
            "status": self.status,
            "detail": self.detail,
            "lastRequestAt": _iso(self.last_request_at),
            "lastSuccessAt": _iso(self.last_success_at),
            "lastErrorAt": _iso(self.last_error_at),
            "requestsSucceeded": self.requests_succeeded,
            "requestsFailed": self.requests_failed,
            "eventsReceived": self.events_received,
            "eventsRejected": self.events_rejected,
            "duplicatesIgnored": self.duplicates_ignored,
            "eventsEmitted": self.events_emitted,
            "estimatedLatencySeconds": self.estimated_latency_seconds,
            "rateLimit": {
                "minute": self.rate_limit_minute,
                "remainingMinute": self.rate_limit_remaining_minute,
                "resetMinute": self.rate_limit_reset_minute,
                "period": self.rate_limit_period,
                "remainingPeriod": self.rate_limit_remaining_period,
                "resetPeriod": self.rate_limit_reset_period,
            },
        }


def _iso(value: datetime | None) -> str | None:
    return value.isoformat() if value else None


async def _wait(stop: asyncio.Event, duration: float) -> bool:
    try:
        await asyncio.wait_for(stop.wait(), timeout=max(0.0, duration))
        return True
    except TimeoutError:
        return False


class LightningProvider(ABC):
    """Backend event source contract. Providers never expose credentials to clients."""

    name: str

    def __init__(self, name: str) -> None:
        self.name = name
        self.health = ProviderHealth(name=name)

    @abstractmethod
    async def events(self, stop: asyncio.Event) -> AsyncIterator[LightningEvent]:
        raise NotImplementedError

    def health_snapshot(self) -> dict[str, object | None]:
        return self.health.snapshot()

    def mark_stopped(self) -> None:
        if self.health.status != "unavailable":
            self.health.status = "stopped"


class SimulatedProvider(LightningProvider):
    def __init__(self, settings: Settings) -> None:
        super().__init__("simulated")
        self._settings = settings

    async def events(self, stop: asyncio.Event) -> AsyncIterator[LightningEvent]:
        self.health.status = "available"
        self.health.detail = "Generating clustered Florida lightning"
        async for event in simulated_events(self._settings, stop):
            self.health.events_received += 1
            self.health.events_emitted += 1
            self.health.last_success_at = datetime.now(timezone.utc)
            self.health.estimated_latency_seconds = 0.0
            yield event


class RecordedProvider(LightningProvider):
    def __init__(self, settings: Settings) -> None:
        super().__init__("recorded")
        self._settings = settings

    async def events(self, stop: asyncio.Event) -> AsyncIterator[LightningEvent]:
        self.health.status = "available"
        self.health.detail = "Replaying the local recorded dataset"
        async for event in recorded_events(self._settings, stop):
            self.health.events_received += 1
            self.health.events_emitted += 1
            self.health.last_success_at = datetime.now(timezone.utc)
            yield event


class RealProvider(LightningProvider):
    """Near-real-time Vaisala Xweather `/lightning/closest` provider."""

    def __init__(self, settings: Settings) -> None:
        super().__init__("xweather")
        self._settings = settings
        self._mask = FloridaMask(settings.florida_file)
        self._deduplicator = EventDeduplicator(capacity=100_000)

        if settings.real_provider != "xweather":
            self.health.status = "unavailable"
            self.health.detail = f"Unsupported real provider: {settings.real_provider}"
        elif not settings.xweather_client_id or not settings.xweather_client_secret:
            self.health.status = "unavailable"
            self.health.detail = "XWEATHER_CLIENT_ID and XWEATHER_CLIENT_SECRET are not configured"

    @property
    def configured(self) -> bool:
        return (
            self._settings.real_provider == "xweather"
            and bool(self._settings.xweather_client_id)
            and bool(self._settings.xweather_client_secret)
        )

    async def events(self, stop: asyncio.Event) -> AsyncIterator[LightningEvent]:
        if not self.configured:
            logger.warning("Xweather provider unavailable: %s", self.health.detail)
            while not stop.is_set():
                if await _wait(stop, self._settings.real_poll_interval_seconds):
                    return
            return

        while not stop.is_set():
            poll_received = 0
            poll_rejected = 0
            poll_duplicates = 0
            poll_emitted = 0
            successful_requests = 0

            for latitude, longitude in self._settings.xweather_query_points:
                if stop.is_set():
                    return
                self.health.last_request_at = datetime.now(timezone.utc)
                try:
                    payload, headers = await asyncio.to_thread(
                        self._fetch_query,
                        latitude,
                        longitude,
                    )
                    successful_requests += 1
                    self.health.requests_succeeded += 1
                    self.health.last_success_at = datetime.now(timezone.utc)
                    self._update_rate_limits(headers)
                    logger.info(
                        "Xweather request succeeded center=%.4f,%.4f remaining_minute=%s",
                        latitude,
                        longitude,
                        self.health.rate_limit_remaining_minute,
                    )

                    events, received, rejected, duplicates = self.normalize_payload(payload)
                    poll_received += received
                    poll_rejected += rejected
                    poll_duplicates += duplicates
                    for event in events:
                        poll_emitted += 1
                        self.health.events_emitted += 1
                        self._observe_latency(event)
                        yield event
                except HTTPError as error:
                    self._record_request_failure(
                        f"Xweather HTTP {error.code}",
                        error.headers,
                    )
                    logger.warning(
                        "Xweather request failed center=%.4f,%.4f status=%s",
                        latitude,
                        longitude,
                        error.code,
                    )
                except (URLError, TimeoutError, OSError, ValueError, json.JSONDecodeError) as error:
                    self._record_request_failure(str(error))
                    logger.warning(
                        "Xweather request failed center=%.4f,%.4f error=%s",
                        latitude,
                        longitude,
                        error,
                    )

            self.health.events_received += poll_received
            self.health.events_rejected += poll_rejected
            self.health.duplicates_ignored += poll_duplicates
            if successful_requests == len(self._settings.xweather_query_points):
                self.health.status = "available"
                self.health.detail = None
            elif successful_requests:
                self.health.status = "degraded"
                self.health.detail = "Some Xweather queries failed"

            logger.info(
                "Xweather poll complete received=%d rejected=%d duplicates=%d emitted=%d latency_seconds=%s",
                poll_received,
                poll_rejected,
                poll_duplicates,
                poll_emitted,
                self.health.estimated_latency_seconds,
            )

            delay = self._settings.real_poll_interval_seconds
            if self.health.rate_limit_remaining_minute == 0:
                delay = max(delay, 60.0)
            if await _wait(stop, delay):
                return

    def normalize_payload(
        self,
        payload: Mapping[str, Any],
    ) -> tuple[list[LightningEvent], int, int, int]:
        if payload.get("success") is False:
            error = payload.get("error")
            raise ValueError(f"Xweather response was unsuccessful: {error}")

        records = payload.get("response", [])
        if not isinstance(records, list):
            records = [records]

        events: list[LightningEvent] = []
        rejected = 0
        duplicates = 0
        for record in records:
            event = self._normalize_record(record)
            if event is None:
                rejected += 1
                continue
            if not self._mask.contains_with_buffer(
                (event.longitude, event.latitude),
                self._settings.real_buffer_km,
            ):
                rejected += 1
                continue
            if not self._deduplicator.accept(event.id):
                duplicates += 1
                continue
            events.append(event)
        return events, len(records), rejected, duplicates

    def _normalize_record(self, record: object) -> LightningEvent | None:
        if not isinstance(record, Mapping):
            return None
        location = record.get("loc")
        observation = record.get("ob")
        if not isinstance(location, Mapping) or not isinstance(observation, Mapping):
            return None

        timestamp: object = (
            observation.get("dateTimeISOMS")
            or observation.get("dateTimeISO")
        )
        if timestamp is None and isinstance(observation.get("timestampMS"), (int, float)):
            timestamp = datetime.fromtimestamp(
                float(observation["timestampMS"]) / 1000,
                timezone.utc,
            )
        if timestamp is None and isinstance(observation.get("timestamp"), (int, float)):
            timestamp = datetime.fromtimestamp(float(observation["timestamp"]), timezone.utc)

        pulse = observation.get("pulse")
        pulse = pulse if isinstance(pulse, Mapping) else {}
        pulse_type = str(pulse.get("type", "")).lower()
        event_type = {
            "cg": "cloud_to_ground",
            "ic": "in_cloud",
        }.get(pulse_type, pulse_type or None)
        amperage = pulse.get("peakamp")

        try:
            return LightningEvent(
                id=str(record.get("id", "")).strip(),
                timestamp=timestamp,
                latitude=location.get("lat"),
                longitude=location.get("long"),
                eventType=event_type,
                amperage=amperage if isinstance(amperage, (int, float)) else None,
                source="live",
            )
        except (ValidationError, TypeError, ValueError):
            return None

    def _fetch_query(
        self,
        latitude: float,
        longitude: float,
    ) -> tuple[dict[str, Any], Mapping[str, str]]:
        parameters = urlencode({
            "p": f"{latitude},{longitude}",
            "radius": f"{self._settings.xweather_radius_km:g}km",
            "limit": self._settings.xweather_limit,
            "filter": "all",
            "format": "json",
            "client_id": self._settings.xweather_client_id,
            "client_secret": self._settings.xweather_client_secret,
        })
        request = Request(
            f"{self._settings.xweather_base_url}/lightning/closest?{parameters}",
            headers={
                "Accept": "application/json",
                "User-Agent": "FloridaLightningVisualizer/0.1",
            },
        )
        with urlopen(request, timeout=15) as response:
            payload = json.loads(response.read().decode("utf-8"))
            return payload, dict(response.headers.items())

    def _record_request_failure(
        self,
        detail: str,
        headers: Mapping[str, str] | None = None,
    ) -> None:
        self.health.requests_failed += 1
        self.health.last_error_at = datetime.now(timezone.utc)
        self.health.status = "unavailable"
        self.health.detail = detail
        if headers:
            self._update_rate_limits(headers)

    def _update_rate_limits(self, headers: Mapping[str, str]) -> None:
        lowered = {key.lower(): value for key, value in headers.items()}
        self.health.rate_limit_minute = _optional_int(lowered.get("x-ratelimit-limit-minute"))
        self.health.rate_limit_remaining_minute = _optional_int(
            lowered.get("x-ratelimit-remaining-minute")
        )
        self.health.rate_limit_reset_minute = lowered.get("x-ratelimit-reset-minute")
        self.health.rate_limit_period = _optional_int(lowered.get("x-ratelimit-limit-period"))
        self.health.rate_limit_remaining_period = _optional_int(
            lowered.get("x-ratelimit-remaining-period")
        )
        self.health.rate_limit_reset_period = lowered.get("x-ratelimit-reset-period")

    def _observe_latency(self, event: LightningEvent) -> None:
        now = datetime.now(timezone.utc)
        event_time = event.timestamp
        if event_time.tzinfo is None:
            event_time = event_time.replace(tzinfo=timezone.utc)
        latency = max(0.0, (now - event_time).total_seconds())
        previous = self.health.estimated_latency_seconds
        self.health.estimated_latency_seconds = (
            latency if previous is None else round(previous * 0.8 + latency * 0.2, 3)
        )


def _optional_int(value: str | None) -> int | None:
    if value is None:
        return None
    try:
        return int(value)
    except ValueError:
        return None


def create_provider(settings: Settings) -> LightningProvider:
    if settings.mode == "simulated":
        return SimulatedProvider(settings)
    if settings.mode == "recorded":
        return RecordedProvider(settings)
    if settings.real_provider == "goes-glm":
        from .goes_glm import GOESGLMProvider

        return GOESGLMProvider(settings)
    return RealProvider(settings)
