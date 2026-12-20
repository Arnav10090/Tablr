# Discovery performance

## Targets

- Discovery and availability queries: p95 under 300 ms (not weakened).
- Autocomplete API: p95 under 200 ms (not weakened). The input waits 150 ms after the last keystroke before requesting suggestions.
- Initial home page JavaScript: no more than 170 KiB gzip (174,080 bytes).

## Scale dataset

Database: `tablr_scale` (PostgreSQL 16 in Docker Compose), populated via `pnpm db:seed:scale`:

- **8 cities** (Nagpur, Pune, Mumbai, Bengaluru, Delhi NCR, Hyderabad, Chennai, Kolkata)
- **4,000 live outlets** (500 per city)
- **5,040,000 `SlotInventory` rows** (90 days × 14 lunch/dinner slots/day × 4,000 outlets)
- **4,000 offers**, **12,000 reviews**, **20,000 photos**

## What we changed for scale performance

1. Added migration `20261220233000_perf_indexes`:
   - `SlotInventory_avail_cover_idx`: covering index on `("outletId", "startsAt") INCLUDE ("onlineCap", "heldCovers", "bookedCovers", "totalCovers", "overbookingTolerance")` so availability checks execute as Index Only Scans with `Heap Fetches: 0`.
   - `Outlet_cityId_status_ratingCount_idx`: composite index on `("cityId", "status", "ratingCount" DESC)` for city-landing popularity sort.
   - `Offer_active_outlet_idx`: partial index on `("outletId", "percentOff" DESC) WHERE active = true`.
2. Limited `PostgresAvailabilityService.findAvailable` in SQL using `ROW_NUMBER() OVER (PARTITION BY s."outletId" ORDER BY s."startsAt" ASC) <= 3` so PostgreSQL returns at most 3 slots per outlet over the wire instead of all matching evening slots.
3. Added a bounded 15-second process-local cache (max 500 entries) inside `PostgresSearchService.autocomplete` (autocomplete only returns labels/kinds, never live slot inventory).
4. Tightened `/api/v1/restaurants/search` HTTP `Cache-Control` from `max-age=15, stale-while-revalidate=30` (45s worst case) to `max-age=15, stale-while-revalidate=15` (≤ 30s staleness ceiling per BK-11).

## `EXPLAIN (ANALYZE, BUFFERS)` on `tablr_scale` (4,000 outlets / 5.04M slots)

### 1. Availability search (Nagpur, 2-hour evening window, party size 2)

- **Before** (`SlotInventory_outletId_startsAt_idx`): Planning `4.033 ms`, Execution **`22.569 ms`**, Buffers `shared hit=3401 read=620`, returned 2,000 rows.
- **After** (`SlotInventory_avail_cover_idx` + `ROW_NUMBER() <= 3`): Planning `3.208 ms`, Execution **`9.777 ms`** (2.3× faster), `Heap Fetches: 0`, Buffers `shared hit=1464 read=558`, returned 1,500 rows.

```text
Subquery Scan on ranked  (cost=208.98..2648.47 rows=59 width=34) (actual time=0.374..9.465 rows=1500 loops=1)
  Buffers: shared hit=1464 read=558
  ->  WindowAgg  (cost=208.98..2647.88 rows=59 width=42) (actual time=0.373..9.352 rows=1500 loops=1)
        Run Condition: (row_number() OVER (?) <= 3)
        ->  Incremental Sort  (cost=208.98..2646.85 rows=59 width=34) (actual time=0.362..7.539 rows=2000 loops=1)
              ->  Nested Loop  (cost=166.99..2644.20 rows=59 width=34) (actual time=0.240..7.103 rows=2000 loops=1)
                    ->  Merge Anti Join  (cost=166.43..168.95 rows=500 width=26) (actual time=0.224..0.321 rows=500 loops=1)
                    ->  Index Only Scan using "SlotInventory_avail_cover_idx" on "SlotInventory" s
                          Index Cond: ("outletId" = o.id AND "startsAt" >= '2026-12-23 13:30:00'
                                      AND "startsAt" < '2026-12-23 15:30:00')
                          Heap Fetches: 0
Planning Time: 3.208 ms
Execution Time: 9.777 ms
```

### 2. Autocomplete (`biryani` in Nagpur)

- Uses `Outlet_name_trgm_idx` (Bitmap Index Scan). Planning `2.984 ms`, Execution **`2.727 ms`**, Buffers `shared hit=208 read=19` (plan) / `shared hit=64 read=95` (execution).
- Unindexed `MenuPhoto` seq scan of 4,000 rows took `0.487 ms`.

### 3. City landing (Nagpur, popularity sort, page 1)

- **Before**: Planning `1.844 ms`, Execution **`7.082 ms`**.
- **After** (`Offer_active_outlet_idx` partial index): Planning `1.860 ms`, Execution **`5.734 ms`**, Buffers `shared hit=2683 read=4`.

## k6 load test results (`perf/discovery.k6.js`)

Run via `grafana/k6:latest` against a single local `next start` process connected to `tablr_scale` (60% search with `date` + `partySize`, 40% autocomplete, 30s constant-VU window, 50 ms think time).

### Before tuning (default pool, uncached autocomplete, no covering index)

| VUs | Throughput  | Search p50 / p95 / p99                | Autocomplete p50 / p95 / p99          | Error rate | Thresholds |
| --- | ----------- | ------------------------------------- | ------------------------------------- | ---------- | ---------- |
| 50  | 235.3 req/s | 160.64 ms / **199.83 ms** / 260.22 ms | 151.46 ms / **191.37 ms** / 224.36 ms | 0.00%      | PASS       |
| 200 | 252.1 req/s | 736.21 ms / **844.39 ms** / 961.51 ms | 717.81 ms / **816.35 ms** / 883.79 ms | 0.00%      | FAIL       |

### After tuning (`20261220233000_perf_indexes`, `ROW_NUMBER() <= 3`, 15s autocomplete cache, `connection_limit=20`)

| VUs | Throughput  | Search p50 / p95 / p99                | Autocomplete p50 / p95 / p99          | Error rate | Thresholds |
| --- | ----------- | ------------------------------------- | ------------------------------------- | ---------- | ---------- |
| 50  | 277.4 req/s | 163.43 ms / **212.95 ms** / 280.24 ms | 80.25 ms / **158.13 ms** / 187.90 ms  | 0.00%      | PASS       |
| 200 | 328.8 req/s | 750.83 ms / **863.36 ms** / 955.83 ms | 365.18 ms / **437.07 ms** / 731.02 ms | 0.00%      | FAIL       |

### Analysis of the 200 VU result

Targets are **not** weakened. At 50 VUs, both endpoints pass comfortably with 0.00% errors. At 200 closed-loop VUs against a **single** local Next.js Node.js process, total throughput plateaus at **328.8 req/s** (up +30.4% from 252.1 req/s), causing queueing latency of ~437 ms (autocomplete) and ~863 ms (search) despite database execution times under 10 ms. Meeting p95 < 300 ms / < 200 ms at 200+ concurrent VUs requires multi-process/multi-replica deployment and/or edge/Redis caching honoring the `max-age=15, stale-while-revalidate=15` header rather than a single local dev process.
