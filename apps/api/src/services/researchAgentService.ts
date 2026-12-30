import { GoogleGenAI } from '@google/genai';
import { and, asc, desc, eq } from 'drizzle-orm';
import {
  claims,
  persons,
  questions,
  submissions,
  validationReports,
  type ClaimTier,
  type RecommendedAction,
  type SubmissionType,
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

export type ResearchGoal = 'ancestors' | 'enrich' | 'stories' | 'conflicts';

export interface DiscoveryFinding {
  title: string;
  proposed_type: 'new-person' | 'new-fact' | 'correction' | 'story';
  summary: string;
  evidence_tier: 'open-lead' | 'family-confirmed';
  source_name: string;
  source_url?: string;
  why_interesting: string;
  queued_submission_id?: string;
}

export interface DiscoveryMemo {
  mode: 'gemini-grounded' | 'gemini-research-plan' | 'unavailable';
  target_label: string;
  goal: ResearchGoal;
  summary: string;
  notice?: string;
  discoveries: DiscoveryFinding[];
  conflicts: Array<{ topic: string; details: string; decider_record: string }>;
  negatives: Array<{ source_checked: string; details: string }>;
  next_angles: string[];
  grounded_urls: Array<{ title: string; uri: string }>;
  queued_count: number;
  living_privacy_guard: boolean;
}

function buildPublicArchiveSearchLinks(
  displayName: string,
  birthYear: string | null,
  birthPlace: string | null,
): Array<{ title: string; uri: string }> {
  const qName = encodeURIComponent(displayName.trim());
  const qFull = encodeURIComponent([displayName.trim(), birthYear || '', birthPlace || ''].filter(Boolean).join(' '));
  const parts = displayName.trim().split(/\s+/);
  const first = encodeURIComponent(parts[0] || '');
  const last = encodeURIComponent(parts[parts.length - 1] || '');
  return [
    {
      title: `FamilySearch: ${displayName}`,
      uri: `https://www.familysearch.org/search/record/results?q.givenName=${first}&q.surname=${last}${birthYear ? `&q.birthLikeDate.from=${Number(birthYear) - 2}&q.birthLikeDate.to=${Number(birthYear) + 2}` : ''}`,
    },
    {
      title: `Chronicling America (LOC Newspapers): ${displayName}`,
      uri: `https://chroniclingamerica.loc.gov/search/pages/results/?andtext=${qName}`,
    },
    {
      title: `Internet Archive (Directories & Histories): ${displayName}`,
      uri: `https://archive.org/search?query=${qFull}`,
    },
    {
      title: `Find a Grave (Lead only): ${displayName}`,
      uri: `https://www.findagrave.com/memorial/search?firstname=${first}&lastname=${last}${birthYear ? `&birthyear=${birthYear}&birthyearfilter=3` : ''}`,
    },
    {
      title: `Google Search (Historical records): ${displayName}`,
      uri: `https://www.google.com/search?q=${encodeURIComponent(`"${displayName}" ${birthYear || ''} genealogy OR census OR obituary OR directory`.trim())}`,
    },
  ];
}

const GOAL_LABELS: Record<ResearchGoal, string> = {
  ancestors: 'Find missing parents, siblings, and earlier ancestors',
  enrich: 'Verify and enrich dates, places, occupations, and historical records',
  stories: 'Discover interesting historical stories, newspaper mentions, and era context',
  conflicts: 'Resolve open leads, alternate spellings, and conflicting dates or records',
};

function extractJsonBlock(text: string): Record<string, unknown> | null {
  const fenced = text.match(/```json\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1] : text.match(/\{[\s\S]*\}/)?.[0];
  if (!candidate) return null;
  try {
    return JSON.parse(candidate) as Record<string, unknown>;
  } catch {
    return null;
  }
}

/**
 * On-demand public-source Research Agent pass powered by Gemini + Google Search grounding.
 * Strictly follows docs/methodology/genealogy-research-playbook.md:
 *  - Grades web/index hits as 'open-lead' (never inflates to 'record-verified')
 *  - Protects living people (never sends street addresses or full birth dates to search)
 *  - Queues concrete discoveries as validated proposals for human admin approval (R6)
 */
export async function runPublicDiscoveryResearch(
  ctx: AppContext,
  adminUser: { id: string; email: string },
  input: {
    targetPersonId?: string;
    customQuery?: string;
    goal: ResearchGoal;
    queueProposals?: boolean;
  },
): Promise<DiscoveryMemo> {
  const goal = input.goal || 'ancestors';
  const queueProposals = input.queueProposals !== false;

  let targetPerson: typeof persons.$inferSelect | null = null;
  let liveClaims: Array<typeof claims.$inferSelect> = [];
  let targetQuestions: Array<typeof questions.$inferSelect> = [];

  if (input.targetPersonId) {
    const [p] = await ctx.db
      .select()
      .from(persons)
      .where(eq(persons.id, input.targetPersonId))
      .limit(1);
    if (p) {
      targetPerson = p;
      liveClaims = await ctx.db
        .select()
        .from(claims)
        .where(
          and(
            eq(claims.subjectType, 'person'),
            eq(claims.subjectId, p.id),
            eq(claims.status, 'live'),
            eq(claims.visibility, 'family'),
          ),
        )
        .orderBy(desc(claims.updatedAt))
        .limit(20);
      targetQuestions = await ctx.db
        .select()
        .from(questions)
        .where(eq(questions.askToPersonId, p.id))
        .limit(5);
    }
  }

  const livingPrivacyGuard = Boolean(targetPerson?.living);
  const targetLabel = targetPerson
    ? `${targetPerson.displayName}${targetPerson.birthDate ? ` (b. ${targetPerson.birthDate.slice(0, 4)})` : ''}`
    : input.customQuery?.trim() || 'Archive research pass';

  if (!ctx.config.geminiApiKey?.trim()) {
    return {
      mode: 'unavailable',
      target_label: targetLabel,
      goal,
      summary: 'GEMINI_API_KEY is not configured on this server. Add it to enable live public-source research.',
      discoveries: [],
      conflicts: [],
      negatives: [],
      next_angles: [
        'Configure GEMINI_API_KEY in Secret Manager / .env to run grounded public genealogy searches.',
      ],
      grounded_urls: [],
      queued_count: 0,
      living_privacy_guard: livingPrivacyGuard,
    };
  }

  // Build privacy-safe context dossier for the search prompt
  const contextLines: string[] = [];
  if (targetPerson) {
    contextLines.push(`Person: ${targetPerson.displayName}`);
    if (targetPerson.maidenName) contextLines.push(`Maiden/alt name: ${targetPerson.maidenName}`);
    if (targetPerson.living) {
      contextLines.push(`Living status: LIVING (privacy rule: search only historical public context; never output street addresses or exact birth dates)`);
      if (targetPerson.birthDate) contextLines.push(`Birth year: ${targetPerson.birthDate.slice(0, 4)}`);
    } else {
      if (targetPerson.birthDate) contextLines.push(`Birth date: ${targetPerson.birthDate}`);
      if (targetPerson.deathDate) contextLines.push(`Death date: ${targetPerson.deathDate}`);
    }
    if (targetPerson.birthPlace) contextLines.push(`Birth place: ${targetPerson.birthPlace}`);
    if (targetPerson.deathPlace) contextLines.push(`Death place: ${targetPerson.deathPlace}`);
    if (targetPerson.bioMd && !targetPerson.living) {
      contextLines.push(`Bio summary: ${targetPerson.bioMd.slice(0, 600)}`);
    }
    if (liveClaims.length > 0 && !targetPerson.living) {
      contextLines.push('Known family-visible claims:');
      for (const c of liveClaims.slice(0, 10)) {
        contextLines.push(`- [${c.tier}] ${c.field}: ${JSON.stringify(c.valueJson).slice(0, 140)}`);
      }
    }
    if (targetQuestions.length > 0) {
      contextLines.push('Open questions:');
      for (const q of targetQuestions) {
        contextLines.push(`- ${q.questionMd.slice(0, 160)}`);
      }
    }
  }
  if (input.customQuery?.trim()) {
    contextLines.push(`Additional focus from admin: ${input.customQuery.trim()}`);
  }

  const prompt = `You are an expert genealogy Research Agent working inside a private family archive.
Research Goal: ${GOAL_LABELS[goal]}

Target Context:
${contextLines.join('\n')}

Strict Methodology Rules (follow exactly):
1. Search publicly available genealogy and historical sources (e.g., FamilySearch, Chronicling America, Fulton History, Internet Archive, Find a Grave, BillionGraves, NARA, state archives, county histories, newspapers, ship manifests).
2. NEVER invent facts, dates, parents, or URLs. Only cite real records/pages returned by web search.
3. Grade EVERY online finding conservatively as "open-lead" (indexes, memorial sites, other trees, and transcriptions are leads until the original record image is inspected). Never claim "record-verified".
4. Do NOT include dollar prices or costs of living in narrative summaries (Rule R3).
5. If a person is marked LIVING, never output street addresses or full birth dates (Rule R8).
6. For any conflicting dates or facts, keep both and name the specific decider record that would settle it.
7. Log meaningful negative searches (sources/spellings checked with no match) and suggest concrete next angles (libraries, county clerks, cemetery offices, parish registers).

Return ONLY a valid JSON object inside a \`\`\`json code block with this exact shape:
{
  "summary": "2-3 sentence executive summary of what was found and what it adds to the family tree.",
  "discoveries": [
    {
      "title": "Short title",
      "proposed_type": "new-person" | "new-fact" | "correction" | "story",
      "summary": "Concise factual finding grounded in what the public source actually says.",
      "evidence_tier": "open-lead",
      "source_name": "Site or publication name",
      "source_url": "https://... (only if returned by search, else omit)",
      "why_interesting": "Why this grows the tree or makes the family story richer."
    }
  ],
  "conflicts": [
    {
      "topic": "e.g. Birth year",
      "details": "Describe both sources/values",
      "decider_record": "Exact record needed to resolve it"
    }
  ],
  "negatives": [
    {
      "source_checked": "e.g. Chronicling America / spelling variants",
      "details": "What was tried and why nothing matched"
    }
  ],
  "next_angles": [
    "Actionable next step for a human researcher, library, or county archive"
  ]
}`;

  const aiClient = new GoogleGenAI({ apiKey: ctx.config.geminiApiKey });
  let mode: DiscoveryMemo['mode'] = 'gemini-grounded';
  let notice: string | undefined;
  let res: Awaited<ReturnType<typeof aiClient.models.generateContent>> | null = null;

  try {
    res = await aiClient.models.generateContent({
      model: ctx.config.geminiChatModel || 'gemini-2.5-flash',
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      config: {
        tools: [{ googleSearch: {} }],
        temperature: 0.2,
      },
    });
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : String(err);
    const isQuotaOrToolError = /429|RESOURCE_EXHAUSTED|quota|grounding|google_search|tool/i.test(errMsg);
    if (!isQuotaOrToolError) {
      throw err;
    }

    // Automatic graceful fallback: run standard Gemini (no googleSearch tool) to produce a tailored
    // research plan + pre-filled links to free genealogy archives without failing with 500.
    mode = 'gemini-research-plan';
    notice =
      'Live Google Search grounding hit a quota limit (429 RESOURCE_EXHAUSTED) on your current Gemini API key. Generated a tailored research plan and pre-filled free archive search links below. Enable billing on your Gemini API key in Google AI Studio for live web-grounded search.';

    const fallbackPrompt = `${prompt}

IMPORTANT: Live web search is unavailable for this call. Do NOT invent fake URLs or pretend you opened a live webpage. Instead:
- Propose specific, concrete historical records to check next for this exact person/era/place (censuses, draft cards, city directories, county marriages, obituaries, passenger lists, parish registers) and alternate name spellings.
- Leave "source_url" omitted unless it is a general archive home URL.
- Put specific recommended spelling variants and archive tips in "discoveries" (graded "open-lead") and "next_angles".`;

    try {
      res = await aiClient.models.generateContent({
        model: ctx.config.geminiChatModel || 'gemini-2.5-flash',
        contents: [{ role: 'user', parts: [{ text: fallbackPrompt }] }],
        config: { temperature: 0.2 },
      });
    } catch {
      // Even if standard Gemini quota is also exhausted, return useful pre-filled free archive links!
      const links = buildPublicArchiveSearchLinks(
        targetPerson?.displayName || input.customQuery?.trim() || '',
        targetPerson?.birthDate?.slice(0, 4) || null,
        targetPerson?.birthPlace || null,
      );
      return {
        mode: 'unavailable',
        target_label: targetLabel,
        goal,
        summary: `Gemini API quota is currently exhausted (429 RESOURCE_EXHAUSTED). Use the pre-filled free public genealogy search links below for ${targetLabel} right away, or enable billing / wait for quota reset on your Gemini API key.`,
        notice,
        discoveries: [],
        conflicts: [],
        negatives: [],
        next_angles: [
          'Check the pre-filled FamilySearch, Chronicling America, Internet Archive, and Find a Grave links below.',
          'Try alternate surname spellings and check siblings/spouses (cluster research).',
          'Email the local public library genealogy desk for obituary scans and city directory lookups.',
        ],
        grounded_urls: links,
        queued_count: 0,
        living_privacy_guard: livingPrivacyGuard,
      };
    }
  }

  const rawText = res?.text || '';
  const parsed = extractJsonBlock(rawText);

  // Extract verified URLs directly from Gemini's grounding metadata, or provide pre-filled archive links in fallback mode
  const groundedUrls: Array<{ title: string; uri: string }> = [];
  const meta = (res as { candidates?: Array<{ groundingMetadata?: { groundingChunks?: Array<{ web?: { uri?: string; title?: string } }> } }> } | null)
    ?.candidates?.[0]?.groundingMetadata;
  for (const chunk of meta?.groundingChunks || []) {
    if (chunk.web?.uri && !groundedUrls.some((u) => u.uri === chunk.web!.uri)) {
      groundedUrls.push({ title: chunk.web.title || chunk.web.uri, uri: chunk.web.uri });
    }
  }
  if (groundedUrls.length === 0) {
    groundedUrls.push(
      ...buildPublicArchiveSearchLinks(
        targetPerson?.displayName || input.customQuery?.trim() || '',
        targetPerson?.birthDate?.slice(0, 4) || null,
        targetPerson?.birthPlace || null,
      ),
    );
  }

  const rawDiscoveries = Array.isArray(parsed?.discoveries) ? parsed!.discoveries : [];
  const discoveries: DiscoveryFinding[] = [];
  let queuedCount = 0;

  for (const d of rawDiscoveries.slice(0, 6)) {
    if (!d || typeof d !== 'object') continue;
    const item = d as Record<string, unknown>;
    const title = String(item.title || 'Research Lead').slice(0, 140);
    const summary = String(item.summary || '').slice(0, 1200);
    if (!summary) continue;

    const pt = String(item.proposed_type || 'new-fact');
    const proposedType: 'new-person' | 'new-fact' | 'correction' | 'story' =
      pt === 'new-person' || pt === 'correction' || pt === 'story' ? pt : 'new-fact';

    const finding: DiscoveryFinding = {
      title,
      proposed_type: proposedType,
      summary,
      evidence_tier: 'open-lead',
      source_name: String(item.source_name || 'Public genealogy source').slice(0, 140),
      source_url: typeof item.source_url === 'string' && /^https?:\/\//i.test(item.source_url)
        ? item.source_url
        : undefined,
      why_interesting: String(item.why_interesting || 'Enriches family history context.').slice(0, 400),
    };

    if (queueProposals) {
      const subType: SubmissionType = proposedType;
      const [sub] = await ctx.db
        .insert(submissions)
        .values({
          submitterId: adminUser.id,
          type: subType,
          targetType: targetPerson ? 'person' : null,
          targetId: targetPerson ? targetPerson.id : null,
          payloadJson: {
            title: finding.title,
            summary: finding.summary,
            source_name: finding.source_name,
            source_url: finding.source_url ?? null,
            evidence_tier: finding.evidence_tier,
            why_interesting: finding.why_interesting,
            origin: 'research-agent-discovery',
          },
          noteMd: `Discovered by Research Agent (${GOAL_LABELS[goal]}). Source: ${finding.source_name}${finding.source_url ? ` (${finding.source_url})` : ''}.`,
          status: 'validated',
        })
        .returning();

      const [report] = await ctx.db
        .insert(validationReports)
        .values({
          submissionId: sub.id,
          agentId: 'ecosystem-research-agent',
          verdict: 'inconclusive',
          findings: [
            {
              claim_text: finding.title,
              result: 'supports',
              evidence_summary: `${finding.summary} (Graded open-lead until original record image is verified.)`,
              source_urls: finding.source_url ? [finding.source_url] : undefined,
              recommended_tier: 'open-lead',
            },
          ],
          duplicates: [],
          recommendedAction: 'approve-with-edits',
          recommendationNoteMd: `Auto-queued by Research Agent. **Why interesting:** ${finding.why_interesting}`,
        })
        .returning();

      await ctx.db
        .update(submissions)
        .set({ validationReportId: report.id })
        .where(eq(submissions.id, sub.id));

      finding.queued_submission_id = sub.id;
      queuedCount += 1;
    }

    discoveries.push(finding);
  }

  const conflicts = Array.isArray(parsed?.conflicts)
    ? (parsed!.conflicts as Array<Record<string, unknown>>)
        .map((c) => ({
          topic: String(c?.topic || 'Conflict'),
          details: String(c?.details || ''),
          decider_record: String(c?.decider_record || 'Primary original record'),
        }))
        .filter((c) => c.details)
    : [];

  const negatives = Array.isArray(parsed?.negatives)
    ? (parsed!.negatives as Array<Record<string, unknown>>)
        .map((n) => ({
          source_checked: String(n?.source_checked || 'Public search'),
          details: String(n?.details || ''),
        }))
        .filter((n) => n.details)
    : [];

  const nextAngles = Array.isArray(parsed?.next_angles)
    ? parsed!.next_angles.map((s) => String(s)).filter(Boolean).slice(0, 8)
    : [];

  const memoSummary =
    typeof parsed?.summary === 'string' && parsed.summary.trim()
      ? parsed.summary.trim()
      : rawText.slice(0, 600) || 'Research pass completed.';

  await writeAuditEvent(ctx.db, {
    actorType: 'agent',
    actorId: 'agent:ecosystem-research-agent',
    action: 'research.discover',
    entityType: targetPerson ? 'person' : 'archive',
    entityId: targetPerson?.id || 'custom-query',
    detail: {
      goal,
      target_label: targetLabel,
      discoveries_count: discoveries.length,
      queued_count: queuedCount,
      grounded_url_count: groundedUrls.length,
    },
  });

  return {
    mode,
    target_label: targetLabel,
    goal,
    summary: memoSummary,
    notice,
    discoveries,
    conflicts,
    negatives,
    next_angles: nextAngles,
    grounded_urls: groundedUrls,
    queued_count: queuedCount,
    living_privacy_guard: livingPrivacyGuard,
  };
}
