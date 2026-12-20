/**
 * Files the MCP tools write: only inside the MCP output folder, with the extension of their
 * format, and an existing file only when the client asks to replace it
 */

import * as path from 'path';
import { BatchOutputData, outputExists, resolveInside, writeOutput } from '../batchFiles';
import { writeErrorMessage } from '../fileErrors';
import type { McpExportFormat } from './protocol';

const EXTENSIONS: Record<McpExportFormat, string> = { svg: '.svg', png: '.png', jpeg: '.jpg', pdf: '.pdf', kml: '.kml' };
const KNOWN_EXTENSION = /\.(svg|png|jpe?g|pdf|kml)$/i;

/** The requested path, relative with '/', ending with the extension of the format */
export function outputRelativePath(requested: string, format: McpExportFormat): string {
  const relative = requested.trim().replace(/\\/g, '/').replace(/^\.\//, '');
  return relative.replace(KNOWN_EXTENSION, '') + EXTENSIONS[format];
}

export interface SaveOutputResult {
  success: boolean;
  path?: string;
  error?: string;
}

export async function saveMcpOutput(
  root: string,
  requested: string,
  format: McpExportFormat,
  data: BatchOutputData,
  overwrite: boolean,
): Promise<SaveOutputResult> {
  let relative: string;
  let target: string;
  try {
    relative = outputRelativePath(requested, format);
    target = resolveInside(root, relative);
  } catch (error) {
    return { success: false, error: `${error instanceof Error ? error.message : String(error)} (chemin relatif au dossier ${root})` };
  }
  if (!overwrite && await outputExists(root, relative)) {
    return { success: false, error: `${target} existe déjà : demandez à le remplacer (overwrite).` };
  }
  try {
    await writeOutput(root, relative, data);
    return { success: true, path: path.resolve(target) };
  } catch (error) {
    return { success: false, error: writeErrorMessage(error, target) };
  }
}
