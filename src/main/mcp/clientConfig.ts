/**
 * What Fichier › Configuration MCP… shows: how to declare Carto in the usual AI clients,
 * through stdio (`carto --mcp`) or HTTP with the token, as one text and element by element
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

/** One element of the configuration, copied alone */
export interface McpConfigItem {
  label: string;
  text: string;
}

/** What the window gets (`mcp-config`): the elements, the whole text, and what to know */
export interface McpConfigView {
  items: McpConfigItem[];
  all: string;
  notes: string[];
}

export function mcpClientConfigItems({ command, args, port, token, tunnel }: ClientConfigInput): McpConfigItem[] {
  const stdioArgs = [...args, '--mcp'];
  const url = `http://127.0.0.1:${port}/mcp`;
  return [
    {
      label: 'Claude Desktop, Cursor, Gemini CLI : à ajouter à leur fichier de configuration MCP',
      text: JSON.stringify({ mcpServers: { carto: { command, args: stdioArgs } } }, null, 2),
    },
    { label: 'Claude Code : commande à lancer dans un terminal', text: `claude mcp add carto -- ${[command, ...stdioArgs].map(quoteArg).join(' ')}` },
    {
      label: 'Claude Code par HTTP : commande à lancer dans un terminal',
      text: `claude mcp add --transport http carto ${url} --header "Authorization: Bearer ${token}"`,
    },
    { label: 'Clients HTTP : adresse', text: url },
    { label: 'Clients HTTP : en-tête', text: `Authorization: Bearer ${token}` },
    { label: 'Jeton', text: token },
    ...(tunnel ? [
      { label: 'ChatGPT sur le web : tunnel vers Carto, par exemple', text: `cloudflared tunnel --url http://127.0.0.1:${port}` },
      { label: 'ChatGPT sur le web : URL du connecteur MCP, sans authentification', text: `https://<adresse du tunnel>/mcp/${token}` },
    ] : []),
  ];
}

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
    `Claude Code : claude mcp add --transport http carto ${url} --header "Authorization: Bearer ${token}"`,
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
