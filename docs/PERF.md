# Discovery performance

## Targets (unchanged)

- Discovery and availability queries: p95 under 300 ms.
- Autocomplete API: p95 under 200 ms. The input waits 150 ms after the last keystroke before requesting suggestions.
- Initial home page JavaScript: no more than 170 KiB gzip (174,080 bytes).
- PRD §13 planning peak: 2,000 search requests per second (load-tested at 2× before each wave).

## Test environment & contention notes

- Host: **12 logical CPUs** (`12th Gen Intel(R) Core(TM) i5-12450H`), ~3.3 GB free RAM during baseline checks.
- PostgreSQL 16 (Docker Compose): `max_connections = 100`, `shared_buffers = 128MB`, `work_mem = 4MB`.
- Redis 7 (Docker Compose): single container, AOF enabled.
- Database: `tablr_scale` — **8 cities, 4,000 live outlets, 5,040,000 `SlotInventory` rows**, 4,000 offers, 12,000 reviews, 20,000 photos.
- `k6` (`grafana/k6:latest`) was capped with `--cpus=2 --memory=512m` and connected directly to `--network tablr_default` against `http://lb:8080` (or `http://web-1:3000` for the 1-replica comparison) so the load generator cannot starve the app containers. All containers still share the same 12-CPU host, so multi-replica scaling is sub-linear compared to separate cloud nodes.

## Step 1: Root-cause diagnosis at 200 concurrent searches (before caching)

Profiled directly via Node.js V8 inspector (`--cpu-prof` equivalent) + Prisma `$on("query")` timing against `tablr_scale` (200 concurrent × 2 rounds = 400 searches, default Prisma pool `num_physical_cpus * 2 + 1 ≈ 25`, Postgres `max_connections = 100`):

| Phase                                 | p50            | p95            | p99        | Share       |
| ------------------------------------- | -------------- | -------------- | ---------- | ----------- |
| **PostgreSQL SQL execution**          | `3.0 ms`       | `16.0 ms`      | `50.0 ms`  | **~6%**     |
| **Prisma pool wait + engine parsing** | **`103.2 ms`** | **`234.1 ms`** | —          | **~94%**    |
| **JSON serialization**                | `0.007 ms`     | `0.042 ms`     | —          | **< 0.02%** |
| Total Node/Prisma wall                | `106.2 ms`     | `250.1 ms`     | `254.9 ms` | 100%        |

Top V8 CPU self-time frames: `(idle)` 164 hits (pool/I/O wait), `parseEngineResponse` 20 hits (Prisma Rust engine JSON bridge), `custom_gc` / `(garbage collector)` 15 hits (GC from parsing 1,500 slot rows per search).

**Finding:** 94% of latency was NOT SQL or JSON serialization — it was **waiting on Prisma's connection pool and deserializing 1,500 slot rows per request** when only 20 outlets appear on the page.

## Covering-index write-cost benchmark (`SlotInventory`)

50 concurrent workers × 100 updates (5,000 updates toggling `heldCovers`) on `tablr_scale`:

| Metric                      | WITH `SlotInventory_avail_cover_idx` | WITHOUT `SlotInventory_avail_cover_idx`    | Delta                   |
| --------------------------- | ------------------------------------ | ------------------------------------------ | ----------------------- |
| Elapsed time                | `1,840.2 ms`                         | **`1,260.3 ms`**                           | **−31.5%**              |
| Throughput                  | `2,717.1 upd/s`                      | **`3,967.2 upd/s`**                        | **+46.0%**              |
| HOT updates                 | **0 (0.0%)**                         | **338 (5.5%)**                             | HOT re-enabled          |
| Dead tuples delta (pg_stat) | `2,895`                              | `6,112` (includes lagged flush from Run A) | Same 5k logical updates |
| Total index growth          | `136.0 KiB`                          | **`64.0 KiB`**                             | **−52.9%**              |

Index audit also found `SlotInventory_outletId_startsAt_idx` (**498 MB**) was an exact duplicate of `SlotInventory_outletId_startsAt_key` (**498 MB**). Migration `20261220234500_drop_redundant_slot_indexes` dropped both the duplicate index and `SlotInventory_avail_cover_idx`, cutting `SlotInventory` total index size **from 1,816 MB to 904 MB (−912 MB / −50.2%)**. See `docs/DECISIONS.md`.

## Changes made to close the 200-VU gap

1. **Redis result caching + in-flight request coalescing** (`apps/web/src/lib/discovery/search-cache.ts`):
   - Normalizes keys by `city`, `q`, `cuisine`, `price`, `rating`, `distanceKm`, `lat`/`lon` (3 decimals), `locality`, `hasOffers`, sorted/deduped `amenity`, `sort`, `date`, `timeBucket` (15-min buckets), `partySize`, `page`.
   - TTL clamped strictly to `<= 30s` (default `20s`), matching BK-11.
   - Coalesces concurrent identical misses so the DB loader runs once.
   - Fails fast (`connectTimeout: 500ms`, `commandTimeout: 250ms`, 5s circuit breaker) and falls back directly to PostgreSQL if Redis is down.
   - Emits CDN-friendly `Cache-Control: public, s-maxage=15, stale-while-revalidate=15` and `X-Cache: HIT|COALESCED|MISS`.
   - Live slot reads (`availabilityService.findLiveSlotsForOutlet`) bypass Redis completely and will emit `no-store, max-age=0` on restaurant/checkout routes.
2. **20-outlet slot query**: `PostgresSearchService.searchUncached` now passes the 20 returned `outletIds` into `availability.findAvailable`, shrinking wire rows from 1,500–2,000 to ≤ 60.
3. **Deterministic pagination**: every `ORDER BY` (including `sort=distance`) ends with `listing.id ASC`.
4. **Dropped redundant indexes**: migration `20261220234500_drop_redundant_slot_indexes` reclaimed 912 MB and improved write throughput by +46%.

## `EXPLAIN (ANALYZE, BUFFERS)` on `tablr_scale` (after index drop + 20-outlet filter)

- Full 500-outlet city availability query (`SlotInventory_outletId_startsAt_key`): Planning `12.779 ms`, Execution **`31.415 ms`**.
- **20-outlet page availability query** (matches `searchUncached`): Planning `3.429 ms`, Execution **`0.627 ms`**, `Buffers: shared hit=229`, returned **60 rows**.
- Autocomplete (`biryani` in Nagpur, `Outlet_name_trgm_idx`): Planning `2.984 ms`, Execution **`2.727 ms`**.
- City landing (Nagpur, popularity sort, `Offer_active_outlet_idx`): Planning `1.860 ms`, Execution **`5.734 ms`**.

## `k6` scenarios and PRD 2,000 RPS mapping

`perf/discovery.k6.js` defines two modes (`MODE=realistic` and `MODE=stress`):

- **`realistic` (1–3s random think time per VU):** models human browsing (~0.5 req/s/VU). **This is the scenario that maps to the PRD §13 planning peak of 2,000 search RPS** (roughly 4,000 concurrent browsing diners).
- **`stress` (closed-loop 50 ms pause):** models worst-case saturation / bot burst (~20× higher request rate per VU than humans) to find replica ceiling and tail-latency cliffs.

### Results at 200 VUs on `tablr_scale`

| Configuration                                               | Mode        | Throughput        | Search p50 / p95 / p99          | Autocomplete p50 / p95 / p99    | Errors    | Thresholds        |
| ----------------------------------------------------------- | ----------- | ----------------- | ------------------------------- | ------------------------------- | --------- | ----------------- |
| 1 replica (before: no Redis cache, 1,500-row slot query)    | `stress`    | 328.8 req/s       | 750.83 / **863.36** / 955.83 ms | 365.18 / **437.07** / 731.02 ms | 0.00%     | FAIL              |
| **1 replica (after: Redis + coalescing + 20-outlet slots)** | `stress`    | **1,136.4 req/s** | 134.41 / **200.07** / 273.01 ms | 78.39 / **174.75** / 217.41 ms  | **0.00%** | **PASS**          |
| 4 replicas + Nginx (cold start, sec 0–2)                    | `realistic` | 91.7 req/s        | 2.81 / **956.34** / 1,020 ms    | 2.40 / **688.58** / 787.79 ms   | 0.00%     | FAIL (cold burst) |
| **4 replicas + Nginx (warm)**                               | `realistic` | **93.6 req/s**    | 2.61 / **120.86** / 308.31 ms   | 2.19 / **125.22** / 292.93 ms   | **0.00%** | **PASS**          |
| **4 replicas + Nginx (warm)**                               | `stress`    | **2,127.4 req/s** | 29.78 / **111.74** / 382.88 ms  | 20.59 / **87.64** / 383.96 ms   | **0.00%** | **PASS**          |

## Scaling to 2,000 RPS (PRD §13)

- Moving from 1 replica (`1,136.4 req/s`, search p95 `200.07 ms`) to 4 replicas behind Nginx (`2,127.4 req/s`, search p95 `111.74 ms`) scaled throughput **1.87×** and nearly halved p95 latency while sharing one 12-CPU laptop with Postgres, Redis, and k6.
- **Even on this single laptop**, the 4-replica stack **passed 2,127.4 req/s** (> 2,000 RPS peak) with 0.00% errors and p95 well under 300 ms / 200 ms.
- **Production sizing estimate:** assuming 500–800 req/s safe sustained capacity per 2-vCPU replica behind a CDN honoring `s-maxage=15, stale-while-revalidate=15` and PgBouncer in front of Postgres, **4–6 replicas** cover the 2,000 RPS planning peak and **8–10 replicas** cover the 2× load-test requirement (4,000 RPS). Pre-warm pods via readiness probes before shifting traffic to avoid the cold-start spike observed in second 0–2.

## Scale-seed schedule and bulk-insert note

- `.github/workflows/scale-seed.yml` is now **manual (`workflow_dispatch`) + weekly** (`cron: "0 20 * * 6"`, Sunday 01:30 IST).
- Initial runtime on `tablr_scale` was **559.6 s** (5.04M `SlotInventory` rows). `SlotInventory` already uses pure server-side `INSERT INTO "SlotInventory" (...) SELECT ... FROM generate_series(...)` inside PostgreSQL (zero Node/TCP round trips, so client-side `COPY` would add network serialization overhead for synthetic data). Dropping the two redundant indexes (`912 MB`) directly reduces index-write cost during scale seeding by roughly half.
