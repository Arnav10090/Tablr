# Tablr Build Progress

Last updated: 2026-12-20

This file records implemented milestones and verification output. M3 remains stopped until this checkpoint is reviewed.

## Milestone status

- **M0 Foundation: complete against local CI parity.** Strict ESLint, Prettier, Vitest, Husky hooks, audit, secret/no-op scans, DB integration checks, build, Playwright/axe, bundle budget and `pnpm ci:local` pass locally.
- **M1 Data and seed: complete.** Nine migrations cover core PRD entities, integrity rules, discovery trigram indexes, and tuned slot indexes (`20261220234500_drop_redundant_slot_indexes` reclaimed 912 MB on `SlotInventory`).
- **M2 Discovery + 200-VU performance closure: complete, ready for review.** Profiled the 200-VU bottleneck, dropped redundant/HOT-breaking `SlotInventory` indexes after A/B write benchmarking, narrowed slot reads to the 20 returned outlets, added deterministic `id ASC` pagination tie-breaking, implemented Redis list-page caching (`SearchResultCache`, TTL ≤ 30s, 15-min time buckets, in-flight coalescing, fail-fast DB fallback, `s-maxage=15, stale-while-revalidate=15`), kept live outlet slot reads uncached, added `realistic` + `stress` `k6` scenarios and the 4-replica Nginx `perf` Compose profile, and switched `scale-seed.yml` to manual + weekly (`0 20 * * 6`). M3 has not started.
- **M3–M9: not started.**

## Latest verification results (`pnpm ci:local` on clean `tablr_ci_local`)

| Command/check                    | Actual result                                                                                                                   |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm install --frozen-lockfile` | Exit 0; lockfile up to date (2.8s). pnpm noted ignored esbuild build scripts.                                                   |
| `pnpm typecheck`                 | Exit 0; config, UI, DB (`prisma validate` via `prisma.config.ts`, no deprecation warning) and web typechecks passed.            |
| `pnpm lint`                      | Exit 0; 0 errors, 0 warnings (`@next/eslint-plugin-next@15.5.31` active in root config).                                        |
| `pnpm format:check`              | Exit 0; “All matched files use Prettier code style!”                                                                            |
| `pnpm check:noop-scripts`        | Exit 0; 5 package manifests checked, no placeholders.                                                                           |
| `pnpm audit --audit-level high`  | Exit 0; “No known vulnerabilities found”.                                                                                       |
| `pnpm secret:scan`               | Exit 0; 111 tracked files and full Git history checked with no matches.                                                         |
| `pnpm test`                      | Exit 0; 7 files, 24 tests passed (includes 5 new `search-cache.test.ts` tests and 6 `geo.test.ts` tests).                       |
| `pnpm db:migrate:deploy`         | Exit 0; 9 migrations applied cleanly (includes `20261220234500_drop_redundant_slot_indexes`).                                   |
| `pnpm db:seed` twice             | Exit 0 both runs; 3 cities and 60 fictional outlets each.                                                                       |
| `pnpm test:integration`          | Exit 0; 1 file, 14 tests passed (includes live-slot disappearance and SQL distance sort/filter + stable tie-broken pagination). |
| `pnpm build`                     | Exit 0; 11 Next routes generated (Next 15 internal lint still warns on monorepo root flat config).                              |
| `pnpm e2e`                       | Exit 0; 12 Playwright tests passed (autocomplete p95 test 195ms total, availability p95 test 250ms total, axe on 3 routes).     |
| `pnpm check:js-budget`           | Exit 0; 112,525 gzip bytes across 7 chunks (budget 174,080).                                                                    |
| `pnpm check:ci-parity`           | Exit 0; all 18 workflow commands match `ci:local` order.                                                                        |

## 200-VU performance summary (`tablr_scale`: 4,000 outlets / 5.04M slots, 12-CPU host, `max_connections = 100`)

- **Baseline diagnosis (before caching):** SQL p50/p95 = `3.0 / 16.0 ms` (~6%), JSON serialize `0.007 / 0.042 ms` (< 0.02%), **Prisma pool wait + engine parsing = `103.2 / 234.1 ms` (~94%)** across default pool (`num_physical_cpus * 2 + 1 ≈ 25`) parsing 1,500 slot rows per request.
- **Covering-index write-cost A/B (50 workers × 100 updates):** dropping `SlotInventory_avail_cover_idx` improved update throughput **+46.0%** (`2,717 → 3,967 upd/s`), re-enabled HOT updates (`0.0% → 5.5%`), cut index growth **−52.9%** (`136 → 64 KiB`). Together with dropping duplicate `SlotInventory_outletId_startsAt_idx`, total `SlotInventory` index size dropped **1,816 MB → 904 MB (−912 MB)**.
- **20-outlet `EXPLAIN (ANALYZE, BUFFERS)`:** **`0.627 ms`** execution (60 rows, `shared hit=229`). Full 500-outlet city query: `31.415 ms`.
- **`k6` results at 200 VUs (k6 capped `--cpus=2 --memory=512m`, targets `< 300 ms` / `< 200 ms` unchanged):**
  - 1 replica before: `stress` 328.8 req/s — search p95 **863.36 ms**, autocomplete p95 **437.07 ms** (FAIL).
  - 1 replica after (Redis 20s + coalescing + 20-outlet slots): `stress` **1,136.4 req/s** — search p95 **200.07 ms**, autocomplete p95 **174.75 ms**, 0.00% errors (**PASS**).
  - 4 replicas + Nginx (cold burst sec 0–2): `realistic` 91.7 req/s — search p50/p95 `2.81 / 956.34 ms`, autocomplete `2.40 / 688.58 ms` (FAIL on cold start; 0.00% errors).
  - 4 replicas + Nginx (warm): `realistic` 93.6 req/s — search p50/p95 **`2.61 / 120.86 ms`**, autocomplete **`2.19 / 125.22 ms`**, 0.00% errors (**PASS**).
  - 4 replicas + Nginx (warm): `stress` **2,127.4 req/s** — search p50/p95 **`29.78 / 111.74 ms`**, autocomplete **`20.59 / 87.64 ms`**, 0.00% errors (**PASS** — exceeds PRD 2,000 RPS planning peak!).
- **Scale seed workflow:** `.github/workflows/scale-seed.yml` switched to manual + weekly (`0 20 * * 6`, Sunday 01:30 IST). Initial runtime was `559.6 s`; `SlotInventory` uses server-side `INSERT ... SELECT generate_series(...)` (avoids TCP CSV transfer vs `COPY`), and removing 912 MB of redundant indexes cuts index maintenance during seeding.

## Deviations and open questions

- DIS-01 upcoming-booking card remains a signed-out placeholder until account/booking milestones. DIS-06 (map view) is P1 and omitted.
- Wishlist is abstracted behind `WishlistStore` (`LocalStorageWishlistStore`) for future account sync.
- Earlier baseline `pnpm ci:local` run failed once on Playwright parallel-worker contention (`discovery availability` `571.70 ms`); isolated rerun (`338 ms`) and subsequent full `pnpm ci:local` runs (`426 ms`, `250 ms`) passed cleanly.
- Cold-start burst on freshly started replicas causes a second-0–2 latency spike; production deployments should pre-warm pods via readiness probes before receiving traffic.
- Next 15's internal `next build` lint check still prints the plugin-detection warning for root-level ESLint 9 flat configs, while `pnpm lint` runs `@next/eslint-plugin-next@15.5.31` cleanly.
- `origin/main` is configured; enable branch protection settings listed in `docs/RELEASE.md`.
