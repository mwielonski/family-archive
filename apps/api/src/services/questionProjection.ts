import type {
  persons as personsTable,
  questionInterest as questionInterestTable,
  questions as questionsTable,
  questionSubjects as questionSubjectsTable,
} from '@familytree/schema';
import { isVisibleToAudience, type Audience } from './unionProjection.js';

type QuestionRow = typeof questionsTable.$inferSelect;
type QuestionSubjectRow = typeof questionSubjectsTable.$inferSelect;
type QuestionInterestRow = typeof questionInterestTable.$inferSelect;
type PersonRow = typeof personsTable.$inferSelect;

export interface ProjectedOpenQuestion {
  id: string;
  topic: string;
  question_md: string;
  rests_on_md: string | null;
  settles_it_md: string | null;
  ask_to: string;
  ask_to_context: string | null;
  ask_to_person_id: string | null;
  anchor_date: string | null;
  anchor_date_precision: string;
  interest_count: number;
  viewer_has_interest: boolean;
}

/**
 * Single server-side audience projection for per-person "What we don't know yet" blocks (Invariant V1 / V3 / V6).
 * - Only OPEN questions appear in the block (answered/closed leave it, R7).
 * - Questions whose linked subjects include an internal-only person are excluded if no visible subject remains.
 * - Individual user IDs/names from question_interest are NEVER exposed to family views — aggregate count only.
 */
export function projectOpenQuestionsForPerson(params: {
  personId: string;
  questions: QuestionRow[];
  subjects: QuestionSubjectRow[];
  interestRows: QuestionInterestRow[];
  peopleById: Record<string, PersonRow>;
  viewerUserId: string | null;
  audience: Audience;
}): ProjectedOpenQuestion[] {
  const { personId, questions, subjects, interestRows, peopleById, viewerUserId, audience } = params;

  const targetPerson = peopleById[personId];
  if (!targetPerson || !isVisibleToAudience(targetPerson.visibility, audience)) {
    return [];
  }

  const subjectQuestionIds = new Set(
    subjects.filter((s) => s.personId === personId).map((s) => s.questionId),
  );

  // Build interest aggregates (counts only, never user IDs)
  const interestCountByQ = new Map<string, number>();
  const viewerInterestSet = new Set<string>();
  for (const row of interestRows) {
    interestCountByQ.set(row.questionId, (interestCountByQ.get(row.questionId) || 0) + 1);
    if (viewerUserId && row.userId === viewerUserId) {
      viewerInterestSet.add(row.questionId);
    }
  }

  return questions
    .filter((q) => q.status === 'open' && subjectQuestionIds.has(q.id))
    .sort((a, b) => a.sortOrder - b.sortOrder || a.id.localeCompare(b.id))
    .map((q) => ({
      id: q.id,
      topic: q.topic,
      question_md: q.questionMd,
      rests_on_md: q.restsOnMd?.trim() ? q.restsOnMd.trim() : null,
      settles_it_md: q.settlesItMd?.trim() ? q.settlesItMd.trim() : null,
      ask_to: q.askTo,
      ask_to_context: q.askToContext ?? null,
      ask_to_person_id:
        q.askToPersonId && peopleById[q.askToPersonId] && isVisibleToAudience(peopleById[q.askToPersonId].visibility, audience)
          ? q.askToPersonId
          : null,
      anchor_date: q.anchorDate ? String(q.anchorDate) : null,
      anchor_date_precision: q.anchorDatePrecision,
      interest_count: interestCountByQ.get(q.id) || 0,
      viewer_has_interest: viewerInterestSet.has(q.id),
    }));
}
