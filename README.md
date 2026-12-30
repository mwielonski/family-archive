# Family Archive

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![CI](https://github.com/mwielonski/family-archive/actions/workflows/ci.yml/badge.svg)](https://github.com/mwielonski/family-archive/actions/workflows/ci.yml)
[![Node.js 22](https://img.shields.io/badge/node-22.x-339933?logo=node.js&logoColor=white)](https://nodejs.org/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.8-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Cloud Run](https://img.shields.io/badge/Deploy-GCP%20Cloud%20Run-4285F4?logo=googlecloud&logoColor=white)](docs/deployment-gcp.md)

A **private, invite-only, evidence-graded family history web app** — paired with a complete, vendor-agnostic genealogy research playbook.

> [!NOTE]
> This repository contains **code and methodology only** — zero real family data. The database starts **completely empty**, with an optional fictional sample family (`npm run seed:sample`) for local demos and tests.

---

## Feature Overview Deck

### Slide 1 — Step Inside Your Family's Story
![Family Archive — Slide 1: Step Inside Your Family's Story](docs/images/slide-1-overview.jpg)

### Slide 2 — Cinematic, Honest & Yours Alone
![Family Archive — Slide 2: Cinematic, Honest & Yours Alone](docs/images/slide-2-experience.jpg)

---

## What It Includes

| Feature | Description |
| :--- | :--- |
| **Explore (`Circle · Tree · Lifetimes · Map`)** | Viewer-centered fan chart, interactive union/divorce/remarriage family tree, timeline scrubber, and clustered geographic map |
| **People & Stories** | Narrative profiles, primary-source citations, open questions, and **Close Calls** editorial review |
| **Evidence Grading** | Every fact graded (`Established`, `Provisional`, `Lead`, `Conflicted`, `Rejected`) — no unattributed claims |
| **Ask AI & Ancestor Chat** | Grounded Q&A over archive records plus beta, gated historical ancestor simulation |
| **Private Documentary Theater** | Stream an invite-only family documentary MP4 + `.srt` captions via short-lived signed GCS URLs |
| **Admin QA & Privacy Controls** | Invite-only auth (Google + Email Link), beta flags, audit logs, visibility controls, and living-person privacy |

---

## System Architecture

```mermaid
flowchart LR
  U["Invited Family\n(Browser / Mobile)"] -->|HTTPS + Firebase Auth| CR["Cloud Run\n(API + React SPA)"]
  CR --> DB["Cloud SQL\n(PostgreSQL)"]
  CR --> GCS["Private GCS Bucket\n(Signed Read URLs)"]
  CR --> AI["AI Provider\n(Optional Gemini API)"]
  RA["Research Agent\n(Built-in or External)"] -->|"/api/v1/agent/*"| CR
```

## Research → Review → Publish Loop

```mermaid
flowchart LR
  R["1. Research\n(Census, Vitals, Libraries)"] --> G["2. Grade Claims\n(3 Tiers → 5 Grades)"]
  G --> V["3. Automated Lints\n(R1–R10 & SHA-256)"]
  V --> H["4. Human Admin Review\n(R6 Approval Gate)"]
  H --> L["5. Live Private Archive"]
```

---

## Quick Start (3 Steps)

### 1. Clone & Install

```bash
git clone https://github.com/mwielonski/family-archive.git
cd family-archive
npm install
cp .env.example .env
cp archive.config.example.json archive.config.json
# Optional: add GEMINI_API_KEY in .env for Ask AI, Ancestor Chat & Research Agent
```

### 2. Run Locally (Empty Database)

```bash
npm run dev
```

The app starts **clean with zero records**.

### 3. Optional: Load the Fictional Sample Family

Want to click around the UI with invented data (**Vance & Reed** demo family)? With the API running:

```bash
npm run seed:sample
```

See [`samples/demo-family/README.md`](samples/demo-family/README.md) for details.

---

## Verification Commands

```bash
npm run build              # Build @familytree/schema, api, and web
npm test                   # Run schema lints + API invariant & privacy test suite
npm run check:tokens       # Verify semantic design tokens
npm run check:secrets      # Scan repository for accidental secrets
npm run check:private-data # Optional local blocklist scan (gitignored private-blocklist.txt)
```

---

## Documentation Map

| Guide | What You'll Learn |
| :--- | :--- |
| [**Genealogy Research Playbook**](docs/methodology/genealogy-research-playbook.md) | Step-by-step process & free/paid source directory for researching your family |
| [**Evidence Tiers & Grading**](docs/methodology/evidence-tiers.md) | How 3 research tiers map to 5 display grades and privacy rules |
| [**Export Bundle Ingest Contract**](docs/methodology/ingest-contract.md) | JSON/ZIP bundle format, SHA-256 verification, and lint rules (`R1`–`R10`) |
| [**Research Agent Spec**](docs/methodology/research-agent.md) | Vendor-agnostic API contract for connecting a Research Agent to `/api/v1/agent/*` |
| [**Documentary Pipeline**](docs/methodology/documentary-pipeline.md) | Produce cited Ken Burns documentaries with local TTS & subtitles |
| [**Research Prompt Templates**](docs/methodology/prompt-templates.md) | Ready-to-use prompts for person research, conflicts, and scripts |
| [**Deploy to GCP Cloud Run**](docs/deployment-gcp.md) | End-to-end guide to host your own private instance on Google Cloud |
| [**Contributing**](CONTRIBUTING.md) | How to open PRs, run checks, and propose improvements |

---

## License

Released under the [MIT License](LICENSE). All contributors agree to keep real personal/family data out of pull requests.
