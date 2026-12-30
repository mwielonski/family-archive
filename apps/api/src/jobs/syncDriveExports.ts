import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { Storage } from '@google-cloud/storage';
import { GoogleAuth } from 'google-auth-library';

const DRIVE_API = 'https://www.googleapis.com/drive/v3';

interface DriveFile {
  id: string;
  name: string;
  mimeType: string;
  size?: string;
  modifiedTime?: string;
  parents?: string[];
}

interface SyncState {
  processed: Record<string, { sha256: string; status: 'processed' | 'failed'; at: string; summary?: string }>;
  alertedMismatches: Record<string, { modifiedTime: string; at: string }>;
}

function getEnv(name: string, fallback?: string): string {
  const v = process.env[name]?.trim() || fallback;
  if (!v) throw new Error(`Missing required environment variable: ${name}`);
  return v;
}

function extractSha256FromReport(reportText: string, zipName: string): string | null {
  const lowerZip = zipName.toLowerCase();
  const lines = reportText.split(/\r?\n/);

  // 1. Prefer a line that mentions both the zip filename and a 64-hex hash
  for (const line of lines) {
    if (line.toLowerCase().includes(lowerZip)) {
      const m = line.match(/\b([a-fA-F0-9]{64})\b/);
      if (m) return m[1].toLowerCase();
    }
  }

  // 2. Otherwise look for a labeled SHA-256 / checksum line
  for (const line of lines) {
    if (/sha[-_\s]?256|checksum|zip\s+hash/i.test(line)) {
      const m = line.match(/\b([a-fA-F0-9]{64})\b/);
      if (m) return m[1].toLowerCase();
    }
  }

  // 3. Last fallback: a standalone 64-hex hash in the report if there is exactly one
  const all = Array.from(new Set(reportText.match(/\b[a-fA-F0-9]{64}\b/g) || []));
  if (all.length === 1) return all[0].toLowerCase();
  return null;
}

function sha256File(filePath: string): string {
  const h = crypto.createHash('sha256');
  const buf = fs.readFileSync(filePath);
  h.update(buf);
  return h.digest('hex');
}

function safeUnzip(zipPath: string, destDir: string): void {
  const listing = execFileSync('unzip', ['-Z1', zipPath], { encoding: 'utf8', maxBuffer: 20 * 1024 * 1024 });
  for (const entry of listing.split(/\r?\n/).filter(Boolean)) {
    if (entry.startsWith('/') || entry.includes('..') || path.isAbsolute(entry)) {
      throw new Error(`Unsafe zip entry rejected (path traversal check): ${entry}`);
    }
  }
  fs.mkdirSync(destDir, { recursive: true });
  execFileSync('unzip', ['-q', '-o', zipPath, '-d', destDir]);
}

function findFileRecursive(dir: string, targetName: string): string | null {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isFile() && entry.name === targetName) return full;
    if (entry.isDirectory()) {
      const found = findFileRecursive(full, targetName);
      if (found) return found;
    }
  }
  return null;
}

function findMediaDir(rootDir: string): string | null {
  for (const entry of fs.readdirSync(rootDir, { withFileTypes: true })) {
    const full = path.join(rootDir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'media') return full;
      const found = findMediaDir(full);
      if (found) return found;
    }
  }
  return null;
}

function mimeForExt(filename: string): string {
  const ext = path.extname(filename).toLowerCase();
  if (ext === '.jpg' || ext === '.jpeg') return 'image/jpeg';
  if (ext === '.png') return 'image/png';
  if (ext === '.webp') return 'image/webp';
  if (ext === '.gif') return 'image/gif';
  if (ext === '.pdf') return 'application/pdf';
  return 'application/octet-stream';
}

function chunk<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

async function sendNotificationEmail(subject: string, text: string): Promise<void> {
  const apiKey = process.env.RESEND_API_KEY?.trim();
  const to = process.env.NOTIFY_EMAIL?.trim() || 'admin@example.com';
  const from = process.env.EMAIL_FROM?.trim() || 'Family Archive <onboarding@resend.dev>';
  if (!apiKey) {
    console.log(`[notify-skipped] ${subject}\n${text}`);
    return;
  }
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ from, to: [to], subject, text }),
  });
  if (!res.ok) {
    console.warn(`Resend notification failed (${res.status}): ${await res.text()}`);
  }
}

async function main() {
  const driveFolderId = getEnv('DRIVE_EXPORT_FOLDER_ID', '1qO5FqziJ3kAP1LWss2AcEDAiL8tsWgQ9');
  const driveProcessedId = getEnv('DRIVE_PROCESSED_FOLDER_ID', '1m3HnaKCqzg2OT0HxXW56YqfgJIJht2V0');
  const driveFailedId = getEnv('DRIVE_FAILED_FOLDER_ID', '12OXgQFItuLo9dQzS1O8RoMRtKv71p1H1');
  const gcsBucketName = getEnv('GCS_EXPORTS_BUCKET', 'your-gcp-project-id-exports-backups');
  const apiBase = getEnv('API_PUBLIC_URL', 'https://your-service-url.run.app').replace(/\/$/, '');
  const agentKey = getEnv('AGENT_API_KEY');
  const dryRunOnly = process.env.SYNC_DRY_RUN === '1';

  const auth = new GoogleAuth({ scopes: ['https://www.googleapis.com/auth/drive'] });
  const driveClient = await auth.getClient();
  const tokenResp = await driveClient.getAccessToken();
  const driveToken = typeof tokenResp === 'string' ? tokenResp : tokenResp?.token;
  if (!driveToken) throw new Error('Could not obtain Google Drive access token.');

  const idTokenClient = await auth.getIdTokenClient(apiBase);
  const idTokenHeaders = await idTokenClient.getRequestHeaders();

  const storage = new Storage();
  const bucket = storage.bucket(gcsBucketName);
  const statePath = 'drive-sync/state.json';

  let state: SyncState = { processed: {}, alertedMismatches: {} };
  try {
    const [exists] = await bucket.file(statePath).exists();
    if (exists) {
      const [raw] = await bucket.file(statePath).download();
      state = JSON.parse(raw.toString('utf8')) as SyncState;
    }
  } catch (err) {
    console.warn('Could not read prior sync state; starting fresh.', err);
  }

  const saveState = async () => {
    if (dryRunOnly) return;
    await bucket.file(statePath).save(JSON.stringify(state, null, 2), { contentType: 'application/json' });
  };

  const driveFetch = async (url: string, init?: RequestInit) => {
    const res = await fetch(url, {
      ...init,
      headers: {
        Authorization: `Bearer ${driveToken}`,
        ...(init?.headers || {}),
      },
    });
    if (!res.ok) {
      throw new Error(`Drive API error ${res.status} on ${url}: ${await res.text()}`);
    }
    return res;
  };

  const moveDriveFile = async (file: DriveFile, targetFolderId: string) => {
    if (dryRunOnly) return;
    const prevParents = (file.parents || [driveFolderId]).join(',');
    const url = `${DRIVE_API}/files/${encodeURIComponent(file.id)}?addParents=${encodeURIComponent(targetFolderId)}&removeParents=${encodeURIComponent(prevParents)}&fields=id,parents`;
    await driveFetch(url, { method: 'PATCH' });
  };

  const apiCall = async (method: string, routePath: string, body?: unknown) => {
    const res = await fetch(`${apiBase}${routePath}`, {
      method,
      headers: {
        Authorization: String(idTokenHeaders.Authorization || idTokenHeaders.authorization || ''),
        'X-Agent-Key': agentKey,
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    let json: unknown = text;
    try {
      json = JSON.parse(text);
    } catch {
      // leave as text
    }
    return { status: res.status, ok: res.ok, json, raw: text };
  };

  // List non-trashed files directly inside the incoming Drive folder
  const q = encodeURIComponent(`'${driveFolderId}' in parents and trashed = false and mimeType != 'application/vnd.google-apps.folder'`);
  const listRes = await driveFetch(`${DRIVE_API}/files?q=${q}&fields=files(id,name,mimeType,size,modifiedTime,parents)&pageSize=100`);
  const listJson = (await listRes.json()) as { files: DriveFile[] };
  const files = listJson.files || [];

  const zipFiles = files.filter((f) => f.name.toLowerCase().endsWith('.zip'));
  const reportFiles = files.filter((f) => /export[-_]?report/i.test(f.name) && /\.(md|txt)$/i.test(f.name));
  const shaSidecars = files.filter((f) => f.name.toLowerCase().endsWith('.sha256'));

  console.log(
    `Found ${zipFiles.length} zip(s), ${shaSidecars.length} .sha256 sidecar(s), and ${reportFiles.length} EXPORT-REPORT file(s) in Drive folder.`,
  );
  if (zipFiles.length === 0) return;

  for (const zipFile of zipFiles) {
    const loadId = zipFile.name.replace(/\.zip$/i, '');
    const sidecar =
      shaSidecars.find((s) => s.name.toLowerCase() === `${zipFile.name.toLowerCase()}.sha256`) ||
      shaSidecars.find((s) => s.name.toLowerCase() === `${loadId.toLowerCase()}.sha256`);

    // Pair companion report strictly (optional when a .sha256 sidecar is already present)
    const companion =
      reportFiles.find((r) => r.name.toLowerCase() === `export-report-${loadId}.md`.toLowerCase()) ||
      reportFiles.find((r) => r.name.toLowerCase() === `export-report-${loadId}.txt`.toLowerCase()) ||
      reportFiles.find((r) => r.name.toLowerCase() === `${loadId}-export-report.md`.toLowerCase()) ||
      reportFiles.find((r) => r.name.toLowerCase() === `${loadId}-export-report.txt`.toLowerCase()) ||
      (zipFiles.length === 1 ? reportFiles.find((r) => /^export[-_]?report\.(md|txt)$/i.test(r.name)) : undefined);

    if (state.processed[loadId]?.status === 'processed') {
      console.log(`Skipping already processed loadId=${loadId}`);
      await moveDriveFile(zipFile, driveProcessedId);
      if (sidecar) await moveDriveFile(sidecar, driveProcessedId);
      if (companion) await moveDriveFile(companion, driveProcessedId);
      continue;
    }

    if (!sidecar && !companion) {
      console.log(`Waiting for .sha256 sidecar or companion EXPORT-REPORT for ${zipFile.name} — skipping for now.`);
      continue;
    }

    const workDir = fs.mkdtempSync(path.join(os.tmpdir(), `ft-drive-${loadId}-`));
    const zipLocalPath = path.join(workDir, zipFile.name);
    const extractDir = path.join(workDir, 'extracted');

    try {
      let reportText = '';
      if (companion) {
        const reportRes = await driveFetch(`${DRIVE_API}/files/${encodeURIComponent(companion.id)}?alt=media`);
        reportText = await reportRes.text();
      }

      let expectedSha: string | null = null;
      if (sidecar) {
        const sidecarRes = await driveFetch(`${DRIVE_API}/files/${encodeURIComponent(sidecar.id)}?alt=media`);
        const sidecarText = await sidecarRes.text();
        const m = sidecarText.match(/\b([a-fA-F0-9]{64})\b/);
        if (m) expectedSha = m[1].toLowerCase();
      }
      if (!expectedSha && reportText) {
        expectedSha = extractSha256FromReport(reportText, zipFile.name);
      }

      if (!expectedSha) {
        console.warn(`No 64-hex SHA-256 found for ${zipFile.name} in sidecar or report.`);
        const alertTarget = sidecar || companion || zipFile;
        if (state.alertedMismatches[alertTarget.id]?.modifiedTime !== (alertTarget.modifiedTime || '')) {
          await sendNotificationEmail(
            `[Family Archive] Drive Sync Waiting: Missing SHA-256 for ${zipFile.name}`,
            `Research Agent uploaded ${zipFile.name}, but no 64-character SHA-256 checksum was found in its .sha256 sidecar or EXPORT-REPORT.\n\nNo changes were made.`,
          );
          state.alertedMismatches[alertTarget.id] = { modifiedTime: alertTarget.modifiedTime || '', at: new Date().toISOString() };
          await saveState();
        }
        continue;
      }

      // Download zip file
      const zipRes = await driveFetch(`${DRIVE_API}/files/${encodeURIComponent(zipFile.id)}?alt=media`);
      const zipBuf = Buffer.from(await zipRes.arrayBuffer());
      fs.writeFileSync(zipLocalPath, zipBuf);

      const actualSha = sha256File(zipLocalPath);
      if (actualSha !== expectedSha) {
        console.error(`SHA-256 MISMATCH for ${zipFile.name}! expected=${expectedSha} actual=${actualSha}`);
        if (state.alertedMismatches[zipFile.id]?.modifiedTime !== (zipFile.modifiedTime || '')) {
          await sendNotificationEmail(
            `[Family Archive] Drive Sync Blocked: SHA-256 Mismatch (${zipFile.name})`,
            `Download aborted to protect the archive from a partial upload.\n\nFile: ${zipFile.name}\nExpected SHA-256: ${expectedSha}\nActual SHA-256:   ${actualSha}\n\nNo changes were made. Re-upload the zip once complete.`,
          );
          state.alertedMismatches[zipFile.id] = { modifiedTime: zipFile.modifiedTime || '', at: new Date().toISOString() };
          await saveState();
        }
        continue;
      }

      console.log(`SHA-256 verified for ${zipFile.name}: ${actualSha}`);

      // Archive verified package into private GCS incoming/
      if (!dryRunOnly) {
        await bucket.upload(zipLocalPath, { destination: `incoming/${loadId}/${zipFile.name}` });
        if (companion && reportText) {
          await bucket.file(`incoming/${loadId}/${companion.name}`).save(reportText, { contentType: 'text/markdown' });
        }
        if (sidecar) {
          await bucket.file(`incoming/${loadId}/${sidecar.name}`).save(`${actualSha}  ${zipFile.name}\n`, { contentType: 'text/plain' });
        }
      }

      // Safely extract & inspect bundle.json
      safeUnzip(zipLocalPath, extractDir);
      const bundlePath = findFileRecursive(extractDir, 'bundle.json');
      if (!bundlePath) {
        throw new Error(`No bundle.json found inside ${zipFile.name}.`);
      }
      const bundle = JSON.parse(fs.readFileSync(bundlePath, 'utf8')) as Record<string, unknown>;

      // Normalize optional null place_kind -> 'trip' only if present
      const journeysArr = Array.isArray(bundle.journeys) ? (bundle.journeys as Array<Record<string, unknown>>) : [];
      for (const j of journeysArr) {
        if (Array.isArray(j.stops)) {
          for (const s of j.stops as Array<Record<string, unknown>>) {
            if (s.place_kind === null) s.place_kind = 'home';
          }
        }
      }

      // Step 1: Strict dry-run lint BEFORE modifying production
      const dryRes = await apiCall('POST', '/api/v1/ingest/bulk', {
        ...bundle,
        dry_run: true,
        reindex: false,
      });

      if (!dryRes.ok) {
        const errPayload = {
          loadId,
          zipName: zipFile.name,
          sha256: actualSha,
          stage: 'dry-run',
          status: dryRes.status,
          error: dryRes.json,
          at: new Date().toISOString(),
        };
        if (!dryRunOnly) {
          await bucket.file(`failed/${loadId}/error.json`).save(JSON.stringify(errPayload, null, 2), {
            contentType: 'application/json',
          });
          await moveDriveFile(zipFile, driveFailedId);
          if (sidecar) await moveDriveFile(sidecar, driveFailedId);
          if (companion) await moveDriveFile(companion, driveFailedId);
          state.processed[loadId] = { sha256: actualSha, status: 'failed', at: new Date().toISOString(), summary: 'dry-run lint failed' };
          await saveState();
        }
        await sendNotificationEmail(
          `[Family Archive] Drive Sync Rejected (Lint Failed): ${loadId}`,
          `The export ${zipFile.name} passed SHA-256 verification but failed dry-run validation. Nothing was changed in the live archive.\n\nStatus: HTTP ${dryRes.status}\nDetail:\n${dryRes.raw.slice(0, 1500)}`,
        );
        continue;
      }

      if (dryRunOnly) {
        console.log(`[SYNC_DRY_RUN=1] Dry-run PASSED for ${loadId}. Stopping before live ingest.`);
        continue;
      }

      // Step 2: Chunked live ingest to avoid Cloud Run 504 timeouts
      const sendSection = async (section: Record<string, unknown>) => {
        const r = await apiCall('POST', '/api/v1/ingest/bulk', { ...section, reindex: false });
        if (!r.ok) throw new Error(`Bulk ingest failed (${r.status}): ${r.raw.slice(0, 500)}`);
      };

      if (Array.isArray(bundle.sources) && bundle.sources.length) await sendSection({ sources: bundle.sources });
      if (Array.isArray(bundle.people)) {
        for (const batch of chunk(bundle.people, 40)) await sendSection({ people: batch });
      }
      if (Array.isArray(bundle.unions)) {
        for (const batch of chunk(bundle.unions, 40)) await sendSection({ unions: batch });
      }
      for (const k of ['stories', 'journeys', 'lore', 'pages', 'questions']) {
        if (Array.isArray(bundle[k]) && (bundle[k] as unknown[]).length) {
          await sendSection({ [k]: bundle[k] });
        }
      }

      // Step 3: Media upload with SHA-256 dedupe
      let mediaUploaded = 0;
      let mediaDeduped = 0;
      const mediaDir = findMediaDir(extractDir);
      if (mediaDir && Array.isArray(bundle.media)) {
        for (const m of bundle.media as Array<Record<string, unknown>>) {
          const localRel = typeof m.file === 'string' ? m.file : typeof m.filename === 'string' ? m.filename : null;
          if (!localRel || !m.id || m.rehostable === false) continue;
          const fullMediaPath = path.join(mediaDir, path.basename(localRel));
          if (!fs.existsSync(fullMediaPath)) continue;
          const fileSha = sha256File(fullMediaPath);
          const bytes = fs.readFileSync(fullMediaPath);
          const initRes = await apiCall('POST', '/api/v1/ingest/media/initiate', {
            id: m.id,
            sha256: fileSha,
            mime_type: typeof m.mime_type === 'string' ? m.mime_type : mimeForExt(fullMediaPath),
            size_bytes: bytes.length,
            kind: m.kind || 'photo',
            caption_md: m.caption_md || '',
            credit: m.credit || '',
            visibility: m.visibility || 'family',
          });
          if (!initRes.ok) {
            console.warn(`Media initiate skipped for ${m.id} (${initRes.status})`);
            continue;
          }
          const initJson = initRes.json as { deduped?: boolean; uploadUrl?: string; upload_url?: string };
          if (initJson.deduped) {
            mediaDeduped += 1;
            continue;
          }
          const upUrl = initJson.uploadUrl || initJson.upload_url;
          if (upUrl) {
            const upRes = await fetch(upUrl, {
              method: 'PUT',
              headers: { 'Content-Type': typeof m.mime_type === 'string' ? m.mime_type : mimeForExt(fullMediaPath) },
              body: bytes,
            });
            if (upRes.ok) {
              await apiCall('POST', `/api/v1/ingest/media/${encodeURIComponent(String(m.id))}/complete`, { sha256: fileSha });
              mediaUploaded += 1;
            }
          }
        }
      }

      // Step 4: Reconcile
      const recRes = await apiCall('GET', '/api/v1/ingest/reconcile');
      const resultSummary = {
        loadId,
        zipName: zipFile.name,
        sha256: actualSha,
        mediaUploaded,
        mediaDeduped,
        reconcile: recRes.ok ? recRes.json : null,
        at: new Date().toISOString(),
      };

      await bucket.file(`processed/${loadId}/result.json`).save(JSON.stringify(resultSummary, null, 2), {
        contentType: 'application/json',
      });
      await moveDriveFile(zipFile, driveProcessedId);
      if (sidecar) await moveDriveFile(sidecar, driveProcessedId);
      if (companion) await moveDriveFile(companion, driveProcessedId);

      state.processed[loadId] = {
        sha256: actualSha,
        status: 'processed',
        at: new Date().toISOString(),
        summary: `media +${mediaUploaded} (${mediaDeduped} deduped)`,
      };
      await saveState();

      await sendNotificationEmail(
        `[Family Archive] Drive Sync Completed: ${loadId}`,
        `Verified & ingested ${zipFile.name} (SHA-256 matched).\n\nMedia uploaded: ${mediaUploaded} new, ${mediaDeduped} unchanged (SHA-256 deduped)\nReconcile snapshot: ${JSON.stringify(recRes.json || {}, null, 2)}\n\nMoved to Drive → Processed.`,
      );
      console.log(`Successfully processed ${loadId}!`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      console.error(`Failed processing ${zipFile.name}:`, msg);
      if (!dryRunOnly) {
        await bucket.file(`failed/${loadId}/error.json`).save(
          JSON.stringify({ loadId, zipName: zipFile.name, error: msg, at: new Date().toISOString() }, null, 2),
          { contentType: 'application/json' },
        );
        await moveDriveFile(zipFile, driveFailedId).catch(() => {});
        if (sidecar) await moveDriveFile(sidecar, driveFailedId).catch(() => {});
        if (companion) await moveDriveFile(companion, driveFailedId).catch(() => {});
      }
      await sendNotificationEmail(
        `[Family Archive] Drive Sync Error: ${loadId}`,
        `Processing ${zipFile.name} failed:\n\n${msg}\n\nPlease inspect Drive → Failed and Cloud Run Job logs.`,
      );
    } finally {
      fs.rmSync(workDir, { recursive: true, force: true });
    }
  }
}

main().catch((err) => {
  console.error('Fatal sync error:', err);
  process.exit(1);
});
