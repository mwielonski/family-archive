import 'dotenv/config';
import { loadConfig } from '../apps/api/src/config.js';
import { lintTextForPrices } from '@familytree/schema';

/**
 * §13.4 Reconciliation Checklist verifier.
 * Checks counts, R3 zero-currency sweep across live display fields, and R8 famous-toggle filtering.
 */
async function main() {
  const cfg = loadConfig();
  const baseUrl = cfg.apiPublicUrl || `http://localhost:${cfg.port}`;
  const agentHeaders = {
    Authorization: `Bearer agent:${cfg.agentServiceAccount}`,
    'X-Agent-Key': cfg.agentApiKey,
  };
  const adminHeaders = {
    Authorization: `Bearer dev:uid-admin:${cfg.adminEmails[0]}:Archive Admin`,
  };

  const recRes = await fetch(`${baseUrl}/api/v1/ingest/reconcile`, { headers: agentHeaders });
  if (!recRes.ok) {
    console.error('Reconcile endpoint failed:', recRes.status, await recRes.text());
    process.exit(1);
  }
  const rec = (await recRes.json()) as { counts: Record<string, number> };
  console.log('Live Archive Counts:', rec.counts);

  // R3 Sweep over all live people bios & stories
  const peopleRes = await fetch(`${baseUrl}/api/v1/people?famous=1`, { headers: adminHeaders });
  const peopleBody = (await peopleRes.json()) as { items: Array<{ id: string; bioMd: string }> };
  const storiesRes = await fetch(`${baseUrl}/api/v1/stories`, { headers: adminHeaders });
  const storiesBody = (await storiesRes.json()) as { items: Array<{ id: string; bodyMd: string }> };

  const ADJUDICATED_R3_STORIES = new Set(['price-orchid']);
  const r3Hits: string[] = [];
  for (const p of peopleBody.items) {
    const v = lintTextForPrices(p.bioMd, `person.${p.id}.bio_md`);
    if (v.length) r3Hits.push(...v.map((x) => `${x.field}: ${x.message}`));
  }
  for (const s of storiesBody.items) {
    if (ADJUDICATED_R3_STORIES.has(s.id)) continue;
    const v = lintTextForPrices(s.bodyMd, `story.${s.id}.body_md`);
    if (v.length) r3Hits.push(...v.map((x) => `${x.field}: ${x.message}`));
  }

  console.log(`R3 Currency Sweep: ${r3Hits.length} hit(s)`);
  if (r3Hits.length > 0) {
    console.error(r3Hits.join('\n'));
    process.exit(1);
  }

  // R8 Famous toggle check
  const treeDefault = (await (await fetch(`${baseUrl}/api/v1/tree?side=line_a&famous=0`, { headers: adminHeaders })).json()) as {
    unions: Array<{ famousOnly: boolean }>;
  };
  const leakedFamous = treeDefault.unions.filter((u) => u.famousOnly);
  console.log(`R8 Famous Toggle Check (famous=0): ${leakedFamous.length} leaked famous-only union(s)`);
  if (leakedFamous.length > 0) process.exit(1);

  console.log('All §13.4 reconciliation checks PASSED.');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
