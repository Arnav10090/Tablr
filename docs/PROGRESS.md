# Tablr Build Progress

Last updated: 2026-12-20

This file records implemented milestones, real command outputs, test failures encountered, and open items. Stopped for review after **Part A (M4.1b hardening, `b41301c`–`43766b2`)** and **Part B (M4.2 reservation primitives & contention benchmark)**; **M4.3–M4.7 have not started**.

## Milestone status

- **M0 Foundation: complete.**
- **M1 Data and seed: complete.** 14 migrations now applied cleanly (13 through M4.1 + `20261221040000_booking_engine_hardening`).
- **M2 Discovery + Part A review fixes (A1–A6): complete and committed.**
  - A1 (`8b9fccf`): `DISABLE_SEARCH_CACHE` bypass flag, `SharedArray` 5,500-query skewed `diverse` k6 suite, `X-Cache` counters on search and autocomplete, `p(99)` enabled, deferred `Photo`/`OutletCuisine` laterals (`10.08 → 5.06 ms`, `-47.0%` buffers), `connection_limit=5` in Compose perf profile, and rewritten honest `docs/PERF.md`.
  - A2 (`150fa1e`): `fillfactor = 75` migration on `SlotInventory`, full HOT-update A/B (`94.3% / 761.3 upd/s → 100.0% / 5,694.0 upd/s`, `+32.7%` heap), and 50-worker / 5-row `SELECT ... FOR UPDATE` contention benchmark (`1,208.2 txn/s`, p50/p95/p99 `22.31 / 110.81 / 146.94 ms`, `0` deadlocks/errors).
  - A3 (`3a7be85`): `pruneExpiredSlotInventory` (`pnpm db:inventory:prune`), daily `.github/workflows/inventory-retention.yml`, queue hook in `docs/SCHEMA.md`, sequential integration test config (`fileParallelism: false`), `retention.integration.test.ts`, and 4,000/20,000-outlet growth math + partitioning trigger in `docs/DECISIONS.md`.
  - A4 (`c24c7dd`, `aee71b5`): 2-decimal coordinate rounding in URLs (`middleware.ts` 307 redirect, `LocationPicker`), Redis cache keys, and cached SQL Haversine; precise browser geolocation kept solely in client memory (`client-location.ts` + `LiveDistance`); coordinate keys redacted in `logger.ts`.
  - A5 (`3e2cfaa`): Playwright wall-clock latency assertions removed and replaced with functional assertions; `retries: 0` set in `playwright.config.ts`.
  - A6 (`4079ac6`): `.github/workflows/ci.yml` and `.github/workflows/scale-seed.yml` hardened with least-privilege permissions, concurrency, Playwright browser cache, `--health-start-period`, timeouts, and `NODE_OPTIONS`.
- **M3 Restaurant page (Part B: RES-01 to RES-06, RES-08, RES-10; REV-06): complete.**
  - Server-rendered `/restaurants/[city]/[slug]`, canonical/OG/schema.org JSON-LD matching visible content, accessible 5-photo lightbox, zoomable menu viewer, sticky booking widget (mobile bottom sheet) backed by uncached `/api/v1/restaurants/[outletId]/availability` (`no-store, max-age=0`), `/checkout` stub (`noindex`), offers with full terms, policies block, reviews summary/filters with Bayesian recency-weighted rating (`C = 4.0`, `m = 10`, `H = 180d`), data-derived trust badges, `MapProvider` static placeholder, updated discovery/home/collection/sitemap links, and 8 new Playwright tests + axe checks.
- **M4 Part A — Amended design document (`2e00636`): complete.**
  - Applied all 12 review amendments to `docs/BOOKING_ENGINE.md` and recorded them (including PRD §14.2 and `ACC-03` deviations, MVP per-slot pacing capacity model + partner UI copy, growth math + cold archival path, migration ordering, resolved policy defaults, and Legal open question) in `docs/DECISIONS.md`.
- **M4.1 — Schema foundation, `@tablr/booking-engine` core, and ESLint rule: complete, ready for review.**
  - Added standalone enum migration `20261221020000_payment_status_partially_refunded` and additive migration `20261221030000_booking_engine_foundation` (defaults/backfills, `NOT VALID` → `VALIDATE CONSTRAINT`, `IdempotencyKey` composite PK `(userId, endpoint, key)`, `BookingEvent` and `Payment` FKs `ON DELETE RESTRICT`, `SlotHold`, `OutboxEvent`, `PaymentWebhookEvent`, `ReconciliationRun`, `ReconciliationMismatch`, `PartnerStrike`, new columns on `SlotInventory`/`Booking`/`BookingEvent`/`IdempotencyKey`/`Payment`/`Refund`/`Outlet`/`User`, no indexes on mutable `SlotInventory` columns).
  - Updated `packages/db/prisma/slot-inventory-generator.ts` to default `onlineCap` to **70%** (`Outlet.onlineSharePct ?? 70`) for newly generated rows only. (`seed-scale.ts` retains hard-coded `28/36` for reproducibility against prior `docs/PERF.md` runs.)
  - Created `@tablr/booking-engine` (`packages/booking-engine`) with zero runtime dependencies: `types.ts`, `state-machine.ts` (single transition table incl. `PENDING_PARTNER → CANCELLED_BY_DINER`, actor perms, guards, optimistic version check, `BookingEvent` / `NOTE` builders, `InvalidTransitionError`, `VersionConflictError`), `refund.ts` (pure integer-paise math using `ceil(paid / 2)` and `retained = paid - refund`), `booking-code.ts` (8-char unambiguous 31-char alphabet excluding `0, O, 1, I, L` via `crypto.randomInt`), and `clock.ts` (`getDbUtcNow` using `timezone('UTC', now())::timestamp(3)`).
  - Added custom ESLint rule `tablr/no-direct-booking-status-update` (`scripts/eslint-rules/no-direct-booking-status-update.mjs`), enabled repo-wide and exempted only for `packages/booking-engine/src/state-machine.ts`.
  - Updated `docs/SCHEMA.md`. No reservation, hold, payment, webhook, or API routes were implemented.
- **M4.1b — Hardening (`b41301c`–`43766b2`): complete.**
  - New migration `20261221040000_booking_engine_hardening`: backfilled and dropped temporary defaults on 9 columns (`Booking.bookingKind`/`turnMinutes`/`freeCancelHours`/`cancellationPolicySnapshot`, `BookingEvent.eventType`/`actorRole`/`bookingVersion`, `IdempotencyKey.status`, `Payment.purpose`); backfilled `Booking.bookingCode` (31-char unambiguous alphabet) and set `NOT NULL`; dropped `Booking.holdExpiresAt` and `Booking.partnerDeadlineAt`; dropped orphaned global unique index `Booking_idempotencyKey_key` caught by `prisma migrate diff`; added `Booking_state_machine_guard` (`BEFORE UPDATE`), `BookingEvent_booking_version_mutation_key`, `DEFERRABLE INITIALLY DEFERRED` `Booking_require_event_insert`/`update` triggers, `Refund_ceiling_guard` (`BEFORE INSERT OR UPDATE` to avoid `FOR KEY SHARE → FOR UPDATE` upgrade deadlocks), `Payment_captured_fields_check`, `Refund.bookingId NOT NULL`, partial indexes on `OutboxEvent` (`PROCESSING`/`PUBLISHED`) and `PaymentWebhookEvent` (`RECEIVED`/`FAILED`), `IdempotencyKey_expiresAt_idx`, `PartnerStrike_bookingId_reasonCode_key`, and `SlotInventory_onlineCap_nonnegative_check`.
  - Extended `tablr/no-direct-booking-status-update` ESLint lint aid to `updateMany`, `upsert`, `createMany`, `createManyAndReturn`, and nested Prisma relation writes. Updated discovery/availability SQL and `loader.ts` to exclude `isBlocked`/`isStopSell`, updated `pruneExpiredSlotInventory` to exclude `SlotHold` references, verified zero regression via `tablr_scale` discovery `EXPLAIN` (warm `3.73–3.79 ms`, `shared hit=2,686`).
  - Added `pnpm check:schema-drift` (shadow DB `prisma migrate diff --exit-code`) to `ci:local` and `.github/workflows/ci.yml` (`19/19` parity), `.husky/pre-push` hook, `pnpm test:matrix` generating `docs/TEST_MATRIX.md`, and honesty correction in `docs/DECISIONS.md` on `NOT VALID` + `VALIDATE` inside one transaction.
- **M4.2 — Reservation primitives & contention benchmark: complete, ready for review.**
  - Added driver-agnostic modules in `@tablr/booking-engine` (zero runtime dependencies): `errors.ts` (domain errors + `40P01`/`40001`/`55P03`/`23514` classification), `tx.ts` (`withBookingTransaction` with `SET LOCAL` timeouts, scoped `{ query }` client, jittered retry `[20,60]`/`[40,120]` within `600 ms` wall budget, injectable clock/random), `locks.ts` (`LOCK_TIER` + `lockSlotsInOrder`), and `reservation.ts` (single conditional `UPDATE` `reserveCovers`, `confirmHeldToBooked`, `releaseHeld`, `releaseBooked`, `adjustBooked`, read-only `diagnoseReservationFailure`).
  - Added `pg` and `@types/pg` to `@tablr/db` (`packages/db/src/pg-adapter.ts` with `createPgSqlPool` + `createPrismaSqlClient`) and `pgbouncer` (`edoburu/pgbouncer:v1.23.1-p3`, `pool_mode = transaction`) under Compose profile `pooler`, wired into `scripts/ci-local.mjs`.
  - Extended `packages/db/prisma/bench-slot-inventory.ts` with guarded `conditional-update` mode (`tablr_scale` or `*_bench` only; safe transactional `TRUNCATE` preserving all 12,000 `Review` rows) and executed full 50/200-worker × 1/5/50-row matrix, direct vs PgBouncer, `pg` vs Prisma driver comparison, and round-trip isolation probe (recorded in `docs/PERF.md` and `docs/DECISIONS.md`).
- **M4.3–M4.7 & M5–M9 implementation: not started.**

## Baseline verification (`pnpm ci:local` before Part A/B, exit 0 in 3m20s)

- Initial `pnpm ci:local` run exited 1 on `prettier --check .` due to uncommitted formatting issues and 3 duplicated rows in `docs/DECISIONS.md` from the prior session.
- After removing those 3 duplicate rows and running Prettier on `docs/DECISIONS.md`, `pnpm ci:local` exited 0 (3m20s): 11 migrations, 11 unit files / 44 tests, 2 integration files / 17 tests (14.44s), 21 Playwright tests (55.0s), JS budget `112,525` / `174,080` bytes, CI parity `18/18`.

## Latest M4.1 verification results (`pnpm ci:local` on clean `tablr_ci_local`, exit 0 in 3m10s)

| Command/check                    | Actual result                                                                                                                                                                                                                    |
| -------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm install --frozen-lockfile` | Exit 0 (1.5s); all 6 workspace projects; lockfile up to date.                                                                                                                                                                    |
| `pnpm typecheck`                 | Exit 0; `@tablr/booking-engine`, `@tablr/config`, `@tablr/ui`, `@tablr/db` (`prisma validate`), and `@tablr/web` passed.                                                                                                         |
| `pnpm lint`                      | Exit 0; 0 errors, 0 warnings (including `tablr/no-direct-booking-status-update`).                                                                                                                                                |
| `pnpm format:check`              | Exit 0; "All matched files use Prettier code style!"                                                                                                                                                                             |
| `pnpm check:noop-scripts`        | Exit 0; 6 package manifests checked, no placeholders.                                                                                                                                                                            |
| `pnpm audit --audit-level high`  | Exit 0; "No known vulnerabilities found".                                                                                                                                                                                        |
| `pnpm secret:scan`               | Exit 0; 147 tracked files and full Git history checked with no matches.                                                                                                                                                          |
| `pnpm test`                      | Exit 0; **16 files, 66 tests passed** in 2.18s (includes `state-machine` 8, `refund` 4, `booking-code` 3, `clock` 3, `eslint-rule` 3, `slot-inventory-generator` 8, plus existing 37 web/config/ui tests).                       |
| `pnpm db:migrate:deploy`         | Exit 0; **13 migrations applied cleanly** (including `20261221020000_payment_status_partially_refunded` and `20261221030000_booking_engine_foundation`).                                                                         |
| `pnpm db:seed` twice             | Exit 0 both runs; 3 cities and 60 fictional outlets each.                                                                                                                                                                        |
| `pnpm test:integration`          | Exit 0; **4 files, 25 tests passed** in 28.14s (`m4-schema.integration.test.ts` 7/341ms, `schema.integration.test.ts` 14/17,772ms, `m4-migration-smoke.integration.test.ts` 1/7,366ms, `retention.integration.test.ts` 3/145ms). |
| `pnpm build`                     | Exit 0; 14 routes generated (`Middleware 34.4 kB`).                                                                                                                                                                              |
| `pnpm e2e`                       | Exit 0; 21 Playwright tests passed in 31.4s (`retries: 0`, axe 0 serious/critical on 5 routes).                                                                                                                                  |
| `pnpm check:js-budget`           | Exit 0; `112,525` gzip bytes across 7 chunks (budget `174,080`).                                                                                                                                                                 |
| `pnpm check:ci-parity`           | Exit 0; all 18 workflow commands match `ci:local` order.                                                                                                                                                                         |

## Latest M4.1b + M4.2 verification results (`pnpm ci:local` on clean `tablr_ci_local`, exit 0 in 2m21s)

| Command/check                                  | Actual result                                                                                                                                                                                           |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm install --frozen-lockfile`               | Exit 0 (877ms); all 6 workspace projects; lockfile up to date.                                                                                                                                          |
| `pnpm typecheck`                               | Exit 0; `@tablr/booking-engine`, `@tablr/config`, `@tablr/ui`, `@tablr/db` (`prisma validate`), and `@tablr/web`.                                                                                       |
| `pnpm lint`                                    | Exit 0; 0 errors, 0 warnings.                                                                                                                                                                           |
| `pnpm format:check`                            | Exit 0; "All matched files use Prettier code style!"                                                                                                                                                    |
| `pnpm check:noop-scripts`                      | Exit 0; 6 package manifests checked.                                                                                                                                                                    |
| `pnpm audit --audit-level high`                | Exit 0; "No known vulnerabilities found".                                                                                                                                                               |
| `pnpm secret:scan`                             | Exit 0; 171 tracked files and full Git history checked.                                                                                                                                                 |
| `pnpm test`                                    | Exit 0; **17 files, 73 tests passed** in 1.49s (includes `tx.test.ts` 6, `eslint-rule.test.ts` 4, `state-machine` 8, `refund` 4, `booking-code` 3, `clock` 3, `slot-inventory-generator` 8).            |
| `pnpm --filter @tablr/db exec prisma validate` | Exit 0.                                                                                                                                                                                                 |
| `pnpm check:schema-drift`                      | Exit 0; "No difference detected." via shadow database `prisma migrate diff --exit-code`.                                                                                                                |
| `pnpm db:migrate:deploy`                       | Exit 0; **14 migrations applied cleanly** (incl. `20261221040000_booking_engine_hardening`).                                                                                                            |
| `pnpm db:seed` twice                           | Exit 0 both runs; 3 cities and 60 fictional outlets each.                                                                                                                                               |
| `pnpm test:integration`                        | Exit 0; **6 files, 43 tests passed** in 28.08s (`schema` 14/12,976ms, `m4-reservation` 8/6,140ms, `m4-migration-smoke` 1/4,400ms, `m4-hardening` 10/1,902ms, `m4-schema` 7/250ms, `retention` 3/102ms). |
| `pnpm build`                                   | Exit 0; 14 routes (`Middleware 34.4 kB`).                                                                                                                                                               |
| `pnpm e2e`                                     | Exit 0; 21 Playwright tests passed in 9.8s (`retries: 0`, axe 0 serious/critical on 5 routes).                                                                                                          |
| `pnpm check:js-budget`                         | Exit 0; `112,525` gzip bytes across 7 chunks (budget `174,080`).                                                                                                                                        |
| `pnpm check:ci-parity`                         | Exit 0; **19/19** workflow commands match `ci:local` order.                                                                                                                                             |
| `pnpm test:matrix`                             | Exit 0; generated `docs/TEST_MATRIX.md` (**137 tests**: 73 unit + 43 integration + 21 e2e).                                                                                                             |

## Key benchmark results (see `docs/PERF.md` for full tables)

- **M4.2 `conditional-update` (`50 × 5` counter-only, `pool=52`, `pg` vs Prisma vs baseline `1,208.2 / 110.81 ms`):** `pg` = `1,021.5 txn/s` (`p95 136.14 ms`, `poolWait p95 0.04 ms`, HOT `96.5%`); Prisma = `1,055.6 txn/s` (`p95 140.91 ms`, HOT `96.9%`). **MISS** on §15.2 criterion #1 — diagnostic proved 3 extra `SET LOCAL` round-trips (`1,083.3 → 1,351.9 txn/s` when batched) and `Outlet`/`BlockedDate`/`updatedAt` predicates (`→ 1,864.2 txn/s`, `p95 93.42 ms` bare vs `1,542.9 / 111.54 ms` baseline).
- **M4.2 `full` shape (`pg`, `0` drift / `0` deadlocks):** `50 × 50` direct = **`713.2 txn/s`, `p95 137.22 ms`** (**PASS**); `200 × 50` PgBouncer (`pool=25`) = **`660.3 txn/s`, `p95 370.00 ms`, `55P03 = 0%`** (**PASS**); `200 × 1` PgBouncer (`pool=25`) = **`203.4 txn/s`, `max 2,189.50 ms`, `0` errors** (**PASS**). (Direct `pool=80` with PgBouncer idle backends left open hit `sorry, too many clients already`; with PgBouncer stopped, `200 × 1` direct hit `2` `statement_timeout` errors and `p95 1,873.05 ms`.)

- **Cache-enabled 4 replicas, hot query set:** `stress` pre-warmed = **`1,757.3 req/s`**, search `X-Cache` **99.5% HIT / 0.3% COALESCED / 0.2% MISS** (p50/p95/p99 `40.27 / 238.19 / 550.06 ms`); `realistic` = **`94.9 req/s`**, search **97.4% HIT / 2.6% MISS** (human-paced, not proof of 2,000 RPS).
- **Cache-enabled 4 replicas, `diverse` (5,500 distinct skewed queries):** `607.3 req/s`, search **52.7% HIT / 1.5% COALESCED / 45.8% MISS**, p50/p95/p99 `103.39 / 1,957.19 / 2,509.40 ms` (**FAIL** on single laptop).
- **Cold path (`DISABLE_SEARCH_CACHE=true`, 100% `BYPASS`, `MODE=diverse`):**
  - 1 replica, 50 VUs: search p95 `250.74 → 185.21 ms` (**PASS**), AC p95 `129.28 ms` (**PASS**).
  - 4 replicas, 50 VUs: search p95 `514.16` (**FAIL**) → **`286.96 ms` (PASS)**, AC p95 `131.06 ms` (**PASS**).
  - 1 replica / 4 replicas, 200 VUs: search p95 `616.65 ms` / `1,962.43 ms` (**FAIL** — single-DB saturation).
- **`SlotInventory` `fillfactor = 75` & contention (`tablr_scale`, 5.04M rows):**
  - HOT update (freshly packed): `94.3% / 761.3 upd/s` → **`100.0% / 5,694.0 upd/s`**, heap `605.8 → 803.6 MiB (+32.7%)`.
  - Contention (50 workers × 40 txns on 5 rows, `SELECT ... FOR UPDATE`): **`1,208.2 txn/s`**, p50/p95/p99 `22.31 / 110.81 / 146.94 ms`, avg/max lock waiters `37.0 / 45`, `0` errors/deadlocks.

## Test failures encountered in recent runs and fixes (A5)

1. `apps/web/e2e/discovery.spec.ts` › `discovery availability query stays within its p95 budget` — failed in prior run (`571.70 ms`) and initial baseline of this session (`611.95 ms` vs `< 300 ms`) under 6 parallel Playwright workers. **Fix:** removed wall-clock latency assertions from Playwright and replaced them with functional assertions (HTTP status, non-empty `nextSlots`, `Cache-Control` / `X-Cache` headers, 400 validation); latency checks live strictly in `perf/discovery.k6.js`.
2. `packages/db/tests/integration/schema.integration.test.ts` › `keeps seeding idempotent` — failed once (`[62, 300, 25203, 180]` vs `[61, 300, 25201, 180]`) when Vitest ran `retention.integration.test.ts` in parallel against the same `tablr_ci_local` database. **Fix:** set `fileParallelism: false` in `vitest.integration.config.ts`.
3. `apps/web/e2e/discovery.spec.ts` › `shareable search URL rounds precise coordinates to 2 decimals` — failed once (`21.145823` stayed unredirected, Next 15 threw `transformAlgorithm is not a function` calling `redirect()` inside streaming SSR page). **Fix:** moved the 307 coordinate-rounding redirect into `apps/web/src/middleware.ts`.
4. `apps/web/e2e/restaurant.spec.ts` (first M3 run) — 4 failures caught real bugs immediately:
   - `booking widget slots match...`: Playwright strict mode saw 2 `meta[name="robots"]` nodes after client `<Link>` navigation (`head` had `noindex, nofollow`, streaming `body` still had prior page's `index, follow`). Fixed test to check `head meta[name="robots"]` and direct SSR HTML of `/checkout`.
   - `gallery lightbox... work via keyboard`: `Escape` did not restore focus to the hero trigger button. Fixed `Escape` handlers in `photo-gallery.tsx` and `menu-viewer.tsx`.
   - `axe accessibility check` (×2 routes): `label-content-name-mismatch` on `.res-menu-card`. Removed overriding `aria-label` so visible caption text matches the accessible name.
5. `packages/booking-engine/tests/eslint-rule.test.ts` (first M4.1 run) — `flags raw SQL updating Booking.status` returned `0` matches because `\b` before `"` failed after whitespace. **Fix:** replaced `\b` with `(?<![\w"])` and bounded the `SET` clause before `WHERE`/`RETURNING`/`;`, then added multi-column and unquoted SQL test cases.
6. First M4.1 `pnpm typecheck` failed on `node:crypto` missing types in `@tablr/booking-engine`. **Fix:** added `@types/node` to `packages/booking-engine/package.json` `devDependencies`.

## Hosted CI items that cannot be verified locally (A6)

- Actual `ubuntu-latest` Playwright OS dependency installation (`install --with-deps`) and `~/.cache/ms-playwright` cache hit/restore behavior.
- `gitleaks/gitleaks-action@v2` license requirement (organization repos require a `GITLEAKS_LICENSE` secret; personal repos do not).
- `scale-seed.yml` wall-clock runtime (estimated 15–25 min on 2–4 vCPU runner vs 559.6 s on 12-CPU host; timeout raised to 45 min) and runner disk headroom.
- `inventory-retention.yml` remote execution against a configured `DATABASE_URL` secret.
- GitHub branch protection enforcement documented in `docs/RELEASE.md`.

## Deviations and open questions

- DIS-01 upcoming-booking card remains a signed-out placeholder until M4+; DIS-06, RES-07, and RES-09 are P1 and omitted.
- Next 15's built-in `next build` lint check prints the monorepo flat-config plugin warning, while `pnpm lint` runs `@next/eslint-plugin-next@15.5.31` with 0 errors and 0 warnings.
- `perf/discovery.k6.js` `diverse` run shows Redis caching alone is insufficient when miss rates reach ~46% against one local Postgres container; production needs PgBouncer, sized DB/read replicas (or OpenSearch per PRD §14.1), and multi-node load testing.
