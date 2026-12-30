import { pgEnum } from 'drizzle-orm/pg-core';

export const sideValues = ['line_a', 'line_b'] as const;
export type Side = (typeof sideValues)[number];
export const sideEnum = pgEnum('side', sideValues);

export const datePrecisionValues = ['day', 'month', 'year', 'circa', 'before', 'after', 'unknown'] as const;
export type DatePrecision = (typeof datePrecisionValues)[number];
export const datePrecisionEnum = pgEnum('date_precision', datePrecisionValues);

export const personConfidenceValues = ['verified', 'family', 'open', 'unknown'] as const;
export type PersonConfidence = (typeof personConfidenceValues)[number];
export const personConfidenceEnum = pgEnum('person_confidence', personConfidenceValues);

export const visibilityValues = ['family', 'internal', 'public'] as const;
export type Visibility = (typeof visibilityValues)[number];
export const visibilityEnum = pgEnum('visibility', visibilityValues);

export const unionTypeValues = ['marriage', 'partnership', 'unknown'] as const;
export type UnionType = (typeof unionTypeValues)[number];
export const unionTypeEnum = pgEnum('union_type', unionTypeValues);

export const childRelationshipValues = ['biological', 'adoptive', 'step', 'foster', 'unknown'] as const;
export type ChildRelationship = (typeof childRelationshipValues)[number];
export const childRelationshipEnum = pgEnum('child_relationship', childRelationshipValues);

export const branchClassValues = ['pat', 'mat', 'mix', 'root', 'sib'] as const;
export type BranchClass = (typeof branchClassValues)[number];
export const branchClassEnum = pgEnum('branch_class', branchClassValues);

export const claimSubjectTypeValues = ['person', 'union', 'journey_stop', 'lore_item'] as const;
export type ClaimSubjectType = (typeof claimSubjectTypeValues)[number];
export const claimSubjectTypeEnum = pgEnum('claim_subject_type', claimSubjectTypeValues);

export const claimTierValues = ['record-verified', 'family-confirmed', 'open-lead'] as const;
export type ClaimTier = (typeof claimTierValues)[number];
export const claimTierEnum = pgEnum('claim_tier', claimTierValues);

export const claimStatusValues = ['live', 'superseded', 'withdrawn'] as const;
export type ClaimStatus = (typeof claimStatusValues)[number];
export const claimStatusEnum = pgEnum('claim_status', claimStatusValues);

export const placeKindValues = ['birthplace', 'home', 'resting', 'trip'] as const;
export type PlaceKind = (typeof placeKindValues)[number];
export const placeKindEnum = pgEnum('place_kind', placeKindValues);

// Spec 1.2-views Release 2: Normalized places, place_links, and era_notes enums
export const placeTypeValues = [
  'town',
  'city',
  'county',
  'parish',
  'cemetery',
  'address',
  'region',
  'country',
  'other',
] as const;
export type PlaceType = (typeof placeTypeValues)[number];
export const placeTypeEnum = pgEnum('place_type', placeTypeValues);

export const placeLinkObjectTypeValues = ['person', 'union', 'claim', 'document', 'journey_stop'] as const;
export type PlaceLinkObjectType = (typeof placeLinkObjectTypeValues)[number];
export const placeLinkObjectTypeEnum = pgEnum('place_link_object_type', placeLinkObjectTypeValues);

export const placeLinkKindValues = [
  'birth',
  'marriage',
  'residence',
  'death',
  'burial',
  'document-origin',
  'event',
  'other',
] as const;
export type PlaceLinkKind = (typeof placeLinkKindValues)[number];
export const placeLinkKindEnum = pgEnum('place_link_kind', placeLinkKindValues);

export const eraNoteScopeValues = ['all', 'line_a', 'line_b'] as const;
export type EraNoteScope = (typeof eraNoteScopeValues)[number];
export const eraNoteScopeEnum = pgEnum('era_note_scope', eraNoteScopeValues);

// Full verdict vocabulary combining §6.7 and §17.4 Space values
export const loreVerdictValues = [
  'proven',
  'partly-true',
  'not-supported',
  'still-open',
  'open1827',
  'closed-with-caveats',
  'family-belief',
  'contested',
  'corrected',
  'resolved',
  'both',
] as const;
export type LoreVerdict = (typeof loreVerdictValues)[number];
export const loreVerdictEnum = pgEnum('lore_verdict', loreVerdictValues);

export const mediaKindValues = ['photo', 'document', 'scan', 'pdf', 'image'] as const;
export type MediaKind = (typeof mediaKindValues)[number];
export const mediaKindEnum = pgEnum('media_kind', mediaKindValues);

export const mediaStatusValues = ['pending', 'staged', 'live', 'quarantined'] as const;
export type MediaStatus = (typeof mediaStatusValues)[number];
export const mediaStatusEnum = pgEnum('media_status', mediaStatusValues);

// Spec 1.2-views §4.2: Archive document types & person roles
export const documentTypeValues = [
  'certificate',
  'obituary',
  'letter',
  'manifest',
  'census',
  'naturalization',
  'register-page',
  'newspaper',
  'photo-document',
  'other',
] as const;
export type DocumentType = (typeof documentTypeValues)[number];
export const documentTypeEnum = pgEnum('document_type', documentTypeValues);

export const documentPersonRoleValues = ['subject', 'mentioned', 'author', 'informant', 'other'] as const;
export type DocumentPersonRole = (typeof documentPersonRoleValues)[number];
export const documentPersonRoleEnum = pgEnum('document_person_role', documentPersonRoleValues);

export const objectMediaTypeValues = ['person', 'story', 'lore_item', 'journey'] as const;
export type ObjectMediaType = (typeof objectMediaTypeValues)[number];
export const objectMediaTypeEnum = pgEnum('object_media_type', objectMediaTypeValues);

export const objectMediaRoleValues = ['gallery', 'portrait', 'evidence'] as const;
export type ObjectMediaRole = (typeof objectMediaRoleValues)[number];
export const objectMediaRoleEnum = pgEnum('object_media_role', objectMediaRoleValues);

export const sourceTypeValues = [
  'record',
  'document',
  'testimony',
  'publication',
  'web',
  'research-memo',
] as const;
export type SourceType = (typeof sourceTypeValues)[number];
export const sourceTypeEnum = pgEnum('source_type', sourceTypeValues);

export const questionStatusValues = ['open', 'answered', 'closed'] as const;
export type QuestionStatus = (typeof questionStatusValues)[number];
export const questionStatusEnum = pgEnum('question_status', questionStatusValues);

export const userRoleValues = ['admin', 'contributor', 'viewer'] as const;
export type UserRole = (typeof userRoleValues)[number];
export const userRoleEnum = pgEnum('user_role', userRoleValues);

export const userStatusValues = ['invited', 'active', 'disabled'] as const;
export type UserStatus = (typeof userStatusValues)[number];
export const userStatusEnum = pgEnum('user_status', userStatusValues);

export const inviteStatusValues = ['pending', 'consumed', 'expired', 'revoked'] as const;
export type InviteStatus = (typeof inviteStatusValues)[number];
export const inviteStatusEnum = pgEnum('invite_status', inviteStatusValues);

export const submissionTypeValues = [
  'new-fact',
  'correction',
  'new-person',
  'media',
  'answer',
  'comment',
  'story',
] as const;
export type SubmissionType = (typeof submissionTypeValues)[number];
export const submissionTypeEnum = pgEnum('submission_type', submissionTypeValues);

export const submissionStatusValues = [
  'pending-validation',
  'validated',
  'approved',
  'applied',
  'rejected',
  'needs-info',
  'withdrawn',
] as const;
export type SubmissionStatus = (typeof submissionStatusValues)[number];
export const submissionStatusEnum = pgEnum('submission_status', submissionStatusValues);

export const validationVerdictValues = [
  'supports',
  'contradicts',
  'mixed',
  'inconclusive',
] as const;
export type ValidationVerdict = (typeof validationVerdictValues)[number];
export const validationVerdictEnum = pgEnum('validation_verdict', validationVerdictValues);

export const recommendedActionValues = [
  'approve',
  'approve-with-edits',
  'reject',
  'needs-more-info',
] as const;
export type RecommendedAction = (typeof recommendedActionValues)[number];
export const recommendedActionEnum = pgEnum('recommended_action', recommendedActionValues);

export const auditActorTypeValues = ['admin', 'user', 'agent', 'system'] as const;
export type AuditActorType = (typeof auditActorTypeValues)[number];
export const auditActorTypeEnum = pgEnum('audit_actor_type', auditActorTypeValues);

export const searchEntityTypeValues = [
  'person',
  'story',
  'lore',
  'question',
  'journey',
  'media',
  'document',
  'era-note',
  'page',
  'claim',
] as const;
export type SearchEntityType = (typeof searchEntityTypeValues)[number];
export const searchEntityTypeEnum = pgEnum('search_entity_type', searchEntityTypeValues);

// Canonical semantic labels & colors (per §17.4 — color is never the sole indicator)
export const TIER_META: Record<
  PersonConfidence,
  { label: string; dotColor: string }
> = {
  verified: { label: 'Record-verified', dotColor: '#5c8a5c' },
  family: { label: 'Family-confirmed', dotColor: '#5b7d9e' },
  open: { label: 'Open lead', dotColor: '#c08b3e' },
  unknown: { label: 'Not yet known', dotColor: '#a6adb8' },
};

export const CLAIM_TIER_META: Record<
  ClaimTier,
  { label: string; dotColor: string }
> = {
  'record-verified': { label: 'Record-verified', dotColor: '#5c8a5c' },
  'family-confirmed': { label: 'Family-confirmed', dotColor: '#5b7d9e' },
  'open-lead': { label: 'Open lead', dotColor: '#c08b3e' },
};

export const LORE_VERDICT_META: Record<
  LoreVerdict,
  { label: string; bgColor: string }
> = {
  proven: { label: 'Proven', bgColor: '#2f7a4d' },
  'partly-true': { label: 'Partly true', bgColor: '#7c8a2d' },
  'still-open': { label: 'Still open', bgColor: '#5b7d9e' },
  open1827: { label: 'Still open — documented to 1827', bgColor: '#5b7d9e' },
  'closed-with-caveats': { label: 'Closed with caveats', bgColor: '#5f6a72' },
  'family-belief': { label: 'Family belief', bgColor: '#9a6a86' },
  'not-supported': { label: 'Not supported', bgColor: '#a03a2a' },
  corrected: { label: 'Corrected', bgColor: '#3d7f7a' },
  contested: { label: 'Contested', bgColor: '#b07f4f' },
  resolved: { label: 'Resolved', bgColor: '#5f6a72' },
  both: { label: 'Both true', bgColor: '#256d5a' },
};

export const PLACE_KIND_META: Record<
  PlaceKind,
  { label: string; color: string }
> = {
  birthplace: { label: 'Birthplace', color: '#b08d2f' },
  home: { label: 'Home', color: '#8a2f23' },
  resting: { label: 'Resting place', color: '#5f6a72' },
  trip: { label: 'Journey', color: '#5b7d9e' },
};
