import crypto from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { and, desc, eq, inArray } from 'drizzle-orm';
import {
  amendSubmissionSchema,
  createSubmissionSchema,
  lintJsonForPrices,
  lintTextForPrices,
  mediaAssets,
  submissions,
  validationReports,
} from '@familytree/schema';
import type { AppContext } from '../context.js';
import { ApiError } from '../utils/errors.js';
import { canonicalHash } from '../utils/hash.js';
import { writeAuditEvent } from '../services/audit.js';

export async function registerSubmissionRoutes(app: FastifyInstance, ctx: AppContext) {
  // POST /api/v1/submissions (§7.3 — contributor or admin)
  app.post('/api/v1/submissions', async (req, reply) => {
    const user = await ctx.authService.authenticateUser(req);
    ctx.authService.requireRole(user, ['contributor', 'admin']);

    const parsed = createSubmissionSchema.parse(req.body);
    const lintViolations = [
      ...lintTextForPrices(parsed.note_md, 'note_md'),
      ...lintJsonForPrices(parsed.payload_json, 'payload_json'),
    ];
    if (lintViolations.length > 0) {
      throw new ApiError(
        422,
        'urn:familytree:validation:lint-failed',
        'Content Rule Violation',
        lintViolations.map((v) => v.message).join('; '),
        lintViolations,
      );
    }

    const [created] = await ctx.db
      .insert(submissions)
      .values({
        submitterId: user.id,
        type: parsed.type,
        targetType: parsed.target_type ?? null,
        targetId: parsed.target_id ?? null,
        questionId: parsed.question_id ?? null,
        payloadJson: parsed.payload_json,
        noteMd: parsed.note_md,
        mediaIds: parsed.media_ids,
        status: 'pending-validation',
      })
      .returning();

    await writeAuditEvent(ctx.db, {
      actorType: user.role === 'admin' ? 'admin' : 'user',
      actorId: user.id,
      action: 'submission.create',
      entityType: 'submission',
      entityId: created.id,
      afterHash: canonicalHash(created),
      detail: { type: created.type, target_id: created.targetId },
    });

    await ctx.eventBus.publish('submission.created', {
      submission_id: created.id,
      type: created.type,
      submitter: user.displayName,
    });

    for (const adminEmail of ctx.config.adminEmails) {
      await ctx.email.send({
        to: adminEmail,
        subject: `[Family Archive] New ${created.type} submission from ${user.displayName}`,
        text: `${user.displayName} submitted a ${created.type} (${created.targetId || 'general'}).\n\nNote: ${created.noteMd || '(none)'}\n\nReview queue: ${ctx.config.appOrigin}/#admin`,
      });
    }

    return reply.code(201).send({ submission: created });
  });

  // POST /api/v1/questions/:slug/answer — sugar over POST /submissions with type=answer (§7.3 & §8.4)
  app.post('/api/v1/questions/:slug/answer', async (req, reply) => {
    const user = await ctx.authService.authenticateUser(req);
    ctx.authService.requireRole(user, ['contributor', 'admin']);
    const { slug } = req.params as { slug: string };
    const body = req.body as { answer_text?: string; note_md?: string };
    if (!body?.answer_text?.trim()) {
      throw new ApiError(400, 'urn:familytree:validation:bad-request', 'Bad Request', 'answer_text is required.');
    }

    const lintViolations = lintTextForPrices(body.answer_text, 'answer_text');
    if (lintViolations.length > 0) {
      throw new ApiError(422, 'urn:familytree:validation:lint-failed', 'Content Rule Violation', lintViolations[0].message);
    }

    const [created] = await ctx.db
      .insert(submissions)
      .values({
        submitterId: user.id,
        type: 'answer',
        targetType: 'question',
        targetId: slug,
        questionId: slug,
        payloadJson: { question_id: slug, answer_text: body.answer_text.trim() },
        noteMd: body.note_md ?? '',
        status: 'pending-validation',
      })
      .returning();

    await writeAuditEvent(ctx.db, {
      actorType: user.role === 'admin' ? 'admin' : 'user',
      actorId: user.id,
      action: 'submission.create',
      entityType: 'submission',
      entityId: created.id,
      afterHash: canonicalHash(created),
      detail: { type: 'answer', question_id: slug },
    });

    await ctx.eventBus.publish('submission.created', {
      submission_id: created.id,
      type: 'answer',
      question_id: slug,
    });

    return reply.code(201).send({ submission: created });
  });

  // GET /api/v1/submissions/mine — contributor's own submissions + contributor-visible validation summary
  app.get('/api/v1/submissions/mine', async (req) => {
    const user = await ctx.authService.authenticateUser(req);
    ctx.authService.requireRole(user, ['contributor', 'admin']);

    const rows = await ctx.db
      .select()
      .from(submissions)
      .where(eq(submissions.submitterId, user.id))
      .orderBy(desc(submissions.createdAt));

    const reportIds = rows.map((r) => r.validationReportId).filter((id): id is string => Boolean(id));
    const reports = reportIds.length
      ? await ctx.db.select().from(validationReports).where(inArray(validationReports.id, reportIds))
      : [];
    const reportsById = Object.fromEntries(reports.map((r) => [r.id, r]));

    return {
      items: rows.map((r) => {
        const rep = r.validationReportId ? reportsById[r.validationReportId] : null;
        return {
          ...r,
          agentNotesJson: undefined, // internal agent working notes hidden from contributors (§10.10)
          validation_summary: rep
            ? {
                verdict: rep.verdict,
                findings: rep.findings,
                recommended_action: rep.recommendedAction,
                created_at: rep.createdAt,
              }
            : null,
        };
      }),
    };
  });

  // PATCH /api/v1/submissions/:id — submitter amends a needs-info submission -> returns to pending-validation
  app.patch('/api/v1/submissions/:id', async (req) => {
    const user = await ctx.authService.authenticateUser(req);
    ctx.authService.requireRole(user, ['contributor', 'admin']);
    const { id } = req.params as { id: string };
    const parsed = amendSubmissionSchema.parse(req.body);

    const [existing] = await ctx.db
      .select()
      .from(submissions)
      .where(and(eq(submissions.id, id), eq(submissions.submitterId, user.id)))
      .limit(1);

    if (!existing) {
      throw new ApiError(404, 'urn:familytree:not-found', 'Not Found', 'Submission not found.');
    }
    if (existing.status !== 'needs-info') {
      throw new ApiError(
        409,
        'urn:familytree:state:invalid-transition',
        'Invalid Transition',
        'Only submissions in needs-info status can be amended.',
      );
    }

    const lintViolations = [
      ...lintJsonForPrices(parsed.payload_json, 'payload_json'),
      ...(parsed.note_md ? lintTextForPrices(parsed.note_md, 'note_md') : []),
    ];
    if (lintViolations.length > 0) {
      throw new ApiError(
        422,
        'urn:familytree:validation:lint-failed',
        'Content Rule Violation',
        lintViolations.map((v) => v.message).join('; '),
        lintViolations,
      );
    }

    const [updated] = await ctx.db
      .update(submissions)
      .set({
        payloadJson: parsed.payload_json,
        payloadVersion: existing.payloadVersion + 1,
        noteMd: parsed.note_md ?? existing.noteMd,
        mediaIds: parsed.media_ids ?? existing.mediaIds,
        status: 'pending-validation',
        updatedAt: new Date(),
      })
      .where(eq(submissions.id, id))
      .returning();

    await writeAuditEvent(ctx.db, {
      actorType: user.role === 'admin' ? 'admin' : 'user',
      actorId: user.id,
      action: 'submission.amend',
      entityType: 'submission',
      entityId: id,
      beforeHash: canonicalHash(existing),
      afterHash: canonicalHash(updated),
    });

    return { submission: updated };
  });

  // DELETE /api/v1/submissions/:id — withdraw while still pending-validation
  app.delete('/api/v1/submissions/:id', async (req) => {
    const user = await ctx.authService.authenticateUser(req);
    ctx.authService.requireRole(user, ['contributor', 'admin']);
    const { id } = req.params as { id: string };

    const [existing] = await ctx.db
      .select()
      .from(submissions)
      .where(and(eq(submissions.id, id), eq(submissions.submitterId, user.id)))
      .limit(1);

    if (!existing) {
      throw new ApiError(404, 'urn:familytree:not-found', 'Not Found', 'Submission not found.');
    }
    if (existing.status !== 'pending-validation') {
      throw new ApiError(
        409,
        'urn:familytree:state:invalid-transition',
        'Invalid Transition',
        'Submissions can only be withdrawn while pending-validation.',
      );
    }

    const [updated] = await ctx.db
      .update(submissions)
      .set({ status: 'withdrawn', updatedAt: new Date() })
      .where(eq(submissions.id, id))
      .returning();

    await writeAuditEvent(ctx.db, {
      actorType: user.role === 'admin' ? 'admin' : 'user',
      actorId: user.id,
      action: 'submission.withdraw',
      entityType: 'submission',
      entityId: id,
      beforeHash: canonicalHash(existing),
      afterHash: canonicalHash(updated),
    });

    return { submission: updated };
  });

  // POST /api/v1/submissions/media/initiate — staged media upload (strict MIME, size & server-generated ID)
  const ALLOWED_UPLOAD_MIMES = new Set([
    'image/jpeg',
    'image/png',
    'image/webp',
    'image/gif',
    'application/pdf',
  ]);
  const MAX_UPLOAD_BYTES = 20 * 1024 * 1024; // 20 MB

  app.post(
    '/api/v1/submissions/media/initiate',
    { config: { rateLimit: { max: 15, timeWindow: '1 minute' } } },
    async (req) => {
      const user = await ctx.authService.authenticateUser(req);
      ctx.authService.requireRole(user, ['contributor', 'admin']);

      const body = (req.body || {}) as {
        sha256?: string;
        mime_type?: string;
        byte_size?: number;
        caption_md?: string;
        kind?: 'photo' | 'document' | 'scan' | 'pdf' | 'image';
      };

      const mimeType = typeof body.mime_type === 'string' ? body.mime_type.toLowerCase().trim() : 'image/jpeg';
      if (!ALLOWED_UPLOAD_MIMES.has(mimeType)) {
        throw new ApiError(
          422,
          'urn:familytree:media:unsupported-mime',
          'Unsupported Media Type',
          `Allowed upload types: ${Array.from(ALLOWED_UPLOAD_MIMES).join(', ')}.`,
        );
      }

      const byteSize = typeof body.byte_size === 'number' && Number.isFinite(body.byte_size) ? body.byte_size : 0;
      if (byteSize < 0 || byteSize > MAX_UPLOAD_BYTES) {
        throw new ApiError(
          422,
          'urn:familytree:media:too-large',
          'File Too Large',
          'Maximum attachment size is 20 MB.',
        );
      }

      // Always server-generate a collision-proof, traversal-safe ID
      const id = `staged-${crypto.randomUUID()}`;
      const gcsPath = `staged/${id}`;
      const allowedKinds = new Set(['photo', 'document', 'scan', 'pdf', 'image']);
      const kind = body.kind && allowedKinds.has(body.kind) ? body.kind : mimeType === 'application/pdf' ? 'pdf' : 'photo';

      await ctx.db.insert(mediaAssets).values({
        id,
        kind,
        status: 'staged',
        gcsPath,
        sha256: typeof body.sha256 === 'string' && /^[a-f0-9]{64}$/i.test(body.sha256) ? body.sha256.toLowerCase() : null,
        mimeType,
        byteSize,
        captionMd: typeof body.caption_md === 'string' ? body.caption_md.slice(0, 1000) : '',
        credit: `Submitted by ${user.displayName}`,
        rehostable: true,
        visibility: 'family',
        uploadedBy: user.id,
        versionHash: canonicalHash({ id, uploadedBy: user.id }),
      });

      const uploadUrl = await ctx.storage.getSignedUploadUrl(gcsPath, mimeType, 30);
      return { id, upload_url: uploadUrl };
    },
  );

  // POST /api/v1/submissions/media/:id/complete
  app.post('/api/v1/submissions/media/:id/complete', async (req) => {
    const user = await ctx.authService.authenticateUser(req);
    ctx.authService.requireRole(user, ['contributor', 'admin']);
    const { id } = req.params as { id: string };

    const [asset] = await ctx.db
      .select()
      .from(mediaAssets)
      .where(and(eq(mediaAssets.id, id), eq(mediaAssets.uploadedBy, user.id)))
      .limit(1);

    if (!asset || !asset.gcsPath) {
      throw new ApiError(404, 'urn:familytree:not-found', 'Not Found', 'Staged media asset not found.');
    }

    const verified = await ctx.storage.verifyAndDerivePreview(
      asset.gcsPath,
      asset.sha256 || '',
      asset.mimeType,
    );

    await ctx.db
      .update(mediaAssets)
      .set({
        status: 'staged',
        sha256: verified.sha256,
        byteSize: verified.byteSize,
        derivedPath: verified.derivedPath,
        updatedAt: new Date(),
      })
      .where(eq(mediaAssets.id, id));

    const previewUrl = await ctx.storage.getSignedReadUrl(verified.derivedPath || asset.gcsPath, 15);
    return { id, status: 'staged', sha256: verified.sha256, byte_size: verified.byteSize, preview_url: previewUrl };
  });
}
