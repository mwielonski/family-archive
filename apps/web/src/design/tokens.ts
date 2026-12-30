/**
 * Spec Revision 1.5 — Phase 1 (DS-1): Single source of truth for design tokens.
 * Values are derived directly from the existing warm paper-archive palette in theme.css
 * (formalization, not a rebrand). Every token specifies both Light and Dark values.
 */

export interface ColorToken {
  name: string;
  cssVar: string;
  role: string;
  light: string;
  dark: string;
}

export interface TypeStep {
  name: string;
  sizePx: number;
  lineHeight: string;
  font: 'serif' | 'sans';
  weight: number;
  usage: string;
  sample: string;
}

export interface SpacingStep {
  name: string;
  px: number;
  usage: string;
}

export interface RadiusToken {
  name: string;
  px: number;
  usage: string;
}

export interface RuleBreakerEntry {
  surface: string;
  rule: string;
  disposition: 'accepted-exception' | 'tokenized-wrapper' | 'queued-for-phase-2';
  reason: string;
}

export const DESIGN_TOKENS = {
  fonts: {
    display: {
      name: 'Display Serif',
      cssVar: '--font-serif',
      stack: '"Iowan Old Style", "Palatino Linotype", Palatino, Georgia, "Times New Roman", serif',
      usage: 'Page titles, person names, narrative story prose, pull-quotes',
    },
    body: {
      name: 'UI & Body Sans',
      cssVar: '--font-sans',
      stack: '"Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
      usage: 'Navigation, buttons, badges, tables, dates, labels, metadata',
    },
  },
  typeScale: [
    {
      name: 'caption',
      sizePx: 12,
      lineHeight: '1.4',
      font: 'sans',
      weight: 500,
      usage: 'Badges, timestamps, table headers, helper hints',
      sample: 'Record-verified · 1941–living · Ohio Resident Database',
    },
    {
      name: 'body',
      sizePx: 14,
      lineHeight: '1.55',
      font: 'sans',
      weight: 400,
      usage: 'Default UI copy, tables, drawers, controls',
      sample: 'Arthur Thomas Vance worked as a draftsman for the Municipal Works Office.',
    },
    {
      name: 'lead',
      sizePx: 16,
      lineHeight: '1.6',
      font: 'serif',
      weight: 400,
      usage: 'Opening narrative paragraphs and story lead lines',
      sample: 'Four family lines converged in central Ohio across two centuries of movement.',
    },
    {
      name: 'h3',
      sizePx: 20,
      lineHeight: '1.3',
      font: 'serif',
      weight: 700,
      usage: 'Card titles, drawer headers, subsection headings',
      sample: 'Clara Margaret Vance',
    },
    {
      name: 'h2',
      sizePx: 24,
      lineHeight: '1.25',
      font: 'serif',
      weight: 700,
      usage: 'Major section headings inside views',
      sample: 'Family Archive',
    },
    {
      name: 'display',
      sizePx: 32,
      lineHeight: '1.15',
      font: 'serif',
      weight: 700,
      usage: 'Top-level page hero title',
      sample: 'The Family Archive',
    },
  ] satisfies TypeStep[],
  spacingGrid: [
    { name: 'space-1', px: 8, usage: 'Tight gap between icon and label, pill padding' },
    { name: 'space-2', px: 16, usage: 'Card inner padding (compact), stack gap' },
    { name: 'space-3', px: 24, usage: 'Card inner padding (standard), grid gutter' },
    { name: 'space-4', px: 32, usage: 'Section separation inside a view' },
    { name: 'space-6', px: 48, usage: 'Major page band spacing' },
    { name: 'space-8', px: 64, usage: 'Hero / editorial breathing room' },
  ] satisfies SpacingStep[],
  colors: {
    core: [
      { name: 'Canvas Background', cssVar: '--bg', role: 'Single page background', light: '#faf9f6', dark: '#131210' },
      { name: 'Surface 1 (Card)', cssVar: '--surface', role: 'Primary elevated card & drawer surface', light: '#ffffff', dark: '#1b1a17' },
      { name: 'Surface 2 (Recessed)', cssVar: '--surface-alt', role: 'Secondary inset panel, table header, subtle fill', light: '#f3f0e8', dark: '#24221d' },
      { name: 'Primary Text', cssVar: '--text', role: 'High-contrast body and heading ink', light: '#1c1e21', dark: '#ece7dc' },
      { name: 'Muted Text', cssVar: '--dim', role: 'Labels, captions, secondary metadata', light: '#5e6670', dark: '#a19a8c' },
      { name: 'Hairline Border', cssVar: '--border', role: '1px structural divider & card outline', light: '#e5e0d5', dark: '#312e27' },
      { name: 'Archive Accent', cssVar: '--accent', role: 'Single primary interactive & active highlight', light: '#8a2f23', dark: '#e08a7a' },
    ] satisfies ColorToken[],
    evidenceTiers: [
      { name: 'Record-Verified', cssVar: '--tier-verified', role: 'Backed by official record (§17.4 fixed)', light: '#5c8a5c', dark: '#5c8a5c' },
      { name: 'Family-Confirmed', cssVar: '--tier-family', role: 'Confirmed by living family (§17.4 fixed)', light: '#5b7d9e', dark: '#5b7d9e' },
      { name: 'Open Lead', cssVar: '--tier-open', role: 'Unverified lead or inference (§17.4 fixed)', light: '#c08b3e', dark: '#c08b3e' },
      { name: 'Unknown', cssVar: '--tier-unknown', role: 'Not yet researched (§17.4 fixed)', light: '#a6adb8', dark: '#a6adb8' },
    ] satisfies ColorToken[],
    branchInks: [
      { name: 'Line A Paternal', cssVar: '--ink-pat-a', role: 'Line A Paternal branch', light: '#5b7d9e', dark: '#8fb0cc' },
      { name: 'Line A Maternal', cssVar: '--ink-mat-a', role: 'Line A Maternal branch', light: '#6d8f6d', dark: '#9dc09d' },
      { name: 'Line B Paternal', cssVar: '--ink-pat-b', role: 'Line B Paternal branch', light: '#9a6a86', dark: '#c99ab4' },
      { name: 'Line B Maternal', cssVar: '--ink-mat-b', role: 'Line B Maternal branch', light: '#b07f4f', dark: '#d9a877' },
      { name: 'Mixed / Couple', cssVar: '--ink-mix', role: 'Combined branch junction', light: '#8a7ba6', dark: '#b3a4cc' },
      { name: 'Root Couple', cssVar: '--ink-root', role: 'Line A & Line B anchor node', light: '#b08d2f', dark: '#d9b45c' },
    ] satisfies ColorToken[],
  },
  radii: [
    { name: 'radius-sm', px: 8, usage: 'Inputs, compact buttons, tooltips, inner rows' },
    { name: 'radius-md', px: 12, usage: 'Primary cards, dialogs, panels (--radius)' },
  ] satisfies RadiusToken[],
  shadow: {
    name: 'shadow-card',
    light: '0 1px 2px rgba(28, 30, 33, 0.05), 0 8px 24px -12px rgba(28, 30, 33, 0.08)',
    dark: '0 1px 2px rgba(0, 0, 0, 0.45), 0 10px 28px -12px rgba(0, 0, 0, 0.55)',
    usage: 'Single elevation shadow for cards, popovers, and slide-over sheets',
  },
  motion: {
    ease: {
      name: 'archive-ease',
      cssVar: '--ease-archive',
      value: 'cubic-bezier(0.22, 1, 0.36, 1)',
      usage: 'Calm deceleration curve for view transitions, drawers, and map detail swaps',
    },
    durations: [
      { name: 'fast', cssVar: '--dur-fast', ms: 160, usage: 'Hover states, chips, micro feedback' },
      { name: 'medium', cssVar: '--dur-medium', ms: 260, usage: 'View transitions, panel reveals, tab switches' },
    ],
    reducedMotion: 'All movement wrapped in @media (prefers-reduced-motion: no-preference); opacity/transform only for smooth mobile rendering.',
  },
} as const;

/**
 * Spec 1.5 DS-4: Explicit list of rule-breakers / third-party exceptions with dispositions.
 */
export const RULE_BREAKER_LIST: RuleBreakerEntry[] = [
  {
    surface: 'Leaflet map tiles & default zoom chrome (PlacesView, JourneysView)',
    rule: 'DS-3 (tokens only)',
    disposition: 'accepted-exception',
    reason: 'Third-party Esri World Topo raster tiles and Leaflet CSS control chrome cannot be fully driven by CSS custom properties.',
  },
  {
    surface: 'Map cluster markers (PlacesView)',
    rule: 'DS-3 (hard-coded #8a2f23 / #2f6d5d)',
    disposition: 'tokenized-wrapper',
    reason: 'Rendered via Leaflet divIcon HTML strings; uses archive accent #8a2f23 and forest green #2f6d5d for legible pin contrast against map tiles.',
  },
  {
    surface: 'Evidence tier dots & lore verdict badges (§17.4)',
    rule: 'DS-3 (fixed semantic hexes)',
    disposition: 'accepted-exception',
    reason: 'Fixed cross-theme semantic colors protected by npm run check:tokens (12/12 tokens).',
  },
  {
    surface: 'Inline error / warning banners (SignInView)',
    rule: 'DS-3 (#a03a2a alpha tint)',
    disposition: 'queued-for-phase-2',
    reason: 'Minor tint literal to be folded into semantic accent-soft / danger token in Phase 2a.',
  },
];
