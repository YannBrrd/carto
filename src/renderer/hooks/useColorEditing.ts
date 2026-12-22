/**
 * Hook for color editing mode (click and polygon selection)
 */

import { useState, useRef, useEffect, useCallback, useMemo } from 'react';
import L from 'leaflet';
import { ColorEditMode, ElementCategory, RecolorTarget, Zone } from '../types';
import { isPointInPolygon } from '../utils/geometry';
import { collectFeatures, editableFeatures, EditableFeature } from '../utils/features';

// Constants for click detection
const FIRST_POINT_CLICK_THRESHOLD_PX = 15;

export interface UseColorEditingReturn {
  colorPolygonPoints: L.LatLng[];
  colorPolygonMarkers: L.CircleMarker[];
  colorTempPolygon: L.Polygon | null;
  isColorPolygonDrawing: boolean;
  // Refs for cleanup
  colorPolygonMarkersRef: React.MutableRefObject<L.CircleMarker[]>;
  colorTempPolygonRef: React.MutableRefObject<L.Polygon | null>;
  // Element click handler for overlay
  handleElementClick: (wayId: number, category: ElementCategory) => boolean;
}

export function useColorEditing(
  map: L.Map | null,
  osmData: any,
  zones: Zone[],
  colorEditMode: ColorEditMode | undefined,
  onApplyColorOverride: ((targets: RecolorTarget[], color: string) => void) | undefined,
): UseColorEditingReturn {
  const [colorPolygonPoints, setColorPolygonPoints] = useState<L.LatLng[]>([]);
  const [colorPolygonMarkers, setColorPolygonMarkers] = useState<L.CircleMarker[]>([]);
  const [colorTempPolygon, setColorTempPolygon] = useState<L.Polygon | null>(null);
  const [isColorPolygonDrawing, setIsColorPolygonDrawing] = useState(false);

  // Refs for current values (used in event handlers to avoid stale closures)
  const colorPolygonPointsRef = useRef<L.LatLng[]>([]);
  const colorPolygonMarkersRef = useRef<L.CircleMarker[]>([]);
  const colorTempPolygonRef = useRef<L.Polygon | null>(null);
  const colorEditModeRef = useRef(colorEditMode);
  const zonesRef = useRef(zones);
  const onApplyColorOverrideRef = useRef(onApplyColorOverride);
  const osmDataRef = useRef(osmData);

  // Sync refs with values (direct assignment for better perf)
  colorPolygonPointsRef.current = colorPolygonPoints;
  colorPolygonMarkersRef.current = colorPolygonMarkers;
  colorTempPolygonRef.current = colorTempPolygon;
  colorEditModeRef.current = colorEditMode;
  zonesRef.current = zones;
  onApplyColorOverrideRef.current = onApplyColorOverride;
  osmDataRef.current = osmData;

  // Features that can be recolored, by color override key (way id, or minus the relation id)
  const editable = useMemo<Map<number, EditableFeature>>(
    () => (osmData ? editableFeatures(collectFeatures(osmData)) : new Map()),
    [osmData]
  );

  // Id of the zone a point is in (the first one when zones overlap), or null outside every zone.
  // An override belongs to that zone, not to the active one: it goes when that zone is deleted
  const zoneIdOf = useCallback((point: { lat: number; lon?: number; lng?: number }): string | null => {
    const normalizedPoint = { lat: point.lat, lon: point.lon ?? point.lng ?? 0 };
    const zone = zonesRef.current.find(candidate =>
      candidate.coordinates && candidate.coordinates.length >= 3 &&
      isPointInPolygon(normalizedPoint, candidate.coordinates)
    );
    return zone ? zone.id : null;
  }, []);

  // Handle element click for color editing (uses refs for stable callback); returns whether the
  // click recolored the element, otherwise the map gets it (e.g. to place a polygon point)
  const handleElementClick = useCallback((wayId: number, category: ElementCategory): boolean => {
    const mode = colorEditModeRef.current;
    const applyOverride = onApplyColorOverrideRef.current;

    if (!mode?.active || mode.selectionMode !== 'click' || !mode.selectedCategory || !applyOverride) return false;
    if (category !== mode.selectedCategory) return false;

    // Only features whose center is inside a zone can be recolored
    const feature = editable.get(wayId);
    const zoneId = feature && feature.category === category ? zoneIdOf(feature.center) : null;
    if (zoneId === null) return false;

    applyOverride([{ id: wayId, category, zoneId }], mode.selectedColor);
    return true;
  }, [editable, zoneIdOf]);

  // Helper to check if click is near the first point (for color polygon)
  const isNearFirstPointColor = useCallback((latlng: L.LatLng, firstPoint: L.LatLng): boolean => {
    if (!map) return false;
    const p1 = map.latLngToContainerPoint(latlng);
    const p2 = map.latLngToContainerPoint(firstPoint);
    const distance = p1.distanceTo(p2);
    return distance < FIRST_POINT_CLICK_THRESHOLD_PX;
  }, [map]);

  // Finalize color polygon and apply colors to elements inside (using refs)
  const finalizeColorPolygon = useCallback(() => {
    const currentOsmData = osmDataRef.current;
    if (!map || !currentOsmData) return;

    const currentPoints = colorPolygonPointsRef.current;
    const currentMarkers = colorPolygonMarkersRef.current;
    const currentTempPolygon = colorTempPolygonRef.current;
    const mode = colorEditModeRef.current;
    const applyOverride = onApplyColorOverrideRef.current;
    const currentZones = zonesRef.current;

    if (currentPoints.length < 3 || !mode?.selectedCategory || !applyOverride || currentZones.length === 0) return;

    // Remove temp polygon and markers
    if (currentTempPolygon) {
      map.removeLayer(currentTempPolygon);
    }
    currentMarkers.forEach(m => map.removeLayer(m));

    // Create the polygon coordinates for point-in-polygon testing
    const polygonCoords = currentPoints.map(p => [p.lat, p.lng]);
    const category = mode.selectedCategory;

    const targets: RecolorTarget[] = [];
    for (const [id, feature] of editable) {
      if (feature.category !== category) continue;

      // Check if the feature center is in the drawn color polygon and in a zone
      if (!isPointInPolygon(feature.center, polygonCoords)) continue;
      const zoneId = zoneIdOf(feature.center);
      if (zoneId === null) continue;

      targets.push({ id, category, zoneId });
    }
    applyOverride(targets, mode.selectedColor);

    // Reset drawing state
    setColorPolygonPoints([]);
    setColorPolygonMarkers([]);
    setColorTempPolygon(null);
    setIsColorPolygonDrawing(false);
    map.dragging.enable();
  }, [map, editable, zoneIdOf]);

  // Track if polygon mode is active for cleanup
  const isPolygonModeActive = colorEditMode?.active && colorEditMode.selectionMode === 'polygon' && colorEditMode.selectedCategory;

  // Polygon selection for color editing (stable dependencies - uses refs)
  useEffect(() => {
    if (!map || !isPolygonModeActive) {
      // Cleanup if mode changes
      if (map && colorPolygonPointsRef.current.length > 0) {
        colorPolygonMarkersRef.current.forEach(m => {
          try { map.removeLayer(m); } catch (e) { /* ignore */ }
        });
        if (colorTempPolygonRef.current) {
          try { map.removeLayer(colorTempPolygonRef.current); } catch (e) { /* ignore */ }
        }
        setColorPolygonPoints([]);
        setColorPolygonMarkers([]);
        setColorTempPolygon(null);
        setIsColorPolygonDrawing(false);
        map.dragging.enable();
      }
      return;
    }
    if (zonesRef.current.length === 0 || !osmDataRef.current || !onApplyColorOverrideRef.current) {
      return;
    }

    const handleMapClick = (e: L.LeafletMouseEvent) => {
      // Ignore clicks while Ctrl is held (user is panning)
      if (e.originalEvent.ctrlKey) return;

      const clickedPoint = e.latlng;
      const currentPoints = colorPolygonPointsRef.current;
      const currentMarkers = colorPolygonMarkersRef.current;
      const currentTempPolygon = colorTempPolygonRef.current;

      // Check if clicking near first point to close polygon
      if (currentPoints.length >= 3 && isNearFirstPointColor(clickedPoint, currentPoints[0])) {
        finalizeColorPolygon();
        return;
      }

      // Add new point
      const newPoints = [...currentPoints, clickedPoint];
      setColorPolygonPoints(newPoints);
      setIsColorPolygonDrawing(true);

      // Add marker for this point
      const isFirstPoint = newPoints.length === 1;
      const marker = L.circleMarker(clickedPoint, {
        radius: isFirstPoint ? 10 : 6,
        color: isFirstPoint ? '#22c55e' : '#7c3aed',
        fillColor: isFirstPoint ? '#22c55e' : '#7c3aed',
        fillOpacity: 0.8,
        weight: 2,
      });
      marker.addTo(map);
      setColorPolygonMarkers([...currentMarkers, marker]);

      // Update temp polygon
      if (currentTempPolygon) {
        map.removeLayer(currentTempPolygon);
      }
      if (newPoints.length >= 2) {
        const newTempPolygon = L.polygon(newPoints, {
          color: '#7c3aed',
          weight: 2,
          fillColor: '#7c3aed',
          fillOpacity: 0.15,
          dashArray: '5, 5',
        });
        newTempPolygon.addTo(map);
        setColorTempPolygon(newTempPolygon);
      }
    };

    // Enable panning while Ctrl is held
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Control') {
        map.dragging.enable();
      }
    };

    const handleKeyUp = (e: KeyboardEvent) => {
      if (e.key === 'Control') {
        map.dragging.disable();
      }
    };

    map.dragging.disable();
    map.on('click', handleMapClick);
    document.addEventListener('keydown', handleKeyDown);
    document.addEventListener('keyup', handleKeyUp);

    return () => {
      map.off('click', handleMapClick);
      document.removeEventListener('keydown', handleKeyDown);
      document.removeEventListener('keyup', handleKeyUp);
    };
  }, [map, isPolygonModeActive, isNearFirstPointColor, finalizeColorPolygon]);

  return {
    colorPolygonPoints,
    colorPolygonMarkers,
    colorTempPolygon,
    isColorPolygonDrawing,
    colorPolygonMarkersRef,
    colorTempPolygonRef,
    handleElementClick,
  };
}
