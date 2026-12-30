import {
  pgTable,
  text,
  boolean,
  integer,
  timestamp,
  date,
  uuid,
  jsonb,
  numeric,
  char,
  bigserial,
  primaryKey,
  index,
  customType,
  type AnyPgColumn,
} from 'drizzle-orm/pg-core';
import {
  sideEnum,
  datePrecisionEnum,
  personConfidenceEnum,
  visibilityEnum,
  branchClassEnum,
  unionTypeEnum,
  childRelationshipEnum,
  claimSubjectTypeEnum,
  claimTierEnum,
  claimStatusEnum,
  placeKindEnum,
  placeTypeEnum,
  placeLinkObjectTypeEnum,
  placeLinkKindEnum,
  eraNoteScopeEnum,
  loreVerdictEnum,
  mediaKindEnum,
  mediaStatusEnum,
  documentTypeEnum,
  documentPersonRoleEnum,
  objectMediaTypeEnum,
  objectMediaRoleEnum,
  sourceTypeEnum,
  questionStatusEnum,
  userRoleEnum,
  userStatusEnum,
  inviteStatusEnum,
  submissionTypeEnum,
  submissionStatusEnum,
  validationVerdictEnum,
  recommendedActionEnum,
  auditActorTypeEnum,
  searchEntityTypeEnum,
} from './enums.js';

// Custom pgvector(768) column type for Drizzle ORM
export const vector768 = customType<{ data: number[]; driverData: string }>({
  dataType() {
    return 'vector(768)';
  },
  toDriver(value: number[]): string {
    return `[${value.join(',')}]`;
  },
  fromDriver(value: string): number[] {
    return value
      .replace(/^\[|\]$/g, '')
      .split(',')
      .filter(Boolean)
      .map(Number);
  },
});

// 6.1 persons
export const persons = pgTable(
  'persons',
  {
    id: text('id').primaryKey(),
    side: sideEnum('side').notNull(),
    branch: text('branch').notNull(),
    displayName: text('display_name').notNull(),
    maidenName: text('maiden_name'),
    birthDate: date('birth_date'),
    birthDatePrecision: datePrecisionEnum('birth_date_precision').notNull().default('unknown'),
    birthPlace: text('birth_place'),
    deathDate: date('death_date'),
    deathDatePrecision: datePrecisionEnum('death_date_precision').notNull().default('unknown'),
    deathPlace: text('death_place'),
    living: boolean('living').notNull().default(false),
    confidence: personConfidenceEnum('confidence').notNull().default('unknown'),
    bioMd: text('bio_md').notNull().default(''),
    childOfUnionId: text('child_of_union_id'),
    famousRelative: boolean('famous_relative').notNull().default(false),
    visibility: visibilityEnum('visibility').notNull().default('family'),
    sortOrder: integer('sort_order').notNull().default(0),
    lockedFields: jsonb('locked_fields').$type<string[]>().notNull().default([]),
    versionHash: char('version_hash', { length: 64 }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('persons_side_branch_idx').on(t.side, t.branch), index('persons_visibility_idx').on(t.visibility)],
);

// 6.2 unions
export const unions = pgTable(
  'unions',
  {
    id: text('id').primaryKey(),
    side: sideEnum('side').notNull(),
    branchClass: branchClassEnum('branch_class').notNull(),
    unionType: unionTypeEnum('union_type').notNull().default('unknown'),
    partnerAId: text('partner_a_id').references(() => persons.id, { onDelete: 'set null' }),
    partnerBId: text('partner_b_id').references(() => persons.id, { onDelete: 'set null' }),
    unknownLabel: text('unknown_label'),
    marriageLine: text('marriage_line').notNull().default(''),
    noteMd: text('note_md').notNull().default(''),
    childrenText: text('children_text').notNull().default(''),
    directChildId: text('direct_child_id').references(() => persons.id, { onDelete: 'set null' }),
    fatherUnionId: text('father_union_id').references((): AnyPgColumn => unions.id, { onDelete: 'set null' }),
    motherUnionId: text('mother_union_id').references((): AnyPgColumn => unions.id, { onDelete: 'set null' }),
    layoutOrder: integer('layout_order').notNull().default(0),
    sequenceHint: integer('sequence_hint'),
    famousOnly: boolean('famous_only').notNull().default(false),
    visibility: visibilityEnum('visibility').notNull().default('family'),
    sortOrder: integer('sort_order').notNull().default(0),
    versionHash: char('version_hash', { length: 64 }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('unions_side_idx').on(t.side)],
);

// 6.8 media_assets (defined before sources so sources.media_id can FK to it)
export const mediaAssets = pgTable(
  'media_assets',
  {
    id: text('id').primaryKey(),
    kind: mediaKindEnum('kind').notNull().default('image'),
    status: mediaStatusEnum('status').notNull().default('live'),
    gcsPath: text('gcs_path'),
    derivedPath: text('derived_path'),
    sha256: char('sha256', { length: 64 }),
    mimeType: text('mime_type').notNull().default('application/octet-stream'),
    byteSize: integer('byte_size').notNull().default(0),
    captionMd: text('caption_md').notNull().default(''),
    transcriptionMd: text('transcription_md'),
    extractedTextMd: text('extracted_text_md'),
    credit: text('credit').notNull().default(''),
    rehostable: boolean('rehostable').notNull().default(true),
    visibility: visibilityEnum('visibility').notNull().default('family'),
    uploadedBy: text('uploaded_by').notNull().default('agent:claude'),
    // Spec 1.2-views §4.2: Archive document metadata (nullable / additive)
    inArchive: boolean('in_archive').notNull().default(false),
    documentTitle: text('document_title'),
    documentType: documentTypeEnum('document_type'),
    documentDate: date('document_date'),
    documentDatePrecision: datePrecisionEnum('document_date_precision').notNull().default('unknown'),
    documentDateTier: claimTierEnum('document_date_tier'),
    documentDateIsInference: boolean('document_date_is_inference').notNull().default(false),
    originalLanguage: text('original_language'),
    translationMd: text('translation_md'),
    transcriptionSourceId: text('transcription_source_id'),
    translationSourceId: text('translation_source_id'),
    versionHash: char('version_hash', { length: 64 }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('media_sha256_idx').on(t.sha256), index('media_status_idx').on(t.status)],
);

// 6.9 sources
export const sources = pgTable('sources', {
  id: text('id').primaryKey(),
  type: sourceTypeEnum('type').notNull(),
  title: text('title').notNull(),
  citation: text('citation').notNull(),
  url: text('url'),
  suppliedBy: text('supplied_by').notNull(),
  suppliedAt: date('supplied_at'),
  mediaId: text('media_id').references(() => mediaAssets.id, { onDelete: 'set null' }),
  notesMd: text('notes_md').notNull().default(''),
  visibility: visibilityEnum('visibility').notNull().default('family'),
  familyCitation: text('family_citation'),
  versionHash: char('version_hash', { length: 64 }).notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

// 6.9 object_sources (many-to-many provenance, R2)
export const objectSources = pgTable(
  'object_sources',
  {
    objectType: text('object_type').notNull(),
    objectId: text('object_id').notNull(),
    sourceId: text('source_id')
      .notNull()
      .references(() => sources.id, { onDelete: 'cascade' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.objectType, t.objectId, t.sourceId] })],
);

// 6.3 claims — atomic fact entity
export const claims = pgTable(
  'claims',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    claimKey: text('claim_key').unique(),
    subjectType: claimSubjectTypeEnum('subject_type').notNull(),
    subjectId: text('subject_id').notNull(),
    field: text('field').notNull(),
    valueJson: jsonb('value_json').$type<Record<string, unknown>>().notNull(),
    tier: claimTierEnum('tier').notNull(),
    isInference: boolean('is_inference').notNull().default(false),
    sourceId: text('source_id')
      .notNull()
      .references(() => sources.id, { onDelete: 'restrict' }),
    visibility: visibilityEnum('visibility').notNull().default('family'),
    status: claimStatusEnum('status').notNull().default('live'),
    version: integer('version').notNull().default(1),
    visibilityChangedAt: timestamp('visibility_changed_at', { withTimezone: true }),
    visibilityChangedBy: text('visibility_changed_by'),
    supersedesId: uuid('supersedes_id').references((): AnyPgColumn => claims.id, { onDelete: 'set null' }),
    createdBy: text('created_by').notNull().default('agent:claude'),
    versionHash: char('version_hash', { length: 64 }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('claims_subject_idx').on(t.subjectType, t.subjectId, t.status),
    index('claims_visibility_idx').on(t.visibility),
  ],
);

// 6.4 stories
export const stories = pgTable(
  'stories',
  {
    id: text('id').primaryKey(),
    side: sideEnum('side').notNull(),
    branchLabel: text('branch_label').notNull(),
    title: text('title').notNull(),
    bodyMd: text('body_md').notNull(),
    sourceLine: text('source_line').notNull().default(''),
    personId: text('person_id').references(() => persons.id, { onDelete: 'set null' }),
    visibility: visibilityEnum('visibility').notNull().default('family'),
    sortOrder: integer('sort_order').notNull().default(0),
    versionHash: char('version_hash', { length: 64 }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('stories_side_idx').on(t.side), index('stories_person_idx').on(t.personId)],
);

// 6.5 pages — long-form sections
export interface PageSection {
  heading: string;
  body_md: string;
  sort_order: number;
  kicker?: string;
  media_id?: string;
  person_ids?: string[];
}

export const pages = pgTable('pages', {
  slug: text('slug').primaryKey(),
  title: text('title').notNull(),
  subtitle: text('subtitle'),
  sections: jsonb('sections').$type<PageSection[]>().notNull().default([]),
  versionHash: char('version_hash', { length: 64 }).notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

// 6.6 journeys & journey_stops
export const journeys = pgTable('journeys', {
  id: text('id').primaryKey(),
  title: text('title').notNull(),
  colorHex: text('color_hex').notNull().default('#5b7d9e'),
  subjectPersonIds: text('subject_person_ids').array().notNull().default([]),
  narrativeMd: text('narrative_md').notNull().default(''),
  sourceRecords: text('source_records').array().notNull().default([]),
  visibility: visibilityEnum('visibility').notNull().default('family'),
  sortOrder: integer('sort_order').notNull().default(0),
  versionHash: char('version_hash', { length: 64 }).notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const journeyStops = pgTable(
  'journey_stops',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    journeyId: text('journey_id')
      .notNull()
      .references(() => journeys.id, { onDelete: 'cascade' }),
    sortOrder: integer('sort_order').notNull().default(0),
    label: text('label').notNull(),
    placeName: text('place_name').notNull(),
    placeKind: placeKindEnum('place_kind').notNull().default('home'),
    lat: numeric('lat', { precision: 9, scale: 6 }),
    lng: numeric('lng', { precision: 9, scale: 6 }),
    located: boolean('located').notNull().default(false),
    datesLabel: text('dates_label').notNull().default(''),
    tier: claimTierEnum('tier').notNull().default('open-lead'),
    noteMd: text('note_md').notNull().default(''),
    placeId: text('place_id'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('journey_stops_journey_idx').on(t.journeyId, t.sortOrder)],
);

// 6.7 lore_items & lore_versions
export const loreItems = pgTable('lore_items', {
  id: text('id').primaryKey(),
  title: text('title').notNull(),
  teller: text('teller'),
  framingMd: text('framing_md').notNull(),
  relatedPersonIds: text('related_person_ids').array().notNull().default([]),
  visibility: visibilityEnum('visibility').notNull().default('family'),
  sortOrder: integer('sort_order').notNull().default(0),
  versionHash: char('version_hash', { length: 64 }).notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const loreVersions = pgTable(
  'lore_versions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    loreItemId: text('lore_item_id')
      .notNull()
      .references(() => loreItems.id, { onDelete: 'cascade' }),
    sortOrder: integer('sort_order').notNull().default(0),
    label: text('label').notNull(),
    claimMd: text('claim_md').notNull(),
    verdict: loreVerdictEnum('verdict').notNull(),
    verdictNoteMd: text('verdict_note_md').notNull().default(''),
    evidenceForMd: text('evidence_for_md').notNull().default(''),
    evidenceAgainstMd: text('evidence_against_md').notNull().default(''),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('lore_versions_item_idx').on(t.loreItemId, t.sortOrder)],
);

// 6.8 object_media
export const objectMedia = pgTable(
  'object_media',
  {
    objectType: objectMediaTypeEnum('object_type').notNull(),
    objectId: text('object_id').notNull(),
    mediaId: text('media_id')
      .notNull()
      .references(() => mediaAssets.id, { onDelete: 'cascade' }),
    role: objectMediaRoleEnum('role').notNull().default('gallery'),
    sortOrder: integer('sort_order').notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.objectType, t.objectId, t.mediaId, t.role] })],
);

// Spec 1.2-views §4.2: document_people links
export const documentPeople = pgTable(
  'document_people',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    mediaId: text('media_id')
      .notNull()
      .references(() => mediaAssets.id, { onDelete: 'cascade' }),
    personId: text('person_id')
      .notNull()
      .references(() => persons.id, { onDelete: 'cascade' }),
    role: documentPersonRoleEnum('role').notNull().default('subject'),
    tier: claimTierEnum('tier').notNull().default('family-confirmed'),
    isInference: boolean('is_inference').notNull().default(false),
    sourceId: text('source_id')
      .notNull()
      .references(() => sources.id, { onDelete: 'restrict' }),
    visibility: visibilityEnum('visibility').notNull().default('family'),
    sortOrder: integer('sort_order').notNull().default(0),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('document_people_media_idx').on(t.mediaId, t.sortOrder),
    index('document_people_person_idx').on(t.personId, t.sortOrder),
  ],
);

// 6.10 questions (R7 user-owned once answered)
export const questions = pgTable('questions', {
  id: text('id').primaryKey(),
  askTo: text('ask_to').notNull(),
  askToContext: text('ask_to_context'),
  askToPersonId: text('ask_to_person_id').references(() => persons.id, { onDelete: 'set null' }),
  topic: text('topic').notNull(),
  questionMd: text('question_md').notNull(),
  // Spec 1.2-views §5.2: evidence summary, settling criterion, timeline anchor
  restsOnMd: text('rests_on_md'),
  settlesItMd: text('settles_it_md'),
  anchorDate: date('anchor_date'),
  anchorDatePrecision: datePrecisionEnum('anchor_date_precision').notNull().default('unknown'),
  status: questionStatusEnum('status').notNull().default('open'),
  answerMd: text('answer_md'),
  answeredBy: text('answered_by'),
  answeredAt: timestamp('answered_at', { withTimezone: true }),
  answerSourceId: text('answer_source_id').references(() => sources.id, { onDelete: 'set null' }),
  sortOrder: integer('sort_order').notNull().default(0),
  versionHash: char('version_hash', { length: 64 }).notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

// Spec 1.2-views §5.2: question_subjects (who a question is ABOUT)
export const questionSubjects = pgTable(
  'question_subjects',
  {
    questionId: text('question_id')
      .notNull()
      .references(() => questions.id, { onDelete: 'cascade' }),
    personId: text('person_id')
      .notNull()
      .references(() => persons.id, { onDelete: 'cascade' }),
    sortOrder: integer('sort_order').notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.questionId, t.personId] })],
);

// Spec 1.2-views §5.2: question_interest (engagement data, NOT content; survives re-ingest)
export const questionInterest = pgTable(
  'question_interest',
  {
    questionId: text('question_id')
      .notNull()
      .references(() => questions.id, { onDelete: 'cascade' }),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.questionId, t.userId] })],
);

// 6.11 users, invites, submissions, validation_reports
export const users = pgTable('users', {
  id: text('id').primaryKey(), // Identity Platform UID (or dev UID)
  email: text('email').notNull().unique(),
  displayName: text('display_name').notNull(),
  role: userRoleEnum('role').notNull().default('contributor'),
  status: userStatusEnum('status').notNull().default('active'),
  betaFeatures: boolean('beta_features').notNull().default(false),
  personId: text('person_id').references(() => persons.id, { onDelete: 'set null' }),
  invitedBy: text('invited_by').references((): AnyPgColumn => users.id, { onDelete: 'set null' }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  lastSeenAt: timestamp('last_seen_at', { withTimezone: true }),
});

export const invites = pgTable(
  'invites',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    email: text('email').notNull(),
    role: userRoleEnum('role').notNull().default('contributor'),
    tokenHash: char('token_hash', { length: 64 }).notNull().unique(),
    status: inviteStatusEnum('status').notNull().default('pending'),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    createdBy: text('created_by')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    consumedBy: text('consumed_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('invites_email_status_idx').on(t.email, t.status)],
);

export const submissions = pgTable(
  'submissions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    submitterId: text('submitter_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    type: submissionTypeEnum('type').notNull(),
    targetType: text('target_type'),
    targetId: text('target_id'),
    questionId: text('question_id').references(() => questions.id, { onDelete: 'set null' }),
    payloadJson: jsonb('payload_json').$type<Record<string, unknown>>().notNull(),
    payloadVersion: integer('payload_version').notNull().default(1),
    noteMd: text('note_md').notNull().default(''),
    mediaIds: text('media_ids').array().notNull().default([]),
    status: submissionStatusEnum('status').notNull().default('pending-validation'),
    validationReportId: uuid('validation_report_id'),
    proposedApplicationJson: jsonb('proposed_application_json').$type<Record<string, unknown> | null>(),
    agentNotesJson: jsonb('agent_notes_json')
      .$type<Array<{ at: string; agent_id: string; note_md: string }>>()
      .notNull()
      .default([]),
    decidedBy: text('decided_by').references(() => users.id, { onDelete: 'set null' }),
    decidedAt: timestamp('decided_at', { withTimezone: true }),
    decisionNote: text('decision_note'),
    appliedRefs: jsonb('applied_refs').$type<Record<string, unknown> | null>(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('submissions_status_idx').on(t.status, t.createdAt),
    index('submissions_submitter_idx').on(t.submitterId, t.createdAt),
  ],
);

export interface ValidationFinding {
  claim_text: string;
  result: 'supports' | 'contradicts' | 'inconclusive';
  evidence_summary: string;
  source_urls?: string[];
  citations?: string[];
  recommended_tier?: 'record-verified' | 'family-confirmed' | 'open-lead';
}

export const validationReports = pgTable(
  'validation_reports',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    submissionId: uuid('submission_id')
      .notNull()
      .references(() => submissions.id, { onDelete: 'cascade' }),
    agentId: text('agent_id').notNull().default('claude'),
    verdict: validationVerdictEnum('verdict').notNull(),
    findings: jsonb('findings').$type<ValidationFinding[]>().notNull().default([]),
    duplicates: jsonb('duplicates')
      .$type<Array<{ entity_type: string; entity_id: string; reason: string }>>()
      .notNull()
      .default([]),
    recommendedAction: recommendedActionEnum('recommended_action').notNull(),
    recommendationNoteMd: text('recommendation_note_md').notNull().default(''),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('validation_reports_submission_idx').on(t.submissionId, t.createdAt)],
);

// 6.12 audit_events — append-only
export const auditEvents = pgTable(
  'audit_events',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    at: timestamp('at', { withTimezone: true }).notNull().defaultNow(),
    actorType: auditActorTypeEnum('actor_type').notNull(),
    actorId: text('actor_id').notNull(),
    action: text('action').notNull(),
    entityType: text('entity_type').notNull(),
    entityId: text('entity_id').notNull(),
    beforeHash: char('before_hash', { length: 64 }),
    afterHash: char('after_hash', { length: 64 }),
    detail: jsonb('detail').$type<Record<string, unknown>>().notNull().default({}),
  },
  (t) => [
    index('audit_events_entity_idx').on(t.entityType, t.entityId, t.at),
    index('audit_events_at_idx').on(t.at),
  ],
);

// 11. search_documents — full-text projection (internal rows NEVER inserted, R5)
export const searchDocuments = pgTable(
  'search_documents',
  {
    entityType: searchEntityTypeEnum('entity_type').notNull(),
    entityId: text('entity_id').notNull(),
    title: text('title').notNull(),
    body: text('body').notNull(),
    side: sideEnum('side'),
    branch: text('branch'),
    tier: claimTierEnum('tier'),
    famousOnly: boolean('famous_only').notNull().default(false),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.entityType, t.entityId] })],
);

// GenAI RAG vector store — pgvector(768) (internal rows NEVER inserted, R5)
export const archiveEmbeddings = pgTable(
  'archive_embeddings',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    entityType: searchEntityTypeEnum('entity_type').notNull(),
    entityId: text('entity_id').notNull(),
    chunkIndex: integer('chunk_index').notNull().default(0),
    displayTitle: text('display_title').notNull(),
    chunkText: text('chunk_text').notNull(),
    contentHash: char('content_hash', { length: 64 }).notNull(),
    tier: claimTierEnum('tier'),
    sourceIds: text('source_ids').array().notNull().default([]),
    famousOnly: boolean('famous_only').notNull().default(false),
    embedding: vector768('embedding').notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('archive_embeddings_entity_idx').on(t.entityType, t.entityId),
    index('archive_embeddings_famous_idx').on(t.famousOnly),
  ],
);

// Geography & Normal-Life Atlas tables (Dec 2026 enhancement)
export interface DistanceTimeBar {
  label: string;
  duration: string;
  context: string;
  bar_pct: number;
}

export interface AgeParallel {
  age: number;
  who: string;
  what: string;
  tier: 'family-known' | 'context' | 'reconstruction';
}

export interface RetracingStop {
  id: string;
  base: string;
  nights: string;
  why: string;
  movement: string;
  evidence_tier: string;
  caveats: string;
  highlights: string[];
  place_ids: string[];
}

export const geoPlaces = pgTable(
  'geo_places',
  {
    id: text('id').primaryKey(),
    personOrLine: text('person_or_line').notNull(),
    familyLine: text('family_line').notNull(), // 'line-a-paternal' | 'line-a-maternal' | 'line-b-paternal' | 'line-b-maternal'
    regionPanel: text('region_panel').notNull(), // 'europe' | 'america'
    placeType: text('place_type').notNull(),
    displayRule: text('display_rule').notNull(), // 'pin' | 'hollow' | 'dotted' | 'wash' | 'side-list-only'
    historicalPlace: text('historical_place').notNull(),
    historicalPolity: text('historical_polity').notNull().default(''),
    modernPlace: text('modern_place').notNull().default(''),
    modernCountry: text('modern_country').notNull().default(''),
    lat: numeric('lat', { precision: 9, scale: 6 }),
    lng: numeric('lng', { precision: 9, scale: 6 }),
    evidenceTier: text('evidence_tier').notNull().default('open lead'),
    storyOrChapter: text('story_or_chapter').notNull().default(''),
    portRouteStatus: text('port_route_status').notNull().default(''),
    notes: text('notes').notNull().default(''),
    whatWouldProve: text('what_would_prove').notNull().default(''),
    source: text('source').notNull().default(''),
    relatedPersonIds: text('related_person_ids').array().notNull().default([]),
    cohortIds: text('cohort_ids').array().notNull().default([]),
    sortOrder: integer('sort_order').notNull().default(0),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('geo_places_panel_idx').on(t.regionPanel, t.sortOrder)],
);

export const geoRoutes = pgTable('geo_routes', {
  id: text('id').primaryKey(),
  label: text('label').notNull(),
  personOrLine: text('person_or_line').notNull(),
  familyLine: text('family_line').notNull(),
  fromPlaceId: text('from_place_id').references(() => geoPlaces.id, { onDelete: 'set null' }),
  toPlaceId: text('to_place_id').references(() => geoPlaces.id, { onDelete: 'set null' }),
  mode: text('mode').notNull().default('ship'),
  ship: text('ship').notNull().default(''),
  datesLabel: text('dates_label').notNull().default(''),
  durationLabel: text('duration_label').notNull().default(''),
  status: text('status').notNull().default('known'), // 'known' | 'likely' | 'candidate' | 'unknown'
  schematic: boolean('schematic').notNull().default(true),
  conflictNote: text('conflict_note').notNull().default(''),
  source: text('source').notNull().default(''),
  sortOrder: integer('sort_order').notNull().default(0),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const geoCohorts = pgTable('geo_cohorts', {
  id: text('id').primaryKey(),
  label: text('label').notNull(),
  anchorYears: text('anchor_years').notNull(),
  sortOrder: integer('sort_order').notNull().default(0),
  title: text('title').notNull(),
  summaryMd: text('summary_md').notNull(),
  vignetteTitle: text('vignette_title').notNull(),
  vignetteMd: text('vignette_md').notNull(),
  familyKnownMd: text('family_known_md').notNull().default(''),
  contextMd: text('context_md').notNull().default(''),
  reconstructionMd: text('reconstruction_md').notNull().default(''),
  verifyNextMd: text('verify_next_md').notNull().default(''),
  doNotClaimMd: text('do_not_claim_md').notNull().default(''),
  distanceTimeJson: jsonb('distance_time_json').$type<DistanceTimeBar[]>().notNull().default([]),
  ageParallelsJson: jsonb('age_parallels_json').$type<AgeParallel[]>().notNull().default([]),
  placeIds: text('place_ids').array().notNull().default([]),
  personIds: text('person_ids').array().notNull().default([]),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const geoDistances = pgTable('geo_distances', {
  id: text('id').primaryKey(),
  fromLabel: text('from_label').notNull(),
  toLabel: text('to_label').notNull(),
  km: numeric('km', { precision: 9, scale: 2 }).notNull(),
  miles: numeric('miles', { precision: 9, scale: 2 }).notNull(),
  category: text('category').notNull(), // 'europe-spread' | 'galicia-scale' | 'american-compression' | 'american-arc'
  meaning: text('meaning').notNull(),
  caveat: text('caveat').notNull().default(''),
  sortOrder: integer('sort_order').notNull().default(0),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const geoRetracingTrips = pgTable('geo_retracing_trips', {
  id: text('id').primaryKey(),
  title: text('title').notNull(),
  nightsLabel: text('nights_label').notNull(),
  summaryMd: text('summary_md').notNull(),
  stopsJson: jsonb('stops_json').$type<RetracingStop[]>().notNull().default([]),
  sortOrder: integer('sort_order').notNull().default(0),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

// Spec Revision 1.1-unions (§4.4, §4.6, §4.7): First-class union_children, layouts, overrides, flags
export const unionChildren = pgTable(
  'union_children',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    linkKey: text('link_key').notNull().unique(),
    unionId: text('union_id').references(() => unions.id, { onDelete: 'cascade' }),
    anchorPersonId: text('anchor_person_id').references(() => persons.id, { onDelete: 'cascade' }),
    childPersonId: text('child_person_id')
      .notNull()
      .references(() => persons.id, { onDelete: 'cascade' }),
    relationship: childRelationshipEnum('relationship').notNull().default('unknown'),
    tier: claimTierEnum('tier').notNull().default('family-confirmed'),
    isInference: boolean('is_inference').notNull().default(false),
    sourceId: text('source_id')
      .notNull()
      .references(() => sources.id, { onDelete: 'restrict' }),
    visibility: visibilityEnum('visibility').notNull().default('family'),
    status: claimStatusEnum('status').notNull().default('live'),
    sortOrder: integer('sort_order').notNull().default(0),
    noteMd: text('note_md'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('union_children_union_idx').on(t.unionId, t.sortOrder, t.childPersonId),
    index('union_children_child_idx').on(t.childPersonId),
    index('union_children_anchor_idx').on(t.anchorPersonId),
  ],
);

export const treeUnionLayouts = pgTable('tree_union_layouts', {
  id: uuid('id').primaryKey().defaultRandom(),
  treeSide: sideEnum('tree_side').notNull(),
  unionId: text('union_id')
    .notNull()
    .references(() => unions.id, { onDelete: 'cascade' }),
  role: text('role').notNull(), // 'direct' | 'attached' | 'collateral' | 'root'
  anchorPersonId: text('anchor_person_id').references(() => persons.id, { onDelete: 'set null' }),
  anchorUnionId: text('anchor_union_id').references(() => unions.id, { onDelete: 'set null' }),
  attachmentSide: text('attachment_side'), // 'left' | 'right'
  generation: integer('generation'),
  sortOrder: integer('sort_order').notNull().default(0),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const unionDisplayOverrides = pgTable('union_display_overrides', {
  id: uuid('id').primaryKey().defaultRandom(),
  unionId: text('union_id')
    .notNull()
    .references(() => unions.id, { onDelete: 'cascade' }),
  audience: visibilityEnum('audience').notNull(),
  lineText: text('line_text').notNull(),
  sourceId: text('source_id').references(() => sources.id, { onDelete: 'set null' }),
  approvedBy: text('approved_by').notNull(),
  approvedAt: timestamp('approved_at', { withTimezone: true }).notNull().defaultNow(),
});

export const reconciliationFlags = pgTable('reconciliation_flags', {
  id: uuid('id').primaryKey().defaultRandom(),
  flagKey: text('flag_key').notNull().unique(),
  entityType: text('entity_type').notNull(),
  entityId: text('entity_id').notNull(),
  code: text('code').notNull(),
  severity: text('severity').notNull().default('review'), // 'info' | 'review' | 'blocking'
  detailMd: text('detail_md').notNull(),
  status: text('status').notNull().default('open'), // 'open' | 'accepted' | 'resolved'
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  resolvedBy: text('resolved_by'),
  resolvedAt: timestamp('resolved_at', { withTimezone: true }),
});

// Application feature flags & runtime settings (Admin-controlled)
export const appSettings = pgTable('app_settings', {
  key: text('key').primaryKey(),
  value: text('value').notNull(),
  updatedBy: text('updated_by'),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

// Spec 1.2-views Release 2 (§7.2): Normalized places gazetteer & place_links
export const places = pgTable(
  'places',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    placeType: placeTypeEnum('place_type').notNull().default('other'),
    parentPlaceId: text('parent_place_id').references((): AnyPgColumn => places.id, { onDelete: 'set null' }),
    lat: numeric('lat', { precision: 9, scale: 6 }),
    lng: numeric('lng', { precision: 9, scale: 6 }),
    located: boolean('located').notNull().default(false),
    coordinateSourceId: text('coordinate_source_id').references(() => sources.id, { onDelete: 'set null' }),
    coordinateTier: claimTierEnum('coordinate_tier'),
    notesMd: text('notes_md').notNull().default(''),
    visibility: visibilityEnum('visibility').notNull().default('family'),
    sortOrder: integer('sort_order').notNull().default(0),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('places_parent_idx').on(t.parentPlaceId), index('places_visibility_idx').on(t.visibility)],
);

export const placeLinks = pgTable(
  'place_links',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    placeId: text('place_id')
      .notNull()
      .references(() => places.id, { onDelete: 'cascade' }),
    objectType: placeLinkObjectTypeEnum('object_type').notNull(),
    objectId: text('object_id').notNull(),
    linkKind: placeLinkKindEnum('link_kind').notNull().default('event'),
    tier: claimTierEnum('tier').notNull().default('family-confirmed'),
    isInference: boolean('is_inference').notNull().default(false),
    sourceId: text('source_id')
      .notNull()
      .references(() => sources.id, { onDelete: 'restrict' }),
    visibility: visibilityEnum('visibility').notNull().default('family'),
    sortOrder: integer('sort_order').notNull().default(0),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('place_links_place_idx').on(t.placeId, t.linkKind),
    index('place_links_object_idx').on(t.objectType, t.objectId),
  ],
);

// Spec 1.2-views Release 2 (§8.2): Sourced era-context notes for Timeline
export const eraNotes = pgTable(
  'era_notes',
  {
    id: text('id').primaryKey(),
    title: text('title').notNull(),
    bodyMd: text('body_md').notNull(),
    anchorDate: date('anchor_date').notNull(),
    datePrecision: datePrecisionEnum('date_precision').notNull().default('year'),
    scope: eraNoteScopeEnum('scope').notNull().default('all'),
    branch: text('branch'),
    placeId: text('place_id').references(() => places.id, { onDelete: 'set null' }),
    tier: claimTierEnum('tier').notNull().default('record-verified'),
    sourceId: text('source_id')
      .notNull()
      .references(() => sources.id, { onDelete: 'restrict' }),
    visibility: visibilityEnum('visibility').notNull().default('family'),
    sortOrder: integer('sort_order').notNull().default(0),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('era_notes_date_idx').on(t.anchorDate), index('era_notes_visibility_idx').on(t.visibility)],
);

// Lightweight privacy-respecting usage telemetry (NO prompt/search text stored)
export const usageEvents = pgTable(
  'usage_events',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    at: timestamp('at', { withTimezone: true }).notNull().defaultNow(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    userRole: text('user_role').notNull(),
    eventType: text('event_type').notNull(), // page_view | person_view | document_view | story_view | search | ask_ai | persona_chat
    section: text('section'), // trees | story | origins | places | timeline | people | archive | stories | lore | questions | contribute | about | admin
    entityType: text('entity_type'), // person | document | story
    entityId: text('entity_id'),
  },
  (t) => [
    index('usage_events_at_idx').on(t.at),
    index('usage_events_user_at_idx').on(t.userId, t.at),
    index('usage_events_type_at_idx').on(t.eventType, t.at),
  ],
);
