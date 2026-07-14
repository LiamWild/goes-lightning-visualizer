from __future__ import annotations

from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field


class LightningEvent(BaseModel):
    model_config = ConfigDict(populate_by_name=True, extra="ignore")

    id: str = Field(min_length=1)
    timestamp: datetime
    latitude: float = Field(ge=-90, le=90)
    longitude: float = Field(ge=-180, le=180)
    event_type: str | None = Field(default=None, alias="eventType")
    intensity: float | None = None
    energy: float | None = None
    amperage: float | None = None
    source: Literal["live", "goes-glm"] = "live"

    def websocket_payload(self) -> dict[str, object]:
        return self.model_dump(mode="json", by_alias=True, exclude_none=True)


class StormCluster(BaseModel):
    id: str
    label: str
    latitude: float = Field(ge=-90, le=90)
    longitude: float = Field(ge=-180, le=180)
    radius_km: float = Field(alias="radiusKm", ge=0)
    flashes_5m: int = Field(alias="flashes5m", ge=0)
    flashes_15m: int = Field(alias="flashes15m", ge=0)
    flashes_60m: int = Field(alias="flashes60m", ge=0)
    flashes_per_minute: float = Field(alias="flashesPerMinute", ge=0)
    activity_trend: float = Field(alias="activityTrend", ge=-2, le=2)
    first_seen: datetime = Field(alias="firstSeen")
    last_seen: datetime = Field(alias="lastSeen")
    movement_direction_degrees: float | None = Field(
        default=None,
        alias="movementDirectionDegrees",
        ge=0,
        lt=360,
    )
    movement_speed_kph: float | None = Field(
        default=None,
        alias="movementSpeedKph",
        ge=0,
    )

    def api_payload(self) -> dict[str, object]:
        return self.model_dump(mode="json", by_alias=True, exclude_none=True)
