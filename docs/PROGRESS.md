# Tablr Build Progress

Last updated: 2026-12-20

This file records implemented milestones, real command outputs, test failures encountered, and open items. Stopped for review after Part A and Part B (M3); M4 has not started.

## Milestone status

- **M0 Foundation: complete.**
- **M1 Data and seed: complete.** 11 migrations applied cleanly (including `20261221000000_slot_inventory_fillfactor` and `20261221010000_restaurant_page_fields`).
- **M2 Discovery + Part A review fixes (A1–A6): complete and committed.**
  - A1 (`8b9fccf`): `DISABLE_SEARCH_CACHE` bypass flag, `SharedArray` 5,500-query skewed `diverse` k6 suite, `X-Cache` counters on search and autocomplete, `p(99)` enabled, deferred `Photo`/`OutletCuisine` laterals (`10.08 → 5.06 ms`, `-47.0%` buffers), `connection_limit=5` in Compose perf profile, and rewritten honest `docs/PERF.md`.
  - A2 (`150fa1e`): `fillfactor = 75` migration on `SlotInventory`, full HOT-update A/B (`94.3% / 761.3 upd/s → 100.0% / 5,694.0 upd/s`, `+32.7%` heap), and 50-worker / 5-row `SELECT ... FOR UPDATE` contention benchmark (`1,208.2 txn/s`, p50/p95/p99 `22.31 / 110.81 / 146.94 ms`, `0` deadlocks/errors).
  - A3 (`3a7be85`): `pruneExpiredSlotInventory` (`pnpm db:inventory:prune`), daily `.github/workflows/inventory-retention.yml`, queue hook in `docs/SCHEMA.md`, sequential integration test config (`fileParallelism: false`), `retention.integration.test.ts`, and 4,000/20,000-outlet growth math + partitioning trigger in `docs/DECISIONS.md`.
  - A4 (`c24c7dd`, `aee71b5`): 2-decimal coordinate rounding in URLs (`middleware.ts` 307 redirect, `LocationPicker`), Redis cache keys, and cached SQL Haversine; precise browser geolocation kept solely in client memory (`client-location.ts` + `LiveDistance`); coordinate keys redacted in `logger.ts`.
  - A5 (`3e2cfaa`): Playwright wall-clock latency assertions removed and replaced with functional assertions; `retries: 0` set in `playwright.config.ts`.
  - A6 (`4079ac6`): `.github/workflows/ci.yml` and `.github/workflows/scale-seed.yml` hardened with least-privilege permissions, concurrency, Playwright browser cache, `--health-start-period`, timeouts, and `NODE_OPTIONS`.
- **M3 Restaurant page (Part B: RES-01 to RES-06, RES-08, RES-10; REV-06): complete, ready for review.**
  - Server-rendered `/restaurants/[city]/[slug]`, canonical/OG/schema.org JSON-LD matching visible content, accessible 5-photo lightbox, zoomable menu viewer, sticky booking widget (mobile bottom sheet) backed by uncached `/api/v1/restaurants/[outletId]/availability` (`no-store, max-age=0`), `/checkout` stub (`noindex`), offers with full terms, policies block, reviews summary/filters with Bayesian recency-weighted rating (`C = 4.0`, `m = 10`, `H = 180d`), data-derived trust badges, `MapProvider` static placeholder, updated discovery/home/collection/sitemap links, and 8 new Playwright tests + axe checks.
- **M4–M9: not started.**

## Latest verification results (`pnpm ci:local` on clean `tablr_ci_local`, exit 0 in 2m3s)

| Command/check                    | Actual result                                                                                                                                                                           |
| -------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm install --frozen-lockfile` | Exit 0 (1.0s); lockfile up to date. pnpm noted ignored `esbuild` build scripts.                                                                                                         |
| `pnpm typecheck`                 | Exit 0; config, UI, DB (`prisma validate`), and web `tsc --noEmit` passed.                                                                                                              |
| `pnpm lint`                      | Exit 0; 0 errors, 0 warnings.                                                                                                                                                           |
| `pnpm format:check`              | Exit 0; "All matched files use Prettier code style!"                                                                                                                                    |
| `pnpm check:noop-scripts`        | Exit 0; 5 package manifests checked, no placeholders.                                                                                                                                   |
| `pnpm audit --audit-level high`  | Exit 0; "No known vulnerabilities found".                                                                                                                                               |
| `pnpm secret:scan`               | Exit 0; 126 tracked files and full Git history checked with no matches.                                                                                                                 |
| `pnpm test`                      | Exit 0; 11 files, 44 tests passed (`rating`, `hours`, `trust-badges`, `structured-data`, `geo`, `logger`, `search-cache`, `config`, `api-error`, `slot-inventory-generator`, `tokens`). |
| `pnpm db:migrate:deploy`         | Exit 0; 11 migrations applied cleanly.                                                                                                                                                  |
| `pnpm db:seed` twice             | Exit 0 both runs; 3 cities and 60 fictional outlets each.                                                                                                                               |
| `pnpm test:integration`          | Exit 0; 2 files, 17 tests passed sequentially (`schema.integration.test.ts` 14, `retention.integration.test.ts` 3).                                                                     |
| `pnpm build`                     | Exit 0; 14 routes generated (including `/restaurants/[city]/[slug]`, `/api/v1/restaurants/[outletId]/availability`, `/checkout`, dynamic `/sitemap.xml`, `Middleware 34.4 kB`).         |
| `pnpm e2e`                       | Exit 0; 21 Playwright tests passed in 10.9s (`retries: 0`, axe 0 serious/critical on 5 routes).                                                                                         |
| `pnpm check:js-budget`           | Exit 0; `112,525` gzip bytes across 7 chunks (budget `174,080`).                                                                                                                        |
| `pnpm check:ci-parity`           | Exit 0; all 18 workflow commands match `ci:local` order.                                                                                                                                |

## Key benchmark results (see `docs/PERF.md` for full tables)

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
