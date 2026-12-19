// @vitest-environment node
import { describe, it, expect } from 'vitest';
import * as path from 'path';
import { appLaunchArgs, endpointCandidates } from './stdioRelay';

describe('endpointCandidates', () => {
  it('looks in the user data folder of Electron on each system', () => {
    expect(endpointCandidates('win32', { APPDATA: 'C:\\Users\\u\\AppData\\Roaming' }, 'C:\\Users\\u'))
      .toEqual(['C:\\Users\\u\\AppData\\Roaming\\carto\\mcp.json', 'C:\\Users\\u\\AppData\\Roaming\\Carto\\mcp.json']);
    expect(endpointCandidates('darwin', {}, '/Users/u')[1]).toBe('/Users/u/Library/Application Support/Carto/mcp.json');
    expect(endpointCandidates('linux', {}, '/home/u')[0]).toBe('/home/u/.config/carto/mcp.json');
    expect(endpointCandidates('linux', { XDG_CONFIG_HOME: '/cfg' }, '/home/u')[0]).toBe('/cfg/carto/mcp.json');
  });
});

describe('appLaunchArgs', () => {
  it('starts the packaged application without an app path', () => {
    expect(appLaunchArgs(path.join('/opt', 'Carto', 'resources', 'app.asar', 'dist', 'main', 'mcp'))).toEqual(['--mcp-serve']);
  });

  it('gives the app folder in development', () => {
    const repo = path.resolve('/repo');
    expect(appLaunchArgs(path.join(repo, 'dist', 'main', 'mcp'))).toEqual([repo, '--mcp-serve']);
  });
});
