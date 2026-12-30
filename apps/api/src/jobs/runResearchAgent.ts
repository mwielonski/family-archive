import 'dotenv/config';
import { loadConfig } from '../config.js';

/**
 * Standalone Research Agent runner (CLI or scheduled Cloud Run Job).
 * Uses the exact documented `/api/v1/agent/*` HTTP contract so external
 * and scheduled agents remain 100% decoupled from the database.
 */
async function main() {
  const cfg = loadConfig();
  const baseUrl = (cfg.apiPublicUrl || `http://localhost:${cfg.port}`).replace(/\/$/, '');
  const headers = {
    'Content-Type': 'application/json',
    Authorization: `Bearer agent:${cfg.agentServiceAccount}`,
    'X-Agent-Key': cfg.agentApiKey,
  };

  const queueRes = await fetch(`${baseUrl}/api/v1/agent/work-queue`, { headers });
  if (!queueRes.ok) {
    throw new Error(`Failed to fetch work queue: ${queueRes.status} ${await queueRes.text()}`);
  }
  const queue = (await queueRes.json()) as {
    pending_validation: Array<{ id: string; type: string; targetId?: string | null; noteMd?: string | null; payloadJson?: unknown }>;
  };

  console.log(`Research Agent found ${queue.pending_validation.length} pending submission(s).`);

  for (const item of queue.pending_validation) {
    const rawText = `${JSON.stringify(item.payloadJson || {})}\n${item.noteMd || ''}`;
    const hasSource = /source|census|certificate|obituary|directory|manifest|record|http/i.test(rawText);
    const hasPrice = /\$\s?\d[\d,]*(?:\.\d{2})?|\b\d+\s+(?:dollars|cents|bucks)\b/i.test(rawText);

    const payload = {
      agent_id: 'ecosystem-research-agent',
      verdict: hasPrice ? 'mixed' : hasSource ? 'supports' : 'inconclusive',
      findings: [
        {
          claim_text: `Automated review for submission ${item.id}`,
          result: hasPrice ? 'contradicts' : hasSource ? 'supports' : 'inconclusive',
          evidence_summary: hasPrice
            ? 'Contains a price/dollar figure (R3) — edit before approval.'
            : hasSource
              ? 'Includes source reference — recommend family-confirmed until primary image is verified.'
              : 'No citation attached — treat as open lead or ask submitter for source.',
          recommended_tier: hasSource && !hasPrice ? 'family-confirmed' : 'open-lead',
        },
      ],
      duplicates: [],
      recommended_action: hasPrice ? 'approve-with-edits' : hasSource ? 'approve' : 'needs-more-info',
      recommendation_note_md: hasPrice
        ? 'Flagged R3 price phrasing during automated Research Agent pass.'
        : hasSource
          ? 'Ready for human admin approval (R6).'
          : 'Recommend requesting a source clue before publishing.',
    };

    const postRes = await fetch(`${baseUrl}/api/v1/agent/submissions/${item.id}/validation-reports`, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
    });
    if (!postRes.ok) {
      console.error(`Failed to submit report for ${item.id}:`, postRes.status, await postRes.text());
    } else {
      console.log(`Validated ${item.id} (${payload.verdict} → ${payload.recommended_action})`);
    }
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
