# GOES Lightning Visualizer

[![CI](https://github.com/LiamWild/goes-lightning-visualizer/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/LiamWild/goes-lightning-visualizer/actions/workflows/ci.yml)

An interactive United States lightning visualizer. A FastAPI backend ingests NOAA GOES-19 GLM lightning data from AWS Open Data, normalizes and streams events over WebSockets, and a React/Three.js frontend renders the live scene.

![GOES Lightning Visualizer showing simulated lightning activity over Florida](docs/images/app-overview.png)

> For weather visualization. For official warnings, refer to the National Weather Service.

## Current features

- Live NOAA GOES GLM lightning by default, with separate Florida Demo and sample replay modes
- WebSocket event streaming with validation, malformed-event rejection, deduplication, and retry/reconnection behavior
- Feed availability and activity status, with connection diagnostics under **Data info**
- National, state, and county navigation
- A rolling archive with replay, playback speed, and return-to-live controls
- Event-driven volumetric clouds generated from a bounded history of recent lightning activity

## Tech stack

React, TypeScript, Three.js / React Three Fiber, Python, FastAPI, WebSockets, and AWS Open Data.

## Architecture

```mermaid
flowchart LR
  A["NOAA GOES-19 GLM / AWS Open Data"] --> B["Python provider and normalization"]
  B --> C["Validation, deduplication, and archive"]
  C --> D["FastAPI and WebSocket"]
  D --> E["React, TypeScript, and Three.js"]
```

## Run locally

### Preferred Windows path

Install Node.js with Corepack enabled and Python 3 first. Then double-click **`RUN WEATHER APP.cmd`**. It installs project dependencies when needed, creates the backend virtual environment, starts both services, and opens the app. Use **`STOP WEATHER APP.cmd`** to stop the services.

The launcher uses `pnpm` from `PATH` and then tries `py -3` followed by `python`; it does not install system tools globally.

### Manual setup (other systems)

Install Node.js, pnpm, and Python 3, then run:

```bash
pnpm install

cd backend
python -m venv .venv
# Activate the environment for your shell.
python -m pip install -r requirements.txt
```

Create `.env.local` at the repository root:

```text
VITE_LIGHTNING_WS_URL=ws://localhost:8000/ws/lightning
```

Start the backend from `backend/` in one terminal and the frontend from the repository root in another:

```bash
# Terminal 1 (backend/)
python -m uvicorn app.main:app --host 127.0.0.1 --port 8000

# Terminal 2 (repository root)
pnpm dev
```

See [backend/README.md](backend/README.md) for backend modes and environment variables.

## Validation

From the repository root on Windows:

```powershell
pnpm lint
pnpm test
.\node_modules\.bin\tsc.cmd -b
pnpm build
cd backend
.\.venv\Scripts\python.exe -m unittest discover -s tests -v
```

## Limitations and planned work

- GLM detections are satellite observations, not exact ground-strike coordinates.
- Clouds are currently inferred from recent lightning activity rather than direct satellite cloud imagery.
- GOES ABI cloud processing remains an experimental backend capability and is not currently connected to the frontend.
- Public deployment and further visual refinement are still planned.

## Data sources and attribution

- Lightning observations: NOAA GOES-19 GLM Level 2 data from the public AWS Open Data bucket.
- State and county boundaries: U.S. Census Bureau TIGERweb; source notes are stored with the checked-in assets in `public/data/`.
- Terrain elevation and bathymetry come from NOAA's National Centers for Environmental Information (NCEI), ETOPO 2022 v1 Global Ice Surface, sampled from its 60 arc-second ERDDAP dataset. [NOAA ERDDAP dataset](https://oceanwatch.pifsc.noaa.gov/erddap/griddap/ETOPO_2022_v1_60s.html) · [Generation and redistribution notes](public/data/terrain-elevation.source.md)
