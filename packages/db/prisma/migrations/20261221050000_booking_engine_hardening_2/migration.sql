-- M4.2b Booking engine hardening v2 (Part A: A1 Refund guard + A2 Booking guard v2).
-- Note on locks (docs/DECISIONS.md):
--   Combining ADD CONSTRAINT ... NOT VALID and VALIDATE CONSTRAINT inside one
--   migration transaction yields NO lock-time benefit because PostgreSQL holds
--   locks until COMMIT. Acceptable pre-launch while Refund is empty/tiny;
--   after launch, split NOT VALID and VALIDATE into separate migrations.
-- Dev data check before authoring: both `tablr` and `tablr_scale` had 0 rows
-- in "Refund" (0 non-positive rows).

-- ---------------------------------------------------------------------------
-- A1. Refund positive amount CHECK and hardened enforce_refund_ceiling()
-- ---------------------------------------------------------------------------
ALTER TABLE "Refund"
  ADD CONSTRAINT "Refund_amount_positive_check"
    CHECK ("amountPaise" > 0) NOT VALID;
ALTER TABLE "Refund" VALIDATE CONSTRAINT "Refund_amount_positive_check";
ALTER TABLE "Refund"
  DROP CONSTRAINT IF EXISTS "Refund_amount_nonnegative_check";

-- Replaces enforce_refund_ceiling() from 20261221040000 without editing it.
-- Locks Payment FOR UPDATE before PostgreSQL acquires the FK FOR KEY SHARE lock
-- to avoid FOR KEY SHARE -> FOR UPDATE upgrade deadlocks (40P01).
CREATE OR REPLACE FUNCTION enforce_refund_ceiling() RETURNS trigger AS $$
DECLARE
  v_payment_amount INTEGER;
  v_payment_status "PaymentStatus";
  v_payment_booking_id TEXT;
  v_other_refunded BIGINT;
BEGIN
  IF NEW."status" = 'FAILED' THEN
    RETURN NEW;
  END IF;

  -- Let PostgreSQL's NOT NULL constraint reject NULL bookingId with 23502
  -- instead of shadowing it with a trigger 23514 error.
  IF NEW."bookingId" IS NULL THEN
    RETURN NEW;
  END IF;

  SELECT "amountPaise", "status", "bookingId"
  INTO v_payment_amount, v_payment_status, v_payment_booking_id
  FROM "Payment"
  WHERE "id" = NEW."paymentId"
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Payment % not found for Refund %', NEW."paymentId", NEW."id"
      USING ERRCODE = '23503';
  END IF;

  IF v_payment_status NOT IN ('SUCCEEDED', 'PARTIALLY_REFUNDED', 'REFUNDED') THEN
    RAISE EXCEPTION 'Cannot apply non-FAILED Refund % to Payment % with status %',
      NEW."id", NEW."paymentId", v_payment_status
      USING ERRCODE = '23514';
  END IF;

  IF NEW."bookingId" IS DISTINCT FROM v_payment_booking_id THEN
    RAISE EXCEPTION 'Refund % bookingId (%) does not match Payment % bookingId (%)',
      NEW."id", NEW."bookingId", NEW."paymentId", v_payment_booking_id
      USING ERRCODE = '23514';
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

-- ---------------------------------------------------------------------------
-- A2. Booking allowed-edge SQL backstop + Booking guard v2
-- ---------------------------------------------------------------------------
-- Covers the exact edge set of TRANSITION_RULES in
-- packages/booking-engine/src/state-machine.ts (including CONFIRMED -> CONFIRMED
-- for modify only). Drift-checked against TypeScript in integration tests.
CREATE OR REPLACE FUNCTION booking_transition_allowed(
  p_from "BookingStatus",
  p_to "BookingStatus"
) RETURNS boolean
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT COALESCE(
    CASE
      WHEN p_from IS NULL THEN p_to = 'HELD'::"BookingStatus"
      WHEN p_from = 'HELD'::"BookingStatus" THEN
        p_to IN ('PAYMENT_PENDING', 'CONFIRMED', 'PENDING_PARTNER', 'EXPIRED')
      WHEN p_from = 'PAYMENT_PENDING'::"BookingStatus" THEN
        p_to IN ('CONFIRMED', 'PENDING_PARTNER', 'FAILED', 'EXPIRED')
      WHEN p_from = 'PENDING_PARTNER'::"BookingStatus" THEN
        p_to IN ('CONFIRMED', 'DECLINED', 'CANCELLED_BY_DINER', 'EXPIRED')
      WHEN p_from = 'CONFIRMED'::"BookingStatus" THEN
        p_to IN (
          'CONFIRMED',
          'CANCELLED_BY_DINER',
          'CANCELLED_BY_RESTAURANT',
          'CHECKED_IN',
          'NO_SHOW'
        )
      WHEN p_from = 'CHECKED_IN'::"BookingStatus" THEN
        p_to IN ('SEATED', 'CANCELLED_BY_RESTAURANT')
      WHEN p_from = 'SEATED'::"BookingStatus" THEN
        p_to = 'COMPLETED'::"BookingStatus"
      ELSE false
    END,
    false
  );
$$;

-- Replaces enforce_booking_state_machine_guard() from 20261221040000.
-- Uses explicit column-by-column IS DISTINCT FROM checks (never row equality).
CREATE OR REPLACE FUNCTION enforce_booking_state_machine_guard() RETURNS trigger AS $$
DECLARE
  v_is_terminal BOOLEAN;
  v_guarded_changed BOOLEAN;
BEGIN
  -- 1. Columns immutable after insert (applies to every Booking row).
  IF NEW."id" IS DISTINCT FROM OLD."id"
    OR NEW."userId" IS DISTINCT FROM OLD."userId"
    OR NEW."outletId" IS DISTINCT FROM OLD."outletId"
    OR NEW."bookingCode" IS DISTINCT FROM OLD."bookingCode"
    OR NEW."idempotencyKey" IS DISTINCT FROM OLD."idempotencyKey"
    OR NEW."createdAt" IS DISTINCT FROM OLD."createdAt"
    OR NEW."parentBookingId" IS DISTINCT FROM OLD."parentBookingId"
  THEN
    RAISE EXCEPTION 'Immutable Booking column cannot be changed after insert (Booking %)',
      OLD."id"
      USING ERRCODE = '23514';
  END IF;

  -- 2. Terminal rows are frozen: only updatedAt may change.
  v_is_terminal := OLD."status" IN (
    'EXPIRED',
    'FAILED',
    'DECLINED',
    'CANCELLED_BY_DINER',
    'CANCELLED_BY_RESTAURANT',
    'COMPLETED',
    'NO_SHOW'
  );

  IF v_is_terminal THEN
    IF NEW."status" IS DISTINCT FROM OLD."status" THEN
      RAISE EXCEPTION 'Terminal Booking status % cannot transition to %',
        OLD."status", NEW."status"
        USING ERRCODE = '23514';
    END IF;

    IF NEW."id" IS DISTINCT FROM OLD."id"
      OR NEW."bookingCode" IS DISTINCT FROM OLD."bookingCode"
      OR NEW."userId" IS DISTINCT FROM OLD."userId"
      OR NEW."outletId" IS DISTINCT FROM OLD."outletId"
      OR NEW."inventoryId" IS DISTINCT FROM OLD."inventoryId"
      OR NEW."offerId" IS DISTINCT FROM OLD."offerId"
      OR NEW."parentBookingId" IS DISTINCT FROM OLD."parentBookingId"
      OR NEW."bookingKind" IS DISTINCT FROM OLD."bookingKind"
      OR NEW."partySize" IS DISTINCT FROM OLD."partySize"
      OR NEW."turnMinutes" IS DISTINCT FROM OLD."turnMinutes"
      OR NEW."depositPaise" IS DISTINCT FROM OLD."depositPaise"
      OR NEW."prepaidAmountPaise" IS DISTINCT FROM OLD."prepaidAmountPaise"
      OR NEW."freeCancelHours" IS DISTINCT FROM OLD."freeCancelHours"
      OR NEW."cancellationPolicySnapshot" IS DISTINCT FROM OLD."cancellationPolicySnapshot"
      OR NEW."modificationCount" IS DISTINCT FROM OLD."modificationCount"
      OR NEW."status" IS DISTINCT FROM OLD."status"
      OR NEW."idempotencyKey" IS DISTINCT FROM OLD."idempotencyKey"
      OR NEW."version" IS DISTINCT FROM OLD."version"
      OR NEW."slotTime" IS DISTINCT FROM OLD."slotTime"
      OR NEW."specialRequests" IS DISTINCT FROM OLD."specialRequests"
      OR NEW."specialRequestTags" IS DISTINCT FROM OLD."specialRequestTags"
      OR NEW."qrTokenHash" IS DISTINCT FROM OLD."qrTokenHash"
      OR NEW."confirmedAt" IS DISTINCT FROM OLD."confirmedAt"
      OR NEW."cancelledAt" IS DISTINCT FROM OLD."cancelledAt"
      OR NEW."checkedInAt" IS DISTINCT FROM OLD."checkedInAt"
      OR NEW."seatedAt" IS DISTINCT FROM OLD."seatedAt"
      OR NEW."completedAt" IS DISTINCT FROM OLD."completedAt"
      OR NEW."noShowAt" IS DISTINCT FROM OLD."noShowAt"
      OR NEW."declinedAt" IS DISTINCT FROM OLD."declinedAt"
      OR NEW."expiredAt" IS DISTINCT FROM OLD."expiredAt"
      OR NEW."createdAt" IS DISTINCT FROM OLD."createdAt"
    THEN
      RAISE EXCEPTION 'Terminal Booking % (%) is frozen; only updatedAt may change',
        OLD."id", OLD."status"
        USING ERRCODE = '23514';
    END IF;

    RETURN NEW;
  END IF;

  -- 3. Version cannot decrease.
  IF NEW."version" < OLD."version" THEN
    RAISE EXCEPTION 'Booking version cannot decrease (% -> %)',
      OLD."version", NEW."version"
      USING ERRCODE = '23514';
  END IF;

  -- 4. Guarded column changes require version = old.version + 1.
  v_guarded_changed :=
    NEW."status" IS DISTINCT FROM OLD."status"
    OR NEW."partySize" IS DISTINCT FROM OLD."partySize"
    OR NEW."inventoryId" IS DISTINCT FROM OLD."inventoryId"
    OR NEW."slotTime" IS DISTINCT FROM OLD."slotTime"
    OR NEW."bookingKind" IS DISTINCT FROM OLD."bookingKind"
    OR NEW."offerId" IS DISTINCT FROM OLD."offerId"
    OR NEW."depositPaise" IS DISTINCT FROM OLD."depositPaise"
    OR NEW."prepaidAmountPaise" IS DISTINCT FROM OLD."prepaidAmountPaise"
    OR NEW."modificationCount" IS DISTINCT FROM OLD."modificationCount";

  IF v_guarded_changed AND NEW."version" <> OLD."version" + 1 THEN
    RAISE EXCEPTION 'Changing guarded Booking column requires version = old.version + 1 (got % -> %)',
      OLD."version", NEW."version"
      USING ERRCODE = '23514';
  END IF;

  -- 5. Allowed-edge backstop (including same-status modify edge check).
  IF NEW."status" IS DISTINCT FROM OLD."status" THEN
    IF NOT booking_transition_allowed(OLD."status", NEW."status") THEN
      RAISE EXCEPTION 'Booking transition % -> % is not allowed',
        OLD."status", NEW."status"
        USING ERRCODE = '23514';
    END IF;
  ELSIF v_guarded_changed THEN
    IF NOT booking_transition_allowed(OLD."status", NEW."status") THEN
      RAISE EXCEPTION 'Same-status update touching guarded Booking column is not allowed for status %',
        OLD."status"
        USING ERRCODE = '23514';
    END IF;
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
