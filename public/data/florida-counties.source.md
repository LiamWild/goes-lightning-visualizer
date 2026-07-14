# Florida county boundaries

`florida-counties.geo.json` is a Florida-only extract from the U.S. Census
Bureau TIGERweb `State_County` service, Counties layer (January 1, 2025
vintage). It includes all 67 counties, official GEOIDs, and Census land and
water area fields.

Source service:
https://tigerweb.geo.census.gov/arcgis/rest/services/TIGERweb/State_County/MapServer/3

The checked-in asset is queried with `STATE = '12'`, projected to WGS84, and
lightly simplified for full-screen WebGL rendering.
