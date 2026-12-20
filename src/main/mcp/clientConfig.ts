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
  /** The tunnel access is on: how to reach Carto from ChatGPT on the web */
  tunnel?: boolean;
}

/**
 * One argument of a Windows command line (CommandLineToArgvW): quoted when it has spaces or
 * quotes; the backslashes before a quote, and before the closing one, are doubled
 */
export const quoteArg = (value: string) => (
  /[\s"]/.test(value) ? `"${value.replace(/(\\*)"/g, '$1$1\\"').replace(/\\+$/, '$&$&')}"` : value
);

export function mcpClientConfig({ command, args, port, token, tunnel }: ClientConfigInput): string {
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
    `claude mcp add carto -- ${[command, ...stdioArgs].map(quoteArg).join(' ')}`,
    '',
    'Clients HTTP (Streamable HTTP), Carto ouvert avec le pilotage par IA activé :',
    `URL : ${url}`,
    `En-tête : Authorization: Bearer ${token}`,
    '',
    ...(tunnel ? [
      'ChatGPT sur le web (accès par tunnel activé) :',
      `1. Lancez un tunnel vers Carto, par exemple : cloudflared tunnel --url http://127.0.0.1:${port}`,
      `2. Dans ChatGPT (mode développeur), ajoutez un connecteur MCP sans authentification, d'URL : https://<adresse du tunnel>/mcp/${token}`,
      'Tant que le tunnel tourne, quiconque a cette URL pilote Carto : arrêtez-le après usage.',
      '',
    ] : []),
    'Ce jeton donne le contrôle de Carto : ne le partagez pas.',
  ].join('\n');
}
