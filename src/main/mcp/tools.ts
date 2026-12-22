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

/**
 * Absolute path on a local or mapped drive. A network path (\\server\share) is refused: Windows
 * sends the credentials of the session to the server it names
 */
export const isLocalAbsolutePath = (file: string) => path.isAbsolute(file) && !/^[\\/]{2}/.test(file);

/** The one source of the zones, the KML file read; checked in the window (zoneInput.ts) */
export async function readZoneSource(args: ZoneSourceArgs, readFile: (file: string) => Promise<string>) {
  const sources = [args.polygons, args.kml, args.kmlPath, args.bbox].filter(source => source !== undefined);
  if (sources.length !== 1) throw new Error('Indiquez une seule source : polygons, kml, kmlPath ou bbox.');
  let kml = args.kml;
  if (args.kmlPath !== undefined) {
    if (!isLocalAbsolutePath(args.kmlPath) || !/\.kml$/i.test(args.kmlPath)) {
      throw new Error('kmlPath doit être le chemin absolu d\'un fichier .kml, hors chemin réseau (\\\\serveur).');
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

  const featureFilter = {
    category: z.enum(['building', 'highway', 'natural', 'waterway']).optional()
      .describe('building (bâtiments), highway (routes), natural (eau, bois, prairies, forêts), waterway (cours d\'eau)'),
    kind: z.string().optional()
      .describe('Type : niveau de route (motorway, primary, secondary, tertiary, residential, path, footway, cycleway), type de bâtiment (residential, commercial, industrial, religious...), water, wood, forest, river...'),
    name: z.string().optional().describe('Partie du nom, sans tenir compte des majuscules ni des accents'),
    insideZones: z.boolean().optional().describe('Seulement les éléments dans une zone (par défaut oui)'),
    ids: z.array(z.number().int()).optional().describe('Identifiants donnés par carto_find_features'),
  };

  server.registerTool('carto_find_features', {
    title: 'Trouver des éléments',
    description: 'Liste les éléments recolorables (bâtiments, routes, eau et espaces naturels, cours d\'eau) des données chargées pour la vue actuelle : placez d\'abord la vue sur les zones, au zoom 15 au moins.',
    inputSchema: { ...featureFilter, limit: z.number().int().min(1).max(1000).optional() },
    annotations: { readOnlyHint: true },
  }, args => run(() => deps.invoke('find-features', args))());

  server.registerTool('carto_recolor', {
    title: 'Recolorer des éléments',
    description: 'Donne une couleur à des éléments précis de la carte, comme l\'outil de recoloration de Carto : par leurs ids, ou par catégorie, type ou nom (dans les zones par défaut). La recoloration suit la zone de l\'élément.',
    inputSchema: { color: z.string().min(1).describe('Couleur CSS : #rrggbb, rgb(), hsl() ou nom'), ...featureFilter },
  }, args => run(async () => {
    if (!args.ids && !args.category && !args.kind && !args.name) {
      throw new Error('Indiquez les éléments : ids, category, kind ou name.');
    }
    return deps.invoke('recolor', args);
  })());

  server.registerTool('carto_reset_colors', {
    title: 'Annuler des recolorations',
    description: 'Retire la recoloration des éléments donnés (ids), ou toutes sans ids.',
    inputSchema: { ids: z.array(z.number().int()).optional() },
    annotations: { destructiveHint: true, idempotentHint: true },
  }, args => run(() => deps.invoke('reset-colors', args))());

  server.registerTool('carto_get_style', {
    title: 'Lire le style',
    description: 'Style appliqué à la carte, champ par champ (couleurs, opacités, largeurs, pointillés, polices, étiquettes), avec le style actif et s\'il a des changements non enregistrés.',
    annotations: { readOnlyHint: true },
  }, run(() => deps.invoke('get-style')));

  server.registerTool('carto_set_style', {
    title: 'Modifier le style',
    description: 'Change des champs du style appliqué, comme l\'éditeur de style. patch est un extrait du style de carto_get_style, par exemple {"highway": {"primary": {"color": "#e8a33d"}}, "backgroundColor": "#fafafa"}. Un champ inconnu ou d\'un mauvais type refuse tout le patch. Les changements restent à enregistrer (carto_save_style).',
    inputSchema: { patch: z.record(z.string(), z.unknown()) },
  }, args => run(() => deps.invoke('set-style', args))());

  server.registerTool('carto_save_style', {
    title: 'Enregistrer le style',
    description: 'Enregistre le style appliqué : sous un nouveau nom (name), ou à la place du style actif s\'il n\'est pas intégré.',
    inputSchema: { name: z.string().trim().min(1).max(80).optional() },
  }, args => run(() => deps.invoke('save-style', args))());

  const jsonResource = (uri: URL, value: unknown) => ({
    contents: [{ uri: uri.href, mimeType: 'application/json', text: JSON.stringify(value, null, 2) }],
  });
  server.registerResource('state', 'carto://state', {
    title: 'État de Carto', description: 'Comme carto_get_state', mimeType: 'application/json',
  }, async uri => {
    const [map, app] = await Promise.all([deps.invoke('get-map-state'), deps.invoke('get-app-state')]);
    return jsonResource(uri, { ...(map as object), ...(app as object), outputDir: deps.outputDir() });
  });
  server.registerResource('style', 'carto://style', {
    title: 'Style appliqué', description: 'Comme carto_get_style', mimeType: 'application/json',
  }, async uri => jsonResource(uri, await deps.invoke('get-style')));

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
