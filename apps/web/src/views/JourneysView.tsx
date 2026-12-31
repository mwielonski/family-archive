import { useEffect, useMemo, useState } from 'react';
import {
  MapPin,
  AlertCircle,
  Compass,
  Clock,
  Scale,
  Plane,
  Route as RouteIcon,
  PlusCircle,
  Sparkles,
  CheckCircle2,
  BookOpen,
  HelpCircle,
  X,
  Globe2,
  Columns2,
} from 'lucide-react';
import { apiFetch } from '../lib/api.js';
import { ConfidenceTag } from '../components/Badges.js';
import {
  AtlasMap,
  FAMILY_LINE_META,
  type AtlasViewFocus,
  type GeoPlace,
  type GeoRoute,
} from '../components/AtlasMap.js';

interface DistanceTimeBar {
  label: string;
  duration: string;
  context: string;
  bar_pct: number;
}

interface AgeParallel {
  age: number;
  who: string;
  what: string;
  tier: 'family-known' | 'context' | 'reconstruction';
}

interface GeoCohort {
  id: string;
  label: string;
  anchorYears: string;
  sortOrder: number;
  title: string;
  summaryMd: string;
  vignetteTitle: string;
  vignetteMd: string;
  familyKnownMd: string;
  contextMd: string;
  reconstructionMd: string;
  verifyNextMd: string;
  doNotClaimMd: string;
  distanceTimeJson: DistanceTimeBar[];
  ageParallelsJson: AgeParallel[];
  placeIds: string[];
  personIds: string[];
}

interface GeoDistance {
  id: string;
  fromLabel: string;
  toLabel: string;
  km: number;
  miles: number;
  category: string;
  meaning: string;
  caveat: string;
}

interface RetracingStop {
  id: string;
  base: string;
  nights: string;
  why: string;
  movement: string;
  evidence_tier: string;
  caveats: string;
  highlights: string[];
  place_ids: string[];
}

interface GeoRetracingTrip {
  id: string;
  title: string;
  nightsLabel: string;
  summaryMd: string;
  stopsJson: RetracingStop[];
}

interface GeographyPayload {
  places: GeoPlace[];
  routes: GeoRoute[];
  cohorts: GeoCohort[];
  distances: GeoDistance[];
  retracing_trips: GeoRetracingTrip[];
}

interface JourneyStop {
  id: string;
  sortOrder: number;
  label: string;
  placeName: string;
  placeKind: 'birthplace' | 'home' | 'resting' | 'trip';
  lat: number | null;
  lng: number | null;
  located: boolean;
  datesLabel: string;
  tier: string;
  noteMd: string;
}

interface Journey {
  id: string;
  title: string;
  colorHex: string;
  subjectPersonIds: string[];
  narrativeMd: string;
  sourceRecords: string[];
  stops: JourneyStop[];
}

type SubView = 'atlas' | 'normal-life' | 'compression' | 'retracing' | 'stories';
type AtlasPreset = 'all' | 'europe-origins' | 'known-crossings' | 'american-hubs' | 'open-questions';
type AtlasLayoutMode = AtlasViewFocus | 'split';

function normalizeTier(raw: string): string {
  const lower = raw.toLowerCase();
  if (lower.includes('verified')) return 'record-verified';
  if (lower.includes('family')) return 'family-confirmed';
  return 'open-lead';
}

export function JourneysView({
  onOpenPerson,
  onContribute,
  onAskArchive,
}: {
  onOpenPerson: (slug: string) => void;
  onContribute?: (topic?: string) => void;
  onAskArchive?: (question: string) => void;
}) {
  const [subView, setSubView] = useState<SubView>('atlas');
  const [geo, setGeo] = useState<GeographyPayload | null>(null);
  const [journeys, setJourneys] = useState<Journey[]>([]);
  const [loading, setLoading] = useState(true);

  // Full-width Atlas interactive state
  const [layoutMode, setLayoutMode] = useState<AtlasLayoutMode>('transatlantic');
  const [focusTrigger, setFocusTrigger] = useState(0);
  const [preset, setPreset] = useState<AtlasPreset>('all');
  const [showKnownRoutes, setShowKnownRoutes] = useState(true);
  const [showCandidates, setShowCandidates] = useState(false); // Guardrail: OFF by default
  const [showHistoricalPolity, setShowHistoricalPolity] = useState(true);
  const [selectedPlace, setSelectedPlace] = useState<GeoPlace | null>(null);

  // Normal Life cohort state
  const [activeCohortId, setActiveCohortId] = useState<string>('c1902-1914');

  // Legacy 15 journeys filter
  const [activeJourneyId, setActiveJourneyId] = useState<string>('all');

  useEffect(() => {
    Promise.all([
      apiFetch<GeographyPayload>('/api/v1/geography').catch(() => null),
      apiFetch<{ items: Journey[] }>('/api/v1/journeys').catch(() => ({ items: [] })),
    ])
      .then(([geoRes, journeyRes]) => {
        if (geoRes) {
          setGeo(geoRes);
          if (geoRes.cohorts.length > 0 && !geoRes.cohorts.some((c) => c.id === activeCohortId)) {
            setActiveCohortId(geoRes.cohorts[0].id);
          }
        }
        setJourneys(journeyRes.items);
      })
      .finally(() => setLoading(false));
  }, []);

  const europePlaces = useMemo(
    () => (geo?.places || []).filter((p) => p.regionPanel === 'europe'),
    [geo],
  );
  const americaPlaces = useMemo(
    () => (geo?.places || []).filter((p) => p.regionPanel === 'america'),
    [geo],
  );
  const blankPlaces = useMemo(
    () => (geo?.places || []).filter((p) => p.displayRule === 'side-list-only'),
    [geo],
  );
  const openLeadRingPlaces = useMemo(
    () => (geo?.places || []).filter((p) => p.displayRule === 'hollow' || p.displayRule === 'dotted'),
    [geo],
  );

  const presetHighlightIds = useMemo<string[] | null>(() => {
    if (!geo || preset === 'all') return null;
    if (preset === 'europe-origins') {
      return geo.places
        .filter((p) => p.regionPanel === 'europe' && (p.placeType === 'origin' || p.placeType === 'origin-region'))
        .map((p) => p.id);
    }
    if (preset === 'known-crossings') {
      return ['drogheda', 'liverpool', 'antwerp', 'ellis-island', 'brooklyn'];
    }
    if (preset === 'american-hubs') {
      return geo.places
        .filter((p) => p.regionPanel === 'america' && (p.placeType === 'hub' || p.placeType === 'convergence'))
        .map((p) => p.id);
    }
    if (preset === 'open-questions') {
      return geo.places
        .filter((p) => p.displayRule === 'hollow' || p.displayRule === 'dotted' || p.displayRule === 'side-list-only')
        .map((p) => p.id);
    }
    return null;
  }, [geo, preset]);

  const activeCohort = useMemo(
    () => geo?.cohorts.find((c) => c.id === activeCohortId) || geo?.cohorts[0] || null,
    [geo, activeCohortId],
  );

  const visibleJourneys =
    activeJourneyId === 'all' ? journeys : journeys.filter((j) => j.id === activeJourneyId);

  function handleSelectPreset(nextPreset: AtlasPreset) {
    setPreset(nextPreset);
    if (nextPreset === 'europe-origins') {
      setLayoutMode('europe');
      setFocusTrigger((n) => n + 1);
    } else if (nextPreset === 'american-hubs') {
      setLayoutMode('america');
      setFocusTrigger((n) => n + 1);
    } else if (nextPreset === 'known-crossings' || nextPreset === 'all') {
      setLayoutMode('transatlantic');
      setFocusTrigger((n) => n + 1);
    } else if (nextPreset === 'open-questions') {
      setShowCandidates(true);
      setLayoutMode('europe');
      setFocusTrigger((n) => n + 1);
    }
  }

  function handleChangeFocus(mode: AtlasLayoutMode) {
    setLayoutMode(mode);
    setFocusTrigger((n) => n + 1);
  }

  if (loading) {
    return (
      <div className="py-16 text-center font-editorial text-[var(--dim)]">
        Loading Origins &amp; Journeys atlas…
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Compact Header + Sub-View Tabs on one clean rhythm */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 border-b border-[var(--border)] pb-3">
        <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
          <h1 className="font-editorial text-2xl font-bold">Origins &amp; Journeys</h1>
          <div className="flex flex-wrap gap-1.5">
            {(
              [
                { id: 'atlas', label: 'Atlas & Ports', icon: Compass },
                { id: 'normal-life', label: 'Normal Life (8 Eras)', icon: Clock },
                { id: 'compression', label: 'Compression & Blanks', icon: Scale },
                { id: 'retracing', label: 'Retracing Trips', icon: Plane },
                { id: 'stories', label: `Stories (${journeys.length})`, icon: RouteIcon },
              ] as const
            ).map((tab) => {
              const Icon = tab.icon;
              const active = subView === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setSubView(tab.id)}
                  className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium transition-colors cursor-pointer ${
                    active
                      ? 'bg-[var(--text)] text-[var(--bg)]'
                      : 'border border-[var(--border)] bg-[var(--surface)] text-[var(--dim)] hover:text-[var(--text)]'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  {tab.label}
                </button>
              );
            })}
          </div>
        </div>

        {onAskArchive && (
          <button
            type="button"
            onClick={() =>
              onAskArchive(
                'Summarize where our European branches came from, which departure ports are verified vs. still open, and how close they settled in America.',
              )
            }
            className="inline-flex items-center gap-1.5 self-start lg:self-auto rounded-full border border-[var(--border)] bg-[var(--surface)] px-3 py-1 text-xs font-medium text-[var(--accent)] hover:border-[var(--accent)] cursor-pointer shrink-0"
          >
            <Sparkles className="h-3.5 w-3.5" />
            Ask AI about origins
          </button>
        )}
      </div>

      {/* ================================================================= */}
      {/* SUB-VIEW 1: FULL-WIDTH INTERACTIVE ATLAS & PORTS                  */}
      {/* ================================================================= */}
      {subView === 'atlas' && geo && (
        <div className="space-y-4">
          {/* Unified Full-Width Atlas Frame */}
          <div className="card-surface overflow-hidden">
            {/* Attached Single-Row Toolbar: Start-Here Presets + Layer Toggles */}
            <div className="border-b border-[var(--border)] bg-[var(--surface)] px-4 py-2.5 flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--dim)] mr-1">
                  Start here:
                </span>
                {(
                  [
                    { id: 'all', label: 'Full atlas' },
                    { id: 'europe-origins', label: 'European origins' },
                    { id: 'known-crossings', label: 'Known crossings' },
                    { id: 'american-hubs', label: 'American hubs' },
                    { id: 'open-questions', label: 'Open questions' },
                  ] as const
                ).map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => handleSelectPreset(p.id)}
                    className={`rounded-full px-2.5 py-1 text-xs font-medium cursor-pointer transition-colors ${
                      preset === p.id
                        ? 'bg-[var(--accent)] text-white'
                        : 'border border-[var(--border)] bg-[var(--surface-alt)] text-[var(--dim)] hover:text-[var(--text)]'
                    }`}
                  >
                    {p.label}
                  </button>
                ))}
              </div>

              <div className="flex flex-wrap items-center gap-3.5 text-xs">
                <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={showKnownRoutes}
                    onChange={(e) => setShowKnownRoutes(e.target.checked)}
                    className="accent-[var(--accent)]"
                  />
                  <span>Known crossings</span>
                </label>
                <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={showCandidates}
                    onChange={(e) => setShowCandidates(e.target.checked)}
                    className="accent-[var(--accent)]"
                  />
                  <span>Research candidates</span>
                </label>
                <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={showHistoricalPolity}
                    onChange={(e) => setShowHistoricalPolity(e.target.checked)}
                    className="accent-[var(--accent)]"
                  />
                  <span>Historical polities</span>
                </label>
              </div>
            </div>

            {/* Spacious Map Stage + Floating Focus Switcher + Docked Right Inspector */}
            <div className="relative bg-[var(--surface-alt)]">
              {/* Floating Focus Switcher Pill (Top-Left) */}
              <div className="absolute top-3 left-3 z-[450] flex flex-wrap items-center gap-1 rounded-full border border-[var(--border)] bg-[var(--surface)]/95 backdrop-blur-md p-1 shadow-md">
                {(
                  [
                    { id: 'transatlantic', label: 'Full Sweep', icon: Globe2 },
                    { id: 'europe', label: 'Europe', icon: null },
                    { id: 'america', label: 'North America', icon: null },
                    { id: 'split', label: 'Split View', icon: Columns2 },
                  ] as const
                ).map((opt) => {
                  const active = layoutMode === opt.id;
                  const Icon = opt.icon;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => handleChangeFocus(opt.id)}
                      className={`inline-flex items-center gap-1 rounded-full px-3 py-1 text-xs font-semibold transition-colors cursor-pointer ${
                        active
                          ? 'bg-[var(--text)] text-[var(--bg)]'
                          : 'text-[var(--dim)] hover:text-[var(--text)]'
                      }`}
                    >
                      {Icon && <Icon className="h-3.5 w-3.5" />}
                      {opt.label}
                    </button>
                  );
                })}
              </div>

              {layoutMode === 'split' ? (
                <div className="grid grid-cols-1 lg:grid-cols-2 divide-y lg:divide-y-0 lg:divide-x divide-[var(--border)]">
                  <AtlasMap
                    panel="europe"
                    focusTrigger={focusTrigger}
                    places={europePlaces}
                    allPlaces={geo.places}
                    routes={geo.routes}
                    selectedPlaceId={selectedPlace?.id || null}
                    highlightPlaceIds={presetHighlightIds}
                    showKnownRoutes={showKnownRoutes}
                    showCandidates={showCandidates}
                    showHistoricalPolity={showHistoricalPolity}
                    heightClass="h-[320px] sm:h-[58vh] sm:min-h-[480px] sm:max-h-[720px]"
                    onSelectPlace={setSelectedPlace}
                  />
                  <AtlasMap
                    panel="america"
                    focusTrigger={focusTrigger}
                    places={americaPlaces}
                    allPlaces={geo.places}
                    routes={geo.routes}
                    selectedPlaceId={selectedPlace?.id || null}
                    highlightPlaceIds={presetHighlightIds}
                    showKnownRoutes={showKnownRoutes}
                    showCandidates={showCandidates}
                    showHistoricalPolity={showHistoricalPolity}
                    heightClass="h-[320px] sm:h-[58vh] sm:min-h-[480px] sm:max-h-[720px]"
                    badgeLabel="North America"
                    onSelectPlace={setSelectedPlace}
                  />
                </div>
              ) : (
                <AtlasMap
                  panel={layoutMode}
                  focusTrigger={focusTrigger}
                  places={geo.places}
                  allPlaces={geo.places}
                  routes={geo.routes}
                  selectedPlaceId={selectedPlace?.id || null}
                  highlightPlaceIds={presetHighlightIds}
                  showKnownRoutes={showKnownRoutes}
                  showCandidates={showCandidates}
                  showHistoricalPolity={showHistoricalPolity}
                  heightClass="h-[340px] sm:h-[64vh] sm:min-h-[520px] sm:max-h-[760px]"
                  onSelectPlace={setSelectedPlace}
                />
              )}

              {/* Docked Right-Side Place Inspector Drawer (no scrolling needed!) */}
              {selectedPlace && (
                <aside
                  className="lg:absolute lg:top-3 lg:right-3 lg:bottom-3 lg:w-[380px] z-[460] border-t lg:border border-[var(--border)] lg:rounded-xl bg-[var(--surface)]/97 backdrop-blur-md shadow-xl overflow-y-auto p-4 space-y-3"
                  style={{
                    borderLeftWidth: '4px',
                    borderLeftColor:
                      FAMILY_LINE_META[selectedPlace.familyLine]?.color || 'var(--accent)',
                  }}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="space-y-1">
                      <div className="flex items-center gap-1.5">
                        <MapPin className="h-4 w-4 text-[var(--accent)] shrink-0" />
                        <h2 className="font-editorial text-lg font-bold leading-snug">
                          {selectedPlace.historicalPlace}
                        </h2>
                      </div>
                      {selectedPlace.modernPlace &&
                        selectedPlace.modernPlace !== selectedPlace.historicalPlace && (
                          <div className="text-xs text-[var(--dim)]">
                            Today: <strong className="text-[var(--text)]">{selectedPlace.modernPlace}</strong>
                            {selectedPlace.modernCountry ? `, ${selectedPlace.modernCountry}` : ''}
                          </div>
                        )}
                    </div>
                    <button
                      type="button"
                      aria-label="Close place details"
                      onClick={() => setSelectedPlace(null)}
                      className="rounded-full p-1 text-[var(--dim)] hover:text-[var(--text)] hover:bg-[var(--surface-alt)] cursor-pointer"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <ConfidenceTag tier={normalizeTier(selectedPlace.evidenceTier)} />
                    {selectedPlace.displayRule === 'hollow' && (
                      <span className="rounded-full border border-[var(--border)] bg-[var(--surface-alt)] px-2 py-0.5 text-[10px] font-semibold uppercase text-[var(--dim)]">
                        Hollow ring
                      </span>
                    )}
                    {selectedPlace.displayRule === 'side-list-only' && (
                      <span className="rounded-full border border-dashed border-[var(--border)] bg-[var(--surface-alt)] px-2 py-0.5 text-[10px] font-semibold uppercase text-[var(--dim)]">
                        Unpinned
                      </span>
                    )}
                  </div>

                  <div className="text-xs text-[var(--dim)] space-y-0.5">
                    <div>
                      <strong className="text-[var(--text)]">{selectedPlace.personOrLine}</strong>
                    </div>
                    {selectedPlace.historicalPolity && (
                      <div>Historical polity: {selectedPlace.historicalPolity}</div>
                    )}
                    {selectedPlace.storyOrChapter && (
                      <div>Chapter / ref: {selectedPlace.storyOrChapter}</div>
                    )}
                  </div>

                  <p className="text-xs text-[var(--text)] leading-relaxed">{selectedPlace.notes}</p>

                  {selectedPlace.whatWouldProve && (
                    <div className="rounded-lg bg-[var(--surface-alt)] border border-[var(--border)] px-3 py-2.5 text-xs space-y-1">
                      <div className="font-semibold uppercase tracking-wider text-[10px] text-[var(--accent)]">
                        What would prove or narrow this further
                      </div>
                      <p className="text-[var(--text)] leading-relaxed">
                        {selectedPlace.whatWouldProve}
                      </p>
                    </div>
                  )}

                  {selectedPlace.relatedPersonIds.length > 0 && (
                    <div className="flex flex-wrap gap-1.5 pt-1">
                      {selectedPlace.relatedPersonIds.map((pid) => (
                        <button
                          key={pid}
                          type="button"
                          onClick={() => onOpenPerson(pid)}
                          className="rounded-full border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1 text-xs font-medium text-[var(--accent)] hover:border-[var(--accent)] cursor-pointer capitalize"
                        >
                          View {pid.replace(/-/g, ' ')}
                        </button>
                      ))}
                    </div>
                  )}

                  {onContribute && (
                    <button
                      type="button"
                      onClick={() => onContribute(selectedPlace.historicalPlace)}
                      className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--surface-alt)] px-3 py-2 text-xs font-medium text-[var(--text)] hover:border-[var(--accent)] cursor-pointer"
                    >
                      <PlusCircle className="h-3.5 w-3.5 text-[var(--accent)]" />
                      Have a photo or record? Contribute
                    </button>
                  )}

                  {selectedPlace.source && (
                    <div className="border-t border-dashed border-[var(--border)] pt-2 text-[11px] text-[var(--dim)]">
                      Source: {selectedPlace.source}
                    </div>
                  )}
                </aside>
              )}
            </div>

            {/* Integrated Compact Bottom Legend Strip */}
            <div className="border-t border-[var(--border)] bg-[var(--surface)] px-4 py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs text-[var(--dim)]">
              <div className="flex flex-wrap items-center gap-4">
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-3 w-3 rounded-full bg-[var(--text)] inline-block" />
                  <strong>Solid</strong> = Verified / confirmed
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-3 w-3 rounded-full border-2 border-[var(--text)] bg-[var(--surface)] inline-block" />
                  <strong>Hollow</strong> = Open lead / district
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-3 w-3 rounded-full border-2 border-dashed border-[var(--text)] bg-[var(--surface)] inline-block" />
                  <strong>Dotted</strong> = Candidate
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-3 w-4 rounded-sm bg-[var(--status-forest)]/20 border border-dashed border-[#2f6d5d] inline-block" />
                  <strong>Wash</strong> = Region only
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-3">
                {Object.entries(FAMILY_LINE_META).map(([key, meta]) => (
                  <span key={key} className="inline-flex items-center gap-1">
                    <span
                      className="inline-flex h-4 w-4 items-center justify-center rounded-full text-[10px] font-bold text-white"
                      style={{ backgroundColor: meta.color }}
                    >
                      {meta.short}
                    </span>
                    <span>{meta.label}</span>
                  </span>
                ))}
              </div>
            </div>
          </div>

          {/* Below-the-Atlas Context Row: Crossings + 5 Unpinned Blanks */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="card-surface p-4 space-y-3">
              <h3 className="font-editorial text-lg font-semibold">
                Documented &amp; Candidate Crossings
              </h3>
              <div className="space-y-2.5">
                {geo.routes
                  .filter((rt) => rt.status !== 'candidate' || showCandidates)
                  .map((rt) => (
                    <div
                      key={rt.id}
                      className={`rounded-lg border p-3 text-xs space-y-1 ${
                        rt.status === 'candidate'
                          ? 'border-dashed border-[var(--tier-open)] bg-[var(--tier-open)]/5'
                          : 'border-[var(--border)] bg-[var(--surface-alt)]'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-[var(--text)]">{rt.label}</span>
                        <span className="rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider border border-[var(--border)] bg-[var(--surface)]">
                          {rt.status === 'candidate' ? 'Candidate (dotted)' : 'Known crossing'}
                        </span>
                      </div>
                      <div className="text-[var(--dim)]">
                        {rt.ship} · {rt.datesLabel} · {rt.durationLabel}
                      </div>
                      {rt.conflictNote && <p className="text-[var(--dim)]">{rt.conflictNote}</p>}
                    </div>
                  ))}
              </div>
            </div>

            <div className="card-surface p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h3 className="font-editorial text-lg font-semibold">
                  Not Pinned on the Map ({blankPlaces.length} Blanks)
                </h3>
                <button
                  type="button"
                  onClick={() => setSubView('compression')}
                  className="text-xs font-medium text-[var(--accent)] hover:underline cursor-pointer"
                >
                  Explore all blanks →
                </button>
              </div>
              <p className="text-xs text-[var(--dim)]">
                Intentionally kept off the map (null coordinates) rather than guessing a village or port. Click any row to inspect what record would prove it.
              </p>
              <div className="space-y-2">
                {blankPlaces.map((bp) => (
                  <button
                    key={bp.id}
                    type="button"
                    onClick={() => setSelectedPlace(bp)}
                    className="w-full text-left rounded-lg border border-dashed border-[var(--border)] bg-[var(--surface-alt)] px-3 py-2 hover:border-[var(--accent)] transition-colors cursor-pointer"
                  >
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <strong className="text-[var(--text)]">{bp.personOrLine}</strong>
                      <span className="text-[11px] text-[var(--dim)]">{bp.historicalPlace}</span>
                    </div>
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ================================================================= */}
      {/* SUB-VIEW 2: NORMAL LIFE (8 GENERATIONS)                           */}
      {/* ================================================================= */}
      {subView === 'normal-life' && geo && activeCohort && (
        <div className="space-y-4">
          {/* Horizontal Cohort Selector */}
          <div className="card-surface p-3 overflow-x-auto">
            <div className="flex items-center gap-2 min-w-max">
              {geo.cohorts.map((c, idx) => {
                const active = c.id === activeCohort.id;
                return (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => setActiveCohortId(c.id)}
                    className={`rounded-xl px-3.5 py-2 text-left transition-[transform,opacity,background-color,border-color,box-shadow,width] cursor-pointer border ${
                      active
                        ? 'border-[var(--accent)] bg-[var(--accent)] text-white shadow-sm'
                        : 'border-[var(--border)] bg-[var(--surface-alt)] text-[var(--text)] hover:border-[var(--accent)]'
                    }`}
                  >
                    <div
                      className={`text-[10px] font-semibold uppercase tracking-wider ${
                        active ? 'text-white/80' : 'text-[var(--dim)]'
                      }`}
                    >
                      Era {idx + 1}
                    </div>
                    <div className="text-xs font-bold">{c.label}</div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Wide Auto-Zooming Era Map */}
          <div className="card-surface overflow-hidden">
            <AtlasMap
              panel="transatlantic"
              places={geo.places}
              allPlaces={geo.places}
              routes={geo.routes}
              selectedPlaceId={selectedPlace?.id || null}
              highlightPlaceIds={activeCohort.placeIds}
              autoFitHighlight={true}
              showKnownRoutes={true}
              showCandidates={showCandidates}
              showHistoricalPolity={true}
              heightClass="h-[400px]"
              badgeLabel={`Active Era: ${activeCohort.label} · Auto-framed`}
              onSelectPlace={setSelectedPlace}
            />
          </div>

          {/* Cohort Editorial Vignette with Explicit 3-Tier Evidence Badges */}
          <article className="card-surface p-6 space-y-5 max-w-6xl mx-auto">
            <div className="space-y-1.5">
              <div className="text-xs font-semibold uppercase tracking-widest text-[var(--accent)]">
                {activeCohort.anchorYears} · Normal Life Vignette
              </div>
              <h2 className="font-editorial text-2xl font-bold">{activeCohort.title}</h2>
              <p className="font-editorial text-base text-[var(--dim)] leading-relaxed">
                {activeCohort.summaryMd}
              </p>
            </div>

            <div className="rounded-xl bg-[var(--surface-alt)] border border-[var(--border)] p-4 space-y-2">
              <h3 className="font-editorial text-lg font-semibold">{activeCohort.vignetteTitle}</h3>
              <p className="font-editorial text-base leading-relaxed">{activeCohort.vignetteMd}</p>
            </div>

            {/* 3 Explicit Evidence-Tier Cards */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div className="rounded-xl border border-[var(--tier-verified)]/40 bg-[var(--tier-verified)]/5 p-4 space-y-2">
                <div className="inline-flex items-center gap-1.5 rounded-full bg-[var(--tier-verified)] px-2.5 py-0.5 text-[11px] font-semibold text-white">
                  <CheckCircle2 className="h-3 w-3" />
                  Known about this family
                </div>
                <p className="text-sm leading-relaxed text-[var(--text)]">
                  {activeCohort.familyKnownMd}
                </p>
              </div>

              <div className="rounded-xl border border-[var(--tier-family)]/40 bg-[var(--tier-family)]/5 p-4 space-y-2">
                <div className="inline-flex items-center gap-1.5 rounded-full bg-[var(--tier-family)] px-2.5 py-0.5 text-[11px] font-semibold text-white">
                  <BookOpen className="h-3 w-3" />
                  Documented for place / time / class
                </div>
                <p className="text-sm leading-relaxed text-[var(--text)]">
                  {activeCohort.contextMd}
                </p>
              </div>

              <div className="rounded-xl border border-[var(--tier-open)]/40 bg-[var(--tier-open)]/5 p-4 space-y-2">
                <div className="inline-flex items-center gap-1.5 rounded-full bg-[var(--tier-open)] px-2.5 py-0.5 text-[11px] font-semibold text-white">
                  <HelpCircle className="h-3 w-3" />
                  Plausible reconstruction
                </div>
                <p className="text-sm leading-relaxed text-[var(--text)]">
                  {activeCohort.reconstructionMd}
                </p>
              </div>
            </div>

            {/* Distance-as-Time Bars & At Your Age Parallels */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2">
              {activeCohort.distanceTimeJson.length > 0 && (
                <div className="rounded-xl border border-[var(--border)] bg-[var(--surface-alt)] p-4 space-y-3">
                  <h4 className="text-xs font-semibold uppercase tracking-wider text-[var(--dim)]">
                    Distance Felt as Time
                  </h4>
                  <div className="space-y-3">
                    {activeCohort.distanceTimeJson.map((bar, i) => (
                      <div key={i} className="space-y-1">
                        <div className="flex items-center justify-between text-xs">
                          <span className="font-medium text-[var(--text)]">{bar.label}</span>
                          <span className="font-semibold text-[var(--accent)]">{bar.duration}</span>
                        </div>
                        <div className="h-2 w-full rounded-full bg-[var(--border)] overflow-hidden">
                          <div
                            className="h-full rounded-full bg-[var(--accent)] transition-[transform,opacity,background-color,border-color,box-shadow,width] duration-500"
                            style={{ width: `${Math.max(4, Math.min(100, bar.bar_pct))}%` }}
                          />
                        </div>
                        <div className="text-[11px] text-[var(--dim)]">{bar.context}</div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {activeCohort.ageParallelsJson.length > 0 && (
                <div className="rounded-xl border border-[var(--border)] bg-[var(--surface-alt)] p-4 space-y-3">
                  <h4 className="text-xs font-semibold uppercase tracking-wider text-[var(--dim)]">
                    At Your Age — Generational Lens
                  </h4>
                  <div className="space-y-2.5">
                    {activeCohort.ageParallelsJson.map((ap, i) => (
                      <div key={i} className="flex items-start gap-3">
                        <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--text)] text-[var(--bg)] text-xs font-bold">
                          {ap.age}
                        </span>
                        <div className="text-xs space-y-0.5">
                          <div className="font-semibold text-[var(--text)]">{ap.who}</div>
                          <p className="text-[var(--dim)] leading-relaxed">{ap.what}</p>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 border-t border-dashed border-[var(--border)] pt-4 text-xs">
              {activeCohort.verifyNextMd && (
                <div>
                  <strong className="uppercase tracking-wider text-[var(--accent)]">
                    Verify next:{' '}
                  </strong>
                  <span className="text-[var(--dim)]">{activeCohort.verifyNextMd}</span>
                </div>
              )}
              {activeCohort.doNotClaimMd && (
                <div>
                  <strong className="uppercase tracking-wider text-[var(--dim)]">Guardrail: </strong>
                  <span className="text-[var(--dim)]">{activeCohort.doNotClaimMd}</span>
                </div>
              )}
            </div>
          </article>
        </div>
      )}

      {/* ================================================================= */}
      {/* SUB-VIEW 3: COMPRESSION & HONEST BLANKS                           */}
      {/* ================================================================= */}
      {subView === 'compression' && geo && (
        <div className="space-y-6 max-w-6xl mx-auto">
          <section className="card-surface p-6 space-y-4">
            <div>
              <h2 className="font-editorial text-2xl font-bold">The Scale of Compression</h2>
              <p className="text-sm text-[var(--dim)] mt-0.5">
                How hundreds of kilometers across four European empires compressed into walkable American neighborhoods.
              </p>
            </div>

            <div className="space-y-3">
              {geo.distances.map((d) => {
                const pct = Math.max(
                  4,
                  Math.min(100, (Math.log10(d.km + 1) / Math.log10(1200)) * 100),
                );
                const isCompression = d.category === 'american-compression';
                return (
                  <div
                    key={d.id}
                    className="rounded-xl border border-[var(--border)] bg-[var(--surface-alt)] p-4 space-y-2"
                  >
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <div className="font-medium text-sm text-[var(--text)]">
                        {d.fromLabel} <span className="text-[var(--dim)]">↔</span> {d.toLabel}
                      </div>
                      <div className="text-sm font-bold text-[var(--accent)]">
                        {d.km < 0.2
                          ? `${d.id === 'brooklyn-williamsburg' ? 134 : Math.round(d.km * 1000)} m`
                          : `${d.km.toLocaleString()} km`}{' '}
                        <span className="text-xs font-normal text-[var(--dim)]">
                          ({d.miles < 0.2 ? '440 ft' : `${d.miles} mi`})
                        </span>
                      </div>
                    </div>
                    <div className="h-2.5 w-full rounded-full bg-[var(--border)] overflow-hidden">
                      <div
                        className="h-full rounded-full"
                        style={{
                          width: `${pct}%`,
                          backgroundColor: isCompression ? '#5c8a5c' : '#8a2f23',
                        }}
                      />
                    </div>
                    <p className="text-xs text-[var(--dim)]">{d.meaning}</p>
                    {d.caveat && (
                      <div className="text-[11px] text-[var(--tier-open)] font-medium">Note: {d.caveat}</div>
                    )}
                  </div>
                );
              })}
            </div>
          </section>

          <section className="space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-2">
              <div>
                <h2 className="font-editorial text-2xl font-bold">
                  Blanks We&apos;re Still Working On
                </h2>
                <p className="text-sm text-[var(--dim)]">
                  Five deliberate blank-coordinate origins (never pinned on the map) plus open-lead rings awaiting primary records.
                </p>
              </div>
              {onContribute && (
                <button
                  type="button"
                  onClick={() => onContribute('European origin record')}
                  className="inline-flex items-center gap-1.5 rounded-full bg-[var(--accent)] px-3.5 py-1.5 text-xs font-medium text-white hover:opacity-90 cursor-pointer self-start sm:self-auto"
                >
                  <PlusCircle className="h-3.5 w-3.5" />
                  Submit a clue or document
                </button>
              )}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {[...blankPlaces, ...openLeadRingPlaces].map((p) => (
                <div
                  key={p.id}
                  className={`card-surface p-4 space-y-2.5 ${
                    p.displayRule === 'side-list-only' ? 'border-dashed' : ''
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="text-xs font-semibold uppercase tracking-wider text-[var(--dim)]">
                        {p.displayRule === 'side-list-only'
                          ? 'Unpinned blank (no coordinates)'
                          : p.displayRule === 'dotted'
                            ? 'Dotted candidate'
                            : 'Hollow ring (open lead / district)'}
                      </div>
                      <h3 className="font-editorial text-lg font-bold">{p.personOrLine}</h3>
                      <div className="text-xs text-[var(--dim)]">{p.historicalPlace}</div>
                    </div>
                    <ConfidenceTag tier={normalizeTier(p.evidenceTier)} />
                  </div>
                  <p className="text-xs text-[var(--text)] leading-relaxed">{p.notes}</p>
                  {p.whatWouldProve && (
                    <div className="rounded-lg bg-[var(--surface-alt)] px-3 py-2 text-xs">
                      <strong className="text-[var(--accent)]">Next record to pull: </strong>
                      {p.whatWouldProve}
                    </div>
                  )}
                </div>
              ))}
            </div>
          </section>
        </div>
      )}

      {/* ================================================================= */}
      {/* SUB-VIEW 4: MODERN RETRACING TRIPS                                */}
      {/* ================================================================= */}
      {subView === 'retracing' && geo && (
        <div className="space-y-5 max-w-6xl mx-auto">
          <div className="rounded-xl border-2 border-[var(--tier-family)]/50 bg-[var(--tier-family)]/10 p-4 flex items-start gap-3">
            <Plane className="h-5 w-5 text-[var(--tier-family)] shrink-0 mt-0.5" />
            <div className="space-y-1 text-sm">
              <div className="font-semibold text-[var(--text)]">
                A trip we could take today — not a route any ancestor took
              </div>
              <p className="text-xs text-[var(--dim)] leading-relaxed">
                These itineraries group surviving churches, towns, archives, and departure quays into two practical modern trips. Open-lead stops and museum closures (such as Liverpool Maritime Research Agentum’s 2025–2028 redevelopment) are flagged directly on each stop.
              </p>
            </div>
          </div>

          <div className="space-y-6">
            {geo.retracing_trips.map((trip) => (
              <section key={trip.id} className="card-surface p-6 space-y-5">
                <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-[var(--border)] pb-3">
                  <h2 className="font-editorial text-2xl font-bold">{trip.title}</h2>
                  <span className="rounded-full bg-[var(--surface-alt)] border border-[var(--border)] px-3 py-1 text-xs font-semibold text-[var(--accent)]">
                    {trip.nightsLabel}
                  </span>
                </div>
                <p className="font-editorial text-base text-[var(--dim)] leading-relaxed">
                  {trip.summaryMd}
                </p>

                <div className="space-y-4">
                  {trip.stopsJson.map((stop, idx) => (
                    <div
                      key={stop.id}
                      className="rounded-xl border border-[var(--border)] bg-[var(--surface-alt)] p-4 space-y-3"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="flex items-center gap-2.5">
                          <span className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-[var(--text)] text-[var(--bg)] text-xs font-bold shrink-0">
                            {idx + 1}
                          </span>
                          <div>
                            <h3 className="font-editorial text-lg font-semibold">{stop.base}</h3>
                            <div className="text-xs text-[var(--dim)]">
                              {stop.nights} · {stop.movement}
                            </div>
                          </div>
                        </div>
                        <ConfidenceTag tier={normalizeTier(stop.evidence_tier)} />
                      </div>

                      <p className="text-sm text-[var(--text)] leading-relaxed">{stop.why}</p>

                      {stop.highlights.length > 0 && (
                        <ul className="list-disc pl-5 space-y-1 text-xs text-[var(--text)]">
                          {stop.highlights.map((h, i) => (
                            <li key={i}>{h}</li>
                          ))}
                        </ul>
                      )}

                      {stop.caveats && (
                        <div className="rounded-lg border border-[var(--tier-open)]/40 bg-[var(--tier-open)]/10 px-3 py-2 text-xs text-[var(--text)]">
                          <strong className="text-[var(--tier-open)]">Planning &amp; archive note: </strong>
                          {stop.caveats}
                        </div>
                      )}

                      {stop.place_ids.length > 0 && (
                        <div className="flex flex-wrap gap-1.5 pt-1">
                          {stop.place_ids.map((pid) => {
                            const found = geo.places.find((p) => p.id === pid);
                            if (!found) return null;
                            return (
                              <button
                                key={pid}
                                type="button"
                                onClick={() => {
                                  setSelectedPlace(found);
                                  setLayoutMode(found.regionPanel === 'europe' ? 'europe' : 'america');
                                  setFocusTrigger((n) => n + 1);
                                  setSubView('atlas');
                                }}
                                className="inline-flex items-center gap-1 rounded-full border border-[var(--border)] bg-[var(--surface)] px-2.5 py-0.5 text-[11px] font-medium text-[var(--accent)] hover:border-[var(--accent)] cursor-pointer"
                              >
                                <MapPin className="h-3 w-3" />
                                Show {found.modernPlace || found.historicalPlace} on Atlas
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </section>
            ))}
          </div>
        </div>
      )}

      {/* ================================================================= */}
      {/* SUB-VIEW 5: LEGACY 15 MIGRATION STORIES                           */}
      {/* ================================================================= */}
      {subView === 'stories' && (
        <div className="space-y-5 max-w-6xl mx-auto">
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => setActiveJourneyId('all')}
              className={`rounded-full border px-3 py-1 text-xs font-medium cursor-pointer ${
                activeJourneyId === 'all'
                  ? 'border-[var(--accent)] bg-[var(--accent)] text-white'
                  : 'border-[var(--border)] bg-[var(--surface)] text-[var(--dim)]'
              }`}
            >
              All stories ({journeys.length})
            </button>
            {journeys.map((j) => (
              <button
                key={j.id}
                type="button"
                onClick={() => setActiveJourneyId(j.id)}
                className={`rounded-full border px-3 py-1 text-xs font-medium cursor-pointer ${
                  activeJourneyId === j.id
                    ? 'border-[var(--accent)] bg-[var(--accent)] text-white'
                    : 'border-[var(--border)] bg-[var(--surface)] text-[var(--dim)]'
                }`}
              >
                {j.title}
              </button>
            ))}
          </div>

          <div className="space-y-5">
            {visibleJourneys.map((j) => {
              const unlocated = j.stops.filter((s) => !s.located);
              return (
                <article key={j.id} className="card-surface p-5 space-y-4">
                  <div className="flex items-center gap-2.5">
                    <span
                      className="h-3.5 w-3.5 rounded-full shrink-0"
                      style={{ backgroundColor: j.colorHex }}
                    />
                    <h2 className="font-editorial text-xl font-bold">{j.title}</h2>
                  </div>
                  <p className="font-editorial text-base text-[var(--dim)]">{j.narrativeMd}</p>

                  {j.subjectPersonIds.length > 0 && (
                    <div className="flex flex-wrap gap-2">
                      {j.subjectPersonIds.map((pid) => (
                        <button
                          key={pid}
                          type="button"
                          onClick={() => onOpenPerson(pid)}
                          className="rounded-full border border-[var(--border)] px-2.5 py-0.5 text-xs text-[var(--accent)] hover:border-[var(--accent)] cursor-pointer"
                        >
                          {pid.replace(/-/g, ' ')}
                        </button>
                      ))}
                    </div>
                  )}

                  <ol className="space-y-4 border-l-2 border-[var(--border)] pl-5 ml-2">
                    {j.stops.map((st) => (
                      <li key={st.id} className="relative space-y-1">
                        <span
                          className="absolute -left-[27px] top-1.5 h-3 w-3 rounded-full border-2"
                          style={{
                            backgroundColor: st.located ? j.colorHex : 'var(--surface)',
                            borderColor: j.colorHex,
                          }}
                        />
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="font-medium text-sm">
                            {st.label} · <span className="text-[var(--dim)]">{st.placeName}</span>
                            {st.datesLabel && (
                              <span className="ml-2 text-xs text-[var(--dim)]">
                                ({st.datesLabel})
                              </span>
                            )}
                          </div>
                          <ConfidenceTag tier={st.tier} />
                        </div>
                        <p className="text-sm text-[var(--dim)]">{st.noteMd}</p>
                      </li>
                    ))}
                  </ol>

                  {unlocated.length > 0 && (
                    <div className="rounded-lg bg-[var(--surface-alt)] px-3 py-2 text-xs text-[var(--dim)] flex items-center gap-2">
                      <AlertCircle className="h-3.5 w-3.5 text-[var(--tier-open)] shrink-0" />
                      {unlocated.length} stop(s) intentionally unlocated (R9).
                    </div>
                  )}

                  {j.sourceRecords.length > 0 && (
                    <div className="border-t border-dashed border-[var(--border)] pt-3 text-xs text-[var(--dim)]">
                      <strong className="uppercase tracking-wider">From the record — </strong>
                      {j.sourceRecords.join(' · ')}
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
