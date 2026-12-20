# Build plan

P0 requirement coverage is mapped to milestones below. Checkboxes track completion at requirement level; implementation in M0/M1 provides foundation/data support and does not claim later feature delivery.

## Milestones

- [x] **M0 Foundation** — Workspace, tooling, CI, containers, tokens, base layout, health endpoint, error handling, structured logging, validated config and feature flags. All workflow commands passed through `pnpm ci:local`; GitHub-hosted execution is pending a remote.
- [x] **M1 Data and seed** — Core PRD entities, PostgreSQL schema/migrations, deterministic seed for 3 cities and 60 fictional restaurants with inventory and related content; integrity and idempotency integration tests pass locally.
- [x] **M2 Discovery — performance gap closed (ready for review)** — Search, SQL availability (20-outlet fetch), deterministic `id ASC` pagination, Redis list cache + coalescing (TTL ≤ 30s, `s-maxage=15, stale-while-revalidate=15`), dropped redundant/HOT-breaking `SlotInventory` indexes (−912 MB), 4-replica Nginx `perf` Compose stack passing **2,127.4 req/s** at 200 VUs (0.00% errors), weekly `scale-seed.yml`, real Haversine distance, `WishlistStore`, `README.md`, and `docs/RELEASE.md` are complete. M3 has not started.
- [ ] **M3 Restaurant page** — Public restaurant details, booking widget, offers, reviews, policies and structured data.
- [ ] **M4 Booking engine** — Slot generation, holds, idempotency, booking state machine and concurrency safety.
- [ ] **M5 Checkout/payments** — Offer rules, deposits, payment adapter, messages and confirmation.
- [ ] **M6 Booking management** — My Bookings, modify/cancel, reminders and Table Promise.
- [ ] **M7 Partner dashboard** — Onboarding, inventory, reservation book and operations.
- [ ] **M8 Reviews/admin** — Verified reviews, moderation, admin, audit and RBAC.
- [ ] **M9 Hardening** — Accessibility, performance, security, analytics and runbooks.

## P0 requirements by milestone

- **M0/M1 platform groundwork**
- [ ] ACC-01, ACC-03, ACC-04, ACC-05, ACC-07, ACC-09
- [ ] DIS-01, DIS-02, DIS-03, DIS-04, DIS-05, DIS-07, DIS-08, DIS-09, DIS-10
- [ ] RES-01, RES-02 (launch photo menus), RES-03, RES-04, RES-05, RES-06, RES-08, RES-10
- [ ] BK-01, BK-02, BK-03, BK-04, BK-05, BK-06, BK-07, BK-08, BK-09, BK-10, BK-11, BK-12
- [ ] PAY-01 (P0 types), PAY-02, PAY-03, PAY-04, PAY-05, PAY-06, PAY-07, PAY-08, PAY-09
- [ ] MNG-01, MNG-02, MNG-03, MNG-04, MNG-05, MNG-07
- [ ] CHK-01, CHK-02, CHK-05
- [ ] REV-01, REV-02, REV-03, REV-05, REV-06, REV-07
- [ ] PER-04
- [ ] PTR-01, PTR-02, PTR-03, PTR-04, PTR-05, PTR-06, PTR-07, PTR-09, PTR-11, PTR-12, PTR-13
- [ ] ADM-01, ADM-02, ADM-03, ADM-04, ADM-05, ADM-07, ADM-09
- [ ] SUP-01, SUP-02, SUP-03
- [ ] NTF-01, NTF-02, NTF-03, NTF-04

## 200-VU performance closure verification checkpoint

`pnpm ci:local` exited 0 (1m59s) on a clean recreated `tablr_ci_local` database:

- `pnpm test`: exit 0 (7 files, 24 tests — includes 5 new `search-cache.test.ts` tests proving ≤30s TTL cap with fake timers, in-flight coalescing, Redis outage fallback, and uncached live slot reads).
- `pnpm db:migrate:deploy`: exit 0 (9 migrations applied, including `20261220234500_drop_redundant_slot_indexes`).
- `pnpm test:integration`: exit 0 (1 file, 14 tests — includes `filters and sorts distance in SQL with stable tie-broken pagination`).
- `pnpm e2e`: exit 0 (12 Playwright tests — autocomplete p95 test `195ms` total, availability p95 test `250ms` total, axe on 3 routes).
- `pnpm check:js-budget`: exit 0 (`112,525` gzip bytes of `174,080`). `pnpm check:ci-parity`: exit 0 (`18/18`). `pnpm lint`: exit 0 (0 errors, 0 warnings). `pnpm audit --audit-level high`: exit 0 (0 vulns).

Scale-out `k6` results on `tablr_scale` (4,000 outlets, 5.04M slots, 200 VUs, k6 capped `--cpus=2 --memory=512m`):

- 1 replica after tuning (`stress`): **1,136.4 req/s**, search p95 **200.07 ms**, autocomplete p95 **174.75 ms**, 0.00% errors (**PASS**).
- 4 replicas + Nginx warm (`realistic`, 1–3s think time): 93.6 req/s, search p50/p95 **2.61 / 120.86 ms**, autocomplete **2.19 / 125.22 ms**, 0.00% errors (**PASS**).
- 4 replicas + Nginx warm (`stress`, 50 ms pause): **2,127.4 req/s**, search p50/p95 **29.78 / 111.74 ms**, autocomplete **20.59 / 87.64 ms**, 0.00% errors (**PASS** — exceeds PRD 2,000 RPS planning peak).
- Cold burst on un-warmed 4 replicas (`realistic`): search p50/p95 `2.81 / 956.34 ms`, autocomplete `2.40 / 688.58 ms` (pre-warm pods before routing traffic). See `docs/PERF.md` and `docs/PROGRESS.md`.

## M2 follow-ups verification checkpoint

`pnpm ci:local` exited 0 (2m43s) on a clean recreated `tablr_ci_local` database:

- `pnpm install --frozen-lockfile`: exit 0, lockfile up to date.
- `pnpm typecheck`: exit 0 (config, ui, db `prisma validate` via `prisma.config.ts` with no deprecation notice, web `tsc --noEmit`).
- `pnpm lint`: exit 0 (0 errors, 0 warnings; `@next/eslint-plugin-next@15.5.31` enabled at root).
- `pnpm format:check`: exit 0 (“All matched files use Prettier code style!”).
- `pnpm check:noop-scripts`: exit 0 (5 manifests checked, no placeholders).
- `pnpm audit --audit-level high`: exit 0 (“No known vulnerabilities found”).
- `pnpm secret:scan`: exit 0 (100 tracked files and full Git history checked).
- `pnpm test`: exit 0 (6 files, 19 tests passed, including 6 new Haversine/locality tests in `apps/web/tests/geo.test.ts`).
- `pnpm db:migrate:deploy`: exit 0 (8 migrations applied, including `20261220233000_perf_indexes`).
- `pnpm db:seed` (twice): exit 0 both runs (3 cities, 60 fictional outlets each).
- `pnpm test:integration`: exit 0 (1 file, 13 tests passed, including `removes a just-booked or just-blocked slot from live availability immediately`).
- `pnpm build`: exit 0 (11 routes generated; Next 15's internal lint step still prints its monorepo flat-config plugin notice).
- `pnpm e2e`: exit 0 (12 Playwright tests passed, including axe on `/`, `/search?city=nagpur`, `/nagpur/restaurants`).
- `pnpm check:js-budget`: exit 0 (112,525 gzip bytes across 7 chunks, budget 174,080).
- `pnpm check:ci-parity`: exit 0 (all 18 workflow commands match `ci:local` order).

Scale seed and benchmarks on `tablr_scale` (4,000 outlets, 8 cities, 90 days / 5,040,000 `SlotInventory` rows):

- `pnpm db:seed:scale`: exit 0 in 559.6s (8 cities × 500 outlets, +630,000 slots per city = 5,040,000 total, plus `ANALYZE`).
- `EXPLAIN (ANALYZE, BUFFERS)` post-index: availability search **22.569 ms → 9.777 ms** (`Index Only Scan` on `SlotInventory_avail_cover_idx`, `Heap Fetches: 0`); autocomplete **2.727 ms**; city landing **7.082 ms → 5.734 ms** (`Offer_active_outlet_idx`).
- `k6` (`perf/discovery.k6.js`, `grafana/k6:latest`, single local `next start` process):
  - **50 VUs**: **PASS** — 277.4 req/s, 0.00% errors, search p50/p95/p99 = 163.43 / **212.95** / 280.24 ms (< 300 ms), autocomplete p50/p95/p99 = 80.25 / **158.13** / 187.90 ms (< 200 ms).
  - **200 VUs**: **FAIL (target not weakened)** — 328.8 req/s (+30.4% vs 252.1 before), 0.00% errors, search p50/p95/p99 = 750.83 / **863.36** / 955.83 ms, autocomplete p50/p95/p99 = 365.18 / **437.07** / 731.02 ms (-46% vs 816.35 before). Single-process CPU/event-loop queueing explains the gap; see `docs/PERF.md`.

### Discovery requirement status

| Requirement            | Status   | Evidence / remaining work                                                                                                                                                                                 |
| ---------------------- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| DIS-01                 | Partial  | City selector, search, shortcuts, trending, offers, collections and browser-local recently viewed are present. The upcoming-booking card is a signed-out placeholder until account/booking work exists.   |
| DIS-02                 | Complete | Search/autocomplete cover restaurant, cuisine, dish, locality and collection names with FTS/trigram typo tolerance and common Hinglish aliases. Playwright checks the 20-request autocomplete p95 budget. |
| DIS-03                 | Complete | SQL availability filters by city/date/time/party size and returns the next three slots; Playwright date/party-size test passes.                                                                           |
| DIS-04                 | Complete | Cuisine, price, rating, distance, offer and amenity filters are in URL-backed search.                                                                                                                     |
| DIS-05                 | Complete | Relevance, rating, distance, price, popularity and offer sorts are supported by the service and API.                                                                                                      |
| DIS-06 (P1)            | Open     | Map and clustered pins are not included in this P0 review checkpoint.                                                                                                                                     |
| DIS-07                 | Complete | Cards include local image, name, cuisines, locality, real Haversine distance (only when a point is selected), rating and count, cost, offer, next slots and `WishlistStore`-backed wishlist control.      |
| DIS-08                 | Complete | 20 item URL-backed pagination, a route loading skeleton and Next/browser scroll restoration on Back are present.                                                                                          |
| DIS-09                 | Complete | Empty state and relaxed-filter suggestions render; Playwright covers the empty state.                                                                                                                     |
| DIS-10                 | Complete | Search/filter state is URL-backed, canonical metadata is present, and filter combinations are noindex. Shareable URL Playwright test passes.                                                              |
| SEO city/cuisine pages | Complete | Server-rendered city and cuisine landing pages, sitemap and robots routes are present; axe covers city landing page.                                                                                      |

### Required database invariants and exact test names

| Invariant                                               | Proving test                                                              |
| ------------------------------------------------------- | ------------------------------------------------------------------------- |
| Overfilled slot rejected                                | `rejects overfilled slot inventory`                                       |
| Held plus booked above total plus tolerance rejected    | `rejects held plus booked covers above total plus overbooking tolerance`  |
| Online party size 0 rejected                            | `rejects online party size outside 1..20`                                 |
| Online party size 21 rejected                           | `rejects online party size 21`                                            |
| Negative money rejected                                 | `rejects negative currency amounts`                                       |
| Money columns are integer paise                         | `stores paise money fields as PostgreSQL integers`                        |
| Duplicate booking idempotency key per user rejected     | `rejects duplicate booking idempotency keys for one user`                 |
| BookingEvent UPDATE rejected                            | `rejects BookingEvent UPDATE and DELETE for the application connection`   |
| BookingEvent DELETE rejected                            | `rejects BookingEvent UPDATE and DELETE for the application connection`   |
| Duplicate SlotInventory (outlet, date, time) rejected   | `rejects duplicate outlet slot inventory`                                 |
| Booking status enum exactly matches PRD 14.2            | `keeps the booking status enum exactly aligned with PRD 14.2`             |
| Inventory generation is idempotent                      | `is idempotent by using the unique slot key and conflict-safe inserts`    |
| Inventory generation skips held or booked dates         | `does not modify a date with %s inventory covers` (held and booked cases) |
| IST conversion works with 30-minute intervals           | `converts IST to UTC and supports a 30-minute cadence`                    |
| Overnight IST conversion works with 60-minute intervals | `handles an overnight IST service with a 60-minute cadence`               |
| Holiday/blocked dates are skipped                       | `does not generate inventory on a holiday or blocked date`                |

The invariant and generator tests are in `packages/db/tests/integration/schema.integration.test.ts` and `packages/db/tests/slot-inventory-generator.test.ts`. Schema relationships and invariants are in `docs/SCHEMA.md`; query plan and performance targets are in `docs/PERF.md`.

## Deviations and open questions

- M2 follow-ups are complete and stopped for review; M3 has not started.
- DIS-01's upcoming-booking card remains a signed-out placeholder until account and booking milestones (M4+) are implemented. DIS-06 (map view) is P1 and omitted under the P0-first convention.
- Wishlist is behind `WishlistStore` (`LocalStorageWishlistStore`) and recently viewed is browser-local until account sync is built.
- At 200 concurrent VUs against a single local `next start` process on `tablr_scale`, throughput saturates at 328.8 req/s (search p95 863.36 ms, autocomplete p95 437.07 ms, 0.00% errors). Targets (< 300 ms / < 200 ms) were not weakened; multi-process deployment and/or Redis/CDN caching honoring `max-age=15, stale-while-revalidate=15` is required for 200+ VU concurrency.
- Next.js 15's built-in `next build` linter still prints a plugin-detection warning for root-level ESLint 9 flat configs in this monorepo, even though `pnpm lint` runs `@next/eslint-plugin-next@15.5.31` with 0 errors and 0 warnings.
- Prisma is pinned to `6.19.3` with `packages/db/prisma.config.ts`; the `package.json#prisma` deprecation notice is resolved.
- GitHub remote `origin/main` is configured; enable the branch protection rules documented in `docs/RELEASE.md` after pushing.
