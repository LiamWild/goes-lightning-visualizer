# Terrain elevation grids

Terrain elevation and bathymetry are courtesy of NOAA's National Centers for Environmental
Information (NCEI). The grids use ETOPO 2022 v1 Global Ice Surface at 60 arc-second resolution,
served by NOAA OceanWatch ERDDAP as dataset `ETOPO_2022_v1_60s`. The source variable `z` is
height in meters, positive upward, relative to EGM2008 (EPSG:3855). The geographic axes use
WGS 84 and the service expresses longitude in degrees east from 0 to 360.
[NOAA ERDDAP data access and metadata](https://oceanwatch.pifsc.noaa.gov/erddap/griddap/ETOPO_2022_v1_60s.html)

NOAA's parent model citation is NOAA National Centers for Environmental Information (2022),
*ETOPO 2022 15 Arc-Second Global Relief Model*. The application uses its 60 arc-second product.
The checked-in grids were generated from ERDDAP responses retrieved on 2026-12-31 UTC.
[NOAA model DOI](https://doi.org/10.25921/fd45-gt74)

## Generation

Run from the repository root with PowerShell 7 and network access to NOAA.

```powershell
pwsh -File ./scripts/generate_terrain_grids.ps1
```

The script requests the following two JSON subsets of `z`. Each request is limited to the
regional bounds plus the source cells needed for edge interpolation.

| Output | Grid size | ERDDAP subset | Source samples |
| --- | ---: | --- | ---: |
| `us-contiguous-elevation.json` | 160 × 84 | [`z[6862:18:8374][14108:21:17594]`](https://oceanwatch.pifsc.noaa.gov/erddap/griddap/ETOPO_2022_v1_60s.json?z%5B6862:18:8374%5D%5B14108:21:17594%5D) | 14,195 |
| `florida-elevation.json` | 128 × 128 | [`z[6870:3:7260][16341:3:16800]`](https://oceanwatch.pifsc.noaa.gov/erddap/griddap/ETOPO_2022_v1_60s.json?z%5B6870:3:7260%5D%5B16341:3:16800%5D) | 20,174 |

For each axis the generator selects a stride no coarser than the output spacing, starting
at or below the output minimum and extending to or beyond its maximum. It checks the
returned coordinates and elevations, then bilinearly resamples the subset at evenly spaced
coordinates including both bounds. The national bounds are 124.85° W to 66.88° W and
24.39° N to 49.39° N. The Florida bounds are 87.634938° W to 80.031362° W and
24.521304° N to 31.000888° N.

The script clamps the interpolated elevations to −200 through 4,500 meters, rounds to the
nearest integer with ties to even, and writes schema version 1 JSON. Elevations are stored
in north-to-south rows with columns from west to east. The browser loads the bundled JSON
and applies its existing interpolation and vertical exaggeration.

## Redistribution

The ERDDAP dataset permits free use and redistribution. NOAA's ETOPO 2022 catalog metadata
identifies the data as CC0 1.0. NOAA excludes use for navigation, and the resampled grids are
intended for visualization.
[ERDDAP dataset terms](https://oceanwatch.pifsc.noaa.gov/erddap/griddap/ETOPO_2022_v1_60s.html) ·
[NOAA NCEI catalog terms](https://www.ncei.noaa.gov/metadata/geoportal/rest/metadata/item/gov.noaa.ngdc.mgg.dem%3Aetopo_2022/html)
