import { z } from 'zod';
import {
  sideValues,
  datePrecisionValues,
  personConfidenceValues,
  visibilityValues,
  branchClassValues,
  claimSubjectTypeValues,
  claimTierValues,
  claimStatusValues,
  placeKindValues,
  loreVerdictValues,
  mediaKindValues,
  objectMediaTypeValues,
  objectMediaRoleValues,
  sourceTypeValues,
  questionStatusValues,
  userRoleValues,
  submissionTypeValues,
  validationVerdictValues,
  recommendedActionValues,
} from './enums.js';

export const slugSchema = z
  .string()
  .min(1)
  .max(160)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'Must be lowercase kebab-case slug');

const optStr = z
  .string()
  .nullable()
  .optional()
  .transform((v) => v ?? '');

export const ingestSourceSchema = z.object({
  id: slugSchema,
  type: z.enum(sourceTypeValues),
  title: z.string().min(1),
  citation: z.string().min(1),
  url: z.string().url().nullable().optional(),
  supplied_by: z.string().min(1),
  supplied_at: z.string().nullable().optional(),
  media_id: slugSchema.nullable().optional(),
  notes_md: optStr,
});

export const ingestClaimSchema = z.object({
  id: z.string().uuid().optional(),
  subject_type: z.enum(claimSubjectTypeValues),
  subject_id: slugSchema,
  field: z.string().min(1),
  value_json: z.record(z.unknown()),
  tier: z.enum(claimTierValues),
  is_inference: z.boolean().default(false),
  source_id: slugSchema,
  visibility: z.enum(visibilityValues).default('family'),
  status: z.enum(claimStatusValues).default('live'),
  supersedes_id: z.string().uuid().nullable().optional(),
  created_by: z.string().default('agent:claude'),
});

export const ingestPersonSchema = z.object({
  id: slugSchema,
  side: z.enum(sideValues),
  branch: z.string().min(1),
  display_name: z.string().min(1),
  maiden_name: z.string().nullable().optional(),
  birth_date: z.string().nullable().optional(),
  birth_date_precision: z.enum(datePrecisionValues).default('unknown'),
  birth_place: z.string().nullable().optional(),
  death_date: z.string().nullable().optional(),
  death_date_precision: z.enum(datePrecisionValues).default('unknown'),
  death_place: z.string().nullable().optional(),
  living: z.boolean().default(false),
  confidence: z.enum(personConfidenceValues).default('unknown'),
  bio_md: z.string().default(''),
  child_of_union_id: slugSchema.nullable().optional(),
  famous_relative: z.boolean().default(false),
  visibility: z.enum(visibilityValues).default('family'),
  sort_order: z.number().int().default(0),
  sources: z.array(slugSchema).default([]),
  claims: z.array(ingestClaimSchema.omit({ subject_type: true, subject_id: true })).default([]),
});

export const ingestUnionSchema = z.object({
  id: slugSchema,
  side: z.enum(sideValues),
  branch_class: z.enum(branchClassValues),
  partner_a_id: slugSchema.nullable().optional(),
  partner_b_id: slugSchema.nullable().optional(),
  unknown_label: z.string().nullable().optional(),
  marriage_line: optStr,
  note_md: optStr,
  children_text: optStr,
  direct_child_id: slugSchema.nullable().optional(),
  father_union_id: slugSchema.nullable().optional(),
  mother_union_id: slugSchema.nullable().optional(),
  famous_only: z.boolean().default(false),
  visibility: z.enum(visibilityValues).default('family'),
  sort_order: z.number().int().default(0),
  sources: z.array(slugSchema).default([]),
});

export const ingestStorySchema = z.object({
  id: slugSchema,
  side: z.enum(sideValues),
  branch_label: z.string().min(1),
  title: z.string().min(1),
  body_md: z.string().min(1),
  source_line: optStr,
  person_id: slugSchema.nullable().optional(),
  visibility: z.enum(visibilityValues).default('family'),
  sort_order: z.number().int().default(0),
  sources: z.array(slugSchema).default([]),
  media_links: z
    .array(
      z.object({
        media_id: slugSchema,
        role: z.enum(objectMediaRoleValues).default('evidence'),
        sort_order: z.number().int().default(0),
      }),
    )
    .default([]),
});

export const ingestPageSchema = z.object({
  slug: slugSchema,
  title: z.string().min(1),
  subtitle: z.string().nullable().optional(),
  sections: z.array(
    z.object({
      heading: z.string(),
      body_md: z.string(),
      sort_order: z.number().int(),
      kicker: z.string().optional(),
      media_id: slugSchema.optional(),
      person_ids: z.array(slugSchema).optional(),
    }),
  ),
  sources: z.array(slugSchema).default([]),
});

export const ingestJourneyStopSchema = z.object({
  id: z.string().uuid().optional(),
  sort_order: z.number().int().default(0),
  label: z.string().min(1),
  place_name: z.string().min(1),
  place_kind: z
    .enum(placeKindValues)
    .nullable()
    .optional()
    .transform((v) => v ?? 'trip'),
  lat: z.number().min(-90).max(90).nullable().optional(),
  lng: z.number().min(-180).max(180).nullable().optional(),
  located: z.boolean().default(false),
  dates_label: optStr,
  tier: z.enum(claimTierValues).default('open-lead'),
  note_md: optStr,
});

export const ingestJourneySchema = z.object({
  id: slugSchema,
  title: z.string().min(1),
  color_hex: z.string().default('#5b7d9e'),
  subject_person_ids: z.array(slugSchema).default([]),
  narrative_md: optStr,
  source_records: z.array(z.string()).default([]),
  visibility: z.enum(visibilityValues).default('family'),
  sort_order: z.number().int().default(0),
  stops: z.array(ingestJourneyStopSchema).default([]),
  sources: z.array(slugSchema).default([]),
});

export const ingestLoreVersionSchema = z.object({
  id: z.string().uuid().optional(),
  sort_order: z.number().int().default(0),
  label: z.string().min(1),
  claim_md: z.string().min(1),
  verdict: z.enum(loreVerdictValues),
  verdict_note_md: optStr,
  evidence_for_md: optStr,
  evidence_against_md: optStr,
  sources: z.array(slugSchema).default([]),
});

export const ingestLoreSchema = z.object({
  id: slugSchema,
  title: z.string().min(1),
  teller: z.string().nullable().optional(),
  framing_md: z.string().min(1),
  related_person_ids: z.array(slugSchema).default([]),
  visibility: z.enum(visibilityValues).default('family'),
  sort_order: z.number().int().default(0),
  versions: z.array(ingestLoreVersionSchema).min(1),
  sources: z.array(slugSchema).default([]),
});

export const ingestQuestionSchema = z.object({
  id: slugSchema,
  ask_to: z.string().min(1),
  ask_to_context: z.string().nullable().optional(),
  ask_to_person_id: slugSchema.nullable().optional(),
  topic: z.string().min(1),
  question_md: z.string().min(1),
  status: z.enum(questionStatusValues).default('open'),
  answer_md: z.string().nullable().optional(),
  answered_by: z.string().nullable().optional(),
  answered_at: z.string().nullable().optional(),
  answer_source_id: slugSchema.nullable().optional(),
  sort_order: z.number().int().default(0),
  sources: z.array(slugSchema).default([]),
});

const mediaLinkSchema = z.object({
  object_type: z.enum(objectMediaTypeValues),
  object_id: slugSchema,
  role: z.enum(objectMediaRoleValues).default('gallery'),
  sort_order: z.number().int().default(0),
});

export const ingestMediaMetadataSchema = z.object({
  id: slugSchema,
  kind: z.enum(mediaKindValues).default('image'),
  sha256: z
    .string()
    .regex(/^[a-f0-9]{64}$/i)
    .nullable()
    .optional(),
  mime_type: z.string().default('image/jpeg'),
  byte_size: z.number().int().min(0).default(0),
  caption_md: optStr,
  transcription_md: z.string().nullable().optional(),
  credit: optStr,
  rehostable: z.boolean().default(true),
  visibility: z.enum(visibilityValues).default('family'),
  sources: z.array(slugSchema).default([]),
  links: z.array(mediaLinkSchema).default([]),
  object_links: z.array(mediaLinkSchema).default([]),
});

export const bulkIngestBundleSchema = z.object({
  bundle_id: z.string().min(1),
  dry_run: z.boolean().default(false),
  adjudicated_r3_ids: z.array(z.string()).default([]),
  sources: z.array(ingestSourceSchema).default([]),
  object_sources: z
    .array(
      z.object({
        object_type: z.string(),
        object_id: z.string(),
        source_id: slugSchema,
      }),
    )
    .default([]),
  people: z.array(ingestPersonSchema).default([]),
  unions: z.array(ingestUnionSchema).default([]),
  claims: z.array(ingestClaimSchema).default([]),
  stories: z.array(ingestStorySchema).default([]),
  journeys: z.array(ingestJourneySchema).default([]),
  lore: z.array(ingestLoreSchema).default([]),
  pages: z.array(ingestPageSchema).default([]),
  questions: z.array(ingestQuestionSchema).default([]),
  media: z.array(ingestMediaMetadataSchema).default([]),
});

// Submissions (§7.3.2)
export const createSubmissionSchema = z.object({
  type: z.enum(submissionTypeValues),
  target_type: z.string().nullable().optional(),
  target_id: z.string().nullable().optional(),
  question_id: slugSchema.nullable().optional(),
  payload_json: z.record(z.unknown()),
  note_md: z.string().default(''),
  media_ids: z.array(slugSchema).default([]),
});

export const amendSubmissionSchema = z.object({
  payload_json: z.record(z.unknown()),
  note_md: z.string().optional(),
  media_ids: z.array(slugSchema).optional(),
});

// Validation report (§7.4)
export const createValidationReportSchema = z.object({
  agent_id: z.string().default('claude'),
  verdict: z.enum(validationVerdictValues),
  findings: z.array(
    z.object({
      claim_text: z.string().min(1),
      result: z.enum(['supports', 'contradicts', 'inconclusive']),
      evidence_summary: z.string().min(1),
      source_urls: z.array(z.string()).optional(),
      citations: z.array(z.string()).optional(),
      recommended_tier: z.enum(claimTierValues).optional(),
    }),
  ),
  duplicates: z
    .array(
      z.object({
        entity_type: z.string(),
        entity_id: z.string(),
        reason: z.string(),
      }),
    )
    .default([]),
  recommended_action: z.enum(recommendedActionValues),
  recommendation_note_md: z.string().default(''),
});

// Admin endpoints (§7.5)
export const createInviteSchema = z.object({
  email: z.string().email(),
  role: z.enum(userRoleValues).default('contributor'),
});

export const adminApproveSchema = z.object({
  note: z.string().optional(),
  edits: z.record(z.unknown()).optional(),
});

export const adminRejectSchema = z.object({
  note: z.string().min(1, 'A decision note is required when rejecting.'),
});

export const adminRequestInfoSchema = z.object({
  note: z.string().min(1, 'A question/note is required when requesting info.'),
});

// GenAI Ask endpoint
export const askRequestSchema = z.object({
  question: z.string().min(2).max(2000),
  famous: z.boolean().default(false),
  history: z
    .array(
      z.object({
        role: z.enum(['user', 'assistant']),
        content: z.string().max(4000),
      }),
    )
    .max(10)
    .default([]),
});
