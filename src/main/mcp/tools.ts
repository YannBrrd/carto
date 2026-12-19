/**
 * Tools of the Carto MCP server. Live tools act on the open application window through
 * `invoke` (rendererBridge.ts), so the user sees each change; their answers are JSON text
 */

import { promises as fs } from 'fs';
import * as path from 'path';
import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { MCP_EXPORT_FORMATS, McpCommand } from './protocol';

export interface ToolDeps {
  invoke: (name: McpCommand, args?: unknown, timeoutMs?: number) => Promise<unknown>;
  /** Folder the exports are written into */
  outputDir: () => string;
  readFile?: (file: string) => Promise<string>;
}

// The user may have to confirm in the application (replacing zones): leave them time
const CONFIRM_TIMEOUT_MS = 120_000;
const EXPORT_TIMEOUT_MS = 180_000;

const latitude = z.number().min(-90).max(90);
const longitude = z.number().min(-180).max(180);
const bbox = z.object({ south: latitude, west: longitude, north: latitude, east: longitude })
  .describe('Emprise en degrés WGS 84');
const point = z.tuple([latitude, longitude]).describe('[latitude, longitude]');

/** Zones of a tool: polygons, a KML text, a KML file or a bounding box */
export const zoneSourceSchema = {
  polygons: z.array(z.array(point).min(3)).min(1).optional()
    .describe('Contours des zones, chacun en [latitude, longitude], non fermés'),
  kml: z.string().optional().describe('Texte d\'un document KML'),
  kmlPath: z.string().optional().describe('Chemin absolu d\'un fichier .kml'),
  bbox: bbox.optional().describe('Une zone rectangulaire'),
};

type ZoneSourceArgs = { polygons?: [number, number][][]; kml?: string; kmlPath?: string; bbox?: z.infer<typeof bbox> };

/** The one source of the zones, the KML file read; checked in the window (zoneInput.ts) */
export async function readZoneSource(args: ZoneSourceArgs, readFile: (file: string) => Promise<string>) {
  const sources = [args.polygons, args.kml, args.kmlPath, args.bbox].filter(source => source !== undefined);
  if (sources.length !== 1) throw new Error('Indiquez une seule source : polygons, kml, kmlPath ou bbox.');
  let kml = args.kml;
  if (args.kmlPath !== undefined) {
    if (!path.isAbsolute(args.kmlPath) || !/\.kml$/i.test(args.kmlPath)) {
      throw new Error('kmlPath doit être le chemin absolu d\'un fichier .kml.');
    }
    kml = await readFile(args.kmlPath);
  }
  return { polygons: args.polygons, kml, bbox: args.bbox };
}

export const answer = (value: unknown): CallToolResult => ({
  content: [{ type: 'text', text: value === undefined ? 'OK' : JSON.stringify(value, null, 2) }],
});

export const failure = (error: unknown): CallToolResult => ({
  isError: true,
  content: [{ type: 'text', text: error instanceof Error ? error.message : String(error) }],
});

export const run = (action: () => Promise<unknown>) => async (): Promise<CallToolResult> => {
  try {
    return answer(await action());
  } catch (error) {
    return failure(error);
  }
};

export function registerCartoTools(server: McpServer, deps: ToolDeps): void {
  const readFile = deps.readFile ?? ((file: string) => fs.readFile(file, 'utf8'));

  server.registerTool('carto_get_state', {
    title: 'État de Carto',
    description: 'Zones dessinées, vue de la carte, styles disponibles et style actif, options d\'affichage, mode hors ligne et dossier des exports. À appeler d\'abord.',
    annotations: { readOnlyHint: true },
  }, run(async () => {
    const [map, app] = await Promise.all([deps.invoke('get-map-state'), deps.invoke('get-app-state')]);
    return { ...(map as object), ...(app as object), outputDir: deps.outputDir() };
  }));

  server.registerTool('carto_search_address', {
    title: 'Rechercher une adresse',
    description: 'Recherche un lieu ou une adresse avec Nominatim (OpenStreetMap). Ne déplace pas la carte.',
    inputSchema: { query: z.string().min(3), limit: z.number().int().min(1).max(10).optional() },
    annotations: { readOnlyHint: true, openWorldHint: true },
  }, args => run(() => deps.invoke('search-address', args))());

  server.registerTool('carto_set_view', {
    title: 'Déplacer la carte',
    description: 'Centre la carte sur un lieu (place, cherché avec Nominatim), sur une emprise (bbox) ou sur un point (center, zoom). Les données OSM ne se chargent qu\'à partir du zoom 15.',
    inputSchema: {
      place: z.string().min(3).optional(),
      bbox: bbox.optional(),
      center: z.object({ lat: latitude, lon: longitude }).optional(),
      zoom: z.number().min(1).max(19).optional(),
    },
    annotations: { idempotentHint: true, openWorldHint: true },
  }, args => run(async () => {
    if (!args.place && !args.bbox && !args.center && args.zoom === undefined) {
      throw new Error('Indiquez place, bbox, center ou zoom.');
    }
    return deps.invoke('set-view', args);
  })());

  server.registerTool('carto_set_zones', {
    title: 'Définir les zones',
    description: 'Remplace les zones (mode replace, par défaut) ou en ajoute (append). Sources : polygones [latitude, longitude], texte KML, fichier KML (chemin absolu) ou emprise. 5 zones au plus, sans trous. Remplacer des zones existantes demande une confirmation dans Carto.',
    inputSchema: {
      ...zoneSourceSchema,
      mode: z.enum(['replace', 'append']).optional(),
    },
    annotations: { destructiveHint: true },
  }, args => run(async () => deps.invoke('set-zones', {
    ...await readZoneSource(args, readFile), mode: args.mode ?? 'replace',
  }, CONFIRM_TIMEOUT_MS))());

  server.registerTool('carto_clear_zones', {
    title: 'Effacer les zones',
    description: 'Efface toutes les zones et leurs recolorations, après confirmation dans Carto.',
    annotations: { destructiveHint: true, idempotentHint: true },
  }, run(() => deps.invoke('clear-zones', {}, CONFIRM_TIMEOUT_MS)));

  server.registerTool('carto_select_style', {
    title: 'Choisir le style',
    description: 'Applique un style de la liste donnée par carto_get_state (styles[].id).',
    inputSchema: { styleId: z.string().min(1) },
    annotations: { idempotentHint: true },
  }, args => run(() => deps.invoke('select-style', args))());

  server.registerTool('carto_set_option', {
    title: 'Option d\'affichage',
    description: 'Active ou désactive une option : poi (icônes), compass (boussole), houseNumbers (numéros des bâtiments), allStreetNames (forcer tous les noms de rues à l\'export), exteriorVeil (voile gris extérieur), offline (mode hors ligne, avec le fichier OSM déjà ouvert).',
    inputSchema: {
      option: z.enum(['poi', 'compass', 'houseNumbers', 'allStreetNames', 'exteriorVeil', 'offline']),
      value: z.boolean(),
    },
    annotations: { idempotentHint: true },
  }, args => run(() => args.option === 'offline'
    ? deps.invoke('set-offline', { value: args.value })
    : deps.invoke('set-map-option', args))());

  server.registerTool('carto_export', {
    title: 'Exporter la carte',
    description: 'Exporte la carte des zones (SVG, PNG, JPEG, PDF géoréférencé) ou les zones seules (KML), sans boîte de dialogue, dans le dossier des exports (outputDir de carto_get_state). path est relatif à ce dossier ; l\'extension est donnée par le format.',
    inputSchema: {
      format: z.enum(MCP_EXPORT_FORMATS),
      path: z.string().min(1).describe('Chemin relatif, par exemple "lyon/centre"'),
      overwrite: z.boolean().optional().describe('Remplacer un fichier existant'),
      kmlAlongside: z.boolean().optional().describe('Écrire aussi le KML des zones à côté, avec le même nom'),
    },
    annotations: { openWorldHint: true },
  }, args => run(() => deps.invoke('export', { ...args, overwrite: args.overwrite ?? false }, EXPORT_TIMEOUT_MS))());
}
