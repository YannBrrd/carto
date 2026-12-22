/**
 * Hook for export functionality (SVG, PNG, JPEG, georeferenced PDF, KML of the zones)
 */

import { useState, useCallback } from 'react';
import L from 'leaflet';
import { RenderStyle, ColorOverridesState, MultiZoneState } from '../types';
import { generateSVG, exportFrame, ExportFrame } from '../utils/svgGenerator';
import { fetchOSMData, buildOfflineIndex, offlineDataInBounds, expandBounds } from '../utils/osmData';
import { zonesToKml } from '../utils/kml';
import { usePreference, PREF_KEYS } from './usePreferences';
import {
  svgToCanvas, encodeCanvas, releaseCanvas, dataUrlSizeKB, encodePngUnderLimit, encodeJpegUnderLimit, buildGeoPdf, bestUnderLimit, Encoded,
} from '../utils/rasterExport';

export type ExportFormat = 'svg' | 'png' | 'jpeg' | 'pdf' | 'kml';

export interface ExportOptions {
  forceAllLabels: boolean;
  borderColor: string;
  exteriorOverlay: boolean;
  exteriorOverlayOpacity: number;
  showPOI: boolean;
  showCompass: boolean;
  maxExportSizeEnabled: boolean;
  maxExportSizeKB: number;
  minQualityPercent: number; // 10-100: minimum quality/scale when size limiting is enabled
  showHouseNumbers: boolean;
  kmlAlongside: boolean; // Also write the zones as KML beside the exported map
}

/** Where an AI client asks to write the export: inside the MCP output folder, without a dialog */
export interface ExportTarget {
  path: string;
  overwrite: boolean;
  /** Overrides the kmlAlongside option */
  kmlAlongside?: boolean;
}

export interface ExportResult {
  success: boolean;
  path?: string;
  sizeKB?: number;
  /** Even the lowest setting is over the size limit */
  overLimit?: boolean;
  kmlPath?: string;
  error?: string;
}

type SaveData = { text: string } | { dataUrl: string } | { bytes: ArrayBuffer };
type SaveResult = { success: boolean; path?: string; error?: string };

const noElectron = () => new Error('API Electron non disponible. Veuillez redémarrer l\'application.');

// Through the save dialog, or into the MCP output folder when an AI client gives the path
function saveExport(format: ExportFormat, data: SaveData, filename: string, target?: ExportTarget): Promise<SaveResult> {
  const api = window.electronAPI;
  if (!api) throw noElectron();
  if (target) return api.mcp.saveOutput(target.path, format, data, target.overwrite);
  switch (format) {
    case 'svg': return api.saveSvg((data as { text: string }).text, filename);
    case 'kml': return api.saveKml((data as { text: string }).text, filename);
    case 'png': return api.savePng((data as { dataUrl: string }).dataUrl, filename);
    case 'jpeg': return api.saveJpeg((data as { dataUrl: string }).dataUrl, filename);
    case 'pdf': return api.savePdfBuffer((data as { bytes: ArrayBuffer }).bytes, filename);
  }
}

const failed = (error: unknown): ExportResult => ({
  success: false, error: error instanceof Error ? error.message : 'Export failed',
});

export interface ExportState {
  isExporting: boolean;
  exportFormat: ExportFormat;
  lastExportedFile: { path: string; name: string } | null;
}

export interface UseExportReturn {
  // State
  isExporting: boolean;
  exportFormat: ExportFormat;
  lastExportedFile: { path: string; name: string } | null;
  // Setters
  setExportFormat: (format: ExportFormat) => void;
  // Actions
  // Exports in the given format, by default the selected one; to a path for AI clients
  handleExport: (format?: ExportFormat, target?: ExportTarget) => Promise<ExportResult>;
  // The SVG every map export is made from, for the preview; null without a zone
  previewSvg: () => Promise<string | null>;
}

export function useExport(
  map: L.Map | null,
  multiZoneState: MultiZoneState,
  activeStyle: RenderStyle,
  options: ExportOptions,
  colorOverrides: ColorOverridesState | undefined,
  useOfflineMode: boolean,
  setStatusMessage: (msg: string) => void
): UseExportReturn {
  const [isExporting, setIsExporting] = useState(false);
  const [exportFormat, setExportFormat] = usePreference<ExportFormat>(PREF_KEYS.EXPORT_FORMAT, 'png');
  const [lastExportedFile, setLastExportedFile] = useState<{ path: string; name: string } | null>(null);

  // Export format is automatically persisted by usePreference hook

  // The map file is saved: remember it, then write the KML of the zones beside it if asked.
  // The map export is done whatever happens to the KML: its outcome only completes the message
  const finishMapExport = useCallback(async (
    label: string,
    result: SaveResult,
    sizeKB?: number,
    target?: ExportTarget,
    overLimit?: boolean,
  ): Promise<ExportResult> => {
    if (!result.success || !result.path) {
      setStatusMessage(result.error ? `Erreur: ${result.error}` : 'Export annulé.');
      return { success: false, error: result.error };
    }
    const outcome: ExportResult = { success: true, path: result.path, sizeKB, overLimit };
    const fileName = result.path.split(/[/\\]/).pop() || result.path;
    setLastExportedFile({ path: result.path, name: fileName });
    let message = `${label} exporté: ${result.path}`;
    if (sizeKB !== undefined) message += ` (${sizeKB.toFixed(0)} Ko)`;
    if (target?.kmlAlongside ?? options.kmlAlongside) {
      const kml = zonesToKml(multiZoneState.zones, { borderColor: options.borderColor });
      const kmlResult: SaveResult & { cancelled?: boolean } = target
        ? await saveExport('kml', { text: kml }, '', target)
        : await window.electronAPI.saveKmlBeside(kml, result.path);
      if (kmlResult.success && kmlResult.path) {
        message += `, KML: ${kmlResult.path}`;
        outcome.kmlPath = kmlResult.path;
      } else if (kmlResult.cancelled) {
        message += `, KML existant conservé: ${kmlResult.path}`;
      } else {
        message += `. Erreur KML: ${kmlResult.error ?? 'écriture impossible'}`;
        outcome.error = `KML : ${kmlResult.error ?? 'écriture impossible'}`;
      }
    }
    setStatusMessage(message);
    return outcome;
  }, [options.kmlAlongside, options.borderColor, multiZoneState.zones, setStatusMessage]);

  // Prepare export data (common logic for the map formats): the SVG and its frame
  const prepareExport = useCallback(async (): Promise<{ svg: string; frame: ExportFrame } | null> => {
    if (multiZoneState.zones.length === 0 || !map) {
      setStatusMessage('Veuillez d\'abord dessiner au moins une zone.');
      return null;
    }

    // Get bounds for fetching OSM data (use context bounds or calculate from zones)
    const bounds = multiZoneState.contextBounds || multiZoneState.zones[0]?.bounds;
    if (!bounds) {
      setStatusMessage('Erreur: impossible de déterminer les limites.');
      return null;
    }

    // Always fetch OSM data for export bounds (fetchOSMData has its own cache that verifies bounds)
    const loaded = await fetchOSMData(bounds, useOfflineMode);
    // It may be a much wider view kept in memory: a whole city would weigh down the SVG
    const dataToExport = offlineDataInBounds(buildOfflineIndex(loaded), expandBounds(bounds));

    // Generate SVG with current active style and all zones
    const svg = generateSVG(dataToExport, multiZoneState.zones, multiZoneState.contextBounds, activeStyle, map, {
      forceAllLabels: options.forceAllLabels,
      borderColor: options.borderColor,
      exteriorOverlay: options.exteriorOverlay,
      exteriorOverlayOpacity: options.exteriorOverlayOpacity,
      showPOI: options.showPOI,
      showCompass: options.showCompass,
      showHouseNumbers: options.showHouseNumbers,
    }, colorOverrides);
    // Same bounds and map state as the SVG
    return { svg, frame: exportFrame(bounds, map) };
  }, [map, multiZoneState, activeStyle, options, colorOverrides, useOfflineMode, setStatusMessage]);

  const prepareExportData = useCallback(async (): Promise<string | null> => {
    return (await prepareExport())?.svg ?? null;
  }, [prepareExport]);

  const exportSVG = useCallback(async (target?: ExportTarget): Promise<ExportResult> => {
    setIsExporting(true);
    setStatusMessage('Génération du SVG...');

    try {
      const svgContent = await prepareExportData();
      if (!svgContent) return { success: false, error: 'Aucune zone à exporter.' };
      const result = await saveExport('svg', { text: svgContent }, 'carte.svg', target);
      const outcome = await finishMapExport('SVG', result, undefined, target);
      return outcome.success ? { ...outcome, sizeKB: new Blob([svgContent]).size / 1024 } : outcome;
    } catch (error) {
      console.error('Error exporting SVG:', error);
      setStatusMessage(`Erreur: ${error instanceof Error ? error.message : 'Export failed'}`);
      return failed(error);
    } finally {
      setIsExporting(false);
    }
  }, [prepareExportData, finishMapExport, setStatusMessage]);

  // Status line of a size search step
  const optimizationStep = useCallback((step: number, steps: number) => {
    setStatusMessage(`Optimisation... (${step}/${steps})`);
  }, [setStatusMessage]);

  // Warns when even the lowest setting is over the size limit
  const warnOverLimit = useCallback((encoded: Encoded<unknown>): boolean => {
    if (encoded.overLimit) {
      setStatusMessage(`Attention: taille minimale (${encoded.sizeKB.toFixed(0)} Ko) dépasse la limite`);
    }
    return encoded.overLimit;
  }, [setStatusMessage]);

  const minQuality = (options.minQualityPercent || 25) / 100;

  const exportPNG = useCallback(async (target?: ExportTarget): Promise<ExportResult> => {
    setIsExporting(true);
    setStatusMessage('Génération du PNG...');
    try {
      const prepared = await prepareExport();
      if (!prepared) return { success: false, error: 'Aucune zone à exporter.' };
      let overLimit = false;
      const { svg, frame } = prepared;
      const dimensions = { width: frame.width, height: frame.height };

      let pngDataUrl: string;
      if (options.maxExportSizeEnabled) {
        setStatusMessage('Estimation de la taille...');
        const encoded = await encodePngUnderLimit(svg, dimensions, {
          minScale: minQuality, maxScale: 3, maxKB: options.maxExportSizeKB,
        }, optimizationStep);
        overLimit = warnOverLimit(encoded);
        pngDataUrl = encoded.data;
      } else {
        const canvas = await svgToCanvas(svg, 2, dimensions);
        try {
          pngDataUrl = encodeCanvas(canvas, 'png');
        } finally {
          releaseCanvas(canvas);
        }
      }

      const result = await saveExport('png', { dataUrl: pngDataUrl }, 'carte.png', target);
      return await finishMapExport('PNG', result, dataUrlSizeKB(pngDataUrl), target, overLimit);
    } catch (error) {
      console.error('Error exporting PNG:', error);
      setStatusMessage(`Erreur: ${error instanceof Error ? error.message : 'Export failed'}`);
      return failed(error);
    } finally {
      setIsExporting(false);
    }
  }, [prepareExport, finishMapExport, options.maxExportSizeEnabled, options.maxExportSizeKB, minQuality, optimizationStep, warnOverLimit, setStatusMessage]);

  const exportJPEG = useCallback(async (target?: ExportTarget): Promise<ExportResult> => {
    setIsExporting(true);
    setStatusMessage('Génération du JPEG...');
    let canvas: HTMLCanvasElement | null = null;
    try {
      const prepared = await prepareExport();
      if (!prepared) return { success: false, error: 'Aucune zone à exporter.' };
      let overLimit = false;
      const { svg, frame } = prepared;
      canvas = await svgToCanvas(svg, 2, { width: frame.width, height: frame.height });

      let jpegDataUrl: string;
      if (options.maxExportSizeEnabled) {
        setStatusMessage('Estimation de la taille...');
        const encoded = await encodeJpegUnderLimit(canvas, { minQuality, maxKB: options.maxExportSizeKB }, optimizationStep);
        overLimit = warnOverLimit(encoded);
        jpegDataUrl = encoded.data;
      } else {
        jpegDataUrl = encodeCanvas(canvas, 'jpeg', 0.92);
      }

      const result = await saveExport('jpeg', { dataUrl: jpegDataUrl }, 'carte.jpg', target);
      return await finishMapExport('JPEG', result, dataUrlSizeKB(jpegDataUrl), target, overLimit);
    } catch (error) {
      console.error('Error exporting JPEG:', error);
      setStatusMessage(`Erreur: ${error instanceof Error ? error.message : 'Export failed'}`);
      return failed(error);
    } finally {
      if (canvas) releaseCanvas(canvas);
      setIsExporting(false);
    }
  }, [prepareExport, finishMapExport, options.maxExportSizeEnabled, options.maxExportSizeKB, minQuality, optimizationStep, warnOverLimit, setStatusMessage]);

  const exportPDF = useCallback(async (target?: ExportTarget): Promise<ExportResult> => {
    setIsExporting(true);
    setStatusMessage('Génération du PDF...');
    let canvas: HTMLCanvasElement | null = null;
    try {
      const prepared = await prepareExport();
      if (!prepared) return { success: false, error: 'Aucune zone à exporter.' };
      let overLimit = false;
      const { svg, frame } = prepared;
      // 1.5x is enough for a page: its quality comes mostly from the JPEG quality
      canvas = await svgToCanvas(svg, 1.5, { width: frame.width, height: frame.height });
      const drawn = canvas;
      const pdfOf = (quality: number) => buildGeoPdf(drawn, frame, quality);
      const sizeKB = (buffer: ArrayBuffer) => buffer.byteLength / 1024;

      let pdfBuffer: ArrayBuffer;
      if (options.maxExportSizeEnabled) {
        setStatusMessage('Estimation de la taille...');
        const encoded = await bestUnderLimit(pdfOf, sizeKB, minQuality, 0.95, options.maxExportSizeKB, optimizationStep);
        overLimit = warnOverLimit(encoded);
        pdfBuffer = encoded.data;
      } else {
        pdfBuffer = pdfOf(0.92);
      }

      const result = await saveExport('pdf', { bytes: pdfBuffer }, 'carte.pdf', target);
      return await finishMapExport('PDF', result, sizeKB(pdfBuffer), target, overLimit);
    } catch (error) {
      console.error('Error exporting PDF:', error);
      setStatusMessage(`Erreur: ${error instanceof Error ? error.message : 'Export failed'}`);
      return failed(error);
    } finally {
      if (canvas) releaseCanvas(canvas);
      setIsExporting(false);
    }
  }, [prepareExport, finishMapExport, options.maxExportSizeEnabled, options.maxExportSizeKB, minQuality, optimizationStep, warnOverLimit, setStatusMessage]);

  // The zones as drawn, without map data
  const exportKML = useCallback(async (target?: ExportTarget): Promise<ExportResult> => {
    if (multiZoneState.zones.length === 0) {
      setStatusMessage('Veuillez d\'abord dessiner au moins une zone.');
      return { success: false, error: 'Aucune zone à exporter.' };
    }
    setIsExporting(true);
    try {
      const kml = zonesToKml(multiZoneState.zones, { borderColor: options.borderColor });
      const result = await saveExport('kml', { text: kml }, 'zones.kml', target);
      if (result.success && result.path) {
        const fileName = result.path.split(/[/\\]/).pop() || 'zones.kml';
        setLastExportedFile({ path: result.path, name: fileName });
        setStatusMessage(`KML exporté: ${result.path}`);
        return { success: true, path: result.path };
      }
      setStatusMessage(result.error ? `Erreur: ${result.error}` : 'Export annulé.');
      return { success: false, error: result.error };
    } catch (error) {
      console.error('Error exporting KML:', error);
      setStatusMessage(`Erreur: ${error instanceof Error ? error.message : 'Export failed'}`);
      return failed(error);
    } finally {
      setIsExporting(false);
    }
  }, [multiZoneState.zones, options.borderColor, setStatusMessage]);

  const handleExport = useCallback(async (format: ExportFormat = exportFormat, target?: ExportTarget): Promise<ExportResult> => {
    switch (format) {
      case 'svg': return exportSVG(target);
      case 'png': return exportPNG(target);
      case 'jpeg': return exportJPEG(target);
      case 'pdf': return exportPDF(target);
      case 'kml': return exportKML(target);
    }
  }, [exportFormat, exportSVG, exportPNG, exportJPEG, exportPDF, exportKML]);

  return {
    isExporting,
    exportFormat,
    lastExportedFile,
    setExportFormat,
    handleExport,
    previewSvg: prepareExportData,
  };
}
