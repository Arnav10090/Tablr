-- Add data-driven fields for M3 restaurant pages: trust badges (honor rate),
-- BK-09 booking window configuration, RES-06 policy attributes, and RES-05 review photos.
ALTER TABLE "Outlet"
  ADD COLUMN "honorRatePct" DECIMAL(5, 2),
  ADD COLUMN "bookingCutoffMinutes" INTEGER NOT NULL DEFAULT 60,
  ADD COLUMN "bookingWindowDays" INTEGER NOT NULL DEFAULT 30,
  ADD COLUMN "depositPaisePerGuest" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "dressCode" TEXT NOT NULL DEFAULT 'Smart casual',
  ADD COLUMN "childrenPolicy" TEXT NOT NULL DEFAULT 'Children welcome',
  ADD COLUMN "outsideFoodAllowed" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "cancellationPolicy" TEXT NOT NULL DEFAULT 'Free cancellation up to 2 hours before your reservation.';

ALTER TABLE "Outlet"
  ADD CONSTRAINT "Outlet_honorRatePct_range"
    CHECK ("honorRatePct" IS NULL OR ("honorRatePct" >= 0 AND "honorRatePct" <= 100)),
  ADD CONSTRAINT "Outlet_bookingCutoffMinutes_range"
    CHECK ("bookingCutoffMinutes" >= 0 AND "bookingCutoffMinutes" <= 1440),
  ADD CONSTRAINT "Outlet_bookingWindowDays_range"
    CHECK ("bookingWindowDays" >= 1 AND "bookingWindowDays" <= 90),
  ADD CONSTRAINT "Outlet_depositPaisePerGuest_nonnegative"
    CHECK ("depositPaisePerGuest" >= 0);

ALTER TABLE "Review"
  ADD COLUMN "photos" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
