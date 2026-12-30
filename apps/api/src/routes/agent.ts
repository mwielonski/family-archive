import type { FastifyInstance } from 'fastify';
import { and, asc, eq, gt, inArray } from 'drizzle-orm';
import {
  claims,
  createValidationReportSchema,
  mediaAssets,
  persons,
  questions,
  sources,
  submissions,
  validationReports,
} from '@familytree/schema';
import type { AppContext } from '../context.js';
import { ApiError } from '../utils/errors.js';
import { canonicalHash } from '../utils/hash.js';
import { writeAuditEvent } from '../services/audit.js';

export async function registerAgentRoutes(app: FastifyInstance, ctx: AppContext) {
  // Encapsulated scope: unconditionally enforce dual-factor Agent auth on EVERY agent route (§5.5)
  app.addHook('preHandler', async (req) => {
    await ctx.authService.authenticateAgent(req);
  });

  // GET /api/v1/agent/work-queue (§7.4)
  app.get('/api/v1/agent/work-queue', async () => {
    const all = await ctx.db.select().from(submissions).orderBy(asc(submissions.createdAt));
    const countsByStatus: Record<string, number> = {};
    for (const s of all) {
      countsByStatus[s.status] = (countsByStatus[s.status] || 0) + 1;
    }

    return {
      pending_validation: all.filter((s) => s.status === 'pending-validation'),
      validated: all.filter((s) => s.status === 'validated'),
      counts_by_status: countsByStatus,
    };
  });

  // GET /api/v1/agent/submissions/:id — full context bundle (§7.4)
  app.get('/api/v1/agent/submissions/:id', async (req) => {
    const { id } = req.params as { id: string };
    const [sub] = await ctx.db.select().from(submissions).where(eq(submissions.id, id)).limit(1);
    if (!sub) {
      throw new ApiError(404, 'urn:familytree:not-found', 'Not Found', 'Submission not found.');
    }

    let targetObject: unknown = null;
    let targetClaims: unknown[] = [];

    if (sub.targetType === 'person' && sub.targetId) {
      const [p] = await ctx.db.select().from(persons).where(eq(persons.id, sub.targetId)).limit(1);
      targetObject = p ?? null;
      targetClaims = await ctx.db
        .select()
        .from(claims)
        .where(and(eq(claims.subjectType, 'person'), eq(claims.subjectId, sub.targetId), eq(claims.status, 'live')));
    } else if (sub.questionId) {
      const [q] = await ctx.db.select().from(questions).where(eq(questions.id, sub.questionId)).limit(1);
      targetObject = q ?? null;
    }

    const stagedMedia = sub.mediaIds.length
      ? await ctx.db.select().from(mediaAssets).where(inArray(mediaAssets.id, sub.mediaIds))
      : [];

    const mediaWithUrls = await Promise.all(
      stagedMedia.map(async (m) => ({
        ...m,
        url: m.gcsPath ? await ctx.storage.getSignedReadUrl(m.gcsPath, 15) : null,
      })),
    );

    const reports = await ctx.db
      .select()
      .from(validationReports)
      .where(eq(validationReports.submissionId, id))
      .orderBy(asc(validationReports.createdAt));

    const allSources = await ctx.db.select().from(sources);

    return {
      submission: sub,
      target_object: targetObject,
      target_claims: targetClaims,
      staged_media: mediaWithUrls,
      validation_reports: reports,
      sources: allSources,
    };
  });

  // POST /api/v1/agent/submissions/:id/validation-reports — immutable report, moves pending-validation -> validated
  app.post('/api/v1/agent/submissions/:id/validation-reports', async (req, reply) => {
    const { id } = req.params as { id: string };
    const parsed = createValidationReportSchema.parse(req.body);

    const [sub] = await ctx.db.select().from(submissions).where(eq(submissions.id, id)).limit(1);
    if (!sub) {
      throw new ApiError(404, 'urn:familytree:not-found', 'Not Found', 'Submission not found.');
    }
    if (sub.status !== 'pending-validation' && sub.status !== 'validated') {
      throw new ApiError(
        409,
        'urn:familytree:state:invalid-transition',
        'Invalid Transition',
        `Cannot attach validation report to submission in status "${sub.status}".`,
      );
    }

    const [report] = await ctx.db
      .insert(validationReports)
      .values({
        submissionId: id,
        agentId: parsed.agent_id,
        verdict: parsed.verdict,
        findings: parsed.findings,
        duplicates: parsed.duplicates,
        recommendedAction: parsed.recommended_action,
        recommendationNoteMd: parsed.recommendation_note_md,
      })
      .returning();

    await ctx.db
      .update(submissions)
      .set({
        status: 'validated',
        validationReportId: report.id,
        updatedAt: new Date(),
      })
      .where(eq(submissions.id, id));

    await writeAuditEvent(ctx.db, {
      actorType: 'agent',
      actorId: `agent:${parsed.agent_id}`,
      action: 'submission.validate',
      entityType: 'submission',
      entityId: id,
      afterHash: canonicalHash(report),
      detail: { report_id: report.id, verdict: report.verdict, recommended_action: report.recommendedAction },
    });

    await ctx.eventBus.publish('submission.validated', {
      submission_id: id,
      report_id: report.id,
      verdict: report.verdict,
    });

    for (const adminEmail of ctx.config.adminEmails) {
      await ctx.email.send({
        to: adminEmail,
        subject: `[Family Archive] Research Agent validated submission (${report.verdict})`,
        text: `Research Agent attached a validation report (${report.verdict}, recommends: ${report.recommendedAction}).\n\nSummary: ${report.recommendationNoteMd}\n\nReview: ${ctx.config.appOrigin}/#admin`,
      });
    }

    return reply.code(201).send({ validation_report: report });
  });

  // POST /api/v1/agent/submissions/:id/notes — agent working notes (visible to admin only)
  app.post('/api/v1/agent/submissions/:id/notes', async (req) => {
    const { id } = req.params as { id: string };
    const body = req.body as { note_md?: string; agent_id?: string };
    if (!body?.note_md?.trim()) {
      throw new ApiError(400, 'urn:familytree:validation:bad-request', 'Bad Request', 'note_md is required.');
    }

    const [sub] = await ctx.db.select().from(submissions).where(eq(submissions.id, id)).limit(1);
    if (!sub) {
      throw new ApiError(404, 'urn:familytree:not-found', 'Not Found', 'Submission not found.');
    }

    const nextNotes = [
      ...(sub.agentNotesJson || []),
      { at: new Date().toISOString(), agent_id: body.agent_id || 'claude', note_md: body.note_md.trim() },
    ];

    await ctx.db
      .update(submissions)
      .set({ agentNotesJson: nextNotes, updatedAt: new Date() })
      .where(eq(submissions.id, id));

    return { ok: true, count: nextNotes.length };
  });

  // POST /api/v1/agent/submissions/:id/proposed-application
  app.post('/api/v1/agent/submissions/:id/proposed-application', async (req) => {
    const { id } = req.params as { id: string };
    const [sub] = await ctx.db.select().from(submissions).where(eq(submissions.id, id)).limit(1);
    if (!sub) {
      throw new ApiError(404, 'urn:familytree:not-found', 'Not Found', 'Submission not found.');
    }
    await ctx.db
      .update(submissions)
      .set({ proposedApplicationJson: req.body as Record<string, unknown>, updatedAt: new Date() })
      .where(eq(submissions.id, id));
    return { ok: true };
  });

  // GET /api/v1/agent/decisions?since=ISO (§7.4)
  app.get('/api/v1/agent/decisions', async (req) => {
    const { since } = req.query as { since?: string };
    const rows = since
      ? await ctx.db
          .select()
          .from(submissions)
          .where(
            and(
              inArray(submissions.status, ['applied', 'approved', 'rejected', 'needs-info']),
              gt(submissions.decidedAt, new Date(since)),
            ),
          )
          .orderBy(asc(submissions.decidedAt))
      : await ctx.db
          .select()
          .from(submissions)
          .where(inArray(submissions.status, ['applied', 'approved', 'rejected', 'needs-info']))
          .orderBy(asc(submissions.decidedAt));

    return {
      items: rows.map((s) => ({
        submission_id: s.id,
        type: s.type,
        status: s.status,
        decided_by: s.decidedBy,
        decided_at: s.decidedAt,
        decision_note: s.decisionNote,
        applied_refs: s.appliedRefs,
      })),
    };
  });
}
