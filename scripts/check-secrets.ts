import fs from 'node:fs';
import path from 'node:path';

/**
 * Lightweight secret hygiene scanner (Phase 0 acceptance).
 * Scans tracked source files for accidentally committed API keys or private key headers.
 */
const PATTERNS: Array<{ name: string; re: RegExp }> = [
  { name: 'Google API key', re: /AIza[0-9A-Za-z\-_]{35}/ },
  { name: 'Private key block', re: /-----BEGIN (?:RSA |EC )?PRIVATE KEY-----/ },
  { name: 'Resend API key', re: /re_[A-Za-z0-9]{24,}/ },
  { name: 'SendGrid API key', re: /SG\.[A-Za-z0-9_\-]{20,}/ },
];

const IGNORE_DIRS = new Set(['node_modules', 'dist', '.git', '.local-storage', 'migration-data']);

function walk(dir: string, files: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (IGNORE_DIRS.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, files);
    else if (/\.(ts|tsx|js|json|yaml|yml|sh|css|html|md)$/.test(entry.name)) files.push(full);
  }
  return files;
}

const hits: string[] = [];
for (const file of walk(process.cwd())) {
  const content = fs.readFileSync(file, 'utf8');
  for (const { name, re } of PATTERNS) {
    if (re.test(content)) {
      hits.push(`${path.relative(process.cwd(), file)}: matched ${name}`);
    }
  }
}

if (hits.length > 0) {
  console.error('Secret hygiene check FAILED:\n' + hits.join('\n'));
  process.exit(1);
}
console.log('Secret hygiene check PASSED (0 secrets found in repository).');
