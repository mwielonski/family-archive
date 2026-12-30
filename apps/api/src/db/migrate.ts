import 'dotenv/config';
import { loadConfig } from '../config.js';
import { createDb, type DbHandle } from './index.js';

export const SCHEMA_SQL = `
CREATE EXTENSION IF NOT EXISTS vector;

DO $$ BEGIN
  CREATE TYPE side AS ENUM ('line_a', 'line_b');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE date_precision AS ENUM ('day', 'month', 'year', 'circa', 'before', 'after', 'unknown');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE person_confidence AS ENUM ('verified', 'family', 'open', 'unknown');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE visibility AS ENUM ('family', 'internal', 'public');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE branch_class AS ENUM ('pat', 'mat', 'mix', 'root', 'sib');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE claim_subject_type AS ENUM ('person', 'union', 'journey_stop', 'lore_item');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE claim_tier AS ENUM ('record-verified', 'family-confirmed', 'open-lead');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE claim_status AS ENUM ('live', 'superseded', 'withdrawn');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE place_kind AS ENUM ('birthplace', 'home', 'resting', 'trip');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE lore_verdict AS ENUM ('proven', 'partly-true', 'not-supported', 'still-open', 'open1827', 'closed-with-caveats', 'family-belief', 'contested', 'corrected', 'resolved', 'both');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE media_kind AS ENUM ('photo', 'document', 'scan', 'pdf', 'image');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE media_status AS ENUM ('pending', 'staged', 'live', 'quarantined');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE object_media_type AS ENUM ('person', 'story', 'lore_item', 'journey');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE object_media_role AS ENUM ('gallery', 'portrait', 'evidence');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE source_type AS ENUM ('record', 'document', 'testimony', 'publication', 'web', 'research-memo');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE question_status AS ENUM ('open', 'answered', 'closed');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE user_role AS ENUM ('admin', 'contributor', 'viewer');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE user_status AS ENUM ('invited', 'active', 'disabled');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE invite_status AS ENUM ('pending', 'consumed', 'expired', 'revoked');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE submission_type AS ENUM ('new-fact', 'correction', 'new-person', 'media', 'answer', 'comment', 'story');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE submission_status AS ENUM ('pending-validation', 'validated', 'approved', 'applied', 'rejected', 'needs-info', 'withdrawn');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE validation_verdict AS ENUM ('supports', 'contradicts', 'mixed', 'inconclusive');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE recommended_action AS ENUM ('approve', 'approve-with-edits', 'reject', 'needs-more-info');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE audit_actor_type AS ENUM ('admin', 'user', 'agent', 'system');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE search_entity_type AS ENUM ('person', 'story', 'lore', 'question', 'journey', 'media', 'document', 'era-note', 'page', 'claim');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

CREATE TABLE IF NOT EXISTS persons (
  id text PRIMARY KEY,
  side side NOT NULL,
  branch text NOT NULL,
  display_name text NOT NULL,
  maiden_name text,
  birth_date date,
  birth_date_precision date_precision NOT NULL DEFAULT 'unknown',
  birth_place text,
  death_date date,
  death_date_precision date_precision NOT NULL DEFAULT 'unknown',
  death_place text,
  living boolean NOT NULL DEFAULT false,
  confidence person_confidence NOT NULL DEFAULT 'unknown',
  bio_md text NOT NULL DEFAULT '',
  child_of_union_id text,
  famous_relative boolean NOT NULL DEFAULT false,
  visibility visibility NOT NULL DEFAULT 'family',
  sort_order integer NOT NULL DEFAULT 0,
  locked_fields jsonb NOT NULL DEFAULT '[]'::jsonb,
  version_hash char(64) NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS persons_side_branch_idx ON persons(side, branch);
CREATE INDEX IF NOT EXISTS persons_visibility_idx ON persons(visibility);

CREATE TABLE IF NOT EXISTS unions (
  id text PRIMARY KEY,
  side side NOT NULL,
  branch_class branch_class NOT NULL,
  partner_a_id text REFERENCES persons(id) ON DELETE SET NULL,
  partner_b_id text REFERENCES persons(id) ON DELETE SET NULL,
  unknown_label text,
  marriage_line text NOT NULL DEFAULT '',
  note_md text NOT NULL DEFAULT '',
  children_text text NOT NULL DEFAULT '',
  direct_child_id text REFERENCES persons(id) ON DELETE SET NULL,
  father_union_id text REFERENCES unions(id) ON DELETE SET NULL,
  mother_union_id text REFERENCES unions(id) ON DELETE SET NULL,
  famous_only boolean NOT NULL DEFAULT false,
  visibility visibility NOT NULL DEFAULT 'family',
  sort_order integer NOT NULL DEFAULT 0,
  version_hash char(64) NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS unions_side_idx ON unions(side);

CREATE TABLE IF NOT EXISTS media_assets (
  id text PRIMARY KEY,
  kind media_kind NOT NULL DEFAULT 'image',
  status media_status NOT NULL DEFAULT 'live',
  gcs_path text,
  derived_path text,
  sha256 char(64),
  mime_type text NOT NULL DEFAULT 'application/octet-stream',
  byte_size integer NOT NULL DEFAULT 0,
  caption_md text NOT NULL DEFAULT '',
  transcription_md text,
  extracted_text_md text,
  credit text NOT NULL DEFAULT '',
  rehostable boolean NOT NULL DEFAULT true,
  visibility visibility NOT NULL DEFAULT 'family',
  uploaded_by text NOT NULL DEFAULT 'agent:claude',
  version_hash char(64) NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS media_sha256_idx ON media_assets(sha256);
CREATE INDEX IF NOT EXISTS media_status_idx ON media_assets(status);

CREATE TABLE IF NOT EXISTS sources (
  id text PRIMARY KEY,
  type source_type NOT NULL,
  title text NOT NULL,
  citation text NOT NULL,
  url text,
  supplied_by text NOT NULL,
  supplied_at date,
  media_id text REFERENCES media_assets(id) ON DELETE SET NULL,
  notes_md text NOT NULL DEFAULT '',
  version_hash char(64) NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS object_sources (
  object_type text NOT NULL,
  object_id text NOT NULL,
  source_id text NOT NULL REFERENCES sources(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (object_type, object_id, source_id)
);

CREATE TABLE IF NOT EXISTS claims (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  subject_type claim_subject_type NOT NULL,
  subject_id text NOT NULL,
  field text NOT NULL,
  value_json jsonb NOT NULL,
  tier claim_tier NOT NULL,
  is_inference boolean NOT NULL DEFAULT false,
  source_id text NOT NULL REFERENCES sources(id) ON DELETE RESTRICT,
  visibility visibility NOT NULL DEFAULT 'family',
  status claim_status NOT NULL DEFAULT 'live',
  supersedes_id uuid REFERENCES claims(id) ON DELETE SET NULL,
  created_by text NOT NULL DEFAULT 'agent:claude',
  version_hash char(64) NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT claims_inference_not_verified_chk CHECK (NOT (is_inference = true AND tier = 'record-verified'))
);
CREATE INDEX IF NOT EXISTS claims_subject_idx ON claims(subject_type, subject_id, status);
CREATE INDEX IF NOT EXISTS claims_visibility_idx ON claims(visibility);

CREATE TABLE IF NOT EXISTS stories (
  id text PRIMARY KEY,
  side side NOT NULL,
  branch_label text NOT NULL,
  title text NOT NULL,
  body_md text NOT NULL,
  source_line text NOT NULL DEFAULT '',
  person_id text REFERENCES persons(id) ON DELETE SET NULL,
  visibility visibility NOT NULL DEFAULT 'family',
  sort_order integer NOT NULL DEFAULT 0,
  version_hash char(64) NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS stories_side_idx ON stories(side);
CREATE INDEX IF NOT EXISTS stories_person_idx ON stories(person_id);

CREATE TABLE IF NOT EXISTS pages (
  slug text PRIMARY KEY,
  title text NOT NULL,
  subtitle text,
  sections jsonb NOT NULL DEFAULT '[]'::jsonb,
  version_hash char(64) NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS journeys (
  id text PRIMARY KEY,
  title text NOT NULL,
  color_hex text NOT NULL DEFAULT '#5b7d9e',
  subject_person_ids text[] NOT NULL DEFAULT '{}'::text[],
  narrative_md text NOT NULL DEFAULT '',
  source_records text[] NOT NULL DEFAULT '{}'::text[],
  visibility visibility NOT NULL DEFAULT 'family',
  sort_order integer NOT NULL DEFAULT 0,
  version_hash char(64) NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS journey_stops (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  journey_id text NOT NULL REFERENCES journeys(id) ON DELETE CASCADE,
  sort_order integer NOT NULL DEFAULT 0,
  label text NOT NULL,
  place_name text NOT NULL,
  place_kind place_kind NOT NULL DEFAULT 'home',
  lat numeric(9, 6),
  lng numeric(9, 6),
  located boolean NOT NULL DEFAULT false,
  dates_label text NOT NULL DEFAULT '',
  tier claim_tier NOT NULL DEFAULT 'open-lead',
  note_md text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT journey_stops_located_coords_chk CHECK (
    (located = true AND lat IS NOT NULL AND lng IS NOT NULL)
    OR (located = false AND lat IS NULL AND lng IS NULL)
  )
);
CREATE INDEX IF NOT EXISTS journey_stops_journey_idx ON journey_stops(journey_id, sort_order);

CREATE TABLE IF NOT EXISTS lore_items (
  id text PRIMARY KEY,
  title text NOT NULL,
  teller text,
  framing_md text NOT NULL,
  related_person_ids text[] NOT NULL DEFAULT '{}'::text[],
  visibility visibility NOT NULL DEFAULT 'family',
  sort_order integer NOT NULL DEFAULT 0,
  version_hash char(64) NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS lore_versions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  lore_item_id text NOT NULL REFERENCES lore_items(id) ON DELETE CASCADE,
  sort_order integer NOT NULL DEFAULT 0,
  label text NOT NULL,
  claim_md text NOT NULL,
  verdict lore_verdict NOT NULL,
  verdict_note_md text NOT NULL DEFAULT '',
  evidence_for_md text NOT NULL DEFAULT '',
  evidence_against_md text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS lore_versions_item_idx ON lore_versions(lore_item_id, sort_order);

CREATE TABLE IF NOT EXISTS object_media (
  object_type object_media_type NOT NULL,
  object_id text NOT NULL,
  media_id text NOT NULL REFERENCES media_assets(id) ON DELETE CASCADE,
  role object_media_role NOT NULL DEFAULT 'gallery',
  sort_order integer NOT NULL DEFAULT 0,
  PRIMARY KEY (object_type, object_id, media_id, role)
);

CREATE TABLE IF NOT EXISTS questions (
  id text PRIMARY KEY,
  ask_to text NOT NULL,
  ask_to_context text,
  ask_to_person_id text REFERENCES persons(id) ON DELETE SET NULL,
  topic text NOT NULL,
  question_md text NOT NULL,
  status question_status NOT NULL DEFAULT 'open',
  answer_md text,
  answered_by text,
  answered_at timestamptz,
  answer_source_id text REFERENCES sources(id) ON DELETE SET NULL,
  sort_order integer NOT NULL DEFAULT 0,
  version_hash char(64) NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS users (
  id text PRIMARY KEY,
  email text NOT NULL UNIQUE,
  display_name text NOT NULL,
  role user_role NOT NULL DEFAULT 'contributor',
  status user_status NOT NULL DEFAULT 'active',
  person_id text REFERENCES persons(id) ON DELETE SET NULL,
  invited_by text REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz
);

CREATE TABLE IF NOT EXISTS invites (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text NOT NULL,
  role user_role NOT NULL DEFAULT 'contributor',
  token_hash char(64) NOT NULL UNIQUE,
  status invite_status NOT NULL DEFAULT 'pending',
  expires_at timestamptz NOT NULL,
  created_by text NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  consumed_by text REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS invites_email_status_idx ON invites(email, status);

CREATE TABLE IF NOT EXISTS submissions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  submitter_id text NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  type submission_type NOT NULL,
  target_type text,
  target_id text,
  question_id text REFERENCES questions(id) ON DELETE SET NULL,
  payload_json jsonb NOT NULL,
  payload_version integer NOT NULL DEFAULT 1,
  note_md text NOT NULL DEFAULT '',
  media_ids text[] NOT NULL DEFAULT '{}'::text[],
  status submission_status NOT NULL DEFAULT 'pending-validation',
  validation_report_id uuid,
  proposed_application_json jsonb,
  agent_notes_json jsonb NOT NULL DEFAULT '[]'::jsonb,
  decided_by text REFERENCES users(id) ON DELETE SET NULL,
  decided_at timestamptz,
  decision_note text,
  applied_refs jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS submissions_status_idx ON submissions(status, created_at);
CREATE INDEX IF NOT EXISTS submissions_submitter_idx ON submissions(submitter_id, created_at);

CREATE TABLE IF NOT EXISTS validation_reports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  submission_id uuid NOT NULL REFERENCES submissions(id) ON DELETE CASCADE,
  agent_id text NOT NULL DEFAULT 'claude',
  verdict validation_verdict NOT NULL,
  findings jsonb NOT NULL DEFAULT '[]'::jsonb,
  duplicates jsonb NOT NULL DEFAULT '[]'::jsonb,
  recommended_action recommended_action NOT NULL,
  recommendation_note_md text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS validation_reports_submission_idx ON validation_reports(submission_id, created_at);

CREATE TABLE IF NOT EXISTS audit_events (
  id bigserial PRIMARY KEY,
  at timestamptz NOT NULL DEFAULT now(),
  actor_type audit_actor_type NOT NULL,
  actor_id text NOT NULL,
  action text NOT NULL,
  entity_type text NOT NULL,
  entity_id text NOT NULL,
  before_hash char(64),
  after_hash char(64),
  detail jsonb NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX IF NOT EXISTS audit_events_entity_idx ON audit_events(entity_type, entity_id, at);
CREATE INDEX IF NOT EXISTS audit_events_at_idx ON audit_events(at);

-- R10: Enforce append-only immutability on audit_events
CREATE OR REPLACE FUNCTION prevent_audit_events_mutation() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'audit_events is append-only; UPDATE and DELETE are forbidden (R10)';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS audit_events_no_update ON audit_events;
CREATE TRIGGER audit_events_no_update
  BEFORE UPDATE OR DELETE ON audit_events
  FOR EACH ROW EXECUTE FUNCTION prevent_audit_events_mutation();

-- 11. search_documents with generated tsvector + GIN index (R5: internal rows never inserted)
CREATE TABLE IF NOT EXISTS search_documents (
  entity_type search_entity_type NOT NULL,
  entity_id text NOT NULL,
  title text NOT NULL,
  body text NOT NULL,
  side side,
  branch text,
  tier claim_tier,
  famous_only boolean NOT NULL DEFAULT false,
  tsv tsvector GENERATED ALWAYS AS (
    setweight(to_tsvector('english', coalesce(title, '')), 'A') ||
    setweight(to_tsvector('english', coalesce(body, '')), 'B')
  ) STORED,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (entity_type, entity_id)
);
CREATE INDEX IF NOT EXISTS search_documents_tsv_idx ON search_documents USING GIN(tsv);

-- GenAI RAG vector store (pgvector 768-dim HNSW index; R5: internal rows never inserted)
CREATE TABLE IF NOT EXISTS archive_embeddings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  entity_type search_entity_type NOT NULL,
  entity_id text NOT NULL,
  chunk_index integer NOT NULL DEFAULT 0,
  display_title text NOT NULL,
  chunk_text text NOT NULL,
  content_hash char(64) NOT NULL,
  tier claim_tier,
  source_ids text[] NOT NULL DEFAULT '{}'::text[],
  famous_only boolean NOT NULL DEFAULT false,
  embedding vector(768) NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS archive_embeddings_entity_idx ON archive_embeddings(entity_type, entity_id);
CREATE INDEX IF NOT EXISTS archive_embeddings_famous_idx ON archive_embeddings(famous_only);
CREATE INDEX IF NOT EXISTS archive_embeddings_hnsw_idx ON archive_embeddings USING hnsw (embedding vector_cosine_ops);

-- Geography & Normal-Life Atlas tables (Dec 2026 enhancement)
CREATE TABLE IF NOT EXISTS geo_places (
  id text PRIMARY KEY,
  person_or_line text NOT NULL,
  family_line text NOT NULL,
  region_panel text NOT NULL,
  place_type text NOT NULL,
  display_rule text NOT NULL,
  historical_place text NOT NULL,
  historical_polity text NOT NULL DEFAULT '',
  modern_place text NOT NULL DEFAULT '',
  modern_country text NOT NULL DEFAULT '',
  lat numeric(9, 6),
  lng numeric(9, 6),
  evidence_tier text NOT NULL DEFAULT 'open lead',
  story_or_chapter text NOT NULL DEFAULT '',
  port_route_status text NOT NULL DEFAULT '',
  notes text NOT NULL DEFAULT '',
  what_would_prove text NOT NULL DEFAULT '',
  source text NOT NULL DEFAULT '',
  related_person_ids text[] NOT NULL DEFAULT '{}'::text[],
  cohort_ids text[] NOT NULL DEFAULT '{}'::text[],
  sort_order integer NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT geo_places_display_coords_chk CHECK (
    (display_rule = 'side-list-only' AND lat IS NULL AND lng IS NULL)
    OR (display_rule <> 'side-list-only' AND lat IS NOT NULL AND lng IS NOT NULL)
  )
);
CREATE INDEX IF NOT EXISTS geo_places_panel_idx ON geo_places(region_panel, sort_order);

CREATE TABLE IF NOT EXISTS geo_routes (
  id text PRIMARY KEY,
  label text NOT NULL,
  person_or_line text NOT NULL,
  family_line text NOT NULL,
  from_place_id text REFERENCES geo_places(id) ON DELETE SET NULL,
  to_place_id text REFERENCES geo_places(id) ON DELETE SET NULL,
  mode text NOT NULL DEFAULT 'ship',
  ship text NOT NULL DEFAULT '',
  dates_label text NOT NULL DEFAULT '',
  duration_label text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'known',
  schematic boolean NOT NULL DEFAULT true,
  conflict_note text NOT NULL DEFAULT '',
  source text NOT NULL DEFAULT '',
  sort_order integer NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS geo_cohorts (
  id text PRIMARY KEY,
  label text NOT NULL,
  anchor_years text NOT NULL,
  sort_order integer NOT NULL DEFAULT 0,
  title text NOT NULL,
  summary_md text NOT NULL,
  vignette_title text NOT NULL,
  vignette_md text NOT NULL,
  family_known_md text NOT NULL DEFAULT '',
  context_md text NOT NULL DEFAULT '',
  reconstruction_md text NOT NULL DEFAULT '',
  verify_next_md text NOT NULL DEFAULT '',
  do_not_claim_md text NOT NULL DEFAULT '',
  distance_time_json jsonb NOT NULL DEFAULT '[]'::jsonb,
  age_parallels_json jsonb NOT NULL DEFAULT '[]'::jsonb,
  place_ids text[] NOT NULL DEFAULT '{}'::text[],
  person_ids text[] NOT NULL DEFAULT '{}'::text[],
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS geo_distances (
  id text PRIMARY KEY,
  from_label text NOT NULL,
  to_label text NOT NULL,
  km numeric(9, 2) NOT NULL,
  miles numeric(9, 2) NOT NULL,
  category text NOT NULL,
  meaning text NOT NULL,
  caveat text NOT NULL DEFAULT '',
  sort_order integer NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS geo_retracing_trips (
  id text PRIMARY KEY,
  title text NOT NULL,
  nights_label text NOT NULL,
  summary_md text NOT NULL,
  stops_json jsonb NOT NULL DEFAULT '[]'::jsonb,
  sort_order integer NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Spec Revision 1.1-unions: additive idempotent migrations (safe on existing Cloud SQL & PGlite DBs)
DO $$ BEGIN
  CREATE TYPE union_type AS ENUM ('marriage', 'partnership', 'unknown');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE child_relationship AS ENUM ('biological', 'adoptive', 'step', 'foster', 'unknown');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

ALTER TABLE unions
  ADD COLUMN IF NOT EXISTS union_type union_type NOT NULL DEFAULT 'unknown',
  ADD COLUMN IF NOT EXISTS layout_order integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS sequence_hint integer;

ALTER TABLE sources
  ADD COLUMN IF NOT EXISTS visibility visibility NOT NULL DEFAULT 'family',
  ADD COLUMN IF NOT EXISTS family_citation text;

ALTER TABLE claims
  ADD COLUMN IF NOT EXISTS claim_key text,
  ADD COLUMN IF NOT EXISTS version integer NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS visibility_changed_at timestamptz,
  ADD COLUMN IF NOT EXISTS visibility_changed_by text;

CREATE UNIQUE INDEX IF NOT EXISTS claims_claim_key_uidx ON claims(claim_key) WHERE claim_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS claims_subject_audience_idx ON claims(subject_type, subject_id, field, status, visibility);

CREATE TABLE IF NOT EXISTS union_children (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  link_key text NOT NULL UNIQUE,
  union_id text REFERENCES unions(id) ON DELETE CASCADE,
  anchor_person_id text REFERENCES persons(id) ON DELETE CASCADE,
  child_person_id text NOT NULL REFERENCES persons(id) ON DELETE CASCADE,
  relationship child_relationship NOT NULL DEFAULT 'unknown',
  tier claim_tier NOT NULL DEFAULT 'family-confirmed',
  is_inference boolean NOT NULL DEFAULT false,
  source_id text NOT NULL REFERENCES sources(id) ON DELETE RESTRICT,
  visibility visibility NOT NULL DEFAULT 'family',
  status claim_status NOT NULL DEFAULT 'live',
  sort_order integer NOT NULL DEFAULT 0,
  note_md text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT union_children_union_xor_anchor_chk CHECK ((union_id IS NOT NULL) <> (anchor_person_id IS NOT NULL)),
  CONSTRAINT union_children_anchor_not_self_chk CHECK (anchor_person_id IS NULL OR anchor_person_id <> child_person_id)
);
CREATE INDEX IF NOT EXISTS union_children_union_idx ON union_children(union_id, sort_order, child_person_id) WHERE status = 'live';
CREATE INDEX IF NOT EXISTS union_children_child_idx ON union_children(child_person_id) WHERE status = 'live';
CREATE INDEX IF NOT EXISTS union_children_anchor_idx ON union_children(anchor_person_id) WHERE status = 'live';
CREATE UNIQUE INDEX IF NOT EXISTS union_children_one_origin_idx
  ON union_children(child_person_id)
  WHERE status = 'live' AND union_id IS NOT NULL AND relationship IN ('biological', 'adoptive');

CREATE TABLE IF NOT EXISTS tree_union_layouts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tree_side side NOT NULL,
  union_id text NOT NULL REFERENCES unions(id) ON DELETE CASCADE,
  role text NOT NULL CHECK (role IN ('direct', 'attached', 'collateral', 'root')),
  anchor_person_id text REFERENCES persons(id) ON DELETE SET NULL,
  anchor_union_id text REFERENCES unions(id) ON DELETE SET NULL,
  attachment_side text CHECK (attachment_side IN ('left', 'right')),
  generation integer,
  sort_order integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tree_side, union_id),
  CONSTRAINT tree_union_layouts_attached_anchor_chk CHECK (role <> 'attached' OR anchor_person_id IS NOT NULL)
);

CREATE TABLE IF NOT EXISTS union_display_overrides (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  union_id text NOT NULL REFERENCES unions(id) ON DELETE CASCADE,
  audience visibility NOT NULL CHECK (audience IN ('family', 'public')),
  line_text text NOT NULL,
  source_id text REFERENCES sources(id) ON DELETE SET NULL,
  approved_by text NOT NULL,
  approved_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (union_id, audience)
);

CREATE TABLE IF NOT EXISTS reconciliation_flags (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  flag_key text NOT NULL UNIQUE,
  entity_type text NOT NULL,
  entity_id text NOT NULL,
  code text NOT NULL,
  severity text NOT NULL DEFAULT 'review' CHECK (severity IN ('info', 'review', 'blocking')),
  detail_md text NOT NULL,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'accepted', 'resolved')),
  created_at timestamptz NOT NULL DEFAULT now(),
  resolved_by text,
  resolved_at timestamptz
);

CREATE TABLE IF NOT EXISTS app_settings (
  key text PRIMARY KEY,
  value text NOT NULL,
  updated_by text,
  updated_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO app_settings (key, value)
VALUES ('ancestor_chat_mode', 'admin_only')
ON CONFLICT (key) DO NOTHING;

ALTER TABLE users ADD COLUMN IF NOT EXISTS beta_features boolean NOT NULL DEFAULT false;

-- Spec 1.2-views Release 1: Archive document metadata, document_people, question blocks & interest
DO $$ BEGIN
  CREATE TYPE document_type AS ENUM ('certificate', 'obituary', 'letter', 'manifest', 'census', 'naturalization', 'register-page', 'newspaper', 'photo-document', 'other');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE document_person_role AS ENUM ('subject', 'mentioned', 'author', 'informant', 'other');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

ALTER TABLE media_assets
  ADD COLUMN IF NOT EXISTS in_archive boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS document_title text,
  ADD COLUMN IF NOT EXISTS document_type document_type,
  ADD COLUMN IF NOT EXISTS document_date date,
  ADD COLUMN IF NOT EXISTS document_date_precision date_precision NOT NULL DEFAULT 'unknown',
  ADD COLUMN IF NOT EXISTS document_date_tier claim_tier,
  ADD COLUMN IF NOT EXISTS document_date_is_inference boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS original_language text,
  ADD COLUMN IF NOT EXISTS translation_md text,
  ADD COLUMN IF NOT EXISTS transcription_source_id text REFERENCES sources(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS translation_source_id text REFERENCES sources(id) ON DELETE SET NULL;

CREATE TABLE IF NOT EXISTS document_people (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  media_id text NOT NULL REFERENCES media_assets(id) ON DELETE CASCADE,
  person_id text NOT NULL REFERENCES persons(id) ON DELETE CASCADE,
  role document_person_role NOT NULL DEFAULT 'subject',
  tier claim_tier NOT NULL DEFAULT 'family-confirmed',
  is_inference boolean NOT NULL DEFAULT false,
  source_id text NOT NULL REFERENCES sources(id) ON DELETE RESTRICT,
  visibility visibility NOT NULL DEFAULT 'family',
  sort_order integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (media_id, person_id, role)
);
CREATE INDEX IF NOT EXISTS document_people_media_idx ON document_people(media_id, sort_order);
CREATE INDEX IF NOT EXISTS document_people_person_idx ON document_people(person_id, sort_order);

ALTER TABLE questions
  ADD COLUMN IF NOT EXISTS rests_on_md text,
  ADD COLUMN IF NOT EXISTS settles_it_md text,
  ADD COLUMN IF NOT EXISTS anchor_date date,
  ADD COLUMN IF NOT EXISTS anchor_date_precision date_precision NOT NULL DEFAULT 'unknown';

CREATE TABLE IF NOT EXISTS question_subjects (
  question_id text NOT NULL REFERENCES questions(id) ON DELETE CASCADE,
  person_id text NOT NULL REFERENCES persons(id) ON DELETE CASCADE,
  sort_order integer NOT NULL DEFAULT 0,
  PRIMARY KEY (question_id, person_id)
);

CREATE TABLE IF NOT EXISTS question_interest (
  question_id text NOT NULL REFERENCES questions(id) ON DELETE CASCADE,
  user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (question_id, user_id)
);

-- Spec 1.2-views Release 2 (§7.2 / §8.2): Normalized places, place_links, era_notes
DO $$ BEGIN
  CREATE TYPE place_type AS ENUM ('town', 'city', 'county', 'parish', 'cemetery', 'address', 'region', 'country', 'other');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE place_link_object_type AS ENUM ('person', 'union', 'claim', 'document', 'journey_stop');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE place_link_kind AS ENUM ('birth', 'marriage', 'residence', 'death', 'burial', 'document-origin', 'event', 'other');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE era_note_scope AS ENUM ('all', 'line_a', 'line_b');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

CREATE TABLE IF NOT EXISTS places (
  id text PRIMARY KEY,
  name text NOT NULL,
  place_type place_type NOT NULL DEFAULT 'other',
  parent_place_id text REFERENCES places(id) ON DELETE SET NULL,
  lat numeric(9, 6),
  lng numeric(9, 6),
  located boolean NOT NULL DEFAULT false,
  coordinate_source_id text REFERENCES sources(id) ON DELETE SET NULL,
  coordinate_tier claim_tier,
  notes_md text NOT NULL DEFAULT '',
  visibility visibility NOT NULL DEFAULT 'family',
  sort_order integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT places_located_chk CHECK (
    (located = false) OR (lat IS NOT NULL AND lng IS NOT NULL AND coordinate_source_id IS NOT NULL AND coordinate_tier IS NOT NULL)
  )
);
CREATE INDEX IF NOT EXISTS places_parent_idx ON places(parent_place_id);
CREATE INDEX IF NOT EXISTS places_visibility_idx ON places(visibility);

CREATE TABLE IF NOT EXISTS place_links (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  place_id text NOT NULL REFERENCES places(id) ON DELETE CASCADE,
  object_type place_link_object_type NOT NULL,
  object_id text NOT NULL,
  link_kind place_link_kind NOT NULL DEFAULT 'event',
  tier claim_tier NOT NULL DEFAULT 'family-confirmed',
  is_inference boolean NOT NULL DEFAULT false,
  source_id text NOT NULL REFERENCES sources(id) ON DELETE RESTRICT,
  visibility visibility NOT NULL DEFAULT 'family',
  sort_order integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS place_links_place_idx ON place_links(place_id, link_kind);
CREATE INDEX IF NOT EXISTS place_links_object_idx ON place_links(object_type, object_id);

ALTER TABLE journey_stops ADD COLUMN IF NOT EXISTS place_id text REFERENCES places(id) ON DELETE SET NULL;

CREATE TABLE IF NOT EXISTS era_notes (
  id text PRIMARY KEY,
  title text NOT NULL,
  body_md text NOT NULL,
  anchor_date date NOT NULL,
  date_precision date_precision NOT NULL DEFAULT 'year',
  scope era_note_scope NOT NULL DEFAULT 'all',
  branch text,
  place_id text REFERENCES places(id) ON DELETE SET NULL,
  tier claim_tier NOT NULL DEFAULT 'record-verified',
  source_id text NOT NULL REFERENCES sources(id) ON DELETE RESTRICT,
  visibility visibility NOT NULL DEFAULT 'family',
  sort_order integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS era_notes_date_idx ON era_notes(anchor_date);
CREATE INDEX IF NOT EXISTS era_notes_visibility_idx ON era_notes(visibility);

CREATE TABLE IF NOT EXISTS usage_events (
  id bigserial PRIMARY KEY,
  at timestamptz NOT NULL DEFAULT now(),
  user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  user_role text NOT NULL,
  event_type text NOT NULL,
  section text,
  entity_type text,
  entity_id text
);
CREATE INDEX IF NOT EXISTS usage_events_at_idx ON usage_events(at);
CREATE INDEX IF NOT EXISTS usage_events_user_at_idx ON usage_events(user_id, at);
CREATE INDEX IF NOT EXISTS usage_events_type_at_idx ON usage_events(event_type, at);
`;

const PRE_MIGRATE_ENUM_SQL = `
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_type WHERE typname = 'visibility') THEN
    ALTER TYPE visibility ADD VALUE IF NOT EXISTS 'public';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_type WHERE typname = 'date_precision') THEN
    ALTER TYPE date_precision ADD VALUE IF NOT EXISTS 'before';
    ALTER TYPE date_precision ADD VALUE IF NOT EXISTS 'after';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_type WHERE typname = 'search_entity_type') THEN
    ALTER TYPE search_entity_type ADD VALUE IF NOT EXISTS 'document';
    ALTER TYPE search_entity_type ADD VALUE IF NOT EXISTS 'era-note';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_type WHERE typname = 'lore_verdict') THEN
    ALTER TYPE lore_verdict ADD VALUE IF NOT EXISTS 'closed-with-caveats';
  END IF;
END $$;
`;

export async function runMigrationsOnHandle(handle: DbHandle): Promise<void> {
  await handle.execSql(PRE_MIGRATE_ENUM_SQL);
  await handle.execSql(SCHEMA_SQL);
}

export async function runMigrations(connectionString: string): Promise<void> {
  const handle = await createDb(connectionString);
  try {
    await runMigrationsOnHandle(handle);
  } finally {
    await handle.close();
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const cfg = loadConfig();
  runMigrations(cfg.databaseUrl)
    .then(() => {
      console.log('Migrations applied successfully.');
      process.exit(0);
    })
    .catch((err) => {
      console.error('Migration failed:', err);
      process.exit(1);
    });
}
