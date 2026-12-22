/**
 * Process of `carto --mcp`, run by Electron in Node mode (ELECTRON_RUN_AS_NODE): on Windows
 * the main process of Electron gets no stdin, Node mode does. No Electron API here: it presents
 * the tools, and at each call finds the endpoint file of the application in its user data folder,
 * starts the application if no server answers, and relays the call to its HTTP server
 */

import { spawn } from 'child_process';
import { quoteArg } from './clientConfig';
import * as os from 'os';
import * as path from 'path';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { McpEndpoint, readEndpoint } from './endpointFile';
import { ensureServer, forwardToApp } from './relay';
import { createCartoServer } from './cartoServer';

/** Possible endpoint files: Electron's userData is <appData>/<app name>, "carto" or "Carto" */
export function endpointCandidates(platform: NodeJS.Platform, env: NodeJS.ProcessEnv, home: string): string[] {
  const join = platform === 'win32' ? path.win32.join : path.posix.join;
  const appData = platform === 'win32'
    ? env.APPDATA ?? join(home, 'AppData', 'Roaming')
    : platform === 'darwin'
      ? join(home, 'Library', 'Application Support')
      : env.XDG_CONFIG_HOME ?? join(home, '.config');
  return ['carto', 'Carto'].map(name => join(appData, name, 'mcp.json'));
}

/** How to start the application: packaged (app.asar), or the app folder in development */
export function appLaunchArgs(relayDir: string): string[] {
  const appPath = path.resolve(relayDir, '..', '..', '..');
  return path.basename(appPath) === 'app.asar' ? ['--mcp-serve'] : [appPath, '--mcp-serve'];
}

/**
 * Process that starts the application. On Windows, a child of this process inherits the pipes
 * of the client (an inheritable handle Electron leaves), which would stay open as long as the
 * application runs: Start-Process starts it through the shell, which passes no handle
 */
export function appLauncher(platform: NodeJS.Platform, exe: string, args: string[]): { command: string; args: string[] } {
  if (platform !== 'win32') return { command: exe, args };
  const literal = (text: string) => `'${text.replace(/'/g, "''")}'`;
  const argumentList = args.length ? ` -ArgumentList ${args.map(arg => literal(quoteArg(arg))).join(',')}` : '';
  return {
    command: 'powershell.exe',
    args: ['-NoProfile', '-NonInteractive', '-Command', `Start-Process -FilePath ${literal(exe)}${argumentList}`],
  };
}

async function readFirstEndpoint(files: string[]): Promise<McpEndpoint | null> {
  for (const file of files) {
    const endpoint = await readEndpoint(file);
    if (endpoint) return endpoint;
  }
  return null;
}

async function ping({ port, token }: McpEndpoint): Promise<boolean> {
  try {
    const response = await fetch(`http://127.0.0.1:${port}/health`, {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(2000),
    });
    return response.ok;
  } catch {
    return false;
  }
}

export async function runStdioRelay(): Promise<void> {
  const log = (line: string) => process.stderr.write(`[carto mcp] ${line}\n`);
  // stdout carries the protocol only
  console.log = console.info = console.warn = console.debug = (...args: unknown[]) => log(args.map(String).join(' '));

  const files = endpointCandidates(process.platform, process.env, os.homedir());
  const reachApp = () => ensureServer({
    readEndpoint: () => readFirstEndpoint(files),
    ping,
    launchApp: () => {
      // The application itself must not start in Node mode
      const env = { ...process.env };
      delete env.ELECTRON_RUN_AS_NODE;
      const launcher = appLauncher(process.platform, process.execPath, appLaunchArgs(__dirname));
      // Detached, PowerShell would start nothing; it ends once the application is started
      const detached = process.platform !== 'win32';
      spawn(launcher.command, launcher.args, { detached, stdio: 'ignore', env, windowsHide: true }).unref();
    },
    sleep: ms => new Promise(resolve => setTimeout(resolve, ms)),
    now: Date.now,
    log,
  });

  // Calls sent together start the application once
  let reaching: Promise<McpEndpoint> | null = null;
  // Every call is forwarded: the tools are only presented here, and use none of their dependencies
  const server = createCartoServer(require('../../../package.json').version, {} as Parameters<typeof createCartoServer>[1]);
  forwardToApp(server, async () => {
    const { port, token } = await (reaching ??= reachApp().finally(() => { reaching = null; }));
    return new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${port}/mcp`), {
      requestInit: { headers: { Authorization: `Bearer ${token}` } },
    });
  });
  // The stdio transport does not watch for the end of stdin: the client is gone
  const clientGone = new Promise<void>(resolve => process.stdin.once('end', resolve));
  await server.connect(new StdioServerTransport());
  await clientGone;
}

if (require.main === module) {
  runStdioRelay().then(() => process.exit(0), error => {
    process.stderr.write(`[carto mcp] Erreur : ${error instanceof Error ? error.message : String(error)}\n`);
    process.exit(2);
  });
}
