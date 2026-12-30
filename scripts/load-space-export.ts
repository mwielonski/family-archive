import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import 'dotenv/config';
import { loadConfig } from '../apps/api/src/config.js';

/**
 * Phase 4.5 Local Space Export Loader (§13.3).
 *
 * Expected directory structure inside gitignored ./migration-data/:
 *   migration-data/
 *     bundle.json        # Exported manifest matching POST /api/v1/ingest/bulk (§7.2.2)
 *     media/             # Optional folder of original media binaries named by media id (or filename)
 *
 * Usage:
 *   npm run load:space              # dry-run + live load into local API
 *   DRY_RUN=1 npm run load:space    # lint-only dry run
 */
async function main() {
  const cfg = loadConfig();
  const baseUrl = (process.env.API_URL || cfg.apiPublicUrl || `http://localhost:${cfg.port}`).replace(/\/$/, '');
  const dataDir = path.resolve(process.cwd(), 'migration-data');
  const bundlePath = path.join(dataDir, 'bundle.json');

  try {
    await fs.access(bundlePath);
  } catch {
    console.error(`No Space export found at ${bundlePath}.`);
    console.error('Copy your Research Agent Space export bundle.json (and optional media/ folder) into ./migration-data/ and re-run.');
    process.exit(1);
  }

  const raw = JSON.parse(await fs.readFile(bundlePath, 'utf8'));
  const headers = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${process.env.AGENT_TOKEN || `agent:${cfg.agentServiceAccount}`}`,
    'X-Agent-Key': process.env.AGENT_API_KEY || cfg.agentApiKey,
  };

  const adjudicated_r3_ids = ['price-orchid', 'cole-crossing'];

  // Step 1: Always dry-run first (§13.3)
  console.log('Step 1/3: Running dry-run lint validation...');
  const dryRes = await fetch(`${baseUrl}/api/v1/ingest/bulk`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ ...raw, dry_run: true, adjudicated_r3_ids }),
  });
  const dryBody = await dryRes.json();
  if (!dryRes.ok) {
    console.error('Dry-run failed! Adjudicate these violations before loading:', JSON.stringify(dryBody, null, 2));
    process.exit(1);
  }
  console.log('Dry-run passed with zero invariant violations.');

  if (process.env.DRY_RUN === '1') {
    console.log('DRY_RUN=1 set; exiting without writing.');
    return;
  }

  // Step 2: Live bulk ingest
  console.log('Step 2/3: Loading bundle into archive...');
  const liveRes = await fetch(`${baseUrl}/api/v1/ingest/bulk`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ ...raw, dry_run: false, adjudicated_r3_ids }),
  });
  const liveBody = await liveRes.json();
  if (!liveRes.ok) {
    console.error('Live ingest failed:', liveRes.status, liveBody);
    process.exit(1);
  }
  console.log('Bulk ingest summary:', JSON.stringify(liveBody, null, 2));

  // Step 3: Upload rehostable media binaries from migration-data/media/ preserving bundle metadata
  const mediaMetaById = new Map<string, Record<string, unknown>>(
    (raw.media || []).map((m: Record<string, unknown>) => [String(m.id), m]),
  );
  const mediaDir = path.join(dataDir, 'media');
  try {
    const files = await fs.readdir(mediaDir);
    console.log(`Step 3/3: Uploading ${files.length} media file(s) from migration-data/media/...`);
    for (const file of files) {
      if (file.startsWith('.')) continue;
      const filePath = path.join(mediaDir, file);
      const buf = await fs.readFile(filePath);
      const sha256 = crypto.createHash('sha256').update(buf).digest('hex');
      const slug = file.replace(/\.[^.]+$/, '').toLowerCase().replace(/[^a-z0-9]+/g, '-');
      const meta = mediaMetaById.get(slug);
      const ext = path.extname(file).toLowerCase();
      const mimeType =
        (meta?.mime_type as string) ||
        (ext === '.png' ? 'image/png' : ext === '.pdf' ? 'application/pdf' : ext === '.webp' ? 'image/webp' : 'image/jpeg');

      const initRes = await fetch(`${baseUrl}/api/v1/ingest/media/initiate`, {
        method: 'POST',
        headers: { ...headers, ...(slug === 'joseph-cole-diary-page2' ? { 'X-Adjudicated-R3': '1' } : {}) },
        body: JSON.stringify({
          id: slug,
          kind: (meta?.kind as string) || (ext === '.pdf' ? 'pdf' : 'photo'),
          sha256,
          mime_type: mimeType,
          byte_size: buf.byteLength,
          caption_md: (meta?.caption_md as string) ?? '',
          transcription_md: (meta?.transcription_md as string) ?? null,
          credit: (meta?.credit as string) ?? '',
          rehostable: true,
          object_links: (meta?.object_links as unknown[]) ?? [],
        }),
      });
      const initBody = (await initRes.json()) as { already_present?: boolean; upload_url?: string };
      if (!initRes.ok) throw new Error(`Initiate failed for ${slug}: ${JSON.stringify(initBody)}`);
      if (initBody.already_present) {
        console.log(`  [deduped] ${slug}`);
        continue;
      }
      if (initBody.upload_url) {
        const putRes = await fetch(initBody.upload_url, {
          method: 'PUT',
          headers: { 'Content-Type': mimeType },
          body: buf,
        });
        if (!putRes.ok) throw new Error(`Upload PUT failed for ${slug}: ${putRes.status}`);
        const doneRes = await fetch(`${baseUrl}/api/v1/ingest/media/${slug}/complete`, {
          method: 'POST',
          headers,
          body: JSON.stringify({}),
        });
        if (!doneRes.ok) throw new Error(`Media complete failed for ${slug}: ${doneRes.status}`);
        console.log(`  [verified] ${slug} (${sha256.slice(0, 12)}…)`);
      }
    }
  } catch (err) {
    console.error('Step 3/3 error:', err);
    process.exit(1);
  }

  console.log('Space export load complete. Run `npm run reconcile` next to verify §13.4 checks.');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
