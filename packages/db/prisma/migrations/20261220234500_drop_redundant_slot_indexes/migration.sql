-- Drop duplicate index (exact copy of SlotInventory_outletId_startsAt_key, 498 MB at scale)
DROP INDEX IF EXISTS "SlotInventory_outletId_startsAt_idx";

-- Drop covering index containing mutable heldCovers/bookedCovers columns (414 MB at scale).
-- Benchmarked at 50 concurrent workers: breaks HOT updates (0.0% vs 5.5%+), cuts update
-- throughput by 31.5% (3,967 -> 2,717 upd/s), and doubles index growth per 5k updates.
-- List-page reads are protected by the Redis 20s cache + request coalescing; live reads
-- use the unique index SlotInventory_outletId_startsAt_key directly.
DROP INDEX IF EXISTS "SlotInventory_avail_cover_idx";
