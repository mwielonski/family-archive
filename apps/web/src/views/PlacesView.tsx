import { useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { MapPin, HelpCircle, X, FileText, User } from 'lucide-react';
import { apiFetch } from '../lib/api.js';
import { ConfidenceTag } from '../components/Badges.js';
import { ErrorRetryCard } from '../components/StateFeedback.js';

interface PlaceSummary {
  id: string;
  name: string;
  place_type: string;
  lat: number | null;
  lng: number | null;
  located: boolean;
  coordinate_tier: string | null;
  coordinate_source: string | null;
  coarsened_for_living: boolean;
  notes_md: string;
  total_count: number;
  counts_by_kind: Record<string, number>;
  sides: string[];
  branches: string[];
  person_ids: string[];
}

interface PlaceEntry {
  link_id: string;
  object_type: string;
  object_id: string;
  link_kind: string;
  label: string;
  sublabel: string | null;
  tier: string;
  is_inference: boolean;
  source_citation: string | null;
}

interface PlaceDetail extends PlaceSummary {
  parent_chain: Array<{ id: string; name: string; place_type: string }>;
  entries: PlaceEntry[];
}

interface PlacesResponse {
  located: PlaceSummary[];
  unlocated: PlaceSummary[];
  total_located: number;
  total_unlocated: number;
  facets: {
    kinds: string[];
    people: Array<{ id: string; name: string }>;
  };
}

const KIND_LABELS: Record<string, string> = {
  birth: 'Births',
  marriage: 'Marriages',
  residence: 'Residences',
  death: 'Deaths',
  burial: 'Burials',
  'document-origin': 'Documents',
  event: 'Events',
  other: 'Other',
};

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function PlacesView({
  onOpenPerson,
  onOpenDocument,
}: {
  onOpenPerson: (slug: string) => void;
  onOpenDocument: (docSlug: string) => void;
}) {
  const [data, setData] = useState<PlacesResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [retryKey, setRetryKey] = useState(0);
  const [filterSide, setFilterSide] = useState('');
  const [filterKind, setFilterKind] = useState('');
  const [filterPerson, setFilterPerson] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<PlaceDetail | null>(null);
  const [clusterPlaces, setClusterPlaces] = useState<PlaceSummary[] | null>(null);
  const [zoomTrigger, setZoomTrigger] = useState(0);

  const mapContainerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<L.Map | null>(null);
  const layerRef = useRef<L.LayerGroup | null>(null);

  useEffect(() => {
    setLoading(true);
    setError(null);
    const params = new URLSearchParams();
    if (filterSide) params.set('side', filterSide);
    if (filterKind) params.set('kind', filterKind);
    if (filterPerson) params.set('person', filterPerson);

    apiFetch<PlacesResponse>(`/api/v1/places?${params.toString()}`)
      .then((res) => {
        setData(res);
      })
      .catch((err) => {
        setData(null);
        setError(err instanceof Error ? err.message : 'Unable to load places.');
      })
      .finally(() => setLoading(false));
  }, [filterSide, filterKind, filterPerson, retryKey]);

  useEffect(() => {
    if (!selectedId) {
      setDetail(null);
      return;
    }
    apiFetch<PlaceDetail>(`/api/v1/places/${encodeURIComponent(selectedId)}`)
      .then(setDetail)
      .catch(() => setDetail(null));
  }, [selectedId]);

  // Initialize Leaflet map once (keyless Esri World Topo Map CDN)
  useEffect(() => {
    if (!mapContainerRef.current || mapRef.current) return;
    const map = L.map(mapContainerRef.current, {
      minZoom: 2,
      maxZoom: 18,
      scrollWheelZoom: true,
      zoomControl: true,
    }).setView([45, -35], 3);

    L.tileLayer(
      'https://server.arcgisonline.com/ArcGIS/rest/services/World_Topo_Map/MapServer/tile/{z}/{y}/{x}',
      {
        maxZoom: 18,
        attribution: 'Tiles &copy; Esri &mdash; Esri, DeLorme, NAVTEQ',
      },
    ).addTo(map);

    const group = L.layerGroup().addTo(map);
    map.on('zoomend moveend', () => {
      setZoomTrigger((n) => n + 1);
    });

    const ro = new ResizeObserver(() => map.invalidateSize());
    ro.observe(mapContainerRef.current);

    mapRef.current = map;
    layerRef.current = group;

    return () => {
      ro.disconnect();
      map.remove();
      mapRef.current = null;
      layerRef.current = null;
    };
  }, []);

  // Render zoom-aware numbered clusters from visible located places only (V6)
  useEffect(() => {
    const map = mapRef.current;
    const group = layerRef.current;
    if (!map || !group || !data) return;

    group.clearLayers();
    const located = data.located.filter((p) => p.lat !== null && p.lng !== null);
    if (located.length === 0) return;

    const currentZoom = map.getZoom();
    const clusterRadiusPx = currentZoom >= 11 ? 18 : 48;

    interface Cluster {
      places: PlaceSummary[];
      latSum: number;
      lngSum: number;
      totalCount: number;
      pt: L.Point;
    }

    const clusters: Cluster[] = [];
    for (const p of located) {
      const pt = map.latLngToContainerPoint([p.lat!, p.lng!]);
      const match = clusters.find((c) => c.pt.distanceTo(pt) < clusterRadiusPx);
      if (match) {
        match.places.push(p);
        match.latSum += p.lat!;
        match.lngSum += p.lng!;
        match.totalCount += p.total_count;
      } else {
        clusters.push({
          places: [p],
          latSum: p.lat!,
          lngSum: p.lng!,
          totalCount: p.total_count,
          pt,
        });
      }
    }

    for (const c of clusters) {
      const avgLat = c.latSum / c.places.length;
      const avgLng = c.lngSum / c.places.length;

      if (c.places.length === 1) {
        const place = c.places[0];
        const isSel = place.id === selectedId;
        const size = isSel ? 34 : 28;
        const icon = L.divIcon({
          className: 'places-marker',
          html: `<div style="width:${size}px;height:${size}px;border-radius:999px;background:${isSel ? '#8a2f23' : '#2f6d5d'};color:#fff;font-size:11px;font-weight:700;display:flex;align-items:center;justify-content:center;border:2px solid #fff;box-shadow:0 2px 6px rgba(0,0,0,0.28);cursor:pointer;">${place.total_count}</div>`,
          iconSize: [size, size],
          iconAnchor: [size / 2, size / 2],
        });
        L.marker([avgLat, avgLng], { icon })
          .bindTooltip(`${escapeHtml(place.name)} (${place.total_count})`, { direction: 'top' })
          .on('click', () => {
            setClusterPlaces(null);
            setSelectedId(place.id);
          })
          .addTo(group);
      } else {
        const label = `${c.places.length} places`;
        const icon = L.divIcon({
          className: 'places-cluster',
          html: `<div style="padding:3px 9px;border-radius:999px;background:#8a2f23;color:#fff;font-size:11px;font-weight:700;white-space:nowrap;display:inline-flex;align-items:center;gap:4px;border:2px solid #faf8f4;box-shadow:0 2px 8px rgba(0,0,0,0.32);cursor:pointer;"><span>${label}</span><span style="opacity:0.8;font-weight:500;">· ${c.totalCount}</span></div>`,
          iconSize: [86, 26],
          iconAnchor: [43, 13],
        });
        L.marker([avgLat, avgLng], { icon })
          .bindTooltip(`${c.places.length} places · ${c.totalCount} records`, { direction: 'top' })
          .on('click', () => {
            const bounds = L.latLngBounds(c.places.map((p) => [p.lat!, p.lng!]));
            const sameSpot =
              bounds.getNorthEast().distanceTo(bounds.getSouthWest()) < 50;
            if (sameSpot || map.getZoom() >= 14) {
              setSelectedId(null);
              setClusterPlaces([...c.places].sort((a, b) => b.total_count - a.total_count || a.name.localeCompare(b.name)));
            } else {
              map.fitBounds(bounds, { padding: [48, 48], maxZoom: Math.max(map.getZoom() + 2, 10) });
            }
          })
          .addTo(group);
      }
    }
  }, [data, selectedId, zoomTrigger]);

  // Fit map bounds when filters change
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !data || data.located.length === 0) return;
    const pts = data.located.filter((p) => p.lat !== null && p.lng !== null);
    if (pts.length === 0) return;
    const bounds = L.latLngBounds(pts.map((p) => [p.lat!, p.lng!]));
    map.fitBounds(bounds, { padding: [40, 40], maxZoom: 8 });
  }, [data?.located.length, filterSide, filterKind, filterPerson]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-editorial text-2xl sm:text-3xl font-bold">Family Places</h1>
          <p className="mt-1 text-xs text-[var(--dim)]">
            {data ? `${data.total_located} mapped · ${data.total_unlocated} not yet located` : 'Loading places…'}
            {' · '}Living people&apos;s residence pins use town/city precision.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Filter by side"
            value={filterSide}
            onChange={(e) => setFilterSide(e.target.value)}
            className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1.5 text-xs"
          >
            <option value="">All sides</option>
            <option value="line_a">Line A</option>
            <option value="line_b">Line B</option>
          </select>
          <select
            aria-label="Filter by event kind"
            value={filterKind}
            onChange={(e) => setFilterKind(e.target.value)}
            className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1.5 text-xs"
          >
            <option value="">All event kinds</option>
            {(data?.facets.kinds || []).map((k) => (
              <option key={k} value={k}>
                {KIND_LABELS[k] || k}
              </option>
            ))}
          </select>
          <select
            aria-label="Filter by person"
            value={filterPerson}
            onChange={(e) => setFilterPerson(e.target.value)}
            className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1.5 text-xs max-w-[190px]"
          >
            <option value="">All people</option>
            {(data?.facets.people || []).map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Full-Width Map + Docked Inspector */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        <div className="lg:col-span-8 card-surface overflow-hidden">
          <div ref={mapContainerRef} className="h-[320px] sm:h-[460px] lg:h-[540px] w-full z-0" />
        </div>

        <aside className="lg:col-span-4 space-y-4">
          {error ? (
            <ErrorRetryCard
              title="Could not load places"
              message={error}
              onRetry={() => setRetryKey((k) => k + 1)}
            />
          ) : detail ? (
            <div key={detail.id} className="card-surface panel-enter p-4 space-y-3">
              <div className="flex items-start justify-between gap-2">
                <div>
                  {detail.entries.length > 0 && (
                    <div className="text-[10px] font-semibold uppercase tracking-widest text-[var(--accent)] mb-0.5">
                      {(KIND_LABELS[detail.entries[0].link_kind] || detail.entries[0].link_kind).toUpperCase()} RECORD
                    </div>
                  )}
                  <h2 className="font-editorial text-xl font-bold leading-tight">{detail.name}</h2>
                  {detail.parent_chain.length > 0 && (
                    <p className="text-[11px] text-[var(--dim)] mt-0.5">
                      {detail.parent_chain.map((pc) => pc.name).join(' · ')}
                    </p>
                  )}
                </div>
                <button
                  type="button"
                  aria-label="Close place details"
                  onClick={() => setSelectedId(null)}
                  className="rounded border border-[var(--border)] p-1 text-[var(--dim)] hover:text-[var(--text)] cursor-pointer"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-2 text-xs">
                {detail.coordinate_tier && <ConfidenceTag tier={detail.coordinate_tier} />}
                <span className="text-[var(--dim)]">
                  {detail.total_count} {detail.total_count === 1 ? 'record' : 'records'}
                </span>
                {detail.coarsened_for_living && (
                  <span className="rounded bg-[var(--surface-alt)] px-1.5 py-0.5 text-[10px] text-[var(--dim)]">
                    Town-level pin
                  </span>
                )}
              </div>

              {detail.notes_md && (
                <p className="text-xs leading-relaxed text-[var(--dim)]">{detail.notes_md}</p>
              )}

              {detail.entries.length > 0 && (
                <div className="divide-y divide-[var(--border)] max-h-[300px] overflow-y-auto">
                  {detail.entries.map((e) => (
                    <div key={e.link_id} className="py-2 flex items-start justify-between gap-2 text-xs">
                      <div className="min-w-0">
                        {e.object_type === 'person' ? (
                          <button
                            type="button"
                            onClick={() => onOpenPerson(e.object_id)}
                            className="inline-flex items-center gap-1 font-medium text-[var(--accent)] hover:underline text-left cursor-pointer"
                          >
                            <User className="h-3 w-3 shrink-0" />
                            <span className="truncate">{e.label}</span>
                          </button>
                        ) : e.object_type === 'document' ? (
                          <button
                            type="button"
                            onClick={() => onOpenDocument(e.object_id)}
                            className="inline-flex items-center gap-1 font-medium text-[var(--accent)] hover:underline text-left cursor-pointer"
                          >
                            <FileText className="h-3 w-3 shrink-0" />
                            <span className="truncate">{e.label}</span>
                          </button>
                        ) : (
                          <span className="font-medium">{e.label}</span>
                        )}
                        <div className="text-[10px] text-[var(--dim)] mt-0.5">
                          {KIND_LABELS[e.link_kind] || e.link_kind}
                          {e.is_inference ? ' · inference' : ''}
                          {e.sublabel ? ` · ${e.sublabel}` : ''}
                        </div>
                      </div>
                      <ConfidenceTag tier={e.tier} />
                    </div>
                  ))}
                </div>
              )}

              {detail.coordinate_source && (
                <div className="border-t border-[var(--border)] pt-2 text-[10px] text-[var(--dim)]">
                  <strong>Coordinate source:</strong> {detail.coordinate_source}
                </div>
              )}
            </div>
          ) : clusterPlaces && clusterPlaces.length > 0 ? (
            <div className="card-surface p-4 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="text-xs font-semibold uppercase tracking-widest text-[var(--dim)]">
                  Places in this cluster ({clusterPlaces.length})
                </div>
                <button
                  type="button"
                  onClick={() => setClusterPlaces(null)}
                  className="text-xs text-[var(--dim)] hover:text-[var(--text)] cursor-pointer"
                >
                  Clear
                </button>
              </div>
              <p className="text-[11px] text-[var(--dim)]">
                Multiple records share these map coordinates. Select a place below to view its linked people and records.
              </p>
              <ul className="divide-y divide-[var(--border)] max-h-[300px] overflow-y-auto">
                {clusterPlaces.map((cp) => (
                  <li key={cp.id}>
                    <button
                      type="button"
                      onClick={() => {
                        setClusterPlaces(null);
                        setSelectedId(cp.id);
                      }}
                      className="w-full py-2 text-left text-xs hover:text-[var(--accent)] cursor-pointer flex items-center justify-between gap-2"
                    >
                      <span className="font-medium truncate">{cp.name}</span>
                      <span className="text-[10px] text-[var(--dim)] shrink-0">
                        {cp.total_count} {cp.total_count === 1 ? 'record' : 'records'}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          ) : (
            <div className="card-surface p-5 text-center space-y-2 text-xs text-[var(--dim)]">
              <MapPin className="mx-auto h-6 w-6 text-[var(--accent)]" />
              <p className="font-medium text-[var(--text)]">Select a place or cluster</p>
              <p>Click any numbered cluster to zoom in or list its places, or click a pin to inspect its linked people and records.</p>
            </div>
          )}

          {/* Explicit "Not yet pinned on map" list (never plotted with guessed coordinates, R9) */}
          {data && data.unlocated.length > 0 && (
            <div className="card-surface p-4 space-y-2.5">
              <div className="space-y-1">
                <div className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-widest text-[var(--dim)]">
                  <HelpCircle className="h-3.5 w-3.5 text-[var(--tier-open)]" />
                  Not yet pinned on map ({data.unlocated.length})
                </div>
                <p className="text-[11px] leading-relaxed text-[var(--dim)]">
                  Known addresses and place names from family records that don’t have verified map coordinates yet (we never guess pin locations). Numbers show linked records — click any row to view.
                </p>
              </div>
              <ul className="divide-y divide-[var(--border)] max-h-[240px] overflow-y-auto">
                {data.unlocated.map((u) => (
                  <li key={u.id}>
                    <button
                      type="button"
                      onClick={() => setSelectedId(u.id)}
                      className={`w-full py-2 text-left text-xs hover:text-[var(--accent)] cursor-pointer flex items-center justify-between gap-2 ${
                        selectedId === u.id ? 'text-[var(--accent)]' : ''
                      }`}
                    >
                      <span className="font-medium truncate">{u.name}</span>
                      <span
                        className="text-[10px] text-[var(--dim)] shrink-0"
                        title={`${u.total_count} linked record${u.total_count === 1 ? '' : 's'}`}
                      >
                        {u.total_count} {u.total_count === 1 ? 'record' : 'records'}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {loading && !data && (
            <div className="card-surface p-6 text-center text-xs text-[var(--dim)]">Loading places…</div>
          )}
        </aside>
      </div>
    </div>
  );
}
