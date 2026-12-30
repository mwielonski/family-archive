import 'dotenv/config';
import { loadConfig } from '../apps/api/src/config.js';
import { SYNTHETIC_FIXTURE_BUNDLE } from '@familytree/schema';

async function main() {
  const cfg = loadConfig();
  const baseUrl = cfg.apiPublicUrl || `http://localhost:${cfg.port}`;

  const res = await fetch(`${baseUrl}/api/v1/ingest/bulk`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer agent:${cfg.agentServiceAccount}`,
      'X-Agent-Key': cfg.agentApiKey,
    },
    body: JSON.stringify(SYNTHETIC_FIXTURE_BUNDLE),
  });

  const body = await res.json();
  if (!res.ok) {
    console.error('Seed failed:', res.status, body);
    process.exit(1);
  }
  console.log('Seeded synthetic fixtures successfully:', JSON.stringify(body, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
