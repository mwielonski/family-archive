# Research Agent Architecture (Vendor-Agnostic)

Family Archive treats automated research as a **pluggable ecosystem role** — not tied to any specific AI vendor or external chat tool.

## Separation of Layers

```mermaid
flowchart LR
  A["Research Agent\n(Built-in or External)"] -->|POST /api/v1/agent/*| B["Validation & Lints\n(R1–R10, SHA-256)"]
  B --> C["Admin Review Queue\n(Human Approval Gate — R6)"]
  C -->|Approve / Edit / Reject| D["Live Archive DB\n(Postgres + Private GCS)"]
  D --> E["Family Web UI\n(Invite-Only)"]
```

Nothing a Research Agent discovers mutates the live tree directly. Every proposal flows through the same validation, privacy, and human-approval pipeline as family-member contributions.

## API Contract (`/api/v1/agent/*`)

Authenticate agent requests with `Authorization: Bearer agent:<AGENT_SERVICE_ACCOUNT>` and `X-Agent-Key: <AGENT_API_KEY>` (or OIDC identity tokens on Cloud Run).

| Endpoint | Purpose |
| :--- | :--- |
| `POST /api/v1/ingest/bulk` | Submit validated, idempotent export bundles. |
| `GET /api/v1/agent/queue` | Fetch pending family submissions awaiting fact-checking. |
| `POST /api/v1/agent/submissions/:id/validate` | Attach source checks, tier recommendation, and conflict notes. |
| `GET /api/v1/agent/decisions` | Read human admin decisions (approved, edited, rejected) so the agent updates its research loop. |

## Expected Agent Responsibilities

1. **Grade every finding** (`record-verified`, `family-confirmed`, or `open-lead`) — never inflate an index or online tree to primary evidence.
2. **Record negatives** (source searched, date, spelling variants tried, next angle).
3. **Name the decider** whenever two sources conflict.
4. **Respect living-person privacy** (town-level only, birth year only, zero internal notes in family-facing fields).
5. **Emit structured JSON** matching `@familytree/schema` so deterministic CI/lint checks catch errors before a human reviews them.

## Building Your Own Research Agent

You can implement this role with:
- A scheduled Cloud Run Job calling your preferred LLM API with web/archive search tools
- An IDE/CLI coding agent reading and writing structured markdown + JSON exports
- A manual researcher exporting JSON bundles from a spreadsheet or genealogy tool

Because the contract is plain HTTP + JSON Schema, swapping agents requires zero changes to the web app or database.
