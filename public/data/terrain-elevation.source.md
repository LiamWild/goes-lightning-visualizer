# Terrain elevation grids

- **Source:** Mapzen Terrain Tiles, hosted as public data by AWS
- **Registry:** https://registry.opendata.aws/terrain-tiles/
- **Tile format:** Terrarium PNG (`elevation-tiles-prod/terrarium`)
- **Encoding:** `(red * 256 + green + blue / 256) - 32768` meters
- **Generator:** `scripts/generate_terrain_grids.ps1`

## Sources and credits

Mapzen's zoom table identifies GMTED2010 for land at zoom 5, SRTM for land in the Florida
coverage at zoom 7, and NOAA ETOPO1 for ocean bathymetry at both zooms.
[Mapzen's data sources by zoom](https://github.com/tilezen/joerd/blob/master/docs/data-sources.md#what-is-sourced-at-what-zooms)

- GMTED2010 and SRTM terrain data courtesy of the U.S. Geological Survey. The grid metadata
  also credits 3DEP (formerly NED). Mapzen lists 3DEP starting at zoom 10, so its direct
  contribution to these grids is unverified. [Mapzen attribution](https://github.com/tilezen/joerd/blob/master/docs/attribution.md)
- ETOPO1 bathymetry courtesy of the National Centers for Environmental Information, NESDIS,
  NOAA, U.S. Department of Commerce. U.S. copyright protection does not apply to that NOAA
  material, and NOAA excludes use for navigation. [NOAA ETOPO1 guidance](https://www.ncei.noaa.gov/sites/default/files/2023-01/Frequently%20Asked%20Questions.pdf#page=1)

## How the grids were made

- `us-contiguous-elevation.json` is a 160 × 84 national overview grid sampled at tile zoom 5.
- `florida-elevation.json` is a 128 × 128 Florida detail grid sampled at tile zoom 7.

The generator samples Terrarium pixels on regularly spaced longitude and latitude grids,
clamps elevations to −200 through 4,500 meters, and rounds them to whole meters. It samples
rectangular bounds that can extend beyond the displayed state outlines. The browser uses
bilinear interpolation and visual vertical exaggeration. These grids are for visualization.

## Redistribution status

The AWS registry points to Mapzen's attribution guide for licensing. That guide refers
users to the individual providers' terms. It describes GMTED2010 and 3DEP as public domain
and calls for USGS credit and a description of changes to GMTED2010.
[AWS registry license entry](https://registry.opendata.aws/terrain-tiles/#license) · [Mapzen attribution guide](https://github.com/tilezen/joerd/blob/master/docs/attribution.md#the-fine-print)

**Open before publication.** The checked-in grids identify Mapzen and record generation time, and
the generator uses a tile cache. There is no saved tile version, original access date, or
source raster manifest. Confirm the source mix for the sampled bounds, including any
cross-border inputs, and apply the terms for any additional contributors. Mapzen's SRTM
section cites a copyright assertion for products covered by the original specifications
when distributed outside the U.S. Confirm the applicable SRTM release and its terms before
making the grids or a build containing them publicly available.
[Source provenance guidance](https://github.com/tilezen/joerd/blob/master/docs/data-sources.md#footprints-database) · [Mapzen SRTM notes](https://github.com/tilezen/joerd/blob/master/docs/attribution.md#srtm)
