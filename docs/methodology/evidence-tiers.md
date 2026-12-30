# Evidence Tiers & Grading Model

Every fact in **Family Archive** is graded — nothing enters the tree unattributed.

## The Three Research Tiers → Five Display Grades

During research, every claim receives one of three source tiers:

| Research Tier | Meaning |
| :--- | :--- |
| `record-verified` | Directly inspected in an original record or faithful image (vital certificate, census page, manifest, directory scan). |
| `family-confirmed` | Stated by a named family member or family-held document (letters, memorial cards, interviews). |
| `open-lead` | Index-only entries, transcriptions, compiled genealogies, memorial websites, or unverified secondary clues. |

In the web UI, those tiers and claim states render as **five display grades**:

| Display Grade | When It Applies |
| :--- | :--- |
| **Established** | Supported by an original record image (`record-verified`) with no unresolved conflict. |
| **Provisional** | Credible family testimony or family-held document (`family-confirmed`), not yet backed by a public record image. |
| **Lead** | Index entry, transcription, online tree, or clue pointing to a record still to be fetched (`open-lead`). |
| **Conflicted** | Two or more sources disagree on a date, place, or relationship — **both** are kept and the *decider record* is named. |
| **Rejected** | Disproven by primary evidence; retained in history with the reason so future researchers do not re-adopt it. |

## Core Invariants Enforced by Code

- **R1 — No sourceless claims:** Every person, union, and claim requires a source citation.
- **R2 — No tier inflation:** Inferences and indexes cannot be marked `record-verified`.
- **R3 — No prices in prose:** Dollar amounts and living-cost estimates are blocked in narrative bios.
- **R5 — Internal stays internal:** Internal research notes never leak to family viewers or public APIs.
- **R6 — Human approval gate:** Proposed edits and research findings never go live without explicit admin approval.
- **R8 — Living-person privacy:** Living individuals show town-level locations and birth year only (no street addresses, no full birth dates).
