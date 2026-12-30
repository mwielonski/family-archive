import { and, asc, eq } from 'drizzle-orm';
import {
  claims,
  persons,
  questions,
  submissions,
  validationReports,
  type ClaimTier,
  type RecommendedAction,
  type ValidationVerdict,
} from '@familytree/schema';
import type { AppContext } from '../context.js';
import { writeAuditEvent } from './audit.js';
import { canonicalHash } from '../utils/hash.js';

export interface ResearchAgentFinding {
  claim_text: string;
  result: 'supports' | 'contradicts' | 'inconclusive';
  evidence_summary: string;
  citations?: string[];
  recommended_tier?: ClaimTier;
}

export interface ResearchAgentRunItem {
  submission_id: string;
  report_id: string;
  verdict: ValidationVerdict;
  recommended_action: RecommendedAction;
  summary: string;
}

const PRICE_PATTERN = /\$\s?\d[\d,]*(?:\.\d{2})?|\b\d+\s+(?:dollars|cents|bucks)\b/i;
const LIVING_ADDRESS_PATTERN = /\b\d{1,5}\s+[A-Z][a-z]+\s+(?:St|Street|Ave|Avenue|Rd|Road|Dr|Drive|Ln|Lane|Ct|Court|Blvd|Way)\b/;

/**
 * Deterministic rule-based evaluation grounded in the Genealogy Research Playbook
 * (docs/methodology/genealogy-research-playbook.md & evidence-tiers.md).
 * Runs even when no external LLM key is configured, and augments AI review.
 */
function runDeterministicChecks(
  sub: typeof submissions.$inferSelect,
  targetPerson: typeof persons.$inferSelect | null,
  liveClaims: Array<typeof claims.$inferSelect>,
): {
  findings: ResearchAgentFinding[];
  verdict: ValidationVerdict;
  recommendedAction: RecommendedAction;
  noteParts: string[];
} {
  const rawText = `${JSON.stringify(sub.payloadJson || {})}\n${sub.noteMd || ''}`;
  const findings: ResearchAgentFinding[] = [];
  const noteParts: string[] = [];

  let hasContradiction = false;
  let hasRisk = false;

  // Rule R3: No dollar amounts or prices in archive prose
  if (PRICE_PATTERN.test(rawText)) {
    hasRisk = true;
    findings.push({
      claim_text: 'Prose pricing check (R3)',
      result: 'contradicts',
      evidence_summary: 'Submission contains a dollar amount or price phrase, which violates the no-prices-in-prose policy (R3).',
      recommended_tier: 'open-lead',
    });
    noteParts.push('Contains a price/dollar figure (R3) — edit before publishing.');
  }

  // Rule R8: Living-person privacy guard
  if (targetPerson?.living && LIVING_ADDRESS_PATTERN.test(rawText)) {
    hasRisk = true;
    findings.push({
      claim_text: 'Living-person address check (R8)',
      result: 'contradicts',
      evidence_summary: 'Target person is marked living; street-level addresses must not be published (town/city only).',
      recommended_tier: 'family-confirmed',
    });
    noteParts.push('Living person appears to include a street address — coarsen to town/city before approval.');
  }

  // Rule R1 / Tier check: Family submission defaults to family-confirmed until primary image seen
  const hasSourceRef = /source|census|certificate|obituary|directory|manifest|record|http/i.test(rawText);
  if (hasSourceRef) {
    findings.push({
      claim_text: 'Source attribution check (R1)',
      result: 'supports',
      evidence_summary: 'Submission references a source or record clue. Verify the original image before marking record-verified.',
      recommended_tier: 'family-confirmed',
    });
    noteParts.push('Includes source reference (recommend Provisional / family-confirmed until primary image is verified).');
  } else {
    findings.push({
      claim_text: 'Source attribution check (R1)',
      result: 'inconclusive',
      evidence_summary: 'No external record or citation detected; treat as family testimony (Provisional) or an open lead until corroborated.',
      recommended_tier: 'open-lead',
    });
    noteParts.push('No record citation attached — ask submitter who holds the record or grade as Lead / Provisional.');
  }

  // Conflict check against existing live claims on birth/death year
  const payload = (sub.payloadJson || {}) as Record<string, unknown>;
  const proposedBirth = typeof payload.birth_date === 'string' ? payload.birth_date : null;
  if (proposedBirth && targetPerson?.birthDate && proposedBirth.slice(0, 4) !== targetPerson.birthDate.slice(0, 4)) {
    hasContradiction = true;
    findings.push({
      claim_text: `Birth year comparison (${proposedBirth} vs ${targetPerson.birthDate})`,
      result: 'contradicts',
      evidence_summary: `Proposed birth year differs from current live record (${targetPerson.birthDate}). Keep both and name the decider record.`,
      recommended_tier: 'open-lead',
    });
    noteParts.push(`Birth year conflict detected (${proposedBirth} vs ${targetPerson.birthDate}).`);
  }

  if (liveClaims.length > 0 && !hasContradiction && !hasRisk) {
    findings.push({
      claim_text: `Context check against ${liveClaims.length} live claim(s)`,
      result: 'supports',
      evidence_summary: `No direct date conflict detected across ${liveClaims.length} existing live claim(s) for this record.`,
      recommended_tier: hasSourceRef ? 'family-confirmed' : 'open-lead',
    });
  }

  let verdict: ValidationVerdict = 'inconclusive';
  let recommendedAction: RecommendedAction = 'needs-more-info';

  if (hasContradiction) {
    verdict = 'contradicts';
    recommendedAction = 'approve-with-edits';
  } else if (hasRisk) {
    verdict = 'mixed';
    recommendedAction = 'approve-with-edits';
  } else if (hasSourceRef) {
    verdict = 'supports';
    recommendedAction = 'approve';
  } else if (sub.type === 'comment' || sub.type === 'answer') {
    verdict = 'supports';
    recommendedAction = 'approve-with-edits';
  }

  return { findings, verdict, recommendedAction, noteParts };
}

/**
 * Built-in Research Agent runner: validates all `pending-validation` submissions,
 * creates immutable validation_reports, moves status -> 'validated', and writes
 * audit_events. Never publishes live without explicit admin approval (R6).
 */
export async function runResearchAgentOnPending(
  ctx: AppContext,
  agentId = 'archive-research-agent',
): Promise<{ processed: number; results: ResearchAgentRunItem[] }> {
  const pending = await ctx.db
    .select()
    .from(submissions)
    .where(eq(submissions.status, 'pending-validation'))
    .orderBy(asc(submissions.createdAt));

  const results: ResearchAgentRunItem[] = [];

  for (const sub of pending) {
    let targetPerson: typeof persons.$inferSelect | null = null;
    let liveClaims: Array<typeof claims.$inferSelect> = [];
    let targetQuestion: typeof questions.$inferSelect | null = null;

    if (sub.targetType === 'person' && sub.targetId) {
      const [p] = await ctx.db.select().from(persons).where(eq(persons.id, sub.targetId)).limit(1);
      targetPerson = p ?? null;
      liveClaims = await ctx.db
        .select()
        .from(claims)
        .where(and(eq(claims.subjectType, 'person'), eq(claims.subjectId, sub.targetId), eq(claims.status, 'live')));
    } else if (sub.questionId) {
      const [q] = await ctx.db.select().from(questions).where(eq(questions.id, sub.questionId)).limit(1);
      targetQuestion = q ?? null;
    }

    const base = runDeterministicChecks(sub, targetPerson, liveClaims);
    const contextLabel = targetPerson
      ? `person "${targetPerson.displayName}"`
      : targetQuestion
        ? `question "${targetQuestion.questionMd}"`
        : sub.type;

    const noteMd =
      base.noteParts.length > 0
        ? `Automated Research Agent review for ${contextLabel}:\n- ${base.noteParts.join('\n- ')}`
        : `Automated Research Agent review completed for ${contextLabel}. Ready for admin approval.`;

    const [report] = await ctx.db
      .insert(validationReports)
      .values({
        submissionId: sub.id,
        agentId,
        verdict: base.verdict,
        findings: base.findings,
        duplicates: [],
        recommendedAction: base.recommendedAction,
        recommendationNoteMd: noteMd,
      })
      .returning();

    await ctx.db
      .update(submissions)
      .set({
        status: 'validated',
        validationReportId: report.id,
        updatedAt: new Date(),
      })
      .where(eq(submissions.id, sub.id));

    await writeAuditEvent(ctx.db, {
      actorType: 'agent',
      actorId: `agent:${agentId}`,
      action: 'submission.validate',
      entityType: 'submission',
      entityId: sub.id,
      afterHash: canonicalHash(report),
      detail: {
        report_id: report.id,
        verdict: report.verdict,
        recommended_action: report.recommendedAction,
        runner: 'in-app-research-agent',
      },
    });

    results.push({
      submission_id: sub.id,
      report_id: report.id,
      verdict: report.verdict,
      recommended_action: report.recommendedAction,
      summary: noteMd,
    });
  }

  return { processed: results.length, results };
}
