# Discovery performance

## Targets (unchanged)

- Discovery and availability queries: p95 under 300 ms.
- Autocomplete API: p95 under 200 ms. The input waits 150 ms after the last keystroke before requesting suggestions.
- Initial home page JavaScript: no more than 170 KiB gzip (174,080 bytes).
- PRD §13 planning peak: 2,000 search requests per second (load-tested at 2× before each wave).

## What each benchmark proves (and does not prove)

Read every result below strictly for what its workload and cache headers show:

- **Hot-query `stress` results (previous `2,127.4 req/s` and new `1,757.3 req/s` on 4 replicas) are cache-assisted.** In the instrumented re-run on `tablr_scale`, `X-Cache` on search was **99.5% HIT, 0.3% COALESCED, 0.2% MISS** (autocomplete **97.9% HIT, 2.1% MISS**). That proves cached Redis + Nginx + Next.js serving speed on a small repeated query set. It does **not** prove uncached PostgreSQL throughput or diverse-query capacity.
- **The `realistic` run (`94.9 req/s`, previously `93.6 req/s`) is human-paced load at 200 VUs with 1–3 s think time.** It is **not** proof of the PRD §13 planning peak of 2,000 RPS; at ~0.5 req/s/VU it only shows low-latency browsing at ~95 req/s (`97.4%` search HIT).
- **The `diverse` run (5,500 distinct normalized queries, skewed `SKEW_POWER=4.0`) exposes real cache-miss pressure.** With caching enabled on 4 replicas, search hit ratio dropped to **52.7% HIT / 1.5% COALESCED / 45.8% MISS** and **failed both p95 targets** (`1,957.19 ms` search, `854.12 ms` autocomplete) at `607.3 req/s` on this single laptop.
- **Cold-path (`DISABLE_SEARCH_CACHE=true`, 100% `BYPASS`) passes both targets at 50 VUs after optimization**, on both 1 replica (`185.21 ms` search / `129.28 ms` AC p95) and 4 replicas (`286.96 ms` search / `131.06 ms` AC p95), and **fails at 200 VUs** because a single local PostgreSQL container (`shared_buffers = 128MB`, `work_mem = 4MB`) saturates around **367–434 req/s** total uncached discovery traffic.
- **Multi-replica path to 2,000 RPS on diverse traffic:** requires PgBouncer transaction pooling, a properly sized PostgreSQL primary plus read replicas (or OpenSearch per PRD §14.1), higher cache hit rates (pre-warming hot city queries and normalizing inputs), and load testing on separate nodes rather than one shared laptop.

## Test environment & contention notes

- Host: **12 logical CPUs** (`12th Gen Intel(R) Core(TM) i5-12450H`), ~3.3 GB free RAM during baseline checks.
- PostgreSQL 16 (Docker Compose): `max_connections = 100`, `shared_buffers = 128MB`, `work_mem = 4MB`.
- Redis 7 (Docker Compose): single container, AOF enabled.
- Database: `tablr_scale` — **8 cities, 4,000 live outlets, 5,040,000 `SlotInventory` rows**, 4,000 offers, 12,000 reviews, 20,000 photos.
- `k6` (`grafana/k6:latest`) was capped with `--cpus=2 --memory=512m` on `--network tablr_default` against `http://lb:8080` (4 replicas) or `http://web-1:3000` (1 replica). All containers share the same 12-CPU host, so multi-replica contention is worse than separate cloud nodes.
- `summaryTrendStats` in `perf/discovery.k6.js` explicitly computes `p(50)` (`med`), `p(95)`, and `p(99)`. Every run records `X-Cache` counters (`HIT`, `COALESCED`, `MISS`, `BYPASS`, `OTHER`) for both search and autocomplete.

## Step 1: Earlier root-cause diagnosis at 200 concurrent searches (before caching)

Profiled directly via Node.js V8 inspector + Prisma `$on("query")` timing against `tablr_scale` (200 concurrent × 2 rounds = 400 searches, default Prisma pool ≈ 25):

| Phase                             | p50        | p95        | p99        | Share   |
| --------------------------------- | ---------- | ---------- | ---------- | ------- |
| PostgreSQL SQL execution          | `3.0 ms`   | `16.0 ms`  | `50.0 ms`  | ~6%     |
| Prisma pool wait + engine parsing | `103.2 ms` | `234.1 ms` | —          | ~94%    |
| JSON serialization                | `0.007 ms` | `0.042 ms` | —          | < 0.02% |
| Total Node/Prisma wall            | `106.2 ms` | `250.1 ms` | `254.9 ms` | 100%    |

## `k6` scenarios (`perf/discovery.k6.js`)

- **`realistic`:** small hot query set, 1–3 s random think time per VU (~0.5 req/s/VU).
- **`stress`:** small hot query set, closed-loop 50 ms pause (tests cache-assisted serving ceiling and expiry bursts).
- **`diverse`:** deterministic `SharedArray` pool of **5,500 distinct normalized search queries** (8 cities, next 30 IST dates, 16 15-minute time buckets, party sizes 1–8, 6 filter modes, 6 sorts including distance by locality, pages 1–3) generated via coprime stride over the 3,317,760-tuple Cartesian product, plus **584 distinct autocomplete prefix queries**, sampled with a skewed power-law distribution (`SKEW_POWER=4.0`). Closed-loop 50 ms pause.
- **`DISABLE_SEARCH_CACHE=true`:** validated env flag in `@tablr/config` that bypasses both Redis search caching (including in-flight coalescing) and in-process autocomplete caching, returning `X-Cache: BYPASS` and `Cache-Control: no-store, max-age=0`.

## Cache-enabled results (4 replicas + Nginx, 200 VUs, `tablr_scale`)

| Mode / run                                                     | Throughput      | Search p50 / p95 / p99            | Autocomplete p50 / p95 / p99   | Search `X-Cache` (HIT / COAL / MISS)           | AC `X-Cache` (HIT / COAL / MISS)              | Errors | Thresholds                   |
| -------------------------------------------------------------- | --------------- | --------------------------------- | ------------------------------ | ---------------------------------------------- | --------------------------------------------- | ------ | ---------------------------- |
| `stress` (prior uninstrumented run, warm)                      | `2,127.4 req/s` | `29.78 / 111.74 / 382.88 ms`      | `20.59 / 87.64 / 383.96 ms`    | _not recorded in prior script; same hot loop_  | _not recorded_                                | 0.00%  | PASS (cache-assisted)        |
| `stress` (cold Redis flushed just before run)                  | `1,451.9 req/s` | `37.38 / 359.33 / n/a* ms`        | `26.46 / 196.36 / n/a* ms`     | **93.4% / 3.5% / 3.1%** (22,301 / 830 / 742)   | **97.4% / 0.0% / 2.6%** (19,299 / 0 / 523)    | 0.00%  | FAIL (cold/TTL burst)        |
| `stress` (pre-warmed 5 s, `pool=15/rep`)                       | `1,757.3 req/s` | `40.27 / 238.19 / 550.06 ms`      | `27.10 / 190.77 / 526.81 ms`   | **99.5% / 0.3% / 0.2%** (29,922 / 78 / 74)     | **97.9% / 0.0% / 2.1%** (22,368 / 0 / 489)    | 0.00%  | PASS (cache-assisted)        |
| `realistic` (1–3 s think time, `pool=15/rep`)                  | `94.9 req/s`    | `2.22 / 36.86 / 63.02 ms`         | `1.85 / 25.17 / 64.43 ms`      | **97.4% / 0.0% / 2.6%** (1,821 / 0 / 49)       | **78.1% / 0.0% / 21.9%** (966 / 0 / 271)      | 0.00%  | PASS (human-paced ~95 req/s) |
| `diverse` (5,500 queries, `pool=15/rep`, before cold-path fix) | `686.6 req/s`   | `60.03 / 2,389.07 / 3,245.70 ms`  | `8.74 / 655.25 / 1,225.51 ms`  | **52.2% / 1.2% / 46.6%** (2,958 / 68 / 2,640)  | **77.3% / 0.0% / 22.7%** (11,772 / 0 / 3,460) | 0.00%  | **FAIL**                     |
| `diverse` (5,500 queries, `pool=5/rep`, after cold-path fix)   | `607.3 req/s`   | `103.39 / 1,957.19 / 2,509.40 ms` | `22.79 / 854.12 / 1,214.51 ms` | **52.7% / 1.5% / 45.8%** (3,521 / 100 / 3,054) | **72.8% / 0.0% / 27.2%** (8,531 / 0 / 3,190)  | 0.00%  | **FAIL**                     |

_\*Run executed before `p(99)` was added to `summaryTrendStats`._

## Cold-path optimization (`DISABLE_SEARCH_CACHE=true`, 100% `BYPASS`, `MODE=diverse`)

**Why 4 replicas was initially 2× slower than 1 replica on the cold path:**

1. `PostgresSearchService.searchUncached` ran `Photo` and `OutletCuisine` `LEFT JOIN LATERAL` lookups on all **500** city candidates before `LIMIT 20`, even when no text query was supplied (`5,077` buffer hits + `12` reads, `10.080 ms`).
2. Each replica ran `connection_limit=15`, so 4 replicas pushed **60 concurrent queries** into one PostgreSQL container on a 12-CPU host, causing severe backend thrashing vs 1 replica's 15 connections.

**Changes applied:**

1. Moved `Photo` and `OutletCuisine` lateral joins outside `LIMIT 20 OFFSET ${offset}` (joining `cuisine_names` inside the candidate CTE only when `q` is non-empty).
2. Lowered `connection_limit` per replica in `docker-compose.yml` from `15` to `5` (`20` total active Postgres backends across 4 replicas). For production, deploy **PgBouncer in transaction-pooling mode** in front of PostgreSQL (`default_pool_size` sized to DB vCPUs) rather than scaling raw backend counts linearly with web pods.

**`EXPLAIN (ANALYZE, BUFFERS)` on `tablr_scale` (Nagpur, dinner availability, no text query):**

- Before: Planning `4.616 ms`, Execution **`10.080 ms`**, Buffers `shared hit=5,077 read=12` (`Photo` 500 loops / 1,500 hits; `OutletCuisine` 500 loops / 1,002 hits).
- After (deferred laterals): Planning `4.439 ms`, Execution **`5.056 ms`** (**−49.8%**), Buffers `shared hit=2,689` (**−47.0%**; `Photo` 20 loops / 60 hits; `OutletCuisine` 20 loops / 42 hits).
- After M4.1b (`AND NOT "isBlocked" AND NOT "isStopSell"` filter, `tablr_scale` after `ANALYZE "SlotInventory"`): cold first run post-DDL Planning `5.266 ms` / Execution `22.993 ms` (`shared hit=2,344 read=342`); warm re-runs Planning **`3.411–3.773 ms`**, Execution **`3.733–3.791 ms`**, Buffers **`shared hit=2,686`** (`SlotInventory_outletId_startsAt_key` 500 loops / 2,500 hits; `Photo` 20 loops / 60 hits; `OutletCuisine` 20 loops / 42 hits) — no regression.

### Cold-path `k6` before vs after (`MODE=diverse`, 5,500 queries, 100.0% `BYPASS`, 0.00% errors)

| Configuration                  | Stage                                        | Throughput        | Search p50 / p95 / p99            | Autocomplete p50 / p95 / p99     | Thresholds                   |
| ------------------------------ | -------------------------------------------- | ----------------- | --------------------------------- | -------------------------------- | ---------------------------- |
| 1 replica, 50 VUs              | Before (`pool=15`, CTE laterals)             | `297.0 req/s`     | `150.59 / 250.74 / 337.43 ms`     | `72.45 / 136.40 / 196.08 ms`     | PASS                         |
| **1 replica, 50 VUs**          | **After (`pool=5`, deferred laterals)**      | **`358.2 req/s`** | **`94.12 / 185.21 / 252.80 ms`**  | **`63.30 / 129.28 / 194.03 ms`** | **PASS (−26.1% search p95)** |
| 4 replicas + Nginx, 50 VUs     | Before (`4×15=60` pool)                      | `298.5 req/s`     | `202.35 / 514.16 / 784.71 ms`     | `38.68 / 126.47 / 208.97 ms`     | **FAIL**                     |
| **4 replicas + Nginx, 50 VUs** | **After (`4×5=20` pool, deferred laterals)** | **`335.6 req/s`** | **`130.53 / 286.96 / 376.19 ms`** | **`49.85 / 131.06 / 178.50 ms`** | **PASS (−44.2% search p95)** |
| 1 replica, 200 VUs             | Before (`pool=15`)                           | `331.3 req/s`     | `756.53 / 885.32 / 1,388.55 ms`   | `373.06 / 469.93 / 528.62 ms`    | FAIL                         |
| 1 replica, 200 VUs             | After (`pool=5`, deferred laterals)          | `434.3 req/s`     | `505.94 / 616.65 / 790.72 ms`     | `301.79 / 474.75 / 535.82 ms`    | FAIL (+31.1% RPS)            |
| 4 replicas + Nginx, 200 VUs    | Before (`4×15=60` pool)                      | `329.7 req/s`     | `763.59 / 2,187.63 / 2,650.13 ms` | `220.69 / 941.69 / 1,068.16 ms`  | FAIL                         |
| 4 replicas + Nginx, 200 VUs    | After (`4×5=20` pool, deferred laterals)     | `366.6 req/s`     | `532.57 / 1,962.43 / 2,176.95 ms` | `255.16 / 956.54 / 1,101.78 ms`  | FAIL (+11.2% RPS)            |

## `SlotInventory` index drop, `fillfactor = 75`, and row-lock contention benchmarks

### 1. Covering-index drop A/B (earlier run, 50 workers × 100 updates, before `fillfactor = 75`)

| Metric       | WITH `SlotInventory_avail_cover_idx` | WITHOUT `SlotInventory_avail_cover_idx` | Delta  |
| ------------ | ------------------------------------ | --------------------------------------- | ------ |
| Elapsed time | `1,840.2 ms`                         | `1,260.3 ms`                            | −31.5% |
| Throughput   | `2,717.1 upd/s`                      | `3,967.2 upd/s`                         | +46.0% |
| Index growth | `136.0 KiB`                          | `64.0 KiB`                              | −52.9% |

Dropping duplicate `SlotInventory_outletId_startsAt_idx` (498 MB) and `SlotInventory_avail_cover_idx` (414 MB) cut total `SlotInventory` index size from `1,816 MB` to `904 MB` (and `601.8 MiB` after `VACUUM FULL`).

### 2. `fillfactor = 75` HOT-update benchmark (`packages/db/prisma/bench-slot-inventory.ts hot`)

Both runs started from a freshly rewritten `VACUUM FULL "SlotInventory"` + `ANALYZE "SlotInventory"` on `tablr_scale` (5,040,000 rows), disconnecting all 50 worker backends before reading `pg_stat_user_tables` so all `n_tup_upd = 5,000` updates flushed accurately:

| Metric                                    | `fillfactor = 100` (default, freshly packed) | `fillfactor = 75` (migration `20261221000000`) | Delta                  |
| ----------------------------------------- | -------------------------------------------- | ---------------------------------------------- | ---------------------- |
| Heap size (5.04M rows)                    | `635,199,488 B` (605.8 MiB)                  | `842,612,736 B` (803.6 MiB)                    | **+207.4 MB (+32.7%)** |
| Index size (3 indexes)                    | `630,996,992 B` (601.8 MiB)                  | `630,996,992 B` (601.8 MiB)                    | `0 B`                  |
| Total table + index size                  | `1,266,196,480 B` (1.18 GiB)                 | `1,473,609,728 B` (1.37 GiB)                   | **+16.4%**             |
| Elapsed (50 workers × 100 upd)            | `6,568.1 ms`                                 | **`878.1 ms`**                                 | **−86.6%**             |
| Throughput                                | `761.3 upd/s`                                | **`5,694.0 upd/s`**                            | **+7.48×**             |
| HOT updates (`n_tup_hot_upd / n_tup_upd`) | `4,713 / 5,000` (**94.3%**)                  | `5,000 / 5,000` (**100.0%**)                   | **+5.7 pp**            |
| Heap growth during benchmark              | `+139,264 B`                                 | **`0 B`**                                      | Zero page spills       |

Note: once a `fillfactor = 100` table already had free space left by prior updates (non-packed intermediate run), HOT also reached `100.0%` (`6,100.5 upd/s`). The benefit of `fillfactor = 75` is specifically eliminating page-overflow stalls on freshly loaded/packed pages at a predictable +32.7% heap trade-off (+16.4% total including indexes).

### 3. Row-lock contention benchmark (`packages/db/prisma/bench-slot-inventory.ts contention`)

50 concurrent workers × 40 transactions = **2,000 transactions** repeatedly locking and updating the **same 5 rows** via `SELECT ... FOR UPDATE` (10 ms `pg_stat_activity` lock-wait sampler):

| Metric                                        | Freshly packed `fillfactor = 100`      | Warmed `fillfactor = 100`             | Freshly packed `fillfactor = 75`          |
| --------------------------------------------- | -------------------------------------- | ------------------------------------- | ----------------------------------------- |
| Throughput                                    | `425.2 txn/s`                          | `1,176.3 txn/s`                       | **`1,208.2 txn/s`**                       |
| Latency p50 / p95 / p99 / max                 | `47.4 / 456.71 / 927.39 / 2,126.55 ms` | `21.04 / 131.30 / 201.38 / 377.40 ms` | **`22.31 / 110.81 / 146.94 / 223.00 ms`** |
| Avg / max concurrent lock waiters             | `36.1 / 45`                            | `35.6 / 44`                           | `37.0 / 45`                               |
| Lock wait samples (`tuple` / `transactionid`) | `8,228 / 2,266`                        | `4,019 / 889`                         | `4,083 / 947`                             |
| HOT updates                                   | `1,919 / 2,000` (96.0%)                | `1,933 / 2,000` (96.7%)               | `1,925 / 2,000` (96.3%)                   |
| Errors / deadlocks                            | `0`                                    | `0`                                   | `0`                                       |

See `docs/DECISIONS.md` for M4 booking-engine implications (`lock_timeout`, deterministic lock ordering, zero external I/O inside `FOR UPDATE` transactions).

## M4.2 conditional-update contention benchmark (`tablr_scale`, `fillfactor = 75`)

Extended `packages/db/prisma/bench-slot-inventory.ts` with mode `conditional-update`, guarded to refuse any database other than `tablr_scale` or `*_bench`. Target rows' capacities are raised temporarily for the run (so every transaction performs a real `UPDATE` instead of returning `null` at cover 28) and restored with counters zeroed in `finally`. Full-transaction runs insert `Booking` (`HELD`), `SlotHold` (`ACTIVE`), and `BookingEvent` (`TRANSITION`, `bookingVersion = 1`) in the same transaction (triggering all M4.1b `BEFORE`/`DEFERRABLE` triggers) and clean booking tables via statement-level `TRUNCATE` (dropping/re-adding `Review_bookingId_fkey` inside the same transaction after verifying 0 reviews link to bookings, preserving all 12,000 seeded reviews).

### 1. Driver comparison & baseline comparison (`50 workers × 40 txns × 5 hot rows`, `counter-only`)

| Run                                                    | Throughput          | p50 / p95 / p99 / max                 | `poolWait` p95 | `txWork` p95 | Waiters (avg / max) | HOT %   | `55P03` / `40P01` / err | Drift   |
| ------------------------------------------------------ | ------------------- | ------------------------------------- | -------------- | ------------ | ------------------- | ------- | ----------------------- | ------- |
| Prior baseline (`SELECT ... FOR UPDATE`, bare, no SET) | **`1,208.2 txn/s`** | `22.31 / 110.81 / 146.94 / 223.00 ms` | n/a            | n/a          | `37.0 / 45`         | `96.3%` | `0 / 0 / 0`             | n/a     |
| M4.2 `conditional-update` (`pg`, `pool=52`)            | `1,021.5 txn/s`     | `26.94 / 136.14 / 296.77 / 483.40 ms` | `0.04 ms`      | `117.54 ms`  | `29.2 / 43`         | `96.5%` | `0 / 0 / 0`             | `0 / 0` |
| M4.2 `conditional-update` (`prisma`, `pool=52`)        | `1,055.6 txn/s`     | `25.41 / 140.91 / 303.80 / 435.50 ms` | n/a            | `111.83 ms`  | `27.7 / 41`         | `96.9%` | `0 / 0 / 0`             | `0 / 0` |

**Where the time went vs baseline (diagnostic isolation, `50 × 5`, `pg`, `pool=52`):**

| Variant                                                                     | Round-trips/tx | Throughput          | p50        | p95            | p99         |
| --------------------------------------------------------------------------- | -------------: | ------------------- | ---------- | -------------- | ----------- |
| `BEGIN` + 3× separate `SET LOCAL` + full `reserveCovers` + `COMMIT`         |              6 | `1,083.3 txn/s`     | `10.59 ms` | `188.13 ms`    | `375.14 ms` |
| Batched `BEGIN; SET LOCAL ...;` + full `reserveCovers` + `COMMIT`           |              3 | `1,351.9 txn/s`     | `6.34 ms`  | `167.87 ms`    | `403.12 ms` |
| Batched `BEGIN; SET LOCAL ...;` + bare `UPDATE` (no `Outlet`/`BlockedDate`) |              3 | **`1,864.2 txn/s`** | `9.38 ms`  | **`93.42 ms`** | `183.31 ms` |
| Baseline `SELECT ... FOR UPDATE` + bare `UPDATE` (no `SET LOCAL`)           |              4 | `1,542.9 txn/s`     | `12.28 ms` | `111.54 ms`    | `193.94 ms` |

Pool wait was negligible (`0.04 ms` p95). The `−15.5%` throughput / `+25.3 ms` p95 gap vs the earlier bare baseline comes entirely from **3 extra `SET LOCAL` round-trips** (`~269 txn/s`) plus the **`Outlet` `EXISTS` / `BlockedDate` `NOT EXISTS` / `updatedAt`** work inside `reserveCovers` (`~512 txn/s`). With equivalent SQL work, single conditional `UPDATE` beats `SELECT ... FOR UPDATE` by **`+20.8%` throughput and `−16.2%` p95**.

**Driver recommendation:** `pg` and Prisma (`$transaction` + `$queryRawUnsafe`) were within ~3–4% under 50-worker row-lock contention with ample pool size (`pool=52`) and a 1-row result (unlike discovery profiling where 200 concurrent queries queued on a ~25-connection Prisma pool). We still recommend **`pg` via `SqlPool`** for the booking write path — lower tail latency (`p95 136.14 vs 140.91 ms`), direct SQLSTATE properties (`err.code`), explicit `poolWaitMs` instrumentation, clean `PgBouncer` transaction-pooling behavior, and zero driver dependency in `@tablr/booking-engine`. See `docs/DECISIONS.md`.

### 2. Full contention matrix (`pg` driver, `tablr_scale`, `fillfactor = 75`)

| Run                                        | Shape        | Mode / pool               | Throughput        | p50 / p95 / p99 / max                            | `poolWait` p95 | `txWork` p95  | Waiters (avg / max) | HOT %   | `55P03` / `40P01` / err | Drift   |
| ------------------------------------------ | ------------ | ------------------------- | ----------------- | ------------------------------------------------ | -------------- | ------------- | ------------------- | ------- | ----------------------- | ------- |
| `50 × 1` (2,000 txns)                      | counter-only | direct (`pool=52`)        | `405.9 txn/s`     | `71.43 / 365.79 / 528.87 / 1,206.57 ms`          | `0.04 ms`      | `351.17 ms`   | `36.2 / 49`         | `98.2%` | `0 / 0 / 0`             | `0 / 0` |
| `50 × 5` (2,000 txns)                      | counter-only | direct (`pool=52`)        | `1,021.5 txn/s`   | `26.94 / 136.14 / 296.77 / 483.40 ms`            | `0.04 ms`      | `117.54 ms`   | `29.2 / 43`         | `96.5%` | `0 / 0 / 0`             | `0 / 0` |
| `50 × 50` (2,000 txns)                     | counter-only | direct (`pool=52`)        | `742.8 txn/s`     | `48.27 / 118.28 / 507.34 / 771.19 ms`            | `0.04 ms`      | `73.82 ms`    | `4.9 / 16`          | `100%`  | `0 / 0 / 0`             | `0 / 0` |
| `50 × 1` (2,000 txns)                      | full         | direct (`pool=52`)        | `217.2 txn/s`     | `129.69 / 665.35 / 1,118.31 / 1,841.05 ms`       | `0.06 ms`      | `646.25 ms`   | `42.4 / 49`         | `98.2%` | `0 / 0 / 0`             | `0 / 0` |
| `50 × 5` (2,000 txns)                      | full         | direct (`pool=52`)        | `539.5 txn/s`     | `35.39 / 317.56 / 549.82 / 1,736.57 ms`          | `0.05 ms`      | `276.15 ms`   | `33.9 / 45`         | `96.3%` | `0 / 0 / 0`             | `0 / 0` |
| **`50 × 50` (2,000 txns)**                 | **full**     | **direct (`pool=52`)**    | **`713.2 txn/s`** | **`53.85 / 137.22 / 477.54 / 570.44 ms`**        | `0.04 ms`      | `113.27 ms`   | `11.8 / 20`         | `98.9%` | `0 / 0 / 0`             | `0 / 0` |
| `200 × 1` (4,000 txns)                     | counter-only | direct (`pool=80`)        | `385.5 txn/s`     | `421.85 / 959.51 / 1,369.15 / 2,365.69 ms`       | `339.56 ms`    | `639.15 ms`   | `55.7 / 79`         | `98.0%` | `0 / 0 / 0`             | `0 / 0` |
| `200 × 5` (4,000 txns)                     | counter-only | direct (`pool=80`)        | `903.1 txn/s`     | `151.21 / 525.63 / 909.86 / 1,984.04 ms`         | `172.86 ms`    | `339.07 ms`   | `52.4 / 75`         | `96.5%` | `0 / 0 / 0`             | `0 / 0` |
| `200 × 50` (4,000 txns)                    | counter-only | direct (`pool=80`)        | `1,262.6 txn/s`   | `134.35 / 300.09 / 451.06 / 680.12 ms`           | `211.18 ms`    | `82.10 ms`    | `17.5 / 40`         | `99.1%` | `0 / 0 / 0`             | `0 / 0` |
| `200 × 1` (4,000 txns)                     | counter-only | PgBouncer (`pool=25`)     | `250.9 txn/s`     | `716.99 / 1,111.35 / 1,626.65 / 2,162.12 ms`     | `0.51 ms`      | `261.69 ms`   | `21.3 / 24`         | `97.8%` | `0 / 0 / 0`             | `0 / 0` |
| `200 × 5` (4,000 txns)                     | counter-only | PgBouncer (`pool=25`)     | `551.6 txn/s`     | `311.03 / 792.04 / 1,014.65 / 1,296.95 ms`       | `0.31 ms`      | `86.23 ms`    | `14.1 / 20`         | `97.7%` | `0 / 0 / 0`             | `0 / 0` |
| `200 × 50` (4,000 txns)                    | counter-only | PgBouncer (`pool=25`)     | `871.9 txn/s`     | `183.81 / 363.64 / 912.01 / 950.33 ms`           | `0.30 ms`      | `16.28 ms`    | `0.8 / 5`           | `99.9%` | `0 / 0 / 0`             | `0 / 0` |
| `200 × 1` (4,000 txns, PgBouncer stopped)  | full         | direct (`pool=80`)        | `193.0 txn/s`     | `857.77 / 1,873.05 / 2,626.17 / 3,578.03 ms`     | `746.51 ms`    | `1,248.77 ms` | `69.9 / 79`         | `98.1%` | `0 / 0 / 2*`            | `0 / 0` |
| `200 × 5` (4,000 txns, PgBouncer stopped)  | full         | direct (`pool=80`)        | `512.9 txn/s`     | `302.44 / 770.64 / 1,072.03 / 2,073.43 ms`       | `299.13 ms`    | `485.63 ms`   | `64.8 / 75`         | `96.6%` | `0 / 0 / 0`             | `0 / 0` |
| `200 × 50` (4,000 txns, PgBouncer stopped) | full         | direct (`pool=80`)        | `715.5 txn/s`     | `247.56 / 473.95 / 755.27 / 1,137.62 ms`         | `204.27 ms`    | `186.30 ms`   | `25.8 / 58`         | `97.0%` | `0 / 0 / 0`             | `0 / 0` |
| **`200 × 1` (4,000 txns)**                 | **full**     | **PgBouncer (`pool=25`)** | **`203.4 txn/s`** | **`914.46 / 1,288.84 / 1,796.73 / 2,189.50 ms`** | `0.22 ms`      | `331.34 ms`   | `22.2 / 24`         | `97.6%` | `0 / 0 / 0`             | `0 / 0` |
| `200 × 5` (4,000 txns)                     | full         | PgBouncer (`pool=25`)     | `501.2 txn/s`     | `351.98 / 789.74 / 1,071.74 / 1,210.45 ms`       | `0.21 ms`      | `109.52 ms`   | `15.1 / 20`         | `97.8%` | `0 / 0 / 0`             | `0 / 0` |
| **`200 × 50` (4,000 txns)**                | **full**     | **PgBouncer (`pool=25`)** | **`660.3 txn/s`** | **`261.16 / 370.00 / 1,039.30 / 1,126.79 ms`**   | `0.24 ms`      | `41.53 ms`    | `1.3 / 6`           | `99.8%` | `0 / 0 / 0`             | `0 / 0` |

_\*2 `statement_timeout` errors (`57014`) on direct `200 × 1` full (`txWork max = 3,000.96 ms`). Also, in the first pass while PgBouncer was still holding ~25 idle pooled backends open, direct `pool=80` exceeded Postgres `max_connections = 100` and hit `sorry, too many clients already` (`3,216` / `2,518` / `992` errors on `1` / `5` / `50` hot rows, with `0` drift and `0` deadlocks)._

### 3. §15.2 pass criteria verdicts (targets unchanged)

| Criterion                                        | Target                                                                  | Actual                                                           | Verdict                                                              |
| ------------------------------------------------ | ----------------------------------------------------------------------- | ---------------------------------------------------------------- | -------------------------------------------------------------------- |
| 1. `50 × 5` counter-only vs baseline             | `>= 1,208.2 txn/s`, `p95 <= 110.81 ms`, `0` deadlocks/err, HOT `>= 95%` | `1,021.5 txn/s`, `p95 136.14 ms`, `0` deadlocks/err, HOT `96.5%` | **MISS** on throughput/p95 (round-trips + subqueries — see §1 above) |
| 1b. `50 × 5` after A3 batched `BEGIN; SET LOCAL` | `>= 1,208.2 txn/s`, `p95 <= 110.81 ms`, `0` deadlocks/err, HOT `>= 95%` | `1,227.7 txn/s`, `p95 125.74 ms`, `0` deadlocks/err, HOT `96.4%` | **PASS** throughput; **MISS** p95 (+14.9 ms from Outlet/BlockedDate) |
| 2. `50 × 50` full-tx                             | `>= 200 txn/s`, `p95 <= 300 ms`, `0` deadlocks, `0` drift               | `713.2 txn/s`, `p95 137.22 ms`, `0` deadlocks, `0` drift         | **PASS**                                                             |
| 3. `200 × 50` full-tx (pooled, PgBouncer)        | `p95 <= 800 ms`, `55P03 < 1%`, `0` deadlocks, `0` drift                 | `p95 370.00 ms`, `55P03 0.0%`, `0` deadlocks, `0` drift          | **PASS**                                                             |
| 4. `200 × 1` full-tx extreme hotspot (PgBouncer) | `0` deadlocks, `0` drift, graceful bounded latency                      | `0` deadlocks, `0` drift, `max 2,189.50 ms`, `0` errors          | **PASS**                                                             |

> **Scope note (A4d):** The `"full"` shape in the M4.2 matrix inserts `Booking`, `SlotHold`, and `BookingEvent` after `reserveCovers`, and **excludes** the Tier 1 `User` row lock, the `BK-08` quota/overlap query, the `IdempotencyKey` insert/update, and the `OutboxEvent` insert. The end-to-end booking benchmark including all of those steps will be run at the end of **M4.4**.

## M4.2b follow-up benchmarks (A3 batching, A4 rejection/viral, B6 EXPLAIN)

All runs executed on `tablr_scale` (`fillfactor = 75`, 5.04M `SlotInventory` rows; Postgres `max_connections = 100`; PgBouncer `DEFAULT_POOL_SIZE = 25`). Direct runs stopped PgBouncer first so `poolMax <= 80` stayed under `max_connections = 100`.

### 1. A3: `tx.ts` single simple-protocol `BEGIN; SET LOCAL ...;` (`50 × 5` counter-only, direct `pool=52`)

| Variant                                     | Round-trips/tx | Throughput          | p50 / p95 / p99 / max                 | Waiters (avg / max) | HOT %   | `55P03` / `40P01` / err | Drift   |
| ------------------------------------------- | -------------: | ------------------- | ------------------------------------- | ------------------- | ------- | ----------------------- | ------- |
| Before (fresh run, separate `SET LOCAL`)    |              6 | `936.1 txn/s`       | `31.57 / 143.83 / 381.05 / 492.42 ms` | `27.1 / 45`         | `96.3%` | `0 / 0 / 0`             | `0 / 0` |
| Prior recorded run (separate `SET LOCAL`)   |              6 | `1,021.5 txn/s`     | `26.94 / 136.14 / 296.77 / 483.40 ms` | `29.2 / 43`         | `96.5%` | `0 / 0 / 0`             | `0 / 0` |
| **After (batched `BEGIN; SET LOCAL ...;`)** |          **3** | **`1,227.7 txn/s`** | `22.06 / 125.74 / 240.18 / 409.37 ms` | `33.0 / 45`         | `96.4%` | `0 / 0 / 0`             | `0 / 0` |

Throughput improved **`+31.2%`** vs fresh before (`+20.2%` vs prior recorded run), `p95` dropped **`−12.6%`**, and `p99` dropped **`−37.0%`**.

### 2. A4a & A4c: Rejection path (`totalCovers = 2`, 200 workers requesting 2 covers repeatedly)

| Run                                         | Mode / pool            | Winners / Rejections  | Rej/s (overall / post-fill) | First rej after fill | p50 / p95 / p99 / max (all)                  | Waiters (avg / max) | `55P03` / err | Drift |
| ------------------------------------------- | ---------------------- | --------------------- | --------------------------- | -------------------: | -------------------------------------------- | ------------------- | ------------- | ----- |
| `200 × 1` (locked)                          | direct (`pool=80`)     | `1 / 199`             | `458.7 / 850.2`             |            `2.32 ms` | `322.04 / 405.38 / 418.12 / 427.88 ms`       | `0.0 / 0`           | `0 / 0`       | `0`   |
| `200 × 5` (locked)                          | direct (`pool=80`)     | `1 / 999`             | `1,269.6 / 1,603.4`         |           `14.23 ms` | `97.99 / 383.59 / 505.15 / 566.61 ms`        | `0.1 / 1`           | `0 / 0`       | `0`   |
| `200 × 5` (`PRECHECK_FAST_FAIL`, exp. only) | direct (`pool=40`)     | `1 / 999` (`800` pre) | `1,886.3 / 4,135.2`         |            `1.09 ms` | `12.38 / 438.28 / 468.80 / 471.92 ms`        | `0.1 / 2`           | `0 / 0`       | `0`   |
| `200 × 1` (locked)                          | PgBouncer (`pool=202`) | `1 / 199`             | `183.4 / 1,348.1`           |            `0.74 ms` | `977.97 / 1,016.85 / 1,031.27 / 1,035.33 ms` | `0.0 / 2`           | `0 / 0`       | `0`   |
| `200 × 5` (locked)                          | PgBouncer (`pool=202`) | `1 / 999`             | `709.0 / 1,750.1`           |            `4.36 ms` | `120.88 / 894.16 / 913.46 / 951.74 ms`       | `0.8 / 19`          | `0 / 0`       | `0`   |
| `200 × 5` (`PRECHECK_FAST_FAIL`, exp. only) | PgBouncer (`pool=100`) | `1 / 999` (`800` pre) | `899.7 / 4,530.6`           |            `1.73 ms` | `34.98 / 956.78 / 984.72 / 1,002.53 ms`      | `1.3 / 23`          | `0 / 0`       | `0`   |

> **A4c recommendation (experiment only — NOT shipped):** Do **not** add an unlocked pre-check to `@tablr/booking-engine`. See `docs/DECISIONS.md` for full reasoning (extra round-trip on successes, initial burst still hits lock, stale-rejection risk against lazy reclaim, and locked rejections already hit `1,603–1,750` post-fill rej/s with `0` `55P03`).

### 3. A4b: Viral slot (capacity 30, 200 workers, party sizes 1..4, hold + immediate release loop, 30 s)

| Mode / pool            | Total txns | Holds / Releases / Rej   | Throughput (txn/s / holds/s / rej/s) | Overall p50 / p95 / p99 / max           | Hold p95    | Release p95 | Rej p95     | Waiters (avg / max) | `55P03` / err | Drift |
| ---------------------- | ---------: | ------------------------ | ------------------------------------ | --------------------------------------- | ----------- | ----------- | ----------- | ------------------- | ------------- | ----- |
| direct (`pool=80`)     |   `54,269` | `2,395 / 2,395 / 49,479` | `1,798.1 / 79.4 / 1,639.4`           | `72.67 / 357.20 / 721.00 / 2,513.88 ms` | `713.52 ms` | `764.90 ms` | `240.36 ms` | `63.9 / 79`         | `0 / 0`       | `0`   |
| PgBouncer (`pool=202`) |   `36,275` | `2,983 / 2,983 / 30,309` | `1,199.7 / 98.7 / 1,002.4`           | `153.28 / 252.52 / 390.41 / 931.08 ms`  | `309.96 ms` | `318.80 ms` | `215.96 ms` | `17.9 / 24`         | `0 / 0`       | `0`   |

PgBouncer transaction pooling (`DEFAULT_POOL_SIZE = 25`) raised successful hold throughput by **`+24.3%`** (`79.4 → 98.7 holds/s`) while cutting viral-slot tail latency sharply (**p95 `−29.3%`, p99 `−45.9%`, max `−63.0%`**) and capping lock waiters (`24` vs `79`), with **`0` `55P03`** and **`0` drift**.

### 4. B6: Live availability `EXPLAIN (ANALYZE, BUFFERS)` with expired-hold subtraction (`tablr_scale`)

- Empty `SlotHold`: Planning `3.845 ms`, Execution `0.394 ms`, `shared hit=10 read=2` (optimizer picked `Seq Scan` on empty `SlotHold`).
- With **500 mixed `SlotHold` rows** (40 `ACTIVE` — 20 expired, 20 unexpired — plus 460 `EXPIRED`, `ANALYZE "SlotHold"`, rolled back cleanly): Planning **`1.223 ms`**, Execution **`0.236 ms`**, Buffers **`shared hit=48`**; inner lateral probed **`Index Scan using "SlotHold_inventory_active_idx"`** (`loops=14`, `actual time=0.001..0.002 ms`, `shared hit=24`).

## Scale-seed schedule and bulk-insert note

- `.github/workflows/scale-seed.yml` runs manually (`workflow_dispatch`) and weekly (`cron: "0 20 * * 6"`, Sunday 01:30 IST).
- Initial runtime on `tablr_scale` was **559.6 s** (5.04M `SlotInventory` rows) using server-side `INSERT INTO "SlotInventory" (...) SELECT ... FROM generate_series(...)`.
- Hosted runner timing and disk headroom cannot be verified locally until executed on GitHub Actions.
