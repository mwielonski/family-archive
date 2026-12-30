# Fictional Sample Family (`demo-family`)

This repository **starts with an empty database** — zero personal records are loaded by default.

If you want to explore the UI (Circle fan chart, Tree, Lifetimes, Map, Stories, Ask AI, and Admin QA) or run automated tests without preparing your own export first, you can load the completely fictional **Vance & Reed** sample dataset (`SYNTHETIC_FIXTURE_BUNDLE` defined in [`packages/schema/src/fixtures.ts`](../../packages/schema/src/fixtures.ts)):

```bash
# With the API server running locally:
npm run seed:sample
```

The sample dataset includes:
- Fictional individuals across two family lines (`line_a` and `line_b`)
- Unions, parent-child links, and a blended/remarriage example
- Sample sources with `record-verified`, `family-confirmed`, and `open-lead` tiers
- Sample stories, open questions, places, and a privacy-canary record used by automated leak tests

To start fresh with your own family data instead, simply skip `npm run seed:sample` and upload your export bundle via `POST /api/v1/ingest/bulk` (see [`docs/methodology/ingest-contract.md`](../../docs/methodology/ingest-contract.md)).
