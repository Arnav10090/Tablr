CREATE EXTENSION IF NOT EXISTS pg_trgm;

ALTER TABLE "SlotInventory" ADD COLUMN "overbookingTolerance" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "Booking" ADD COLUMN "version" INTEGER NOT NULL DEFAULT 1;
ALTER TABLE "Booking" ADD COLUMN "slotTime" TIMESTAMP(3);
UPDATE "Booking" AS b SET "slotTime" = s."startsAt" FROM "SlotInventory" AS s WHERE b."inventoryId" = s."id";
ALTER TABLE "Booking" ALTER COLUMN "slotTime" SET NOT NULL;
ALTER TABLE "BookingEvent" RENAME COLUMN "reason" TO "reasonCode";
ALTER TABLE "BookingEvent" ALTER COLUMN "reasonCode" SET NOT NULL;
ALTER TABLE "BookingEvent" ALTER COLUMN "actorId" SET NOT NULL;
ALTER TABLE "Booking" ADD CONSTRAINT "Booking_outletId_fkey" FOREIGN KEY ("outletId") REFERENCES "Outlet"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Booking" ADD CONSTRAINT "Booking_inventoryId_fkey" FOREIGN KEY ("inventoryId") REFERENCES "SlotInventory"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Booking" DROP CONSTRAINT IF EXISTS "Booking_idempotencyKey_key";
CREATE UNIQUE INDEX "Booking_userId_idempotencyKey_key" ON "Booking"("userId", "idempotencyKey");
CREATE INDEX "Booking_userId_status_slotTime_idx" ON "Booking"("userId", "status", "slotTime");
CREATE INDEX "Booking_outletId_slotTime_idx" ON "Booking"("outletId", "slotTime");
CREATE INDEX "SlotInventory_outletId_startsAt_idx" ON "SlotInventory"("outletId", "startsAt");

ALTER TABLE "SlotInventory" ADD CONSTRAINT "SlotInventory_covers_nonnegative_check"
  CHECK ("heldCovers" >= 0 AND "bookedCovers" >= 0 AND "totalCovers" >= 0 AND "onlineCap" >= 0 AND "overbookingTolerance" >= 0);
ALTER TABLE "SlotInventory" ADD CONSTRAINT "SlotInventory_capacity_check"
  CHECK ("heldCovers" + "bookedCovers" <= "totalCovers" + "overbookingTolerance");
ALTER TABLE "Booking" ADD CONSTRAINT "Booking_party_size_check" CHECK ("partySize" BETWEEN 1 AND 20);
ALTER TABLE "Booking" ADD CONSTRAINT "Booking_version_check" CHECK ("version" >= 1);
ALTER TABLE "Outlet" ADD CONSTRAINT "Outlet_price_paise_nonnegative_check" CHECK ("priceForTwoPaise" >= 0);
ALTER TABLE "Offer" ADD CONSTRAINT "Offer_money_nonnegative_check" CHECK ("minimumSpendPaise" >= 0 AND ("maximumDiscountPaise" IS NULL OR "maximumDiscountPaise" >= 0));
ALTER TABLE "Payment" ADD CONSTRAINT "Payment_amount_nonnegative_check" CHECK ("amountPaise" >= 0);

CREATE TABLE "IdempotencyKey" (
  "key" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "requestHash" TEXT NOT NULL,
  "response" JSONB,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "IdempotencyKey_pkey" PRIMARY KEY ("key"),
  CONSTRAINT "IdempotencyKey_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "IdempotencyKey_userId_expiresAt_idx" ON "IdempotencyKey"("userId", "expiresAt");

DELETE FROM "Photo" a USING "Photo" b WHERE a."outletId" = b."outletId" AND a."sortOrder" = b."sortOrder" AND a.ctid > b.ctid;
DELETE FROM "MenuPhoto" a USING "MenuPhoto" b WHERE a."outletId" = b."outletId" AND a.ctid > b.ctid;
DELETE FROM "ServicePeriod" a USING "ServicePeriod" b WHERE a."outletId" = b."outletId" AND a."name" = b."name" AND a.ctid > b.ctid;
DELETE FROM "DiningTable" a USING "DiningTable" b WHERE a."outletId" = b."outletId" AND a."name" = b."name" AND a.ctid > b.ctid;
DELETE FROM "Offer" a USING "Offer" b WHERE a."outletId" = b."outletId" AND a."title" = b."title" AND a.ctid > b.ctid;
DELETE FROM "Review" a USING "Review" b WHERE a."outletId" = b."outletId" AND a."body" = b."body" AND a.ctid > b.ctid;

CREATE UNIQUE INDEX "Photo_outletId_sortOrder_key" ON "Photo"("outletId", "sortOrder");
CREATE UNIQUE INDEX "MenuPhoto_outletId_key" ON "MenuPhoto"("outletId");
CREATE UNIQUE INDEX "ServicePeriod_outletId_name_key" ON "ServicePeriod"("outletId", "name");
CREATE UNIQUE INDEX "DiningTable_outletId_name_key" ON "DiningTable"("outletId", "name");
CREATE UNIQUE INDEX "Offer_outletId_title_key" ON "Offer"("outletId", "title");
CREATE UNIQUE INDEX "Review_outletId_body_key" ON "Review"("outletId", "body");

CREATE INDEX "Outlet_name_trgm_idx" ON "Outlet" USING GIN ("name" gin_trgm_ops);
CREATE INDEX "Cuisine_name_trgm_idx" ON "Cuisine" USING GIN ("name" gin_trgm_ops);

CREATE OR REPLACE FUNCTION prevent_booking_event_mutation() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'BookingEvent is append-only' USING ERRCODE = '55000';
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "BookingEvent_append_only" BEFORE UPDATE OR DELETE ON "BookingEvent"
  FOR EACH ROW EXECUTE FUNCTION prevent_booking_event_mutation();
