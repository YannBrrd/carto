import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { createCommuneStore } from './communeStore';
import { parseCommuneInfo } from './communeInfo';

let dir: string;
beforeEach(async () => { dir = path.join(await fs.mkdtemp(path.join(os.tmpdir(), 'carto-communes-')), 'communes'); });
afterEach(async () => { await fs.rm(path.dirname(dir), { recursive: true, force: true }); });

const bbox = { south: 48.92, west: 2.14, north: 48.95, east: 2.21 };
const sartrouville = { id: 'r75022', name: 'Sartrouville', bbox, dataDate: '2026-12-20T16:20:12Z', elements: 1 };
const data = JSON.stringify({ elements: [{ type: 'node', id: 1, lat: 48.93, lon: 2.16 }] });
const store = (now = Date.parse('2026-12-20T17:00:00Z')) => createCommuneStore(dir, () => now);

it('takes the id of an OSM object or of a French commune, nothing that could name another file', async () => {
  const { isCommuneId } = await import('./communeInfo');
  expect(['r75022', 'c78586', 'c2A004'].every(isCommuneId)).toBe(true);
  expect(['c7858', 'c../..', 'x1', 'c78586.json', ''].some(isCommuneId)).toBe(false);
});

describe('commune store', () => {
  it('lists nothing before a first download', async () => {
    expect(await store().list()).toEqual([]);
    expect(await store().read('r75022')).toBeNull();
  });

  it('keeps the data of a commune and lists it with its dates and size', async () => {
    const entry = await store().save(sartrouville, data);
    expect(entry).toMatchObject({ ...sartrouville, savedAt: '2026-12-20T17:00:00.000Z' });
    expect(entry.bytes).toBeGreaterThan(0);
    expect(await store().list()).toEqual([entry]);
    expect(await store().read('r75022')).toBe(data);
  });

  it('replaces the data of a commune downloaded again, and sorts the list by name', async () => {
    await store().save(sartrouville, data);
    await store().save({ ...sartrouville, id: 'r2', name: 'Maisons-Laffitte' }, data);
    await store(Date.parse('2027-01-05T08:00:00Z')).save({ ...sartrouville, dataDate: '2027-01-05T07:00:00Z' }, '{"elements":[]}');
    const list = await store().list();
    expect(list.map(entry => entry.name)).toEqual(['Maisons-Laffitte', 'Sartrouville']);
    expect(list[1]).toMatchObject({ dataDate: '2027-01-05T07:00:00Z', savedAt: '2027-01-05T08:00:00.000Z' });
    expect(await store().read('r75022')).toBe('{"elements":[]}');
  });

  it('keeps every entry of saves started together', async () => {
    const one = store();
    await Promise.all(['r1', 'r2', 'r3'].map(id => one.save({ ...sartrouville, id, name: id }, data)));
    expect((await one.list()).map(entry => entry.id)).toEqual(['r1', 'r2', 'r3']);
  });

  it('removes a commune and its file', async () => {
    await store().save(sartrouville, data);
    await store().remove('r75022');
    expect(await store().list()).toEqual([]);
    expect(await fs.readdir(dir)).toEqual(['index.json']);
  });

  it('refuses an id that is not an OSM object: it names a file', async () => {
    await expect(store().save({ ...sartrouville, id: '../evil' }, data)).rejects.toThrow('id');
    expect(await store().read('../index')).toBeNull();
    await store().remove('../index');
    await expect(fs.readdir(path.dirname(dir))).resolves.toEqual([]);
  });

  it('refuses a commune with a wrong field', () => {
    expect(() => parseCommuneInfo({ ...sartrouville, bbox: { ...bbox, north: 48.9 } })).toThrow('bbox');
    expect(() => parseCommuneInfo({ ...sartrouville, name: '' })).toThrow('name');
    expect(() => parseCommuneInfo({ ...sartrouville, dataDate: 'hier' })).toThrow('dataDate');
    expect(() => parseCommuneInfo(null)).toThrow('format');
    expect(parseCommuneInfo({ ...sartrouville, dataDate: null, extra: 1 })).toEqual({ ...sartrouville, dataDate: null });
  });
});
