-- M4.1 Booking engine schema foundation.
-- Backward-compatible additive migrations with:
--   - defaults or explicit backfill for every new NOT NULL column
--   - NOT VALID followed by VALIDATE CONSTRAINT for new CHECK constraints and FK swaps
--   - IdempotencyKey primary key swap from (key) to (userId, endpoint, key)
--   - ON DELETE RESTRICT on BookingEvent and Payment foreign keys to Booking
--   - NO indexes on mutable SlotInventory counter columns (preserves fillfactor=75 HOT updates)

-- ---------------------------------------------------------------------------
-- 1. New enums
-- ---------------------------------------------------------------------------
CREATE TYPE "BookingKind" AS ENUM (
  'INSTANT_FREE',
  'INSTANT_DEPOSIT',
  'REQUEST',
  'PREPAID_VOUCHER'
);

CREATE TYPE "BookingEventType" AS ENUM (
  'TRANSITION',
  'MODIFIED',
  'HOLD_EXTENDED',
  'NOTE'
);

CREATE TYPE "ActorRole" AS ENUM (
  'DINER',
  'PARTNER',
  'ADMIN',
  'SYSTEM',
  'PAYMENT_WEBHOOK'
);

CREATE TYPE "HoldKind" AS ENUM (
  'CHECKOUT',
  'PAYMENT',
  'PARTNER_APPROVAL'
);

CREATE TYPE "HoldStatus" AS ENUM (
  'ACTIVE',
  'CONSUMED',
  'RELEASED',
  'EXPIRED'
);

CREATE TYPE "PaymentPurpose" AS ENUM (
  'DEPOSIT',
  'PREPAID_VOUCHER'
);

-- ---------------------------------------------------------------------------
-- 2. SlotInventory evolutions (no new indexes on mutable columns)
-- ---------------------------------------------------------------------------
ALTER TABLE "SlotInventory"
  ADD COLUMN "isBlocked"     BOOLEAN      NOT NULL DEFAULT false,
  ADD COLUMN "blockedReason" TEXT,
  ADD COLUMN "isStopSell"    BOOLEAN      NOT NULL DEFAULT false,
  ADD COLUMN "updatedAt"     TIMESTAMP(3) NOT NULL DEFAULT (timezone('UTC', now())::timestamp(3));

-- ---------------------------------------------------------------------------
-- 3. Outlet evolutions (policy defaults + NOT VALID -> VALIDATE checks)
-- ---------------------------------------------------------------------------
ALTER TABLE "Outlet"
  ADD COLUMN "freeCancelHours"          INTEGER NOT NULL DEFAULT 24,
  ADD COLUMN "maxBookingsPerUserPerDay" INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN "tablePromiseCreditPaise"  INTEGER NOT NULL DEFAULT 50000,
  ADD COLUMN "onlineSharePct"           INTEGER NOT NULL DEFAULT 70;

ALTER TABLE "Outlet"
  ADD CONSTRAINT "Outlet_freeCancelHours_range"
    CHECK ("freeCancelHours" BETWEEN 2 AND 48) NOT VALID,
  ADD CONSTRAINT "Outlet_maxBookingsPerUserPerDay_min"
    CHECK ("maxBookingsPerUserPerDay" >= 1) NOT VALID,
  ADD CONSTRAINT "Outlet_tablePromiseCreditPaise_nonnegative"
    CHECK ("tablePromiseCreditPaise" >= 0) NOT VALID,
  ADD CONSTRAINT "Outlet_onlineSharePct_range"
    CHECK ("onlineSharePct" BETWEEN 1 AND 100) NOT VALID;

ALTER TABLE "Outlet" VALIDATE CONSTRAINT "Outlet_freeCancelHours_range";
ALTER TABLE "Outlet" VALIDATE CONSTRAINT "Outlet_maxBookingsPerUserPerDay_min";
ALTER TABLE "Outlet" VALIDATE CONSTRAINT "Outlet_tablePromiseCreditPaise_nonnegative";
ALTER TABLE "Outlet" VALIDATE CONSTRAINT "Outlet_onlineSharePct_range";

-- ---------------------------------------------------------------------------
-- 4. User evolutions (reliability suspension timestamp)
-- ---------------------------------------------------------------------------
ALTER TABLE "User"
  ADD COLUMN "bookingSuspendedUntil" TIMESTAMP(3);

-- ---------------------------------------------------------------------------
-- 5. Booking evolutions (defaults/backfill + NOT VALID -> VALIDATE checks/FKs)
-- ---------------------------------------------------------------------------
ALTER TABLE "Booking"
  ADD COLUMN "bookingCode"                CHAR(8),
  ADD COLUMN "bookingKind"                "BookingKind" NOT NULL DEFAULT 'INSTANT_FREE',
  ADD COLUMN "offerId"                    TEXT,
  ADD COLUMN "turnMinutes"                INTEGER       NOT NULL DEFAULT 90,
  ADD COLUMN "depositPaise"               INTEGER       NOT NULL DEFAULT 0,
  ADD COLUMN "prepaidAmountPaise"         INTEGER       NOT NULL DEFAULT 0,
  ADD COLUMN "freeCancelHours"            INTEGER       NOT NULL DEFAULT 24,
  ADD COLUMN "cancellationPolicySnapshot" TEXT          NOT NULL DEFAULT '',
  ADD COLUMN "modificationCount"          INTEGER       NOT NULL DEFAULT 0,
  ADD COLUMN "specialRequestTags"         TEXT[]        NOT NULL DEFAULT ARRAY[]::TEXT[],
  ADD COLUMN "qrTokenHash"                TEXT,
  ADD COLUMN "holdExpiresAt"              TIMESTAMP(3),
  ADD COLUMN "partnerDeadlineAt"          TIMESTAMP(3),
  ADD COLUMN "parentBookingId"            TEXT,
  ADD COLUMN "confirmedAt"                TIMESTAMP(3),
  ADD COLUMN "cancelledAt"                TIMESTAMP(3),
  ADD COLUMN "checkedInAt"                TIMESTAMP(3),
  ADD COLUMN "seatedAt"                   TIMESTAMP(3),
  ADD COLUMN "completedAt"                TIMESTAMP(3),
  ADD COLUMN "noShowAt"                   TIMESTAMP(3),
  ADD COLUMN "declinedAt"                 TIMESTAMP(3),
  ADD COLUMN "expiredAt"                  TIMESTAMP(3),
  ADD COLUMN "updatedAt"                  TIMESTAMP(3)  NOT NULL DEFAULT (timezone('UTC', now())::timestamp(3));

UPDATE "Booking" b
SET "cancellationPolicySnapshot" = o."cancellationPolicy"
FROM "Outlet" o
WHERE b."outletId" = o."id"
  AND b."cancellationPolicySnapshot" = '';

CREATE UNIQUE INDEX "Booking_bookingCode_key" ON "Booking"("bookingCode");

ALTER TABLE "Booking"
  ADD CONSTRAINT "Booking_bookingCode_format_check"
    CHECK ("bookingCode" IS NULL OR "bookingCode" ~ '^[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{8}$') NOT VALID,
  ADD CONSTRAINT "Booking_turnMinutes_range"
    CHECK ("turnMinutes" BETWEEN 15 AND 360) NOT VALID,
  ADD CONSTRAINT "Booking_depositPaise_nonnegative"
    CHECK ("depositPaise" >= 0) NOT VALID,
  ADD CONSTRAINT "Booking_prepaidAmountPaise_nonnegative"
    CHECK ("prepaidAmountPaise" >= 0) NOT VALID,
  ADD CONSTRAINT "Booking_freeCancelHours_range"
    CHECK ("freeCancelHours" BETWEEN 2 AND 48) NOT VALID,
  ADD CONSTRAINT "Booking_modificationCount_range"
    CHECK ("modificationCount" BETWEEN 0 AND 2) NOT VALID,
  ADD CONSTRAINT "Booking_specialRequests_len_check"
    CHECK ("specialRequests" IS NULL OR char_length("specialRequests") <= 200) NOT VALID,
  ADD CONSTRAINT "Booking_offerId_fkey"
    FOREIGN KEY ("offerId") REFERENCES "Offer"("id") ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID,
  ADD CONSTRAINT "Booking_parentBookingId_fkey"
    FOREIGN KEY ("parentBookingId") REFERENCES "Booking"("id") ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;

ALTER TABLE "Booking" VALIDATE CONSTRAINT "Booking_bookingCode_format_check";
ALTER TABLE "Booking" VALIDATE CONSTRAINT "Booking_turnMinutes_range";
ALTER TABLE "Booking" VALIDATE CONSTRAINT "Booking_depositPaise_nonnegative";
ALTER TABLE "Booking" VALIDATE CONSTRAINT "Booking_prepaidAmountPaise_nonnegative";
ALTER TABLE "Booking" VALIDATE CONSTRAINT "Booking_freeCancelHours_range";
ALTER TABLE "Booking" VALIDATE CONSTRAINT "Booking_modificationCount_range";
ALTER TABLE "Booking" VALIDATE CONSTRAINT "Booking_specialRequests_len_check";
ALTER TABLE "Booking" VALIDATE CONSTRAINT "Booking_offerId_fkey";
ALTER TABLE "Booking" VALIDATE CONSTRAINT "Booking_parentBookingId_fkey";

-- ---------------------------------------------------------------------------
-- 6. BookingEvent evolutions + FK CASCADE -> RESTRICT
-- ---------------------------------------------------------------------------
ALTER TABLE "BookingEvent"
  ADD COLUMN "eventType"      "BookingEventType" NOT NULL DEFAULT 'TRANSITION',
  ADD COLUMN "actorRole"      "ActorRole"        NOT NULL DEFAULT 'SYSTEM',
  ADD COLUMN "bookingVersion" INTEGER            NOT NULL DEFAULT 1,
  ADD COLUMN "correlationId"  TEXT,
  ADD COLUMN "metadata"       JSONB;

ALTER TABLE "BookingEvent"
  ADD CONSTRAINT "BookingEvent_bookingVersion_min"
    CHECK ("bookingVersion" >= 1) NOT VALID;
ALTER TABLE "BookingEvent" VALIDATE CONSTRAINT "BookingEvent_bookingVersion_min";

ALTER TABLE "BookingEvent" DROP CONSTRAINT "BookingEvent_bookingId_fkey";
ALTER TABLE "BookingEvent"
  ADD CONSTRAINT "BookingEvent_bookingId_fkey"
    FOREIGN KEY ("bookingId") REFERENCES "Booking"("id") ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;
ALTER TABLE "BookingEvent" VALIDATE CONSTRAINT "BookingEvent_bookingId_fkey";

-- ---------------------------------------------------------------------------
-- 7. IdempotencyKey composite PK swap: (key) -> (userId, endpoint, key)
--    In large live production databases, create a UNIQUE INDEX CONCURRENTLY
--    outside a transaction before promoting it to PRIMARY KEY USING INDEX.
-- ---------------------------------------------------------------------------
ALTER TABLE "IdempotencyKey"
  ADD COLUMN "endpoint"       TEXT         NOT NULL DEFAULT 'legacy',
  ADD COLUMN "status"         TEXT         NOT NULL DEFAULT 'COMPLETED',
  ADD COLUMN "statusCode"     INTEGER,
  ADD COLUMN "resourceId"     TEXT,
  ADD COLUMN "leaseExpiresAt" TIMESTAMP(3),
  ADD COLUMN "updatedAt"      TIMESTAMP(3) NOT NULL DEFAULT (timezone('UTC', now())::timestamp(3));

ALTER TABLE "IdempotencyKey"
  ADD CONSTRAINT "IdempotencyKey_status_check"
    CHECK ("status" IN ('IN_PROGRESS', 'COMPLETED', 'FAILED_RETRYABLE')) NOT VALID;
ALTER TABLE "IdempotencyKey" VALIDATE CONSTRAINT "IdempotencyKey_status_check";

ALTER TABLE "IdempotencyKey" DROP CONSTRAINT "IdempotencyKey_pkey";
ALTER TABLE "IdempotencyKey"
  ADD CONSTRAINT "IdempotencyKey_pkey" PRIMARY KEY ("userId", "endpoint", "key");

-- ---------------------------------------------------------------------------
-- 8. Payment evolutions + FK CASCADE -> RESTRICT + active order partial index
-- ---------------------------------------------------------------------------
ALTER TABLE "Payment"
  ADD COLUMN "currency"          TEXT             NOT NULL DEFAULT 'INR',
  ADD COLUMN "gateway"           TEXT,
  ADD COLUMN "purpose"           "PaymentPurpose" NOT NULL DEFAULT 'DEPOSIT',
  ADD COLUMN "gatewayOrderId"    TEXT,
  ADD COLUMN "gatewayPaymentId"  TEXT,
  ADD COLUMN "method"            TEXT,
  ADD COLUMN "refundedPaise"     INTEGER          NOT NULL DEFAULT 0,
  ADD COLUMN "taxPaise"          INTEGER          NOT NULL DEFAULT 0,
  ADD COLUMN "rebookedBookingId" TEXT,
  ADD COLUMN "capturedAt"        TIMESTAMP(3),
  ADD COLUMN "failedAt"          TIMESTAMP(3),
  ADD COLUMN "failureCode"       TEXT,
  ADD COLUMN "updatedAt"         TIMESTAMP(3)     NOT NULL DEFAULT (timezone('UTC', now())::timestamp(3));

CREATE UNIQUE INDEX "Payment_gatewayOrderId_key" ON "Payment"("gatewayOrderId");
CREATE UNIQUE INDEX "Payment_gatewayPaymentId_key" ON "Payment"("gatewayPaymentId");
CREATE UNIQUE INDEX "Payment_active_order_per_booking_idx"
  ON "Payment"("bookingId")
  WHERE "status" IN ('CREATED', 'PENDING');

ALTER TABLE "Payment"
  ADD CONSTRAINT "Payment_currency_check"
    CHECK ("currency" = 'INR') NOT VALID,
  ADD CONSTRAINT "Payment_refundedPaise_bounds"
    CHECK ("refundedPaise" >= 0 AND "refundedPaise" <= "amountPaise") NOT VALID,
  ADD CONSTRAINT "Payment_taxPaise_nonnegative"
    CHECK ("taxPaise" >= 0) NOT VALID,
  ADD CONSTRAINT "Payment_rebookedBookingId_fkey"
    FOREIGN KEY ("rebookedBookingId") REFERENCES "Booking"("id") ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;

ALTER TABLE "Payment" VALIDATE CONSTRAINT "Payment_currency_check";
ALTER TABLE "Payment" VALIDATE CONSTRAINT "Payment_refundedPaise_bounds";
ALTER TABLE "Payment" VALIDATE CONSTRAINT "Payment_taxPaise_nonnegative";
ALTER TABLE "Payment" VALIDATE CONSTRAINT "Payment_rebookedBookingId_fkey";

ALTER TABLE "Payment" DROP CONSTRAINT "Payment_bookingId_fkey";
ALTER TABLE "Payment"
  ADD CONSTRAINT "Payment_bookingId_fkey"
    FOREIGN KEY ("bookingId") REFERENCES "Booking"("id") ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;
ALTER TABLE "Payment" VALIDATE CONSTRAINT "Payment_bookingId_fkey";

-- ---------------------------------------------------------------------------
-- 9. Refund evolutions
-- ---------------------------------------------------------------------------
ALTER TABLE "Refund"
  ADD COLUMN "bookingId"       TEXT,
  ADD COLUMN "gatewayRefundId" TEXT,
  ADD COLUMN "idempotencyKey"  TEXT,
  ADD COLUMN "failureCode"     TEXT,
  ADD COLUMN "processedAt"     TIMESTAMP(3),
  ADD COLUMN "updatedAt"       TIMESTAMP(3) NOT NULL DEFAULT (timezone('UTC', now())::timestamp(3));

UPDATE "Refund" r
SET "bookingId" = p."bookingId"
FROM "Payment" p
WHERE r."paymentId" = p."id"
  AND r."bookingId" IS NULL;

CREATE UNIQUE INDEX "Refund_gatewayRefundId_key" ON "Refund"("gatewayRefundId");
CREATE UNIQUE INDEX "Refund_idempotencyKey_key" ON "Refund"("idempotencyKey");

ALTER TABLE "Refund"
  ADD CONSTRAINT "Refund_status_check"
    CHECK ("status" IN ('PENDING', 'SUBMITTED', 'SUCCEEDED', 'FAILED')) NOT VALID,
  ADD CONSTRAINT "Refund_bookingId_fkey"
    FOREIGN KEY ("bookingId") REFERENCES "Booking"("id") ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;

ALTER TABLE "Refund" VALIDATE CONSTRAINT "Refund_status_check";
ALTER TABLE "Refund" VALIDATE CONSTRAINT "Refund_bookingId_fkey";

-- ---------------------------------------------------------------------------
-- 10. New tables: SlotHold, OutboxEvent, PaymentWebhookEvent,
--     ReconciliationRun, ReconciliationMismatch, PartnerStrike
-- ---------------------------------------------------------------------------
CREATE TABLE "SlotHold" (
  "id"             TEXT         NOT NULL,
  "bookingId"      TEXT         NOT NULL,
  "inventoryId"    TEXT         NOT NULL,
  "userId"         TEXT         NOT NULL,
  "covers"         INTEGER      NOT NULL,
  "kind"           "HoldKind"   NOT NULL DEFAULT 'CHECKOUT',
  "status"         "HoldStatus" NOT NULL DEFAULT 'ACTIVE',
  "extensionCount" INTEGER      NOT NULL DEFAULT 0,
  "expiresAt"      TIMESTAMP(3) NOT NULL,
  "maxExpiresAt"   TIMESTAMP(3) NOT NULL,
  "releasedAt"     TIMESTAMP(3),
  "releaseReason"  TEXT,
  "createdAt"      TIMESTAMP(3) NOT NULL DEFAULT (timezone('UTC', now())::timestamp(3)),
  "updatedAt"      TIMESTAMP(3) NOT NULL DEFAULT (timezone('UTC', now())::timestamp(3)),
  CONSTRAINT "SlotHold_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "SlotHold_bookingId_key" UNIQUE ("bookingId"),
  CONSTRAINT "SlotHold_bookingId_fkey" FOREIGN KEY ("bookingId")
    REFERENCES "Booking"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "SlotHold_inventoryId_fkey" FOREIGN KEY ("inventoryId")
    REFERENCES "SlotInventory"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "SlotHold_userId_fkey" FOREIGN KEY ("userId")
    REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "SlotHold_covers_check" CHECK ("covers" BETWEEN 1 AND 20),
  CONSTRAINT "SlotHold_extension_check" CHECK ("extensionCount" BETWEEN 0 AND 3),
  CONSTRAINT "SlotHold_expiry_bounds_check" CHECK ("expiresAt" <= "maxExpiresAt"),
  CONSTRAINT "SlotHold_release_check" CHECK (
    ("status" = 'ACTIVE' AND "releasedAt" IS NULL)
    OR ("status" <> 'ACTIVE' AND "releasedAt" IS NOT NULL)
  )
);

CREATE INDEX "SlotHold_active_expiresAt_idx"
  ON "SlotHold" ("expiresAt", "inventoryId")
  WHERE "status" = 'ACTIVE';

CREATE INDEX "SlotHold_inventory_active_idx"
  ON "SlotHold" ("inventoryId", "expiresAt")
  WHERE "status" = 'ACTIVE';

CREATE TABLE "OutboxEvent" (
  "id"            TEXT         NOT NULL,
  "aggregateType" TEXT         NOT NULL,
  "aggregateId"   TEXT         NOT NULL,
  "eventType"     TEXT         NOT NULL,
  "dedupeKey"     TEXT         NOT NULL,
  "payload"       JSONB        NOT NULL,
  "status"        TEXT         NOT NULL DEFAULT 'PENDING',
  "attempts"      INTEGER      NOT NULL DEFAULT 0,
  "maxAttempts"   INTEGER      NOT NULL DEFAULT 8,
  "nextAttemptAt" TIMESTAMP(3) NOT NULL DEFAULT (timezone('UTC', now())::timestamp(3)),
  "lockedAt"      TIMESTAMP(3),
  "lockedBy"      TEXT,
  "lastError"     TEXT,
  "createdAt"     TIMESTAMP(3) NOT NULL DEFAULT (timezone('UTC', now())::timestamp(3)),
  "publishedAt"   TIMESTAMP(3),
  CONSTRAINT "OutboxEvent_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "OutboxEvent_dedupeKey_key" UNIQUE ("dedupeKey"),
  CONSTRAINT "OutboxEvent_status_check"
    CHECK ("status" IN ('PENDING', 'PROCESSING', 'PUBLISHED', 'DEAD_LETTER')),
  CONSTRAINT "OutboxEvent_attempts_nonnegative"
    CHECK ("attempts" >= 0 AND "maxAttempts" >= 1)
);

CREATE INDEX "OutboxEvent_pending_idx"
  ON "OutboxEvent" ("nextAttemptAt", "createdAt")
  WHERE "status" = 'PENDING';

CREATE TABLE "PaymentWebhookEvent" (
  "gateway"          TEXT         NOT NULL,
  "gatewayEventId"   TEXT         NOT NULL,
  "eventType"        TEXT         NOT NULL,
  "gatewayOrderId"   TEXT,
  "gatewayPaymentId" TEXT,
  "payloadHash"      TEXT         NOT NULL,
  "status"           TEXT         NOT NULL DEFAULT 'RECEIVED',
  "attempts"         INTEGER      NOT NULL DEFAULT 0,
  "lastError"        TEXT,
  "receivedAt"       TIMESTAMP(3) NOT NULL DEFAULT (timezone('UTC', now())::timestamp(3)),
  "processedAt"      TIMESTAMP(3),
  CONSTRAINT "PaymentWebhookEvent_pkey" PRIMARY KEY ("gateway", "gatewayEventId"),
  CONSTRAINT "PaymentWebhookEvent_status_check"
    CHECK ("status" IN ('RECEIVED', 'PROCESSED', 'IGNORED', 'FAILED')),
  CONSTRAINT "PaymentWebhookEvent_attempts_nonnegative"
    CHECK ("attempts" >= 0)
);

CREATE TABLE "ReconciliationRun" (
  "id"            TEXT         NOT NULL,
  "kind"          TEXT         NOT NULL,
  "status"        TEXT         NOT NULL DEFAULT 'RUNNING',
  "windowStart"   TIMESTAMP(3) NOT NULL,
  "windowEnd"     TIMESTAMP(3) NOT NULL,
  "checkedCount"  INTEGER      NOT NULL DEFAULT 0,
  "mismatchCount" INTEGER      NOT NULL DEFAULT 0,
  "summary"       JSONB,
  "lastError"     TEXT,
  "startedAt"     TIMESTAMP(3) NOT NULL DEFAULT (timezone('UTC', now())::timestamp(3)),
  "completedAt"   TIMESTAMP(3),
  CONSTRAINT "ReconciliationRun_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "ReconciliationRun_kind_check"
    CHECK ("kind" IN ('FAST_PASS', 'DAILY_SETTLEMENT')),
  CONSTRAINT "ReconciliationRun_status_check"
    CHECK ("status" IN ('RUNNING', 'COMPLETED', 'FAILED')),
  CONSTRAINT "ReconciliationRun_counts_nonnegative"
    CHECK ("checkedCount" >= 0 AND "mismatchCount" >= 0),
  CONSTRAINT "ReconciliationRun_window_check"
    CHECK ("windowEnd" >= "windowStart")
);

CREATE TABLE "ReconciliationMismatch" (
  "id"                  TEXT         NOT NULL,
  "runId"               TEXT         NOT NULL,
  "kind"                TEXT         NOT NULL,
  "paymentId"           TEXT,
  "bookingId"           TEXT,
  "gateway"             TEXT         NOT NULL,
  "gatewayOrderId"      TEXT,
  "gatewayPaymentId"    TEXT,
  "expectedAmountPaise" INTEGER,
  "actualAmountPaise"   INTEGER,
  "currency"            TEXT,
  "status"              TEXT         NOT NULL DEFAULT 'OPEN',
  "details"             JSONB,
  "createdAt"           TIMESTAMP(3) NOT NULL DEFAULT (timezone('UTC', now())::timestamp(3)),
  "resolvedAt"          TIMESTAMP(3),
  CONSTRAINT "ReconciliationMismatch_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "ReconciliationMismatch_runId_fkey" FOREIGN KEY ("runId")
    REFERENCES "ReconciliationRun"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "ReconciliationMismatch_paymentId_fkey" FOREIGN KEY ("paymentId")
    REFERENCES "Payment"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "ReconciliationMismatch_bookingId_fkey" FOREIGN KEY ("bookingId")
    REFERENCES "Booking"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "ReconciliationMismatch_kind_check"
    CHECK ("kind" IN (
      'MISSING_IN_TABLR',
      'MISSING_IN_GATEWAY',
      'AMOUNT_MISMATCH',
      'CURRENCY_MISMATCH',
      'ORDER_MISMATCH',
      'PAYMENT_ID_MISMATCH',
      'STATUS_MISMATCH'
    )),
  CONSTRAINT "ReconciliationMismatch_status_check"
    CHECK ("status" IN ('OPEN', 'ACKNOWLEDGED', 'RESOLVED')),
  CONSTRAINT "ReconciliationMismatch_amounts_nonnegative"
    CHECK (
      ("expectedAmountPaise" IS NULL OR "expectedAmountPaise" >= 0)
      AND ("actualAmountPaise" IS NULL OR "actualAmountPaise" >= 0)
    )
);

CREATE INDEX "ReconciliationMismatch_status_createdAt_idx"
  ON "ReconciliationMismatch" ("status", "createdAt");

CREATE TABLE "PartnerStrike" (
  "id"                    TEXT         NOT NULL,
  "outletId"              TEXT         NOT NULL,
  "bookingId"             TEXT,
  "reasonCode"            TEXT         NOT NULL,
  "tablePromiseTriggered" BOOLEAN      NOT NULL DEFAULT false,
  "creditPaise"           INTEGER      NOT NULL DEFAULT 0,
  "actorId"               TEXT         NOT NULL,
  "createdAt"             TIMESTAMP(3) NOT NULL DEFAULT (timezone('UTC', now())::timestamp(3)),
  "resolvedAt"            TIMESTAMP(3),
  CONSTRAINT "PartnerStrike_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "PartnerStrike_outletId_fkey" FOREIGN KEY ("outletId")
    REFERENCES "Outlet"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "PartnerStrike_bookingId_fkey" FOREIGN KEY ("bookingId")
    REFERENCES "Booking"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "PartnerStrike_creditPaise_nonnegative"
    CHECK ("creditPaise" >= 0)
);

CREATE INDEX "PartnerStrike_outletId_createdAt_idx"
  ON "PartnerStrike" ("outletId", "createdAt");
