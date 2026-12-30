import type {
  claims as claimsTable,
  persons as personsTable,
  sources as sourcesTable,
  treeUnionLayouts as layoutsTable,
  unionChildren as unionChildrenTable,
  unionDisplayOverrides as overridesTable,
  unions as unionsTable,
  Visibility,
} from '@familytree/schema';

export type Audience = 'family' | 'public';

export interface VisibleDate {
  display: string;
  precision: 'day' | 'month' | 'year' | 'circa' | 'before' | 'after';
  sortDate?: string;
}

export interface ProjectedSource {
  id: string;
  citation: string;
  url?: string;
}

export interface UnionChildView {
  personId: string;
  displayName?: string;
  relationship: 'biological' | 'adoptive' | 'step' | 'foster' | 'unknown';
  tier: string;
  isInference: boolean;
  sortOrder: number;
}

export interface UnionLayoutView {
  role: 'direct' | 'attached' | 'collateral' | 'root';
  anchorPersonId?: string;
  anchorUnionId?: string;
  attachmentSide?: 'left' | 'right';
  generation?: number;
  sortOrder: number;
}

export interface UnionView {
  id: string;
  side: 'line_a' | 'line_b';
  branchClass: string;
  unionType: 'marriage' | 'partnership' | 'unknown';
  partnerAId: string | null;
  partnerBId: string | null;
  unknownLabel?: string;
  directChildId?: string | null;
  fatherUnionId?: string | null;
  motherUnionId?: string | null;
  layoutOrder: number;
  start?: {
    ceremonyDate?: VisibleDate;
    ceremonyPlace?: string;
    tier: string;
    isInference: boolean;
    source?: ProjectedSource;
  };
  end?: {
    endDate?: VisibleDate;
    endReason: 'death-of-partner' | 'divorce' | 'annulment' | 'separation' | 'unknown';
    tier: string;
    isInference: boolean;
    source?: ProjectedSource;
  };
  statusForAudience: 'ongoing' | 'ended' | 'unknown';
  displayLine?: string;
  // Backward-compatible aliases derived STRICTLY from audience projection (never raw legacy internal text)
  marriageLine: string;
  childrenText: string;
  noteMd: string;
  children: UnionChildView[];
  layout?: UnionLayoutView;
}

type UnionRow = typeof unionsTable.$inferSelect;
type ClaimRow = typeof claimsTable.$inferSelect;
type SourceRow = typeof sourcesTable.$inferSelect;
type UnionChildRow = typeof unionChildrenTable.$inferSelect;
type PersonRow = typeof personsTable.$inferSelect;
type LayoutRow = typeof layoutsTable.$inferSelect;
type OverrideRow = typeof overridesTable.$inferSelect;

export function isVisibleToAudience(vis: Visibility | string | null | undefined, audience: Audience): boolean {
  if (audience === 'public') return vis === 'public';
  return vis === 'family' || vis === 'public';
}

/**
 * Global viewer citation sanitizer (Spec 1.6 D-4 blocker fix).
 * Strips internal workspace paths (`~/workspace/...`, `/Users/...`), `Research memo:` file paths,
 * client data-file names (`journeys.ts`), and local `.md`/`.ts`/`.js`/`.json` references everywhere.
 */
export function sanitizeCitationForViewer(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const cleaned = raw
    .replace(/~\/workspace\/[^\s,;)]+/gi, '')
    .replace(/\/Users\/[^\s,;)]+/gi, '')
    .replace(/Space client data file\s+\S+/gi, 'Compiled family geography records')
    .replace(/\b[a-zA-Z0-9_-]+\.(?:ts|tsx|js|jsx|mjs|cjs|json)\b/g, '')
    .replace(/\bResearch memo:\s*(?=[,;·)]|$)/gi, '')
    .replace(/\bResearch memo\s*:\s*/gi, '')
    .replace(/^[—–\-\s,;:·]+|[—–\-\s,;:·]+$/g, '')
    .replace(/·\s*·/g, '·')
    .replace(/\s{2,}/g, ' ')
    .trim();
  if (!cleaned) return null;
  if (/^(?:research memo|file|path)$/i.test(cleaned)) return 'Family research archive';
  return cleaned;
}

export function projectSourceForAudience(
  source: SourceRow | undefined,
  audience: Audience,
): ProjectedSource | null {
  if (!source) return null;
  if (isVisibleToAudience(source.visibility, audience)) {
    return {
      id: source.id,
      citation: sanitizeCitationForViewer(source.familyCitation || source.citation) || 'Family archive source',
      ...(source.url ? { url: source.url } : {}),
    };
  }
  // Internal source with an explicitly admin-approved family_citation
  if (audience === 'family' && source.familyCitation && source.familyCitation.trim()) {
    return {
      id: source.id,
      citation: sanitizeCitationForViewer(source.familyCitation.trim()) || 'Family archive source',
    };
  }
  return null;
}

function projectDate(raw: unknown): VisibleDate | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const obj = raw as Record<string, unknown>;
  const precision = obj.precision as string | undefined;
  const display = typeof obj.display === 'string' && obj.display.trim() ? obj.display.trim() : null;
  if (!precision || precision === 'unknown' || !display) return undefined;
  if (!['day', 'month', 'year', 'circa', 'before', 'after'].includes(precision)) return undefined;
  const out: VisibleDate = {
    display,
    precision: precision as VisibleDate['precision'],
  };
  if (typeof obj.sort_date === 'string' && obj.sort_date.trim()) {
    out.sortDate = obj.sort_date.trim();
  }
  return out;
}

/**
 * Single authoritative server-side projection for unions (§5).
 * Internal claims, internal sources, sequence_hint, and raw value_json are NEVER serialized.
 */
export function projectUnionForAudience(params: {
  union: UnionRow;
  claims: ClaimRow[];
  sourcesById: Record<string, SourceRow>;
  unionChildren: UnionChildRow[];
  peopleById: Record<string, PersonRow>;
  layout?: LayoutRow;
  override?: OverrideRow;
  audience: Audience;
  includeFamous?: boolean;
}): UnionView | null {
  const {
    union,
    claims: allUnionClaims,
    sourcesById,
    unionChildren: allLinks,
    peopleById,
    layout,
    override,
    audience,
    includeFamous = false,
  } = params;

  // 1. Visibility & famous gate on union itself
  if (!isVisibleToAudience(union.visibility, audience)) return null;
  if (union.famousOnly && !includeFamous) return null;

  // 2. Partner visibility gate: never leak hidden person slugs
  if (union.partnerAId) {
    const pA = peopleById[union.partnerAId];
    if (!pA || !isVisibleToAudience(pA.visibility, audience)) return null;
  }
  if (union.partnerBId) {
    const pB = peopleById[union.partnerBId];
    if (!pB || !isVisibleToAudience(pB.visibility, audience)) return null;
  }

  // 3. Filter live claims on this union
  const liveClaims = allUnionClaims.filter(
    (c) => c.subjectType === 'union' && c.subjectId === union.id && c.status === 'live',
  );
  const hasAnyStructuredStartOrEnd = liveClaims.some(
    (c) => c.field === 'union.start' || c.field === 'union.end',
  );

  const visibleClaims = liveClaims.filter((c) => {
    if (!isVisibleToAudience(c.visibility, audience)) return false;
    const projSrc = projectSourceForAudience(sourcesById[c.sourceId], audience);
    return projSrc !== null;
  });

  const startClaim = visibleClaims.find((c) => c.field === 'union.start');
  const endClaim = visibleClaims.find((c) => c.field === 'union.end');
  const statusClaim = visibleClaims.find((c) => c.field === 'union.status');

  // 4. Derive start & end projections (U9: ceremony_place ONLY, never license_county)
  let start: UnionView['start'];
  if (startClaim) {
    const vj = startClaim.valueJson || {};
    const ceremonyDate = projectDate(vj.ceremony_date);
    const ceremonyPlace =
      typeof vj.ceremony_place === 'string' && vj.ceremony_place.trim()
        ? vj.ceremony_place.trim()
        : undefined;
    const projSrc = projectSourceForAudience(sourcesById[startClaim.sourceId], audience) || undefined;
    start = {
      ...(ceremonyDate ? { ceremonyDate } : {}),
      ...(ceremonyPlace ? { ceremonyPlace } : {}),
      tier: startClaim.tier,
      isInference: startClaim.isInference,
      ...(projSrc ? { source: projSrc } : {}),
    };
  }

  let end: UnionView['end'];
  if (endClaim) {
    const vj = endClaim.valueJson || {};
    const endDate = projectDate(vj.end_date);
    const rawReason = typeof vj.end_reason === 'string' ? vj.end_reason : 'unknown';
    const endReason = (
      ['death-of-partner', 'divorce', 'annulment', 'separation', 'unknown'].includes(rawReason)
        ? rawReason
        : 'unknown'
    ) as NonNullable<UnionView['end']>['endReason'];
    const projSrc = projectSourceForAudience(sourcesById[endClaim.sourceId], audience) || undefined;
    end = {
      ...(endDate ? { endDate } : {}),
      endReason,
      tier: endClaim.tier,
      isInference: endClaim.isInference,
      ...(projSrc ? { source: projSrc } : {}),
    };
  }

  // 5. Derive statusForAudience (never infer ongoing just because an internal end is hidden)
  let statusForAudience: UnionView['statusForAudience'] = 'unknown';
  if (end && (end.endDate || end.endReason !== 'unknown')) {
    statusForAudience = 'ended';
  } else if (statusClaim && typeof statusClaim.valueJson?.status === 'string') {
    const s = statusClaim.valueJson.status;
    if (s === 'ongoing' || s === 'ended' || s === 'unknown') {
      statusForAudience = s;
    }
  }

  // 6. Derive displayLine strictly from visible claims / approved override
  let displayLine: string | undefined;
  if (override && override.audience === audience && override.lineText.trim()) {
    displayLine = override.lineText.trim();
  } else if (start || end) {
    const parts: string[] = [];
    if (start?.ceremonyDate?.display) {
      parts.push(
        start.ceremonyPlace
          ? `m. ${start.ceremonyDate.display}, ${start.ceremonyPlace}`
          : `m. ${start.ceremonyDate.display}`,
      );
    } else if (start?.ceremonyPlace) {
      parts.push(`m. ${start.ceremonyPlace}`);
    }
    if (end) {
      if (end.endReason === 'divorce') {
        parts.push(end.endDate?.display ? `div. ${end.endDate.display}` : 'div.');
      } else if (end.endReason === 'annulment') {
        parts.push(end.endDate?.display ? `annulled ${end.endDate.display}` : 'annulled');
      } else if (end.endReason === 'separation') {
        parts.push(end.endDate?.display ? `sep. ${end.endDate.display}` : 'sep.');
      }
    }
    if (parts.length > 0) {
      displayLine = parts.join(' · ');
    }
  } else if (!hasAnyStructuredStartOrEnd && union.marriageLine.trim()) {
    // Legacy historical unions not yet decomposed into structured claims keep their family-safe line
    displayLine = union.marriageLine.trim();
  }

  // 7. Visible children from union_children
  const visibleChildren: UnionChildView[] = allLinks
    .filter((lnk) => {
      if (lnk.unionId !== union.id || lnk.status !== 'live') return false;
      if (!isVisibleToAudience(lnk.visibility, audience)) return false;
      const childPerson = peopleById[lnk.childPersonId];
      if (!childPerson || !isVisibleToAudience(childPerson.visibility, audience)) return false;
      return true;
    })
    .sort((a, b) => a.sortOrder - b.sortOrder || a.childPersonId.localeCompare(b.childPersonId))
    .map((lnk) => ({
      personId: lnk.childPersonId,
      displayName: peopleById[lnk.childPersonId]?.displayName,
      relationship: lnk.relationship,
      tier: lnk.tier,
      isInference: lnk.isInference,
      sortOrder: lnk.sortOrder,
    }));

  const childrenText =
    visibleChildren.length > 0
      ? visibleChildren.map((c) => c.displayName || c.personId).join(' · ')
      : layout?.role === 'attached'
        ? ''
        : union.childrenText;

  const layoutView: UnionLayoutView | undefined = layout
    ? {
        role: layout.role as UnionLayoutView['role'],
        ...(layout.anchorPersonId ? { anchorPersonId: layout.anchorPersonId } : {}),
        ...(layout.anchorUnionId ? { anchorUnionId: layout.anchorUnionId } : {}),
        ...(layout.attachmentSide ? { attachmentSide: layout.attachmentSide as 'left' | 'right' } : {}),
        ...(layout.generation !== null ? { generation: layout.generation } : {}),
        sortOrder: layout.sortOrder,
      }
    : undefined;

  return {
    id: union.id,
    side: union.side,
    branchClass: union.branchClass,
    unionType: union.unionType,
    partnerAId: union.partnerAId,
    partnerBId: union.partnerBId,
    ...(union.unknownLabel ? { unknownLabel: union.unknownLabel } : {}),
    directChildId: union.directChildId,
    fatherUnionId: union.fatherUnionId,
    motherUnionId: union.motherUnionId,
    layoutOrder: union.layoutOrder,
    ...(start ? { start } : {}),
    ...(end ? { end } : {}),
    statusForAudience,
    ...(displayLine ? { displayLine } : {}),
    marriageLine: displayLine || '',
    childrenText,
    noteMd: hasAnyStructuredStartOrEnd ? '' : union.noteMd,
    children: visibleChildren,
    ...(layoutView ? { layout: layoutView } : {}),
  };
}

/**
 * Returns ONLY audience-visible person.name claim display strings (never internal prior-marriage names).
 */
export function getVisiblePersonNameStrings(
  personId: string,
  allClaims: ClaimRow[],
  sourcesById: Record<string, SourceRow>,
  audience: Audience,
): string[] {
  return allClaims
    .filter((c) => {
      if (c.subjectType !== 'person' || c.subjectId !== personId) return false;
      if (c.field !== 'person.name' || c.status !== 'live') return false;
      if (!isVisibleToAudience(c.visibility, audience)) return false;
      return projectSourceForAudience(sourcesById[c.sourceId], audience) !== null;
    })
    .map((c) => {
      const vj = c.valueJson || {};
      return typeof vj.display === 'string' ? vj.display : typeof vj.name === 'string' ? vj.name : '';
    })
    .filter(Boolean);
}
