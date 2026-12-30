import fs from 'node:fs';
import path from 'node:path';

/**
 * Scans repository files against a local, gitignored `private-blocklist.txt`
 * (one case-insensitive term per line; lines starting with `#` are ignored).
 * Exits 0 cleanly if no blocklist file exists (e.g., on public CI runners).
 */
const ROOT = process.cwd();
const BLOCKLIST_PATH = path.join(ROOT, 'private-blocklist.txt');

if (!fs.existsSync(BLOCKLIST_PATH)) {
  console.log('Private data check SKIPPED (no local private-blocklist.txt found).');
  process.exit(0);
}

const terms = fs
  .readFileSync(BLOCKLIST_PATH, 'utf8')
  .split(/\r?\n/)
  .map((l) => l.trim())
  .filter((l) => l && !l.startsWith('#'));

if (terms.length === 0) {
  console.log('Private data check PASSED (blocklist empty).');
  process.exit(0);
}

const IGNORE_DIRS = new Set(['.git', 'node_modules', 'dist', 'build', '.vite', '.local-storage']);
const IGNORE_FILES = new Set(['private-blocklist.txt', 'package-lock.json', 'check-private-data.ts']);
const TEXT_EXTS = new Set([
  '.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.json', '.md', '.txt',
  '.css', '.html', '.yaml', '.yml', '.sh', '.example', '.svg',
]);

const findings: string[] = [];

function walk(dir: string) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (!IGNORE_DIRS.has(entry.name)) walk(path.join(dir, entry.name));
      continue;
    }
    if (IGNORE_FILES.has(entry.name)) continue;
    const ext = path.extname(entry.name);
    if (!TEXT_EXTS.has(ext) && entry.name !== '.env.example' && entry.name !== 'Dockerfile') continue;

    const fullPath = path.join(dir, entry.name);
    const relPath = path.relative(ROOT, fullPath);
    const content = fs.readFileSync(fullPath, 'utf8');
    // Allow public maintainer handle/URL & license copyright line
    const sanitized = content
      .replace(/github\.com\/mwielonski\b/gi, '')
      .replace(/mwielonski\/family-archive\b/gi, '')
      .replace(/@mwielonski\b/gi, '')
      .replace(/Copyright \(c\) 2026 Mike Wielonski/g, '');
    const lower = sanitized.toLowerCase();

    for (const term of terms) {
      if (lower.includes(term.toLowerCase())) {
        findings.push(`${relPath} matched blocked term "${term}"`);
      }
    }
  }
}

walk(ROOT);

if (findings.length > 0) {
  console.error(`Private data check FAILED (${findings.length} match(es)):`);
  for (const f of findings) console.error(`  - ${f}`);
  process.exit(1);
}

console.log(`Private data check PASSED (0 matches across ${terms.length} blocked terms).`);
