from __future__ import annotations

import os
import tempfile
from dataclasses import dataclass
from pathlib import Path
from typing import Literal

BackendMode = Literal["recorded", "simulated", "real"]

DEFAULT_XWEATHER_QUERY_POINTS = (
    (30.4213, -87.2169),  # Pensacola
    (30.4383, -84.2807),  # Tallahassee
    (30.3322, -81.6557),  # Jacksonville
    (28.5383, -81.3792),  # Orlando
    (27.9506, -82.4572),  # Tampa
    (26.6406, -81.8723),  # Fort Myers
    (25.7617, -80.1918),  # Miami
    (24.5551, -81.7800),  # Key West
)


def _as_bool(value: str | None, default: bool) -> bool:
    if value is None:
        return default
    return value.strip().lower() in {"1", "true", "yes", "on"}


def _query_points(value: str | None) -> tuple[tuple[float, float], ...]:
    if not value:
        return DEFAULT_XWEATHER_QUERY_POINTS

    points: list[tuple[float, float]] = []
    for raw_point in value.split(";"):
        latitude_text, longitude_text = raw_point.split(",", maxsplit=1)
        latitude = float(latitude_text.strip())
        longitude = float(longitude_text.strip())
        if not -90 <= latitude <= 90 or not -180 <= longitude <= 180:
            raise ValueError("XWEATHER_QUERY_POINTS contains an invalid coordinate")
        points.append((latitude, longitude))
    if not points:
        raise ValueError("XWEATHER_QUERY_POINTS must contain at least one coordinate")
    return tuple(points)


@dataclass(frozen=True)
class Settings:
    mode: BackendMode
    recorded_file: Path
    recorded_loop: bool
    recorded_speed: float
    florida_file: Path
    states_file: Path
    simulated_cells: int
    simulated_events_per_minute: float
    simulated_tick_seconds: float
    simulated_movement_scale: float
    real_provider: str
    real_poll_interval_seconds: float
    real_buffer_km: float
    xweather_client_id: str | None
    xweather_client_secret: str | None
    xweather_base_url: str
    xweather_query_points: tuple[tuple[float, float], ...]
    xweather_radius_km: float
    xweather_limit: int
    goes_glm_bucket_url: str
    goes_glm_product: str
    goes_glm_satellite: str
    goes_glm_poll_interval_seconds: float
    goes_glm_lookback_minutes: int
    goes_glm_initial_files: int
    goes_glm_cache_dir: Path
    goes_glm_request_timeout_seconds: float
    goes_abi_clouds_enabled: bool
    goes_abi_bucket_url: str
    goes_abi_cmip_product: str
    goes_abi_height_product: str
    goes_abi_poll_interval_seconds: float
    goes_abi_lookback_minutes: int
    goes_abi_grid_width: int
    goes_abi_grid_height: int
    goes_abi_buffer_km: float
    goes_abi_cache_dir: Path
    goes_abi_request_timeout_seconds: float
    archive_database: Path
    archive_retention_hours: int
    archive_cleanup_interval_seconds: float
    archive_query_limit: int
    cluster_distance_km: float
    cluster_active_window_minutes: int
    cluster_minimum_flashes: int
    cluster_expiration_minutes: int
    cluster_tracking_tolerance_km: float
    cors_origins: tuple[str, ...]

    @classmethod
    def from_environment(cls) -> "Settings":
        project_root = Path(__file__).resolve().parents[2]
        raw_mode = os.getenv("LIGHTNING_MODE", "recorded").strip().lower()
        if raw_mode not in {"recorded", "simulated", "real"}:
            raise ValueError("LIGHTNING_MODE must be 'recorded', 'simulated', or 'real'")

        origins = tuple(
            origin.strip()
            for origin in os.getenv(
                "LIGHTNING_CORS_ORIGINS",
                "http://localhost:5173,http://127.0.0.1:5173",
            ).split(",")
            if origin.strip()
        )
        archive_database = Path(os.getenv(
            "LIGHTNING_ARCHIVE_DB",
            "backend/data/lightning-archive.sqlite3",
        ))
        if not archive_database.is_absolute():
            archive_database = project_root / archive_database

        return cls(
            mode=raw_mode,
            recorded_file=Path(os.getenv(
                "LIGHTNING_RECORDED_FILE",
                project_root / "public" / "data" / "recorded-lightning.sample.json",
            )),
            recorded_loop=_as_bool(os.getenv("LIGHTNING_RECORDED_LOOP"), True),
            recorded_speed=max(0.1, float(os.getenv("LIGHTNING_RECORDED_SPEED", "1"))),
            florida_file=Path(os.getenv(
                "LIGHTNING_FLORIDA_FILE",
                project_root / "public" / "data" / "florida.geo.json",
            )),
            states_file=Path(os.getenv(
                "LIGHTNING_STATES_FILE",
                project_root / "public" / "data" / "us-contiguous-states.geo.json",
            )),
            simulated_cells=min(3, max(1, int(os.getenv("LIGHTNING_SIMULATED_CELLS", "2")))),
            simulated_events_per_minute=max(
                1.0,
                float(os.getenv("LIGHTNING_SIMULATED_EVENTS_PER_MINUTE", "24")),
            ),
            simulated_tick_seconds=max(
                0.1,
                float(os.getenv("LIGHTNING_SIMULATED_TICK_SECONDS", "0.25")),
            ),
            simulated_movement_scale=max(
                1.0,
                float(os.getenv("LIGHTNING_SIMULATED_MOVEMENT_SCALE", "18")),
            ),
            real_provider=os.getenv("LIGHTNING_REAL_PROVIDER", "goes-glm").strip().lower(),
            real_poll_interval_seconds=max(
                15.0,
                float(os.getenv("LIGHTNING_REAL_POLL_INTERVAL_SECONDS", "60")),
            ),
            real_buffer_km=max(
                0.0,
                float(os.getenv("LIGHTNING_REAL_BUFFER_KM", "50")),
            ),
            xweather_client_id=os.getenv("XWEATHER_CLIENT_ID") or None,
            xweather_client_secret=os.getenv("XWEATHER_CLIENT_SECRET") or None,
            xweather_base_url=os.getenv(
                "XWEATHER_BASE_URL",
                "https://data.api.xweather.com",
            ).rstrip("/"),
            xweather_query_points=_query_points(os.getenv("XWEATHER_QUERY_POINTS")),
            xweather_radius_km=min(
                100.0,
                max(1.0, float(os.getenv("XWEATHER_RADIUS_KM", "100"))),
            ),
            xweather_limit=min(
                1000,
                max(1, int(os.getenv("XWEATHER_LIMIT", "1000"))),
            ),
            goes_glm_bucket_url=os.getenv(
                "GOES_GLM_BUCKET_URL",
                "https://noaa-goes19.s3.amazonaws.com",
            ).rstrip("/"),
            goes_glm_product=os.getenv("GOES_GLM_PRODUCT", "GLM-L2-LCFA").strip("/"),
            goes_glm_satellite=os.getenv("GOES_GLM_SATELLITE", "G19").strip().upper(),
            goes_glm_poll_interval_seconds=max(
                2.0,
                float(os.getenv("GOES_GLM_POLL_INTERVAL_SECONDS", "5")),
            ),
            goes_glm_lookback_minutes=max(
                2,
                min(60, int(os.getenv("GOES_GLM_LOOKBACK_MINUTES", "10"))),
            ),
            goes_glm_initial_files=max(
                1,
                min(60, int(os.getenv("GOES_GLM_INITIAL_FILES", "6"))),
            ),
            goes_glm_cache_dir=Path(os.getenv(
                "GOES_GLM_CACHE_DIR",
                Path(tempfile.gettempdir()) / "florida-lightning-glm",
            )),
            goes_glm_request_timeout_seconds=max(
                5.0,
                float(os.getenv("GOES_GLM_REQUEST_TIMEOUT_SECONDS", "20")),
            ),
            goes_abi_clouds_enabled=_as_bool(
                os.getenv("GOES_ABI_CLOUDS_ENABLED"),
                True,
            ),
            goes_abi_bucket_url=os.getenv(
                "GOES_ABI_BUCKET_URL",
                "https://noaa-goes19.s3.amazonaws.com",
            ).rstrip("/"),
            goes_abi_cmip_product=os.getenv(
                "GOES_ABI_CMIP_PRODUCT",
                "ABI-L2-CMIPC",
            ).strip("/"),
            goes_abi_height_product=os.getenv(
                "GOES_ABI_HEIGHT_PRODUCT",
                "ABI-L2-ACHAC",
            ).strip("/"),
            goes_abi_poll_interval_seconds=max(
                30.0,
                float(os.getenv("GOES_ABI_POLL_INTERVAL_SECONDS", "60")),
            ),
            goes_abi_lookback_minutes=max(
                10,
                min(120, int(os.getenv("GOES_ABI_LOOKBACK_MINUTES", "30"))),
            ),
            goes_abi_grid_width=max(
                32,
                min(160, int(os.getenv("GOES_ABI_GRID_WIDTH", "72"))),
            ),
            goes_abi_grid_height=max(
                32,
                min(160, int(os.getenv("GOES_ABI_GRID_HEIGHT", "64"))),
            ),
            goes_abi_buffer_km=max(
                0.0,
                min(200.0, float(os.getenv("GOES_ABI_BUFFER_KM", "20"))),
            ),
            goes_abi_cache_dir=Path(os.getenv(
                "GOES_ABI_CACHE_DIR",
                Path(tempfile.gettempdir()) / "florida-clouds-abi",
            )),
            goes_abi_request_timeout_seconds=max(
                5.0,
                float(os.getenv("GOES_ABI_REQUEST_TIMEOUT_SECONDS", "45")),
            ),
            archive_database=archive_database,
            archive_retention_hours=24,
            archive_cleanup_interval_seconds=max(
                30.0,
                float(os.getenv("LIGHTNING_ARCHIVE_CLEANUP_INTERVAL_SECONDS", "300")),
            ),
            archive_query_limit=max(
                1_000,
                min(100_000, int(os.getenv("LIGHTNING_ARCHIVE_QUERY_LIMIT", "50000"))),
            ),
            cluster_distance_km=max(
                2.0,
                min(100.0, float(os.getenv("LIGHTNING_CLUSTER_DISTANCE_KM", "28"))),
            ),
            cluster_active_window_minutes=max(
                2,
                min(60, int(os.getenv("LIGHTNING_CLUSTER_ACTIVE_WINDOW_MINUTES", "15"))),
            ),
            cluster_minimum_flashes=max(
                2,
                min(100, int(os.getenv("LIGHTNING_CLUSTER_MINIMUM_FLASHES", "4"))),
            ),
            cluster_expiration_minutes=max(
                2,
                min(120, int(os.getenv("LIGHTNING_CLUSTER_EXPIRATION_MINUTES", "20"))),
            ),
            cluster_tracking_tolerance_km=max(
                5.0,
                min(250.0, float(os.getenv("LIGHTNING_CLUSTER_TRACKING_TOLERANCE_KM", "55"))),
            ),
            cors_origins=origins,
        )
