# Build plan

P0 requirement coverage is mapped to milestones below. Checkboxes track completion at requirement level; implementation in M0/M1 provides foundation/data support and does not claim later feature delivery.

## Milestones

- [x] **M0 Foundation** — Workspace, tooling, CI, containers, tokens, base layout, health endpoint, error handling, structured logging, validated config and feature flags.
- [x] **M1 Data and seed** — Core PRD entities, PostgreSQL schema/migrations (11 migrations applied cleanly), deterministic seed for 3 cities and 60 fictional restaurants with inventory, blocked/full demo days, review photos, and related content.
- [x] **M2 Discovery + Part A review fixes** — Search, SQL availability (20-outlet fetch, deferred `Photo`/`OutletCuisine` laterals), deterministic `id ASC` pagination, Redis list cache + coalescing (`TTL <= 30s`), `DISABLE_SEARCH_CACHE` bypass flag, skewed 5,500-query `diverse` k6 suite with `X-Cache` ratios, cold-path 50-VU/200-VU benchmarks, `SlotInventory` `fillfactor = 75` + contention benchmark, batched retention script/workflow/tests, 2-decimal location privacy + client-memory distance + log redaction, Playwright wall-clock assertions removed, and GitHub CI workflows hardened.
- [x] **M3 Restaurant page (ready for review)** — Server-rendered `/restaurants/[city]/[slug]`, canonical/OG/schema.org JSON-LD (aligned strictly to visible ratings/reviews), accessible 5-photo lightbox, zoomable menu photo viewer, sticky live booking widget (mobile bottom sheet) reading uncached PostgreSQL inventory (`no-store, max-age=0`), `/checkout` stub (`noindex`), offers with full terms, policies block, reviews summary with REV-06 recency-weighted Bayesian rating, and data-derived RES-10 trust badges. M4 has not started.
- [ ] **M4 Booking engine** — Part A design amended (`2e00636`); **M4.1 complete** (schema foundation, 13 migrations, `@tablr/booking-engine` core, ESLint rule); **M4.1b complete** (hardening migration `20261221040000`, DB backstops, read flags, schema drift CI, pre-push hook, `TEST_MATRIX.md`, 14 migrations); **M4.2 complete** (reservation primitives, `pg` adapter, PgBouncer pooler profile, contention benchmark + driver comparison). **M4.3–M4.7 not started.**
- [ ] **M5 Checkout/payments** — Offer rules, deposits, payment adapter, messages and confirmation.
- [ ] **M6 Booking management** — My Bookings, modify/cancel, reminders and Table Promise.
- [ ] **M7 Partner dashboard** — Onboarding, inventory, reservation book and operations.
- [ ] **M8 Reviews/admin** — Verified reviews, moderation, admin, audit and RBAC.
- [ ] **M9 Hardening** — Accessibility, performance, security, analytics and runbooks.

## P0 requirements by milestone

- **M0/M1 platform groundwork**
- [ ] ACC-01, ACC-03, ACC-04, ACC-05, ACC-07, ACC-09
- [x] DIS-02, DIS-03, DIS-04, DIS-05, DIS-07, DIS-08, DIS-09, DIS-10 (DIS-01 partial: upcoming-booking card placeholder until M4+)
- [x] RES-01, RES-02 (photo menus), RES-03, RES-04, RES-05, RES-06, RES-08, RES-10 (RES-07 and RES-09 are P1; omitted)
- [ ] BK-01, BK-02, BK-03, BK-04, BK-05, BK-06, BK-07, BK-08, BK-09 (window/cutoff enforcement wired on restaurant availability reads), BK-10, BK-11 (cache ceiling + live uncached reads enforced), BK-12
- [ ] PAY-01 (P0 types), PAY-02, PAY-03, PAY-04, PAY-05, PAY-06, PAY-07, PAY-08, PAY-09
- [ ] MNG-01, MNG-02, MNG-03, MNG-04, MNG-05, MNG-07
- [ ] CHK-01, CHK-02, CHK-05
- [ ] REV-01, REV-02, REV-03, REV-05, REV-07 (`REV-06` Bayesian recency-weighted pure function implemented in M3)
- [ ] PER-04
- [ ] PTR-01, PTR-02, PTR-03, PTR-04, PTR-05, PTR-06, PTR-07, PTR-09, PTR-11, PTR-12, PTR-13
- [ ] ADM-01, ADM-02, ADM-03, ADM-04, ADM-05, ADM-07, ADM-09
- [ ] SUP-01, SUP-02, SUP-03
- [ ] NTF-01, NTF-02, NTF-03, NTF-04

## Part A + Part B (M3) verification checkpoint

`pnpm ci:local` exited 0 (2m3s) on a clean recreated `tablr_ci_local` database:

- `pnpm install --frozen-lockfile`: exit 0 (1.0s; lockfile up to date; pnpm warning on ignored `esbuild` build scripts).
- `pnpm typecheck`: exit 0 (config, UI, DB `prisma validate`, web `tsc --noEmit`).
- `pnpm lint`: exit 0 (0 errors, 0 warnings).
- `pnpm format:check`: exit 0 ("All matched files use Prettier code style!").
- `pnpm check:noop-scripts`: exit 0 (5 package manifests checked).
- `pnpm audit --audit-level high`: exit 0 (0 vulnerabilities).
- `pnpm secret:scan`: exit 0 (126 tracked files and full Git history checked).
- `pnpm test`: exit 0 (11 files, 44 tests — includes `rating.test.ts`, `hours.test.ts`, `trust-badges.test.ts`, `structured-data.test.ts`, updated `geo.test.ts`, `logger.test.ts`, `search-cache.test.ts`, `config.test.ts`).
- `pnpm db:migrate:deploy`: exit 0 (11 migrations applied, including `20261221000000_slot_inventory_fillfactor` and `20261221010000_restaurant_page_fields`).
- `pnpm db:seed` (twice): exit 0 both runs (3 cities, 60 fictional outlets).
- `pnpm test:integration`: exit 0 (2 files, 17 tests run sequentially with `fileParallelism: false`: `schema.integration.test.ts` 14/14, `retention.integration.test.ts` 3/3).
- `pnpm build`: exit 0 (14 routes generated including `/restaurants/[city]/[slug]`, `/api/v1/restaurants/[outletId]/availability`, `/checkout`, dynamic `/sitemap.xml`, and `Middleware 34.4 kB`).
- `pnpm e2e`: exit 0 (21 Playwright tests passed, `retries: 0`, zero wall-clock latency assertions, axe 0 serious/critical across `/`, `/search?city=nagpur`, `/nagpur/restaurants`, `/restaurants/nagpur/nagpur-table-4`, `/restaurants/nagpur/nagpur-table-1`).
- `pnpm check:js-budget`: exit 0 (`112,525` gzip bytes of `174,080`).
- `pnpm check:ci-parity`: exit 0 (`18/18` workflow commands match `ci:local`).

### M3 Restaurant page requirement status

| Requirement | Status   | Evidence                                                                                                                                                                                                                                                                       |
| ----------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| RES-01      | Complete | `/restaurants/[city]/[slug]` renders name, 5-photo accessible lightbox with alt text, cuisines, cost for two, rating/count, address, `MapProvider` static placeholder, directions link, IST opening hours + open-now status, amenities, highlights, about text, FSSAI license. |
| RES-02      | Complete | Photo menu section with accessible zoomable viewer (`100%–250%`, Escape closes and restores focus). Structured menu items remain P1.                                                                                                                                           |
| RES-03      | Complete | Sticky desktop booking widget / mobile bottom sheet fetching uncached live slots (`no-store, max-age=0`), Instant vs Request badges, `/checkout` stub (`noindex`), blocked/closed/fully-booked/BK-09 messages with alternative dates.                                          |
| RES-04      | Complete | Offers section displays minimum spend, max discount cap, IST validity, and full terms before booking.                                                                                                                                                                          |
| RES-05      | Complete | Reviews summary with distribution bars, sub-ratings, recent reviews, photo reviews, and filters (`All`, `5★`, `4★`, `3★ & below`, `With photos`).                                                                                                                              |
| RES-06      | Complete | Policies block covers cancellation, deposit (integer paise rendered in INR), dress code, children, outside food, and max party size.                                                                                                                                           |
| RES-07 (P1) | Skipped  | Deferred per prompt ("RES-07 only if time permits").                                                                                                                                                                                                                           |
| RES-08      | Complete | Canonical URL, metadata, Open Graph tags, dynamic `/sitemap.xml` with live outlet URLs, and schema.org `Restaurant` JSON-LD emitting `AggregateRating`/`Review` matching visible content exactly.                                                                              |
| RES-09 (P1) | Skipped  | Explicitly skipped per prompt.                                                                                                                                                                                                                                                 |
| RES-10      | Complete | `deriveTrustBadges` computes Instant Confirmation, Table Promise, and Verified Listing from DB fields (booking mode, `honorRatePct >= 97%`, verification status).                                                                                                              |
| REV-06      | Complete | `computeBayesianRating` pure function (`C = 4.0`, `m = 10`, half-life `H = 180d`) tested in `rating.test.ts` and documented in `docs/DECISIONS.md`.                                                                                                                            |

## M4.1 checkpoint verification

`pnpm ci:local` exited 0 (3m10s) on a clean recreated `tablr_ci_local` database:

- `pnpm install --frozen-lockfile`: exit 0 (1.5s; 6 workspace projects; lockfile up to date).
- `pnpm typecheck`: exit 0 (`@tablr/booking-engine`, `@tablr/config`, `@tablr/ui`, `@tablr/db`, `@tablr/web`).
- `pnpm lint`: exit 0 (0 errors, 0 warnings; includes `tablr/no-direct-booking-status-update`).
- `pnpm format:check`: exit 0.
- `pnpm check:noop-scripts`: exit 0 (6 package manifests checked).
- `pnpm audit --audit-level high`: exit 0 (0 vulnerabilities).
- `pnpm secret:scan`: exit 0 (147 tracked files and full Git history).
- `pnpm test`: exit 0 (**16 files, 66 tests**, 2.18s).
- `pnpm db:migrate:deploy`: exit 0 (**13 migrations**, incl. `20261221020000_payment_status_partially_refunded` and `20261221030000_booking_engine_foundation`).
- `pnpm db:seed` (twice): exit 0 both runs (3 cities, 60 fictional outlets).
- `pnpm test:integration`: exit 0 (**4 files, 25 tests**, 28.14s: `m4-schema` 7, `schema` 14, `m4-migration-smoke` 1, `retention` 3).
- `pnpm build`: exit 0 (14 routes, `Middleware 34.4 kB`).
- `pnpm e2e`: exit 0 (21 Playwright tests, 31.4s, `retries: 0`, axe 0 serious/critical).
- `pnpm check:js-budget`: exit 0 (`112,525` gzip bytes of `174,080`).
- `pnpm check:ci-parity`: exit 0 (`18/18` workflow commands match `ci:local`).

## M4.1b + M4.2 checkpoint verification

`pnpm ci:local` exited 0 (2m21s) on a clean recreated `tablr_ci_local` database (with PgBouncer `pool_mode = transaction` started via `--profile pooler`):

- `pnpm install --frozen-lockfile`: exit 0 (877ms; 6 workspace projects; lockfile up to date).
- `pnpm typecheck`: exit 0 (`@tablr/booking-engine`, `@tablr/config`, `@tablr/ui`, `@tablr/db` `prisma validate`, `@tablr/web`).
- `pnpm lint`: exit 0 (0 errors, 0 warnings; includes extended `tablr/no-direct-booking-status-update` lint aid covering `updateMany`, `upsert`, `createMany`, and nested writes).
- `pnpm format:check`: exit 0 ("All matched files use Prettier code style!").
- `pnpm check:noop-scripts`: exit 0 (6 package manifests checked).
- `pnpm audit --audit-level high`: exit 0 (0 vulnerabilities, after installing `pg` + `@types/pg` in `@tablr/db`).
- `pnpm secret:scan`: exit 0 (171 tracked files and full Git history).
- `pnpm test`: exit 0 (**17 files, 73 tests**, 1.49s — includes `tx.test.ts` 6 and extended `eslint-rule.test.ts` 4).
- `pnpm --filter @tablr/db exec prisma validate`: exit 0.
- `pnpm check:schema-drift`: exit 0 ("No difference detected." via shadow database `prisma migrate diff --from-migrations ... --to-schema-datamodel ... --exit-code`).
- `pnpm db:migrate:deploy`: exit 0 (**14 migrations**, including `20261221040000_booking_engine_hardening`).
- `pnpm db:seed` (twice): exit 0 both runs (3 cities, 60 fictional outlets).
- `pnpm test:integration`: exit 0 (**6 files, 43 tests**, 28.08s: `schema` 14, `m4-reservation` 8 incl. PgBouncer `set_local_does_not_leak`, `m4-migration-smoke` 1, `m4-hardening` 10 incl. 100k-row partial-index `EXPLAIN` and concurrent refund race, `m4-schema` 7, `retention` 3 incl. `SlotHold` protection).
- `pnpm build`: exit 0 (14 routes, `Middleware 34.4 kB`).
- `pnpm e2e`: exit 0 (21 Playwright tests, 9.8s, `retries: 0`, axe 0 serious/critical).
- `pnpm check:js-budget`: exit 0 (`112,525` gzip bytes of `174,080`).
- `pnpm check:ci-parity`: exit 0 (`19/19` workflow commands match `ci:local`).
- `pnpm test:matrix`: generated `docs/TEST_MATRIX.md` (**137 tests**: 73 unit + 43 integration + 21 e2e).

## Deviations and open questions

- Stopped for review after **Part A (M4.1b hardening, `b41301c`–`43766b2`)** and **Part B (M4.2 reservation primitives & contention benchmark)**; **M4.3–M4.7 have not started**.
- M4.2 benchmark §15.2 criterion #1 (`50 × 5 counter-only` vs bare `SELECT ... FOR UPDATE` baseline `1,208.2 txn/s` / `p95 110.81 ms`) **missed** on throughput (`1,021.5 txn/s`) and p95 (`136.14 ms`) due to 3 extra `SET LOCAL` round-trips (`+269 txn/s` when batched) and `Outlet`/`BlockedDate`/`updatedAt` predicates (`+512 txn/s` when bare); criteria #2, #3, and #4 all **PASS** on `pg` + PgBouncer. See `docs/PERF.md`.
- Hosted CI does not run the Docker Compose `pooler` profile (`PGBOUNCER_DATABASE_URL` unset), so the PgBouncer variant of `set_local_does_not_leak` runs in `ci:local` and skips only when `PGBOUNCER_DATABASE_URL` is absent.
- Active PRD deviations logged in `docs/DECISIONS.md`: `PENDING_PARTNER → CANCELLED_BY_DINER` (vs PRD §14.2) and login before creating a hold (vs `ACC-03`).
- Open question for Legal: DPDP account deletion (`ACC-07`) vs 8-year financial retention (PRD §13).
- DIS-01 upcoming-booking card remains a signed-out placeholder until M4+; DIS-06, RES-07, and RES-09 are P1 and omitted.
- On `tablr_scale` with 5,500 distinct skewed queries (`MODE=diverse`), cache-enabled 4 replicas reached `607.3 req/s` (`52.7%` HIT / `1.5%` COALESCED / `45.8%` MISS) and missed both p95 targets on a single 12-CPU laptop. Achieving 2,000 RPS on diverse queries in production needs PgBouncer, sized Postgres + read replicas (or OpenSearch per PRD §14.1), and multi-node load testing. See `docs/PERF.md`.
- Hosted GitHub Actions checks that cannot be verified locally: Playwright OS library install/cache hit timing, `gitleaks-action@v2` license requirement on org repos, `scale-seed.yml` runner runtime/disk space, and `inventory-retention.yml` remote `DATABASE_URL` secret execution.
- Next 15's built-in `next build` lint check still prints the plugin-detection warning for root-level ESLint 9 flat configs, while `pnpm lint` runs `@next/eslint-plugin-next@15.5.31` with 0 errors and 0 warnings.
