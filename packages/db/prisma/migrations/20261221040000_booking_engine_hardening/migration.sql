-- M4.1b Booking engine hardening.
-- Note on locks (documented in docs/DECISIONS.md):
--   Combining ADD CONSTRAINT ... NOT VALID and VALIDATE CONSTRAINT inside one
--   migration transaction yields NO lock-time benefit because PostgreSQL holds
--   locks until COMMIT. That is acceptable pre-launch; after launch, split
--   NOT VALID and VALIDATE into separate migrations and build indexes
--   CONCURRENTLY outside a transaction.

-- ---------------------------------------------------------------------------
-- 1. Backfills before tightening defaults / NOT NULL constraints (A1, A3c, A4)
-- ---------------------------------------------------------------------------
UPDATE "Booking" b
SET "cancellationPolicySnapshot" = o."cancellationPolicy"
FROM "Outlet" o
WHERE b."outletId" = o."id"
  AND b."cancellationPolicySnapshot" = '';

UPDATE "Refund" r
SET "bookingId" = p."bookingId"
FROM "Payment" p
WHERE r."paymentId" = p."id"
  AND r."bookingId" IS NULL;

DO $$
DECLARE
  v_alphabet CONSTANT TEXT := '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
  v_alpha_len CONSTANT INTEGER := 31;
  v_booking RECORD;
  v_code TEXT;
  v_attempts INTEGER;
  v_i INTEGER;
BEGIN
  FOR v_booking IN SELECT "id" FROM "Booking" WHERE "bookingCode" IS NULL LOOP
    v_attempts := 0;
    LOOP
      v_attempts := v_attempts + 1;
      IF v_attempts > 25 THEN
        RAISE EXCEPTION 'Failed to generate unique bookingCode for Booking % after % attempts',
          v_booking."id", v_attempts;
      END IF;
      v_code := '';
      FOR v_i IN 1..8 LOOP
        v_code := v_code || substr(v_alphabet, 1 + floor(random() * v_alpha_len)::int, 1);
      END LOOP;
      BEGIN
        UPDATE "Booking" SET "bookingCode" = v_code WHERE "id" = v_booking."id";
        EXIT;
      EXCEPTION WHEN unique_violation THEN
        -- Retry with a fresh random code on collision.
      END;
    END LOOP;
  END LOOP;
END;
$$;

-- ---------------------------------------------------------------------------
-- 2. Drop temporary migration defaults so callers supply explicit values (A1)
-- ---------------------------------------------------------------------------
ALTER TABLE "Booking"
  ALTER COLUMN "bookingKind" DROP DEFAULT,
  ALTER COLUMN "turnMinutes" DROP DEFAULT,
  ALTER COLUMN "freeCancelHours" DROP DEFAULT,
  ALTER COLUMN "cancellationPolicySnapshot" DROP DEFAULT;

ALTER TABLE "BookingEvent"
  ALTER COLUMN "eventType" DROP DEFAULT,
  ALTER COLUMN "actorRole" DROP DEFAULT,
  ALTER COLUMN "bookingVersion" DROP DEFAULT;

ALTER TABLE "IdempotencyKey"
  ALTER COLUMN "status" DROP DEFAULT;

ALTER TABLE "Payment"
  ALTER COLUMN "purpose" DROP DEFAULT;

-- ---------------------------------------------------------------------------
-- 3. Drop orphaned global unique index on Booking.idempotencyKey
--    (20261220220000 used DROP CONSTRAINT instead of DROP INDEX; the scoped
--    Booking_userId_idempotencyKey_key index remains authoritative.)
-- ---------------------------------------------------------------------------
DROP INDEX IF EXISTS "Booking_idempotencyKey_key";

-- ---------------------------------------------------------------------------
-- 4. Booking cleanup: bookingCode NOT NULL; drop redundant hold/SLA cols (A4)
-- ---------------------------------------------------------------------------
ALTER TABLE "Booking"
  ADD CONSTRAINT "Booking_bookingCode_not_null_check"
    CHECK ("bookingCode" IS NOT NULL) NOT VALID;
ALTER TABLE "Booking" VALIDATE CONSTRAINT "Booking_bookingCode_not_null_check";
ALTER TABLE "Booking"
  ALTER COLUMN "bookingCode" SET NOT NULL;
ALTER TABLE "Booking"
  DROP CONSTRAINT "Booking_bookingCode_not_null_check";

ALTER TABLE "Booking"
  DROP COLUMN "holdExpiresAt",
  DROP COLUMN "partnerDeadlineAt";

-- ---------------------------------------------------------------------------
-- 5. Money guards: Refund.bookingId NOT NULL, Payment captured CHECK,
--    Refund ceiling trigger (A3)
-- ---------------------------------------------------------------------------
ALTER TABLE "Refund"
  ADD CONSTRAINT "Refund_bookingId_not_null_check"
    CHECK ("bookingId" IS NOT NULL) NOT VALID;
ALTER TABLE "Refund" VALIDATE CONSTRAINT "Refund_bookingId_not_null_check";
ALTER TABLE "Refund"
  ALTER COLUMN "bookingId" SET NOT NULL;
ALTER TABLE "Refund"
  DROP CONSTRAINT "Refund_bookingId_not_null_check";

ALTER TABLE "Payment"
  ADD CONSTRAINT "Payment_captured_fields_check"
    CHECK (
      "status" NOT IN ('SUCCEEDED', 'PARTIALLY_REFUNDED', 'REFUNDED')
      OR ("gatewayPaymentId" IS NOT NULL AND "capturedAt" IS NOT NULL)
    ) NOT VALID;
ALTER TABLE "Payment" VALIDATE CONSTRAINT "Payment_captured_fields_check";

-- BEFORE INSERT OR UPDATE locks Payment FOR UPDATE before PostgreSQL takes the
-- FK FOR KEY SHARE lock, preventing FOR KEY SHARE -> FOR UPDATE upgrade
-- deadlocks (40P01) when concurrent refunds target the same Payment.
CREATE OR REPLACE FUNCTION enforce_refund_ceiling() RETURNS trigger AS $$
DECLARE
  v_payment_amount INTEGER;
  v_other_refunded BIGINT;
BEGIN
  IF NEW."status" = 'FAILED' THEN
    RETURN NEW;
  END IF;

  SELECT "amountPaise"
  INTO v_payment_amount
  FROM "Payment"
  WHERE "id" = NEW."paymentId"
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Payment % not found for Refund %', NEW."paymentId", NEW."id"
      USING ERRCODE = '23503';
  END IF;

  SELECT COALESCE(SUM("amountPaise"), 0)::bigint
  INTO v_other_refunded
  FROM "Refund"
  WHERE "paymentId" = NEW."paymentId"
    AND "status" <> 'FAILED'
    AND "id" <> NEW."id";

  IF v_other_refunded + NEW."amountPaise" > v_payment_amount THEN
    RAISE EXCEPTION 'Non-failed refunds (% + %) exceed Payment % amountPaise (%)',
      v_other_refunded, NEW."amountPaise", NEW."paymentId", v_payment_amount
      USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "Refund_ceiling_guard"
  BEFORE INSERT OR UPDATE ON "Refund"
  FOR EACH ROW
  EXECUTE FUNCTION enforce_refund_ceiling();

-- ---------------------------------------------------------------------------
-- 6. State-machine database backstops (A2)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION enforce_booking_state_machine_guard() RETURNS trigger AS $$
BEGIN
  IF OLD."status" IN (
    'EXPIRED',
    'FAILED',
    'DECLINED',
    'CANCELLED_BY_DINER',
    'CANCELLED_BY_RESTAURANT',
    'COMPLETED',
    'NO_SHOW'
  ) AND NEW."status" IS DISTINCT FROM OLD."status" THEN
    RAISE EXCEPTION 'Terminal Booking status % cannot transition to %',
      OLD."status", NEW."status"
      USING ERRCODE = '23514';
  END IF;

  IF NEW."version" < OLD."version" THEN
    RAISE EXCEPTION 'Booking version cannot decrease (% -> %)',
      OLD."version", NEW."version"
      USING ERRCODE = '23514';
  END IF;

  IF (
    NEW."status" IS DISTINCT FROM OLD."status"
    OR NEW."partySize" IS DISTINCT FROM OLD."partySize"
    OR NEW."inventoryId" IS DISTINCT FROM OLD."inventoryId"
    OR NEW."slotTime" IS DISTINCT FROM OLD."slotTime"
  ) AND NEW."version" <> OLD."version" + 1 THEN
    RAISE EXCEPTION 'Changing Booking status, partySize, inventoryId, or slotTime requires version = old.version + 1 (got % -> %)',
      OLD."version", NEW."version"
      USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "Booking_state_machine_guard"
  BEFORE UPDATE ON "Booking"
  FOR EACH ROW
  EXECUTE FUNCTION enforce_booking_state_machine_guard();

CREATE UNIQUE INDEX "BookingEvent_booking_version_mutation_key"
  ON "BookingEvent" ("bookingId", "bookingVersion")
  WHERE "eventType" IN ('TRANSITION', 'MODIFIED');

CREATE OR REPLACE FUNCTION enforce_booking_event_exists() RETURNS trigger AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM "BookingEvent" e
    WHERE e."bookingId" = NEW."id"
      AND e."bookingVersion" = NEW."version"
      AND e."toStatus" = NEW."status"
      AND e."eventType" IN ('TRANSITION', 'MODIFIED')
  ) THEN
    RAISE EXCEPTION 'Booking % (version %, status %) requires a matching TRANSITION or MODIFIED BookingEvent at commit',
      NEW."id", NEW."version", NEW."status"
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE CONSTRAINT TRIGGER "Booking_require_event_insert"
  AFTER INSERT ON "Booking"
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW
  EXECUTE FUNCTION enforce_booking_event_exists();

CREATE CONSTRAINT TRIGGER "Booking_require_event_update"
  AFTER UPDATE ON "Booking"
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW
  WHEN (OLD."version" IS DISTINCT FROM NEW."version")
  EXECUTE FUNCTION enforce_booking_event_exists();

-- ---------------------------------------------------------------------------
-- 7. Operational partial indexes, constraints, and SlotInventory check (A5)
-- ---------------------------------------------------------------------------
CREATE INDEX "OutboxEvent_processing_lockedAt_idx"
  ON "OutboxEvent" ("lockedAt")
  WHERE "status" = 'PROCESSING';

CREATE INDEX "OutboxEvent_published_publishedAt_idx"
  ON "OutboxEvent" ("publishedAt")
  WHERE "status" = 'PUBLISHED';

CREATE INDEX "PaymentWebhookEvent_retry_receivedAt_idx"
  ON "PaymentWebhookEvent" ("receivedAt")
  WHERE "status" IN ('RECEIVED', 'FAILED');

CREATE INDEX "IdempotencyKey_expiresAt_idx"
  ON "IdempotencyKey" ("expiresAt");

CREATE UNIQUE INDEX "PartnerStrike_bookingId_reasonCode_key"
  ON "PartnerStrike" ("bookingId", "reasonCode")
  WHERE "bookingId" IS NOT NULL;

ALTER TABLE "SlotInventory"
  ADD CONSTRAINT "SlotInventory_onlineCap_nonnegative_check"
    CHECK ("onlineCap" >= 0) NOT VALID;
ALTER TABLE "SlotInventory" VALIDATE CONSTRAINT "SlotInventory_onlineCap_nonnegative_check";
