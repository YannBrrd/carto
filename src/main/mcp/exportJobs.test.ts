// @vitest-environment node
import { describe, it, expect, vi } from 'vitest';
import * as path from 'path';
import { createExportJobs, describeJob, ExportRow } from './exportJobs';
import type { HiddenJobSink } from '../hiddenJobs';

const row = (file: string, status: ExportRow['status'], outputs: string[] = []): ExportRow =>
  ({ file, status, message: '', outputs, sizesKB: outputs.map(() => 10), durationMs: 1000 });

function setup() {
  const sinks: HiddenJobSink[] = [];
  const cancels: ReturnType<typeof vi.fn>[] = [];
  const payloads: unknown[] = [];
  let time = 1000;
  const jobs = createExportJobs((payload, sink) => {
    payloads.push(payload);
    sinks.push(sink);
    const cancel = vi.fn(() => sink.done(2));
    cancels.push(cancel);
    return { cancel };
  }, () => time);
  return { jobs, sinks, cancels, payloads, tick: (ms: number) => { time += ms; } };
}

describe('createExportJobs', () => {
  it('runs a job and follows its progress, rows and log', () => {
    const { jobs, sinks, payloads } = setup();
    const job = jobs.start('batch', { input: '/in' }, '/out');
    expect(payloads).toEqual([{ input: '/in' }]);
    expect(job).toMatchObject({ id: 'export-1', status: 'running', done: 0 });

    sinks[0].progress({ index: 0, total: 2, file: 'a.kml' });
    expect(jobs.get(job.id)).toMatchObject({ total: 2, current: 'a.kml' });
    sinks[0].progress({ index: 1, total: 2, file: 'a.kml', row: row('a.kml', 'ok', ['a.pdf']) });
    sinks[0].progress({ index: 2, total: 2, file: 'b.kml', row: { file: 'b.kml' } });
    sinks[0].log('Terminé', false);
    sinks[0].done(1);

    expect(jobs.get()).toMatchObject({ status: 'done', exitCode: 1, done: 2, rows: [{ file: 'a.kml' }], log: ['Terminé'] });
    expect(jobs.get()?.current).toBeUndefined();
  });

  it('runs one job at a time', () => {
    const { jobs, sinks } = setup();
    jobs.start('batch', {}, '/out');
    expect(() => jobs.start('territory', {}, '/out')).toThrow(/déjà en cours \(export-1\)/);
    sinks[0].done(2);
    expect(jobs.get('export-1')?.status).toBe('failed');
    expect(jobs.start('territory', {}, '/out').id).toBe('export-2');
  });

  it('cancels a running job', () => {
    const { jobs, cancels } = setup();
    const job = jobs.start('batch', {}, '/out');
    expect(jobs.cancel(job.id).status).toBe('cancelled');
    jobs.cancel(job.id);
    expect(cancels[0]).toHaveBeenCalledOnce();
    expect(() => jobs.cancel('export-9')).toThrow(/inconnu/);
  });

  it('waits for the end of a job, or gives it as it is after the timeout', async () => {
    const { jobs, sinks } = setup();
    const job = jobs.start('territory', {}, '/out');
    expect((await jobs.wait(job.id, 5)).status).toBe('running');
    setTimeout(() => sinks[0].done(0), 5);
    expect((await jobs.wait(job.id, 10_000)).status).toBe('done');
  });
});

describe('describeJob', () => {
  it('gives the rows of a territory with absolute outputs', () => {
    const { jobs, sinks, tick } = setup();
    const job = jobs.start('territory', {}, '/out');
    sinks[0].progress({ index: 1, total: 1, file: 'lyon/centre.kml', row: row('lyon/centre.kml', 'ok', ['lyon/centre.pdf']) });
    tick(2500);
    sinks[0].done(0);
    const described = describeJob(job);
    expect(described).toMatchObject({ jobId: 'export-1', status: 'done', counts: { ok: 1, error: 0 }, durationS: 2.5 });
    expect(described.rows[0].outputs).toEqual([path.join(path.resolve('/out'), 'lyon', 'centre.pdf')]);
    expect(described).not.toHaveProperty('report');
  });

  it('rounds the sizes and the zoom', () => {
    const { jobs, sinks } = setup();
    const job = jobs.start('territory', {}, '/out');
    sinks[0].progress({ index: 1, total: 1, row: { ...row('a.kml', 'ok', ['a.pdf']), sizesKB: [570.615], zoom: 18.4498 } });
    expect(describeJob(job).rows[0]).toMatchObject({ sizesKB: [571], zoom: 18.45 });
  });

  it('gives only the problems of a batch, a limited number, and its report', () => {
    const { jobs, sinks } = setup();
    const job = jobs.start('batch', {}, '/out');
    sinks[0].progress({ index: 1, total: 4, row: row('a.kml', 'ok') });
    sinks[0].progress({ index: 2, total: 4, row: row('b.kml', 'rejected') });
    sinks[0].progress({ index: 3, total: 4, row: row('c.kml', 'error') });
    sinks[0].progress({ index: 4, total: 4, row: row('d.kml', 'warning') });
    const described = describeJob(job, 2);
    expect(described.rows.map(r => r.file)).toEqual(['b.kml', 'c.kml']);
    expect(described.moreRows).toBe(1);
    expect(described.report).toBe(path.join(path.resolve('/out'), 'rapport.csv'));
    expect(described.counts).toMatchObject({ ok: 1, rejected: 1, error: 1, warning: 1 });
  });
});
