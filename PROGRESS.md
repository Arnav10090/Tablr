# Tablr Build Progress

Last updated: 2026-12-20

This file records implemented milestones and verification output. M3 remains stopped until this M2 follow-ups checkpoint is reviewed.

## Milestone status

- **M0 Foundation: complete against local CI parity.** Strict ESLint, Prettier, Vitest, Husky hooks, audit, secret/no-op scans, DB integration checks, build, Playwright/axe, bundle budget and `pnpm ci:local` pass locally.
- **M1 Data and seed: complete.** Eight migrations cover core PRD entities, integrity rules, discovery trigram indexes and covering performance indexes (`20261220233000_perf_indexes`).
- **M2 Discovery + follow-ups: complete, ready for review.** Includes scale seed (`pnpm db:seed:scale` + `.github/workflows/scale-seed.yml`), `EXPLAIN (ANALYZE, BUFFERS)` and `k6` load tests in `docs/PERF.md`, real Haversine distance with geolocation/locality selection and hidden distance when unset, ≤30s list caching + live-slot disappearance test, Prisma `6.19.3` pinned with `packages/db/prisma.config.ts`, `WishlistStore` interface, `@next/eslint-plugin-next@15.5.31` in root ESLint, `README.md`, and `docs/RELEASE.md`. M3 has not started.
- **M3–M9: not started.**

## Latest verification results (`pnpm ci:local` on clean `tablr_ci_local`)

| Command/check                    | Actual result                                                                                                        |
| -------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| `pnpm install --frozen-lockfile` | Exit 0; lockfile up to date (982ms). pnpm noted ignored esbuild build scripts.                                       |
| `pnpm typecheck`                 | Exit 0; config, UI, DB (`prisma validate` via `prisma.config.ts`, no deprecation warning) and web typechecks passed. |
| `pnpm lint`                      | Exit 0; 0 errors, 0 warnings (`@next/eslint-plugin-next@15.5.31` active in root config).                             |
| `pnpm format:check`              | Exit 0; “All matched files use Prettier code style!”                                                                 |
| `pnpm check:noop-scripts`        | Exit 0; 5 package manifests checked, no placeholders.                                                                |
| `pnpm audit --audit-level high`  | Exit 0; “No known vulnerabilities found”.                                                                            |
| `pnpm secret:scan`               | Exit 0; 100 tracked files and full Git history checked with no matches.                                              |
| `pnpm test`                      | Exit 0; 6 files, 19 tests passed (includes 6 new Haversine/locality tests in `apps/web/tests/geo.test.ts`).          |
| `pnpm db:migrate:deploy`         | Exit 0; 8 migrations applied cleanly (includes `20261220233000_perf_indexes`).                                       |
| `pnpm db:seed` twice             | Exit 0 both runs; 3 cities and 60 fictional outlets each.                                                            |
| `pnpm test:integration`          | Exit 0; 1 file, 13 tests passed (includes live-slot disappearance after booking/blocking).                           |
| `pnpm build`                     | Exit 0; 11 Next routes generated (Next 15 internal lint still warns on monorepo root flat config).                   |
| `pnpm e2e`                       | Exit 0; 12 Playwright tests passed, including axe on `/`, `/search?city=nagpur`, `/nagpur/restaurants`.              |
| `pnpm check:js-budget`           | Exit 0; 112,525 gzip bytes across 7 chunks (budget 174,080).                                                         |
| `pnpm check:ci-parity`           | Exit 0; all 18 workflow commands match `ci:local` order.                                                             |

## Scale seed and performance (`tablr_scale`, 4,000 outlets / 5.04M slots)

- `pnpm db:seed:scale`: exit 0 in 559.6s (8 cities × 500 outlets, 90 days = 5,040,000 `SlotInventory` rows, 4,000 offers, 12,000 reviews, 20,000 photos, followed by `ANALYZE`).
- `EXPLAIN (ANALYZE, BUFFERS)`:
  - Availability search: **22.569 ms → 9.777 ms** (Index Only Scan on `SlotInventory_avail_cover_idx`, `Heap Fetches: 0`).
  - Autocomplete (`biryani`): **2.727 ms** (uses `Outlet_name_trgm_idx`).
  - City landing (popularity): **7.082 ms → 5.734 ms** (uses `Offer_active_outlet_idx`).
- `k6` (`perf/discovery.k6.js` via `grafana/k6:latest`, single local `next start` process):
  - **50 VUs**: **PASS** — 277.4 req/s, 0.00% errors, search p50/p95/p99 = 163.43 / **212.95** / 280.24 ms (< 300 ms), autocomplete p50/p95/p99 = 80.25 / **158.13** / 187.90 ms (< 200 ms).
  - **200 VUs**: **FAIL (targets not weakened)** — 328.8 req/s (+30.4% vs 252.1 before), 0.00% errors, search p50/p95/p99 = 750.83 / **863.36** / 955.83 ms, autocomplete p50/p95/p99 = 365.18 / **437.07** / 731.02 ms (-46% vs 816.35 before). See `docs/PERF.md` for single-process queueing analysis.

## Deviations and open questions

- DIS-01 upcoming-booking card remains a signed-out placeholder until account/booking milestones. DIS-06 (map view) is P1 and omitted.
- Wishlist is abstracted behind `WishlistStore` (`LocalStorageWishlistStore`) for future account sync.
- 200 VU single-process latency exceeds p95 targets due to local Node.js event-loop saturation (~329 req/s ceiling); horizontal scaling and/or Redis/CDN caching honoring the ≤30s header is required at that concurrency.
- Next 15's internal `next build` lint check still prints the plugin-detection warning for root-level ESLint 9 flat configs, while `pnpm lint` runs `@next/eslint-plugin-next@15.5.31` cleanly.
- `origin/main` is configured; enable branch protection settings listed in `docs/RELEASE.md`.
