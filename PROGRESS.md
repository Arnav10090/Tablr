# Tablr Build Progress

Last updated: 2026-12-20

This file records implemented milestones and verification output. M3 remains stopped until this M2 checkpoint is reviewed.

## Milestone status

- **M0 Foundation: complete against local CI parity.** Strict ESLint, Prettier, Vitest, Husky hooks, audit, secret/no-op scans, DB integration checks, build, Playwright/axe, bundle budget and `pnpm ci:local` are configured and pass locally. A hosted GitHub Actions run is pending because no remote is configured.
- **M1 Data and seed: complete.** Six migrations cover core PRD entities and integrity rules. Seed data is deterministic, idempotent and uses local cuisine SVGs. Reusable rolling inventory generation handles IST-to-UTC conversion and blocked/occupied dates.
- **M2 Discovery: implementation started; ready for review with recorded gaps.** Search, SQL availability, URL state, autocomplete, filters, SEO city/cuisine pages, sitemap/robots, and e2e/a11y checks are implemented. See `docs/BUILD_PLAN.md` for partial items and omissions. M3 has not started.
- **M3–M9: not started.**

## Latest local CI-equivalent command results

| Command/check                    | Actual result                                                                                                       |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `pnpm install --frozen-lockfile` | Exit 0; lockfile up to date. pnpm noted ignored esbuild build scripts.                                              |
| `pnpm typecheck`                 | Exit 0; config, UI, DB schema and web typechecks completed.                                                         |
| `pnpm lint`                      | Exit 0; ESLint completed without findings.                                                                          |
| `pnpm format:check`              | Exit 0; “All matched files use Prettier code style!”                                                                |
| `pnpm check:noop-scripts`        | Exit 0; checked 5 package manifests, no placeholders.                                                               |
| `pnpm audit --audit-level high`  | Exit 0; “No known vulnerabilities found”.                                                                           |
| `pnpm secret:scan`               | Exit 0; full history equivalent scan passed before initial commit (0 tracked files then); rerun after commit below. |
| `pnpm test`                      | Exit 0; 5 files, 13 tests passed.                                                                                   |
| Prisma validate                  | Exit 0; schema valid (Prisma prints a config deprecation notice).                                                   |
| `pnpm db:migrate:deploy`         | Exit 0; all 6 migrations applied to clean CI-local DB.                                                              |
| `pnpm db:seed` twice             | Exit 0 both runs; each reported 3 cities and 60 fictional outlets.                                                  |
| `pnpm test:integration`          | Exit 0; 1 file, 12 database tests passed.                                                                           |
| `pnpm build`                     | Exit 0; 11 Next routes generated. Next warns about the optional Next ESLint plugin.                                 |
| `pnpm playwright:install`        | Exit 0.                                                                                                             |
| `pnpm e2e`                       | Exit 0; 8 Playwright tests passed, including axe on home/search/city.                                               |
| `pnpm check:js-budget`           | Exit 0; 111,974 gzip bytes across 7 chunks against 174,080.                                                         |
| `pnpm check:ci-parity`           | Exit 0; all 18 workflow commands match `ci:local` order.                                                            |

These ran locally against Docker PostgreSQL 16/Redis, using a clean isolated `tablr_ci_local` database. GitHub Actions itself has not run yet.

## PRD requirement IDs

- M2: DIS-03, DIS-04, DIS-05, DIS-09, DIS-10 and SEO city/cuisine pages are complete against current tests. DIS-01, DIS-02, DIS-07 and DIS-08 are partial; DIS-06 is P1 and omitted. See `docs/BUILD_PLAN.md` for precise gaps.
- No booking, payment, partner, admin, support, messaging, or review functional requirement IDs are marked complete yet.
- Data-model groundwork covers the PRD 14.3 entities for users/consents, restaurants/outlets, service periods/tables/inventory, booking/event, offers/redemption, payment/refund/settlement, review, notification, loyalty ledger, and audit log.
- Requirement mapping and the exact invariant-to-test table are in `docs/BUILD_PLAN.md`.

## Local services and commands

- PostgreSQL and Redis are in `docker-compose.yml`.
- `pnpm dev` starts the app.
- `pnpm db:migrate:deploy` applies checked-in migrations; `pnpm db:seed` seeds local data.
- `pnpm db:inventory` generates a rolling slot window (default 30 days, configurable 1–90).
- `pnpm ci:local` recreates only `tablr_ci_local` and runs the CI workflow commands in order.
- `pnpm typecheck`, `pnpm lint`, `pnpm format:check`, `pnpm test`, and `pnpm test:integration` run checks.

## Deviations and open questions

- GitHub Actions has not run because this checkout has no remote. Local CI parity passed every listed workflow command.
- M2 has a single-query EXPLAIN record (0.501 ms) but no production-like p95 measurement; budgets remain under 300 ms for discovery/availability and under 200 ms for autocomplete.
- M2 gaps: home recent/upcoming modules are placeholders; DIS-02 needs dish/locality/collection search coverage; cards need distance/rating-count presentation and M3 detail destinations; skeleton loaders are absent. Map view is P1 and omitted.
- Distance uses a city-center approximation; wishlist is browser-local. Prisma config migration and the optional Next ESLint plugin remain maintenance items.
- Provider adapters for OTP, messaging, payments, maps and external services remain future milestone work.
