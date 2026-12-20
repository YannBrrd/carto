import React, { useState, useRef, useEffect, useCallback, useMemo } from 'react';
import { MapContainer, TileLayer, FeatureGroup, useMap } from 'react-leaflet';
import L from 'leaflet';
import { RenderStyle, ColorOverridesState, ColorEditMode, ElementCategory, MultiZoneState, Zone } from '../types';
import { MAX_ZONES, mergeZoneRings, generateZoneId } from '../utils/zoneUtils';
import { readTerritoryKml } from '../utils/kmlReader';
import { useMenuActions, useMenuState } from '../hooks/useAppMenu';
import { useMcpCommands } from '../hooks/useMcpCommands';
import { describeZones, zonesFromInput, Bbox, ZoneInput } from '../mcp/zoneInput';
import { findFeatures, FeatureQuery } from '../mcp/featureQuery';
import { normalizeColor } from '../utils/colors';
import { searchPlaces } from '../utils/nominatim';
import { clearAllCaches } from '../utils/osmData';
import { objectFingerprint } from '../utils/geometry';
import type { OverlayLayer } from '../utils/osmOverlay';

// Import extracted hooks
import { useInitialMapView, MapViewPersistence } from '../hooks/useMapPersistence';
import { useExport, ExportOptions, ExportFormat } from '../hooks/useExport';
import { BatchExportModal } from './BatchExportModal';
import { useOSMDataLoader } from '../hooks/useOSMDataLoader';
import { useOSMOverlay } from '../hooks/useOSMOverlay';
import { ExportPreviewModal } from './ExportPreviewModal';
import { CommunesModal } from './CommunesModal';
import { McpConfigModal } from './McpConfigModal';
import { initLocalCommunes, maxAgeDays, outdatedCommunes } from '../utils/localCommunes';
import { useContextRectangle } from '../hooks/useContextRectangle';
import { useColorEditing } from '../hooks/useColorEditing';
import { usePolygonDrawing } from '../hooks/usePolygonDrawing';
import { usePolygonEditing } from '../hooks/usePolygonEditing';

// Import extracted components
import ToolsPanel from './ToolsPanel';
import ZoneContextMenu, { ContextMenuState } from './ZoneContextMenu';
import AddressSearch from './AddressSearch';

// Import preferences hook
import { usePreference, PREF_KEYS, DEFAULT_EXPORT_OPTIONS, PersistedExportOptions } from '../hooks/usePreferences';
import { cartoTileUrl, effectiveCartoKey, hasBuiltInCartoKey } from '../utils/basemap';
import CartoKeyField from './CartoKeyField';

// Component to add labels layer with custom pane (must be inside MapContainer)
const LabelsLayer: React.FC<{ apiKey: string }> = ({ apiKey }) => {
  const map = useMap();
  const [paneReady, setPaneReady] = useState(false);

  useEffect(() => {
    if (!map.getPane('labelsPane')) {
      const pane = map.createPane('labelsPane');
      pane.style.zIndex = '650';
    }
    setPaneReady(true);
  }, [map]);

  if (!paneReady) return null;

  return (
    <TileLayer
      url={cartoTileUrl('voyager_only_labels', apiKey)}
      pane="labelsPane"
    />
  );
};

interface MapEditorProps {
  renderStyle: RenderStyle;
  previewStyle: RenderStyle;
  isPreviewMode: boolean;
  // Multi-zone props
  multiZoneState: MultiZoneState;
  onAddZone: (zone: Zone) => void;
  onUpdateZone: (zoneId: string, updates: Partial<Zone>) => void;
  onDeleteZone: (zoneId: string) => void;
  onSetActiveZone: (zoneId: string | null) => void;
  onUpdateContextBounds: (bounds: L.LatLngBounds) => void;
  onClearAllZones: () => void;
  onReplaceZones: (zones: Zone[]) => void;
  // Other props
  colorOverrides?: ColorOverridesState;
  colorEditMode?: ColorEditMode;
  onApplyColorOverride?: (wayId: number, color: string, category: ElementCategory, zoneId?: string) => void;
  useOfflineMode?: boolean;
}

const MapEditor: React.FC<MapEditorProps> = ({
  renderStyle,
  previewStyle,
  isPreviewMode,
  multiZoneState,
  onAddZone,
  onUpdateZone,
  onDeleteZone,
  onSetActiveZone,
  onUpdateContextBounds,
  onClearAllZones,
  onReplaceZones,
  colorOverrides,
  colorEditMode,
  onApplyColorOverride,
  useOfflineMode = false,
}) => {
  // Load saved map view (center + zoom) from localStorage
  const initialView = useInitialMapView();

  const [map, setMap] = useState<L.Map | null>(null);
  const [drawnItems, setDrawnItems] = useState<L.FeatureGroup | null>(null);
  const [statusMessage, setStatusMessage] = useState<string>('');
  const [isToolsPanelMinimized, setIsToolsPanelMinimized] = useState(false);

  // Ref for search marker to ensure cleanup
  const searchMarkerRef = useRef<L.Marker | null>(null);

  // Context menu state for zone deletion
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);

  // Export options - load persisted values via Electron IPC
  const [persistedOptions, setPersistedOptions] = usePreference<PersistedExportOptions>(
    PREF_KEYS.EXPORT_OPTIONS,
    DEFAULT_EXPORT_OPTIONS
  );
  const [showPOI, setShowPOI] = usePreference<boolean>(PREF_KEYS.SHOW_POI, true);
  const [showCompass, setShowCompass] = usePreference<boolean>(PREF_KEYS.SHOW_COMPASS, true);
  const [cartoApiKey, setCartoApiKey, isCartoApiKeyLoading] = usePreference<string>(PREF_KEYS.CARTO_API_KEY, '');

  // Destructure export options for convenience
  const { forceAllLabels, exteriorOverlay, exteriorOverlayOpacity, maxExportSizeEnabled, maxExportSizeKB, minQualityPercent } = persistedOptions;
  const kmlAlongside = persistedOptions.kmlAlongside ?? false; // absent from older saved options
  const showHouseNumbers = persistedOptions.showHouseNumbers ?? true;

  // Update individual export option
  const updateExportOption = useCallback(<K extends keyof PersistedExportOptions>(
    key: K,
    value: PersistedExportOptions[K]
  ) => {
    setPersistedOptions({ ...persistedOptions, [key]: value });
  }, [persistedOptions, setPersistedOptions]);

  // Border color follows the style but can be customized
  const [exportBorderColor, setExportBorderColor] = useState(renderStyle.borderColor);
  const [batchModalOpen, setBatchModalOpen] = useState(false);
  const [communesModalOpen, setCommunesModalOpen] = useState(false);
  const [mcpConfigOpen, setMcpConfigOpen] = useState(false);
  // Communes kept on disk answer the views they cover, before Overpass; those whose data is
  // older than the age set in their window are named in a warning at startup
  const [outdated, setOutdated] = useState<{ names: string[]; days: number } | null>(null);
  useEffect(() => {
    void (async () => {
      const [list, days] = [await initLocalCommunes(), await maxAgeDays()];
      const names = outdatedCommunes(list, days).map(commune => commune.name);
      if (names.length > 0) setOutdated({ names, days });
    })().catch(() => {});
  }, []);
  const [exteriorMask, setExteriorMask] = useState<L.Polygon | null>(null);

  // Track zone polygons for visual feedback and interactions
  const zonePolygonsRef = useRef<Map<string, L.Polygon>>(new Map());
  const exteriorMaskRef = useRef<L.Polygon | null>(null);
  // Ref for zones.length to avoid recreating keydown listener on every zone change
  const zonesLengthRef = useRef(multiZoneState.zones.length);
  zonesLengthRef.current = multiZoneState.zones.length;

  // Determine which style to use for display
  const activeStyle = isPreviewMode ? previewStyle : renderStyle;

  // Create a stable key that changes when style content changes (for effect dependency)
  const styleKey = useMemo(() => objectFingerprint(activeStyle as unknown as Record<string, unknown>), [activeStyle]);

  // Create a fingerprint for zones to avoid effect re-runs on reference changes
  const zonesFingerprint = useMemo(() =>
    multiZoneState.zones.map(z => `${z.id}:${z.coordinates?.length || 0}:${z.coordinates?.map(c => `${c[0].toFixed(6)},${c[1].toFixed(6)}`).join(';') || ''}`).join('|'),
    [multiZoneState.zones]
  );

  // --- EXTRACTED HOOKS ---

  // OSM data loading hook
  const { osmData, isLoadingView } = useOSMDataLoader(map, useOfflineMode, setStatusMessage);

  // Color editing hook - handles click and polygon selection for color overrides
  const {
    colorPolygonPoints,
    colorPolygonMarkers,
    colorTempPolygon,
    isColorPolygonDrawing,
    colorPolygonMarkersRef,
    colorTempPolygonRef,
    handleElementClick,
  } = useColorEditing(
    map,
    osmData,
    multiZoneState.zones,
    colorEditMode,
    onApplyColorOverride
  );

  // Refs for callbacks that need values from hooks (breaks circular dependency)
  const cleanupEditableMarkersRef = useRef<() => void>(() => {});
  const onPolygonFinalizedRef = useRef<(zoneId: string, points: L.LatLng[], polygon: L.Polygon) => void>(() => {});

  // Wrapper callbacks that use refs (defined before hooks, updated after)
  const cleanupEditableMarkers = useCallback(() => {
    cleanupEditableMarkersRef.current();
  }, []);

  const cleanupExteriorMask = useCallback(() => {
    if (map && exteriorMaskRef.current) {
      try { map.removeLayer(exteriorMaskRef.current); } catch (e) { /* ignore */ }
    }
    setExteriorMask(null);
  }, [map]);

  const onPolygonFinalized = useCallback((zoneId: string, points: L.LatLng[], polygon: L.Polygon) => {
    onPolygonFinalizedRef.current(zoneId, points, polygon);
  }, []);

  // Polygon drawing hook
  const {
    isDrawing,
    polygonPoints,
    polygonMarkers,
    tempPolygon,
    startDrawing,
    clearDrawing,
    setIsDrawing,
    setPolygonPoints,
    setPolygonMarkers,
    setTempPolygon,
    polygonPointsRef,
    polygonMarkersRef,
    tempPolygonRef,
  } = usePolygonDrawing(
    map,
    drawnItems,
    multiZoneState.zones.length,
    onAddZone,
    onSetActiveZone,
    onClearAllZones,
    setStatusMessage,
    onPolygonFinalized,
    cleanupEditableMarkers,
    cleanupExteriorMask
  );

  // Polygon editing hook
  const {
    editableMarkers,
    finalPolygonRef,
    selectedMarkerIndices,
    editableMarkersRef,
    editablePointsRef,
    activeZoneIdRef,
    applyRoundingToSelected,
    simplifyActiveZone,
    canUndoSimplification,
    undoSimplification,
    setFinalPolygonRef,
    setEditableMarkers,
    setSelectedMarkerIndices,
    createEditableMarker,
  } = usePolygonEditing(
    map,
    multiZoneState.activeZoneId,
    multiZoneState.zones,
    isDrawing,
    onUpdateZone,
    setStatusMessage
  );

  // Update callback refs with actual implementations (breaks circular dependency)
  useEffect(() => {
    cleanupEditableMarkersRef.current = () => {
      if (map) {
        editableMarkersRef.current.forEach(m => {
          try { map.removeLayer(m); } catch (e) { /* ignore */ }
        });
      }
      editableMarkersRef.current = [];
      setEditableMarkers([]);
      editablePointsRef.current = [];
      setFinalPolygonRef(null);
      setSelectedMarkerIndices(new Set());
    };

    onPolygonFinalizedRef.current = (zoneId: string, points: L.LatLng[], polygon: L.Polygon) => {
      if (!map) return;
      activeZoneIdRef.current = zoneId;
      const editablePoints = [...points];
      editablePointsRef.current = editablePoints;
      setFinalPolygonRef(polygon);

      const markers: L.Marker[] = [];
      editablePoints.forEach((point, index) => {
        const marker = createEditableMarker(point, index, editablePoints, polygon, false, zoneId);
        marker.addTo(map);
        markers.push(marker);
      });
      editableMarkersRef.current = markers;
      setEditableMarkers(markers);
      setSelectedMarkerIndices(new Set());
    };
  }, [map, editableMarkersRef, editablePointsRef, activeZoneIdRef, setEditableMarkers, setFinalPolygonRef, setSelectedMarkerIndices, createEditableMarker]);

  // OSM overlay hook - pass styleKey to avoid duplicate fingerprint calculation
  const { osmOverlay, layerMapRef } = useOSMOverlay(
    map,
    osmData,
    activeStyle,
    styleKey,
    colorOverrides,
    useOfflineMode,
    showPOI,
    handleElementClick,
    showHouseNumbers
  );

  // Context rectangle hook
  useContextRectangle(map, multiZoneState.contextBounds, onUpdateContextBounds);

  // Export options object for the export hook
  const exportOptions: ExportOptions = useMemo(() => ({
    forceAllLabels,
    borderColor: exportBorderColor,
    exteriorOverlay,
    exteriorOverlayOpacity,
    showPOI,
    showCompass,
    maxExportSizeEnabled,
    maxExportSizeKB,
    minQualityPercent,
    showHouseNumbers,
    kmlAlongside,
  }), [forceAllLabels, exportBorderColor, exteriorOverlay, exteriorOverlayOpacity, showPOI, showCompass, maxExportSizeEnabled, maxExportSizeKB, minQualityPercent, showHouseNumbers, kmlAlongside]);

  // Export hook
  const {
    isExporting,
    exportFormat,
    lastExportedFile,
    setExportFormat,
    handleExport,
    previewSvg,
  } = useExport(map, multiZoneState, activeStyle, exportOptions, colorOverrides, useOfflineMode, setStatusMessage);

  // --- END EXTRACTED HOOKS ---

  // Keep exteriorMask ref in sync (other refs are handled by hooks)
  useEffect(() => {
    exteriorMaskRef.current = exteriorMask;
  }, [exteriorMask]);

  // Comprehensive cleanup effect for all Leaflet layers on unmount (prevents memory leaks)
  useEffect(() => {
    return () => {
      if (!map) return;
      // Cleanup polygon markers (use refs to get current values)
      polygonMarkersRef.current.forEach(m => {
        try { map.removeLayer(m); } catch (e) { /* ignore */ }
      });
      // Cleanup editable markers
      editableMarkersRef.current.forEach(m => {
        try { map.removeLayer(m); } catch (e) { /* ignore */ }
      });
      // Cleanup temp polygon (use ref)
      if (tempPolygonRef.current) {
        try { map.removeLayer(tempPolygonRef.current); } catch (e) { /* ignore */ }
      }
      // Cleanup exterior mask (use ref)
      if (exteriorMaskRef.current) {
        try { map.removeLayer(exteriorMaskRef.current); } catch (e) { /* ignore */ }
      }
      // Cleanup color polygon elements (use refs to get current values)
      if (colorTempPolygonRef.current) {
        try { map.removeLayer(colorTempPolygonRef.current); } catch (e) { /* ignore */ }
      }
      colorPolygonMarkersRef.current.forEach(m => {
        try { map.removeLayer(m); } catch (e) { /* ignore */ }
      });
      // Context rectangle cleanup is handled by useContextRectangle hook
      // Cleanup zone polygons (remove event listeners first)
      zonePolygonsRef.current.forEach(polygon => {
        polygon.off();
        try { map.removeLayer(polygon); } catch (e) { /* ignore */ }
      });
      zonePolygonsRef.current.clear();
      // Cleanup search marker
      if (searchMarkerRef.current) {
        searchMarkerRef.current.remove();
        searchMarkerRef.current = null;
      }
      // Clear module-level caches to prevent memory leaks
      clearAllCaches();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map]); // Only depend on map to run cleanup once on unmount

  // Sync export border color with theme's border color when theme changes
  useEffect(() => {
    setExportBorderColor(activeStyle.borderColor);
  }, [activeStyle.borderColor]);

  // Keep activeZoneIdRef in sync with state (for marker drag callbacks)
  useEffect(() => {
    activeZoneIdRef.current = multiZoneState.activeZoneId;
  }, [multiZoneState.activeZoneId]);

  // Keyboard shortcut: Delete/Backspace to delete active zone or remove last point while drawing
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      // Don't trigger if we're in an input field
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;

      // Escape closes context menu
      if (e.key === 'Escape' && contextMenu) {
        setContextMenu(null);
        return;
      }

      // Escape cancels the zone being drawn; the other zones stay
      if (e.key === 'Escape' && isDrawing && map) {
        polygonMarkersRef.current.forEach(marker => map.removeLayer(marker));
        if (tempPolygonRef.current) map.removeLayer(tempPolygonRef.current);
        setPolygonPoints([]);
        setPolygonMarkers([]);
        setTempPolygon(null);
        setIsDrawing(false);
        map.dragging.enable();
        setStatusMessage('Dessin annulé.');
        return;
      }

      // Handle Delete/Backspace
      if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault();

        // If drawing, remove last point (use refs to avoid effect re-runs)
        if (isDrawing && map) {
          const currentPoints = polygonPointsRef.current;
          const currentMarkers = polygonMarkersRef.current;
          const currentTempPolygon = tempPolygonRef.current;

          if (currentPoints.length > 0) {
            // Remove last marker
            const lastMarker = currentMarkers[currentMarkers.length - 1];
            if (lastMarker) {
              map.removeLayer(lastMarker);
            }

            // Remove last point
            const newPoints = currentPoints.slice(0, -1);
            const newMarkers = currentMarkers.slice(0, -1);
            setPolygonPoints(newPoints);
            setPolygonMarkers(newMarkers);

            // Update temp polygon
            if (currentTempPolygon) {
              map.removeLayer(currentTempPolygon);
            }
            if (newPoints.length >= 2) {
              const newTempPolygon = L.polygon(newPoints, {
                color: '#3b82f6',
                weight: 2,
                fillColor: '#3b82f6',
                fillOpacity: 0.15,
                dashArray: '5, 5',
                pane: 'zonePane',
              });
              newTempPolygon.addTo(map);
              setTempPolygon(newTempPolygon);
            } else {
              setTempPolygon(null);
            }

            if (newPoints.length === 0) {
              // No more points, exit drawing mode
              setIsDrawing(false);
              map.dragging.enable();
              setStatusMessage('Dessin annulé.');
            } else {
              setStatusMessage(`Point supprimé. ${newPoints.length} point(s) restant(s).`);
            }
          } else {
            // No points, just exit drawing mode
            setIsDrawing(false);
            map.dragging.enable();
            setStatusMessage('Dessin annulé.');
          }
          return;
        }

        // If not drawing, delete active zone
        if (multiZoneState.activeZoneId) {
          // Use ref to avoid effect re-runs when zones change
          const zoneCount = zonesLengthRef.current;
          // Clean up editing markers for the active zone
          if (map) {
            editableMarkersRef.current.forEach(m => {
              try { map.removeLayer(m); } catch (err) { /* ignore */ }
            });
            editableMarkersRef.current = [];
            setEditableMarkers([]);
            editablePointsRef.current = [];
            setFinalPolygonRef(null);
          }
          onDeleteZone(multiZoneState.activeZoneId);
          if (zoneCount === 1) {
            setStatusMessage('Toutes les zones ont été supprimées.');
          } else {
            setStatusMessage(`Zone supprimée. ${zoneCount - 1} zone(s) restante(s).`);
          }
        }
      }
    };

    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [isDrawing, multiZoneState.activeZoneId, onDeleteZone, contextMenu, map]);

  // Close context menu when clicking elsewhere
  useEffect(() => {
    if (!contextMenu) return;

    let mounted = true;
    const handleClick = () => setContextMenu(null);
    // Use setTimeout to avoid closing immediately on the same click that opened it
    const timeoutId = setTimeout(() => {
      // Only add listener if component is still mounted (prevents race condition)
      if (mounted) {
        document.addEventListener('click', handleClick);
      }
    }, 0);

    return () => {
      mounted = false;
      clearTimeout(timeoutId);
      document.removeEventListener('click', handleClick);
    };
  }, [contextMenu]);

  // Preferences are now automatically persisted by the usePreference hook

  // Create custom panes and feature group for map
  useEffect(() => {
    if (!map) return;

    // Create custom panes for zone elements to ensure consistent z-ordering
    if (!map.getPane('zonePane')) {
      const zonePane = map.createPane('zonePane');
      zonePane.style.zIndex = '450';  // Above overlay (400) but below markers (600)
    }
    if (!map.getPane('maskPane')) {
      const maskPane = map.createPane('maskPane');
      maskPane.style.zIndex = '445';  // Just below zone pane
    }

    const fg = new L.FeatureGroup();
    fg.addTo(map);
    setDrawnItems(fg);
  }, [map]);

  // While the style is being edited, the zones look as in the SVG export: one outline for
  // overlapping zones, with the export border color and the interior tint of the style
  useEffect(() => {
    if (!map || !isPreviewMode) return;

    const rings = mergeZoneRings(multiZoneState.zones);
    if (rings.length === 0) return;
    const outline = L.polygon(rings, {
      color: exportBorderColor,
      weight: previewStyle.borderWidth,
      opacity: previewStyle.strokeOpacity,
      fillColor: previewStyle.interiorColor,
      fillOpacity: previewStyle.fillOpacity,
      interactive: false,
      pane: 'zonePane',
    });
    outline.addTo(map);
    return () => {
      map.removeLayer(outline);
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map, isPreviewMode, previewStyle, exportBorderColor, zonesFingerprint]);

  // Polygon editing functions are now handled by usePolygonEditing hook

  // Effect to show gray mask outside all zones (multi-zone support)
  // Overlapping zones are merged (mergeZoneRings) so shared areas remain visible
  // Uses zonesFingerprint instead of zones array to prevent unnecessary re-runs
  // when zone references change but coordinates remain the same (performance optimization)
  useEffect(() => {
    if (!map) return;

    let mask: L.Polygon | null = null;

    // Create new mask if we have zones
    const zonesWithCoords = multiZoneState.zones.filter(
      z => z.coordinates && z.coordinates.length >= 3
    );

    if (zonesWithCoords.length > 0) {
      // Create a large outer polygon (covers the world)
      const outerBounds: L.LatLngTuple[] = [
        [-90, -180],
        [-90, 180],
        [90, 180],
        [90, -180],
      ];

      // Overlapping zones are merged so shared areas remain visible
      const innerHoles: L.LatLngTuple[][] = mergeZoneRings(zonesWithCoords);

      // Create polygon with merged holes
      if (innerHoles.length > 0) {
        // Same veil as the exterior overlay of the SVG export
        mask = L.polygon([outerBounds, ...innerHoles], {
          color: 'transparent',
          fillColor: '#000000',
          fillOpacity: exteriorOverlay ? exteriorOverlayOpacity : 0,
          interactive: false,
          pane: 'maskPane',
        });
        mask.addTo(map);
      }
    }

    setExteriorMask(mask);

    return () => {
      if (mask) {
        map.removeLayer(mask);
      }
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map, zonesFingerprint, exteriorOverlay, exteriorOverlayOpacity]);

  // Effect to render zone polygons with visual feedback and interactions
  // Uses zonesFingerprint instead of zones array directly to prevent unnecessary re-runs
  useEffect(() => {
    if (!map || !drawnItems) return;

    const existingPolygons = zonePolygonsRef.current;
    const currentZoneIds = new Set(multiZoneState.zones.map(z => z.id));

    // Remove polygons for zones that no longer exist
    existingPolygons.forEach((polygon, zoneId) => {
      if (!currentZoneIds.has(zoneId)) {
        // Clean up event listeners before removing to prevent memory leaks
        polygon.off();
        try { map.removeLayer(polygon); } catch (e) { /* ignore */ }
        existingPolygons.delete(zoneId);
      }
    });

    const isColorClickMode = !!colorEditMode?.active && colorEditMode.selectionMode === 'click';
    const zonesInteractive = !isDrawing && !isColorClickMode;

    // Create or update polygons for each zone
    multiZoneState.zones.forEach(zone => {
      if (!zone.coordinates || zone.coordinates.length < 3) return;

      const isActive = zone.id === multiZoneState.activeZoneId;
      const points = zone.coordinates.map(
        (coord: number[]) => L.latLng(coord[0], coord[1])
      );

      let polygon = existingPolygons.get(zone.id);

      // Editing look; invisible (but still clickable) while the export look is previewed
      const zoneStyle: L.PathOptions = {
        color: isActive ? '#3b82f6' : '#6b7280',
        weight: isActive ? 2 : 1,
        opacity: isPreviewMode ? 0 : 1,
        fillColor: isActive ? '#3b82f6' : '#6b7280',
        fillOpacity: isPreviewMode ? 0 : (isActive ? 0.1 : 0.05),
      };

      if (!polygon) {
        // Create new polygon - disable interactivity while drawing
        polygon = L.polygon(points, {
          ...zoneStyle,
          pane: 'zonePane',
          interactive: zonesInteractive,
        });
        polygon.addTo(drawnItems);
        existingPolygons.set(zone.id, polygon);
      } else {
        // Update existing polygon style based on active state
        polygon.setStyle(zoneStyle);
        // Update coordinates if they changed
        polygon.setLatLngs(points);
      }
      // Clicks go through zones while drawing and while recoloring by click
      // (to the map, or to the buildings, roads... under the zone)
      polygon.options.interactive = zonesInteractive;
      const element = (polygon as any)._path as HTMLElement | undefined;
      if (element) {
        element.style.pointerEvents = zonesInteractive ? 'auto' : 'none';
      }

      // Always refresh event handlers to avoid stale closures
      // (isDrawing state may have changed)
      polygon.off('click');
      polygon.off('contextmenu');

      // Add click handler to select zone
      polygon.on('click', () => {
        if (!isDrawing) {
          onSetActiveZone(zone.id);
          setStatusMessage(`Zone sélectionnée. Suppr: supprimer. Double-clic: ajouter/supprimer points.`);
        }
      });

      // Add right-click handler to show context menu
      polygon.on('contextmenu', (e: L.LeafletMouseEvent) => {
        if (!isDrawing) {
          L.DomEvent.preventDefault(e.originalEvent);
          setContextMenu({
            x: e.originalEvent.clientX,
            y: e.originalEvent.clientY,
            zoneId: zone.id,
          });
        }
      });
    });

    return () => {
      // Cleanup is handled incrementally above
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map, drawnItems, zonesFingerprint, multiZoneState.activeZoneId, isDrawing, onSetActiveZone, isPreviewMode,
    colorEditMode?.active, colorEditMode?.selectionMode]);

  // Effect to disable OSM overlay interactivity when drawing
  // This allows clicks to pass through to the map for placing polygon points
  useEffect(() => {
    if (!osmOverlay) return;

    osmOverlay.eachLayer((layer: L.Layer) => {
      // Only features that can be recolored are interactive, and none while drawing
      if (!(layer instanceof L.Path)) return;
      layer.options.interactive = !isDrawing && !!(layer as OverlayLayer).editCategory;
      // Also update pointer events via DOM element (for the SVG renderer)
      const element = (layer as any)._path;
      if (element) {
        element.style.pointerEvents = layer.options.interactive ? 'auto' : 'none';
      }
    });
  }, [isDrawing, osmOverlay]);

  // Context rectangle is handled by useContextRectangle hook
  // startDrawing and clearDrawing are provided by usePolygonDrawing hook

  // Export functions are handled by useExport hook

  // Imported zones replace the others, after confirmation when there are some (false: refused)
  const replaceZones = (zones: Zone[], source: string, question: string): boolean => {
    const count = multiZoneState.zones.length;
    const current = count > 1 ? `les ${count} zones actuelles` : 'la zone actuelle';
    if (count > 0 && !window.confirm(question.replace('{current}', current))) return false;
    clearDrawing();
    onReplaceZones(zones);
    const n = zones.length;
    setStatusMessage(`${n} zone${n > 1 ? 's importées' : ' importée'} depuis ${source}`);
    map?.fitBounds(L.latLngBounds(zones.flatMap(zone => zone.coordinates as [number, number][])), { padding: [20, 20] });
    return true;
  };

  // The polygons of a KML file replace the zones (the file is checked before anything is lost)
  const handleOpenKml = async () => {
    const file = await window.electronAPI.openKmlFile();
    if (!file.success || file.content === undefined) {
      if (file.error) setStatusMessage(`Erreur : ${file.error}`);
      return;
    }
    const read = readTerritoryKml(file.content);
    if (!read.ok) {
      setStatusMessage(`Erreur : ${file.fileName} ne peut pas être importé. ${read.message}`);
      return;
    }
    replaceZones(read.zones, file.fileName ?? 'le fichier', `Remplacer {current} et leurs recolorations par celles de ${file.fileName} ?`);
  };

  // Commands of the application menu, and what it may offer
  const exportAs = (format: ExportFormat) => {
    setExportFormat(format);
    handleExport(format);
  };
  const busy = isDrawing || isExporting;
  // The SVG of the export, shown as it is: what the export will be, to the pixel
  const [exportPreview, setExportPreview] = useState<string | null>(null);
  const openExportPreview = async () => {
    if (busy) return;
    setStatusMessage('Préparation de l\'aperçu...');
    try {
      const svg = await previewSvg();
      if (!svg) return;
      setExportPreview(svg);
      setStatusMessage('');
    } catch (error) {
      setStatusMessage(`Erreur: ${error instanceof Error ? error.message : 'aperçu impossible'}`);
    }
  };
  useMenuActions({
    'preview-export': openExportPreview,
    'open-kml': () => { if (!busy) handleOpenKml(); },
    'export-svg': () => exportAs('svg'),
    'export-png': () => exportAs('png'),
    'export-jpeg': () => exportAs('jpeg'),
    'export-pdf': () => exportAs('pdf'),
    'export-kml': () => exportAs('kml'),
    'batch-export': () => setBatchModalOpen(true),
    'local-communes': () => setCommunesModalOpen(true),
    'mcp-config': () => setMcpConfigOpen(true),
    'new-zone': () => { if (!busy && multiZoneState.zones.length < MAX_ZONES) startDrawing(); },
    'simplify-zone': simplifyActiveZone,
    'undo-simplification': undoSimplification,
    'clear-zones': () => { if (!busy) clearDrawing(); },
    'toggle-poi': () => setShowPOI(!showPOI),
    'toggle-compass': () => setShowCompass(!showCompass),
    'toggle-house-numbers': () => updateExportOption('showHouseNumbers', !showHouseNumbers),
  });
  useMenuState({
    hasZones: multiZoneState.zones.length > 0,
    canAddZone: multiZoneState.zones.length < MAX_ZONES,
    hasActiveZone: multiZoneState.activeZoneId !== null,
    canUndoSimplification,
    busy,
    showPOI,
    showCompass,
    showHouseNumbers,
  });

  const handleLocationSelect = (lat: number, lon: number, displayName: string, boundingbox?: [number, number, number, number]) => {
    if (map) {
      if (boundingbox) {
        // Use bounding box to zoom to the appropriate area
        const [south, north, west, east] = boundingbox;
        map.fitBounds([[south, west], [north, east]], { maxZoom: 18, padding: [20, 20] });
      } else {
        // Fallback: center on coordinates with a reasonable zoom level
        map.setView([lat, lon], 16);
      }
      setStatusMessage(`Navigation vers: ${displayName}`);

      // Remove any existing search marker
      if (searchMarkerRef.current) {
        searchMarkerRef.current.remove();
        searchMarkerRef.current = null;
      }

      // Add a red pin marker at the location (Google Maps style)
      const pinIcon = L.divIcon({
        className: 'search-pin-marker',
        html: `<svg width="24" height="36" viewBox="0 0 24 36" xmlns="http://www.w3.org/2000/svg">
          <path d="M12 0C5.4 0 0 5.4 0 12c0 9 12 24 12 24s12-15 12-24c0-6.6-5.4-12-12-12z" fill="#e74c3c" stroke="#c0392b" stroke-width="1"/>
          <circle cx="12" cy="12" r="5" fill="white"/>
        </svg>`,
        iconSize: [24, 36],
        iconAnchor: [12, 36]
      });

      const marker = L.marker([lat, lon], { icon: pinIcon }).addTo(map);

      searchMarkerRef.current = marker;

      // Remove marker on next map click
      const removeMarker = () => {
        if (searchMarkerRef.current) {
          searchMarkerRef.current.remove();
          searchMarkerRef.current = null;
        }
        setStatusMessage('');
        map.off('click', removeMarker);
      };

      map.once('click', removeMarker);
    }
  };

  // Commands of AI clients (MCP): the user sees each of them on the map
  const viewOf = (current: L.Map) => {
    const bounds = current.getBounds();
    const center = current.getCenter();
    return {
      center: { lat: center.lat, lon: center.lng },
      zoom: current.getZoom(),
      bbox: { south: bounds.getSouth(), west: bounds.getWest(), north: bounds.getNorth(), east: bounds.getEast() },
    };
  };
  const notBusy = () => {
    if (busy) throw new Error('Carto est occupé (zone en cours de dessin ou export en cours). Réessayez ensuite.');
  };
  const MAP_OPTIONS = {
    allStreetNames: 'forceAllLabels', exteriorVeil: 'exteriorOverlay', houseNumbers: 'showHouseNumbers',
  } as const;
  useMcpCommands({
    'get-map-state': () => ({
      zones: describeZones(multiZoneState.zones),
      activeZoneId: multiZoneState.activeZoneId,
      maxZones: MAX_ZONES,
      view: map ? viewOf(map) : null,
      options: {
        poi: showPOI, compass: showCompass, houseNumbers: showHouseNumbers, allStreetNames: forceAllLabels,
        exteriorVeil: exteriorOverlay, kmlAlongside,
      },
      busy,
      status: statusMessage,
    }),
    'search-address': ({ query, limit }: { query: string; limit?: number }) => searchPlaces(query, limit ?? 5),
    'find-features': ({ limit, ...query }: FeatureQuery & { limit?: number }) => {
      const found = findFeatures(osmData, multiZoneState.zones, query);
      return {
        total: found.length,
        features: found.slice(0, limit ?? 100),
        ...(osmData ? {} : { note: 'Aucune donnée chargée : placez la vue sur les zones, au zoom 15 au moins.' }),
      };
    },
    'recolor': ({ color, ...query }: FeatureQuery & { color: string }) => {
      if (!onApplyColorOverride) throw new Error('La recoloration n\'est pas disponible.');
      const normalized = normalizeColor(color);
      if (!normalized) throw new Error(`Couleur invalide : ${color}.`);
      if (!osmData) throw new Error('Aucune donnée chargée : placez la vue sur les zones, au zoom 15 au moins.');
      const found = findFeatures(osmData, multiZoneState.zones, query);
      if (found.length === 0) throw new Error('Aucun élément ne correspond (carto_find_features les liste).');
      for (const feature of found) onApplyColorOverride(feature.id, normalized, feature.category, feature.zoneId ?? undefined);
      return { recolored: found.length, color: normalized, ids: found.slice(0, 200).map(feature => feature.id) };
    },
    'set-view': async ({ place, bbox, center, zoom }: {
      place?: string; bbox?: Bbox; center?: { lat: number; lon: number }; zoom?: number;
    }) => {
      if (!map) throw new Error('La carte n\'est pas prête.');
      if (place) {
        const [found] = await searchPlaces(place, 1);
        if (!found) throw new Error(`Lieu introuvable : ${place}.`);
        const box = found.bbox ? [found.bbox.south, found.bbox.north, found.bbox.west, found.bbox.east] as [number, number, number, number] : undefined;
        handleLocationSelect(found.lat, found.lon, found.displayName, box);
        if (zoom !== undefined) map.setZoom(zoom, { animate: false });
        return { place: found.displayName, ...viewOf(map) };
      }
      if (bbox) map.fitBounds([[bbox.south, bbox.west], [bbox.north, bbox.east]], { animate: false, maxZoom: 18 });
      else if (center) map.setView([center.lat, center.lon], zoom ?? map.getZoom(), { animate: false });
      else if (zoom !== undefined) map.setZoom(zoom, { animate: false });
      return viewOf(map);
    },
    'set-zones': ({ mode, ...input }: ZoneInput & { mode: 'replace' | 'append' }) => {
      notBusy();
      const read = zonesFromInput(input);
      if (!read.ok) throw new Error(read.message);
      if (mode === 'append') {
        const total = multiZoneState.zones.length + read.zones.length;
        if (total > MAX_ZONES) throw new Error(`${total} zones : ${MAX_ZONES} au maximum.`);
        read.zones.forEach(zone => onAddZone({ ...zone, id: generateZoneId() }));
        const all = [...multiZoneState.zones, ...read.zones].flatMap(zone => zone.coordinates as [number, number][]);
        map?.fitBounds(L.latLngBounds(all), { padding: [20, 20] });
        setStatusMessage(`${read.zones.length} zone(s) ajoutée(s) par l'assistant IA.`);
        return { zoneCount: total };
      }
      const replaced = replaceZones(read.zones, 'l\'assistant IA',
        'Un assistant IA demande de remplacer {current} et leurs recolorations. Accepter ?');
      if (!replaced) return { cancelled: true, message: 'L\'utilisateur a refusé de remplacer les zones.' };
      return { zoneCount: read.zones.length };
    },
    'clear-zones': () => {
      notBusy();
      if (multiZoneState.zones.length === 0) return { zoneCount: 0 };
      if (!window.confirm('Un assistant IA demande d\'effacer toutes les zones et leurs recolorations. Accepter ?')) {
        return { cancelled: true, message: 'L\'utilisateur a refusé d\'effacer les zones.' };
      }
      clearDrawing();
      setStatusMessage('Zones effacées par l\'assistant IA.');
      return { zoneCount: 0 };
    },
    'set-map-option': ({ option, value }: { option: 'poi' | 'compass' | keyof typeof MAP_OPTIONS; value: boolean }) => {
      if (option === 'poi') setShowPOI(value);
      else if (option === 'compass') setShowCompass(value);
      else if (option in MAP_OPTIONS) updateExportOption(MAP_OPTIONS[option], value);
      else throw new Error(`Option inconnue : ${String(option)}.`);
      return { option, value };
    },
    'export': async ({ format, path, overwrite, kmlAlongside: alongside }: {
      format: ExportFormat; path: string; overwrite: boolean; kmlAlongside?: boolean;
    }) => {
      notBusy();
      if (multiZoneState.zones.length === 0) throw new Error('Aucune zone à exporter : définissez d\'abord des zones.');
      setExportFormat(format);
      const result = await handleExport(format, { path, overwrite, kmlAlongside: alongside });
      if (!result.success) throw new Error(result.error ?? 'Export annulé.');
      return result;
    },
  });

  return (
    <>
      <MapContainer
        center={initialView.center}
        zoom={initialView.zoom}
        style={{ width: '100%', height: '100%' }}
        ref={setMap}
      >
        {/* Persist map view in localStorage */}
        <MapViewPersistence />
        {/* Tiles wait for the saved CARTO key: without a key they carry a watermark */}
        {!isCartoApiKeyLoading && (
          <>
            {/* Base map without labels - our overlay provides the styled content */}
            <TileLayer
              attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors &copy; <a href="https://carto.com/attributions">CARTO</a>'
              url={cartoTileUrl('voyager_nolabels', effectiveCartoKey(cartoApiKey))}
            />
            {/* Labels layer on top - rendered above our custom overlay */}
            <LabelsLayer apiKey={effectiveCartoKey(cartoApiKey)} />
          </>
        )}
      </MapContainer>

      {outdated && (
        <div role="status" style={{
          position: 'absolute', bottom: 24, left: '50%', transform: 'translateX(-50%)', zIndex: 1000, maxWidth: '70%',
          display: 'flex', alignItems: 'center', gap: '10px', padding: '8px 12px', fontSize: '13px',
          background: '#fff8e1', border: '1px solid #f0c36d', borderRadius: '6px', boxShadow: '0 2px 8px rgba(0, 0, 0, 0.15)',
        }}>
          <span>
            Les données hors-ligne de {outdated.names.length <= 2 ? outdated.names.join(' et ') : `${outdated.names[0]} et ${outdated.names.length - 1} autres communes`}
            {' '}ont plus de {outdated.days} jours.
          </span>
          <button type="button" style={{ width: 'auto', padding: '4px 10px', whiteSpace: 'nowrap' }}
            onClick={() => { setOutdated(null); setCommunesModalOpen(true); }}>Actualiser…</button>
          <button type="button" className="icon-button" aria-label="Fermer l'avertissement" onClick={() => setOutdated(null)}>×</button>
        </div>
      )}

      {/* Compass overlay on map */}
      {showCompass && (
        <div className="compass-overlay">
          <div className="compass-circle">
            <div className="compass-arrow-north" />
            <div className="compass-arrow-south" />
            <span className="compass-n">N</span>
          </div>
        </div>
      )}

      <div
        className={`floating-panel tools-panel ${isToolsPanelMinimized ? 'minimized' : ''}`}
        style={{
          position: 'absolute',
          top: 20,
          right: 20,
          zIndex: 1000,
          background: 'white',
          padding: isToolsPanelMinimized ? '10px 12px' : '15px',
          borderRadius: '8px',
          boxShadow: '0 2px 10px rgba(0,0,0,0.1)',
          width: isToolsPanelMinimized ? 'auto' : '280px',
        }}
      >
        <div className="panel-header">
          <span className="panel-title">Outils</span>
          <button
            className="minimize-btn"
            onClick={() => setIsToolsPanelMinimized(!isToolsPanelMinimized)}
            title={isToolsPanelMinimized ? 'Agrandir' : 'Réduire'}
          >
            <svg viewBox="0 0 24 24" fill="none" strokeWidth="2" strokeLinecap="round">
              <line x1="5" y1="12" x2="19" y2="12" />
            </svg>
          </button>
        </div>

        {!isToolsPanelMinimized && (
          <div className="panel-body">
            {!isCartoApiKeyLoading && (
              <CartoKeyField apiKey={cartoApiKey} hasBuiltInKey={hasBuiltInCartoKey()} onSave={setCartoApiKey} />
            )}

            <AddressSearch onLocationSelect={handleLocationSelect} />

            <div className="drawing-tools">
              <button onClick={startDrawing} disabled={isDrawing || multiZoneState.zones.length >= MAX_ZONES}>
                {isDrawing ? 'Dessiner...' : `Nouvelle zone (${multiZoneState.zones.length}/${MAX_ZONES})`}
              </button>
            </div>

            {multiZoneState.activeZoneId && !isDrawing && (
              <div style={{ marginTop: '10px' }}>
                <button
                  onClick={applyRoundingToSelected}
                  disabled={selectedMarkerIndices.size < 2}
                  style={{
                    width: '100%',
                    background: selectedMarkerIndices.size >= 2 ? '#f59e0b' : undefined,
                    borderColor: selectedMarkerIndices.size >= 2 ? '#d97706' : undefined,
                  }}
                >
                  Arrondir ({selectedMarkerIndices.size} pts)
                </button>
                <div style={{ fontSize: '11px', color: '#666', marginTop: '4px' }}>
                  Ctrl+clic pour sélectionner des points consécutifs
                </div>
                <button
                  onClick={simplifyActiveZone}
                  title="Retire les points qui s'écartent du contour de moins de 2 pixels au zoom actuel"
                  style={{ width: '100%', marginTop: '8px' }}
                >
                  Simplifier le contour
                </button>
                {canUndoSimplification && (
                  <button onClick={undoSimplification} style={{ width: '100%', marginTop: '4px' }}>
                    Annuler la simplification
                  </button>
                )}
              </div>
            )}

            <label style={{
              display: 'flex',
              alignItems: 'center',
              gap: '8px',
              marginTop: '10px',
              fontSize: '13px',
              cursor: 'pointer',
            }}>
              <input
                type="checkbox"
                checked={forceAllLabels}
                onChange={(e) => updateExportOption('forceAllLabels', e.target.checked)}
                style={{ cursor: 'pointer' }}
              />
              Forcer tous les noms de rues
            </label>

            <label style={{ display: 'flex', alignItems: 'center', gap: '8px', marginTop: '8px', fontSize: '13px', cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={showHouseNumbers}
                onChange={(e) => updateExportOption('showHouseNumbers', e.target.checked)}
                style={{ cursor: 'pointer' }}
              />
              Numéros des bâtiments
            </label>

            <label style={{
              display: 'flex',
              alignItems: 'center',
              gap: '8px',
              marginTop: '8px',
              fontSize: '13px',
              cursor: 'pointer',
            }}>
              <input
                type="checkbox"
                checked={exteriorOverlay}
                onChange={(e) => updateExportOption('exteriorOverlay', e.target.checked)}
                style={{ cursor: 'pointer' }}
              />
              Voile gris extérieur
            </label>

            {exteriorOverlay && (
              <div style={{ marginTop: '6px', marginLeft: '24px' }}>
                <label style={{ fontSize: '12px', color: '#666' }}>
                  Opacité: {(exteriorOverlayOpacity * 100).toFixed(0)}%
                </label>
                <input
                  type="range"
                  min="0.1"
                  max="0.8"
                  step="0.05"
                  value={exteriorOverlayOpacity}
                  onChange={(e) => updateExportOption('exteriorOverlayOpacity', parseFloat(e.target.value))}
                  style={{ width: '100%', marginTop: '4px' }}
                />
              </div>
            )}

            <label style={{
              display: 'flex',
              alignItems: 'center',
              gap: '8px',
              marginTop: '8px',
              fontSize: '13px',
              cursor: 'pointer',
            }}>
              <input
                type="checkbox"
                checked={maxExportSizeEnabled}
                onChange={(e) => updateExportOption('maxExportSizeEnabled', e.target.checked)}
                style={{ cursor: 'pointer' }}
              />
              Taille max export
            </label>

            {maxExportSizeEnabled && (
              <div style={{ marginTop: '6px', marginLeft: '24px' }}>
                <label style={{ fontSize: '12px', color: '#666', display: 'flex', alignItems: 'center', gap: '6px' }}>
                  <input
                    type="number"
                    min="50"
                    max="5000"
                    step="50"
                    value={maxExportSizeKB}
                    onChange={(e) => updateExportOption('maxExportSizeKB', Math.max(50, parseInt(e.target.value) || 200))}
                    style={{ width: '70px', padding: '4px', borderRadius: '4px', border: '1px solid #ccc' }}
                  />
                  Ko
                </label>
                <div style={{ marginTop: '8px' }}>
                  <label style={{ fontSize: '12px', color: '#666' }}>
                    Qualité min: {minQualityPercent || 25}%
                  </label>
                  <input
                    type="range"
                    min="10"
                    max="100"
                    step="5"
                    value={minQualityPercent || 25}
                    onChange={(e) => updateExportOption('minQualityPercent', parseInt(e.target.value))}
                    style={{ width: '100%', marginTop: '4px' }}
                  />
                </div>
              </div>
            )}

            <div style={{ marginTop: '10px', fontSize: '13px' }}>
              <label style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                Couleur bordure:
                <input
                  type="color"
                  value={exportBorderColor}
                  onChange={(e) => setExportBorderColor(e.target.value)}
                  style={{ cursor: 'pointer', width: '40px', height: '24px', border: '1px solid #ccc', borderRadius: '4px' }}
                />
              </label>
            </div>

            <div style={{ display: 'flex', gap: '6px', marginTop: '10px', alignItems: 'center' }}>
              <select
                value={exportFormat}
                onChange={(e) => setExportFormat(e.target.value as ExportFormat)}
                style={{
                  flex: 1,
                  padding: '8px 10px',
                  borderRadius: '4px',
                  border: '1px solid #ccc',
                  fontSize: '13px',
                  cursor: 'pointer',
                }}
              >
                <option value="svg">SVG</option>
                <option value="png">PNG</option>
                <option value="jpeg">JPEG</option>
                <option value="pdf">PDF (géoréférencé)</option>
                <option value="kml">KML (zones)</option>
              </select>
              <button
                onClick={() => handleExport()}
                disabled={multiZoneState.zones.length === 0 || isExporting}
                style={{ flex: 1 }}
              >
                {isExporting ? 'Export...' : 'Exporter'}
              </button>
            </div>
            <button
              onClick={openExportPreview}
              disabled={multiZoneState.zones.length === 0 || busy}
              title="Montre l'image exacte que l'export enregistrera"
              style={{ width: '100%', marginTop: '8px' }}
            >
              Aperçu avant export
            </button>

            {exportFormat !== 'kml' && (
              <label
                title="Écrit aussi les zones en KML à côté du fichier exporté, avec le même nom"
                style={{ display: 'flex', alignItems: 'center', gap: '8px', marginTop: '8px', fontSize: '13px', cursor: 'pointer' }}
              >
                <input
                  type="checkbox"
                  checked={kmlAlongside}
                  onChange={(e) => updateExportOption('kmlAlongside', e.target.checked)}
                  style={{ cursor: 'pointer' }}
                />
                Joindre le KML des zones
              </label>
            )}

            {lastExportedFile && (
              <button
                onClick={() => window.electronAPI?.openFile(lastExportedFile.path)}
                className="secondary"
                style={{ width: '100%', marginTop: '10px', fontSize: '12px' }}
              >
                Ouvrir {lastExportedFile.name}
              </button>
            )}

            {statusMessage && (
              <div className={`status-message ${statusMessage.includes('Erreur') ? 'error' : ''}`}>
                {statusMessage}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Context menu for zone deletion */}
      {contextMenu && (
        <div
          className="zone-context-menu"
          style={{
            position: 'fixed',
            left: contextMenu.x,
            top: contextMenu.y,
            zIndex: 2000,
            background: 'white',
            borderRadius: '4px',
            boxShadow: '0 2px 10px rgba(0,0,0,0.2)',
            padding: '4px 0',
            minWidth: '150px',
          }}
        >
          <button
            className="context-menu-item"
            onClick={() => {
              const zoneCount = multiZoneState.zones.length;
              const isActiveZone = contextMenu.zoneId === multiZoneState.activeZoneId;
              // Clean up editing markers if deleting the active zone
              if (isActiveZone && map) {
                editableMarkersRef.current.forEach(m => {
                  try { map.removeLayer(m); } catch (err) { /* ignore */ }
                });
                editableMarkersRef.current = [];
                setEditableMarkers([]);
                editablePointsRef.current = [];
                setFinalPolygonRef(null);
              }
              onDeleteZone(contextMenu.zoneId);
              setContextMenu(null);
              if (zoneCount === 1) {
                setStatusMessage('Toutes les zones ont été supprimées.');
              } else {
                setStatusMessage(`Zone supprimée. ${zoneCount - 1} zone(s) restante(s).`);
              }
            }}
            style={{
              display: 'block',
              width: '100%',
              padding: '8px 12px',
              border: 'none',
              background: 'none',
              textAlign: 'left',
              cursor: 'pointer',
              fontSize: '13px',
              color: '#1f2937',
            }}
            onMouseEnter={(e) => (e.currentTarget.style.background = '#f0f0f0')}
            onMouseLeave={(e) => (e.currentTarget.style.background = 'none')}
          >
            Supprimer cette zone
          </button>
        </div>
      )}

      {/* Opened from the menu: shown whatever the state of the tools panel */}
      {exportPreview && <ExportPreviewModal svg={exportPreview} onClose={() => setExportPreview(null)} />}
      {communesModalOpen && <CommunesModal onClose={() => setCommunesModalOpen(false)} />}
      {mcpConfigOpen && <McpConfigModal onClose={() => setMcpConfigOpen(false)} />}
      {batchModalOpen && (
        <BatchExportModal
          style={renderStyle}
          exportOptions={exportOptions}
          onClose={() => setBatchModalOpen(false)}
        />
      )}
    </>
  );
};

export default MapEditor;

