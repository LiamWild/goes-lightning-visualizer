from __future__ import annotations

import asyncio
import logging
import math
import os
from collections import deque
from collections.abc import AsyncIterator
from datetime import datetime, timedelta, timezone
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.parse import quote, urlencode
from urllib.request import Request, urlopen
from uuid import uuid4
from xml.etree import ElementTree

from .broadcaster import EventDeduplicator
from .config import Settings
from .geography import StateBoundaryIndex
from .models import LightningEvent
from .providers import LightningProvider, _wait

logger = logging.getLogger("uvicorn.error")
S3_XML_NAMESPACE = "{http://s3.amazonaws.com/doc/2006-03-01/}"


class GOESGLMProvider(LightningProvider):
    """Credential-free GOES-East GLM Level 2 flash provider."""

    def __init__(self, settings: Settings) -> None:
        super().__init__("goes-glm")
        self._settings = settings
        self._mask = StateBoundaryIndex(settings.states_file)
        self._flash_deduplicator = EventDeduplicator(capacity=250_000)
        self._processed_files: set[str] = set()
        self._processed_file_order: deque[str] = deque()
        self._started = False
        self._latest_processed_file: str | None = None
        self._most_recent_flash_timestamp: datetime | None = None
        self._files_processed = 0
        self._flashes_accepted = 0
        self._flashes_rejected = 0
        self._failures = 0

    async def events(self, stop: asyncio.Event) -> AsyncIterator[LightningEvent]:
        self.health.status = "starting"
        self.health.detail = "Waiting for GOES-East GLM files"

        while not stop.is_set():
            try:
                keys = await asyncio.to_thread(self._list_recent_files)
                self.health.requests_succeeded += 1
                self.health.last_success_at = datetime.now(timezone.utc)
                pending = [key for key in keys if key not in self._processed_files]
                if not self._started and pending:
                    for skipped_key in pending[:-self._settings.goes_glm_initial_files]:
                        self._remember_processed_file(skipped_key)
                    pending = pending[-self._settings.goes_glm_initial_files:]
                self._started = True

                for key in pending:
                    if stop.is_set():
                        return
                    try:
                        events, raw_count, rejected, duplicates = await asyncio.to_thread(
                            self._download_and_extract,
                            key,
                        )
                    except (HTTPError, URLError, TimeoutError, OSError, ValueError, KeyError) as error:
                        self._record_failure(f"Unable to process {key}: {error}")
                        logger.warning("GOES GLM file failed key=%s error=%s", key, error)
                        continue

                    self._remember_processed_file(key)
                    self._latest_processed_file = key
                    self._files_processed += 1
                    self.health.events_received += raw_count
                    self.health.events_rejected += rejected
                    self.health.duplicates_ignored += duplicates
                    self._flashes_rejected += rejected

                    events.sort(key=lambda event: event.timestamp)
                    if events:
                        self._observe_flash(events[-1])
                    for event in events:
                        self.health.events_emitted += 1
                        self._flashes_accepted += 1
                        yield event

                    logger.info(
                        "GOES GLM file processed key=%s flashes=%d accepted=%d rejected=%d duplicates=%d latency_seconds=%s",
                        key,
                        raw_count,
                        len(events),
                        rejected,
                        duplicates,
                        self.health.estimated_latency_seconds,
                    )

                self.health.status = "available"
                self.health.detail = None if pending else "No newly available GLM files"
            except (HTTPError, URLError, TimeoutError, OSError, ValueError) as error:
                self._record_failure(f"Unable to list GOES GLM files: {error}")
                logger.warning("GOES GLM listing failed error=%s", error)

            if await _wait(stop, self._settings.goes_glm_poll_interval_seconds):
                return

    def health_snapshot(self) -> dict[str, object | None]:
        snapshot = super().health_snapshot()
        snapshot.update({
            "satellite": self._settings.goes_glm_satellite,
            "bucket": self._settings.goes_glm_bucket_url,
            "product": self._settings.goes_glm_product,
            "latestProcessedFile": self._latest_processed_file,
            "mostRecentFlashTimestamp": (
                self._most_recent_flash_timestamp.isoformat()
                if self._most_recent_flash_timestamp
                else None
            ),
            "sourceLatencySeconds": self.health.estimated_latency_seconds,
            "filesProcessed": self._files_processed,
            "flashesAccepted": self._flashes_accepted,
            "flashesRejected": self._flashes_rejected,
            "failures": self._failures,
        })
        return snapshot

    def extract_file(self, path: Path, file_key: str) -> tuple[list[LightningEvent], int, int, int]:
        """Extract flash-level records from one LCFA NetCDF file."""
        try:
            import numpy as np
            from netCDF4 import Dataset, num2date
        except ImportError as error:
            raise RuntimeError(
                "GOES GLM requires numpy and netCDF4; install backend requirements"
            ) from error

        with Dataset(path, mode="r") as dataset:
            required = (
                "flash_id",
                "flash_time_offset_of_first_event",
                "flash_lat",
                "flash_lon",
            )
            missing = [name for name in required if name not in dataset.variables]
            if missing:
                raise ValueError(f"GLM file is missing variables: {', '.join(missing)}")

            flash_ids = np.ma.filled(dataset.variables["flash_id"][:], -1)
            latitudes = np.ma.filled(dataset.variables["flash_lat"][:], np.nan)
            longitudes = np.ma.filled(dataset.variables["flash_lon"][:], np.nan)
            time_variable = dataset.variables["flash_time_offset_of_first_event"]
            times = num2date(
                time_variable[:],
                units=time_variable.units,
                calendar=getattr(time_variable, "calendar", "standard"),
                only_use_cftime_datetimes=False,
            )

            energy = _optional_array(dataset, "flash_energy", np)
            area = _optional_array(dataset, "flash_area", np)
            intensities = _relative_intensities(energy if energy is not None else area, np)

            events: list[LightningEvent] = []
            rejected = 0
            duplicates = 0
            raw_count = len(flash_ids)
            for index in range(raw_count):
                try:
                    latitude = float(latitudes[index])
                    longitude = float(longitudes[index])
                    timestamp = _as_datetime(times[index])
                    flash_id = int(flash_ids[index])
                except (IndexError, TypeError, ValueError, OverflowError):
                    rejected += 1
                    continue

                if not math.isfinite(latitude) or not math.isfinite(longitude) or flash_id < 0:
                    rejected += 1
                    continue
                if not self._mask.contains_with_buffer(
                    (longitude, latitude),
                    self._settings.real_buffer_km,
                ):
                    rejected += 1
                    continue

                timestamp_ms = int(timestamp.timestamp() * 1000)
                event_id = (
                    f"goes-glm:{self._settings.goes_glm_satellite}:"
                    f"{flash_id}:{timestamp_ms}:{latitude:.4f}:{longitude:.4f}"
                )
                if not self._flash_deduplicator.accept(event_id):
                    duplicates += 1
                    continue

                intensity = intensities[index] if intensities is not None else None
                flash_energy = None
                if energy is not None:
                    raw_energy = float(energy[index])
                    if math.isfinite(raw_energy) and raw_energy > 0:
                        flash_energy = raw_energy
                events.append(LightningEvent(
                    id=event_id,
                    timestamp=timestamp,
                    latitude=latitude,
                    longitude=longitude,
                    intensity=intensity,
                    energy=flash_energy,
                    source="goes-glm",
                ))

            return events, raw_count, rejected, duplicates

    def _list_recent_files(self) -> list[str]:
        now = datetime.now(timezone.utc)
        start = now - timedelta(minutes=self._settings.goes_glm_lookback_minutes)
        prefixes: set[str] = set()
        cursor = start.replace(minute=0, second=0, microsecond=0)
        while cursor <= now:
            prefixes.add(
                f"{self._settings.goes_glm_product}/{cursor.year}/"
                f"{cursor.timetuple().tm_yday:03d}/{cursor.hour:02d}/"
            )
            cursor += timedelta(hours=1)

        keys: list[str] = []
        for prefix in sorted(prefixes):
            parameters = urlencode({
                "list-type": "2",
                "prefix": prefix,
                "max-keys": "1000",
            })
            request = Request(
                f"{self._settings.goes_glm_bucket_url}/?{parameters}",
                headers={"User-Agent": "FloridaLightningVisualizer/0.1"},
            )
            with urlopen(
                request,
                timeout=self._settings.goes_glm_request_timeout_seconds,
            ) as response:
                body = response.read()
            root = ElementTree.fromstring(body)
            for content in root.findall(f"{S3_XML_NAMESPACE}Contents"):
                key = content.findtext(f"{S3_XML_NAMESPACE}Key")
                size_text = content.findtext(f"{S3_XML_NAMESPACE}Size", default="0")
                if key and key.endswith(".nc") and int(size_text) > 0:
                    keys.append(key)

        cutoff_token = _goes_time_token(start)
        return sorted(
            key for key in set(keys)
            if _key_start_token(key) is None or _key_start_token(key) >= cutoff_token
        )

    def _download_and_extract(
        self,
        key: str,
    ) -> tuple[list[LightningEvent], int, int, int]:
        self._settings.goes_glm_cache_dir.mkdir(parents=True, exist_ok=True)
        destination = self._settings.goes_glm_cache_dir / f"{uuid4().hex}.nc"
        request = Request(
            f"{self._settings.goes_glm_bucket_url}/{quote(key, safe='/')}",
            headers={"User-Agent": "FloridaLightningVisualizer/0.1"},
        )
        try:
            self.health.last_request_at = datetime.now(timezone.utc)
            with urlopen(
                request,
                timeout=self._settings.goes_glm_request_timeout_seconds,
            ) as response, destination.open("wb") as output:
                while chunk := response.read(1024 * 1024):
                    output.write(chunk)
            self.health.requests_succeeded += 1
            self.health.last_success_at = datetime.now(timezone.utc)
            return self.extract_file(destination, key)
        finally:
            try:
                destination.unlink(missing_ok=True)
            except OSError:
                logger.debug("Unable to remove temporary GLM file path=%s", destination)

    def _remember_processed_file(self, key: str) -> None:
        if key in self._processed_files:
            return
        self._processed_files.add(key)
        self._processed_file_order.append(key)
        while len(self._processed_file_order) > 5000:
            self._processed_files.discard(self._processed_file_order.popleft())

    def _record_failure(self, detail: str) -> None:
        self._failures += 1
        self.health.requests_failed += 1
        self.health.last_error_at = datetime.now(timezone.utc)
        self.health.status = "degraded" if self.health.last_success_at else "unavailable"
        self.health.detail = detail

    def _observe_flash(self, event: LightningEvent) -> None:
        event_time = event.timestamp
        if event_time.tzinfo is None:
            event_time = event_time.replace(tzinfo=timezone.utc)
        if self._most_recent_flash_timestamp is None or event_time > self._most_recent_flash_timestamp:
            self._most_recent_flash_timestamp = event_time
        latency = max(0.0, (datetime.now(timezone.utc) - event_time).total_seconds())
        self.health.estimated_latency_seconds = round(latency, 3)


def _optional_array(dataset: object, variable_name: str, np: object):
    variables = getattr(dataset, "variables")
    if variable_name not in variables:
        return None
    return np.ma.filled(variables[variable_name][:], np.nan)


def _relative_intensities(values: object | None, np: object):
    if values is None:
        return None
    numeric = np.asarray(values, dtype=float)
    valid = np.isfinite(numeric) & (numeric > 0)
    result = np.full(numeric.shape, np.nan, dtype=float)
    if not np.any(valid):
        return [None] * len(numeric)

    logged = np.log10(numeric[valid])
    low = float(np.percentile(logged, 10))
    high = float(np.percentile(logged, 90))
    if high - low < 1e-9:
        result[valid] = 0.55
    else:
        result[valid] = 0.15 + 0.85 * np.clip((logged - low) / (high - low), 0, 1)
    return [float(value) if np.isfinite(value) else None for value in result]


def _as_datetime(value: object) -> datetime:
    if isinstance(value, datetime):
        return value if value.tzinfo else value.replace(tzinfo=timezone.utc)
    attributes = ("year", "month", "day", "hour", "minute", "second")
    if all(hasattr(value, attribute) for attribute in attributes):
        microsecond = int(getattr(value, "microsecond", 0))
        return datetime(
            *(int(getattr(value, attribute)) for attribute in attributes),
            microsecond=microsecond,
            tzinfo=timezone.utc,
        )
    raise ValueError("Unsupported GLM flash timestamp")


def _goes_time_token(value: datetime) -> str:
    return f"{value.year}{value.timetuple().tm_yday:03d}{value.hour:02d}{value.minute:02d}{value.second:02d}"


def _key_start_token(key: str) -> str | None:
    filename = os.path.basename(key)
    for part in filename.split("_"):
        if part.startswith("s") and len(part) >= 14 and part[1:14].isdigit():
            return part[1:14]
    return None
