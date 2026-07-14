from __future__ import annotations

import asyncio
import logging
import math
import os
from collections.abc import Callable
from datetime import datetime, timedelta, timezone
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.parse import quote, urlencode
from urllib.request import Request, urlopen
from uuid import uuid4
from xml.etree import ElementTree

from .config import Settings
from .goes_glm import S3_XML_NAMESPACE, _key_start_token
from .sources import FloridaMask

logger = logging.getLogger("uvicorn.error")

# The render field includes a narrow coastal buffer so cloud forms can cross the
# shoreline without exposing the full rectangular satellite image.
FIELD_BOUNDS = {
    "minLongitude": -87.75,
    "maxLongitude": -79.85,
    "minLatitude": 24.3,
    "maxLatitude": 31.2,
}


class GOESABICloudService:
    """Maintains a compact Florida cloud field from public GOES-East ABI data."""

    def __init__(self, settings: Settings) -> None:
        self._settings = settings
        self._mask = FloridaMask(settings.florida_file)
        self._stop = asyncio.Event()
        self._task: asyncio.Task[None] | None = None
        self._snapshot: dict[str, object] | None = None
        self._status = "disabled" if not settings.goes_abi_clouds_enabled else "starting"
        self._detail: str | None = None
        self._latest_cmip_file: str | None = None
        self._latest_height_file: str | None = None
        self._most_recent_observation: datetime | None = None
        self._last_request_at: datetime | None = None
        self._last_success_at: datetime | None = None
        self._last_error_at: datetime | None = None
        self._files_processed = 0
        self._failures = 0

    async def start(self) -> None:
        if not self._settings.goes_abi_clouds_enabled or self._task is not None:
            return
        self._stop.clear()
        self._task = asyncio.create_task(self._run(), name="goes-abi-clouds")

    async def stop(self) -> None:
        self._stop.set()
        if self._task is None:
            return
        await asyncio.gather(self._task, return_exceptions=True)
        self._task = None

    def current_snapshot(self) -> dict[str, object]:
        if self._snapshot is not None:
            return self._snapshot
        return {
            "kind": "cloud-field",
            "source": "goes-abi",
            "status": self._status,
            "detail": self._detail,
        }

    def health_snapshot(self) -> dict[str, object | None]:
        latency = None
        if self._most_recent_observation is not None:
            latency = round(max(
                0.0,
                (datetime.now(timezone.utc) - self._most_recent_observation).total_seconds(),
            ), 3)
        return {
            "status": self._status,
            "detail": self._detail,
            "source": "goes-abi",
            "satellite": "GOES-19",
            "products": [
                f"{self._settings.goes_abi_cmip_product} Band 13",
                self._settings.goes_abi_height_product,
            ],
            "latestBand13File": self._latest_cmip_file,
            "latestCloudHeightFile": self._latest_height_file,
            "mostRecentObservation": (
                self._most_recent_observation.isoformat()
                if self._most_recent_observation
                else None
            ),
            "estimatedLatencySeconds": latency,
            "lastRequestAt": _isoformat(self._last_request_at),
            "lastSuccessAt": _isoformat(self._last_success_at),
            "lastErrorAt": _isoformat(self._last_error_at),
            "filesProcessed": self._files_processed,
            "failures": self._failures,
            "grid": {
                "width": self._settings.goes_abi_grid_width,
                "height": self._settings.goes_abi_grid_height,
            },
        }

    async def _run(self) -> None:
        while not self._stop.is_set():
            try:
                pair = await asyncio.to_thread(self._find_latest_pair)
                if pair is None:
                    self._status = "waiting"
                    self._detail = "No complete GOES ABI cloud pair is available yet"
                elif pair != (self._latest_cmip_file, self._latest_height_file):
                    snapshot = await asyncio.to_thread(self._download_and_extract, *pair)
                    self._snapshot = snapshot
                    self._latest_cmip_file, self._latest_height_file = pair
                    self._files_processed += 2
                    self._last_success_at = datetime.now(timezone.utc)
                    self._status = "available"
                    self._detail = None
                    logger.info(
                        "GOES ABI cloud field updated band13=%s height=%s latency_seconds=%s",
                        os.path.basename(pair[0]),
                        os.path.basename(pair[1]),
                        snapshot.get("latencySeconds"),
                    )
                else:
                    self._status = "available"
                    self._detail = "Waiting for the next GOES ABI CONUS scan"
            except (HTTPError, URLError, TimeoutError, OSError, ValueError, KeyError) as error:
                self._failures += 1
                self._last_error_at = datetime.now(timezone.utc)
                self._status = "degraded" if self._snapshot is not None else "unavailable"
                self._detail = str(error)
                logger.warning("GOES ABI cloud update failed error=%s", error)

            try:
                await asyncio.wait_for(
                    self._stop.wait(),
                    timeout=self._settings.goes_abi_poll_interval_seconds,
                )
            except TimeoutError:
                pass

    def _find_latest_pair(self) -> tuple[str, str] | None:
        self._last_request_at = datetime.now(timezone.utc)
        cmip_keys = self._list_recent_files(
            self._settings.goes_abi_cmip_product,
            lambda key: "C13_" in os.path.basename(key),
        )
        height_keys = self._list_recent_files(
            self._settings.goes_abi_height_product,
            lambda _: True,
        )
        if not cmip_keys or not height_keys:
            return None

        height_by_token = {
            token: key
            for key in height_keys
            if (token := _key_start_token(key)) is not None
        }
        for cmip_key in reversed(cmip_keys):
            token = _key_start_token(cmip_key)
            if token and token in height_by_token:
                return cmip_key, height_by_token[token]

        # Product creation can briefly lag between feeds. Use the closest scan
        # only when it is within one normal CONUS cadence.
        cmip_key = cmip_keys[-1]
        cmip_time = _token_datetime(_key_start_token(cmip_key))
        closest = min(
            height_keys,
            key=lambda key: abs(
                (_token_datetime(_key_start_token(key)) - cmip_time).total_seconds()
            ),
        )
        if abs(
            (_token_datetime(_key_start_token(closest)) - cmip_time).total_seconds()
        ) <= 360:
            return cmip_key, closest
        return None

    def _list_recent_files(
        self,
        product: str,
        predicate: Callable[[str], bool],
    ) -> list[str]:
        now = datetime.now(timezone.utc)
        start = now - timedelta(minutes=self._settings.goes_abi_lookback_minutes)
        cursor = start.replace(minute=0, second=0, microsecond=0)
        prefixes: list[str] = []
        while cursor <= now:
            prefixes.append(
                f"{product}/{cursor.year}/{cursor.timetuple().tm_yday:03d}/{cursor.hour:02d}/"
            )
            cursor += timedelta(hours=1)

        keys: list[str] = []
        for prefix in prefixes:
            parameters = urlencode({
                "list-type": "2",
                "prefix": prefix,
                "max-keys": "1000",
            })
            request = Request(
                f"{self._settings.goes_abi_bucket_url}/?{parameters}",
                headers={"User-Agent": "FloridaLightningVisualizer/0.1"},
            )
            with urlopen(
                request,
                timeout=self._settings.goes_abi_request_timeout_seconds,
            ) as response:
                root = ElementTree.fromstring(response.read())
            for content in root.findall(f"{S3_XML_NAMESPACE}Contents"):
                key = content.findtext(f"{S3_XML_NAMESPACE}Key")
                size = int(content.findtext(f"{S3_XML_NAMESPACE}Size", default="0"))
                if key and size > 0 and key.endswith(".nc") and predicate(key):
                    keys.append(key)
        return sorted(set(keys))

    def _download_and_extract(
        self,
        cmip_key: str,
        height_key: str,
    ) -> dict[str, object]:
        cache = self._settings.goes_abi_cache_dir
        cache.mkdir(parents=True, exist_ok=True)
        cmip_path = cache / f"{uuid4().hex}-c13.nc"
        height_path = cache / f"{uuid4().hex}-acha.nc"
        try:
            self._download(cmip_key, cmip_path)
            self._download(height_key, height_path)
            return self.extract_files(cmip_path, height_path, cmip_key, height_key)
        finally:
            for path in (cmip_path, height_path):
                try:
                    path.unlink(missing_ok=True)
                except OSError:
                    logger.debug("Unable to remove temporary ABI file path=%s", path)

    def _download(self, key: str, destination: Path) -> None:
        request = Request(
            f"{self._settings.goes_abi_bucket_url}/{quote(key, safe='/')}",
            headers={"User-Agent": "FloridaLightningVisualizer/0.1"},
        )
        with urlopen(
            request,
            timeout=self._settings.goes_abi_request_timeout_seconds,
        ) as response, destination.open("wb") as output:
            while chunk := response.read(1024 * 1024):
                output.write(chunk)

    def extract_files(
        self,
        cmip_path: Path,
        height_path: Path,
        cmip_key: str,
        height_key: str,
    ) -> dict[str, object]:
        """Create a compact, masked cloud density/height field from one scan pair."""
        try:
            import numpy as np
            from netCDF4 import Dataset
        except ImportError as error:
            raise RuntimeError(
                "GOES ABI clouds require numpy and netCDF4; install backend requirements"
            ) from error

        width = self._settings.goes_abi_grid_width
        height = self._settings.goes_abi_grid_height
        longitudes = np.linspace(
            FIELD_BOUNDS["minLongitude"],
            FIELD_BOUNDS["maxLongitude"],
            width,
        )
        latitudes = np.linspace(
            FIELD_BOUNDS["maxLatitude"],
            FIELD_BOUNDS["minLatitude"],
            height,
        )
        longitude_grid, latitude_grid = np.meshgrid(longitudes, latitudes)

        with Dataset(cmip_path, mode="r") as cmip_dataset:
            brightness = _sample_goes_variable(
                cmip_dataset,
                "CMI",
                longitude_grid,
                latitude_grid,
                np,
            )
            cmip_quality = _sample_goes_variable(
                cmip_dataset,
                "DQF",
                longitude_grid,
                latitude_grid,
                np,
            )

        with Dataset(height_path, mode="r") as height_dataset:
            cloud_top = _sample_goes_variable(
                height_dataset,
                "HT",
                longitude_grid,
                latitude_grid,
                np,
            )
            height_quality = _sample_goes_variable(
                height_dataset,
                "DQF",
                longitude_grid,
                latitude_grid,
                np,
            )

        allowed = np.fromiter(
            (
                self._mask.contains_with_buffer(
                    (float(longitude), float(latitude)),
                    self._settings.goes_abi_buffer_km,
                )
                for longitude, latitude in zip(longitude_grid.flat, latitude_grid.flat)
            ),
            dtype=bool,
            count=width * height,
        ).reshape((height, width))

        valid_brightness = np.isfinite(brightness) & (cmip_quality <= 1)
        valid_height = (
            np.isfinite(cloud_top)
            & (cloud_top >= 0)
            & (cloud_top <= 20_000)
            & (height_quality <= 1)
        )
        valid_cloud = allowed & valid_brightness & valid_height
        cold_signal = np.clip((285.0 - brightness) / 65.0, 0.0, 1.0)
        height_signal = np.clip((cloud_top - 3_000.0) / 11_000.0, 0.0, 1.0)
        cloud_score = np.where(
            valid_cloud,
            cold_signal * 0.65 + height_signal * 0.35,
            0.0,
        )
        valid_scores = cloud_score[valid_cloud]
        adaptive_cutoff = (
            max(0.3, min(0.78, float(np.percentile(valid_scores, 65))))
            if valid_scores.size
            else 1.0
        )
        density = np.where(
            valid_cloud,
            np.clip(
                (cloud_score - adaptive_cutoff) / max(0.08, 1.0 - adaptive_cutoff),
                0.0,
                1.0,
            ) ** 1.4,
            0.0,
        )
        active_support = _dilate_mask(density > 0.0, np)
        density = _smooth_field(density, active_support, np, passes=1)
        density = np.where(density >= 0.055, density, 0.0)
        top_height = np.where(valid_cloud, cloud_top, 0.0)
        top_height = _smooth_weighted(top_height, density, allowed, np)

        observation = _token_datetime(_key_start_token(cmip_key))
        self._most_recent_observation = observation
        latency = max(0.0, (datetime.now(timezone.utc) - observation).total_seconds())
        populated = int(np.count_nonzero(density >= 0.08))

        return {
            "kind": "cloud-field",
            "source": "goes-abi",
            "status": "available",
            "observedAt": observation.isoformat(),
            "fetchedAt": datetime.now(timezone.utc).isoformat(),
            "latencySeconds": round(latency, 3),
            "width": width,
            "height": height,
            "bounds": FIELD_BOUNDS,
            "rowOrder": "north-to-south",
            "density": [round(float(value), 3) for value in density.flat],
            "topHeightMeters": [round(float(value), 1) for value in top_height.flat],
            "populatedPoints": populated,
            "adaptiveCutoff": round(adaptive_cutoff, 3),
            "band13File": os.path.basename(cmip_key),
            "cloudHeightFile": os.path.basename(height_key),
            "note": "Satellite-derived cloud field; not a ground-level cloud observation.",
        }


def _sample_goes_variable(
    dataset: object,
    variable_name: str,
    longitudes: object,
    latitudes: object,
    np: object,
):
    variables = getattr(dataset, "variables")
    if variable_name not in variables:
        raise ValueError(f"GOES ABI file is missing {variable_name}")
    projection = variables["goes_imager_projection"]
    x_angles, y_angles = _geographic_to_scan_angles(
        longitudes,
        latitudes,
        float(projection.longitude_of_projection_origin),
        float(projection.perspective_point_height),
        float(projection.semi_major_axis),
        float(projection.semi_minor_axis),
        np,
    )
    x_indices = _nearest_indices(x_angles, np.asarray(variables["x"][:], dtype=float), np)
    y_indices = _nearest_indices(y_angles, np.asarray(variables["y"][:], dtype=float), np)
    valid = (x_indices >= 0) & (y_indices >= 0)
    safe_x = np.clip(x_indices, 0, len(variables["x"]) - 1)
    safe_y = np.clip(y_indices, 0, len(variables["y"]) - 1)
    # netCDF4 variables do not support paired multidimensional fancy indices;
    # materialize the CONUS raster once, then sample it with NumPy.
    raster = np.ma.asarray(variables[variable_name][:]).astype(float).filled(np.nan)
    source = raster[safe_y, safe_x]
    return np.where(valid, source, np.nan)


def _geographic_to_scan_angles(
    longitudes: object,
    latitudes: object,
    origin_longitude: float,
    perspective_height: float,
    semi_major_axis: float,
    semi_minor_axis: float,
    np: object,
):
    longitude = np.radians(longitudes)
    latitude = np.radians(latitudes)
    origin = math.radians(origin_longitude)
    ratio = (semi_minor_axis * semi_minor_axis) / (semi_major_axis * semi_major_axis)
    geocentric_latitude = np.arctan(ratio * np.tan(latitude))
    radius = semi_minor_axis / np.sqrt(
        1.0 - (1.0 - ratio) * np.cos(geocentric_latitude) ** 2
    )
    satellite_height = perspective_height + semi_major_axis
    sx = satellite_height - radius * np.cos(geocentric_latitude) * np.cos(longitude - origin)
    sy = -radius * np.cos(geocentric_latitude) * np.sin(longitude - origin)
    sz = radius * np.sin(geocentric_latitude)
    return np.arctan2(-sy, sx), np.arctan2(sz, np.sqrt(sx * sx + sy * sy))


def _nearest_indices(values: object, coordinates: object, np: object):
    if coordinates[0] <= coordinates[-1]:
        indices = np.interp(values, coordinates, np.arange(len(coordinates)), left=np.nan, right=np.nan)
    else:
        reversed_coordinates = coordinates[::-1]
        reversed_indices = np.arange(len(coordinates) - 1, -1, -1)
        indices = np.interp(
            values,
            reversed_coordinates,
            reversed_indices,
            left=np.nan,
            right=np.nan,
        )
    return np.where(np.isfinite(indices), np.rint(indices), -1).astype(int)


def _smooth_field(field: object, mask: object, np: object, passes: int):
    result = np.asarray(field, dtype=float)
    for _ in range(passes):
        padded = np.pad(result, 1, mode="edge")
        total = np.zeros_like(result)
        for row in range(3):
            for column in range(3):
                weight = 2.0 if row == 1 and column == 1 else 1.0
                total += padded[row:row + result.shape[0], column:column + result.shape[1]] * weight
        result = total / 10.0
        result = np.where(mask, result, 0.0)
    return np.clip(result, 0.0, 1.0)


def _dilate_mask(mask: object, np: object):
    numeric = np.asarray(mask, dtype=np.uint8)
    padded = np.pad(numeric, 1, mode="constant")
    result = np.zeros_like(numeric, dtype=bool)
    for row in range(3):
        for column in range(3):
            result |= padded[
                row:row + numeric.shape[0],
                column:column + numeric.shape[1],
            ].astype(bool)
    return result


def _smooth_weighted(values: object, weights: object, mask: object, np: object):
    numerator = _smooth_field(np.asarray(values) * np.asarray(weights) / 20_000.0, mask, np, 1)
    denominator = _smooth_field(weights, mask, np, 1)
    return np.where(denominator > 0.02, numerator / np.maximum(denominator, 1e-6) * 20_000.0, 0.0)


def _token_datetime(token: str | None) -> datetime:
    if token is None:
        raise ValueError("GOES file name does not contain a scan timestamp")
    return datetime.strptime(token, "%Y%j%H%M%S").replace(tzinfo=timezone.utc)


def _isoformat(value: datetime | None) -> str | None:
    return value.isoformat() if value else None
