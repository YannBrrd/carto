import { FeatureStyle, RenderStyle, StylePreset } from '../types';
import { DEFAULT_FONT_FAMILY } from '../constants/fonts';

const GOOGLE_RAILS: FeatureStyle = {
  color: '#f6f4f4', opacity: 1, strokeColor: '#c2c6ca', widthScale: 1.5, lineStyle: 'solid', casingLineStyle: 'solid',
};

// Colors measured on Google Maps (Plan layer, light mode) in October 2026, at zoom 16
// when they change with zoom
export const MAPS_STYLE: RenderStyle = {
  // Zone styling
  backgroundColor: '#f6f4f4',  // Light gray land
  interiorColor: '#ffffff',
  exteriorGrayscale: true,
  borderColor: '#dadce0',
  borderWidth: 1,
  strokeOpacity: 0.8,
  fillOpacity: 0,  // No interior tint: the export keeps the preset colors

  // Highway styles - blue-gray arterials, light local streets. Width scales give the
  // Google Maps hierarchy: arterials and motorway carriageways about 2.7 times as wide
  // as residential streets, casing included
  highway: {
    motorway: { color: '#8aa4be', opacity: 1, strokeColor: '#6f90b1', widthScale: 1.5 },
    primary: { color: '#8aa4be', opacity: 1, strokeColor: '#6f90b1', widthScale: 1.75 },
    secondary: { color: '#8aa4be', opacity: 1, strokeColor: '#6f90b1', widthScale: 2.25 },
    tertiary: { color: '#d7e0e5', opacity: 1, strokeColor: '#bcc7cf', widthScale: 1.75 },
    residential: { color: '#d7e0e5', opacity: 1, strokeColor: '#bcc7cf' },
    path: { color: '#d4dce9', opacity: 1, lineStyle: 'dash' },
    footway: { color: '#d4dce9', opacity: 1, lineStyle: 'dot' },
    // Dedicated cycleways: thin solid green line without visible casing
    cycleway: { color: '#7fccaf', opacity: 1, strokeColor: '#7fccaf', widthScale: 0.5 },
  },

  // Underground: roads in tunnels take the light local street colors (width kept),
  // culverted and covered waterways are hidden
  highwayTunnel: { color: '#d7e0e5', strokeColor: '#bcc7cf' },
  waterwayTunnel: { lineStyle: 'none' },

  // Railways - two thin gray rails over the ground color, elevated metro included;
  // underground railways (metro, RER tunnels) hidden
  railway: {
    rail: GOOGLE_RAILS,
    lightRail: GOOGLE_RAILS,
    tram: GOOGLE_RAILS,
    subway: GOOGLE_RAILS,
    tunnel: { ...GOOGLE_RAILS, lineStyle: 'none' },
  },

  // Building styles - one blue-gray for every building
  building: {
    residential: { color: '#e7e8eb', opacity: 1, strokeColor: '#d5d8e5' },
    commercial: { color: '#e7e8eb', opacity: 1, strokeColor: '#d5d8e5' },
    industrial: { color: '#e7e8eb', opacity: 1, strokeColor: '#d5d8e5' },
    religious: { color: '#e7e8eb', opacity: 1, strokeColor: '#d5d8e5' },
    construction: { color: '#e7e8eb', opacity: 0.6, strokeColor: '#d5d8e5' },
    default: { color: '#e7e8eb', opacity: 1, strokeColor: '#d5d8e5' },
  },
  buildingStrokeEnabled: true,
  buildingShadows: false,  // Flat buildings

  // Landuse styles
  landuse: {
    residential: { color: '#fcf8ef', opacity: 1 },      // Cream city blocks (zoom 17+)
    commercial: { color: '#f7efdc', opacity: 1 },       // Shopping areas
    industrial: { color: '#f6f4f4', opacity: 1 },       // Not tinted: same as land
    farmland: { color: '#e9f2dc', opacity: 0.6 },       // Not measured
    forest: { color: '#c2f0d4', opacity: 1 },
  },

  // Natural feature styles - parks and woods share the same green
  natural: {
    water: { color: '#90d9ed', opacity: 1 },
    wood: { color: '#c2f0d4', opacity: 1 },
    grassland: { color: '#c2f0d4', opacity: 1 },
    beach: { color: '#f5ebb8', opacity: 1 },            // Not measured
  },

  // Waterway styles
  waterway: {
    river: { color: '#90d9ed', opacity: 1 },
    stream: { color: '#90d9ed', opacity: 1 },
    canal: { color: '#90d9ed', opacity: 1 },
    default: { color: '#90d9ed', opacity: 1 },
  },

  // Label colors (house numbers keep their default: Google shows none)
  labels: {
    roadColor: '#4b5d6f',
    areaColor: '#12875f',
    waterColor: '#218da0',
    forestColor: '#12875f',
    haloColor: '#ffffff',
  },

  // Font settings
  fontSize: {
    roads: 1,
    areas: 1,
    fontFamily: DEFAULT_FONT_FAMILY,
    fontBold: false,
  },
};

// Colors of OpenStreetMap Carto, the style of openstreetmap.org (road-colors-generated.mss,
// roads.mss, landcover.mss, buildings.mss, water.mss), read in December 2026
export const OSM_CARTO_STYLE: RenderStyle = {
  // Zone styling
  backgroundColor: '#f2efe9',  // @land-color
  interiorColor: '#ffffff',
  exteriorGrayscale: true,
  borderColor: '#b3b3b3',
  borderWidth: 1,
  strokeOpacity: 0.8,
  fillOpacity: 0,  // No interior tint: the export keeps the preset colors

  // Highway styles: fill and casing of each road class
  highway: {
    motorway: { color: '#e892a2', opacity: 1, strokeColor: '#dc2a67' },
    primary: { color: '#fcd6a4', opacity: 1, strokeColor: '#a06b00' },
    secondary: { color: '#f7fabf', opacity: 1, strokeColor: '#707d05' },
    tertiary: { color: '#ffffff', opacity: 1, strokeColor: '#8f8f8f' },
    residential: { color: '#ffffff', opacity: 1, strokeColor: '#bbbbbb' },
    path: { color: '#fa8072', opacity: 1, lineStyle: 'dash' },      // Salmon, as footways
    footway: { color: '#fa8072', opacity: 1, lineStyle: 'dot' },
    cycleway: { color: '#0000ff', opacity: 1, lineStyle: 'dash' },
  },

  // Building styles: one fill, places of worship a shade darker (@building-major-fill);
  // outlines are the fill darkened by 15 %
  building: {
    residential: { color: '#d9d0c9', opacity: 1, strokeColor: '#b9a99c' },
    commercial: { color: '#d9d0c9', opacity: 1, strokeColor: '#b9a99c' },
    industrial: { color: '#d9d0c9', opacity: 1, strokeColor: '#b9a99c' },
    religious: { color: '#c4b6ab', opacity: 1, strokeColor: '#a48f7e' },
    construction: { color: '#d9d0c9', opacity: 0.6, strokeColor: '#b9a99c' },
    default: { color: '#d9d0c9', opacity: 1, strokeColor: '#b9a99c' },
  },
  buildingStrokeEnabled: true,

  // Landuse styles
  landuse: {
    residential: { color: '#e0dfdf', opacity: 1 },
    commercial: { color: '#f2dad9', opacity: 1 },
    industrial: { color: '#ebdbe8', opacity: 1 },
    farmland: { color: '#eef0d5', opacity: 1 },
    forest: { color: '#add19e', opacity: 1 },
  },

  // Natural feature styles, without outlines; parks and grass share the park green
  natural: {
    water: { color: '#aad3df', opacity: 1 },
    wood: { color: '#add19e', opacity: 1 },
    grassland: { color: '#c8facc', opacity: 1 },
    beach: { color: '#fff1ba', opacity: 1 },
  },

  // Waterway styles
  waterway: {
    river: { color: '#aad3df', opacity: 1 },
    stream: { color: '#aad3df', opacity: 1 },
    canal: { color: '#aad3df', opacity: 1 },
    default: { color: '#aad3df', opacity: 1 },
  },

  // Label colors: black road names, @water-text, @forest-text
  labels: {
    roadColor: '#000000',
    areaColor: '#46673b',
    waterColor: '#4d80b3',
    forestColor: '#46673b',
    haloColor: '#ffffff',
  },

  // Font settings
  fontSize: {
    roads: 1,
    areas: 1,
    fontFamily: DEFAULT_FONT_FAMILY,
    fontBold: false,
  },
};

export const DEFAULT_PRESETS: StylePreset[] = [
  {
    id: 'maps',
    name: 'Maps',
    isBuiltIn: true,
    style: MAPS_STYLE,
  },
  {
    id: 'osm-carto',
    name: 'OpenStreetMap',
    isBuiltIn: true,
    style: OSM_CARTO_STYLE,
  },
];

export function getDefaultPresets(): StylePreset[] {
  return DEFAULT_PRESETS.map(preset => ({ ...preset, style: { ...preset.style } }));
}
