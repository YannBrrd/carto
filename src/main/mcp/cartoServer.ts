/**
 * The Carto MCP server with its tools, the same in the application (mcpMain.ts) and in the
 * relay of `carto --mcp`, which presents them before the application is open. No Electron API
 */

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { registerCartoTools, ToolDeps } from './tools';
import { registerExportTools, ExportToolDeps } from './exportTools';

const INSTRUCTIONS = `Carto est un éditeur de cartes OpenStreetMap ouvert sous les yeux de l'utilisateur.
Appelez d'abord carto_get_state. Les zones (5 au plus) délimitent la carte exportée : placez la vue
(carto_set_view), définissez les zones (carto_set_zones), choisissez un style (carto_select_style),
puis exportez (carto_export) dans le dossier des exports. Remplacer ou effacer des zones demande
une confirmation à l'utilisateur dans Carto.
Couleurs : carto_find_features puis carto_recolor pour des éléments précis ; carto_get_style,
carto_set_style et carto_save_style pour le style.
Sans toucher à la fenêtre : carto_render_territory exporte un territoire et carto_batch_export un
dossier de KML, en page A4 ou A3 avec le profil de l'export par lot ; suivez-les avec carto_export_status.`;

export function createCartoServer(version: string, deps: ToolDeps & ExportToolDeps): McpServer {
  const server = new McpServer({ name: 'carto', version }, { instructions: INSTRUCTIONS });
  registerCartoTools(server, deps);
  registerExportTools(server, deps);
  return server;
}
