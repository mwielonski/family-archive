import { describe, it, expect } from 'vitest';
import {
  lintTextForPrices,
  lintJsonForPrices,
  lintClaim,
  lintSourcesRequired,
  lintJourneyStop,
  validateSlug,
} from './lints.js';

describe('Content Invariant Lints (R1, R2, R3, R9)', () => {
  it('R3: rejects dollar amounts and price phrases in prose', () => {
    expect(lintTextForPrices('The house was bought for $250,000 in 1998.', 'bio_md')).toHaveLength(2);
    expect(lintTextForPrices('They sold for a modest sum.', 'bio_md')).toHaveLength(1);
    expect(lintTextForPrices('They lived at 412 Oak Street, Cleveland, OH from 1952 to 1988.', 'bio_md')).toHaveLength(0);
  });

  it('R3: rejects forbidden price keys in residence JSON while allowing street addresses (R4)', () => {
    const bad = lintJsonForPrices(
      { dates: '1952–1988', place: 'Cleveland, OH', address: '412 Oak St', sale_price: 85000 },
      'value_json',
    );
    expect(bad.some((v) => v.rule === 'R3')).toBe(true);

    const good = lintJsonForPrices(
      { dates: '1952–1988', place: 'Cleveland, OH', address: '412 Oak St', note: 'Family home' },
      'value_json',
    );
    expect(good).toHaveLength(0);
  });

  it('R1 + R2: rejects missing tier, missing source_id, and inference marked record-verified', () => {
    expect(lintClaim({ tier: undefined, source_id: 'src-1' }).some((v) => v.rule === 'R1')).toBe(true);
    expect(lintClaim({ tier: 'record-verified', is_inference: true, source_id: 'src-1' }).some((v) => v.rule === 'R1')).toBe(true);
    expect(lintClaim({ tier: 'open-lead', is_inference: true, source_id: '' }).some((v) => v.rule === 'R2')).toBe(true);
    expect(lintClaim({ tier: 'open-lead', is_inference: true, source_id: 'src-1' })).toHaveLength(0);
    expect(lintSourcesRequired([]).some((v) => v.rule === 'R2')).toBe(true);
  });

  it('R9: enforces located <-> lat/lng consistency on journey stops', () => {
    expect(lintJourneyStop({ located: true, lat: null, lng: null }).some((v) => v.rule === 'R9')).toBe(true);
    expect(lintJourneyStop({ located: false, lat: 41.4993, lng: -81.6944 }).some((v) => v.rule === 'R9')).toBe(true);
    expect(lintJourneyStop({ located: true, lat: 41.4993, lng: -81.6944 })).toHaveLength(0);
    expect(lintJourneyStop({ located: false, lat: null, lng: null })).toHaveLength(0);
  });

  it('SLUG: enforces lowercase kebab-case', () => {
    expect(validateSlug('clara-vance')).toHaveLength(0);
    expect(validateSlug('Clara_Vance')).toHaveLength(1);
  });
});
