# Export Bundle Ingest Contract

Family Archive ingests structured JSON/ZIP export bundles through a single idempotent API endpoint (`POST /api/v1/ingest/bulk`).

## Bundle Structure

```text
family-export-YYYY-MM-DD.zip
├── manifest.json          # load_id, exported_at, counts, schema_version
├── persons.json           # lowercase kebab-case slugs, living flag, side ('line_a' | 'line_b')
├── unions.json            # partnerships, marriage/divorce dates, parent links
├── union_children.json    # biological / adoptive / step links with link_key
├── claims.json            # graded facts linked to source_id + tier + visibility
├── sources.json           # citation metadata + optional family_citation
├── places.json            # located lat/lng or unlocated strings (R9)
├── stories.json           # narrative markdown + branch + source_line
├── open_questions.json    # unresolved questions (R7: never overwrites recorded answers)
└── media/                 # optional images verified by SHA-256 (R10)
```

## Verification Rules

1. **SHA-256 sidecar check:** Automated sync jobs verify the bundle `.zip` against its `.sha256` file before ingesting so partial uploads never load.
2. **Idempotency:** Re-uploading the same bundle produces zero duplicate rows and leaves existing user-recorded answers intact (`R7`).
3. **No visibility loosening:** Automated re-ingests cannot downgrade privacy (e.g. changing an `internal` claim to `family`).
4. **Lint checks (`R1`–`R10`):** Schema validators reject missing tiers, missing `source_id`, price phrases in prose (`R3`), inconsistent `located`/`lat`/`lng` (`R9`), invalid slugs, or unsafe media uploads (`R10`).

## Optional Drive Sync Job

`apps/api/src/jobs/syncDriveExports.ts` provides a reference batch job that watches a private Google Drive folder (`Root → Processed/ | Failed/`), validates SHA-256 checksums, calls `/api/v1/ingest/bulk`, and sends a summary email. Configure `GCS_EXPORTS_BUCKET`, `API_PUBLIC_URL`, and `NOTIFY_EMAIL` via environment variables.
