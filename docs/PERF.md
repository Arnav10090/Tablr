# Discovery performance

## Targets

- Discovery and availability queries: p95 under 300 ms on the seeded dataset.
- Autocomplete API: p95 under 200 ms. The input waits 150 ms after the last keystroke before requesting suggestions.
- Initial home page JavaScript: no more than 170 KiB gzip (174,080 bytes).

## Seeded database query plan

Environment: PostgreSQL 16, Docker Compose, CI-local database seeded twice with 3 cities and 60 fictional outlets. Query: availability for Nagpur, 2026-12-20 UTC 06:00–09:00, party size 2; outlet status and blocked-date checks included. This is the SQL availability filter used by `PostgresAvailabilityService`, run with `EXPLAIN (ANALYZE, BUFFERS)`.

```text
Limit (actual time=0.385..0.394 rows=100 loops=1)
  -> Sort (actual time=0.384..0.388 rows=100 loops=1)
       Sort Key: s."startsAt"
       Sort Method: quicksort  Memory: 32kB
       -> Nested Loop Anti Join (actual time=0.057..0.343 rows=100 loops=1)
            -> Nested Loop (actual time=0.047..0.288 rows=100 loops=1)
                 -> Nested Loop (actual time=0.024..0.053 rows=20 loops=1)
                      -> Seq Scan on "Outlet" o (actual time=0.004..0.014 rows=61 loops=1)
                           Filter: (status = 'LIVE'::"RestaurantStatus")
                      -> Memoize (actual time=0.000..0.001 rows=0 loops=61)
                           Cache Key: o."cityId"
                           Hits: 57  Misses: 4
                           -> Index Scan using "City_pkey" on "City" c
                                Index Cond: (id = o."cityId")
                                Filter: (slug = 'nagpur'::text)
                 -> Index Scan using "SlotInventory_outletId_startsAt_idx" on "SlotInventory" s
                      Index Cond: ("outletId" = o.id AND "startsAt" >= '2026-12-20 06:00:00'
                                  AND "startsAt" < '2026-12-20 09:00:00')
                      Filter: (("onlineCap" - "heldCovers" - "bookedCovers") >= 2
                               AND ("totalCovers" + "overbookingTolerance"
                                    - "heldCovers" - "bookedCovers") >= 2)
            -> Index Only Scan using "BlockedDate_outletId_date_key" on "BlockedDate" b
                 Index Cond: ("outletId" = o.id AND date = '2026-12-19 18:30:00')
                 Heap Fetches: 0
Planning Time: 2.568 ms
Execution Time: 0.501 ms
Buffers: shared hit=293
```

The plan uses the composite outlet/start-time index and the blocked-date unique index. At this seed size, the recorded database execution was 0.501 ms. Playwright performs 20 serial HTTP samples each for autocomplete and date/party availability and fails if measured p95 reaches 200 ms or 300 ms, respectively. This is a local seeded-data gate rather than a production-load benchmark. The CI JS budget check measured home initial JavaScript at 112,525 gzip bytes.
