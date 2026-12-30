import { useEffect, useRef } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';

export interface GeoPlace {
  id: string;
  personOrLine: string;
  familyLine: string;
  regionPanel: 'europe' | 'america';
  placeType: string;
  displayRule: 'pin' | 'hollow' | 'dotted' | 'wash' | 'side-list-only';
  historicalPlace: string;
  historicalPolity: string;
  modernPlace: string;
  modernCountry: string;
  lat: number | null;
  lng: number | null;
  evidenceTier: string;
  storyOrChapter: string;
  portRouteStatus: string;
  notes: string;
  whatWouldProve: string;
  source: string;
  relatedPersonIds: string[];
  cohortIds: string[];
}

export interface GeoRoute {
  id: string;
  label: string;
  personOrLine: string;
  familyLine: string;
  fromPlaceId: string | null;
  toPlaceId: string | null;
  mode: string;
  ship: string;
  datesLabel: string;
  durationLabel: string;
  status: string;
  schematic: boolean;
  conflictNote: string;
  source: string;
}

export const FAMILY_LINE_META: Record<
  string,
  { label: string; short: string; color: string }
> = {
  'vance-mercer': { label: 'Vance & Mercer', short: 'W', color: '#8a2f23' },
  'hale-cole-price': { label: 'Hale · Cole · Price', short: 'M', color: '#2f6d5d' },
  reed: { label: 'Reed & Szule', short: 'S', color: '#4d6b8a' },
  'hayes-barker': { label: 'Hayes & Barker', short: 'K', color: '#9c6b26' },
};

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function createMarkerIcon(
  place: GeoPlace,
  isSelected: boolean,
  isDimmed: boolean,
): L.DivIcon {
  const line = FAMILY_LINE_META[place.familyLine] || FAMILY_LINE_META['hale-cole-price'];
  const size = isSelected ? 34 : 26;
  const opacity = isDimmed ? 0.28 : 1;

  if (place.displayRule === 'dotted') {
    const svg = `
      <svg width="${size}" height="${size}" viewBox="0 0 32 32" style="opacity:${opacity};filter:drop-shadow(0 1px 3px rgba(0,0,0,0.3))">
        <circle cx="16" cy="16" r="12" fill="rgba(255,255,255,0.92)" stroke="${line.color}" stroke-width="2.8" stroke-dasharray="3 3" />
        <text x="16" y="20" text-anchor="middle" font-size="11" font-weight="700" fill="${line.color}" font-family="system-ui,sans-serif">${line.short}</text>
      </svg>
    `;
    return L.divIcon({
      html: svg,
      className: 'atlas-custom-marker',
      iconSize: [size, size],
      iconAnchor: [size / 2, size / 2],
    });
  }

  if (place.displayRule === 'hollow') {
    const svg = `
      <svg width="${size}" height="${size}" viewBox="0 0 32 32" style="opacity:${opacity};filter:drop-shadow(0 1px 3px rgba(0,0,0,0.3))">
        <circle cx="16" cy="16" r="12" fill="rgba(255,255,255,0.94)" stroke="${line.color}" stroke-width="3.2" />
        <text x="16" y="20" text-anchor="middle" font-size="11" font-weight="700" fill="${line.color}" font-family="system-ui,sans-serif">${line.short}</text>
      </svg>
    `;
    return L.divIcon({
      html: svg,
      className: 'atlas-custom-marker',
      iconSize: [size, size],
      iconAnchor: [size / 2, size / 2],
    });
  }

  // Solid filled pin for record-verified / family-confirmed
  const stroke = isSelected ? '#1a1815' : '#ffffff';
  const strokeWidth = isSelected ? 3.5 : 2.3;
  const svg = `
    <svg width="${size}" height="${size}" viewBox="0 0 32 32" style="opacity:${opacity};filter:drop-shadow(0 2px 4px rgba(0,0,0,0.32))">
      <circle cx="16" cy="16" r="12.5" fill="${line.color}" stroke="${stroke}" stroke-width="${strokeWidth}" />
      <text x="16" y="20" text-anchor="middle" font-size="11" font-weight="700" fill="#ffffff" font-family="system-ui,sans-serif">${line.short}</text>
    </svg>
  `;
  return L.divIcon({
    html: svg,
    className: 'atlas-custom-marker',
    iconSize: [size, size],
    iconAnchor: [size / 2, size / 2],
  });
}

function buildCurvePoints(
  from: [number, number],
  to: [number, number],
  bend = 0.14,
): [number, number][] {
  const pts: [number, number][] = [];
  const midLat = (from[0] + to[0]) / 2;
  const midLng = (from[1] + to[1]) / 2;
  const dLat = to[0] - from[0];
  const dLng = to[1] - from[1];
  // Bow slightly northward across the North Atlantic
  const ctrlLat = midLat + Math.abs(dLng) * bend + Math.abs(dLat) * 0.05;
  const ctrlLng = midLng - dLat * bend * 0.25;

  const steps = 32;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const inv = 1 - t;
    const lat = inv * inv * from[0] + 2 * inv * t * ctrlLat + t * t * to[0];
    const lng = inv * inv * from[1] + 2 * inv * t * ctrlLng + t * t * to[1];
    pts.push([lat, lng]);
  }
  return pts;
}

export type AtlasViewFocus = 'transatlantic' | 'europe' | 'america';

const FOCUS_BOUNDS: Record<AtlasViewFocus, [[number, number], [number, number]]> = {
  transatlantic: [
    [37.0, -96.0],
    [57.5, 24.5],
  ],
  europe: [
    [45.5, -10.5],
    [57.2, 23.8],
  ],
  america: [
    [38.2, -96.0],
    [44.4, -68.5],
  ],
};

export interface AtlasMapProps {
  panel: AtlasViewFocus;
  focusTrigger?: number;
  places: GeoPlace[];
  allPlaces: GeoPlace[];
  routes: GeoRoute[];
  selectedPlaceId: string | null;
  highlightPlaceIds?: string[] | null;
  autoFitHighlight?: boolean;
  showKnownRoutes: boolean;
  showCandidates: boolean;
  showHistoricalPolity: boolean;
  heightClass?: string;
  badgeLabel?: string;
  onSelectPlace: (place: GeoPlace) => void;
}

export function AtlasMap({
  panel,
  focusTrigger = 0,
  places,
  allPlaces,
  routes,
  selectedPlaceId,
  highlightPlaceIds,
  autoFitHighlight = false,
  showKnownRoutes,
  showCandidates,
  showHistoricalPolity,
  heightClass = 'h-[620px]',
  badgeLabel,
  onSelectPlace,
}: AtlasMapProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const overlayLayerRef = useRef<L.LayerGroup | null>(null);

  // Initialize Leaflet map once
  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const map = L.map(containerRef.current, {
      minZoom: 3,
      maxZoom: 13,
      scrollWheelZoom: true,
      zoomControl: false,
      attributionControl: true,
    });

    L.control.zoom({ position: 'bottomleft' }).addTo(map);

    L.tileLayer(
      'https://server.arcgisonline.com/ArcGIS/rest/services/World_Topo_Map/MapServer/tile/{z}/{y}/{x}',
      {
        maxZoom: 18,
        attribution: 'Tiles &copy; Esri &mdash; Esri, DeLorme, NAVTEQ',
        className: 'atlas-osm-tiles',
      },
    ).addTo(map);

    map.fitBounds(FOCUS_BOUNDS[panel], { padding: [36, 36], animate: false });

    const group = L.layerGroup().addTo(map);
    mapRef.current = map;
    overlayLayerRef.current = group;

    const ro = new ResizeObserver(() => {
      map.invalidateSize();
    });
    ro.observe(containerRef.current);

    return () => {
      ro.disconnect();
      map.remove();
      mapRef.current = null;
      overlayLayerRef.current = null;
    };
  }, []);

  // Fly smoothly whenever the requested region focus changes
  useEffect(() => {
    const map = mapRef.current;
    if (!map || autoFitHighlight) return;
    map.flyToBounds(FOCUS_BOUNDS[panel], {
      padding: [36, 36],
      duration: 0.75,
    });
  }, [panel, focusTrigger, autoFitHighlight]);

  // Auto-fit bounds to highlighted places (used in Normal Life era mode)
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !autoFitHighlight) return;
    const targetIds = new Set(highlightPlaceIds || []);
    const coords: [number, number][] = places
      .filter(
        (p) =>
          targetIds.has(p.id) &&
          p.displayRule !== 'side-list-only' &&
          p.lat !== null &&
          p.lng !== null,
      )
      .map((p) => [p.lat!, p.lng!]);

    if (coords.length >= 2) {
      map.flyToBounds(L.latLngBounds(coords), {
        padding: [52, 52],
        maxZoom: 8,
        duration: 0.7,
      });
    } else if (coords.length === 1) {
      map.flyTo(coords[0], 7, { duration: 0.7 });
    } else {
      map.flyToBounds(FOCUS_BOUNDS.transatlantic, { padding: [36, 36], duration: 0.7 });
    }
  }, [autoFitHighlight, highlightPlaceIds, places]);

  // Render markers, region washes, and continuous/schematic route arcs
  useEffect(() => {
    const group = overlayLayerRef.current;
    if (!group) return;
    group.clearLayers();

    const placesById = new Map(allPlaces.map((p) => [p.id, p]));
    const highlightSet =
      highlightPlaceIds && highlightPlaceIds.length > 0 ? new Set(highlightPlaceIds) : null;

    // 1. Scotland translucent region wash (ZERO pin — matching Part V)
    if (panel === 'europe' || panel === 'transatlantic') {
      const scotland = allPlaces.find((p) => p.id === 'scotland-hale');
      const scotlandDimmed = highlightSet ? !highlightSet.has('scotland-hale') : false;
      const scotlandWash = L.polygon(
        [
          [55.0, -5.2],
          [55.3, -2.1],
          [57.7, -1.9],
          [58.5, -5.1],
          [56.2, -5.8],
        ],
        {
          color: '#2f6d5d',
          weight: 1.3,
          dashArray: '4 4',
          fillColor: '#2f6d5d',
          fillOpacity: scotlandDimmed ? 0.05 : 0.16,
        },
      );
      scotlandWash.bindTooltip(
        '<strong>Scotland (Region Only — No Pin)</strong><br/>Alexander Hale · parish unknown (inference)',
        { sticky: true, direction: 'top' },
      );
      if (scotland) {
        scotlandWash.on('click', () => onSelectPlace(scotland));
      }
      scotlandWash.addTo(group);
    }

    // 2. Wadowice translucent district halo
    const wadowice = places.find((p) => p.id === 'wadowice-district');
    if (
      (panel === 'europe' || panel === 'transatlantic') &&
      wadowice &&
      wadowice.lat !== null &&
      wadowice.lng !== null
    ) {
      const dimmed = highlightSet ? !highlightSet.has(wadowice.id) : false;
      L.circle([wadowice.lat, wadowice.lng], {
        radius: 26000,
        color: '#9c6b26',
        weight: 1.2,
        dashArray: '4 4',
        fillColor: '#9c6b26',
        fillOpacity: dimmed ? 0.04 : 0.14,
        interactive: false,
      }).addTo(group);
    }

    // 3. Curved transatlantic & regional crossing arcs
    for (const rt of routes) {
      if (rt.status === 'candidate' && !showCandidates) continue;
      if (rt.status === 'known' && !showKnownRoutes) continue;
      if (rt.status === 'unknown') continue;

      const fromP = rt.fromPlaceId ? placesById.get(rt.fromPlaceId) : null;
      const toP = rt.toPlaceId ? placesById.get(rt.toPlaceId) : null;
      if (
        !fromP ||
        !toP ||
        fromP.lat === null ||
        fromP.lng === null ||
        toP.lat === null ||
        toP.lng === null
      ) {
        continue;
      }

      const lineColor = FAMILY_LINE_META[rt.familyLine]?.color || '#5b7d9e';
      const isCandidate = rt.status === 'candidate';

      // Unified transatlantic mode OR both endpoints on the same panel -> full continuous curve!
      if (panel === 'transatlantic' || (fromP.regionPanel === panel && toP.regionPanel === panel)) {
        const pts = buildCurvePoints([fromP.lat, fromP.lng], [toP.lat, toP.lng], 0.13);
        const poly = L.polyline(pts, {
          color: lineColor,
          weight: isCandidate ? 2.2 : 3.0,
          dashArray: isCandidate ? '5 7' : undefined,
          opacity: isCandidate ? 0.8 : 0.88,
        });
        poly.bindTooltip(
          `<strong>${escapeHtml(rt.label)}</strong><br/>${escapeHtml(rt.ship)} · ${escapeHtml(rt.datesLabel)} (${escapeHtml(rt.durationLabel)})<br/><em>Schematic crossing — not the ship's track</em>`,
          { sticky: true },
        );
        poly.addTo(group);
      } else if (fromP.regionPanel === panel && toP.regionPanel !== panel) {
        // Split-view Europe departure stub
        const edgeTarget: [number, number] = [fromP.lat - 1.5, -13.5];
        const pts = buildCurvePoints([fromP.lat, fromP.lng], edgeTarget, 0.08);
        const poly = L.polyline(pts, {
          color: lineColor,
          weight: isCandidate ? 2 : 2.6,
          dashArray: isCandidate ? '4 7' : '8 5',
          opacity: 0.8,
        });
        poly.bindTooltip(
          `<strong>${escapeHtml(rt.label)}</strong><br/>${escapeHtml(rt.ship)} · ${escapeHtml(rt.datesLabel)}<br/><em>Transatlantic schematic → America</em>`,
          { sticky: true },
        );
        poly.addTo(group);
      } else if (toP.regionPanel === panel && fromP.regionPanel !== panel) {
        // Split-view America arrival stub
        const edgeOrigin: [number, number] = [toP.lat + 1.2, -66.0];
        const pts = buildCurvePoints(edgeOrigin, [toP.lat, toP.lng], 0.08);
        const poly = L.polyline(pts, {
          color: lineColor,
          weight: isCandidate ? 2 : 2.6,
          dashArray: isCandidate ? '4 7' : '8 5',
          opacity: 0.8,
        });
        poly.bindTooltip(
          `<strong>${escapeHtml(rt.label)}</strong><br/>${escapeHtml(rt.ship)} · ${escapeHtml(rt.datesLabel)}<br/><em>Transatlantic schematic from Europe</em>`,
          { sticky: true },
        );
        poly.addTo(group);
      }
    }

    // 4. Geocoded place markers (NEVER render side-list-only blank rows)
    for (const p of places) {
      if (p.displayRule === 'side-list-only' || p.lat === null || p.lng === null) continue;
      if (p.displayRule === 'dotted' && !showCandidates) continue;

      const isSelected = p.id === selectedPlaceId;
      const isDimmed = highlightSet ? !highlightSet.has(p.id) && !isSelected : false;

      const marker = L.marker([p.lat, p.lng], {
        icon: createMarkerIcon(p, isSelected, isDimmed),
        zIndexOffset: isSelected ? 700 : isDimmed ? 0 : 250,
      });

      const primaryTitle = showHistoricalPolity
        ? p.historicalPlace
        : p.modernPlace || p.historicalPlace;
      const subLabel = showHistoricalPolity
        ? p.historicalPolity || p.modernCountry
        : p.modernCountry;
      const ruleTag =
        p.displayRule === 'hollow'
          ? 'Open lead / district ring'
          : p.displayRule === 'dotted'
            ? 'Candidate only'
            : p.evidenceTier;

      marker.bindTooltip(
        `<div style="min-width:170px">
          <strong>${escapeHtml(primaryTitle)}</strong><br/>
          <span style="opacity:0.78;font-size:11px">${escapeHtml(subLabel)}</span><br/>
          <span style="font-size:11px">${escapeHtml(p.personOrLine)}</span><br/>
          <span style="font-size:10px;opacity:0.7">${escapeHtml(ruleTag)}</span>
        </div>`,
        { direction: 'top', offset: [0, -11] },
      );

      marker.on('click', () => onSelectPlace(p));
      marker.addTo(group);
    }
  }, [
    panel,
    places,
    allPlaces,
    routes,
    selectedPlaceId,
    highlightPlaceIds,
    showKnownRoutes,
    showCandidates,
    showHistoricalPolity,
    onSelectPlace,
  ]);

  // Smooth pan to selected place if it's rendered on this map
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !selectedPlaceId) return;
    const found = places.find((p) => p.id === selectedPlaceId);
    if (
      found &&
      found.lat !== null &&
      found.lng !== null &&
      found.displayRule !== 'side-list-only'
    ) {
      map.panTo([found.lat, found.lng], { animate: true, duration: 0.45 });
    }
  }, [selectedPlaceId, places]);

  return (
    <div className="relative w-full h-full">
      {badgeLabel && (
        <div className="absolute top-3 left-3 z-[400] pointer-events-none">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border)] bg-[var(--surface)]/92 backdrop-blur-sm px-3 py-1 text-[11px] font-semibold uppercase tracking-wider text-[var(--text)] shadow-sm">
            {badgeLabel}
          </span>
        </div>
      )}
      <div ref={containerRef} className={`w-full ${heightClass}`} />
    </div>
  );
}
