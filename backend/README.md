# Lightning development backend

This FastAPI service streams one normalized event contract from interchangeable simulated, recorded, and real providers. The preferred development provider reads public NOAA GOES-East GLM Level 2 files without credentials. Vaisala Xweather remains available as an optional authenticated provider, and its credentials stay in the backend process.

## Install

From the project root on Windows PowerShell:

```powershell
cd backend
python -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install -r requirements.txt
```

## Run

```powershell
uvicorn app.main:app --reload --host 127.0.0.1 --port 8000
```

Endpoints:

- Health: `http://localhost:8000/health`
- Lightning stream: `ws://localhost:8000/ws/lightning`
- Archived events: `GET /archive/events?start=<ISO>&end=<ISO>`
- Rolling summaries: `GET /archive/summary?windows=5,15,60,1440`
- State summaries: `GET /archive/states/summary`
- Stored range: `GET /archive/range`
- Active electrical storm regions: `GET /clusters`
- Current GOES ABI cloud field: `GET /clouds/current`

The socket first sends a small status message and then streams normalized lightning events. It supports multiple clients and removes duplicate outgoing IDs.

## Modes and environment variables

Copy `backend/.env.example` values into your shell or development environment before starting Uvicorn.

| Variable | Default | Meaning |
| --- | --- | --- |
| `LIGHTNING_MODE` | `recorded` | `recorded`, `simulated`, or `real` |
| `LIGHTNING_RECORDED_FILE` | frontend sample JSON | Recorded dataset path |
| `LIGHTNING_RECORDED_LOOP` | `true` | Loop the recorded dataset |
| `LIGHTNING_RECORDED_SPEED` | `1` | Recorded timing multiplier |
| `LIGHTNING_FLORIDA_FILE` | frontend Florida GeoJSON | Simulation boundary path |
| `LIGHTNING_STATES_FILE` | frontend Census contiguous-US GeoJSON | State lookup and GOES GLM ingestion boundary |
| `LIGHTNING_SIMULATED_CELLS` | `2` | Active cells, clamped to 1–3 |
| `LIGHTNING_SIMULATED_EVENTS_PER_MINUTE` | `24` | Approximate rate per full-intensity cell |
| `LIGHTNING_SIMULATED_TICK_SECONDS` | `0.25` | Simulation update interval |
| `LIGHTNING_SIMULATED_MOVEMENT_SCALE` | `18` | Development movement acceleration |
| `LIGHTNING_REAL_PROVIDER` | `goes-glm` | `goes-glm` or `xweather` |
| `LIGHTNING_REAL_POLL_INTERVAL_SECONDS` | `60` | Xweather polling interval; minimum 15 seconds |
| `LIGHTNING_REAL_BUFFER_KM` | `50` | Geographic buffer beyond the active real-provider boundary |
| `GOES_GLM_BUCKET_URL` | NOAA GOES-19 public S3 bucket | Credential-free GOES-East bucket |
| `GOES_GLM_PRODUCT` | `GLM-L2-LCFA` | Level 2 events, groups, and flashes product |
| `GOES_GLM_SATELLITE` | `G19` | Satellite label used in normalized IDs and health |
| `GOES_GLM_POLL_INTERVAL_SECONDS` | `5` | S3 listing interval; new LCFA files normally arrive about every 20 seconds |
| `GOES_GLM_LOOKBACK_MINUTES` | `10` | Recent bucket window inspected for new objects |
| `GOES_GLM_INITIAL_FILES` | `6` | Newest files processed at startup; older listed files are skipped |
| `GOES_GLM_CACHE_DIR` | system temporary directory | Temporary NetCDF download directory; files are removed after reading |
| `GOES_ABI_CLOUDS_ENABLED` | `true` | Enable the credential-free satellite cloud field |
| `GOES_ABI_BUCKET_URL` | NOAA GOES-19 public S3 bucket | Credential-free GOES-East bucket |
| `GOES_ABI_CMIP_PRODUCT` | `ABI-L2-CMIPC` | CONUS Cloud and Moisture Imagery product; Band 13 is selected |
| `GOES_ABI_HEIGHT_PRODUCT` | `ABI-L2-ACHAC` | CONUS Cloud Top Height product |
| `GOES_ABI_POLL_INTERVAL_SECONDS` | `60` | Interval used to discover the next ABI CONUS scan |
| `GOES_ABI_LOOKBACK_MINUTES` | `30` | Recent bucket window inspected for a matching product pair |
| `GOES_ABI_GRID_WIDTH` | `72` | Width of the compact Florida render field |
| `GOES_ABI_GRID_HEIGHT` | `64` | Height of the compact Florida render field |
| `GOES_ABI_BUFFER_KM` | `20` | Coastal buffer retained around the Florida mask |
| `LIGHTNING_ARCHIVE_DB` | `backend/data/lightning-archive.sqlite3` | Local SQLite archive path |
| `LIGHTNING_ARCHIVE_CLEANUP_INTERVAL_SECONDS` | `300` | Expired-record cleanup interval |
| `LIGHTNING_ARCHIVE_QUERY_LIMIT` | `50000` | Maximum events returned by one archive query |
| `LIGHTNING_CLUSTER_DISTANCE_KM` | `28` | Maximum flash-neighbor distance used by the lightweight DBSCAN pass |
| `LIGHTNING_CLUSTER_ACTIVE_WINDOW_MINUTES` | `15` | Recent time window used to form active clusters |
| `LIGHTNING_CLUSTER_MINIMUM_FLASHES` | `4` | Minimum neighboring flashes required to form a cluster |
| `LIGHTNING_CLUSTER_EXPIRATION_MINUTES` | `20` | Time an unmatched cluster may fade before its tracking ID expires |
| `LIGHTNING_CLUSTER_TRACKING_TOLERANCE_KM` | `55` | Maximum centroid movement used when matching clusters between updates |
| `XWEATHER_CLIENT_ID` | unset | Server-side Xweather application client ID |
| `XWEATHER_CLIENT_SECRET` | unset | Server-side Xweather secret |
| `XWEATHER_RADIUS_KM` | `100` | Radius per query center, capped at the standard endpoint's 100 km limit |
| `XWEATHER_LIMIT` | `1000` | Maximum records per query, capped at 1000 |
| `XWEATHER_QUERY_POINTS` | eight Florida centers | Optional semicolon-separated `latitude,longitude` centers |
| `LIGHTNING_CORS_ORIGINS` | local Vite origins | Comma-separated permitted origins |

Example simulated mode:

```powershell
$env:LIGHTNING_MODE = "simulated"
uvicorn app.main:app --reload --host 127.0.0.1 --port 8000
```

## NOAA GOES-East GLM provider (preferred for development)

GOES-19 has served as NOAA's operational GOES-East satellite since April 2025. NOAA publishes its `GLM-L2-LCFA` files in the public `noaa-goes19` AWS Open Data bucket with no account or API key required.

```powershell
$env:LIGHTNING_MODE = "real"
$env:LIGHTNING_REAL_PROVIDER = "goes-glm"
uvicorn app.main:app --reload --host 127.0.0.1 --port 8000
```

The provider lists only the recent UTC hour prefixes, downloads only new files, extracts `flash_*` arrays rather than constituent groups or events, and deletes each temporary NetCDF file after processing. Flash IDs are deduplicated across files and polling cycles. `flash_energy` is converted into a restrained file-relative intensity value; `flash_area` is used as a fallback when energy is unavailable. GOES GLM flashes are retained across the contiguous United States plus the configured coastal buffer; the Florida-only mask remains in use for the simulator and ABI cloud field.

GLM files represent roughly 20 seconds of observations and therefore arrive as small flash batches. The frontend holds each received batch, sorts its genuine flash timestamps, and replays the observations across the original 20-second source window. This intentionally adds roughly one source window of display delay while preserving the real within-batch timing, event locations, archive ordering, cluster calculations, and source-age reporting.

`/health` reports the latest processed filename, most recent flash timestamp, source latency, files processed, accepted and rejected flashes, duplicates, and failures. Temporary or incomplete files are retried on a later poll and do not stop the WebSocket service.

Important interpretation: GLM is an optical **total-lightning** instrument that observes in-cloud, cloud-to-cloud, and cloud-to-ground activity. Its near-uniform spatial resolution is approximately 10 km, and Level 2 flash positions are energy-weighted centroids of illuminated cloud regions. Do not describe a GLM point as an exact bolt or ground-strike location.

## GOES ABI cloud field

The backend separately pairs the newest GOES-19 ABI CONUS Band 13 infrared image with the corresponding Cloud Top Height product. It samples those public NetCDF rasters onto a compact Florida grid, masks the field to Florida plus a narrow coastal buffer, and returns cloud density and top height from `GET /clouds/current`. Temporary source files are removed after each update, and the last valid field remains available through short NOAA publication gaps.

The frontend uses this field as three softly separated translucent surfaces, so real cloud coverage and real cloud-top structure replace the former collection of procedural cloud blobs. It interpolates between five-minute satellite scans and still uses live GLM flashes only for brief internal illumination. This is a satellite-derived artistic cloud volume, not a ground-level or photorealistic cloud view. Disable it with `GOES_ABI_CLOUDS_ENABLED=false`; simulated and recorded modes continue to derive a compatible fallback field from their storm cells.

## Electrical storm-region clustering

`GET /clusters` derives evolving electrical regions from the most recent normalized flashes. A lightweight spatiotemporal DBSCAN pass groups nearby flash centroids, then a tracker matches centroids across updates so temporary IDs remain stable as regions move. The response includes 5-, 15-, and 60-minute flash totals, flashes per minute, an activity-only trend, approximate radius, first/last observation times, and motion when enough history exists.

The tracker supports formation, merging, splitting, fading, and expiration without changing the individual WebSocket flash contract. The frontend polls this endpoint every five seconds to place clouds, broaden surface illumination, and rank the three most electrically active regions. Geographic labels are approximate orientation aids. These clusters measure electrical activity only and must not be presented as official storm cells, severe classifications, warnings, or forecasts.

## Rolling 24-hour archive

Every normalized `goes-glm` flash is inserted into SQLite before it is broadcast. The event ID is the table's primary key, so repeated files or polling windows cannot create duplicate archive rows. Stored fields are the event ID, timestamp, coordinates, source, normalized intensity, and raw flash energy when the GLM file provides it.

Records older than 24 hours are removed at startup and by a periodic cleanup task. SQLite uses WAL mode so local replay reads do not block live inserts. The archive endpoints return normalized payloads that match the WebSocket event contract.

`GET /archive/states/summary` performs point-in-polygon assignment against the
checked-in Census state boundaries and returns all 48 contiguous states plus
the District of Columbia. Its fixed response windows are 5, 15, and 60
minutes:

```json
{
  "observedAt": "2026-07-14T15:00:00+00:00",
  "windowsMinutes": [5, 15, 60],
  "states": [
    {
      "stateId": "12",
      "abbreviation": "FL",
      "name": "Florida",
      "totals": {"5": 12, "15": 37, "60": 91}
    }
  ],
  "unassigned": {"5": 0, "15": 0, "60": 0}
}
```

`unassigned` counts archived flashes within the requested windows that do not
fall inside a contiguous state, including any observations admitted only by
the configured coastal buffer.

Example range query:

```text
GET http://localhost:8000/archive/events?start=2026-07-13T12:00:00Z&end=2026-07-13T13:00:00Z
```

The response includes `truncated: true` if the configured query limit is reached. The frontend avoids full-day downloads by requesting a bounded replay window around the selected time.

Official references:

- GOES-19 operational status: https://ospo.noaa.gov/operations/goes/status.html
- AWS Open Data bucket: https://registry.opendata.aws/noaa-goes/
- GLM Level 2 dataset: https://catalog.data.gov/dataset/noaa-goes-r-series-geostationary-lightning-mapper-glm-level-2-lightning-detection-events-g
- GLM instrument resolution and total-lightning description: https://goes-r.noaa.gov/spacesegment/glm.html

## Xweather real provider (optional)

Xweather was selected because it offers an official authenticated API for real-time lightning events with IDs, timestamps, coordinates, intracloud/cloud-to-ground type, polarity, and peak amperage. Register an Xweather application and confirm that its subscription includes the lightning endpoint, then set the credentials only in the backend shell:

```powershell
$env:LIGHTNING_MODE = "real"
$env:LIGHTNING_REAL_PROVIDER = "xweather"
$env:XWEATHER_CLIENT_ID = "your-client-id"
$env:XWEATHER_CLIENT_SECRET = "your-client-secret"
uvicorn app.main:app --reload --host 127.0.0.1 --port 8000
```

The standard lightning endpoint exposes the latest five minutes, accepts a radius up to 100 km, returns up to 1,000 events per query, and has a 10x endpoint cost multiplier. This backend queries several overlapping Florida centers and deduplicates provider IDs across centers and polling windows. It also reads Xweather's minute and subscription-period rate-limit response headers and reports them at `/health`.

Rate limits depend on the account tier. Keep the default 60-second poll interval until the `rateLimit` values in `/health` show that a faster interval is safe. An HTTP 429 leaves the server online, reports the provider as unavailable, and delays the next poll.

Xweather access is governed by its subscription agreement and terms. The free developer trial is for testing rather than commercial use, and production redistribution/display rights may require a paid agreement or add-on. Confirm the intended public use with Xweather before shipping. Official references:

- API endpoint: https://www.xweather.com/docs/weather-api/endpoints/lightning
- Authentication: https://www.xweather.com/docs/weather-api/getting-started/authentication
- Rate limits: https://www.xweather.com/docs/weather-api/getting-started/rate-limiting
- Terms: https://www.xweather.com/terms-of-use

Without Xweather credentials, use the default `goes-glm`, `simulated`, or `recorded` provider. If `xweather` is selected without credentials, `/health` remains online and reports `provider.status: "unavailable"`; the WebSocket stays available but emits no events.

## Connect the frontend

Create `.env.local` in the project root:

```text
VITE_LIGHTNING_WS_URL=ws://localhost:8000/ws/lightning
```

Restart Vite, select **Live**, and turn the source on. The status should change to `connected` and events should begin appearing.

## Validate locally

With the backend running, open a second PowerShell terminal in `backend` and run:

```powershell
python validate_stream.py
```

The smoke test checks `/health`, opens two WebSocket clients, confirms they receive the same normalized event, and verifies that a malformed client message does not interrupt the stream.

For a non-default port, set `LIGHTNING_TEST_HEALTH_URL` and `LIGHTNING_TEST_WS_URL` before running the smoke test.

To verify the credential-free NOAA reader directly against the current GOES-East bucket:

```powershell
python validate_goes_glm.py
```
