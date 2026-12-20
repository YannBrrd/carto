/**
 * Map data of communes kept on disk, so the editor draws them without Overpass: one gzip
 * file per commune and an index of what was downloaded (userData/communes)
 */

import * as fs from 'fs/promises';
import * as path from 'path';
import { promisify } from 'util';
import * as zlib from 'zlib';
import { CommuneEntry, isCommuneId, parseCommuneInfo } from './communeInfo';

const gzip = promisify(zlib.gzip);
const gunzip = promisify(zlib.gunzip);

export interface CommuneStore {
  list(): Promise<CommuneEntry[]>;
  /** Saves the data of a commune (replacing its previous data) and gives its entry */
  save(info: unknown, json: string): Promise<CommuneEntry>;
  /** The data of a commune as JSON text, null when it is not on disk */
  read(id: string): Promise<string | null>;
  remove(id: string): Promise<void>;
}

export function createCommuneStore(dir: string, now: () => number = Date.now): CommuneStore {
  const indexFile = path.join(dir, 'index.json');
  const dataFile = (id: string) => path.join(dir, `${id}.json.gz`);

  const readIndex = async (): Promise<CommuneEntry[]> => {
    try {
      const entries = JSON.parse(await fs.readFile(indexFile, 'utf8'));
      return Array.isArray(entries) ? entries : [];
    } catch {
      return [];
    }
  };

  // Written through a temporary file: an interrupted write leaves the previous file
  const writeAtomic = async (file: string, content: string | Buffer): Promise<void> => {
    await fs.mkdir(dir, { recursive: true });
    const temporary = `${file}.${process.pid}.part`;
    try {
      await fs.writeFile(temporary, content);
      await fs.rename(temporary, file);
    } catch (error) {
      await fs.rm(temporary, { force: true });
      throw error;
    }
  };

  // Changes of the index run one after the other: two saves at once would lose an entry
  let queue: Promise<unknown> = Promise.resolve();
  const inTurn = <T>(change: () => Promise<T>): Promise<T> => {
    const result = queue.then(change, change);
    queue = result.catch(() => {});
    return result;
  };

  return {
    list: readIndex,

    save: (info, json) => inTurn(async () => {
      const commune = parseCommuneInfo(info);
      const compressed = await gzip(Buffer.from(json, 'utf8'));
      await writeAtomic(dataFile(commune.id), compressed);
      const entry: CommuneEntry = { ...commune, savedAt: new Date(now()).toISOString(), bytes: compressed.length };
      const entries = [...(await readIndex()).filter(other => other.id !== entry.id), entry]
        .sort((a, b) => a.name.localeCompare(b.name, 'fr'));
      await writeAtomic(indexFile, JSON.stringify(entries, null, 2));
      return entry;
    }),

    async read(id) {
      if (!isCommuneId(id)) return null;
      try {
        return (await gunzip(await fs.readFile(dataFile(id)))).toString('utf8');
      } catch {
        return null;
      }
    },

    remove: id => inTurn(async () => {
      if (!isCommuneId(id)) return;
      await writeAtomic(indexFile, JSON.stringify((await readIndex()).filter(entry => entry.id !== id), null, 2));
      await fs.rm(dataFile(id), { force: true });
    }),
  };
}
