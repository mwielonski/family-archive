import type { FastifyInstance } from 'fastify';
import { asc, desc, eq, gte, inArray, sql } from 'drizzle-orm';
import {
  adminApproveSchema,
  adminRejectSchema,
  adminRequestInfoSchema,
  appSettings,
  auditEvents,
  claims,
  createInviteSchema,
  invites,
  lintJsonForPrices,
  lintTextForPrices,
  mediaAssets,
  objectMedia,
  persons,
  questionInterest,
  questions,
  reconciliationFlags,
  sources,
  stories,
  submissions,
  treeUnionLayouts,
  unionChildren,
  unionDisplayOverrides,
  unions,
  usageEvents,
  users,
  validationReports,
  type ClaimTier,
  type UserRole,
  type Visibility,
} from '@familytree/schema';
import type { AppContext } from '../context.js';
import { ApiError } from '../utils/errors.js';
import { canonicalHash } from '../utils/hash.js';
import { writeAuditEvent } from '../services/audit.js';
import { runPublicDiscoveryResearch, runResearchAgentOnPending, type ResearchGoal } from '../services/researchAgentService.js';
import { generateFullExportZip } from '../services/exportService.js';
import {
  isVisibleToAudience,
  projectSourceForAudience,
  projectUnionForAudience,
  type Audience,
} from '../services/unionProjection.js';
import { getAncestorChatMode, type AncestorChatMode } from '../services/personaService.js';

export async function registerAdminRoutes(app: FastifyInstance, ctx: AppContext) {
  // Helper: enforce Admin session ONLY (R6: agent credentials are ALWAYS rejected here)
  async function requireAdmin(req: Parameters<typeof ctx.authService.authenticateUser>[0]) {
    const user = await ctx.authService.authenticateUser(req);
    ctx.authService.requireRole(user, ['admin']);
    return user;
  }

  // GET /api/v1/admin/review-queue (§7.5)
  app.get('/api/v1/admin/review-queue', async (req) => {
    await requireAdmin(req);
    const rows = await ctx.db
      .select()
      .from(submissions)
      .where(inArray(submissions.status, ['validated', 'pending-validation', 'needs-info']))
      .orderBy(desc(submissions.createdAt));

    const submitterIds = Array.from(new Set(rows.map((r) => r.submitterId)));
    const userRows = submitterIds.length
      ? await ctx.db.select().from(users).where(inArray(users.id, submitterIds))
      : [];
    const usersById = Object.fromEntries(userRows.map((u) => [u.id, { id: u.id, displayName: u.displayName, email: u.email }]));

    const subIds = rows.map((r) => r.id);
    const reports = subIds.length
      ? await ctx.db.select().from(validationReports).where(inArray(validationReports.submissionId, subIds))
      : [];
    const reportsBySub = new Map<string, typeof reports>();
    for (const r of reports) {
      const list = reportsBySub.get(r.submissionId) || [];
      list.push(r);
      reportsBySub.set(r.submissionId, list);
    }

    return {
      items: rows.map((s) => ({
        ...s,
        submitter: usersById[s.submitterId] ?? null,
        validation_reports: reportsBySub.get(s.id) ?? [],
      })),
    };
  });

  // POST /api/v1/admin/submissions/:id/approve — R6: ONLY admin can approve & apply transactionally
  app.post('/api/v1/admin/submissions/:id/approve', async (req) => {
    const admin = await requireAdmin(req);
    const { id } = req.params as { id: string };
    const parsed = adminApproveSchema.parse(req.body ?? {});

    const [sub] = await ctx.db.select().from(submissions).where(eq(submissions.id, id)).limit(1);
    if (!sub) {
      throw new ApiError(404, 'urn:familytree:not-found', 'Not Found', 'Submission not found.');
    }
    if (sub.status !== 'validated' && sub.status !== 'pending-validation') {
      throw new ApiError(
        409,
        'urn:familytree:state:invalid-transition',
        'Invalid Transition',
        `Cannot approve submission in status "${sub.status}".`,
      );
    }

    const effectivePayload = { ...sub.payloadJson, ...(parsed.edits || {}) };
    const lintViolations = [
      ...lintJsonForPrices(effectivePayload, 'payload'),
      ...lintTextForPrices(parsed.note, 'note'),
    ];
    if (lintViolations.length > 0) {
      throw new ApiError(422, 'urn:familytree:validation:lint-failed', 'Content Rule Violation', lintViolations[0].message);
    }

    const [submitter] = await ctx.db.select().from(users).where(eq(users.id, sub.submitterId)).limit(1);

    // Ensure a testimony source exists for this approved family contribution (R2)
    const contribSourceId = `family-submission-${sub.id.slice(0, 8)}`;
    await ctx.db
      .insert(sources)
      .values({
        id: contribSourceId,
        type: 'testimony',
        title: `Family contribution by ${submitter?.displayName || 'Family Member'}`,
        citation: `Submitted by ${submitter?.displayName || 'Family Member'} on ${sub.createdAt.toISOString().slice(0, 10)} (submission ${sub.id})`,
        suppliedBy: submitter?.displayName || sub.submitterId,
        suppliedAt: sub.createdAt.toISOString().slice(0, 10),
        notesMd: sub.noteMd || '',
        versionHash: canonicalHash({ contribSourceId, subId: sub.id }),
      })
      .onConflictDoNothing();

    const appliedRefs: Record<string, unknown> = { source_id: contribSourceId };

    // Apply by submission type
    if (sub.type === 'answer' && (sub.questionId || typeof effectivePayload.question_id === 'string')) {
      const qId = (sub.questionId || effectivePayload.question_id) as string;
      const answerText = String(effectivePayload.answer_text || '');
      await ctx.db
        .update(questions)
        .set({
          answerMd: answerText,
          answeredBy: submitter?.displayName || sub.submitterId,
          answeredAt: new Date(),
          answerSourceId: contribSourceId,
          status: 'answered',
          updatedAt: new Date(),
        })
        .where(eq(questions.id, qId));
      appliedRefs.question_id = qId;
      await ctx.indexer.reindexAll();
    } else if ((sub.type === 'new-fact' || sub.type === 'correction') && sub.targetId) {
      const field = String(effectivePayload.field || 'note');
      const proposedValue = effectivePayload.proposed_value ?? effectivePayload.value ?? '';
      const tier = (effectivePayload.tier || effectivePayload.proposed_tier || 'family-confirmed') as ClaimTier;

      if (sub.type === 'correction' && typeof effectivePayload.current_value_ref === 'string') {
        await ctx.db
          .update(claims)
          .set({ status: 'superseded', updatedAt: new Date() })
          .where(eq(claims.id, effectivePayload.current_value_ref));
      }

      const [createdClaim] = await ctx.db
        .insert(claims)
        .values({
          subjectType: (sub.targetType as 'person' | 'union' | 'journey_stop' | 'lore_item') || 'person',
          subjectId: sub.targetId,
          field,
          valueJson: typeof proposedValue === 'object' && proposedValue !== null ? (proposedValue as Record<string, unknown>) : { value: proposedValue },
          tier,
          isInference: false,
          sourceId: contribSourceId,
          visibility: 'family',
          status: 'live',
          supersedesId: typeof effectivePayload.current_value_ref === 'string' ? effectivePayload.current_value_ref : null,
          createdBy: admin.id,
          versionHash: canonicalHash({ subId: sub.id, field, proposedValue }),
        })
        .returning();

      appliedRefs.claim_id = createdClaim.id;

      // Update person projection & R7 locked_fields when targeting a person vital
      if (sub.targetType === 'person') {
        const [p] = await ctx.db.select().from(persons).where(eq(persons.id, sub.targetId)).limit(1);
        if (p) {
          const nextLocked = Array.from(new Set([...(p.lockedFields || []), field]));
          const patch: Partial<typeof persons.$inferInsert> = { lockedFields: nextLocked, updatedAt: new Date() };
          if (field === 'birth_place') patch.birthPlace = String(proposedValue);
          if (field === 'death_place') patch.deathPlace = String(proposedValue);
          if (field === 'bio_md') patch.bioMd = String(proposedValue);
          await ctx.db.update(persons).set(patch).where(eq(persons.id, sub.targetId));
          await ctx.indexer.reindexPerson(sub.targetId);
        }
      }
    } else if (sub.type === 'new-person') {
      const displayName = String(effectivePayload.display_name || 'Unnamed Relative');
      const slug =
        String(effectivePayload.id || displayName)
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '-')
          .replace(/^-|-$/g, '') || `person-${sub.id.slice(0, 8)}`;
      await ctx.db
        .insert(persons)
        .values({
          id: slug,
          side: effectivePayload.side === 'line_b' ? 'line_b' : 'line_a',
          branch: String(effectivePayload.branch || 'Family Contribution'),
          displayName,
          bioMd: String(effectivePayload.bio_note || ''),
          confidence: 'family',
          lockedFields: ['display_name', 'bio_md'],
          versionHash: canonicalHash({ slug, displayName }),
        })
        .onConflictDoNothing();
      appliedRefs.person_id = slug;
      await ctx.indexer.reindexPerson(slug);
    } else if (sub.type === 'story') {
      const title = String(effectivePayload.title || 'Family Story');
      const slug = `story-${sub.id.slice(0, 8)}`;
      await ctx.db.insert(stories).values({
        id: slug,
        side: effectivePayload.side === 'line_b' ? 'line_b' : 'line_a',
        branchLabel: String(effectivePayload.branch_label || 'Family Contribution'),
        title,
        bodyMd: String(effectivePayload.body_md || ''),
        sourceLine: `Contributed by ${submitter?.displayName || 'Family Member'}`,
        personId: sub.targetType === 'person' ? sub.targetId : null,
        versionHash: canonicalHash({ slug, title }),
      });
      appliedRefs.story_id = slug;
      await ctx.indexer.reindexAll();
    }

    // Promote any staged media to live
    if (sub.mediaIds.length > 0) {
      await ctx.db
        .update(mediaAssets)
        .set({ status: 'live', updatedAt: new Date() })
        .where(inArray(mediaAssets.id, sub.mediaIds));

      if (sub.targetType === 'person' && sub.targetId) {
        for (const mId of sub.mediaIds) {
          await ctx.db
            .insert(objectMedia)
            .values({ objectType: 'person', objectId: sub.targetId, mediaId: mId, role: 'gallery', sortOrder: 99 })
            .onConflictDoNothing();
        }
      }
      appliedRefs.media_ids = sub.mediaIds;
    }

    const [updated] = await ctx.db
      .update(submissions)
      .set({
        status: 'applied',
        decidedBy: admin.id,
        decidedAt: new Date(),
        decisionNote: parsed.note ?? 'Approved and added to the family archive.',
        appliedRefs,
        updatedAt: new Date(),
      })
      .where(eq(submissions.id, id))
      .returning();

    await writeAuditEvent(ctx.db, {
      actorType: 'admin',
      actorId: admin.id,
      action: 'submission.approve',
      entityType: 'submission',
      entityId: id,
      beforeHash: canonicalHash(sub),
      afterHash: canonicalHash(updated),
      detail: { applied_refs: appliedRefs, note: parsed.note },
    });

    await ctx.eventBus.publish('submission.decided', {
      submission_id: id,
      outcome: 'applied',
      applied_refs: appliedRefs,
    });

    if (submitter?.email) {
      await ctx.email.send({
        to: submitter.email,
        subject: '[Family Archive] Your contribution has been published',
        text: `Good news! An admin approved and published your ${sub.type} contribution.\n\nNote from admin: ${updated.decisionNote}\n\nView your submissions: ${ctx.config.appOrigin}/#my-submissions`,
      });
    }

    return { submission: updated, applied_refs: appliedRefs };
  });

  // POST /api/v1/admin/submissions/:id/reject
  app.post('/api/v1/admin/submissions/:id/reject', async (req) => {
    const admin = await requireAdmin(req);
    const { id } = req.params as { id: string };
    const parsed = adminRejectSchema.parse(req.body);

    const [sub] = await ctx.db.select().from(submissions).where(eq(submissions.id, id)).limit(1);
    if (!sub) {
      throw new ApiError(404, 'urn:familytree:not-found', 'Not Found', 'Submission not found.');
    }

    const [updated] = await ctx.db
      .update(submissions)
      .set({
        status: 'rejected',
        decidedBy: admin.id,
        decidedAt: new Date(),
        decisionNote: parsed.note,
        updatedAt: new Date(),
      })
      .where(eq(submissions.id, id))
      .returning();

    await writeAuditEvent(ctx.db, {
      actorType: 'admin',
      actorId: admin.id,
      action: 'submission.reject',
      entityType: 'submission',
      entityId: id,
      beforeHash: canonicalHash(sub),
      afterHash: canonicalHash(updated),
      detail: { note: parsed.note },
    });

    await ctx.eventBus.publish('submission.decided', { submission_id: id, outcome: 'rejected' });

    const [submitter] = await ctx.db.select().from(users).where(eq(users.id, sub.submitterId)).limit(1);
    if (submitter?.email) {
      await ctx.email.send({
        to: submitter.email,
        subject: '[Family Archive] Update on your contribution',
        text: `An admin reviewed your ${sub.type} contribution.\n\nNote from admin: ${parsed.note}`,
      });
    }

    return { submission: updated };
  });

  // POST /api/v1/admin/submissions/:id/request-info
  app.post('/api/v1/admin/submissions/:id/request-info', async (req) => {
    const admin = await requireAdmin(req);
    const { id } = req.params as { id: string };
    const parsed = adminRequestInfoSchema.parse(req.body);

    const [sub] = await ctx.db.select().from(submissions).where(eq(submissions.id, id)).limit(1);
    if (!sub) {
      throw new ApiError(404, 'urn:familytree:not-found', 'Not Found', 'Submission not found.');
    }

    const [updated] = await ctx.db
      .update(submissions)
      .set({
        status: 'needs-info',
        decidedBy: admin.id,
        decidedAt: new Date(),
        decisionNote: parsed.note,
        updatedAt: new Date(),
      })
      .where(eq(submissions.id, id))
      .returning();

    await writeAuditEvent(ctx.db, {
      actorType: 'admin',
      actorId: admin.id,
      action: 'submission.request_info',
      entityType: 'submission',
      entityId: id,
      beforeHash: canonicalHash(sub),
      afterHash: canonicalHash(updated),
      detail: { note: parsed.note },
    });

    const [submitter] = await ctx.db.select().from(users).where(eq(users.id, sub.submitterId)).limit(1);
    if (submitter?.email) {
      await ctx.email.send({
        to: submitter.email,
        subject: '[Family Archive] Admin has a question about your contribution',
        text: `An admin reviewed your ${sub.type} contribution and has a follow-up question:\n\n${parsed.note}\n\nYou can amend your submission at: ${ctx.config.appOrigin}/#my-submissions`,
      });
    }

    return { submission: updated };
  });

  // Invites & Users (§5 & §7.5)
  app.post('/api/v1/admin/invites', async (req, reply) => {
    const admin = await requireAdmin(req);
    const parsed = createInviteSchema.parse(req.body);
    const { invite, rawToken } = await ctx.authService.createInvite(admin, parsed.email, parsed.role);
    const enrollUrl = `${ctx.config.appOrigin}/#invite?token=${rawToken}&email=${encodeURIComponent(parsed.email)}`;

    await ctx.email.send({
      to: parsed.email,
      subject: "You're invited to the Family Archive",
      text: `${admin.displayName} invited you to join the Family Archive as a ${parsed.role}.\n\nAccept your invitation (valid 7 days): ${enrollUrl}`,
    });

    return reply.code(201).send({ invite, enrollment_url: enrollUrl });
  });

  app.get('/api/v1/admin/users', async (req) => {
    await requireAdmin(req);
    const now = Date.now();
    const sevenDaysAgo = new Date(now - 7 * 24 * 60 * 60 * 1000);
    const thirtyDaysAgo = new Date(now - 30 * 24 * 60 * 60 * 1000);

    const [userRows, inviteRows, submissionCounts, interestCountRows, audit30dRows, recentAuditRows] =
      await Promise.all([
        ctx.db.select().from(users).orderBy(desc(users.createdAt)),
        ctx.db.select().from(invites).orderBy(desc(invites.createdAt)),
        ctx.db
          .select({
            status: submissions.status,
            count: sql<number>`count(*)::int`,
          })
          .from(submissions)
          .groupBy(submissions.status),
        ctx.db.select({ count: sql<number>`count(*)::int` }).from(questionInterest),
        ctx.db
          .select({ count: sql<number>`count(*)::int` })
          .from(auditEvents)
          .where(gte(auditEvents.at, thirtyDaysAgo)),
        ctx.db
          .select({
            id: auditEvents.id,
            at: auditEvents.at,
            actorType: auditEvents.actorType,
            actorId: auditEvents.actorId,
            action: auditEvents.action,
            entityType: auditEvents.entityType,
            entityId: auditEvents.entityId,
          })
          .from(auditEvents)
          .orderBy(desc(auditEvents.at))
          .limit(12),
      ]);

    const userNameById = new Map<string, string>();
    for (const u of userRows) {
      userNameById.set(u.id, u.displayName || u.email);
    }

    const enrichedInvites = inviteRows.map((inv) => {
      const isExpired = inv.status === 'pending' && new Date(inv.expiresAt).getTime() < now;
      const effectiveStatus = isExpired ? 'expired' : inv.status;
      return {
        id: inv.id,
        email: inv.email,
        role: inv.role,
        status: inv.status,
        effectiveStatus,
        expiresAt: inv.expiresAt,
        createdAt: inv.createdAt,
        updatedAt: inv.updatedAt,
        acceptedAt: inv.status === 'consumed' ? inv.updatedAt : null,
        createdBy: inv.createdBy,
        invitedByName: userNameById.get(inv.createdBy) || null,
        consumedBy: inv.consumedBy,
        acceptedByName: inv.consumedBy ? userNameById.get(inv.consumedBy) || null : null,
      };
    });

    const activeUsers7d = userRows.filter(
      (u) => u.status === 'active' && u.lastSeenAt && new Date(u.lastSeenAt).getTime() >= sevenDaysAgo.getTime(),
    ).length;
    const activeUsers30d = userRows.filter(
      (u) => u.status === 'active' && u.lastSeenAt && new Date(u.lastSeenAt).getTime() >= thirtyDaysAgo.getTime(),
    ).length;

    let submissionsTotal = 0;
    let submissionsPending = 0;
    for (const row of submissionCounts) {
      const c = Number(row.count) || 0;
      submissionsTotal += c;
      if (row.status === 'pending-validation' || row.status === 'validated' || row.status === 'needs-info') {
        submissionsPending += c;
      }
    }

    const invitesPending = enrichedInvites.filter((i) => i.effectiveStatus === 'pending').length;
    const invitesAccepted = enrichedInvites.filter((i) => i.effectiveStatus === 'consumed').length;
    const invitesExpired = enrichedInvites.filter((i) => i.effectiveStatus === 'expired').length;
    const invitesRevoked = enrichedInvites.filter((i) => i.effectiveStatus === 'revoked').length;

    const metrics = {
      total_users: userRows.length,
      active_users_count: userRows.filter((u) => u.status === 'active').length,
      disabled_users_count: userRows.filter((u) => u.status === 'disabled').length,
      active_users_7d: activeUsers7d,
      active_users_30d: activeUsers30d,
      admins_count: userRows.filter((u) => u.role === 'admin').length,
      contributors_count: userRows.filter((u) => u.role === 'contributor').length,
      viewers_count: userRows.filter((u) => u.role === 'viewer').length,
      beta_testers_count: userRows.filter((u) => Boolean(u.betaFeatures)).length,
      invites_total: enrichedInvites.length,
      invites_pending: invitesPending,
      invites_accepted: invitesAccepted,
      invites_expired: invitesExpired,
      invites_revoked: invitesRevoked,
      submissions_total: submissionsTotal,
      submissions_pending: submissionsPending,
      question_interest_total: Number(interestCountRows[0]?.count) || 0,
      audit_events_30d: Number(audit30dRows[0]?.count) || 0,
    };

    // Strictly omit audit `detail` payload so internal claim values are never exposed
    const recent_activity = recentAuditRows.map((a) => ({
      id: a.id,
      at: a.at,
      actorType: a.actorType,
      actorName: userNameById.get(a.actorId) || a.actorId,
      action: a.action,
      entityType: a.entityType,
      entityId: a.entityId,
    }));

    return { users: userRows, invites: enrichedInvites, metrics, recent_activity };
  });

  app.patch('/api/v1/admin/users/:id', async (req) => {
    const admin = await requireAdmin(req);
    const { id } = req.params as { id: string };
    const body = (req.body || {}) as { status?: string; role?: string; beta_features?: boolean };

    if (body.status !== undefined && body.status !== 'active' && body.status !== 'disabled') {
      throw new ApiError(422, 'urn:familytree:validation:schema', 'Validation Failed', 'status must be active or disabled.');
    }
    if (body.role !== undefined && body.role !== 'admin' && body.role !== 'contributor' && body.role !== 'viewer') {
      throw new ApiError(422, 'urn:familytree:validation:schema', 'Validation Failed', 'role must be admin, contributor, or viewer.');
    }
    if (body.beta_features !== undefined && typeof body.beta_features !== 'boolean') {
      throw new ApiError(422, 'urn:familytree:validation:schema', 'Validation Failed', 'beta_features must be a boolean.');
    }
    if (id === admin.id && (body.status === 'disabled' || (body.role && body.role !== 'admin'))) {
      throw new ApiError(409, 'urn:familytree:auth:self-lockout', 'Conflict', 'An admin cannot disable or demote their own account.');
    }

    if (body.status === 'disabled') {
      const disabled = await ctx.authService.disableUser(admin, id);
      return { user: disabled };
    }

    const patch: Partial<typeof users.$inferInsert> = { updatedAt: new Date() };
    if (body.status) patch.status = body.status;
    if (body.role) patch.role = body.role;
    if (body.beta_features !== undefined) patch.betaFeatures = body.beta_features;

    const [updated] = await ctx.db.update(users).set(patch).where(eq(users.id, id)).returning();
    if (!updated) {
      throw new ApiError(404, 'urn:familytree:not-found', 'Not Found', 'User not found.');
    }
    if (body.role) {
      await ctx.authAdapter.setCustomRoleClaim(updated.id, body.role);
    }
    ctx.authService.invalidateUserCache(updated.id);

    await writeAuditEvent(ctx.db, {
      actorType: 'admin',
      actorId: admin.id,
      action: 'user.update',
      entityType: 'user',
      entityId: id,
      detail: body as Record<string, unknown>,
    });

    return { user: updated };
  });

  // GET /api/v1/admin/usage?range=7d|30d|90d|all&includeAdmin=0|1 — Dedicated Usage Metrics dashboard API (Admin ONLY)
  app.get('/api/v1/admin/usage', async (req) => {
    await requireAdmin(req);
    const query = req.query as { range?: string; includeAdmin?: string };
    const range: '7d' | '30d' | '90d' | 'all' =
      query.range === '7d' || query.range === '90d' || query.range === 'all' ? query.range : '30d';
    const includeAdmin = query.includeAdmin === '1' || query.includeAdmin === 'true';

    const now = Date.now();
    const dayMs = 24 * 60 * 60 * 1000;
    const sinceDate =
      range === '7d'
        ? new Date(now - 7 * dayMs)
        : range === '30d'
          ? new Date(now - 30 * dayMs)
          : range === '90d'
            ? new Date(now - 90 * dayMs)
            : null;

    const [eventRows, userRows, personRows, mediaRows, submissionRows, interestRows] = await Promise.all([
      sinceDate
        ? ctx.db.select().from(usageEvents).where(gte(usageEvents.at, sinceDate)).orderBy(desc(usageEvents.at))
        : ctx.db.select().from(usageEvents).orderBy(desc(usageEvents.at)),
      ctx.db.select().from(users).orderBy(desc(users.createdAt)),
      ctx.db
        .select({ id: persons.id, displayName: persons.displayName, visibility: persons.visibility })
        .from(persons),
      ctx.db
        .select({ id: mediaAssets.id, captionMd: mediaAssets.captionMd, visibility: mediaAssets.visibility })
        .from(mediaAssets),
      sinceDate
        ? ctx.db
            .select({ submitterId: submissions.submitterId, at: submissions.createdAt })
            .from(submissions)
            .where(gte(submissions.createdAt, sinceDate))
        : ctx.db.select({ submitterId: submissions.submitterId, at: submissions.createdAt }).from(submissions),
      sinceDate
        ? ctx.db
            .select({ userId: questionInterest.userId })
            .from(questionInterest)
            .where(gte(questionInterest.createdAt, sinceDate))
        : ctx.db.select({ userId: questionInterest.userId }).from(questionInterest),
    ]);

    const userById = new Map(userRows.map((u) => [u.id, u]));
    const adminIds = new Set(userRows.filter((u) => u.role === 'admin').map((u) => u.id));
    const personById = new Map(personRows.filter((p) => p.visibility !== 'internal').map((p) => [p.id, p]));
    const mediaById = new Map(mediaRows.filter((m) => m.visibility !== 'internal').map((m) => [m.id, m]));

    const filteredEvents = includeAdmin ? eventRows : eventRows.filter((e) => !adminIds.has(e.userId));
    const filteredSubmissions = includeAdmin
      ? submissionRows
      : submissionRows.filter((s) => !adminIds.has(s.submitterId));
    const filteredInterests = includeAdmin ? interestRows : interestRows.filter((i) => !adminIds.has(i.userId));

    const summary = {
      active_users: new Set(filteredEvents.map((e) => e.userId)).size,
      page_views: 0,
      person_views: 0,
      document_views: 0,
      story_views: 0,
      searches: 0,
      ask_ai: 0,
      persona_chats: 0,
      submissions_count: filteredSubmissions.length,
      interest_count: filteredInterests.length,
      total_events: filteredEvents.length,
    };

    const dailyMap = new Map<string, { users: Set<string>; events: number }>();
    const sectionCounts = new Map<string, number>();
    const personCounts = new Map<string, number>();
    const docCounts = new Map<string, number>();
    const personaCounts = new Map<string, number>();
    const byUserMap = new Map<
      string,
      {
        id: string;
        displayName: string;
        email: string;
        role: string;
        lastSeenAt: string | null;
        page_views: number;
        person_views: number;
        document_views: number;
        story_views: number;
        searches: number;
        ask_ai: number;
        persona_chats: number;
        total_events: number;
      }
    >();

    // Seed registered users (respecting includeAdmin) so admins see active + 0-event invited users
    for (const u of userRows) {
      if (!includeAdmin && u.role === 'admin') continue;
      byUserMap.set(u.id, {
        id: u.id,
        displayName: u.displayName,
        email: u.email,
        role: u.role,
        lastSeenAt: u.lastSeenAt ? new Date(u.lastSeenAt).toISOString() : null,
        page_views: 0,
        person_views: 0,
        document_views: 0,
        story_views: 0,
        searches: 0,
        ask_ai: 0,
        persona_chats: 0,
        total_events: 0,
      });
    }

    for (const ev of filteredEvents) {
      const dayKey = new Date(ev.at).toISOString().slice(0, 10);
      let dayBucket = dailyMap.get(dayKey);
      if (!dayBucket) {
        dayBucket = { users: new Set<string>(), events: 0 };
        dailyMap.set(dayKey, dayBucket);
      }
      dayBucket.users.add(ev.userId);
      dayBucket.events += 1;

      if (ev.section) {
        sectionCounts.set(ev.section, (sectionCounts.get(ev.section) || 0) + 1);
      }

      let uBucket = byUserMap.get(ev.userId);
      if (!uBucket) {
        const u = userById.get(ev.userId);
        uBucket = {
          id: ev.userId,
          displayName: u?.displayName || ev.userId,
          email: u?.email || '',
          role: u?.role || ev.userRole,
          lastSeenAt: u?.lastSeenAt ? new Date(u.lastSeenAt).toISOString() : null,
          page_views: 0,
          person_views: 0,
          document_views: 0,
          story_views: 0,
          searches: 0,
          ask_ai: 0,
          persona_chats: 0,
          total_events: 0,
        };
        byUserMap.set(ev.userId, uBucket);
      }
      uBucket.total_events += 1;

      switch (ev.eventType) {
        case 'page_view':
          summary.page_views += 1;
          uBucket.page_views += 1;
          break;
        case 'person_view':
          summary.person_views += 1;
          uBucket.person_views += 1;
          if (ev.entityId && personById.has(ev.entityId)) {
            personCounts.set(ev.entityId, (personCounts.get(ev.entityId) || 0) + 1);
          }
          break;
        case 'document_view':
          summary.document_views += 1;
          uBucket.document_views += 1;
          if (ev.entityId && mediaById.has(ev.entityId)) {
            docCounts.set(ev.entityId, (docCounts.get(ev.entityId) || 0) + 1);
          }
          break;
        case 'story_view':
          summary.story_views += 1;
          uBucket.story_views += 1;
          break;
        case 'search':
          summary.searches += 1;
          uBucket.searches += 1;
          break;
        case 'ask_ai':
          summary.ask_ai += 1;
          uBucket.ask_ai += 1;
          break;
        case 'persona_chat':
          summary.persona_chats += 1;
          uBucket.persona_chats += 1;
          if (ev.entityId && personById.has(ev.entityId)) {
            personaCounts.set(ev.entityId, (personaCounts.get(ev.entityId) || 0) + 1);
          }
          break;
      }
    }

    const daily_activity: Array<{ date: string; active_users: number; total_events: number }> = [];
    if (range === '7d' || range === '30d') {
      const days = range === '7d' ? 7 : 30;
      for (let i = days - 1; i >= 0; i--) {
        const dKey = new Date(now - i * dayMs).toISOString().slice(0, 10);
        const b = dailyMap.get(dKey);
        daily_activity.push({
          date: dKey,
          active_users: b ? b.users.size : 0,
          total_events: b ? b.events : 0,
        });
      }
    } else {
      for (const [dKey, b] of Array.from(dailyMap.entries()).sort((a, c) => a[0].localeCompare(c[0]))) {
        daily_activity.push({ date: dKey, active_users: b.users.size, total_events: b.events });
      }
    }

    const sections = Array.from(sectionCounts.entries())
      .map(([section, count]) => ({ section, count }))
      .sort((a, b) => b.count - a.count);

    const top_people = Array.from(personCounts.entries())
      .map(([id, count]) => ({ id, name: personById.get(id)?.displayName || id, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 10);

    const top_documents = Array.from(docCounts.entries())
      .map(([id, count]) => ({
        id,
        title: (mediaById.get(id)?.captionMd || id).replace(/\s+/g, ' ').trim().slice(0, 80),
        count,
      }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 10);

    const top_persona_chats = Array.from(personaCounts.entries())
      .map(([id, count]) => ({ id, name: personById.get(id)?.displayName || id, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 10);

    const by_user = Array.from(byUserMap.values()).sort(
      (a, b) => b.total_events - a.total_events || (b.lastSeenAt || '').localeCompare(a.lastSeenAt || ''),
    );

    return {
      range,
      include_admin: includeAdmin,
      since: sinceDate ? sinceDate.toISOString() : null,
      summary,
      daily_activity,
      sections,
      top_people,
      top_documents,
      top_persona_chats,
      by_user,
    };
  });

  // GET /api/v1/admin/releases — Live data for Releases & Changes tab (Admin ONLY, never exposes audit detail payloads)
  app.get('/api/v1/admin/releases', async (req) => {
    await requireAdmin(req);
    const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);

    const [submissionRows, userRows, auditRows, audit30dRows] = await Promise.all([
      ctx.db.select().from(submissions).orderBy(desc(submissions.createdAt)).limit(50),
      ctx.db.select({ id: users.id, displayName: users.displayName, email: users.email }).from(users),
      ctx.db
        .select({
          id: auditEvents.id,
          at: auditEvents.at,
          actorType: auditEvents.actorType,
          actorId: auditEvents.actorId,
          action: auditEvents.action,
          entityType: auditEvents.entityType,
          entityId: auditEvents.entityId,
        })
        .from(auditEvents)
        .orderBy(desc(auditEvents.at))
        .limit(40),
      ctx.db
        .select({ count: sql<number>`count(*)::int` })
        .from(auditEvents)
        .where(gte(auditEvents.at, thirtyDaysAgo)),
    ]);

    const userNameById = new Map(userRows.map((u) => [u.id, u.displayName || u.email]));

    // Read Drive sync state from GCS exports bucket if configured (graceful fallback locally)
    const driveSyncs: Array<{
      load_id: string;
      status: 'processed' | 'failed';
      sha256: string;
      at: string;
      summary: string;
    }> = [];
    const exportsBucket =
      process.env.GCS_EXPORTS_BUCKET || (process.env.K_SERVICE ? 'your-gcp-project-id-exports-backups' : '');
    if (exportsBucket) {
      try {
        const { Storage } = await import('@google-cloud/storage');
        const file = new Storage().bucket(exportsBucket).file('drive-sync/state.json');
        const [exists] = await file.exists();
        if (exists) {
          const [raw] = await file.download();
          const parsed = JSON.parse(raw.toString('utf8')) as {
            processed?: Record<string, { sha256?: string; status?: 'processed' | 'failed'; at?: string; summary?: string }>;
          };
          for (const [loadId, entry] of Object.entries(parsed.processed || {})) {
            driveSyncs.push({
              load_id: loadId,
              status: entry.status === 'failed' ? 'failed' : 'processed',
              sha256: entry.sha256 || '',
              at: entry.at || '',
              summary: entry.summary || (entry.status === 'failed' ? 'Dry-run lint failed' : 'Ingested'),
            });
          }
          driveSyncs.sort((a, b) => b.at.localeCompare(a.at));
        }
      } catch {
        // Non-fatal: Drive sync history is optional in local/offline mode
      }
    }

    const pendingSubmissions = submissionRows.filter(
      (s) => s.status === 'pending-validation' || s.status === 'validated' || s.status === 'needs-info',
    ).length;
    const approvedSubmissions = submissionRows.filter((s) => s.status === 'approved').length;
    const rejectedSubmissions = submissionRows.filter((s) => s.status === 'rejected').length;

    type ChangeItem = {
      id: string;
      at: string;
      category: 'user_edit' | 'drive_sync' | 'admin' | 'ingest';
      summary: string;
      actor: string;
      status: string;
    };

    const recentChanges: ChangeItem[] = [];

    for (const s of submissionRows) {
      recentChanges.push({
        id: `sub-${s.id}`,
        at: new Date(s.createdAt).toISOString(),
        category: 'user_edit',
        summary: `${s.type}${s.targetId ? ` on ${s.targetId}` : ''}`,
        actor: userNameById.get(s.submitterId) || s.submitterId,
        status: s.status,
      });
    }

    for (const d of driveSyncs) {
      recentChanges.push({
        id: `sync-${d.load_id}`,
        at: d.at || new Date(0).toISOString(),
        category: 'drive_sync',
        summary: `${d.load_id} — ${d.summary}`,
        actor: 'Research Agent Drive Sync',
        status: d.status,
      });
    }

    for (const a of auditRows) {
      const cat: ChangeItem['category'] =
        a.actorType === 'agent' || a.action.startsWith('ingest.') ? 'ingest' : 'admin';
      recentChanges.push({
        id: `aud-${a.id}`,
        at: new Date(a.at).toISOString(),
        category: cat,
        summary: `${a.action.replace(/[._]/g, ' ')} (${a.entityType}${a.entityId ? ` / ${a.entityId.slice(0, 32)}` : ''})`,
        actor: userNameById.get(a.actorId) || a.actorId,
        status: a.actorType,
      });
    }

    recentChanges.sort((a, b) => b.at.localeCompare(a.at));

    const lastSync = driveSyncs[0] || null;

    return {
      summary: {
        total_submissions: submissionRows.length,
        pending_submissions: pendingSubmissions,
        approved_submissions: approvedSubmissions,
        rejected_submissions: rejectedSubmissions,
        last_sync_at: lastSync?.at || null,
        last_sync_load_id: lastSync?.load_id || null,
        last_sync_status: lastSync?.status || null,
        audit_events_30d: Number(audit30dRows[0]?.count) || 0,
      },
      drive_syncs: driveSyncs.slice(0, 20),
      recent_changes: recentChanges.slice(0, 80),
    };
  });

  // GET /api/v1/admin/audit?entity=
  app.get('/api/v1/admin/audit', async (req) => {
    await requireAdmin(req);
    const { entity } = req.query as { entity?: string };
    const rows = entity
      ? await ctx.db
          .select()
          .from(auditEvents)
          .where(eq(auditEvents.entityId, entity))
          .orderBy(desc(auditEvents.at))
          .limit(200)
      : await ctx.db.select().from(auditEvents).orderBy(desc(auditEvents.at)).limit(200);
    return { items: rows };
  });

  // PATCH /api/v1/admin/content/:type/:id — emergency visibility flip / takedown (R5)
  app.patch('/api/v1/admin/content/:type/:id', async (req) => {
    const admin = await requireAdmin(req);
    const { type, id } = req.params as { type: string; id: string };
    const body = req.body as { visibility?: 'family' | 'internal'; reason?: string };
    if (!body.reason?.trim() || !body.visibility) {
      throw new ApiError(400, 'urn:familytree:validation:bad-request', 'Bad Request', 'visibility and reason are required.');
    }

    if (type === 'person') {
      await ctx.db.update(persons).set({ visibility: body.visibility, updatedAt: new Date() }).where(eq(persons.id, id));
      await ctx.indexer.reindexPerson(id);
    } else if (type === 'story') {
      await ctx.db.update(stories).set({ visibility: body.visibility, updatedAt: new Date() }).where(eq(stories.id, id));
      await ctx.indexer.reindexAll();
    } else if (type === 'media') {
      await ctx.db.update(mediaAssets).set({ visibility: body.visibility, updatedAt: new Date() }).where(eq(mediaAssets.id, id));
      if (body.visibility === 'internal') await ctx.indexer.removeDocument('media', id);
    } else {
      throw new ApiError(400, 'urn:familytree:validation:bad-request', 'Bad Request', `Unsupported content type "${type}".`);
    }

    await writeAuditEvent(ctx.db, {
      actorType: 'admin',
      actorId: admin.id,
      action: 'content.emergency_visibility',
      entityType: type,
      entityId: id,
      detail: { visibility: body.visibility, reason: body.reason },
    });

    return { ok: true, type, id, visibility: body.visibility };
  });

  // POST /api/v1/admin/reindex-vectors
  app.post('/api/v1/admin/reindex-vectors', async (req) => {
    await requireAdmin(req);
    const result = await ctx.indexer.reindexAll();
    return { ok: true, ...result };
  });

  // GET /api/v1/admin/export & GET /api/v1/export/full (§12.1 — admin or agent)
  app.get('/api/v1/admin/export', async (req) => {
    await requireAdmin(req);
    return generateFullExportZip(ctx.db, ctx.storage);
  });

  app.get('/api/v1/export/full', async (req) => {
    // Allow either admin session or agent credential
    if (req.headers['x-agent-key']) {
      await ctx.authService.authenticateAgent(req);
    } else {
      await requireAdmin(req);
    }
    return generateFullExportZip(ctx.db, ctx.storage);
  });

  // GET /api/v1/admin/integrity (§10.11)
  app.get('/api/v1/admin/integrity', async (req) => {
    await requireAdmin(req);
    const [pRows, sRows, qRows, mRows, embRows] = await Promise.all([
      ctx.db.select({ id: persons.id, visibility: persons.visibility }).from(persons),
      ctx.db.select({ id: stories.id }).from(stories),
      ctx.db.select({ id: questions.id, status: questions.status }).from(questions),
      ctx.db.select({ id: mediaAssets.id, status: mediaAssets.status, rehostable: mediaAssets.rehostable }).from(mediaAssets),
      ctx.dbHandle.queryRaw<{ cnt: string }>('SELECT count(*)::text AS cnt FROM archive_embeddings'),
    ]);

    return {
      counts: {
        people: pRows.length,
        internal_people: pRows.filter((p) => p.visibility === 'internal').length,
        stories: sRows.length,
        questions_open: qRows.filter((q) => q.status === 'open').length,
        questions_answered: qRows.filter((q) => q.status === 'answered').length,
        media_live: mRows.filter((m) => m.status === 'live').length,
        media_staged: mRows.filter((m) => m.status === 'staged').length,
        media_quarantined: mRows.filter((m) => m.status === 'quarantined').length,
        vector_chunks: Number(embRows[0]?.cnt || 0),
      },
      ai_mode: ctx.ai.mode,
    };
  });

  // =========================================================================
  // Spec Revision 1.1-unions (§8.4, §10.6): Admin Claim Visibility Review
  // =========================================================================

  // GET /api/v1/admin/claims/visibility-review — metadata list (zero internal values in list)
  app.get('/api/v1/admin/claims/visibility-review', async (req) => {
    await requireAdmin(req);
    const [allClaims, allSources, flags] = await Promise.all([
      ctx.db.select().from(claims).where(eq(claims.status, 'live')).orderBy(desc(claims.updatedAt)),
      ctx.db.select().from(sources),
      ctx.db.select().from(reconciliationFlags).orderBy(desc(reconciliationFlags.createdAt)),
    ]);
    const sourcesById = Object.fromEntries(allSources.map((s) => [s.id, s]));

    const reviewable = allClaims
      .filter(
        (c) =>
          c.visibility === 'internal' ||
          c.field.startsWith('union.') ||
          c.field === 'person.name',
      )
      .map((c) => {
        const src = sourcesById[c.sourceId];
        return {
          id: c.id,
          claim_key: c.claimKey,
          subject_type: c.subjectType,
          subject_id: c.subjectId,
          field: c.field,
          tier: c.tier,
          is_inference: c.isInference,
          visibility: c.visibility,
          version: c.version,
          source_id: c.sourceId,
          source_title: src?.title ?? c.sourceId,
          source_visibility: src?.visibility ?? 'family',
          has_family_citation: Boolean(src?.familyCitation),
          visibility_changed_at: c.visibilityChangedAt,
          visibility_changed_by: c.visibilityChangedBy,
        };
      });

    return { claims: reviewable, reconciliation_flags: flags };
  });

  async function computeVisibilityPreview(claimId: string, audience: Audience) {
    const [claim] = await ctx.db.select().from(claims).where(eq(claims.id, claimId)).limit(1);
    if (!claim) {
      throw new ApiError(404, 'urn:familytree:not-found', 'Not Found', 'Claim not found.');
    }
    const [allSources, allPeople] = await Promise.all([
      ctx.db.select().from(sources),
      ctx.db.select().from(persons),
    ]);
    const sourcesById = Object.fromEntries(allSources.map((s) => [s.id, s]));
    const peopleById = Object.fromEntries(allPeople.map((p) => [p.id, p]));
    const src = sourcesById[claim.sourceId];
    const sourceVisible = projectSourceForAudience(src, audience) !== null;

    let preview: Record<string, unknown> = {
      subject_type: claim.subjectType,
      subject_id: claim.subjectId,
      field: claim.field,
      audience,
    };

    if (claim.subjectType === 'union') {
      const [u] = await ctx.db.select().from(unions).where(eq(unions.id, claim.subjectId)).limit(1);
      if (u) {
        const [uClaims, uChildren, uLayouts, uOverrides] = await Promise.all([
          ctx.db.select().from(claims).where(eq(claims.subjectId, u.id)),
          ctx.db.select().from(unionChildren).where(eq(unionChildren.unionId, u.id)),
          ctx.db.select().from(treeUnionLayouts).where(eq(treeUnionLayouts.unionId, u.id)),
          ctx.db.select().from(unionDisplayOverrides).where(eq(unionDisplayOverrides.unionId, u.id)),
        ]);
        // Simulate this claim & its source being visible to target audience
        const simulatedClaims = uClaims.map((c) =>
          c.id === claim.id ? { ...c, visibility: audience as Visibility } : c,
        );
        const simulatedSources = { ...sourcesById };
        if (src && !sourceVisible) {
          simulatedSources[src.id] = {
            ...src,
            familyCitation: src.familyCitation || '[Requires admin-approved family citation]',
          };
        }
        const projected = projectUnionForAudience({
          union: u,
          claims: simulatedClaims,
          sourcesById: simulatedSources,
          unionChildren: uChildren,
          peopleById,
          layout: uLayouts[0],
          override: uOverrides.find((ov) => ov.audience === audience),
          audience,
          includeFamous: true,
        });
        preview = {
          ...preview,
          display_line: projected?.displayLine ?? null,
          status_for_audience: projected?.statusForAudience ?? 'unknown',
          start: projected?.start ?? null,
          end: projected?.end ?? null,
          affected_surfaces: ['Trees', 'Person Profile (Families)', 'Family Search', 'Family GEDCOM'],
        };
      }
    } else if (claim.subjectType === 'person' && claim.field === 'person.name') {
      const vj = claim.valueJson || {};
      preview = {
        ...preview,
        display_name_claim: typeof vj.display === 'string' ? vj.display : String(vj.name || ''),
        name_kind: String(vj.name_kind || 'unknown'),
        affected_surfaces: ['Person Profile', 'Family Search'],
      };
    }

    const previewHash = canonicalHash({
      claimId: claim.id,
      version: claim.version,
      audience,
      preview,
    });

    return {
      claim,
      src,
      sourceVisible,
      preview,
      previewHash,
    };
  }

  // GET /api/v1/admin/claims/:claimId/visibility-preview?audience=family
  app.get('/api/v1/admin/claims/:claimId/visibility-preview', async (req) => {
    await requireAdmin(req);
    const { claimId } = req.params as { claimId: string };
    const { audience: rawAud } = req.query as { audience?: string };
    const audience: Audience = rawAud === 'public' ? 'public' : 'family';

    const { claim, sourceVisible, preview, previewHash } = await computeVisibilityPreview(claimId, audience);
    return {
      claim_id: claim.id,
      claim_key: claim.claimKey,
      version: claim.version,
      current_visibility: claim.visibility,
      target_audience: audience,
      source_ok: sourceVisible,
      requires_family_citation: !sourceVisible,
      preview,
      preview_hash: previewHash,
    };
  });

  // PATCH /api/v1/admin/claims/:claimId/visibility — ONLY admin may change visibility (§6.4, §8.4)
  app.patch('/api/v1/admin/claims/:claimId/visibility', async (req) => {
    const admin = await requireAdmin(req);
    const { claimId } = req.params as { claimId: string };
    const body = (req.body || {}) as {
      visibility?: Visibility;
      expectedVersion?: number;
      reason?: string;
      confirmPreviewHash?: string;
      familyCitation?: string;
    };

    if (!body.visibility || !['internal', 'family', 'public'].includes(body.visibility)) {
      throw new ApiError(422, 'urn:familytree:validation:schema', 'Validation Failed', 'visibility must be internal, family, or public.');
    }
    if (typeof body.expectedVersion !== 'number') {
      throw new ApiError(422, 'urn:familytree:validation:schema', 'Validation Failed', 'expectedVersion is required.');
    }
    if (!body.reason?.trim()) {
      throw new ApiError(422, 'urn:familytree:validation:schema', 'Validation Failed', 'reason is required.');
    }

    const [existing] = await ctx.db.select().from(claims).where(eq(claims.id, claimId)).limit(1);
    if (!existing) {
      throw new ApiError(404, 'urn:familytree:not-found', 'Not Found', 'Claim not found.');
    }
    if (existing.version !== body.expectedVersion) {
      throw new ApiError(409, 'urn:familytree:concurrency:version-mismatch', 'Conflict', 'Claim version is stale; refresh preview first.');
    }

    const visRank: Record<Visibility, number> = { internal: 0, family: 1, public: 2 };
    const isLoosening = visRank[body.visibility] > visRank[existing.visibility];

    if (isLoosening) {
      const targetAudience: Audience = body.visibility === 'public' ? 'public' : 'family';
      const { src, sourceVisible, previewHash } = await computeVisibilityPreview(claimId, targetAudience);
      if (!body.confirmPreviewHash || body.confirmPreviewHash !== previewHash) {
        throw new ApiError(
          422,
          'urn:familytree:visibility:preview-mismatch',
          'Preview Confirmation Required',
          'confirmPreviewHash does not match current preview. Fetch a fresh visibility preview first.',
        );
      }
      if (!sourceVisible) {
        if (!body.familyCitation?.trim()) {
          throw new ApiError(
            422,
            'urn:familytree:visibility:source-internal',
            'Source Citation Required',
            'The backing source is internal. Provide an approved familyCitation before loosening this claim.',
          );
        }
        if (src) {
          await ctx.db
            .update(sources)
            .set({ familyCitation: body.familyCitation.trim(), updatedAt: new Date() })
            .where(eq(sources.id, src.id));
        }
      }
    }

    const now = new Date();
    const [updated] = await ctx.db
      .update(claims)
      .set({
        visibility: body.visibility,
        version: existing.version + 1,
        visibilityChangedAt: now,
        visibilityChangedBy: admin.id,
        updatedAt: now,
      })
      .where(eq(claims.id, claimId))
      .returning();

    // Audit event records IDs, field, transition & reason ONLY — NEVER claim values (§6.5)
    await writeAuditEvent(ctx.db, {
      actorType: 'admin',
      actorId: admin.id,
      action: 'claim.visibility_change',
      entityType: 'claim',
      entityId: claimId,
      detail: {
        claim_key: existing.claimKey,
        subject_type: existing.subjectType,
        subject_id: existing.subjectId,
        field: existing.field,
        from_visibility: existing.visibility,
        to_visibility: body.visibility,
        reason: body.reason.trim(),
      },
    });

    // Rebuild search/vector index BEFORE returning success (§8.4, §12.4)
    await ctx.indexer.reindexAll();

    return {
      claim: {
        id: updated.id,
        claim_key: updated.claimKey,
        visibility: updated.visibility,
        version: updated.version,
        visibility_changed_at: updated.visibilityChangedAt,
        visibility_changed_by: updated.visibilityChangedBy,
      },
    };
  });

  // GET /api/v1/admin/settings — Runtime feature flags (Admin-only)
  app.get('/api/v1/admin/settings', async (req) => {
    await requireAdmin(req);
    const ancestorChatMode = await getAncestorChatMode(ctx.db);
    return {
      ancestor_chat_mode: ancestorChatMode,
    };
  });

  // PATCH /api/v1/admin/settings — Toggle Ancestor Persona Chat rollout mode (Admin-only)
  app.patch('/api/v1/admin/settings', async (req) => {
    const admin = await requireAdmin(req);
    const body = (req.body || {}) as { ancestor_chat_mode?: unknown };
    const mode = body.ancestor_chat_mode;
    if (mode !== 'disabled' && mode !== 'admin_only' && mode !== 'family') {
      throw new ApiError(
        400,
        'urn:familytree:validation:setting',
        'Invalid Setting',
        'ancestor_chat_mode must be one of: disabled, admin_only, family.',
      );
    }
    const prevMode = await getAncestorChatMode(ctx.db);
    const now = new Date();
    await ctx.db
      .insert(appSettings)
      .values({
        key: 'ancestor_chat_mode',
        value: mode,
        updatedBy: admin.id,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: appSettings.key,
        set: {
          value: mode,
          updatedBy: admin.id,
          updatedAt: now,
        },
      });

    await writeAuditEvent(ctx.db, {
      actorType: 'admin',
      actorId: admin.id,
      action: 'setting.update',
      entityType: 'setting',
      entityId: 'ancestor_chat_mode',
      detail: { from: prevMode, to: mode as AncestorChatMode },
    });

    return { ancestor_chat_mode: mode };
  });

  // POST /api/v1/admin/research-agent/run — on-demand in-app Research Agent validation pass (admin only)
  app.post('/api/v1/admin/research-agent/run', async (req) => {
    const admin = await requireAdmin(req);
    const result = await runResearchAgentOnPending(ctx, `in-app-agent:${admin.id}`);
    return result;
  });

  // GET /api/v1/admin/research-agent/targets — people list + pending count for Research Agent UI
  app.get('/api/v1/admin/research-agent/targets', async (req) => {
    await requireAdmin(req);
    const allPeople = await ctx.db
      .select({
        id: persons.id,
        displayName: persons.displayName,
        side: persons.side,
        birthDate: persons.birthDate,
        deathDate: persons.deathDate,
        birthPlace: persons.birthPlace,
        living: persons.living,
      })
      .from(persons)
      .orderBy(asc(persons.displayName));

    const pendingSubs = await ctx.db
      .select({ id: submissions.id })
      .from(submissions)
      .where(eq(submissions.status, 'pending-validation'));

    return {
      people: allPeople,
      pending_count: pendingSubs.length,
      gemini_configured: Boolean(ctx.config.geminiApiKey?.trim()),
    };
  });

  // POST /api/v1/admin/research-agent/discover — grounded public-source discovery pass (R6: never auto-publishes)
  app.post('/api/v1/admin/research-agent/discover', async (req) => {
    const admin = await requireAdmin(req);
    const body = (req.body || {}) as {
      targetPersonId?: string;
      customQuery?: string;
      goal?: ResearchGoal;
      queueProposals?: boolean;
    };
    if (!body.targetPersonId && !body.customQuery?.trim()) {
      throw new ApiError(
        400,
        'urn:familytree:validation:missing-target',
        'Research target required',
        'Select a person from the archive or enter a custom research focus.',
      );
    }
    return runPublicDiscoveryResearch(ctx, admin, {
      targetPersonId: body.targetPersonId,
      customQuery: body.customQuery,
      goal: body.goal || 'ancestors',
      queueProposals: body.queueProposals !== false,
    });
  });
}
