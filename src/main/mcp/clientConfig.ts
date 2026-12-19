/**
 * Text copied by Fichier › Copier la configuration MCP: how to declare Carto in the usual
 * AI clients, through stdio (`carto --mcp`) or HTTP with the token
 */

export interface ClientConfigInput {
  /** Executable, and its arguments before --mcp (the app folder in development) */
  command: string;
  args: string[];
  port: number;
  token: string;
}

const quote = (value: string) => (/[\s"]/.test(value) ? `"${value.replace(/"/g, '\\"')}"` : value);

export function mcpClientConfig({ command, args, port, token }: ClientConfigInput): string {
  const stdioArgs = [...args, '--mcp'];
  const stdio = JSON.stringify({ mcpServers: { carto: { command, args: stdioArgs } } }, null, 2);
  const url = `http://127.0.0.1:${port}/mcp`;
  return [
    'Carto - serveur MCP',
    '',
    'Claude Desktop, Cursor, Gemini CLI (stdio), dans leur fichier de configuration MCP :',
    stdio,
    '',
    'Claude Code :',
    `claude mcp add carto -- ${[command, ...stdioArgs].map(quote).join(' ')}`,
    '',
    'Clients HTTP (Streamable HTTP), Carto ouvert avec le pilotage par IA activé :',
    `URL : ${url}`,
    `En-tête : Authorization: Bearer ${token}`,
    '',
    'Ce jeton donne le contrôle de Carto : ne le partagez pas.',
  ].join('\n');
}
