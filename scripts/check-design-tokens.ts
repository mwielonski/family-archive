import fs from 'node:fs';
import path from 'node:path';

/**
 * Automated CI check verifying semantic confidence-tier dot hexes and lore verdict hexes (§17.4)
 * remain intact in the Modern Editorial theme & Badges component.
 */
const REQUIRED_TOKENS = [
  '#5c8a5c', // Record-verified
  '#5b7d9e', // Family-confirmed / Still open
  '#c08b3e', // Open lead
  '#a6adb8', // Not yet known
  '#2f7a4d', // Proven
  '#7c8a2d', // Partly true
  '#9a6a86', // Family belief
  '#a03a2a', // Not supported
  '#3d7f7a', // Corrected
  '#b07f4f', // Contested
  '#5f6a72', // Resolved
  '#256d5a', // Both true
];

const badgesSource = fs.readFileSync(
  path.resolve(process.cwd(), 'apps/web/src/components/Badges.tsx'),
  'utf8',
);
const themeSource = fs.readFileSync(
  path.resolve(process.cwd(), 'apps/web/src/styles/theme.css'),
  'utf8',
);
const combined = `${badgesSource}\n${themeSource}`.toLowerCase();

const missing = REQUIRED_TOKENS.filter((hex) => !combined.includes(hex));
if (missing.length > 0) {
  console.error('Semantic design token check FAILED. Missing hexes:', missing);
  process.exit(1);
}
console.log(`Design token check PASSED (${REQUIRED_TOKENS.length}/${REQUIRED_TOKENS.length} semantic tokens verified).`);
