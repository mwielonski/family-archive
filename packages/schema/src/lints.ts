import type { ClaimTier } from './enums.js';

export interface LintViolation {
  rule: 'R1' | 'R2' | 'R3' | 'R9' | 'SLUG' | 'V2' | 'V4' | 'V5';
  field: string;
  message: string;
}

const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

// R3: House prices / modern home values are NEVER stored or displayed.
const PROPERTY_CONTEXT_RE = /\b(?:house|home|property|real\s+estate|acre|acres|mortgage|assessed|appraised|residence|bungalow|condo|apartment|duplex|ranch|estate)\b/i;

const CURRENCY_TEXT_PATTERNS: Array<{ re: RegExp; label: string; ignoreSmallNonProperty?: boolean }> = [
  { re: /\$\s?([\d,]+(?:\.\d{1,2})?)(?:\s?(k|m|million|thousand))?\b/i, label: 'dollar amount', ignoreSmallNonProperty: true },
  { re: /\b(?:USD|US\$)\s?([\d,]+)/i, label: 'USD amount', ignoreSmallNonProperty: true },
  {
    re: /\b(?:sold\s+for|purchased\s+for|bought\s+for|valued\s+at|appraised\s+at|sale\s+price|purchase\s+price|home\s+value|assessed\s+value)\b/i,
    label: 'property price/value phrase',
  },
];

const FORBIDDEN_PRICE_KEYS = new Set([
  'price',
  'sale_price',
  'saleprice',
  'purchase_price',
  'purchaseprice',
  'home_value',
  'homevalue',
  'assessed_value',
  'assessedvalue',
  'market_value',
  'marketvalue',
  'cost',
  'amount_paid',
  'valuation',
]);

export function validateSlug(slug: string, field = 'id'): LintViolation[] {
  if (!SLUG_RE.test(slug)) {
    return [
      {
        rule: 'SLUG',
        field,
        message: `Slug "${slug}" must be lowercase kebab-case (a-z, 0-9, hyphens).`,
      },
    ];
  }
  return [];
}

/**
 * R3 content lint: scans prose fields for dollar amounts or property-value phrases.
 */
export function lintTextForPrices(text: string | null | undefined, field: string): LintViolation[] {
  if (!text) return [];
  const violations: LintViolation[] = [];
  for (const { re, label, ignoreSmallNonProperty } of CURRENCY_TEXT_PATTERNS) {
    const match = text.match(re);
    if (match) {
      if (ignoreSmallNonProperty && match[1]) {
        const numeric = Number(match[1].replace(/,/g, ''));
        const hasMultiplier = Boolean(match[2]);
        const idx = match.index ?? 0;
        const window = text.slice(Math.max(0, idx - 60), Math.min(text.length, idx + 60));
        // Allow small historical anecdote amounts (e.g. $15 orchid, $25/mo 1858 wages) when NOT in a property context
        if (!hasMultiplier && Number.isFinite(numeric) && numeric < 100 && !PROPERTY_CONTEXT_RE.test(window)) {
          continue;
        }
      }
      violations.push({
        rule: 'R3',
        field,
        message: `Disallowed ${label} detected ("${match[0]}"). House prices and values must never enter display fields (R3).`,
      });
    }
  }
  return violations;
}

/**
 * R3 structured JSON lint: recursively rejects forbidden price keys and currency text values.
 */
export function lintJsonForPrices(value: unknown, fieldPath: string): LintViolation[] {
  if (value === null || value === undefined) return [];
  if (typeof value === 'string') {
    return lintTextForPrices(value, fieldPath);
  }
  if (Array.isArray(value)) {
    return value.flatMap((item, idx) => lintJsonForPrices(item, `${fieldPath}[${idx}]`));
  }
  if (typeof value === 'object') {
    const violations: LintViolation[] = [];
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      const normalizedKey = k.toLowerCase().replace(/[\s-]/g, '_');
      if (FORBIDDEN_PRICE_KEYS.has(normalizedKey)) {
        violations.push({
          rule: 'R3',
          field: `${fieldPath}.${k}`,
          message: `Disallowed price/value key "${k}" in structured data (R3).`,
        });
      }
      violations.push(...lintJsonForPrices(v, `${fieldPath}.${k}`));
    }
    return violations;
  }
  return [];
}

/**
 * R1 + R2 claim lint: requires tier, source_id, and forbids is_inference=true with record-verified.
 */
export function lintClaim(
  claim: {
    tier?: ClaimTier | string | null;
    is_inference?: boolean;
    source_id?: string | null;
    value_json?: Record<string, unknown>;
  },
  fieldPrefix = 'claim',
): LintViolation[] {
  const violations: LintViolation[] = [];
  if (!claim.tier) {
    violations.push({
      rule: 'R1',
      field: `${fieldPrefix}.tier`,
      message: 'Every substantive claim must carry a confidence tier (R1).',
    });
  }
  if (claim.is_inference && claim.tier === 'record-verified') {
    violations.push({
      rule: 'R1',
      field: `${fieldPrefix}.is_inference`,
      message: 'An inference cannot have tier "record-verified"; use "open-lead" with is_inference=true (R1).',
    });
  }
  if (!claim.source_id || !claim.source_id.trim()) {
    violations.push({
      rule: 'R2',
      field: `${fieldPrefix}.source_id`,
      message: 'Every claim must reference a source_id (R2).',
    });
  }
  if (claim.value_json) {
    violations.push(...lintJsonForPrices(claim.value_json, `${fieldPrefix}.value_json`));
  }
  return violations;
}

/**
 * R2 provenance lint: requires >= 1 source slug on every object.
 */
export function lintSourcesRequired(
  sources: string[] | null | undefined,
  field = 'sources',
): LintViolation[] {
  if (!sources || sources.length === 0) {
    return [
      {
        rule: 'R2',
        field,
        message: 'Every content object must carry at least one source attribution (R2).',
      },
    ];
  }
  return [];
}

/**
 * R9 journey stop lint: located=true requires both lat and lng; located=false requires both null/undefined.
 */
export function lintJourneyStop(
  stop: {
    located: boolean;
    lat?: number | null;
    lng?: number | null;
    note_md?: string | null;
  },
  fieldPrefix = 'stop',
): LintViolation[] {
  const violations: LintViolation[] = [];
  const hasLat = stop.lat !== null && stop.lat !== undefined;
  const hasLng = stop.lng !== null && stop.lng !== undefined;
  if (stop.located && (!hasLat || !hasLng)) {
    violations.push({
      rule: 'R9',
      field: `${fieldPrefix}.located`,
      message: 'Located journey stop must include verified lat and lng coordinates (R9).',
    });
  }
  if (!stop.located && (hasLat || hasLng)) {
    violations.push({
      rule: 'R9',
      field: `${fieldPrefix}.located`,
      message: 'Unlocated journey stop must not carry guessed lat/lng coordinates (R9).',
    });
  }
  violations.push(...lintTextForPrices(stop.note_md, `${fieldPrefix}.note_md`));
  return violations;
}
