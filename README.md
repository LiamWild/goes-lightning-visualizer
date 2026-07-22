# United States Lightning Field

An atmospheric, interactive lightning visualizer built with Vite, React, TypeScript, Three.js, React Three Fiber, and Drei. It opens on a sourced 3D terrain view of the contiguous United States; hover and select any state to enter a higher-resolution detail view. Florida currently includes the complete county, city-label, satellite-cloud, and activity-ranking treatment, while other states use the reusable terrain, outline, and live-activity renderer.

## Easiest way to run it on Windows

Double-click **`RUN WEATHER APP.cmd`** in the project folder. On the first run it installs any missing frontend or backend packages. It then starts both services, waits until they are healthy, and opens the live map in your browser. On later runs it starts immediately; if the app is already running, it simply opens it again.

Double-click **`STOP WEATHER APP.cmd`** when you want to stop both services.

The lowercase `start-weatherapp.cmd` and `stop-weatherapp.cmd` launchers remain available for compatibility.

Before the first run, install Node.js with Corepack enabled (so `pnpm` is available) and Python 3. The launcher looks for `pnpm` on `PATH`, then the Windows `py -3` launcher, then `python` on `PATH`; it does not install these tools globally.

From PowerShell, the equivalent commands are:

```powershell
.\scripts\run-local.ps1 -OpenBrowser
.\scripts\stop-local.ps1
```

The launcher uses NOAA GOES GLM mode by default. It writes service output to `logs/` and records only the processes it started in `.weatherapp-local.json`, so the stop script does not terminate unrelated Node or Python processes.

The national and state boundaries are derived from the U.S. Census Bureau's 2024 Cartographic Boundary Files. Florida's detailed boundary uses the 1:500,000 release; the national overview uses the 1:20,000,000 release. Terrain grids are sampled from Mapzen/AWS Terrain Tiles and can be regenerated with `scripts/generate_terrain_grids.ps1`. Source and regeneration notes are stored beside the local assets.

## Install and run

```bash
pnpm install
pnpm dev
```

Open the local URL printed by Vite. Select a state from the national map; in state detail, click the surface to create a manual test flash. The minimal source controls can switch between simulated, recorded, and live input without changing the renderer. When `VITE_LIGHTNING_WS_URL` is configured, the app starts in Live mode automatically and safely reconnects if the backend is still starting.

The simulated source uses moving storm cells rather than statewide random points. Choose **Quiet**, **Typical summer afternoon**, or **Intense outbreak**. Recorded mode replays `public/data/recorded-lightning.sample.json` with its original event spacing, supports 0.5x–4x speed, and loops for development.

## Run the complete local live pipeline

Install the backend once:

```powershell
cd backend
python -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install -r requirements.txt
```

Create `.env.local` in the project root:

```text
VITE_LIGHTNING_WS_URL=ws://localhost:8000/ws/lightning
```

Then use two terminals from the project root:

```powershell
# Terminal 1
cd backend
.\.venv\Scripts\Activate.ps1
uvicorn app.main:app --reload --host 127.0.0.1 --port 8000
```

```powershell
# Terminal 2
pnpm dev
```

Open the Vite URL, select **Live**, and turn the source on. See [`backend/README.md`](backend/README.md) for recorded/simulated backend modes and all environment variables.

While NOAA GLM mode is running, the backend keeps a rolling 24-hour SQLite archive. The replay timeline reads its available range, loads only the hour behind the selected time plus a short playback buffer, and continues receiving current WebSocket flashes while replay is paused or playing. Scrub backward, play at 1x, 2x, 4x, or 8x, and select **Live** to return to the current scene.

Live mode also reads `GET /clusters` every five seconds. The backend groups recent GLM flashes into temporary, tracked electrical regions; those regions drive cloud placement, broad surface illumination, and the minimal top-three live ranking. They describe observed lightning activity only, not official storm cells or severity.

Clouds in Live mode come from a separate `GET /clouds/current` pipeline. The backend pairs public GOES-19 ABI Band 13 infrared imagery with the CONUS Cloud Top Height product, crops it to Florida plus a narrow coastal buffer, and sends a compact density/height field to the scene. The frontend smoothly interpolates that real satellite footprint between scans; GLM flashes only provide the brief internal lighting. Simulated and recorded modes retain a data-compatible procedural fallback.

For free near-real-time events, run the backend with `LIGHTNING_MODE=real` and `LIGHTNING_REAL_PROVIDER=goes-glm`. It reads public GOES-19 GLM Level 2 files without credentials. Xweather remains available by selecting `LIGHTNING_REAL_PROVIDER=xweather` and setting its server-only credentials. See the backend README for setup and the important GLM location-accuracy caveat.

## Live WebSocket source

Copy `.env.example` to `.env.local` and configure the WebSocket endpoint:

```text
VITE_LIGHTNING_WS_URL=wss://example.com/lightning
```

The archive API is derived from the WebSocket origin. If it is hosted elsewhere, set:

```text
VITE_LIGHTNING_API_URL=https://example.com
```

Live mode stays safely offline when no URL is configured. When a connection drops it reports `reconnecting` and retries automatically with exponential backoff. Duplicate IDs and malformed payloads are ignored without interrupting the visualization.

The socket may send one JSON event per message or an array of events. Each event uses this payload:

```json
{
  "id": "strike-938291",
  "timestamp": "2026-07-13T21:06:14.382Z",
  "latitude": 28.52,
  "longitude": -81.31,
  "eventType": "cloud_to_ground",
  "intensity": 0.84,
  "amperage": -18300,
  "source": "live"
}
```

Required fields are `id`, `timestamp`, `latitude`, and `longitude`. `eventType`, normalized `intensity`, `amperage`, and `source` are optional to third-party producers. The development backend includes `source: "live"`; the client still normalizes the source, converts coordinates into scene space, and records local arrival time after validation.

All three implementations follow the shared `LightningSource` contract:

```ts
interface LightningSource {
  readonly name: string
  readonly source: 'simulated' | 'recorded' | 'live'
  readonly status: 'offline' | 'connecting' | 'connected' | 'reconnecting'
  connect(onEvent, onStatus): void
  disconnect(): void
}
```

## Production build

```bash
pnpm build
pnpm preview
```

The same commands work with npm by replacing `pnpm` with `npm`.
