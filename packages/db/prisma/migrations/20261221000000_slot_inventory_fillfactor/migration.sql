-- Reserve 25% free space per heap page on SlotInventory so updates to mutable
-- heldCovers/bookedCovers counters stay on the same page and qualify as HOT updates
-- when no indexed columns change.
-- NOTE: Setting fillfactor affects new inserts and subsequent table rewrites (e.g.
-- pg_repack or maintenance VACUUM FULL). VACUUM FULL is intentionally omitted here
-- so deployments do not acquire an ACCESS EXCLUSIVE lock.
ALTER TABLE "SlotInventory" SET (fillfactor = 75);
