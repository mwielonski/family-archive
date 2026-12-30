# Contributing to Family Archive

Thank you for helping improve **Family Archive**!

## Privacy Rule (Non-Negotiable)

Never include **real personal data**, private family records, email addresses, API keys, or cloud project IDs in commits, screenshots, issues, or pull requests. Use the fictional **Vance & Reed** demo dataset (`npm run seed:sample`) for all testing and screenshots.

## Pull Request Workflow

1. **Fork** the repository (or create a branch if you are an approved collaborator).
2. Run all local checks before opening a PR:
   ```bash
   npm run build
   npm test
   npm run check:tokens
   npm run check:secrets
   ```
3. Open a **Pull Request** against `main`.
4. All PRs require:
   - Passing CI checks (`build`, `test`, `check:tokens`, `check:secrets`)
   - Approval from `@mwielonski` (enforced via `.github/CODEOWNERS` and branch protection)

## Code Style & Architecture

- Keep UI changes aligned with the semantic design tokens (`apps/web/src/design/tokens.ts`).
- Keep research tooling **vendor-agnostic** via `/api/v1/agent/*` rather than coupling to a single AI provider.
- Update documentation under `docs/` when adding endpoints, config keys, or workflows.
