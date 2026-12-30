import archiver from 'archiver';
import { PassThrough } from 'node:stream';
import {
  auditEvents,
  claims,
  journeys,
  journeyStops,
  loreItems,
  loreVersions,
  mediaAssets,
  pages,
  persons,
  questions,
  sources,
  stories,
  submissions,
  unions,
  users,
  validationReports,
} from '@familytree/schema';
import type { Db } from '../db/index.js';
import type { StorageAdapter } from '../adapters/storage.js';

function toCsv(rows: Array<Record<string, unknown>>): string {
  if (rows.length === 0) return '';
  const headers = Object.keys(rows[0]);
  const esc = (v: unknown) => {
    if (v === null || v === undefined) return '';
    const s = typeof v === 'object' ? JSON.stringify(v) : String(v);
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return [headers.join(','), ...rows.map((r) => headers.map((h) => esc(r[h])).join(','))].join('\n');
}

/**
 * §12.3 GEDCOM 7 courtesy export (one-way export only).
 */
export function buildGedcom7(
  peopleRows: Array<typeof persons.$inferSelect>,
  unionRows: Array<typeof unions.$inferSelect>,
): string {
  const lines: string[] = [
    '0 HEAD',
    '1 GEDC',
    '2 VERS 7.0',
    '1 SOUR FAMILY_ARCHIVE',
    '2 NAME Family Archive',
    `1 DATE ${new Date().toISOString().slice(0, 10)}`,
  ];

  const indiIdMap = new Map<string, string>();
  peopleRows
    .filter((p) => p.visibility !== 'internal')
    .forEach((p, idx) => indiIdMap.set(p.id, `@I${idx + 1}@`));

  const famIdMap = new Map<string, string>();
  unionRows
    .filter((u) => u.visibility !== 'internal')
    .forEach((u, idx) => famIdMap.set(u.id, `@F${idx + 1}@`));

  for (const p of peopleRows.filter((r) => r.visibility !== 'internal')) {
    const xref = indiIdMap.get(p.id)!;
    lines.push(`0 ${xref} INDI`);
    lines.push(`1 NAME ${p.displayName}`);
    if (p.maidenName) lines.push(`2 SURN ${p.maidenName}`);
    if (p.birthDate || p.birthPlace) {
      lines.push('1 BIRT');
      if (p.birthDate) lines.push(`2 DATE ${p.birthDate}`);
      if (p.birthPlace) lines.push(`2 PLAC ${p.birthPlace}`);
    }
    if (!p.living && (p.deathDate || p.deathPlace)) {
      lines.push('1 DEAT');
      if (p.deathDate) lines.push(`2 DATE ${p.deathDate}`);
      if (p.deathPlace) lines.push(`2 PLAC ${p.deathPlace}`);
    }
    lines.push(`1 NOTE Confidence tier: ${p.confidence}; slug: ${p.id}`);
    if (p.childOfUnionId && famIdMap.has(p.childOfUnionId)) {
      lines.push(`1 FAMC ${famIdMap.get(p.childOfUnionId)}`);
    }
  }

  for (const u of unionRows.filter((r) => r.visibility !== 'internal')) {
    const xref = famIdMap.get(u.id)!;
    lines.push(`0 ${xref} FAM`);
    if (u.partnerAId && indiIdMap.has(u.partnerAId)) lines.push(`1 HUSB ${indiIdMap.get(u.partnerAId)}`);
    if (u.partnerBId && indiIdMap.has(u.partnerBId)) lines.push(`1 WIFE ${indiIdMap.get(u.partnerBId)}`);
    if (u.marriageLine) {
      lines.push('1 MARR');
      lines.push(`2 NOTE ${u.marriageLine}`);
    }
    for (const p of peopleRows) {
      if (p.childOfUnionId === u.id && indiIdMap.has(p.id)) {
        lines.push(`1 CHIL ${indiIdMap.get(p.id)}`);
      }
    }
  }

  lines.push('0 TRLR');
  return lines.join('\n') + '\n';
}

export async function generateFullExportZip(
  db: Db,
  storage: StorageAdapter,
): Promise<{ exportPath: string; signedUrl: string; counts: Record<string, number> }> {
  const [
    peopleRows,
    unionRows,
    claimRows,
    storyRows,
    journeyRows,
    stopRows,
    loreRows,
    loreVerRows,
    questionRows,
    pageRows,
    sourceRows,
    mediaRows,
    userRows,
    submissionRows,
    reportRows,
    auditRows,
  ] = await Promise.all([
    db.select().from(persons),
    db.select().from(unions),
    db.select().from(claims),
    db.select().from(stories),
    db.select().from(journeys),
    db.select().from(journeyStops),
    db.select().from(loreItems),
    db.select().from(loreVersions),
    db.select().from(questions),
    db.select().from(pages),
    db.select().from(sources),
    db.select().from(mediaAssets),
    db.select({ id: users.id, email: users.email, displayName: users.displayName, role: users.role, status: users.status }).from(users),
    db.select().from(submissions),
    db.select().from(validationReports),
    db.select().from(auditEvents),
  ]);

  const counts = {
    people: peopleRows.length,
    unions: unionRows.length,
    claims: claimRows.length,
    stories: storyRows.length,
    journeys: journeyRows.length,
    lore: loreRows.length,
    questions: questionRows.length,
    pages: pageRows.length,
    sources: sourceRows.length,
    media: mediaRows.length,
    users: userRows.length,
    submissions: submissionRows.length,
    validation_reports: reportRows.length,
    audit_events: auditRows.length,
  };

  const manifestMd = `# Family Archive — Full Export Manifest

- **Exported at**: ${new Date().toISOString()}
- **Schema version**: 1.0
- **Rule Flags (R5)**: Internal-visibility rows are included in JSON files and explicitly marked \`"visibility": "internal"\`. This archive is an admin/disaster-recovery artifact and must never be served as a public display surface.
- **GEDCOM 7**: Included as \`family-tree.ged\` (excludes internal rows).

## Counts
${Object.entries(counts)
  .map(([k, v]) => `- **${k}**: ${v}`)
  .join('\n')}
`;

  const archive = archiver('zip', { zlib: { level: 6 } });
  const pass = new PassThrough();
  const chunks: Buffer[] = [];
  pass.on('data', (c) => chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c)));
  const done = new Promise<Buffer>((resolve, reject) => {
    pass.on('end', () => resolve(Buffer.concat(chunks)));
    archive.on('error', reject);
  });
  archive.pipe(pass);

  archive.append(manifestMd, { name: 'MANIFEST.md' });
  archive.append(JSON.stringify(peopleRows, null, 2), { name: 'people.json' });
  archive.append(JSON.stringify(unionRows, null, 2), { name: 'unions.json' });
  archive.append(JSON.stringify(claimRows, null, 2), { name: 'claims.json' });
  archive.append(JSON.stringify(storyRows, null, 2), { name: 'stories.json' });
  archive.append(JSON.stringify({ journeys: journeyRows, stops: stopRows }, null, 2), { name: 'journeys.json' });
  archive.append(JSON.stringify({ items: loreRows, versions: loreVerRows }, null, 2), { name: 'lore.json' });
  archive.append(JSON.stringify(questionRows, null, 2), { name: 'questions.json' });
  archive.append(JSON.stringify(pageRows, null, 2), { name: 'pages.json' });
  archive.append(JSON.stringify(sourceRows, null, 2), { name: 'sources.json' });
  archive.append(JSON.stringify(mediaRows, null, 2), { name: 'media-manifest.json' });
  archive.append(JSON.stringify(userRows, null, 2), { name: 'users.json' });
  archive.append(JSON.stringify(submissionRows, null, 2), { name: 'submissions.json' });
  archive.append(JSON.stringify(reportRows, null, 2), { name: 'validation-reports.json' });
  archive.append(JSON.stringify(auditRows, null, 2), { name: 'audit-events.json' });

  // CSV mirrors
  archive.append(toCsv(peopleRows as unknown as Array<Record<string, unknown>>), { name: 'csv/people.csv' });
  archive.append(toCsv(unionRows as unknown as Array<Record<string, unknown>>), { name: 'csv/unions.csv' });
  archive.append(toCsv(claimRows as unknown as Array<Record<string, unknown>>), { name: 'csv/claims.csv' });

  // GEDCOM 7 courtesy export (§12.3)
  archive.append(buildGedcom7(peopleRows, unionRows), { name: 'family-tree.ged' });

  // Include rehostable media originals
  for (const m of mediaRows) {
    if (m.rehostable && m.gcsPath && m.status === 'live') {
      try {
        const buf = await storage.readObject(m.gcsPath);
        archive.append(buf, { name: `MEDIA/${m.id}` });
      } catch {
        // Missing binary logged in integrity check
      }
    }
  }

  await archive.finalize();
  const zipBuf = await done;

  const exportPath = `exports/family-archive-export-${new Date().toISOString().replace(/[:.]/g, '-')}.zip`;
  await storage.writeObject(exportPath, zipBuf, 'application/zip');
  const signedUrl = await storage.getSignedReadUrl(exportPath, 15);

  return { exportPath, signedUrl, counts };
}
