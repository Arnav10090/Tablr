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

## Scale-seed schedule and bulk-insert note

- `.github/workflows/scale-seed.yml` runs manually (`workflow_dispatch`) and weekly (`cron: "0 20 * * 6"`, Sunday 01:30 IST).
- Initial runtime on `tablr_scale` was **559.6 s** (5.04M `SlotInventory` rows) using server-side `INSERT INTO "SlotInventory" (...) SELECT ... FROM generate_series(...)`.
- Hosted runner timing and disk headroom cannot be verified locally until executed on GitHub Actions.
