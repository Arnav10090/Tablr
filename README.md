# Tablr

Restaurant discovery, table reservation and dining offers platform (India, web-first).

## Quick start

```bash
pnpm install --frozen-lockfile
docker compose up -d postgres redis
pnpm db:migrate:deploy
pnpm db:seed
pnpm dev
```

## Workspace layout

- `apps/web` — Next.js 15 App Router web app & `/api/v1` routes
- `packages/db` — Prisma schema, SQL migrations, deterministic seed, scale seed and inventory generator
- `packages/config` — Validated environment configuration and feature flags
- `packages/ui` — Shared design tokens and UI primitives
- `perf/` — k6 load test scripts against the scale dataset

## Key commands

| Command                 | Purpose                                                              |
| ----------------------- | -------------------------------------------------------------------- |
| `pnpm dev`              | Start the web app in development mode                                |
| `pnpm ci:local`         | Recreate `tablr_ci_local` and run every GitHub CI step locally       |
| `pnpm db:seed`          | Deterministic dev seed (3 cities, 60 outlets, 30 days inventory)     |
| `pnpm db:seed:scale`    | Scale seed (~4,000 outlets, 8 cities, 90 days inventory) — manual/CI |
| `pnpm db:inventory`     | Generate rolling slot inventory window (1–90 days)                   |
| `pnpm test`             | Unit tests (Vitest)                                                  |
| `pnpm test:integration` | Database integrity and live-availability integration tests           |
| `pnpm e2e`              | Playwright E2E, axe accessibility and local p95 tests                |

## Running CI on GitHub

1. Push the repository to GitHub with `main` as the default branch.
2. GitHub Actions automatically runs [`.github/workflows/ci.yml`](.github/workflows/ci.yml) on every `push` and `pull_request`:
   - Provisions PostgreSQL 16 and Redis 7 service containers.
   - Runs Gitleaks secret scanning over full Git history (`fetch-depth: 0`).
   - Runs `pnpm install --frozen-lockfile`, `typecheck`, `lint`, `format:check`, `check:noop-scripts`, `audit --audit-level high`, `secret:scan`, unit tests, `prisma validate`, `db:migrate:deploy`, idempotent double `db:seed`, DB integration tests, production `build`, Playwright E2E + axe checks, `check:js-budget`, and `check:ci-parity`.
3. The scale seed workflow ([`.github/workflows/scale-seed.yml`](.github/workflows/scale-seed.yml)) stays out of PR/push CI. Run it manually from the **Actions** tab (**Scale Seed & Perf Check → Run workflow**), or let it run on its nightly cron schedule (`0 20 * * *` UTC / 01:30 IST).
4. See [docs/RELEASE.md](docs/RELEASE.md) for recommended branch protection rules before opening team PRs.
