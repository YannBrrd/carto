/**
 * Exports of AI clients run without the window of the user (carto_render_territory,
 * carto_batch_export), in hidden windows (hiddenJobs.ts). One at a time: a batch downloads
 * from Overpass, two would only slow each other down. The client follows a job by its id.
 */

import * as path from 'path';
import type { HiddenJobRun, HiddenJobSink } from '../hiddenJobs';

export type ExportJobKind = 'territory' | 'batch';
export type ExportJobStatus = 'running' | 'done' | 'failed' | 'cancelled';
export type RowStatus = 'ok' | 'warning' | 'skipped' | 'rejected' | 'error';

/** Result of one territory, as the batch gives it (BatchRow), paths relative to the output root */
export interface ExportRow {
  file: string;
  status: RowStatus;
  reason?: string;
  message: string;
  zones?: number;
  page?: string;
  orientation?: string;
  zoom?: number;
  source?: string;
  outputs: string[];
  sizesKB: number[];
  durationMs: number;
}

export interface ExportJob {
  id: string;
  kind: ExportJobKind;
  status: ExportJobStatus;
  /** Folder the outputs are written into */
  outputRoot: string;
  startedAt: number;
  finishedAt?: number;
  exitCode?: number;
  /** Territories done, and in all */
  done: number;
  total: number;
  current?: string;
  rows: ExportRow[];
  /** Last lines of its log */
  log: string[];
}

const LOG_LINES = 20;
const STATUSES: RowStatus[] = ['ok', 'warning', 'skipped', 'rejected', 'error'];

function readRow(value: unknown): ExportRow | null {
  if (typeof value !== 'object' || value === null) return null;
  const row = value as Partial<ExportRow>;
  if (typeof row.file !== 'string' || !STATUSES.includes(row.status as RowStatus)) return null;
  return {
    ...row,
    file: row.file,
    status: row.status as RowStatus,
    message: typeof row.message === 'string' ? row.message : '',
    outputs: Array.isArray(row.outputs) ? row.outputs.filter((output): output is string => typeof output === 'string') : [],
    sizesKB: Array.isArray(row.sizesKB) ? row.sizesKB.filter((size): size is number => typeof size === 'number') : [],
    durationMs: typeof row.durationMs === 'number' ? row.durationMs : 0,
  };
}

export interface ExportJobs {
  /** Starts a job, or throws when one is running */
  start(kind: ExportJobKind, job: unknown, outputRoot: string): ExportJob;
  get(id?: string): ExportJob | undefined;
  cancel(id: string): ExportJob;
  /** The job once finished, or as it is after `timeoutMs` */
  wait(id: string, timeoutMs: number): Promise<ExportJob>;
}

export function createExportJobs(
  run: (job: unknown, sink: HiddenJobSink) => HiddenJobRun,
  now: () => number = Date.now,
): ExportJobs {
  const jobs = new Map<string, { job: ExportJob; run: HiddenJobRun; finished: Promise<void> }>();
  let last: string | undefined;
  let count = 0;

  const find = (id?: string) => {
    const entry = jobs.get(id ?? last ?? '');
    if (!entry) throw new Error(id ? `Export inconnu : ${id}.` : 'Aucun export lancé.');
    return entry;
  };

  return {
    start(kind, payload, outputRoot) {
      const busy = [...jobs.values()].find(entry => entry.job.status === 'running');
      if (busy) throw new Error(`Un export est déjà en cours (${busy.job.id}) : attendez sa fin ou annulez-le.`);

      const job: ExportJob = {
        id: `export-${++count}`, kind, status: 'running', outputRoot: path.resolve(outputRoot),
        startedAt: now(), done: 0, total: 0, rows: [], log: [],
      };
      let settle!: () => void;
      const finished = new Promise<void>(resolve => { settle = resolve; });
      const sink: HiddenJobSink = {
        log: line => { job.log = [...job.log, line].slice(-LOG_LINES); },
        progress: value => {
          const progress = value as { index?: unknown; total?: unknown; file?: unknown; row?: unknown };
          if (typeof progress?.total === 'number') job.total = progress.total;
          if (typeof progress?.index === 'number') job.done = progress.index;
          const row = readRow(progress?.row);
          if (row) {
            job.rows.push(row);
            job.current = undefined;
          } else if (typeof progress?.file === 'string') {
            job.current = progress.file;
          }
        },
        done: code => {
          if (job.status === 'running') job.status = code === 2 ? 'failed' : 'done';
          job.exitCode = code;
          job.finishedAt = now();
          job.current = undefined;
          settle();
        },
      };
      jobs.set(job.id, { job, run: run(payload, sink), finished });
      last = job.id;
      return job;
    },

    get: id => (id || last ? jobs.get(id ?? last!)?.job : undefined),

    cancel(id) {
      const entry = find(id);
      if (entry.job.status === 'running') {
        entry.job.status = 'cancelled';
        entry.run.cancel();
      }
      return entry.job;
    },

    async wait(id, timeoutMs) {
      const entry = find(id);
      let timer: NodeJS.Timeout | undefined;
      await Promise.race([entry.finished, new Promise<void>(resolve => { timer = setTimeout(resolve, timeoutMs); })]);
      clearTimeout(timer);
      return entry.job;
    },
  };
}

const COUNTED: RowStatus[] = ['ok', 'warning', 'skipped', 'rejected', 'error'];

/**
 * A job as the client reads it: counts, the rows of a single territory or the problems of a
 * batch (its full report is rapport.csv), with absolute output paths
 */
export function describeJob(job: ExportJob, maxRows = 50) {
  const absolute = (row: ExportRow) => ({
    ...row,
    outputs: row.outputs.map(output => path.join(job.outputRoot, ...output.split('/'))),
    sizesKB: row.sizesKB.map(size => Math.round(size)),
    ...(row.zoom !== undefined ? { zoom: Math.round(row.zoom * 100) / 100 } : {}),
  });
  const counts = Object.fromEntries(COUNTED.map(status => [status, job.rows.filter(row => row.status === status).length]));
  const shown = job.kind === 'territory' ? job.rows : job.rows.filter(row => row.status !== 'ok' && row.status !== 'skipped');
  return {
    jobId: job.id,
    kind: job.kind,
    status: job.status,
    progress: { done: job.done, total: job.total, ...(job.current ? { current: job.current } : {}) },
    counts,
    outputDir: job.outputRoot,
    ...(job.kind === 'batch' ? { report: path.join(job.outputRoot, 'rapport.csv') } : {}),
    rows: shown.slice(0, maxRows).map(absolute),
    ...(shown.length > maxRows ? { moreRows: shown.length - maxRows } : {}),
    durationS: Math.round(((job.finishedAt ?? Date.now()) - job.startedAt) / 100) / 10,
    ...(job.status !== 'running' ? { log: job.log.slice(-5) } : {}),
  };
}
