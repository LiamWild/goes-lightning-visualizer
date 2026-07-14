# Terrain elevation grids

- **Source:** Mapzen Terrain Tiles, hosted as public data by AWS
- **Registry:** https://registry.opendata.aws/terrain-tiles/
- **Tile format:** Terrarium PNG (`elevation-tiles-prod/terrarium`)
- **Encoding:** `(red * 256 + green + blue / 256) - 32768` meters
- **Generator:** `scripts/generate_terrain_grids.ps1`

Mapzen's U.S. coverage incorporates public elevation sources including USGS NED and NASA SRTM,
with GMTED and ETOPO1 used at coarser scales and for coverage gaps. Consult Mapzen's upstream
attribution document before redistributing derived terrain:
https://github.com/tilezen/joerd/blob/master/docs/attribution.md

The checked-in files are deliberately compact, sampled visualization grids rather than analytical
DEM products:

- `us-contiguous-elevation.json`: 160 x 84 national overview grid
- `florida-elevation.json`: 128 x 128 Florida detail grid

Elevations are integer meters and are bilinearly interpolated in the browser. The visualization uses
restrained vertical exaggeration; these grids must not be presented as survey-grade elevation data.
