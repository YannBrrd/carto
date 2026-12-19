// @vitest-environment node
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { outputRelativePath, saveMcpOutput } from './outputPolicy';

describe('outputRelativePath', () => {
  it('gives the extension of the format', () => {
    expect(outputRelativePath('lyon/centre', 'pdf')).toBe('lyon/centre.pdf');
    expect(outputRelativePath('carte.png', 'jpeg')).toBe('carte.jpg');
    expect(outputRelativePath('carte.JPEG', 'jpeg')).toBe('carte.jpg');
    expect(outputRelativePath('carte.svg', 'kml')).toBe('carte.kml');
    expect(outputRelativePath('notes.v2', 'svg')).toBe('notes.v2.svg');
  });

  it('turns Windows separators into slashes', () => {
    expect(outputRelativePath('a\\b\\c', 'svg')).toBe('a/b/c.svg');
    expect(outputRelativePath('./c', 'svg')).toBe('c.svg');
  });
});

describe('saveMcpOutput', () => {
  let root: string;
  beforeEach(async () => { root = await fs.mkdtemp(path.join(os.tmpdir(), 'carto-mcp-out-')); });
  afterEach(() => fs.rm(root, { recursive: true, force: true }));

  it('writes inside the folder, subfolders included', async () => {
    const result = await saveMcpOutput(root, 'ville/carte', 'svg', { text: '<svg/>' }, false);
    expect(result).toEqual({ success: true, path: path.join(root, 'ville', 'carte.svg') });
    expect(await fs.readFile(path.join(root, 'ville', 'carte.svg'), 'utf8')).toBe('<svg/>');
  });

  it('replaces an existing file only when asked', async () => {
    await saveMcpOutput(root, 'carte', 'kml', { text: 'one' }, false);
    const refused = await saveMcpOutput(root, 'carte', 'kml', { text: 'two' }, false);
    expect(refused.success).toBe(false);
    expect(refused.error).toContain('existe déjà');
    expect(await fs.readFile(path.join(root, 'carte.kml'), 'utf8')).toBe('one');
    expect((await saveMcpOutput(root, 'carte', 'kml', { text: 'two' }, true)).success).toBe(true);
    expect(await fs.readFile(path.join(root, 'carte.kml'), 'utf8')).toBe('two');
  });

  it('never writes outside the folder', async () => {
    for (const requested of ['../evil', '/etc/evil', 'C:\\evil', 'a/../../evil']) {
      const result = await saveMcpOutput(root, requested, 'svg', { text: 'x' }, true);
      expect(result.success, requested).toBe(false);
    }
  });
});
