/**
 * MCP tools that export without the window of the user, as the batch export does: a page per
 * territory (A4 then A3, zoom 15 at least), the style and settings of the batch profile, in
 * the output folder of the AI clients. They run as jobs (exportJobs.ts) the client follows.
 */

import { promises as fs } from 'fs';
import * as path from 'path';
import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { resolveInside } from '../batchFiles';
import { describeJob, ExportJobs } from './exportJobs';
import { outputRelativePath } from './outputPolicy';
import { isLocalAbsolutePath, readZoneSource, run, zoneSourceSchema } from './tools';

export const BATCH_FORMATS = ['svg', 'png', 'jpeg', 'pdf'] as const;

export interface ExportToolDeps {
  jobs: ExportJobs;
  /** Folder the exports are written into */
  outputDir: () => string;
  /** Last batch profile of the application (JSON), or null for the defaults */
  loadProfile: () => Promise<string | null>;
  readFile?: (file: string) => Promise<string>;
  kindOf?: (file: string) => Promise<'file' | 'directory' | null>;
  /** How long carto_render_territory waits before giving the job to follow */
  waitMs?: number;
}

const formats = z.array(z.enum(BATCH_FORMATS)).min(1).optional()
  .describe('Formats, par défaut ceux du profil de lot');
const dataOptions = {
  styleId: z.string().min(1).optional()
    .describe('Style à utiliser (styles[].id de carto_get_state, tel qu\'enregistré), au lieu de celui du profil de lot'),
  osmPath: z.string().optional().describe('Chemin absolu d\'un extrait OpenStreetMap .osm.pbf à lire au lieu d\'Overpass'),
  refresh: z.boolean().optional().describe('Retélécharger les données au lieu du cache de 30 jours'),
  overwrite: z.boolean().optional().describe('Refaire les fichiers qui existent déjà (sinon ils sont ignorés)'),
};

async function defaultKindOf(file: string) {
  try {
    const stats = await fs.stat(file);
    return stats.isDirectory() ? 'directory' : stats.isFile() ? 'file' : null;
  } catch {
    return null;
  }
}

export function registerExportTools(server: McpServer, deps: ExportToolDeps): void {
  const readFile = deps.readFile ?? ((file: string) => fs.readFile(file, 'utf8'));
  const kindOf = deps.kindOf ?? defaultKindOf;
  const waitMs = deps.waitMs ?? 50_000;

  const osmFile = async (osmPath?: string) => {
    if (osmPath === undefined) return undefined;
    if (!isLocalAbsolutePath(osmPath) || !/\.pbf$/i.test(osmPath) || await kindOf(osmPath) !== 'file') {
      throw new Error('osmPath doit être le chemin absolu d\'un fichier .osm.pbf existant, hors chemin réseau.');
    }
    return osmPath;
  };

  server.registerTool('carto_render_territory', {
    title: 'Exporter un territoire (sans la fenêtre)',
    description: 'Exporte la carte d\'un territoire sans toucher à la fenêtre de Carto, comme l\'export par lot : une page A4 ou A3, zoom 15 au moins, avec les réglages du dernier profil de lot (Fichier › Export par lot) et son style, ou celui de styleId. path est relatif au dossier des exports et nomme les fichiers (un par format). Attend la fin jusqu\'à 50 s ; au-delà, suivez l\'export avec carto_export_status.',
    inputSchema: {
      ...zoneSourceSchema,
      path: z.string().min(1).describe('Chemin relatif sans extension, par exemple "lyon/centre"'),
      formats,
      ...dataOptions,
    },
    annotations: { openWorldHint: true },
  }, args => run(async () => {
    const zones = await readZoneSource(args, readFile);
    const file = outputRelativePath(args.path, 'kml');
    resolveInside(deps.outputDir(), file);
    const job = deps.jobs.start('territory', {
      input: '',
      output: deps.outputDir(),
      profileText: await deps.loadProfile(),
      formats: args.formats,
      overwrite: args.overwrite ?? false,
      refresh: args.refresh ?? false,
      osmFile: await osmFile(args.osmPath),
      styleId: args.styleId,
      territory: { file, zones },
    }, deps.outputDir());
    return describeJob(await deps.jobs.wait(job.id, waitMs));
  })());

  server.registerTool('carto_batch_export', {
    title: 'Export par lot',
    description: 'Exporte chaque KML de territoire d\'un dossier (sous-dossiers compris) dans une arborescence miroir, avec un rapport rapport.csv, sans toucher à la fenêtre de Carto. Page, formats et style du dernier profil de lot, ou le style de styleId. Les fichiers déjà exportés sont ignorés (reprise). Rend la main tout de suite : suivez l\'export avec carto_export_status.',
    inputSchema: {
      input: z.string().min(1).describe('Chemin absolu du dossier des KML'),
      output: z.string().min(1).describe('Dossier relatif au dossier des exports, par exemple "lots/2026"'),
      formats,
      ...dataOptions,
    },
    annotations: { openWorldHint: true },
  }, args => run(async () => {
    if (!isLocalAbsolutePath(args.input) || await kindOf(args.input) !== 'directory') {
      throw new Error('input doit être le chemin absolu d\'un dossier existant, hors chemin réseau.');
    }
    const output = resolveInside(deps.outputDir(), args.output.trim().replace(/\\/g, '/').replace(/\/+$/, ''));
    const job = deps.jobs.start('batch', {
      input: args.input,
      output,
      profileText: await deps.loadProfile(),
      formats: args.formats,
      overwrite: args.overwrite ?? false,
      refresh: args.refresh ?? false,
      osmFile: await osmFile(args.osmPath),
      styleId: args.styleId,
    }, output);
    return describeJob(job);
  })());

  server.registerTool('carto_export_status', {
    title: 'Suivre un export',
    description: 'État d\'un export lancé par carto_render_territory ou carto_batch_export (le dernier sans jobId) : progression, comptes, fichiers produits, problèmes. wait attend la fin jusqu\'à 50 s.',
    inputSchema: {
      jobId: z.string().optional(),
      wait: z.boolean().optional(),
    },
    annotations: { readOnlyHint: true },
  }, args => run(async () => {
    const job = deps.jobs.get(args.jobId);
    if (!job) throw new Error(args.jobId ? `Export inconnu : ${args.jobId}.` : 'Aucun export lancé.');
    return describeJob(args.wait ? await deps.jobs.wait(job.id, waitMs) : job);
  })());

  server.registerTool('carto_export_cancel', {
    title: 'Annuler un export',
    description: 'Arrête un export en cours. Les fichiers déjà écrits restent ; relancer le même lot reprend où il s\'était arrêté.',
    inputSchema: { jobId: z.string().min(1) },
    annotations: { destructiveHint: true, idempotentHint: true },
  }, args => run(async () => describeJob(deps.jobs.cancel(args.jobId)))());
}
