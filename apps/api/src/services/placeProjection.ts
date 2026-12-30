import type {
  geoPlaces as geoPlacesTable,
  mediaAssets as mediaAssetsTable,
  persons as personsTable,
  placeLinks as placeLinksTable,
  places as placesTable,
  sources as sourcesTable,
} from '@familytree/schema';
import { isVisibleToAudience, projectSourceForAudience, type Audience } from './unionProjection.js';

type PlaceRow = typeof placesTable.$inferSelect;
type PlaceLinkRow = typeof placeLinksTable.$inferSelect;
type GeoPlaceRow = typeof geoPlacesTable.$inferSelect;
type PersonRow = typeof personsTable.$inferSelect;
type SourceRow = typeof sourcesTable.$inferSelect;
type MediaRow = typeof mediaAssetsTable.$inferSelect;

export interface ProjectedPlaceEntry {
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

export interface ProjectedPlaceSummary {
  id: string;
  name: string;
  place_type: string;
  parent_place_id: string | null;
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
  source_dataset: 'places' | 'geo_places';
}

export interface ProjectedPlaceDetail extends ProjectedPlaceSummary {
  parent_chain: Array<{ id: string; name: string; place_type: string }>;
  entries: ProjectedPlaceEntry[];
}

/**
 * Coarsen coordinates to ~0.05° (~5km / town-city precision) for living people's residences
 * per Spec 1.2-views §7.4 / D-PLACES-GRANULARITY.
 */
function coarsenCoord(val: number): number {
  return Math.round(val * 20) / 20;
}

/**
 * Spec 1.6 D-4 fix: Never expose internal workspace file paths, research memo paths,
 * or client data-file names (e.g. `~/workspace/...`, `journeys.ts`) to viewers.
 */
function sanitizeCitationForViewer(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const cleaned = raw
    .replace(/~\/workspace\/[^\s,;)]+/gi, '')
    .replace(/\/Users\/[^\s,;)]+/gi, '')
    .replace(/Space client data file\s+\S+/gi, 'Compiled family geography records')
    .replace(/\b[a-zA-Z0-9_-]+\.(?:ts|tsx|js|jsx|mjs|cjs|json)\b/g, '')
    .replace(/Research memo:\s*(?=[,;)]|$)/gi, '')
    .replace(/^[—–\-\s,;:]+|[—–\-\s,;:]+$/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
  if (!cleaned) return null;
  if (/^(?:research memo|file|path)$/i.test(cleaned)) return null;
  return cleaned;
}

export function projectPlaces(params: {
  places: PlaceRow[];
  placeLinks: PlaceLinkRow[];
  geoPlaces: GeoPlaceRow[];
  peopleById: Record<string, PersonRow>;
  sourcesById: Record<string, SourceRow>;
  mediaById: Record<string, MediaRow>;
  audience: Audience;
  filters?: { side?: string; kind?: string; person?: string };
}): {
  located: ProjectedPlaceSummary[];
  unlocated: ProjectedPlaceSummary[];
  entriesByPlaceId: Map<string, ProjectedPlaceEntry[]>;
} {
  const { places, placeLinks, geoPlaces, peopleById, sourcesById, mediaById, audience, filters } = params;
  const located: ProjectedPlaceSummary[] = [];
  const unlocated: ProjectedPlaceSummary[] = [];
  const entriesByPlaceId = new Map<string, ProjectedPlaceEntry[]>();

  // 1. Primary path: normalized `places` + `place_links` tables (§7.2)
  const visiblePlaces = places.filter((p) => isVisibleToAudience(p.visibility, audience));
  for (const p of visiblePlaces) {
    const rawLinks = placeLinks.filter(
      (lnk) => lnk.placeId === p.id && isVisibleToAudience(lnk.visibility, audience),
    );

    const entries: ProjectedPlaceEntry[] = [];
    const countsByKind: Record<string, number> = {};
    const sideSet = new Set<string>();
    const branchSet = new Set<string>();
    const personIdSet = new Set<string>();
    let hasLivingResidence = false;

    for (const lnk of rawLinks) {
      const projSrc = projectSourceForAudience(sourcesById[lnk.sourceId], audience);
      if (!projSrc) continue;

      if (filters?.kind && lnk.linkKind !== filters.kind) continue;

      let label = lnk.objectId;
      let sublabel: string | null = null;
      let keep = true;

      if (lnk.objectType === 'person') {
        const person = peopleById[lnk.objectId];
        if (!person || !isVisibleToAudience(person.visibility, audience)) continue;
        if (filters?.side && person.side !== filters.side) keep = false;
        if (filters?.person && person.id !== filters.person) keep = false;
        if (!keep) continue;
        label = person.displayName;
        sublabel = person.branch;
        sideSet.add(person.side);
        branchSet.add(person.branch);
        personIdSet.add(person.id);
        if (person.living && lnk.linkKind === 'residence') {
          hasLivingResidence = true;
        }
      } else if (lnk.objectType === 'document') {
        const media = mediaById[lnk.objectId];
        if (!media || !isVisibleToAudience(media.visibility, audience)) continue;
        if (filters?.person || filters?.side) continue;
        label = media.documentTitle || media.id;
      } else if (filters?.person || filters?.side) {
        continue;
      } else {
        // Never display raw UUIDs in place detail panels (Research Agent UX D1)
        const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(lnk.objectId);
        if (isUuid) {
          const kindLabel = lnk.linkKind.charAt(0).toUpperCase() + lnk.linkKind.slice(1);
          label = `${kindLabel} record`;
          sublabel = projSrc.citation ? projSrc.citation.slice(0, 72) : null;
        }
      }

      entries.push({
        link_id: lnk.id,
        object_type: lnk.objectType,
        object_id: lnk.objectId,
        link_kind: lnk.linkKind,
        label,
        sublabel,
        tier: lnk.tier,
        is_inference: lnk.isInference,
        source_citation: projSrc.citation,
      });
      countsByKind[lnk.linkKind] = (countsByKind[lnk.linkKind] || 0) + 1;
    }

    // If filters are active and zero matching visible entries remain, skip this place (V6)
    if ((filters?.side || filters?.kind || filters?.person) && entries.length === 0) {
      continue;
    }
    // If place had explicit links but ALL were internal, hide it from family view (V6)
    const anyLinksOnPlace = placeLinks.some((lnk) => lnk.placeId === p.id);
    if (anyLinksOnPlace && entries.length === 0) {
      continue;
    }

    const rawLat = p.lat !== null && p.lat !== undefined ? Number(p.lat) : null;
    const rawLng = p.lng !== null && p.lng !== undefined ? Number(p.lng) : null;
    const isLocated = Boolean(p.located && rawLat !== null && rawLng !== null && !Number.isNaN(rawLat) && !Number.isNaN(rawLng));
    const lat = isLocated && rawLat !== null ? (hasLivingResidence ? coarsenCoord(rawLat) : rawLat) : null;
    const lng = isLocated && rawLng !== null ? (hasLivingResidence ? coarsenCoord(rawLng) : rawLng) : null;
    const coordSrc = p.coordinateSourceId ? projectSourceForAudience(sourcesById[p.coordinateSourceId], audience) : null;

    const summary: ProjectedPlaceSummary = {
      id: p.id,
      name: p.name,
      place_type: p.placeType,
      parent_place_id: p.parentPlaceId ?? null,
      lat,
      lng,
      located: isLocated,
      coordinate_tier: isLocated ? p.coordinateTier ?? 'open-lead' : null,
      coordinate_source: sanitizeCitationForViewer(coordSrc?.citation),
      coarsened_for_living: hasLivingResidence,
      notes_md: p.notesMd || '',
      total_count: entries.length,
      counts_by_kind: countsByKind,
      sides: Array.from(sideSet),
      branches: Array.from(branchSet),
      person_ids: Array.from(personIdSet),
      source_dataset: 'places',
    };

    entriesByPlaceId.set(p.id, entries);
    if (isLocated) located.push(summary);
    else unlocated.push(summary);
  }

  // 2. Graceful supplement from existing `geo_places` atlas when normalized `places` is empty
  if (visiblePlaces.length === 0 && geoPlaces.length > 0) {
    for (const gp of geoPlaces) {
      const visiblePeople = (gp.relatedPersonIds || [])
        .map((id) => peopleById[id])
        .filter((person): person is PersonRow => Boolean(person && isVisibleToAudience(person.visibility, audience)));

      if (filters?.person && !visiblePeople.some((vp) => vp.id === filters.person)) continue;
      if (filters?.side && !visiblePeople.some((vp) => vp.side === filters.side)) continue;

      const kindMap: Record<string, string> = {
        birth: 'birth',
        origin: 'birth',
        home: 'residence',
        residence: 'residence',
        port: 'event',
        burial: 'burial',
        resting: 'burial',
        death: 'death',
      };
      const inferredKind =
        Object.entries(kindMap).find(([k]) => gp.placeType.toLowerCase().includes(k))?.[1] || 'event';
      if (filters?.kind && inferredKind !== filters.kind) continue;

      const entries: ProjectedPlaceEntry[] = visiblePeople.map((vp) => ({
        link_id: `geo:${gp.id}:${vp.id}`,
        object_type: 'person',
        object_id: vp.id,
        link_kind: inferredKind,
        label: vp.displayName,
        sublabel: vp.branch,
        tier:
          gp.evidenceTier === 'record-verified'
            ? 'record-verified'
            : gp.evidenceTier === 'family-confirmed'
              ? 'family-confirmed'
              : 'open-lead',
        is_inference: false,
        source_citation: sanitizeCitationForViewer(gp.source),
      }));

      const hasLiving = visiblePeople.some((vp) => vp.living && inferredKind === 'residence');
      const rawLat = gp.lat !== null && gp.lat !== undefined ? Number(gp.lat) : null;
      const rawLng = gp.lng !== null && gp.lng !== undefined ? Number(gp.lng) : null;
      const isLocated = Boolean(
        gp.displayRule !== 'side-list-only' && rawLat !== null && rawLng !== null && !Number.isNaN(rawLat) && !Number.isNaN(rawLng),
      );
      const countsByKind: Record<string, number> = entries.length > 0 ? { [inferredKind]: entries.length } : { [inferredKind]: 1 };

      const summary: ProjectedPlaceSummary = {
        id: `geo:${gp.id}`,
        name: gp.historicalPlace,
        place_type: gp.placeType || 'other',
        parent_place_id: null,
        lat: isLocated && rawLat !== null ? (hasLiving ? coarsenCoord(rawLat) : rawLat) : null,
        lng: isLocated && rawLng !== null ? (hasLiving ? coarsenCoord(rawLng) : rawLng) : null,
        located: isLocated,
        coordinate_tier: isLocated
          ? gp.evidenceTier === 'record-verified'
            ? 'record-verified'
            : gp.evidenceTier === 'family-confirmed'
              ? 'family-confirmed'
              : 'open-lead'
          : null,
        coordinate_source: sanitizeCitationForViewer(gp.source),
        coarsened_for_living: hasLiving,
        notes_md: gp.notes || '',
        total_count: entries.length || 1,
        counts_by_kind: countsByKind,
        sides: Array.from(new Set(visiblePeople.map((vp) => vp.side))),
        branches: Array.from(new Set(visiblePeople.map((vp) => vp.branch))),
        person_ids: visiblePeople.map((vp) => vp.id),
        source_dataset: 'geo_places',
      };
      entriesByPlaceId.set(summary.id, entries);
      if (isLocated) located.push(summary);
      else unlocated.push(summary);
    }
  }

  return { located, unlocated, entriesByPlaceId };
}
