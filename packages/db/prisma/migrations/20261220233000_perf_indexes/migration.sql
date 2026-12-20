-- Covering index for availability scans so PostgreSQL can satisfy capacity checks
-- with Index Only Scans on the 5M+ row SlotInventory table.
CREATE INDEX IF NOT EXISTS "SlotInventory_avail_cover_idx"
  ON "SlotInventory" ("outletId", "startsAt")
  INCLUDE ("onlineCap", "heldCovers", "bookedCovers", "totalCovers", "overbookingTolerance");

-- Supports city-landing popularity sort without scanning all outlets across cities.
CREATE INDEX IF NOT EXISTS "Outlet_cityId_status_ratingCount_idx"
  ON "Outlet" ("cityId", "status", "ratingCount" DESC);

-- Partial index for active offer lookups on listing cards.
CREATE INDEX IF NOT EXISTS "Offer_active_outlet_idx"
  ON "Offer" ("outletId", "percentOff" DESC)
  WHERE active = true;
