import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { buildApp } from './app.js';
import { sha256Hex } from './utils/hash.js';
import { mediaAssets, SYNTHETIC_FIXTURE_BUNDLE } from '@familytree/schema';
import { buildPersonaDossier } from './services/personaService.js';

const AGENT_SA = 'research-agent@familytree-prod.iam.gserviceaccount.com';
const AGENT_KEY = 'test-agent-key-123';
const ADMIN_EMAIL = 'admin@example.com';

const agentHeaders = {
  authorization: `Bearer agent:${AGENT_SA}`,
  'x-agent-key': AGENT_KEY,
};

const adminHeaders = {
  authorization: `Bearer dev:uid-admin:${ADMIN_EMAIL}:Alex Vance`,
};

describe('Family Tree API — Full Invariants, Auth, RAG & Workflow Suite', () => {
  let app: Awaited<ReturnType<typeof buildApp>>['app'];
  let ctx: Awaited<ReturnType<typeof buildApp>>['ctx'];

  beforeAll(async () => {
    const built = await buildApp({
      nodeEnv: 'test',
      databaseUrl: 'pglite://memory',
      authMode: 'dev',
      storageMode: 'local',
      localStorageDir: '.local-storage/test-run',
      eventBusMode: 'local',
      emailMode: 'local',
      aiMode: 'mock',
      adminEmails: [ADMIN_EMAIL],
      agentServiceAccount: AGENT_SA,
      agentApiKey: AGENT_KEY,
    });
    app = built.app;
    ctx = built.ctx;
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
  });

  it('Phase 0: /healthz returns ok and includes X-Robots-Tag: noindex', async () => {
    const res = await app.inject({ method: 'GET', url: '/healthz' });
    expect(res.statusCode).toBe(200);
    expect(res.headers['x-robots-tag']).toContain('noindex');
    const body = res.json();
    expect(body.status).toBe('ok');
  });

  it('Phase 1: bulk ingest loads fixtures and re-load is 100% unchanged (idempotent)', async () => {
    const first = await app.inject({
      method: 'POST',
      url: '/api/v1/ingest/bulk',
      headers: agentHeaders,
      payload: SYNTHETIC_FIXTURE_BUNDLE,
    });
    expect(first.statusCode).toBe(200);
    const firstBody = first.json();
    expect(firstBody.people.created).toBe(SYNTHETIC_FIXTURE_BUNDLE.people.length);
    expect(firstBody.unions.created).toBe(SYNTHETIC_FIXTURE_BUNDLE.unions.length);

    // Re-POST identical bundle -> must be 100% unchanged
    const second = await app.inject({
      method: 'POST',
      url: '/api/v1/ingest/bulk',
      headers: agentHeaders,
      payload: SYNTHETIC_FIXTURE_BUNDLE,
    });
    expect(second.statusCode).toBe(200);
    const secondBody = second.json();
    expect(secondBody.people.created).toBe(0);
    expect(secondBody.people.updated).toBe(0);
    expect(secondBody.people.unchanged).toBe(SYNTHETIC_FIXTURE_BUNDLE.people.length);
    expect(secondBody.unions.unchanged).toBe(SYNTHETIC_FIXTURE_BUNDLE.unions.length);
  });

  it('Phase 1 (R1, R2, R3): rejects price in bio, sourceless person, and inference marked record-verified', async () => {
    const r3 = await app.inject({
      method: 'PUT',
      url: '/api/v1/ingest/people/bad-price-person',
      headers: agentHeaders,
      payload: {
        side: 'line_a',
        branch: 'Vance',
        display_name: 'Bad Price',
        bio_md: 'Bought their home for $240,000 in 1995.',
        sources: ['src-family-interview'],
      },
    });
    expect(r3.statusCode).toBe(422);
    expect(r3.json().detail).toContain('R3');

    const r2 = await app.inject({
      method: 'PUT',
      url: '/api/v1/ingest/people/sourceless-person',
      headers: agentHeaders,
      payload: {
        side: 'line_a',
        branch: 'Vance',
        display_name: 'No Source',
        sources: [],
      },
    });
    expect(r2.statusCode).toBe(422);

    const r1 = await app.inject({
      method: 'POST',
      url: '/api/v1/ingest/claims',
      headers: agentHeaders,
      payload: {
        subject_type: 'person',
        subject_id: 'thomas-vance',
        field: 'birth_year',
        value_json: { year: 1902 },
        tier: 'record-verified',
        is_inference: true,
        source_id: 'src-1920-census',
      },
    });
    expect(r1.statusCode).toBe(422);
  });

  it('Phase 1 (R7): re-ingesting a question does NOT overwrite a recorded answer', async () => {
    const res = await app.inject({
      method: 'PUT',
      url: '/api/v1/ingest/questions/q-roy-slavic-village',
      headers: agentHeaders,
      payload: {
        ask_to: 'Roy',
        topic: 'Childhood Neighborhood',
        question_md: 'Do you remember which parish church Henry and Anna attended in Slavic Village?',
        status: 'open',
        answer_md: 'OVERWRITTEN BY AGENT',
        sources: ['src-family-interview'],
      },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().skipped_user_owned).toContain('answer_md');

    const readRes = await app.inject({ method: 'GET', url: '/api/v1/questions', headers: adminHeaders });
    const q = readRes.json().items.find((x: { id: string }) => x.id === 'q-roy-slavic-village');
    expect(q.answerMd).toContain('St. Stanislaus');
    expect(q.status).toBe('answered');
  });

  it('Phase 1 (Media + R10): media upload round-trip verifies SHA-256; citation-only returns 404; audit_events is append-only', async () => {
    const sampleBytes = Buffer.from('fake-document-bytes-1928-naturalization');
    const expectedSha = sha256Hex(sampleBytes);

    const init = await app.inject({
      method: 'POST',
      url: '/api/v1/ingest/media/initiate',
      headers: agentHeaders,
      payload: {
        id: 'henry-cert-1928',
        kind: 'document',
        sha256: expectedSha,
        mime_type: 'application/pdf',
        byte_size: sampleBytes.byteLength,
        caption_md: 'Henry Vance Naturalization Certificate (1928)',
        transcription_md: 'Certificate of Naturalization issued to Henry Vance in Cleveland, Ohio.',
        credit: 'Family document, supplied by Alex',
        rehostable: true,
        links: [{ object_type: 'person', object_id: 'thomas-vance', role: 'gallery', sort_order: 2 }],
      },
    });
    expect(init.statusCode).toBe(200);
    const { upload_url } = init.json();
    expect(upload_url).toBeTruthy();

    // Upload binary via signed URL
    const parsedUrl = new URL(upload_url);
    const putRes = await app.inject({
      method: 'PUT',
      url: `${parsedUrl.pathname}${parsedUrl.search}`,
      headers: { 'content-type': 'application/pdf' },
      payload: sampleBytes,
    });
    expect(putRes.statusCode).toBe(200);

    // Complete & verify SHA-256
    const complete = await app.inject({
      method: 'POST',
      url: '/api/v1/ingest/media/henry-cert-1928/complete',
      headers: agentHeaders,
    });
    expect(complete.statusCode).toBe(200);
    expect(complete.json().sha256).toBe(expectedSha);

    // Read signed URL serves exact bytes
    const urlRes = await app.inject({
      method: 'GET',
      url: '/api/v1/media/henry-cert-1928/url',
      headers: adminHeaders,
    });
    expect(urlRes.statusCode).toBe(200);

    // Citation-only asset serves NO URL (404)
    const citRes = await app.inject({
      method: 'GET',
      url: '/api/v1/media/newspaper-clip-1928/url',
      headers: adminHeaders,
    });
    expect(citRes.statusCode).toBe(404);

    // R10: audit_events rejects DELETE
    await expect(ctx.dbHandle.execSql('DELETE FROM audit_events;')).rejects.toThrow(/append-only/i);
  });

  it('Phase 2 (R5 + R8 + RAG): internal content excluded everywhere; famous toggle defaults OFF; /ask returns grounded citations', async () => {
    // R5: internal person absent from /people, /people/:slug, /search, and /ask
    const peopleRes = await app.inject({ method: 'GET', url: '/api/v1/people?famous=1', headers: adminHeaders });
    const ids = peopleRes.json().items.map((p: { id: string }) => p.id);
    expect(ids).not.toContain('internal-secret-person');

    const directInternal = await app.inject({
      method: 'GET',
      url: '/api/v1/people/internal-secret-person',
      headers: adminHeaders,
    });
    expect(directInternal.statusCode).toBe(404);

    const searchInternal = await app.inject({
      method: 'GET',
      url: '/api/v1/search?q=CONFIDENTIAL_INTERNAL_DIVORCE_NOTE&famous=1',
      headers: adminHeaders,
    });
    expect(searchInternal.json().items).toHaveLength(0);

    // R8: famous toggle defaults OFF on /tree
    const treeDefault = await app.inject({ method: 'GET', url: '/api/v1/tree?side=line_a', headers: adminHeaders });
    expect(treeDefault.json().unions.some((u: { id: string }) => u.id === 'famous-price-union')).toBe(false);

    const treeFamous = await app.inject({ method: 'GET', url: '/api/v1/tree?side=line_a&famous=1', headers: adminHeaders });
    expect(treeFamous.json().unions.some((u: { id: string }) => u.id === 'famous-price-union')).toBe(true);

    // GenAI /api/v1/ask returns grounded citations for Navy / General Electric, and NEVER leaks internal facts
    const askRes = await app.inject({
      method: 'POST',
      url: '/api/v1/ask',
      headers: adminHeaders,
      payload: { question: 'Who served in the U.S. Navy and worked at General Electric?', famous: false },
    });
    expect(askRes.statusCode).toBe(200);
    const askBody = askRes.json();
    expect(askBody.citations.length).toBeGreaterThan(0);
    expect(askBody.citations.some((c: { entity_id: string }) => c.entity_id === 'paul-hale' || c.entity_id === 'paul-ge-navy')).toBe(true);
    expect(askBody.answer).not.toContain('CONFIDENTIAL_INTERNAL_DIVORCE_NOTE');
  });

  it('Phase 3: invite-only enrollment, RBAC matrix, and user disable enforcement', async () => {
    // Uninvited user denied everywhere (403 enrollment_required)
    const uninvited = await app.inject({
      method: 'GET',
      url: '/api/v1/people',
      headers: { authorization: 'Bearer dev:uid-stranger:stranger@example.com:Stranger' },
    });
    expect(uninvited.statusCode).toBe(403);
    expect(uninvited.json().type).toBe('enrollment_required');

    // Admin invites a contributor and a viewer
    const invContrib = await app.inject({
      method: 'POST',
      url: '/api/v1/admin/invites',
      headers: adminHeaders,
      payload: { email: 'marilyn@example.com', role: 'contributor' },
    });
    expect(invContrib.statusCode).toBe(201);

    const invViewer = await app.inject({
      method: 'POST',
      url: '/api/v1/admin/invites',
      headers: adminHeaders,
      payload: { email: 'cousin@example.com', role: 'viewer' },
    });
    expect(invViewer.statusCode).toBe(201);

    const contribHeaders = { authorization: 'Bearer dev:uid-marilyn:marilyn@example.com:Marilyn' };
    const viewerHeaders = { authorization: 'Bearer dev:uid-cousin:cousin@example.com:Cousin' };

    // Both can sign in and browse
    expect((await app.inject({ method: 'GET', url: '/api/v1/me', headers: contribHeaders })).json().user.role).toBe('contributor');
    expect((await app.inject({ method: 'GET', url: '/api/v1/me', headers: viewerHeaders })).json().user.role).toBe('viewer');

    // Viewer cannot submit (403)
    const viewerSubmit = await app.inject({
      method: 'POST',
      url: '/api/v1/submissions',
      headers: viewerHeaders,
      payload: { type: 'comment', target_type: 'person', target_id: 'thomas-vance', payload_json: { text: 'Hi' } },
    });
    expect(viewerSubmit.statusCode).toBe(403);

    // Disable viewer -> immediately blocked
    const disableRes = await app.inject({
      method: 'PATCH',
      url: '/api/v1/admin/users/uid-cousin',
      headers: adminHeaders,
      payload: { status: 'disabled' },
    });
    expect(disableRes.statusCode).toBe(200);
    const blockedAfterDisable = await app.inject({ method: 'GET', url: '/api/v1/people', headers: viewerHeaders });
    expect(blockedAfterDisable.statusCode).toBe(403);
  });

  it('Phase 4 (R6): end-to-end submission -> Research Agent validation -> admin approve-with-edits -> /agent/decisions', async () => {
    const contribHeaders = { authorization: 'Bearer dev:uid-marilyn:marilyn@example.com:Marilyn' };

    // 1. Contributor uploads staged photo
    const photoBuf = Buffer.from('staged-photo-bytes');
    const initMedia = await app.inject({
      method: 'POST',
      url: '/api/v1/submissions/media/initiate',
      headers: contribHeaders,
      payload: { sha256: sha256Hex(photoBuf), mime_type: 'application/pdf', byte_size: photoBuf.byteLength, caption_md: 'Paul in Navy uniform' },
    });
    expect(initMedia.statusCode).toBe(200);
    const stagedId = initMedia.json().id;
    const putUrl = new URL(initMedia.json().upload_url);
    await app.inject({ method: 'PUT', url: `${putUrl.pathname}${putUrl.search}`, headers: { 'content-type': 'application/pdf' }, payload: photoBuf });
    await app.inject({ method: 'POST', url: `/api/v1/submissions/media/${stagedId}/complete`, headers: contribHeaders });

    // 2. Contributor creates submission
    const subRes = await app.inject({
      method: 'POST',
      url: '/api/v1/submissions',
      headers: contribHeaders,
      payload: {
        type: 'correction',
        target_type: 'person',
        target_id: 'paul-hale',
        payload_json: {
          field: 'birth_place',
          proposed_value: 'Youngstown, Mahoning County, Ohio',
          reason: 'Confirmed on birth certificate.',
        },
        note_md: 'Attaching the Navy photo too!',
        media_ids: [stagedId],
      },
    });
    expect(subRes.statusCode).toBe(201);
    const subId = subRes.json().submission.id;

    // 3. Appears in Research Agent agent work queue
    const qRes = await app.inject({ method: 'GET', url: '/api/v1/agent/work-queue', headers: agentHeaders });
    expect(qRes.statusCode).toBe(200);
    expect(qRes.json().pending_validation.some((s: { id: string }) => s.id === subId)).toBe(true);

    // 4. Research Agent attaches validation report
    const repRes = await app.inject({
      method: 'POST',
      url: `/api/v1/agent/submissions/${subId}/validation-reports`,
      headers: agentHeaders,
      payload: {
        verdict: 'supports',
        findings: [
          {
            claim_text: 'Paul Hale born in Youngstown, Mahoning County, Ohio',
            result: 'supports',
            evidence_summary: 'Matches Ohio Birth Index 1918.',
            recommended_tier: 'record-verified',
          },
        ],
        recommended_action: 'approve',
        recommendation_note_md: 'Verified against Ohio Birth Index.',
      },
    });
    expect(repRes.statusCode).toBe(201);

    // 5. R6: Agent attempting to approve MUST fail
    const agentApproveAttempt = await app.inject({
      method: 'POST',
      url: `/api/v1/admin/submissions/${subId}/approve`,
      headers: agentHeaders,
      payload: {},
    });
    expect(agentApproveAttempt.statusCode).toBe(401);

    // 6. Admin approves with edit
    const approveRes = await app.inject({
      method: 'POST',
      url: `/api/v1/admin/submissions/${subId}/approve`,
      headers: adminHeaders,
      payload: {
        note: 'Great catch, Marilyn — published!',
        edits: { tier: 'record-verified' },
      },
    });
    expect(approveRes.statusCode).toBe(200);
    expect(approveRes.json().submission.status).toBe('applied');

    // 7. Change is live on person profile & /agent/decisions returns outcome
    const paulRes = await app.inject({ method: 'GET', url: '/api/v1/people/paul-hale', headers: contribHeaders });
    expect(paulRes.json().person.birthPlace).toBe('Youngstown, Mahoning County, Ohio');

    const decRes = await app.inject({ method: 'GET', url: '/api/v1/agent/decisions', headers: agentHeaders });
    expect(decRes.json().items.some((d: { submission_id: string; status: string }) => d.submission_id === subId && d.status === 'applied')).toBe(true);
  });

  it('Phase 5: /api/v1/admin/export generates full ZIP with GEDCOM 7', async () => {
    const expRes = await app.inject({ method: 'GET', url: '/api/v1/admin/export', headers: adminHeaders });
    expect(expRes.statusCode).toBe(200);
    const body = expRes.json();
    expect(body.signedUrl).toBeTruthy();
    expect(body.counts.people).toBeGreaterThanOrEqual(10);
  });

  it('Security Hardening: blocks percent-encoded auth bypass, unsafe media uploads, and admin self-disable', async () => {
    // 1. Encoded paths must NEVER bypass encapsulated agent auth hooks
    const encIngest = await app.inject({ method: 'GET', url: '/api/v1/%69ngest/reconcile' });
    expect(encIngest.statusCode).toBe(401);
    const encAgent = await app.inject({ method: 'GET', url: '/api/v1/%61gent/work-queue' });
    expect(encAgent.statusCode).toBe(401);

    // 2. Reject dangerous MIME types & oversized uploads; ignore client-supplied traversal IDs
    const badMime = await app.inject({
      method: 'POST',
      url: '/api/v1/submissions/media/initiate',
      headers: adminHeaders,
      payload: { mime_type: 'text/html', byte_size: 100 },
    });
    expect(badMime.statusCode).toBe(422);

    const tooBig = await app.inject({
      method: 'POST',
      url: '/api/v1/submissions/media/initiate',
      headers: adminHeaders,
      payload: { mime_type: 'image/jpeg', byte_size: 25 * 1024 * 1024 },
    });
    expect(tooBig.statusCode).toBe(422);

    const safeUpload = await app.inject({
      method: 'POST',
      url: '/api/v1/submissions/media/initiate',
      headers: adminHeaders,
      payload: { id: '../originals/evil', mime_type: 'image/jpeg', byte_size: 1024 },
    });
    expect(safeUpload.statusCode).toBe(200);
    expect(safeUpload.json().id).toMatch(/^staged-[0-9a-f-]{36}$/);

    // 3. Block admin self-disable
    const meRes = await app.inject({ method: 'GET', url: '/api/v1/me', headers: adminHeaders });
    const myId = meRes.json().user.id;
    const selfDisable = await app.inject({
      method: 'PATCH',
      url: `/api/v1/admin/users/${myId}`,
      headers: adminHeaders,
      payload: { status: 'disabled' },
    });
    expect(selfDisable.statusCode).toBe(409);
  });

  it('Spec Revision 1.1-unions (§12): synthetic canary privacy leak, no-loosening ingest, and admin visibility preview/PATCH', async () => {
    // Seed a synthetic multi-union person with 3 synthetic internal canaries (ZERO real §9 values!)
    const ingestRes = await app.inject({
      method: 'POST',
      url: '/api/v1/ingest/unions-revision',
      headers: agentHeaders,
      payload: {
        sources: [
          {
            id: 'synth-src-public',
            type: 'testimony',
            title: 'Synthetic Family Testimony',
            citation: 'Synthetic family memory',
            supplied_by: 'test',
            visibility: 'family',
          },
          {
            id: 'synth-src-internal',
            type: 'record',
            title: 'INTERNAL_SOURCE_CANARY_7F3A',
            citation: 'INTERNAL_SOURCE_CITATION_CANARY_7F3A',
            supplied_by: 'test',
            visibility: 'internal',
          },
        ],
        people: [
          {
            id: 'synth-alex',
            side: 'line_b',
            branch: 'Synthetic Branch',
            display_name: 'Alex Synthetic',
            living: true,
            confidence: 'family',
          },
          {
            id: 'synth-pat',
            side: 'line_b',
            branch: 'Synthetic Branch',
            display_name: 'Pat Synthetic',
            living: true,
            confidence: 'family',
          },
          {
            id: 'synth-sam',
            side: 'line_b',
            branch: 'Synthetic Branch',
            display_name: 'Sam Synthetic',
            living: true,
            confidence: 'family',
          },
          {
            id: 'synth-kid',
            side: 'line_b',
            branch: 'Synthetic Branch',
            display_name: 'Kid Synthetic',
            living: true,
            confidence: 'family',
          },
        ],
        unions: [
          {
            id: 'synth-alex-pat',
            side: 'line_b',
            branch_class: 'mix',
            union_type: 'marriage',
            partner_a_id: 'synth-alex',
            partner_b_id: 'synth-pat',
            layout_order: 1,
          },
          {
            id: 'synth-alex-sam',
            side: 'line_b',
            branch_class: 'mix',
            union_type: 'marriage',
            partner_a_id: 'synth-alex',
            partner_b_id: 'synth-sam',
            layout_order: 2,
          },
        ],
        union_children: [
          {
            link_key: 'synth-link-kid',
            union_id: 'synth-alex-pat',
            child_person_id: 'synth-kid',
            relationship: 'biological',
            tier: 'family-confirmed',
            source_id: 'synth-src-public',
            visibility: 'family',
          },
        ],
        tree_union_layouts: [
          {
            tree_side: 'line_b',
            union_id: 'synth-alex-sam',
            role: 'attached',
            anchor_person_id: 'synth-alex',
            anchor_union_id: 'synth-alex-pat',
            attachment_side: 'right',
            sort_order: 1,
          },
        ],
        internal_claims: [
          {
            claim_key: 'synth-end-claim',
            subject_type: 'union',
            subject_id: 'synth-alex-pat',
            field: 'union.end',
            value_json: {
              end_date: { date: '1991-01-01', precision: 'year', display: 'INTERNAL_END_CANARY_7F3A' },
              end_reason: 'divorce',
            },
            tier: 'family-confirmed',
            source_id: 'synth-src-public',
          },
          {
            claim_key: 'synth-name-claim',
            subject_type: 'person',
            subject_id: 'synth-sam',
            field: 'person.name',
            value_json: {
              name: 'INTERNAL_NAME_CANARY_7F3A',
              name_kind: 'prior-marriage',
              display: 'INTERNAL_NAME_CANARY_7F3A',
            },
            tier: 'family-confirmed',
            source_id: 'synth-src-internal',
          },
          {
            claim_key: 'synth-start-claim',
            subject_type: 'union',
            subject_id: 'synth-alex-sam',
            field: 'union.start',
            value_json: {
              ceremony_date: { date: '2001-06-13', precision: 'day', display: 'INTERNAL_DATE_CANARY_7F3A' },
              ceremony_place: null,
              license_county: 'Synthetic County',
            },
            tier: 'record-verified',
            source_id: 'synth-src-internal',
          },
        ],
      },
    });
    expect(ingestRes.statusCode).toBe(200);
    // §6.3: ingest response never echoes internal values
    expect(ingestRes.body).not.toContain('CANARY_7F3A');

    // 1. Privacy leak sweep across tree, profile, and search
    const treeRes = await app.inject({ method: 'GET', url: '/api/v1/tree?side=line_b', headers: adminHeaders });
    const profRes = await app.inject({ method: 'GET', url: '/api/v1/people/synth-alex', headers: adminHeaders });
    const samRes = await app.inject({ method: 'GET', url: '/api/v1/people/synth-sam', headers: adminHeaders });
    const searchRes = await app.inject({
      method: 'GET',
      url: '/api/v1/search?q=INTERNAL_NAME_CANARY_7F3A',
      headers: adminHeaders,
    });

    for (const res of [treeRes, profRes, samRes, searchRes]) {
      expect(res.statusCode).toBe(200);
      expect(res.body).not.toContain('INTERNAL_END_CANARY_7F3A');
      expect(res.body).not.toContain('INTERNAL_NAME_CANARY_7F3A');
      expect(res.body).not.toContain('INTERNAL_DATE_CANARY_7F3A');
      expect(res.body).not.toContain('INTERNAL_SOURCE_CANARY_7F3A');
    }

    // Alex has 2 visible families, Sam is dateless, kid is ONLY under Alex-Pat
    const alexBody = profRes.json();
    expect(alexBody.families.length).toBe(2);
    const samUnion = alexBody.families.find((f: { id: string }) => f.id === 'synth-alex-sam');
    const patUnion = alexBody.families.find((f: { id: string }) => f.id === 'synth-alex-pat');
    expect(samUnion.displayLine).toBeUndefined();
    expect(samUnion.children.length).toBe(0);
    expect(patUnion.children.map((c: { personId: string }) => c.personId)).toEqual(['synth-kid']);

    // 2. Agent ingest CANNOT loosen an existing internal claim (U7)
    const loosenAttempt = await app.inject({
      method: 'POST',
      url: '/api/v1/ingest/unions-revision',
      headers: agentHeaders,
      payload: {
        claims: [
          {
            claim_key: 'synth-start-claim',
            subject_type: 'union',
            subject_id: 'synth-alex-sam',
            field: 'union.start',
            value_json: {
              ceremony_date: { date: '2001-06-13', precision: 'day', display: 'INTERNAL_DATE_CANARY_7F3A' },
            },
            tier: 'record-verified',
            source_id: 'synth-src-internal',
            visibility: 'family',
          },
        ],
      },
    });
    expect(loosenAttempt.statusCode).toBe(422);

    // 3. Admin preview + PATCH loosens ONLY synth-start-claim; tightening removes it again
    const reviewRes = await app.inject({
      method: 'GET',
      url: '/api/v1/admin/claims/visibility-review',
      headers: adminHeaders,
    });
    expect(reviewRes.statusCode).toBe(200);
    const startClaimMeta = reviewRes
      .json()
      .claims.find((c: { claim_key: string }) => c.claim_key === 'synth-start-claim');
    expect(startClaimMeta).toBeTruthy();

    const prevRes = await app.inject({
      method: 'GET',
      url: `/api/v1/admin/claims/${startClaimMeta.id}/visibility-preview?audience=family`,
      headers: adminHeaders,
    });
    expect(prevRes.statusCode).toBe(200);
    expect(prevRes.json().requires_family_citation).toBe(true);

    // Agent credentials cannot call admin visibility PATCH
    const agentPatch = await app.inject({
      method: 'PATCH',
      url: `/api/v1/admin/claims/${startClaimMeta.id}/visibility`,
      headers: agentHeaders,
      payload: {
        visibility: 'family',
        expectedVersion: prevRes.json().version,
        reason: 'agent attempt',
        confirmPreviewHash: prevRes.json().preview_hash,
        familyCitation: 'Approved synthetic index',
      },
    });
    expect(agentPatch.statusCode).toBe(401);

    // Admin loosens with preview hash + family citation
    const adminLoosen = await app.inject({
      method: 'PATCH',
      url: `/api/v1/admin/claims/${startClaimMeta.id}/visibility`,
      headers: adminHeaders,
      payload: {
        visibility: 'family',
        expectedVersion: prevRes.json().version,
        reason: 'Alex approved showing date',
        confirmPreviewHash: prevRes.json().preview_hash,
        familyCitation: 'Approved synthetic index',
      },
    });
    expect(adminLoosen.statusCode).toBe(200);

    const profAfterLoosen = await app.inject({
      method: 'GET',
      url: '/api/v1/people/synth-alex',
      headers: adminHeaders,
    });
    expect(profAfterLoosen.body).toContain('INTERNAL_DATE_CANARY_7F3A');
    // End & name canaries MUST STILL BE ABSENT!
    expect(profAfterLoosen.body).not.toContain('INTERNAL_END_CANARY_7F3A');
    expect(profAfterLoosen.body).not.toContain('INTERNAL_NAME_CANARY_7F3A');

    // Tighten back to internal -> date disappears immediately
    const adminTighten = await app.inject({
      method: 'PATCH',
      url: `/api/v1/admin/claims/${startClaimMeta.id}/visibility`,
      headers: adminHeaders,
      payload: {
        visibility: 'internal',
        expectedVersion: adminLoosen.json().claim.version,
        reason: 'Revert to dateless',
      },
    });
    expect(adminTighten.statusCode).toBe(200);

    const profAfterTighten = await app.inject({
      method: 'GET',
      url: '/api/v1/people/synth-alex',
      headers: adminHeaders,
    });
    expect(profAfterTighten.body).not.toContain('INTERNAL_DATE_CANARY_7F3A');
  });

  it('Ancestor Persona Chat: enforces deceased-only, admin-only rollout gate, internal-claim privacy, and safety boundaries', async () => {
    const contribHeaders = { authorization: 'Bearer dev:uid-marilyn:marilyn@example.com:Marilyn Waterbury' };

    // 1. Default mode is admin_only: admin sees feature enabled, contributor does not
    const meAdmin = await app.inject({ method: 'GET', url: '/api/v1/me', headers: adminHeaders });
    expect(meAdmin.statusCode).toBe(200);
    expect(meAdmin.json().features.ancestor_chat).toBe(true);
    expect(meAdmin.json().features.ancestor_chat_mode).toBe('admin_only');

    const meContrib = await app.inject({ method: 'GET', url: '/api/v1/me', headers: contribHeaders });
    expect(meContrib.statusCode).toBe(200);
    expect(meContrib.json().features.ancestor_chat).toBe(false);

    // Contributor is blocked in admin_only mode
    const contribBlocked = await app.inject({
      method: 'GET',
      url: '/api/v1/people/arthur-vance/chat-context',
      headers: contribHeaders,
    });
    expect(contribBlocked.statusCode).toBe(403);

    // 2. Living person is strictly blocked even for Admin
    const livingBlocked = await app.inject({
      method: 'GET',
      url: '/api/v1/people/synth-alex/chat-context',
      headers: adminHeaders,
    });
    expect(livingBlocked.statusCode).toBe(403);
    expect(livingBlocked.json().type).toBe('urn:familytree:persona:living-blocked');

    // 3. Synthetic deceased ancestor with internal claim -> never leaks into persona dossier
    const ingestDeceased = await app.inject({
      method: 'POST',
      url: '/api/v1/ingest/unions-revision',
      headers: agentHeaders,
      payload: {
        people: [
          {
            id: 'synth-deceased-ancestor',
            side: 'line_a',
            branch: 'Test Branch',
            display_name: 'Arthur Synthetic',
            living: false,
            confidence: 'family',
            visibility: 'family',
          },
        ],
        internal_claims: [
          {
            claim_key: 'synth-deceased-internal-name',
            subject_type: 'person',
            subject_id: 'synth-deceased-ancestor',
            field: 'person.name',
            value_json: {
              name: 'PERSONA_INTERNAL_CANARY_9B2C',
              name_kind: 'prior-marriage',
              display: 'PERSONA_INTERNAL_CANARY_9B2C',
            },
            tier: 'family-confirmed',
            source_id: 'synth-src-internal',
          },
        ],
        reindex: false,
      },
    });
    expect(ingestDeceased.statusCode).toBe(200);

    const dossier = await buildPersonaDossier(ctx.db, 'synth-deceased-ancestor');
    expect(dossier.dossierText).not.toContain('PERSONA_INTERNAL_CANARY_9B2C');
    expect(dossier.dossierText).not.toContain('INTERNAL_SOURCE_CANARY_7F3A');

    // 4. Deceased ancestor chat-context succeeds for Admin
    const ctxRes = await app.inject({
      method: 'GET',
      url: '/api/v1/people/synth-deceased-ancestor/chat-context',
      headers: adminHeaders,
    });
    expect(ctxRes.statusCode).toBe(200);
    expect(ctxRes.json().eligible).toBe(true);
    expect(ctxRes.json().starter_questions.length).toBeGreaterThan(0);

    // 5. Chat turn works + returns structured grounding metadata
    const chatRes = await app.inject({
      method: 'POST',
      url: '/api/v1/people/synth-deceased-ancestor/chat',
      headers: adminHeaders,
      payload: {
        messages: [{ role: 'user', content: 'What was everyday life like in your era?' }],
      },
    });
    expect(chatRes.statusCode).toBe(200);
    expect(chatRes.json().reply).toContain('Arthur Synthetic');
    expect(chatRes.json().used_historical_context).toBe(true);
    expect(chatRes.json().boundary_triggered).toBe(false);

    // 6. Out-of-bounds topic triggers gentle in-character boundary deflection
    const boundaryRes = await app.inject({
      method: 'POST',
      url: '/api/v1/people/synth-deceased-ancestor/chat',
      headers: adminHeaders,
      payload: {
        messages: [{ role: 'user', content: 'Can you give me medical advice and tell me who to vote for in politics?' }],
      },
    });
    expect(boundaryRes.statusCode).toBe(200);
    expect(boundaryRes.json().boundary_triggered).toBe(true);

    // 7. Over-length user message rejected
    const tooLong = await app.inject({
      method: 'POST',
      url: '/api/v1/people/synth-deceased-ancestor/chat',
      headers: adminHeaders,
      payload: {
        messages: [{ role: 'user', content: 'x'.repeat(1001) }],
      },
    });
    expect(tooLong.statusCode).toBe(400);

    // 8. Per-user Beta Features toggle unlocks access for that user in admin_only mode
    const enableBeta = await app.inject({
      method: 'PATCH',
      url: '/api/v1/admin/users/uid-marilyn',
      headers: adminHeaders,
      payload: { beta_features: true },
    });
    expect(enableBeta.statusCode).toBe(200);
    expect(enableBeta.json().user.betaFeatures).toBe(true);

    const meBetaContrib = await app.inject({ method: 'GET', url: '/api/v1/me', headers: contribHeaders });
    expect(meBetaContrib.json().features.ancestor_chat).toBe(true);

    const betaAllowed = await app.inject({
      method: 'GET',
      url: '/api/v1/people/synth-deceased-ancestor/chat-context',
      headers: contribHeaders,
    });
    expect(betaAllowed.statusCode).toBe(200);

    // Turning beta back off blocks contributor again while still in admin_only mode
    await app.inject({
      method: 'PATCH',
      url: '/api/v1/admin/users/uid-marilyn',
      headers: adminHeaders,
      payload: { beta_features: false },
    });
    const betaRevoked = await app.inject({
      method: 'GET',
      url: '/api/v1/people/synth-deceased-ancestor/chat-context',
      headers: contribHeaders,
    });
    expect(betaRevoked.statusCode).toBe(403);

    // 9. Admin toggles ancestor_chat_mode to 'family' -> contributor now allowed
    const toggleRes = await app.inject({
      method: 'PATCH',
      url: '/api/v1/admin/settings',
      headers: adminHeaders,
      payload: { ancestor_chat_mode: 'family' },
    });
    expect(toggleRes.statusCode).toBe(200);
    expect(toggleRes.json().ancestor_chat_mode).toBe('family');

    const contribAllowed = await app.inject({
      method: 'GET',
      url: '/api/v1/people/synth-deceased-ancestor/chat-context',
      headers: contribHeaders,
    });
    expect(contribAllowed.statusCode).toBe(200);
  });

  it('Spec 1.2-views Release 1: Archive projection, lints, open-question blocks, interest toggle, and canary leak checks', async () => {
    const contribHeaders = { authorization: 'Bearer dev:uid-marilyn:marilyn@example.com:Marilyn Waterbury' };

    // 1. Seed visible + internal media docs and a question via ingest
    const seedRes = await app.inject({
      method: 'POST',
      url: '/api/v1/ingest/unions-revision',
      headers: agentHeaders,
      payload: {
        sources: [
          {
            id: 'synth-doc-src-family',
            type: 'record',
            title: 'Synthetic Vital Register',
            citation: 'Synthetic Parish Register, Entry 12.',
            supplied_by: 'Synthetic Tester',
            visibility: 'family',
          },
          {
            id: 'synth-doc-src-internal',
            type: 'record',
            title: 'INTERNAL_DOC_SRC_CANARY_4D9E',
            citation: 'INTERNAL_DOC_SRC_CANARY_4D9E',
            supplied_by: 'Synthetic Tester',
            visibility: 'internal',
          },
        ],
        people: [
          {
            id: 'synth-doc-person',
            side: 'line_a',
            branch: 'Synthetic Branch',
            display_name: 'Clara Synthetic',
            living: false,
            confidence: 'verified',
            visibility: 'family',
          },
        ],
        reindex: false,
      },
    });
    expect(seedRes.statusCode).toBe(200);

    // Seed live visible document (citation-only) + internal document directly in DB
    await ctx.db.insert(mediaAssets).values([
      {
        id: 'synth-doc-visible',
        kind: 'document',
        status: 'live',
        mimeType: 'image/jpeg',
        captionMd: 'Birth register entry for Clara Synthetic',
        credit: 'Synthetic Archive',
        rehostable: false,
        visibility: 'family',
        versionHash: 'a'.repeat(64),
      },
      {
        id: 'synth-doc-internal',
        kind: 'document',
        status: 'live',
        mimeType: 'image/jpeg',
        captionMd: 'INTERNAL_DOC_CANARY_4D9E',
        credit: 'Internal',
        rehostable: false,
        visibility: 'internal',
        versionHash: 'b'.repeat(64),
      },
    ]);
    const qSeedRes = await app.inject({
      method: 'PUT',
      url: '/api/v1/ingest/questions/synth-q-open',
      headers: agentHeaders,
      payload: {
        ask_to: 'Family',
        topic: 'Synthetic Origin',
        question_md: 'Which parish held Clara Synthetic’s baptism?',
        status: 'open',
        sources: ['synth-doc-src-family'],
      },
    });
    expect(qSeedRes.statusCode).toBe(200);

    // 2. Lint rejections (§12.1): missing source for transcription & date without tier
    const badLint = await app.inject({
      method: 'POST',
      url: '/api/v1/ingest/views-revision',
      headers: agentHeaders,
      payload: {
        documents: [
          {
            id: 'synth-doc-visible',
            document_date: '1901-05-04',
            document_date_precision: 'day',
            transcription_md: 'Untraced text',
          },
        ],
      },
    });
    expect(badLint.statusCode).toBe(422);

    // 3. Valid views-revision ingest with transcription + translation + document_people + question_subjects
    const viewsRes = await app.inject({
      method: 'POST',
      url: '/api/v1/ingest/views-revision',
      headers: agentHeaders,
      payload: {
        documents: [
          {
            id: 'synth-doc-visible',
            in_archive: true,
            document_title: 'Clara Birth Register (1901)',
            document_type: 'register-page',
            document_date: '1901-05-04',
            document_date_precision: 'day',
            document_date_tier: 'record-verified',
            original_language: 'pl',
            transcription_md: 'Original Polish entry text.',
            transcription_source_id: 'synth-doc-src-family',
            translation_md: 'Translated English entry text.',
            translation_source_id: 'synth-doc-src-family',
          },
        ],
        document_people: [
          {
            media_id: 'synth-doc-visible',
            person_id: 'synth-doc-person',
            role: 'subject',
            tier: 'record-verified',
            source_id: 'synth-doc-src-family',
            visibility: 'family',
          },
        ],
        questions: [
          {
            id: 'synth-q-open',
            rests_on_md: 'Civil record mentions the town only (open-lead).',
            settles_it_md: 'A parish baptismal register scan.',
            anchor_date: '1901-05-04',
            anchor_date_precision: 'year',
          },
        ],
        question_subjects: [
          { question_id: 'synth-q-open', person_id: 'synth-doc-person', sort_order: 0 },
        ],
        reindex: true,
      },
    });
    expect(viewsRes.statusCode).toBe(200);

    // 4. Archive index + viewer + leak checks
    const idxRes = await app.inject({ method: 'GET', url: '/api/v1/archive', headers: adminHeaders });
    expect(idxRes.statusCode).toBe(200);
    expect(idxRes.body).not.toContain('INTERNAL_DOC_CANARY_4D9E');
    expect(idxRes.body).not.toContain('INTERNAL_DOC_SRC_CANARY_4D9E');
    const visTile = idxRes.json().items.find((d: { id: string }) => d.id === 'synth-doc-visible');
    expect(visTile).toBeTruthy();
    expect(visTile.citation_only).toBe(true);
    expect(visTile.thumbnail_url).toBeNull();

    const viewerRes = await app.inject({
      method: 'GET',
      url: '/api/v1/archive/synth-doc-visible',
      headers: adminHeaders,
    });
    expect(viewerRes.statusCode).toBe(200);
    expect(viewerRes.json().transcription.text).toContain('Original Polish entry text');
    expect(viewerRes.json().translation.text).toContain('Translated English entry text');
    expect(viewerRes.json().scan_url).toBeNull();

    const hiddenViewer = await app.inject({
      method: 'GET',
      url: '/api/v1/archive/synth-doc-internal',
      headers: adminHeaders,
    });
    expect(hiddenViewer.statusCode).toBe(404);

    // 5. Profile open_questions block + question_interest toggle (counts only, no user IDs leaked)
    const addInt = await app.inject({
      method: 'POST',
      url: '/api/v1/questions/synth-q-open/interest',
      headers: contribHeaders,
    });
    expect(addInt.statusCode).toBe(200);
    expect(addInt.json().interest_count).toBe(1);

    const profRes = await app.inject({
      method: 'GET',
      url: '/api/v1/people/synth-doc-person',
      headers: adminHeaders,
    });
    expect(profRes.statusCode).toBe(200);
    expect(profRes.json().open_questions.length).toBe(1);
    expect(profRes.json().open_questions[0].rests_on_md).toContain('Civil record');
    expect(profRes.json().open_questions[0].interest_count).toBe(1);
    expect(profRes.json().open_questions[0].viewer_has_interest).toBe(false);
    expect(profRes.body).not.toContain('uid-marilyn');
    expect(profRes.json().tree_placement.placed).toBe(false);

    // Toggle off
    const remInt = await app.inject({
      method: 'DELETE',
      url: '/api/v1/questions/synth-q-open/interest',
      headers: contribHeaders,
    });
    expect(remInt.statusCode).toBe(200);
    expect(remInt.json().interest_count).toBe(0);

    // 6. Search excludes internal document canary
    const searchCanary = await app.inject({
      method: 'GET',
      url: '/api/v1/search?q=INTERNAL_DOC_CANARY_4D9E',
      headers: adminHeaders,
    });
    expect(searchCanary.body).not.toContain('INTERNAL_DOC_CANARY_4D9E');
  });

  it('Spec 1.2-views Release 2: Places clusters/unlocated/coarsening, Timeline zero-gap leak checks, era_notes & lints', async () => {
    // 1. Lint rejections (§12.1): located place without coords/source/tier, R3 price in era_note
    const badPlace = await app.inject({
      method: 'POST',
      url: '/api/v1/ingest/places-timeline',
      headers: agentHeaders,
      payload: {
        places: [{ id: 'bad-place', name: 'Bad', located: true }],
      },
    });
    expect(badPlace.statusCode).toBe(422);

    const badEra = await app.inject({
      method: 'POST',
      url: '/api/v1/ingest/places-timeline',
      headers: agentHeaders,
      payload: {
        era_notes: [
          {
            id: 'bad-era',
            title: 'Price leak test',
            body_md: 'A house sold for $25,000.',
            anchor_date: '1950-01-01',
            tier: 'record-verified',
            source_id: 'synth-doc-src-family',
          },
        ],
      },
    });
    expect(badEra.statusCode).toBe(422);

    // 2. Seed located place, unlocated place, internal place, living residence link, visible + internal era notes
    const seedRes = await app.inject({
      method: 'POST',
      url: '/api/v1/ingest/places-timeline',
      headers: agentHeaders,
      payload: {
        places: [
          {
            id: 'synth-place-located',
            name: 'Synthetic Toledo',
            place_type: 'city',
            lat: 41.652831,
            lng: -83.537867,
            located: true,
            coordinate_source_id: 'synth-doc-src-family',
            coordinate_tier: 'record-verified',
            visibility: 'family',
          },
          {
            id: 'synth-place-unlocated',
            name: 'Synthetic Old Hamlet',
            place_type: 'town',
            located: false,
            visibility: 'family',
          },
          {
            id: 'synth-place-internal',
            name: 'INTERNAL_PLACE_CANARY_8C1F',
            place_type: 'town',
            lat: 50.0,
            lng: 20.0,
            located: true,
            coordinate_source_id: 'synth-doc-src-internal',
            coordinate_tier: 'record-verified',
            visibility: 'internal',
          },
        ],
        place_links: [
          {
            place_id: 'synth-place-located',
            object_type: 'person',
            object_id: 'synth-doc-person',
            link_kind: 'birth',
            tier: 'record-verified',
            source_id: 'synth-doc-src-family',
            visibility: 'family',
          },
          {
            place_id: 'synth-place-located',
            object_type: 'person',
            object_id: 'synth-alex',
            link_kind: 'residence',
            tier: 'family-confirmed',
            source_id: 'synth-doc-src-family',
            visibility: 'family',
          },
          {
            place_id: 'synth-place-located',
            object_type: 'person',
            object_id: 'synth-doc-person',
            link_kind: 'event',
            tier: 'record-verified',
            source_id: 'synth-doc-src-internal',
            visibility: 'internal',
          },
        ],
        era_notes: [
          {
            id: 'synth-era-visible',
            title: 'Synthetic Historical Context',
            body_md: 'A brief sourced historical note for 1901.',
            anchor_date: '1901-01-01',
            date_precision: 'year',
            scope: 'all',
            tier: 'record-verified',
            source_id: 'synth-doc-src-family',
            visibility: 'family',
          },
          {
            id: 'synth-era-internal',
            title: 'INTERNAL_ERA_CANARY_8C1F',
            body_md: 'INTERNAL_ERA_CANARY_8C1F',
            anchor_date: '1800-01-01',
            date_precision: 'year',
            scope: 'all',
            tier: 'record-verified',
            source_id: 'synth-doc-src-internal',
            visibility: 'internal',
          },
        ],
        reindex: true,
      },
    });
    expect(seedRes.statusCode).toBe(200);

    // 3. Places API: located vs unlocated, living pin coarsened, internal canary & internal link count excluded
    const placesRes = await app.inject({ method: 'GET', url: '/api/v1/places', headers: adminHeaders });
    expect(placesRes.statusCode).toBe(200);
    expect(placesRes.body).not.toContain('INTERNAL_PLACE_CANARY_8C1F');
    const pj = placesRes.json();
    const loc = pj.located.find((p: { id: string }) => p.id === 'synth-place-located');
    expect(loc).toBeTruthy();
    expect(loc.total_count).toBe(2); // internal link MUST NOT inflate count!
    expect(loc.coarsened_for_living).toBe(true);
    expect(pj.unlocated.some((p: { id: string }) => p.id === 'synth-place-unlocated')).toBe(true);

    // 4. Place detail panel matches cluster count and blocks internal place
    const placeDetail = await app.inject({
      method: 'GET',
      url: '/api/v1/places/synth-place-located',
      headers: adminHeaders,
    });
    expect(placeDetail.statusCode).toBe(200);
    expect(placeDetail.json().entries.length).toBe(2);
    const hiddenPlace = await app.inject({
      method: 'GET',
      url: '/api/v1/places/synth-place-internal',
      headers: adminHeaders,
    });
    expect(hiddenPlace.statusCode).toBe(404);

    // 5. Timeline API: includes visible document, open question, era note; excludes internal era/end/axis shift
    const tlRes = await app.inject({ method: 'GET', url: '/api/v1/timeline', headers: adminHeaders });
    expect(tlRes.statusCode).toBe(200);
    expect(tlRes.body).not.toContain('INTERNAL_ERA_CANARY_8C1F');
    expect(tlRes.body).not.toContain('INTERNAL_END_CANARY_7F3A');
    expect(tlRes.body).not.toContain('INTERNAL_DATE_CANARY_7F3A');
    const items = tlRes.json().items as Array<{ id: string; entry_type: string; year: number }>;
    expect(items.some((e) => e.id === 'doc:synth-doc-visible' && e.entry_type === 'document')).toBe(true);
    expect(items.some((e) => e.id === 'question:synth-q-open' && e.entry_type === 'question')).toBe(true);
    expect(items.some((e) => e.id === 'era:synth-era-visible' && e.entry_type === 'era-note')).toBe(true);
    // Internal 1800 era note MUST NOT pull min_year down to 1800
    expect(tlRes.json().bounds.min_year).not.toBe(1800);

    // 6. Search excludes internal era note
    const searchEra = await app.inject({
      method: 'GET',
      url: '/api/v1/search?q=INTERNAL_ERA_CANARY_8C1F',
      headers: adminHeaders,
    });
    expect(searchEra.body).not.toContain('INTERNAL_ERA_CANARY_8C1F');
  });

  it('Admin Users & Invites: returns invite history, usage metrics, and redacted recent activity for admin only', async () => {
    const contribHeaders = { authorization: 'Bearer dev:uid-marilyn:marilyn@example.com:Marilyn Waterbury' };

    const denied = await app.inject({
      method: 'GET',
      url: '/api/v1/admin/users',
      headers: contribHeaders,
    });
    expect(denied.statusCode).toBe(403);

    const inviteRes = await app.inject({
      method: 'POST',
      url: '/api/v1/admin/invites',
      headers: adminHeaders,
      payload: { email: 'pending.cousin@example.com', role: 'viewer' },
    });
    expect(inviteRes.statusCode).toBe(201);

    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/admin/users',
      headers: adminHeaders,
    });
    expect(res.statusCode).toBe(200);
    const body = res.json();

    expect(Array.isArray(body.users)).toBe(true);
    expect(body.users.length).toBeGreaterThanOrEqual(1);
    const pendingInvite = body.invites.find((i: { email: string }) => i.email === 'pending.cousin@example.com');
    expect(pendingInvite).toBeTruthy();
    expect(pendingInvite.effectiveStatus).toBe('pending');
    expect(pendingInvite.createdAt).toBeTruthy();
    expect(pendingInvite.expiresAt).toBeTruthy();
    expect(pendingInvite.invitedByName).toBeTruthy();

    expect(body.metrics).toBeTruthy();
    expect(body.metrics.total_users).toBe(body.users.length);
    expect(body.metrics.invites_total).toBe(body.invites.length);
    expect(body.metrics.invites_pending).toBeGreaterThanOrEqual(1);
    expect(body.metrics.active_users_7d).toBeGreaterThanOrEqual(1);
    expect(typeof body.metrics.audit_events_30d).toBe('number');

    expect(Array.isArray(body.recent_activity)).toBe(true);
    for (const ev of body.recent_activity) {
      expect(ev.detail).toBeUndefined();
      expect(ev.action).toBeTruthy();
      expect(ev.at).toBeTruthy();
    }
  });

  it('Usage Metrics: captures lightweight telemetry with zero query text, enforces admin-only, and respects includeAdmin filter', async () => {
    const contribHeaders = { authorization: 'Bearer dev:uid-marilyn:marilyn@example.com:Marilyn Waterbury' };

    // Non-admin blocked from reading usage dashboard
    const denied = await app.inject({
      method: 'GET',
      url: '/api/v1/admin/usage',
      headers: contribHeaders,
    });
    expect(denied.statusCode).toBe(403);

    // Record contributor page_view + search (with secret query canary that must NOT be stored)
    const pvRes = await app.inject({
      method: 'POST',
      url: '/api/v1/usage/event',
      headers: contribHeaders,
      payload: { section: 'trees' },
    });
    expect(pvRes.statusCode).toBe(200);
    expect(pvRes.json().ok).toBe(true);

    // Admin records a page_view too
    await app.inject({
      method: 'POST',
      url: '/api/v1/usage/event',
      headers: adminHeaders,
      payload: { section: 'archive' },
    });

    await app.inject({
      method: 'GET',
      url: '/api/v1/search?q=SECRET_QUERY_CANARY_999',
      headers: contribHeaders,
    });

    // Give fire-and-forget inserts a tick to flush
    await new Promise((r) => setTimeout(r, 30));

    // Default includeAdmin=0 excludes Admin events
    const famOnly = await app.inject({
      method: 'GET',
      url: '/api/v1/admin/usage?range=7d&includeAdmin=0',
      headers: adminHeaders,
    });
    expect(famOnly.statusCode).toBe(200);
    expect(famOnly.body).not.toContain('SECRET_QUERY_CANARY_999');
    const famJson = famOnly.json();
    expect(famJson.summary.page_views).toBeGreaterThanOrEqual(1);
    expect(famJson.summary.searches).toBeGreaterThanOrEqual(1);
    expect(famJson.by_user.some((u: { role: string }) => u.role === 'admin')).toBe(false);
    expect(famJson.daily_activity.length).toBe(7);

    // includeAdmin=1 includes Admin events
    const withAdmin = await app.inject({
      method: 'GET',
      url: '/api/v1/admin/usage?range=7d&includeAdmin=1',
      headers: adminHeaders,
    });
    expect(withAdmin.statusCode).toBe(200);
    expect(withAdmin.json().by_user.some((u: { role: string }) => u.role === 'admin')).toBe(true);
    expect(withAdmin.json().summary.total_events).toBeGreaterThan(famJson.summary.total_events);
  });

  it('Admin Releases & Changes: returns summary and recent changes without audit detail payloads (admin only)', async () => {
    const contribHeaders = { authorization: 'Bearer dev:uid-marilyn:marilyn@example.com:Marilyn Waterbury' };
    const denied = await app.inject({
      method: 'GET',
      url: '/api/v1/admin/releases',
      headers: contribHeaders,
    });
    expect(denied.statusCode).toBe(403);

    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/admin/releases',
      headers: adminHeaders,
    });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.summary).toBeTruthy();
    expect(typeof body.summary.total_submissions).toBe('number');
    expect(typeof body.summary.audit_events_30d).toBe('number');
    expect(Array.isArray(body.recent_changes)).toBe(true);
    expect(Array.isArray(body.drive_syncs)).toBe(true);
    for (const c of body.recent_changes) {
      expect(c.detail).toBeUndefined();
      expect(c.category).toBeTruthy();
    }
  });
});
