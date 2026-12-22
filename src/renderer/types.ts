import type { MenuAction, MenuState } from '../main/menuActions';
import type { CliBatchApi } from './batch/cliBatch';
import type { McpExportFormat } from '../main/mcp/protocol';
// Railway types with a style of their own; 'tunnel' styles every underground railway
export type RailwayKey = 'rail' | 'lightRail' | 'tram' | 'subway' | 'tunnel';

// Maperitive line styles; 'none' hides the line
export type LineStyle = 'solid' | 'dot' | 'dash' | 'dashlong' | 'dashdot' | 'dashdotdot' | 'none';

export interface FeatureStyle {
  color: string;
  opacity: number;
  strokeColor?: string;  // Optional outline color (building border, road casing); derived from color when unset
  widthScale?: number;   // Roads only: multiplies the default road width; the casing border keeps its thickness
  lineStyle?: LineStyle; // Roads and railways: dash pattern of the line (and of its casing by default); solid when unset
  casingLineStyle?: LineStyle; // Roads and railways: dash pattern of the casing alone (Maperitive border-style)
  casingOpacity?: number;      // Roads and railways: opacity of the casing alone (Maperitive border-opacity); opacity when unset
}

// What changes for ways underground (roads in tunnels, culverts): only the values set;
// the opacity applies to the line and its casing
export type TunnelStyle = Partial<Pick<FeatureStyle, 'color' | 'strokeColor' | 'opacity' | 'lineStyle' | 'casingLineStyle'>>;

// Label colors; any color left unset falls back to DEFAULT_LABEL_STYLE
export interface LabelStyle {
  roadColor: string;
  areaColor: string;         // Parks, grassland and other named areas
  waterColor: string;
  forestColor: string;
  houseNumberColor: string;
  haloColor: string;         // Outline drawn behind every label for legibility
}

export interface RenderStyle {
  // Zone styling
  backgroundColor: string;  // Background color for SVG export
  interiorColor: string;
  exteriorGrayscale: boolean;
  borderColor: string;
  borderWidth: number;
  strokeOpacity: number;
  fillOpacity: number;

  // Highway styles by type
  highway: {
    motorway: FeatureStyle;
    primary: FeatureStyle;
    secondary: FeatureStyle;
    tertiary: FeatureStyle;
    residential: FeatureStyle;
    path: FeatureStyle;
    footway: FeatureStyle;     // Footways, pedestrian streets and steps
    cycleway: FeatureStyle;
  };

  // Roads in tunnels and underground waterways: changes to their usual style; drawn as usual when unset
  highwayTunnel?: TunnelStyle;
  waterwayTunnel?: TunnelStyle;

  // Railways by type: color is the ties line, strokeColor the rail base (casing);
  // historical look when unset
  railway?: Record<RailwayKey, FeatureStyle>;

  // Building styles by type
  building: {
    residential: FeatureStyle;
    commercial: FeatureStyle;
    industrial: FeatureStyle;
    religious: FeatureStyle;
    construction: FeatureStyle;
    default: FeatureStyle;
  };
  buildingStrokeEnabled: boolean;  // Toggle building borders on/off
  buildingShadows?: boolean;       // Drop shadows under buildings in the SVG export (default: on)

  // Landuse styles by type
  landuse: {
    residential: FeatureStyle;
    commercial: FeatureStyle;
    industrial: FeatureStyle;
    farmland: FeatureStyle;
    forest: FeatureStyle;
  };

  // Natural feature styles by type
  natural: {
    water: FeatureStyle;
    wood: FeatureStyle;
    grassland: FeatureStyle;
    beach: FeatureStyle;
  };

  // Waterway styles by type
  waterway: {
    river: FeatureStyle;
    stream: FeatureStyle;
    canal: FeatureStyle;
    default: FeatureStyle;
  };

  // Font settings
  fontSize: {
    roads: number;      // Road names size multiplier (1 = default)
    areas: number;      // Park, forest, water names size multiplier
    fontFamily: string; // Font family for labels
    fontBold: boolean;  // Whether labels should be bold
  };

  labels?: Partial<LabelStyle>;
}

export interface Zone {
  id: string;  // Unique identifier for multi-zone support
  type: 'Polygon' | 'Circle' | 'Rectangle';
  coordinates: number[][];
  bounds?: any;
}

// Multi-zone state container
export interface MultiZoneState {
  zones: Zone[];                 // Array of 0-5 zones
  activeZoneId: string | null;   // Currently selected zone for editing
  contextBounds: any | null;     // User-adjustable context rectangle (L.LatLngBounds)
  contextBoundsLocked: boolean;  // If true, context doesn't auto-adjust
}

// Context rectangle handle positions for resize
export type ContextHandlePosition = 'nw' | 'n' | 'ne' | 'w' | 'e' | 'sw' | 's' | 'se';

export interface ExportOptions {
  forceAllLabels: boolean;  // Show all street names even if they don't fit
  borderColor: string;      // Border color for export (default: black)
  exteriorOverlay: boolean; // Show gray overlay outside selected zone
  exteriorOverlayOpacity: number; // Opacity of exterior overlay (0-1)
  showPOI: boolean;         // Show POI icons on map and in export
  showCompass: boolean;     // Show north compass indicator
  showHouseNumbers?: boolean; // Write house numbers in the export (default: true)
  maxExportSizeKB?: number; // Maximum export size in KB for PNG/PDF (optional)
}

export interface StylePreset {
  id: string;
  name: string;
  isBuiltIn: boolean;
  style: RenderStyle;
}

// ============================================
// Color Override Types (Individual Element Editing)
// ============================================

// Element type categories for filtering
export type ElementCategory = 'building' | 'highway' | 'natural' | 'waterway';

// Single color override for an OSM way
export interface ColorOverride {
  wayId: number;
  color: string;
  category: ElementCategory;
  zoneId?: string; // Zone where this override was applied (for cleanup on zone deletion)
}

// Element to recolor, with the zone that contains it
export interface RecolorTarget {
  id: number;
  category: ElementCategory;
  zoneId?: string | null;
}

// Map of wayId -> ColorOverride for fast lookup
export interface ColorOverridesState {
  overrides: Record<number, ColorOverride>;
}

// Color edit mode state
export interface ColorEditMode {
  active: boolean;
  selectedColor: string;
  selectedCategory: ElementCategory | null;
  selectionMode: 'click' | 'polygon';
}

// ============================================
// Offline Mode Types
// ============================================

export interface OSMBounds {
  minlat: number;
  minlon: number;
  maxlat: number;
  maxlon: number;
}

export interface OfflineModeState {
  enabled: boolean;
  filePath: string | null;
  fileName: string | null;
  dataBounds: OSMBounds | null;
}

// Update info types
export interface UpdateInfo {
  version: string;
  releaseDate?: string;
  // Plain text, one line per paragraph or list item (releaseNotesText)
  releaseNotes?: string;
}

export interface UpdateProgress {
  percent: number;
  transferred: number;
  total: number;
}

declare global {
  interface Window {
    electronAPI: {
      saveSvg: (svgContent: string, filename: string) => Promise<{
        success: boolean;
        path?: string;
        error?: string;
      }>;
      saveKml: (kmlContent: string, filename: string) => Promise<{
        success: boolean;
        path?: string;
        error?: string;
      }>;
      /** The zones as KML beside the exported map (same name), replacing an existing file only on confirmation */
      saveKmlBeside: (kmlContent: string, mapPath: string) => Promise<{
        success: boolean;
        path?: string;
        cancelled?: boolean;
        error?: string;
      }>;
      savePng: (pngDataUrl: string, filename: string) => Promise<{
        success: boolean;
        path?: string;
        error?: string;
      }>;
      savePdfBuffer: (buffer: ArrayBuffer, filename: string) => Promise<{
        success: boolean;
        path?: string;
        error?: string;
      }>;
      saveJpeg: (jpegDataUrl: string, filename: string) => Promise<{
        success: boolean;
        path?: string;
        error?: string;
      }>;
      openFile: (filePath: string) => Promise<{
        success: boolean;
        error?: string;
      }>;
      openOsmFile: () => Promise<{
        success: boolean;
        content?: string;
        filePath?: string;
        fileName?: string;
        error?: string;
      }>;
      readOsmFile: (filePath: string) => Promise<{
        success: boolean;
        content?: string;
        filePath?: string;
        fileName?: string;
        error?: string;
      }>;
      openKmlFile: () => Promise<{
        success: boolean;
        content?: string;
        filePath?: string;
        fileName?: string;
        error?: string;
      }>;
      // Auto-update API
      checkForUpdates: () => Promise<{
        available: boolean;
        version?: string;
        message?: string;
        error?: string;
      }>;
      downloadUpdate: () => Promise<{
        success: boolean;
        /** macOS: the page of the new version opened, nothing downloads here */
        openedInBrowser?: boolean;
        error?: string;
      }>;
      installUpdate: () => void;
      getAppVersion: () => Promise<string>;
      setMenuState: (state: Partial<MenuState>) => void;
      onMenuAction: (callback: (action: MenuAction) => void) => () => void;
      onUpdateAvailable: (callback: (info: UpdateInfo) => void) => () => void;
      onUpdateNotAvailable: (callback: () => void) => () => void;
      onUpdateDownloadProgress: (callback: (progress: UpdateProgress) => void) => () => void;
      onUpdateDownloaded: (callback: (info: { version: string }) => void) => () => void;
      onUpdateError: (callback: (error: string) => void) => () => void;
      // Preferences API
      getPreference: <T = unknown>(key: string) => Promise<T | null>;
      setPreference: (key: string, value: unknown) => Promise<{ success: boolean }>;
      getAllPreferences: () => Promise<Record<string, unknown>>;
      /** Map data of communes kept on disk (`communeStore.ts`) */
      communes: {
        list: () => Promise<import('../main/communeInfo').CommuneEntry[]>;
        save: (info: import('../main/communeInfo').CommuneInfo, json: string) => Promise<import('../main/communeInfo').CommuneEntry>;
        read: (id: string) => Promise<string | null>;
        remove: (id: string) => Promise<void>;
      };
      /** Control by AI clients (MCP): commands of the main process and their results */
      mcp: {
        onCommand: (callback: (message: unknown) => void) => () => void;
        reply: (result: unknown) => void;
        /** The command handlers of the window are registered */
        ready: () => void;
        /** Elements of Fichier › Configuration MCP…, null for another window */
        config: () => Promise<import('../main/mcp/clientConfig').McpConfigView | null>;
        /** Writes an export into the MCP output folder, without a dialog */
        saveOutput: (
          requested: string,
          format: McpExportFormat,
          data: { text: string } | { dataUrl: string } | { bytes: ArrayBuffer },
          overwrite: boolean,
        ) => Promise<{ success: boolean; path?: string; error?: string }>;
      };
      /** Batch export: files of the batch, folder and profile dialogs, command line job */
      batch: CliBatchApi & {
        chooseFolder: (title: string) => Promise<string | null>;
        chooseOsmFile: () => Promise<string | null>;
        loadProfile: () => Promise<string | null>;
        saveProfile: (json: string) => Promise<void>;
        exportProfile: (json: string) => Promise<{ success: boolean; path?: string; error?: string }>;
        openPath: (target: string) => Promise<string>;
      };
    };
  }
}
