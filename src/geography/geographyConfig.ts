import type { GeoBoundaryFeature, GeoBoundaryFeatureCollection, StateFeature } from '../types/geo'
import type {
  FixedProjection,
  GeographicCameraPreset,
  GeographyConfig,
  ResolvedGeographyConfig,
  StateId,
} from './types'
import { calculateGeometryBounds, createFittedProjection } from '../utils/geographyGeometry'

export const NATIONAL_BOUNDARY_URL = '/data/us-contiguous-states.geo.json'
export const NATIONAL_TERRAIN_URL = '/data/us-contiguous-elevation.json'
export const FLORIDA_BOUNDARY_URL = '/data/florida.geo.json'
export const FLORIDA_COUNTIES_URL = '/data/florida-counties.geo.json'
export const FLORIDA_TERRAIN_URL = '/data/florida-elevation.json'

export const FLORIDA_PROJECTION: FixedProjection = {
  mode: 'fixed',
  centerLongitude: -83.83315,
  centerLatitude: 27.7611,
  scale: 1.15,
  bounds: {
    minLongitude: -87.634938,
    maxLongitude: -80.031362,
    minLatitude: 24.521304,
    maxLatitude: 31.000888,
  },
}

export const FLORIDA_DEFAULT_CAMERA: GeographicCameraPreset = {
  position: [3.1, 10.2, 8.8],
  target: [0, 0.08, 0],
  fov: 40,
  defaultZoom: 1,
  minimumDistance: 6.2,
  maximumDistance: 17,
  panBounds: {
    x: 3.8,
    yMinimum: -0.12,
    yMaximum: 0.7,
    z: 3.5,
  },
}

const NATIONAL_CAMERA: GeographicCameraPreset = {
  position: [0.2, 8.1, 6.9],
  target: [0, 0, 0],
  fov: 38,
  defaultZoom: 1,
  minimumDistance: 5.8,
  maximumDistance: 18,
  panBounds: {
    x: 5.5,
    yMinimum: -0.15,
    yMaximum: 0.8,
    z: 4.2,
  },
}

const GENERIC_STATE_CAMERA: GeographicCameraPreset = {
  position: [2.4, 9.4, 8.2],
  target: [0, 0.06, 0],
  fov: 40,
  defaultZoom: 1,
  minimumDistance: 5.2,
  maximumDistance: 16,
  panBounds: {
    x: 3.6,
    yMinimum: -0.12,
    yMaximum: 0.7,
    z: 3.2,
  },
}

export const USA_GEOGRAPHY_CONFIG: GeographyConfig = {
  id: 'USA',
  name: 'Contiguous United States',
  level: 'national',
  stateFips: null,
  bounds: {
    minLongitude: -124.85,
    maxLongitude: -66.88,
    minLatitude: 24.39,
    maxLatitude: 49.39,
  },
  projection: {
    mode: 'fixed',
    centerLongitude: -95.865,
    centerLatitude: 37.1,
    scale: 0.205,
    bounds: {
      minLongitude: -124.85,
      maxLongitude: -66.88,
      minLatitude: 24.39,
      maxLatitude: 49.39,
    },
  },
  boundaryAsset: {
    kind: 'geojson',
    url: NATIONAL_BOUNDARY_URL,
    resolution: 'coarse',
  },
  terrainAsset: {
    kind: 'elevation-grid',
    url: NATIONAL_TERRAIN_URL,
    resolution: 'coarse',
    verticalExaggeration: 0.000085,
  },
  countyAsset: null,
  defaultCamera: NATIONAL_CAMERA,
  majorCities: [],
  weatherBufferKm: 80,
}

const STATE_METADATA = [
  ['AL', '01', 'Alabama'], ['AZ', '04', 'Arizona'], ['AR', '05', 'Arkansas'],
  ['CA', '06', 'California'], ['CO', '08', 'Colorado'], ['CT', '09', 'Connecticut'],
  ['DE', '10', 'Delaware'], ['DC', '11', 'District of Columbia'], ['FL', '12', 'Florida'],
  ['GA', '13', 'Georgia'], ['ID', '16', 'Idaho'], ['IL', '17', 'Illinois'],
  ['IN', '18', 'Indiana'], ['IA', '19', 'Iowa'], ['KS', '20', 'Kansas'],
  ['KY', '21', 'Kentucky'], ['LA', '22', 'Louisiana'], ['ME', '23', 'Maine'],
  ['MD', '24', 'Maryland'], ['MA', '25', 'Massachusetts'], ['MI', '26', 'Michigan'],
  ['MN', '27', 'Minnesota'], ['MS', '28', 'Mississippi'], ['MO', '29', 'Missouri'],
  ['MT', '30', 'Montana'], ['NE', '31', 'Nebraska'], ['NV', '32', 'Nevada'],
  ['NH', '33', 'New Hampshire'], ['NJ', '34', 'New Jersey'], ['NM', '35', 'New Mexico'],
  ['NY', '36', 'New York'], ['NC', '37', 'North Carolina'], ['ND', '38', 'North Dakota'],
  ['OH', '39', 'Ohio'], ['OK', '40', 'Oklahoma'], ['OR', '41', 'Oregon'],
  ['PA', '42', 'Pennsylvania'], ['RI', '44', 'Rhode Island'], ['SC', '45', 'South Carolina'],
  ['SD', '46', 'South Dakota'], ['TN', '47', 'Tennessee'], ['TX', '48', 'Texas'],
  ['UT', '49', 'Utah'], ['VT', '50', 'Vermont'], ['VA', '51', 'Virginia'],
  ['WA', '53', 'Washington'], ['WV', '54', 'West Virginia'], ['WI', '55', 'Wisconsin'],
  ['WY', '56', 'Wyoming'],
] as const

function createGenericStateConfig(
  [id, fips, name]: typeof STATE_METADATA[number],
): GeographyConfig {
  return {
    id,
    name,
    level: 'state',
    stateFips: fips,
    bounds: null,
    projection: {
      mode: 'fit-boundary',
      targetSpan: 8.1,
      padding: 0.055,
    },
    boundaryAsset: {
      kind: 'national-feature',
      url: NATIONAL_BOUNDARY_URL,
      stateId: id,
      resolution: 'coarse',
    },
    terrainAsset: {
      kind: 'elevation-grid',
      url: NATIONAL_TERRAIN_URL,
      resolution: 'coarse',
      verticalExaggeration: 0.0001,
    },
    countyAsset: null,
    defaultCamera: GENERIC_STATE_CAMERA,
    majorCities: [],
    weatherBufferKm: 45,
  }
}

const genericStateConfigs = Object.fromEntries(
  STATE_METADATA.map((metadata) => [metadata[0], createGenericStateConfig(metadata)]),
) as Record<StateId, GeographyConfig>

export const FLORIDA_GEOGRAPHY_CONFIG: GeographyConfig = {
  ...genericStateConfigs.FL,
  bounds: FLORIDA_PROJECTION.bounds,
  projection: FLORIDA_PROJECTION,
  boundaryAsset: {
    kind: 'geojson',
    url: FLORIDA_BOUNDARY_URL,
    resolution: 'detailed',
  },
  terrainAsset: {
    kind: 'elevation-grid',
    url: FLORIDA_TERRAIN_URL,
    resolution: 'detailed',
    verticalExaggeration: 0.00038,
  },
  countyAsset: {
    kind: 'geojson',
    url: FLORIDA_COUNTIES_URL,
  },
  defaultCamera: FLORIDA_DEFAULT_CAMERA,
  majorCities: [
    { name: 'Miami', position: [-80.1918, 25.7617] },
    { name: 'Orlando', position: [-81.3792, 28.5383] },
    { name: 'Tampa', position: [-82.4572, 27.9506] },
    { name: 'Jacksonville', position: [-81.6557, 30.3322] },
    { name: 'Tallahassee', position: [-84.2807, 30.4383] },
  ],
}

export const STATE_GEOGRAPHY_CONFIGS: Readonly<Record<StateId, GeographyConfig>> = {
  ...genericStateConfigs,
  FL: FLORIDA_GEOGRAPHY_CONFIG,
}

export const CONTIGUOUS_STATE_IDS = STATE_METADATA.map(([id]) => id)

export function getStateGeographyConfig(stateId: StateId) {
  return STATE_GEOGRAPHY_CONFIGS[stateId.toUpperCase()] ?? null
}

export function findStateFeature(
  collection: GeoBoundaryFeatureCollection<StateFeature>,
  stateId: StateId,
) {
  const normalizedId = stateId.toUpperCase()
  return collection.features.find((feature) => feature.properties.STUSAB === normalizedId) ?? null
}

export function stateFeatureCollection(feature: GeoBoundaryFeature): GeoBoundaryFeatureCollection {
  return {
    type: 'FeatureCollection',
    name: typeof feature.properties === 'object' && feature.properties !== null
      && 'NAME' in feature.properties
      ? String(feature.properties.NAME)
      : 'Selected state',
    source: 'U.S. Census Bureau 2024 TIGERweb generalized cartographic boundaries',
    features: [feature],
  }
}

/**
 * Builds the reusable detail-view configuration directly from a national state feature.
 * Florida automatically receives its detailed boundary, county, terrain, camera, and label overrides;
 * all other contiguous states use a geometry-fitted projection and the coarse national terrain crop.
 */
export function deriveStateDetailConfig(feature: StateFeature): ResolvedGeographyConfig {
  const config = getStateGeographyConfig(feature.properties.STUSAB)
  if (!config) throw new Error(`Unsupported contiguous state: ${feature.properties.STUSAB}`)
  return resolveGeographyConfig(config, stateFeatureCollection(feature))
}

export function resolveGeographyConfig(
  config: GeographyConfig,
  boundary: GeoBoundaryFeatureCollection,
): ResolvedGeographyConfig {
  const bounds = config.bounds ?? calculateGeometryBounds(boundary)
  const projection = config.projection.mode === 'fixed'
    ? config.projection
    : {
        mode: 'fixed' as const,
        ...createFittedProjection(
          bounds,
          config.projection.targetSpan,
          config.projection.padding,
        ),
      }

  return {
    ...config,
    bounds,
    projection,
  }
}
