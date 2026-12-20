# Release and branch protection checklist

Configure these settings in GitHub (**Settings → Branches → Branch protection rules** for `main`) once the repository is pushed.

## Required branch protection rules (`main`)

- **Require a pull request before merging**
  - Require at least **1 approving review**.
  - Dismiss stale pull request approvals when new commits are pushed.
  - Require review from Code Owners (`.github/CODEOWNERS`).
- **Require status checks to pass before merging**
  - Require branches to be up to date before merging.
  - Required check: **`check`** (from `.github/workflows/ci.yml`).
- **Require conversation resolution before merging** — enabled.
- **Require linear history** (or squash merge with conventional commit title) — enabled.
- **Do not allow bypassing the above settings** — enabled (including administrators where practical).
- **Restrict force pushes and deletions** — block both on `main`.

## Release hygiene

- Never edit an already-applied migration under `packages/db/prisma/migrations/`; always add a new migration.
- Confirm `pnpm ci:local` passes locally if making changes to `.github/workflows/ci.yml` or `scripts/ci-commands.json` (`pnpm check:ci-parity` enforces exact order).
- Run the **Scale Seed & Perf Check** workflow manually before major discovery/search releases and confirm `docs/PERF.md` thresholds remain met:
  - Search with date + party size: `p95 < 300 ms`
  - Autocomplete: `p95 < 200 ms`
  - Home initial JS: `≤ 170 KiB gzip` (174,080 bytes)
- Keep `.env` untracked and rotate any credential immediately if flagged by Gitleaks or `pnpm secret:scan`.
