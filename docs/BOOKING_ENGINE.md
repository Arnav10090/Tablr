# Tablr Booking Engine Design (M4)

> **Status:** Amended design (Part A complete) — M4.1, M4.1b hardening, M4.2 reservation primitives/benchmark, M4.2b hardening v2 (`20261221050000`), and M4.3 domain hold functions (no HTTP routes yet; auth gets its own slice before M4.4) complete. M4.4–M4.7 not started.  
> **Scope:** Covers PRD P0 booking engine requirements (`BK-01` through `BK-12`, `MNG-02`–`MNG-04`, `PAY-04`–`PAY-07`, `PTR-05`, `PTR-07`, `ADM-03`, `PRD §11.1–11.3`, `§13`, `§14.2`, `§14.4`). Omits P1 (`BK-13`, `BK-15`) and P2 (waitlist, table-level booking, corporate invoicing `BK-14`).  
> **Precedence:** `docs/PRD.md` wins on any conflict unless an explicit deviation is recorded in `docs/DECISIONS.md` (currently: `PENDING_PARTNER → CANCELLED_BY_DINER` vs PRD §14.2, and login-before-hold vs `ACC-03`). All monetary values are integer paise; all stored instants are UTC (`TIMESTAMP(3)` convention — see §1.5 & §12); all user-facing times render in `Asia/Kolkata` (IST).

---

## 0. Current repository state vs required additions

Verified directly against `packages/db/prisma/schema.prisma`, all 11 SQL migrations (`20261219212115_init` through `20261221010000_restaurant_page_fields`), `apps/web/src/`, and `packages/db/prisma/`.

### 0.1 What already exists

| Area                            | Current state in repo                                                                                                                                                                                                                                                                                                                                                              | Enforced constraints / notes                                                                                                                                                                                                                                                                                                                                                                                                                                |
| ------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Booking / state-machine code    | **None.** Zero hold, booking, modify, cancel, payment, webhook, outbox, or state-machine modules exist in `apps/` or `packages/`.                                                                                                                                                                                                                                                  | `/checkout` (`apps/web/src/app/checkout/page.tsx`) is a `noindex, nofollow` read-only preview stub.                                                                                                                                                                                                                                                                                                                                                         |
| `AvailabilityService`           | `PostgresAvailabilityService` in `apps/web/src/lib/discovery/services.ts` + `getLiveOutletAvailability` in `apps/web/src/lib/restaurant/availability.ts`, exposed by `GET /api/v1/restaurants/[outletId]/availability`.                                                                                                                                                            | Uncached live reads with `Cache-Control: no-store, max-age=0`. Checks `Outlet.status = 'LIVE'`, `onlineCap - (heldCovers - expiredHeld) - bookedCovers >= partySize`, `totalCovers + overbookingTolerance - (heldCovers - expiredHeld) - bookedCovers >= partySize` (updated in M4.3 via `SlotHold_inventory_active_idx`), `BlockedDate`, service-period weekdays, and `BK-09` window/cutoff.                                                               |
| `SlotInventory`                 | `id`, `outletId`, `startsAt` (`TIMESTAMP(3)`), `totalCovers`, `heldCovers` (default `0`), `bookedCovers` (default `0`), `onlineCap`, `overbookingTolerance` (default `0`), `mode` (`INSTANT` \| `REQUEST`).                                                                                                                                                                        | `UNIQUE (outletId, startsAt)`, `INDEX (startsAt)`, `fillfactor = 75` (`20261221000000`). Redundant duplicate & covering indexes were dropped (`20261220234500`). `CHECK` ensures all cover fields `>= 0` and `heldCovers + bookedCovers <= totalCovers + overbookingTolerance`. **No `CHECK` on `onlineCap`. No per-slot block/stop-sell flags.**                                                                                                           |
| `Booking`                       | `id`, `userId`, `outletId`, `inventoryId`, `partySize`, `status` (`BookingStatus` default `'HELD'`), `idempotencyKey`, `version` (default `1`), `slotTime` (`TIMESTAMP(3)`), `specialRequests`, `createdAt`.                                                                                                                                                                       | `UNIQUE (userId, idempotencyKey)`, `INDEX (userId, status, slotTime)`, `INDEX (outletId, slotTime)`. `CHECK (partySize BETWEEN 1 AND 20)`, `CHECK (version >= 1)`. FKs to `User`, `Outlet`, `SlotInventory` are `ON DELETE RESTRICT`. Enum matches PRD §14.2 (`HELD`, `PAYMENT_PENDING`, `PENDING_PARTNER`, `CONFIRMED`, `DECLINED`, `EXPIRED`, `FAILED`, `CANCELLED_BY_DINER`, `CANCELLED_BY_RESTAURANT`, `CHECKED_IN`, `SEATED`, `COMPLETED`, `NO_SHOW`). |
| `BookingEvent`                  | `id`, `bookingId`, `fromStatus` (nullable), `toStatus`, `actorId` (`NOT NULL`), `reasonCode` (`NOT NULL`), `source` (`NOT NULL`), `createdAt`.                                                                                                                                                                                                                                     | `INDEX (bookingId, createdAt)`. Trigger `BookingEvent_append_only` rejects `UPDATE` and `DELETE` (`ERRCODE '55000'`). FK `bookingId` is currently **`ON DELETE CASCADE`** (conflict with append-only audit — see §0.2 & §12).                                                                                                                                                                                                                               |
| `IdempotencyKey`                | `key` (**`PRIMARY KEY`** — **bug:** global, not scoped by user or endpoint!), `userId` (`ON DELETE CASCADE`), `requestHash`, `response` (`JSONB` nullable), `createdAt`, `expiresAt`.                                                                                                                                                                                              | `INDEX (userId, expiresAt)`. Missing `endpoint`, `status`, `statusCode`, `resourceId`, and `leaseExpiresAt`.                                                                                                                                                                                                                                                                                                                                                |
| `Payment` / `Refund`            | `Payment`: `id`, `bookingId` (`ON DELETE CASCADE`), `amountPaise` (`CHECK >= 0`), `status` (`CREATED`, `PENDING`, `SUCCEEDED`, `FAILED`, `REFUNDED`), `gatewayReference` (not unique), `idempotencyKey` (`UNIQUE`), `createdAt`. `Refund`: `id`, `paymentId` (`ON DELETE RESTRICT`), `amountPaise` (`CHECK >= 0`), `reasonCode`, `status` (text default `'PENDING'`), `createdAt`. | Missing `PARTIALLY_REFUNDED`, `gateway`, `gatewayOrderId`, `gatewayPaymentId`, `refundedPaise`, `method`, `purpose`, `updatedAt`, `gatewayRefundId`, `Refund.idempotencyKey`, and `SUM(refunds) <= amountPaise` enforcement.                                                                                                                                                                                                                                |
| `Outlet`                        | Includes `status`, `instantConfirmation`, `tablePromise`, `verified`, `honorRatePct`, `maxPartySize` (20), `bookingCutoffMinutes` (60), `bookingWindowDays` (30), `depositPaisePerGuest` (0), `cancellationPolicy`.                                                                                                                                                                | Missing `freeCancelHours` (default 24h for deposits, configurable 2–48h per PRD §11.2), `maxBookingsPerUserPerDay` (default 1 per BK-08), `tablePromiseCreditPaise` (default `50000` = ₹500).                                                                                                                                                                                                                                                               |
| Inventory generator & retention | `packages/db/prisma/slot-inventory-generator.ts` (`generateInventoryWindow`), `prune-slot-inventory.ts` (`pruneExpiredSlotInventory`), `bench-slot-inventory.ts`.                                                                                                                                                                                                                  | **Mismatch found:** generator sets `onlineCap = Math.floor(totalCovers * 0.8)` (80%) whereas PRD §11.1 default is **70%**. Also skips entire dates if any booking or non-zero cover exists, and models slot-local covers rather than turn-time overlap across adjacent slots (see §12).                                                                                                                                                                     |
| Supporting infra                | `Notification`, `AuditLog`, `Offer`, `OfferRedemption`, `Settlement`, `LoyaltyLedger`, `logger.ts` (PII + coord redaction), `api-error.ts`, `search-cache.ts` (Redis optional, circuit breaker).                                                                                                                                                                                   | No `OutboxEvent`, no `SlotHold`, no `PaymentWebhookEvent`, no `ReconciliationRun`/`ReconciliationMismatch`, no `PartnerStrike`.                                                                                                                                                                                                                                                                                                                             |

### 0.2 What must be added in M4 (and M5 hooks)

1. **New tables:** `SlotHold`, `OutboxEvent`, `PaymentWebhookEvent`, `ReconciliationRun`, `ReconciliationMismatch`, `PartnerStrike` (minimal record for §11.3 / §12 honor rate).
2. **Schema evolutions (new migrations only — never edit applied migrations):**
   - `SlotInventory`: add `isBlocked` (`BOOLEAN DEFAULT false`), `blockedReason` (`TEXT`), `isStopSell` (`BOOLEAN DEFAULT false`), `updatedAt` (`TIMESTAMP(3)`). Do **not** index mutable counter columns (`heldCovers`, `bookedCovers`, `updatedAt`) to preserve 100% HOT updates at `fillfactor = 75`.
   - `Booking`: add `bookingCode` (`CHAR(8)` `NOT NULL UNIQUE`), `bookingKind` (`BookingKind` enum: `INSTANT_FREE`, `INSTANT_DEPOSIT`, `REQUEST`, `PREPAID_VOUCHER`), `offerId` (nullable FK), `turnMinutes` (`INT NOT NULL`), `depositPaise` (`INT NOT NULL DEFAULT 0`), `prepaidAmountPaise` (`INT NOT NULL DEFAULT 0`), `freeCancelHours` (`INT NOT NULL`), `cancellationPolicySnapshot` (`TEXT NOT NULL`), `modificationCount` (`INT NOT NULL DEFAULT 0`, `CHECK BETWEEN 0 AND 2`), `specialRequestTags` (`TEXT[] NOT NULL DEFAULT '{}'`), `CHECK (specialRequests IS NULL OR char_length(specialRequests) <= 200)`, `qrTokenHash` (`TEXT`), `parentBookingId` (nullable self-FK for late-capture rebooks), `updatedAt`, lifecycle timestamps (`confirmedAt`, `cancelledAt`, `checkedInAt`, `seatedAt`, `completedAt`, `noShowAt`, `declinedAt`, `expiredAt`). **Note:** `holdExpiresAt` and `partnerDeadlineAt` were removed in M4.1b (`20261221040000`) — `SlotHold.expiresAt` is the sole source of truth for hold expiry and partner-approval SLA deadlines.
   - `BookingEvent`: add `eventType` (`BookingEventType`: `TRANSITION`, `MODIFIED`, `HOLD_EXTENDED`, `NOTE`), `actorRole` (`ActorRole`: `DINER`, `PARTNER`, `ADMIN`, `SYSTEM`, `PAYMENT_WEBHOOK`), `bookingVersion` (`INT NOT NULL`), `correlationId` (`TEXT`), `metadata` (`JSONB` — strictly PII-free). Change FK `bookingId` from `ON DELETE CASCADE` to `ON DELETE RESTRICT` so booking deletion can never collide with or bypass the append-only trigger.
   - `IdempotencyKey`: replace global PK `(key)` with composite PK `(userId, endpoint, key)` (or synthetic `id` PK + `UNIQUE (userId, endpoint, key)` — composite PK recommended below); add `status` (`IdempotencyStatus`: `IN_PROGRESS`, `COMPLETED`, `FAILED_RETRYABLE`), `statusCode` (`INT`), `resourceId` (`TEXT`), `leaseExpiresAt` (`TIMESTAMP(3)`), `updatedAt`.
   - `Payment`: add `currency` (`TEXT NOT NULL DEFAULT 'INR'`, `CHECK ("currency" = 'INR')` — verified `NOT VALID` then `VALIDATE`), `gateway` (`TEXT`), `purpose` (`DEPOSIT` \| `PREPAID_VOUCHER`), `gatewayOrderId` (`TEXT UNIQUE`), `gatewayPaymentId` (`TEXT UNIQUE`), `method` (`TEXT`), `refundedPaise` (`INT NOT NULL DEFAULT 0 CHECK >= 0 AND refundedPaise <= amountPaise`), `taxPaise` (`INT NOT NULL DEFAULT 0 CHECK >= 0`), `rebookedBookingId` (nullable FK), `capturedAt`, `failedAt`, `failureCode`, `updatedAt`; change FK `bookingId` to `ON DELETE RESTRICT`; add partial unique index `ON "Payment"("bookingId") WHERE "status" IN ('CREATED', 'PENDING')`; add `PARTIALLY_REFUNDED` to `PaymentStatus` in its own standalone migration file because Postgres restricts using a newly added enum value in the same transaction.
   - `Refund`: add `bookingId`, `gatewayRefundId` (`TEXT UNIQUE`), `idempotencyKey` (`TEXT UNIQUE`), `failureCode`, `processedAt`, `updatedAt`, `CHECK (status IN ('PENDING', 'SUBMITTED', 'SUCCEEDED', 'FAILED'))`.
   - `Outlet`: add `freeCancelHours` (`INT NOT NULL DEFAULT 24 CHECK BETWEEN 2 AND 48`), `maxBookingsPerUserPerDay` (`INT NOT NULL DEFAULT 1 CHECK >= 1`), `tablePromiseCreditPaise` (`INT NOT NULL DEFAULT 50000 CHECK >= 0`).
   - `User`: add `bookingSuspendedUntil` (`TIMESTAMP(3)` nullable) for §11.2 reliability rule (5 no-shows in 90 days → 30-day instant-booking suspension) and `noShowCount90d` computed via indexed query (no stale cached counter required for correctness).
3. **New domain module (no framework coupling):** `packages/booking-engine` (or `apps/web/src/lib/booking/` — recommend `packages/booking-engine` so web routes, background workers, and benchmarks share one pure module) containing:
   - `state-machine.ts` (single transition table + version guard + `BookingEvent` builder)
   - `clock.ts` (DB-time helper `getDbUtcNow(tx)`)
   - `reservation.ts` (conditional `UPDATE`, lazy reclaim, lock ordering, retry wrapper)
   - `holds.ts` (create, extend, abandon, sweep expired)
   - `idempotency.ts` (canonical hash, claim/replay/conflict, cleanup)
   - `abuse-limits.ts` (BK-08 checks under `User` lock)
   - `modify-cancel.ts` (party delta, reschedule, free/penalty/restaurant cancel)
   - `payments.ts` & `webhooks.ts` & `reconciliation.ts` (payment state machine, webhook dedupe, late capture repair, refund rules)
   - `outbox.ts` (enqueue inside tx, `SKIP LOCKED` relay worker)
   - `integrity.ts` (drift detector + safe alerts/repair)

---

## 1. Source of truth and hold design

### 1.1 PostgreSQL is authoritative; Redis is optional

- **All** inventory counters (`SlotInventory.heldCovers`, `SlotInventory.bookedCovers`), active holds (`SlotHold`), booking state (`Booking`, `BookingEvent`), idempotency records (`IdempotencyKey`), payment/refund records (`Payment`, `Refund`, `PaymentWebhookEvent`), and outbox events (`OutboxEvent`) live exclusively in **PostgreSQL**.
- **Redis is strictly an optional optimization.** Permitted uses for Redis in the booking engine:
  1. Soft burst rate-limiting hints in front of DB checks (backed by Postgres limits / BK-08 so Redis failure never allows abuse limit bypass).
  2. Best-effort expiry wake-up hint (`ZADD tablr:hold-expiry <unix_ms> <holdId>` after DB commit) so the sweeper checks soon-expiring holds slightly faster.
  3. Existing 20s discovery list-page cache (`SearchResultCache`), invalidated or left to expire within BK-11's 30s ceiling.
- **Correctness with Redis down or flushed:** zero impact on double-booking, hold expiry, idempotency, payment safety, or BK-08 limits. The sweeper always scans Postgres directly using the partial index `SlotHold_active_expiresAt_idx` (Redis hint is optional).

### 1.2 Hold model: dedicated `SlotHold` table

A dedicated `SlotHold` table is cleaner and more auditable than putting hold columns solely on `Booking`, because:

- It models all three holding phases uniformly (`CHECKOUT` = 8 min, `PAYMENT` = extended up to 20 min total from hold creation, `PARTNER_APPROVAL` = 15 min request-mode SLA).
- It keeps `SlotInventory.heldCovers` mathematically equal to `SUM(SlotHold.covers WHERE status = 'ACTIVE')` with a tiny partial index on active rows only (no bloat on `Booking` scans).
- It prevents `Booking.status` and hold reclamation from drifting independently.

```sql
CREATE TYPE "HoldKind" AS ENUM ('CHECKOUT', 'PAYMENT', 'PARTNER_APPROVAL');
CREATE TYPE "HoldStatus" AS ENUM ('ACTIVE', 'CONSUMED', 'RELEASED', 'EXPIRED');

CREATE TABLE "SlotHold" (
  "id"             TEXT NOT NULL,
  "bookingId"      TEXT NOT NULL,
  "inventoryId"    TEXT NOT NULL,
  "userId"         TEXT NOT NULL,
  "covers"         INTEGER NOT NULL,
  "kind"           "HoldKind" NOT NULL DEFAULT 'CHECKOUT',
  "status"         "HoldStatus" NOT NULL DEFAULT 'ACTIVE',
  "extensionCount" INTEGER NOT NULL DEFAULT 0,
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

-- Tiny partial indexes: only live holds enter these indexes (historical rows excluded).
CREATE INDEX "SlotHold_active_expiresAt_idx"
  ON "SlotHold" ("expiresAt", "inventoryId")
  WHERE "status" = 'ACTIVE';

CREATE INDEX "SlotHold_inventory_active_idx"
  ON "SlotHold" ("inventoryId", "expiresAt")
  WHERE "status" = 'ACTIVE';
```

### 1.3 Counter consistency invariant

Every committed transaction maintains both invariants simultaneously:

```text
SlotInventory.heldCovers   = COALESCE(SUM(SlotHold.covers)   WHERE inventoryId = s.id AND status = 'ACTIVE', 0)
SlotInventory.bookedCovers = COALESCE(SUM(Booking.partySize) WHERE inventoryId = s.id
                                      AND status IN ('CONFIRMED','CHECKED_IN','SEATED','COMPLETED','NO_SHOW'), 0)
```

- When a hold is created: `SlotInventory.heldCovers += partySize`, `Booking` inserted as `HELD`, `SlotHold` inserted as `ACTIVE`.
- When a hold transitions to `PAYMENT_PENDING`: `SlotHold.kind = 'PAYMENT'`, `expiresAt` extended (≤ `maxExpiresAt`); `heldCovers` unchanged.
- When a hold transitions to `PENDING_PARTNER`: `SlotHold.kind = 'PARTNER_APPROVAL'`, `expiresAt = utc_now + 15 min`, `maxExpiresAt = expiresAt`; `heldCovers` unchanged.
- When confirmed (`HELD`/`PAYMENT_PENDING`/`PENDING_PARTNER` → `CONFIRMED`): `SlotHold.status = 'CONSUMED'`, `releasedAt = utc_now`, `SlotInventory.heldCovers -= partySize`, `SlotInventory.bookedCovers += partySize` (same row, same `UPDATE`!).
- When released/expired/declined/failed (`*` → `EXPIRED`/`FAILED`/`DECLINED`): `SlotHold.status = 'EXPIRED' | 'RELEASED'`, `releasedAt = utc_now`, `SlotInventory.heldCovers -= partySize`.
- When a confirmed booking is cancelled (`CONFIRMED`/`CHECKED_IN` → `CANCELLED_BY_DINER`/`CANCELLED_BY_RESTAURANT`): `SlotInventory.bookedCovers -= partySize`.
- When a booking transitions `CONFIRMED → CHECKED_IN → SEATED → COMPLETED` or `CONFIRMED → NO_SHOW`: `heldCovers` and `bookedCovers` are unchanged (`NO_SHOW` retains covers as lost capacity).

### 1.4 Expired hold reclamation: lazy reclaim + sweeper

An expired hold (`status = 'ACTIVE' AND expiresAt <= timezone('UTC', now())::timestamp(3)`) is reclaimed through **two cooperating paths** that share the exact same helper (`reclaimExpiredHoldsForSlotLocked`) and strict lock ordering (`SlotInventory` → `Booking` → `SlotHold`).

#### Path A — Lazy reclaim inside reservation (when fast-path UPDATE returns 0 rows)

1. The fast-path conditional `UPDATE` on `SlotInventory` (§2.1) runs first with **no `SELECT` before `UPDATE`**. If free capacity exists, it succeeds in 1 round-trip even if expired holds sit on the same slot.
2. Only when the fast path returns `0` rows (slot is full, blocked, stop-sell, or missing) does the transaction enter the slow path:
   - Acquire `SlotInventory` lock (`SELECT ... FROM "SlotInventory" WHERE id = $slotId FOR UPDATE`).
   - Distinguish `NOT_FOUND`, `IS_BLOCKED`, `IS_STOP_SELL`, or `OUTLET_NOT_LIVE`.
   - Find and lock expired bookings on that slot in `id ASC` order:
     ```sql
     SELECT b.id, b.status, b.version, b."partySize", b."outletId", h.id AS "holdId", h.covers, h.kind
     FROM "Booking" b
     JOIN "SlotHold" h ON h."bookingId" = b.id
     WHERE h."inventoryId" = $1
       AND h."status" = 'ACTIVE'
       AND h."expiresAt" <= timezone('UTC', now())::timestamp(3)
     ORDER BY b.id ASC
     FOR UPDATE OF b;
     ```
     _(Notice `FOR UPDATE OF b` locks `Booking` rows strictly after `SlotInventory` and strictly before `SlotHold`!)_
   - Mark those holds expired atomically (re-checking `status = 'ACTIVE'` and `expiresAt <= utc_now` inside the `UPDATE` in case a concurrent `confirm` or `extend` committed before we acquired `Booking` lock):
     ```sql
     WITH reclaimed_holds AS (
       UPDATE "SlotHold" h
       SET "status" = 'EXPIRED',
           "releasedAt" = timezone('UTC', now())::timestamp(3),
           "releaseReason" = $2,  -- 'LAZY_RECLAIM' or 'SWEEPER_TIMEOUT'
           "updatedAt" = timezone('UTC', now())::timestamp(3)
       WHERE h."inventoryId" = $1
         AND h."bookingId" = ANY($3::text[])
         AND h."status" = 'ACTIVE'
         AND h."expiresAt" <= timezone('UTC', now())::timestamp(3)
       RETURNING h.id, h."bookingId", h.covers, h.kind
     )
     SELECT id, "bookingId", covers, kind FROM reclaimed_holds;
     ```
   - For **every** row returned by `reclaimed_holds`:
     - Execute `UPDATE "Booking" SET status = 'EXPIRED', version = version + 1, "expiredAt" = utc_now, "updatedAt" = utc_now WHERE id = $bookingId AND status IN ('HELD', 'PAYMENT_PENDING', 'PENDING_PARTNER')`. (If `rowCount !== 1`, throw `INVARIANT_VIOLATION` and roll back!)
     - Append `BookingEvent` (`fromStatus = priorStatus`, `toStatus = 'EXPIRED'`, `actorId = 'system:reclaim'`, `actorRole = 'SYSTEM'`, `reasonCode = kind === 'PARTNER_APPROVAL' ? 'PARTNER_TIMEOUT' : 'HOLD_EXPIRED'`, `source = 'lazy-reclaim'`).
     - Enqueue `OutboxEvent` (`booking.expired`, dedupe key `booking-expired:${bookingId}`).
   - Compute `reclaimedCovers = SUM(reclaimed_holds.covers)`.
   - Now attempt to reserve `$partySize` in **one conditional `UPDATE`** on `SlotInventory`:
     ```sql
     UPDATE "SlotInventory" s
     SET "heldCovers" = s."heldCovers" - $reclaimedCovers + $partySize,
         "updatedAt"  = timezone('UTC', now())::timestamp(3)
     WHERE s.id = $slotId
       AND s."heldCovers" - $reclaimedCovers >= 0
       AND s."heldCovers" - $reclaimedCovers + s."bookedCovers" + $partySize
           <= LEAST(s."onlineCap", s."totalCovers" + s."overbookingTolerance")
       AND s."isBlocked" = false
       AND s."isStopSell" = false
     RETURNING s.*;
     ```
   - **Critical detail:** If `reclaimedCovers > 0` and reserving `$partySize` _still_ fails (e.g., 2 expired covers freed, diner wanted 4), **commit** the reclaim alone (`SET "heldCovers" = s."heldCovers" - $reclaimedCovers`), do **not** roll it back, and then return `409 SLOT_FULL` (fetching nearest `alternatives` per BK-12 **after** commit so read queries never execute under row lock).

#### Path B — Background sweeper job

- Runs every **10 seconds** (configurable via env, e.g., `HOLD_SWEEPER_INTERVAL_MS=10000`) in the worker process (safe to run multiple sweeper replicas simultaneously!).
- Step 1 (unlocked discovery query using partial index):
  ```sql
  SELECT h."inventoryId", array_agg(h.id ORDER BY h."bookingId") AS hold_ids
  FROM (
    SELECT "id", "inventoryId", "bookingId"
    FROM "SlotHold"
    WHERE "status" = 'ACTIVE'
      AND "expiresAt" <= timezone('UTC', now())::timestamp(3)
    ORDER BY "expiresAt" ASC
    LIMIT 100
  ) h
  GROUP BY h."inventoryId"
  ORDER BY h."inventoryId" ASC;
  ```
- Step 2: Process one `inventoryId` per short transaction (never hold locks across multiple unrelated slots!). Inside the txn, acquire `SlotInventory` lock (`SELECT id FROM "SlotInventory" WHERE id = $slotId FOR UPDATE`), invoke the exact same `reclaimExpiredHoldsForSlotLocked(tx, slotId, 'SWEEPER_TIMEOUT')` helper, decrement `heldCovers` by `reclaimedCovers`, and commit.
- **Why expired holds can never double-decrement or block:**
  - Two sweepers (or a sweeper + lazy reclaim) both lock `SlotInventory` first, so they serialize cleanly per slot.
  - The winner sets `SlotHold.status = 'EXPIRED'` and subtracts `covers`; the loser re-checks `WHERE status = 'ACTIVE' AND expiresAt <= utc_now`, matches `0` rows, subtracts `0`, and writes `0` events.
  - A full slot with expired holds always enters Path A, reclaims them atomically, and grants capacity to the arriving request in the same transaction.
- **Live read accuracy (`AvailabilityService`):** Update `findLiveSlotDetailsForOutlet` (read-only) to compute `expiredHeld` from the partial index `SlotHold_inventory_active_idx` (`WHERE status = 'ACTIVE' AND expiresAt <= timezone('UTC', now())::timestamp(3)`) so slots with expired-but-unswept holds immediately reappear on the restaurant page within 0–10 seconds instead of waiting for the sweeper tick. The checkout write path remains 100% authoritative regardless.

### 1.5 UTC clock discipline (`TIMESTAMP(3)` safety)

All existing Prisma `DateTime` columns are PostgreSQL `TIMESTAMP(3)` (`timestamp without time zone`), storing UTC wall-clock instants. Every SQL comparison **must** use `timezone('UTC', now())::timestamp(3)` rather than bare `now()` or `CURRENT_TIMESTAMP`, so comparisons remain exact UTC even if a Postgres session ever runs with `TimeZone = 'Asia/Kolkata'`. App-server `Date.now()` is **never** used for expiry, cutoff, or refund-window decisions. Every hold response returns both `expiresAt` and `serverNow` (from Postgres) so the client countdown is immune to device clock skew.

### 1.6 MVP capacity model (per-slot pacing)

For the MVP, `SlotInventory.totalCovers` is a **per-slot pacing limit** (maximum covers that may arrive in that discrete slot window) with **no cross-slot decrement** across overlapping turn times. `SlotInventory.onlineCap` defaults to `70%` of `totalCovers` for newly generated rows (matching PRD §11.1; historical rows are not retroactively mutated).

- **Future partner UI copy (required in M7 capacity setup):** _"Covers per slot sets how many guests may arrive in this time slot. Overlapping turn times are not automatically deducted from later slots yet."_
- **Later phase:** table-level inventory and cross-slot turn-time decrement (`[startsAt, startsAt + turnMinutes)` locked in `id ASC` order) remain a Phase 2 enhancement.

### 1.7 Row growth estimates and cold archival design (implement later)

Assumptions for sizing (post-Wave 1 **4,000 outlets** and Wave 2 **20,000 outlets**; avg ~15 booking attempts/outlet/day including ~35% abandoned unpaid `EXPIRED` holds, ~2.8 `BookingEvent` rows/booking average, ~1.5 `OutboxEvent` rows/booking average with `booking.hold_created` removed, 24h TTL on `IdempotencyKey`):

| Table            | Avg packed row + index bytes | 4,000 outlets (60k/day)     | 20,000 outlets (300k/day)    | Retention / growth control                                                                                                             |
| ---------------- | ---------------------------- | --------------------------- | ---------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `Booking`        | ~520 B                       | 21.9M/yr (~11.4 GB/yr)      | 109.5M/yr (~56.9 GB/yr)      | Paid/confirmed retained 8 yrs (PRD §13); unpaid `EXPIRED` eligible for cold archive (§1.7).                                            |
| `BookingEvent`   | ~310 B                       | 61.3M/yr (~19.0 GB/yr)      | 306.6M/yr (~95.1 GB/yr)      | Paired with `Booking`; monthly range partitioning before ~50M rows; cold archive for junk.                                             |
| `SlotHold`       | ~340 B (partial idx live)    | 21.9M/yr (~7.4 GB/yr)       | 109.5M/yr (~37.2 GB/yr)      | Partial indexes hold only `ACTIVE` rows; historical rows cold-archived with `Booking`.                                                 |
| `IdempotencyKey` | ~420 B                       | ~240k live/24h (~101 MB)    | ~1.2M live/24h (~504 MB)     | Daily batched delete where `expiresAt < utc_now` (5,000 rows/batch).                                                                   |
| `OutboxEvent`    | ~450 B (partial idx pending) | ~32.9M/yr (~14.8 GB/yr raw) | ~164.3M/yr (~73.9 GB/yr raw) | Prune `PUBLISHED` rows older than 7–14 days daily; removing `booking.hold_created` cuts ~40% write volume (21.9M/54.8M at 4k outlets). |

**Archival path for abandoned unpaid `EXPIRED` bookings (documented now; implement later):**

- **Eligibility:** `Booking.status = 'EXPIRED'`, older than 90 days (configurable), `NOT EXISTS (SELECT 1 FROM "Payment" p WHERE p."bookingId" = b.id)`, and `SlotHold.status IN ('EXPIRED', 'RELEASED')`.
- **Cold archive tables:** `BookingArchive`, `BookingEventArchive`, and `SlotHoldArchive` (same column shapes, compressed or moved to cheaper tablespace/partitioned monthly, no hot partial indexes).
- **Dedicated DB role (`tablr_archiver`):** the **only** role allowed to bypass the `BookingEvent_append_only` trigger on `DELETE` (via an explicit `IF TG_OP = 'DELETE' AND current_user = 'tablr_archiver' AND current_setting('tablr.archive_batch_id', true) IS NOT NULL THEN RETURN OLD; END IF;` guard inside `prevent_booking_event_mutation()`). The application runtime role can never delete or update `BookingEvent`. `tablr_archiver` has `UPDATE` revoked on `BookingEvent` and is only invoked by the scheduled archival job with vaulted credentials.
- **Safety & audit:** each bounded batch (1,000–5,000 bookings) copies rows into `*Archive`, verifies exact row counts match inside the same transaction, deletes from hot tables (`SlotHold` → `BookingEvent` → `Booking`), and writes an immutable `AuditLog` entry (`action = 'ARCHIVE_UNPAID_EXPIRED'`, `after = { batchId, bookingCount, eventCount, holdCount, cutoffUtc }`). Paid, confirmed, cancelled, declined, and no-show bookings are **never** touched by this archiver.

---

## 2. Atomic reservation

### 2.1 Single conditional `UPDATE` (fast path — no `SELECT` then `UPDATE`)

```sql
-- Pre-checks inside the same transaction (after User lock for BK-08):
-- Single atomic statement acquires row lock, validates capacity + slot + outlet flags,
-- and increments heldCovers in 1 round-trip.
UPDATE "SlotInventory" s
SET "heldCovers" = s."heldCovers" + $partySize,
    "updatedAt"  = timezone('UTC', now())::timestamp(3)
WHERE s.id = $slotId
  AND s."heldCovers" + s."bookedCovers" + $partySize
      <= LEAST(s."onlineCap", s."totalCovers" + s."overbookingTolerance")
  AND s."isBlocked" = false
  AND s."isStopSell" = false
  AND EXISTS (
    SELECT 1
    FROM "Outlet" o
    WHERE o.id = s."outletId"
      AND o.status = 'LIVE'
      AND s."startsAt" >= timezone('UTC', now())::timestamp(3) + make_interval(mins => o."bookingCutoffMinutes")
      AND s."startsAt" <= timezone('UTC', now())::timestamp(3) + make_interval(days => LEAST(90, o."bookingWindowDays"))
  )
  AND NOT EXISTS (
    SELECT 1
    FROM "BlockedDate" b
    WHERE b."outletId" = s."outletId"
      AND b.date = (date_trunc('day', s."startsAt" + interval '330 minutes') - interval '330 minutes')
  )
RETURNING
  s.id,
  s."outletId",
  s."startsAt",
  s.mode,
  s."totalCovers",
  s."onlineCap",
  s."overbookingTolerance",
  s."heldCovers",
  s."bookedCovers",
  timezone('UTC', now())::timestamp(3) AS "dbNow";
```

Notes:

- **Zero `SELECT` before `UPDATE` on the common path.** Under `READ COMMITTED`, PostgreSQL re-evaluates the `WHERE` predicate after acquiring the row lock (EvalPlanQual), so concurrent callers see the committed `heldCovers` and `bookedCovers` of the winner immediately.
- **No `FOR SHARE` on `Outlet`:** Avoiding `FOR SHARE` on `Outlet` eliminates MultiXact lock overhead when 200 diners simultaneously book the same popular venue. Partner pause/stop-sell writes `Outlet.status = 'PAUSED'` **and** marks future `SlotInventory.isStopSell = true` (§7), so any concurrent reservation immediately sees either `o.status <> 'LIVE'` or `s."isStopSell" = true`.
- **Single-row `confirm` / `release` / `party-delta` also use conditional `UPDATE`:**
  - Confirm (`HELD`/`PAYMENT_PENDING`/`PENDING_PARTNER` → `CONFIRMED`):
    ```sql
    UPDATE "SlotInventory" s
    SET "heldCovers"   = s."heldCovers" - $partySize,
        "bookedCovers" = s."bookedCovers" + $partySize,
        "updatedAt"    = timezone('UTC', now())::timestamp(3)
    WHERE s.id = $slotId
      AND s."heldCovers" >= $partySize
    RETURNING s.id, s."heldCovers", s."bookedCovers";
    ```
  - Release hold: `SET "heldCovers" = "heldCovers" - $partySize WHERE id = $slotId AND "heldCovers" >= $partySize`.
  - Cancel confirmed: `SET "bookedCovers" = "bookedCovers" - $partySize WHERE id = $slotId AND "bookedCovers" >= $partySize`.

### 2.2 Global lock ordering (deadlock freedom)

Every transaction in the booking engine acquires locks **strictly in ascending tier order**, and **strictly sorted by `id ASC`** within any tier that touches multiple rows:

| Tier | Table            | When locked                                                                                                                                                                                                                                                         | Sorting                      |
| ---- | ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------- |
| 0    | `IdempotencyKey` | Claimed first in single-txn DB endpoints (`INSERT ... ON CONFLICT`).                                                                                                                                                                                                | `(userId, endpoint, key)` PK |
| 1    | `User`           | `SELECT id FROM "User" WHERE id = $userId FOR UPDATE` — **only** in flows that acquire or move BK-08 quota / per-user offer caps (create hold, reschedule, increase party, late-capture rebook). Release-only flows (sweeper, cancel, partner decline) skip Tier 1. | `id ASC`                     |
| 2    | `SlotInventory`  | All inventory mutations, lazy reclaim, sweeper, partner edits. **Reschedule locks `LEAST(oldId, newId)` then `GREATEST(oldId, newId)`.**                                                                                                                            | `id ASC`                     |
| 3    | `Booking`        | State transitions, modify, cancel, reclaim.                                                                                                                                                                                                                         | `id ASC`                     |
| 4    | `SlotHold`       | Hold extend, consume, release, expire.                                                                                                                                                                                                                              | `bookingId ASC` / `id ASC`   |
| 5    | `Payment`        | Payment status transitions, refund ceiling check.                                                                                                                                                                                                                   | `id ASC`                     |
| 6    | `Refund`         | Refund state updates.                                                                                                                                                                                                                                               | `id ASC`                     |
| 7    | `Offer`          | Global offer budget/cap check (when added in M5).                                                                                                                                                                                                                   | `id ASC`                     |

Partner outlet-wide pause updates `Outlet` (outside Tier 2) first, commits `Outlet.status = 'PAUSED'`, then flips `SlotInventory.isStopSell = true` in batches sorted by `id ASC` (no transaction holds `Outlet` and `SlotInventory` locks in inverse order).

### 2.3 Transaction timeouts, PgBouncer settings, Prisma timeouts, and retry policy

Production uses **PgBouncer in transaction-pooling mode** (`docs/PERF.md`, `docs/DECISIONS.md`):

- **PgBouncer configuration:** `pool_mode = transaction`, `default_pool_size` sized to DB vCPUs (e.g., 20–40 rather than scaling linearly with web pods), `max_client_conn` sized to replica fleet, and Prisma `DATABASE_URL` configured with `pgbouncer=true` (disables server-side prepared statements that break across pooled backends) plus a bounded per-pod `connection_limit` (e.g., `5`).
- **Prisma interactive transaction timeouts:** pass `{ maxWait: 2000, timeout: 5000 }` to every `db.$transaction(async (tx) => ..., { maxWait: 2000, timeout: 5000 })` call so queued waiters fail fast instead of stalling Node workers and holding client connections.
- **Session-safe DB timeouts:** **never** use session-level `SET`. Every booking transaction opens with `SET LOCAL` inside a **single simple-protocol multi-statement query** (updated in M4.2b `packages/booking-engine/src/tx.ts`: 1 round-trip instead of 4; `pg` `createPgSqlPool` also overrides OID `1114` to parse/send naive `TIMESTAMP(3)` strictly as UTC so non-UTC hosts cannot shift `serverNow`; PgBouncer test runs locally via `PGBOUNCER_DATABASE_URL` and is marked `local-only (PgBouncer)` in `docs/TEST_MATRIX.md` because hosted CI does not run a PgBouncer service container):

```sql
BEGIN; SET LOCAL lock_timeout = '2000ms'; SET LOCAL statement_timeout = '3000ms'; SET LOCAL idle_in_transaction_session_timeout = '5000ms';
-- ... atomic SQL only ...
COMMIT;
```

- **Hard rule: Zero external I/O inside any DB transaction.** No payment gateway HTTP calls, no WhatsApp/SMS/email sends, no Redis writes, no object storage calls while holding any row lock. All external side effects go through `OutboxEvent` (§8.5) or two-phase claim-call-finalize (§5.4).
- **Retry policy (application wrapper around the transaction):**
  - Retry **only** transient concurrency SQLSTATEs: `40P01` (`deadlock_detected`), `40001` (`serialization_failure`), `55P03` (`lock_not_available` from `lock_timeout`).
  - Max attempts: **3** (initial + 2 retries).
  - Backoff: exponential with full jitter — attempt 2 waits `random(20..60 ms)`, attempt 3 waits `random(40..120 ms)`.
  - Hard retry wall-clock budget: **600 ms** (preserves headroom under PRD §13's `800 ms` booking write p95).
  - **Never retry:** `23514` (`check_violation` — real invariant error; alert immediately!), `22xxx` (validation error), domain conflicts (`SLOT_FULL`, `HOLD_EXPIRED`, `VERSION_CONFLICT`).
  - Note: `23505` (`unique_violation`) on `IdempotencyKey` triggers the replay read path (§5.3), not a blind retry.

### 2.4 Conflict and error HTTP contract

All responses follow `apps/web/src/lib/api-error.ts` (`{ error: { code, message, ...details } }`) with `Cache-Control: no-store, max-age=0`:

| Condition                                  | HTTP  | `error.code`               | Extra payload / headers                                                    |
| ------------------------------------------ | ----- | -------------------------- | -------------------------------------------------------------------------- |
| Slot at capacity (after lazy reclaim)      | `409` | `SLOT_FULL`                | `alternatives` (nearest times + similar restaurants per `BK-12`)           |
| Slot blocked or `BlockedDate`              | `409` | `SLOT_BLOCKED`             | `alternatives`                                                             |
| Slot `isStopSell` or outlet not `LIVE`     | `409` | `OUTLET_UNAVAILABLE`       | `alternatives`                                                             |
| Past cutoff or outside `bookingWindowDays` | `422` | `OUT_OF_BOOKING_WINDOW`    | `minDate`, `maxDate`                                                       |
| Hold expired / abandoned                   | `409` | `HOLD_EXPIRED`             | `alternatives`                                                             |
| Optimistic version / status mismatch       | `409` | `VERSION_CONFLICT`         | `currentVersion`, `currentStatus`                                          |
| Invalid state-machine transition           | `422` | `INVALID_TRANSITION`       | `fromStatus`, `toStatus`                                                   |
| BK-08 abuse limit or suspension            | `422` | `ABUSE_LIMIT_EXCEEDED`     | `limitKind` (`OVERLAP` \| `MAX_FUTURE` \| `PER_OUTLET_DAY` \| `SUSPENDED`) |
| MNG-02 modify limit or cutoff exceeded     | `422` | `MODIFICATION_NOT_ALLOWED` | `reason` (`CUTOFF_PASSED` \| `MAX_MODIFICATIONS`)                          |
| Same `Idempotency-Key`, different body     | `422` | `IDEMPOTENCY_CONFLICT`     | —                                                                          |
| Same `Idempotency-Key` still `IN_PROGRESS` | `409` | `IDEMPOTENCY_IN_PROGRESS`  | `Retry-After: 1`                                                           |
| Lock timeout / deadlock after 3 attempts   | `503` | `LOCK_CONTENTION`          | `Retry-After: 1`                                                           |

---

## 3. Booking lifecycle and state machine

### 3.1 Single state-machine module

All transitions pass through `packages/booking-engine/src/state-machine.ts`. Direct `Booking.status` mutations outside this module are forbidden by the static ESLint rule `tablr/no-direct-booking-status-update` (a **lint aid** only — dynamic property names, variable indirection, or dynamically built SQL can bypass it) and enforced unconditionally at runtime by PostgreSQL triggers (`Booking_state_machine_guard`, `Booking_require_event_insert` / `Booking_require_event_update`, and `BookingEvent_booking_version_mutation_key`) added in M4.1b (`20261221040000`).

Terminal states per PRD §14.2: `EXPIRED`, `FAILED`, `DECLINED`, `CANCELLED_BY_DINER`, `CANCELLED_BY_RESTAURANT`, `COMPLETED`, `NO_SHOW`. **No transition ever leaves a terminal state.** Disputes create separate adjustment/refund records (`AuditLog` / `Refund`), never status rewrites.

### 3.2 Complete transition matrix (PRD §14.2)

| `fromStatus`      | `toStatus`                | Allowed actors                                                                  | Required guards                                                                                                                                    | `Δheld` / `Δbooked` / `SlotHold`                                                               | `BookingEvent.reasonCode`                                     | `OutboxEvent`                                                                                   |
| ----------------- | ------------------------- | ------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- | ------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| `null`            | `HELD`                    | `DINER`                                                                         | `BK-03`, `BK-08`, `BK-09`, slot open & unblocked, atomic `UPDATE` succeeded                                                                        | `+n` / `0` / create `ACTIVE (CHECKOUT, 8m)`                                                    | `HOLD_CREATED`                                                | — _(removed `booking.hold_created` to cut ~35% outbox write volume; use logs/metrics)_          |
| `HELD`            | `PAYMENT_PENDING`         | `DINER`, `SYSTEM`                                                               | `bookingKind ∈ {INSTANT_DEPOSIT, PREPAID_VOUCHER}` (or `REQUEST` w/ deposit), hold `ACTIVE` & `expiresAt > utc_now`, `version` match               | `0` / `0` / `kind → PAYMENT`, extend `expiresAt` (≤ `maxExpiresAt`)                            | `PAYMENT_INITIATED`                                           | — (order created outside tx)                                                                    |
| `HELD`            | `CONFIRMED`               | `DINER`                                                                         | `bookingKind = INSTANT_FREE`, hold `ACTIVE` & `expiresAt > utc_now`, `version` match, `heldCovers >= n`                                            | `-n` / `+n` / `CONSUMED`                                                                       | `INSTANT_CONFIRMED`                                           | `booking.confirmed`, `partner.booking_new`                                                      |
| `HELD`            | `PENDING_PARTNER`         | `DINER`                                                                         | `bookingKind = REQUEST` (deposit = 0), hold `ACTIVE` & `expiresAt > utc_now`, `version` match                                                      | `0` / `0` / `kind → PARTNER_APPROVAL`, `expiresAt = utc_now + 15m`                             | `REQUEST_SUBMITTED`                                           | `booking.request_pending`, `partner.request_new`                                                |
| `HELD`            | `EXPIRED`                 | `DINER` (abandon), `SYSTEM` (sweeper/lazy), `PARTNER` (optional unpaid preempt) | `ACTIVE` hold; for `SYSTEM`, `expiresAt <= utc_now`; for `DINER`, owns booking                                                                     | `-n` / `0` / `EXPIRED` (or `RELEASED` if abandoned)                                            | `HOLD_EXPIRED` \| `DINER_ABANDONED` \| `PARTNER_SLOT_BLOCKED` | `booking.expired` (only if not abandoned)                                                       |
| `PAYMENT_PENDING` | `CONFIRMED`               | `PAYMENT_WEBHOOK`, `SYSTEM` (reconciler)                                        | `Payment.status = SUCCEEDED`, slot mode `INSTANT`, hold `ACTIVE` & `expiresAt > utc_now`, `isBlocked = false` (stop-sell allowed), `version` match | `-n` / `+n` / `CONSUMED`                                                                       | `PAYMENT_CONFIRMED`                                           | `booking.confirmed`, `partner.booking_new`                                                      |
| `PAYMENT_PENDING` | `PENDING_PARTNER`         | `PAYMENT_WEBHOOK`, `SYSTEM` (reconciler)                                        | `Payment.status = SUCCEEDED`, `bookingKind = REQUEST`, hold `ACTIVE`, `version` match                                                              | `0` / `0` / `kind → PARTNER_APPROVAL`, `expiresAt = utc_now + 15m`, `maxExpiresAt = expiresAt` | `PAYMENT_CONFIRMED_AWAITING_PARTNER`                          | `booking.request_pending`, `partner.request_new`                                                |
| `PAYMENT_PENDING` | `FAILED`                  | `PAYMENT_WEBHOOK`, `DINER` (abort after gateway fail), `SYSTEM` (reconciler)    | Definitive gateway failure (never on transient pending!), hold `ACTIVE`, `version` match                                                           | `-n` / `0` / `RELEASED`                                                                        | `PAYMENT_FAILED`                                              | `booking.payment_failed`                                                                        |
| `PAYMENT_PENDING` | `EXPIRED`                 | `SYSTEM` (sweeper/lazy)                                                         | Hold `ACTIVE` & `expiresAt <= utc_now`, no `SUCCEEDED` payment recorded                                                                            | `-n` / `0` / `EXPIRED`                                                                         | `PAYMENT_HOLD_EXPIRED`                                        | `booking.expired`                                                                               |
| `PENDING_PARTNER` | `CONFIRMED`               | `PARTNER`, `ADMIN`                                                              | Hold `ACTIVE` & `expiresAt > utc_now`, outlet role RBAC, `version` match                                                                           | `-n` / `+n` / `CONSUMED`                                                                       | `PARTNER_ACCEPTED` \| `ADMIN_FORCE_CONFIRMED`                 | `booking.confirmed`, `partner.booking_updated`                                                  |
| `PENDING_PARTNER` | `DECLINED`                | `PARTNER`, `ADMIN`                                                              | Hold `ACTIVE`, reason code provided, RBAC, `version` match                                                                                         | `-n` / `0` / `RELEASED`                                                                        | `PARTNER_DECLINED` \| `SLOT_BLOCKED`                          | `booking.declined`, (`payment.refund_requested` if paid)                                        |
| `PENDING_PARTNER` | `CANCELLED_BY_DINER`      | `DINER`, `ADMIN`                                                                | **Deviation from PRD §14.2** (logged in `docs/DECISIONS.md`): diner withdraws pending request; owner or admin, hold `ACTIVE`, `version` match      | `-n` / `0` / `RELEASED`                                                                        | `DINER_WITHDREW_REQUEST`                                      | `booking.cancelled`, `partner.request_withdrawn`, (`payment.refund_requested` 100% if paid)     |
| `PENDING_PARTNER` | `EXPIRED`                 | `SYSTEM` (sweeper/lazy)                                                         | Hold `ACTIVE` & `expiresAt <= utc_now` (15 min elapsed)                                                                                            | `-n` / `0` / `EXPIRED`                                                                         | `PARTNER_TIMEOUT`                                             | `booking.expired`, `partner.request_expired`, (`payment.refund_requested` if paid)              |
| `CONFIRMED`       | `CONFIRMED` _(modify)_    | `DINER`, `ADMIN`                                                                | `MNG-02`: `modificationCount < 2`, `utc_now <= slotTime - 2h`, `BK-08` (self-excluded), new slot capacity acquired first, `version` match          | `-n_old` on old, `+n_new` on new (same slot: `+(n_new - n_old)`) / `SlotHold` none             | `BOOKING_MODIFIED` (`eventType = 'MODIFIED'`)                 | `booking.modified`, `partner.booking_modified`                                                  |
| `CONFIRMED`       | `CANCELLED_BY_DINER`      | `DINER`, `ADMIN`                                                                | Owner or admin, `utc_now < slotTime`, `version` match                                                                                              | `0` / `-n` / none                                                                              | `DINER_CANCELLED`                                             | `booking.cancelled`, `partner.booking_cancelled`, (`payment.refund_requested` per §11.2)        |
| `CONFIRMED`       | `CANCELLED_BY_RESTAURANT` | `PARTNER`, `ADMIN`                                                              | Outlet RBAC, reason code, `version` match                                                                                                          | `0` / `-n` / none                                                                              | `PARTNER_CANCELLED` \| `ADMIN_CANCELLED`                      | `booking.cancelled_by_restaurant`, `partner.strike_recorded`, (`payment.refund_requested` 100%) |
| `CONFIRMED`       | `CHECKED_IN`              | `PARTNER`, `ADMIN`                                                              | QR token hash match or host lookup, `version` match                                                                                                | `0` / `0` / none                                                                               | `GUEST_CHECKED_IN` \| `QR_CHECKED_IN`                         | `booking.checked_in`                                                                            |
| `CONFIRMED`       | `NO_SHOW`                 | `PARTNER`, `SYSTEM` (cutoff job)                                                | `utc_now >= slotTime + 30m` (configurable grace), not checked in, `version` match                                                                  | `0` / `0` / none _(covers lost)_                                                               | `GUEST_NO_SHOW`                                               | `booking.no_show`, `diner.reliability_recompute`                                                |
| `CHECKED_IN`      | `SEATED`                  | `PARTNER`, `ADMIN`                                                              | Outlet RBAC, `version` match                                                                                                                       | `0` / `0` / none                                                                               | `GUEST_SEATED`                                                | `booking.seated`                                                                                |
| `CHECKED_IN`      | `CANCELLED_BY_RESTAURANT` | `PARTNER`, `ADMIN`                                                              | Could not seat after arrival (Table Promise §11.3!), reason code, `version` match                                                                  | `0` / `-n` / none                                                                              | `TABLE_PROMISE_UNSEATED`                                      | `booking.table_promise_triggered`, `partner.strike_recorded`, (`payment.refund_requested` 100%) |
| `SEATED`          | `COMPLETED`               | `PARTNER`, `ADMIN`, `SYSTEM` (auto-close after turn+buffer)                     | Outlet RBAC or auto-close, `version` match                                                                                                         | `0` / `0` / none                                                                               | `VISIT_COMPLETED`                                             | `booking.completed`, `review.prompt_scheduled` (+2h), `loyalty.points_hook`                     |

### 3.3 Optimistic concurrency and rejection mechanics

Every transition executes inside the locked transaction:

```sql
UPDATE "Booking"
SET "status"    = $toStatus::"BookingStatus",
    "version"   = "version" + 1,
    "updatedAt" = timezone('UTC', now())::timestamp(3)
    -- plus status-specific timestamp column (e.g. confirmedAt, cancelledAt)
WHERE "id"      = $bookingId
  AND "status"  = $expectedFromStatus::"BookingStatus"
  AND "version" = $expectedVersion
RETURNING "id", "status", "version";
```

1. **Before hitting the DB**, the pure state-machine function `assertTransition(from, to, actorRole, context)` checks the static adjacency map and actor permissions. Invalid edge → throws `InvalidTransitionError` → HTTP `422 INVALID_TRANSITION` (zero DB writes, zero events).
2. **At the DB write**, `WHERE status = $from AND version = $expectedVersion` prevents lost updates even if a stale client/partner tab sends an outdated action. `rowCount === 0` triggers a fresh read returning HTTP `409 VERSION_CONFLICT` with `{ currentStatus, currentVersion }`.
3. **Every accepted transition** writes one immutable `BookingEvent` row in the exact same transaction with `fromStatus`, `toStatus`, `eventType`, `actorId`, `actorRole`, `bookingVersion` (the _new_ version), `reasonCode`, `source`, `correlationId`, and PII-free `metadata`. Because of `BookingEvent_append_only`, events can never be edited or deleted.

---

## 4. Hold-to-confirm flows (all four modes)

**Shared Step 1 — Create Hold (`POST /v1/bookings/holds`, requires `Idempotency-Key` + auth):**

- **Authentication before hold (deviation from `ACC-03`, logged in `docs/DECISIONS.md`):** the diner must log in **before** the hold is created so OTP verification time never consumes the 8-minute hold window. `ACC-03` ("login only at confirmation") applies to browsing, search, and restaurant pages, not to locking inventory.
- Hold duration: **8 minutes** (`expiresAt = dbNow + interval '8 minutes'`, `maxExpiresAt = dbNow + interval '20 minutes'`).
- Determines `bookingKind` from live `SlotInventory.mode`, `Outlet.depositPaisePerGuest` (plus diner reliability mandatory-deposit rule per §11.2), and optional selected `Offer` (`PREPAID_VOUCHER`). Snapshots `depositPaise`, `prepaidAmountPaise`, `freeCancelHours`, and `cancellationPolicySnapshot` onto `Booking` immediately so mid-checkout edits never surprise the diner.
- Returns `{ bookingId, bookingCode, status: 'HELD', bookingKind, holdExpiresAt, serverNow, amountDuePaise, policySnapshot }`.

### 4.1 Instant free booking (`INSTANT_FREE`)

1. `POST /v1/bookings/holds` → `HELD` (`SlotHold ACTIVE`, 8 min).
2. Diner reviews terms & clicks Confirm → `POST /v1/bookings` (`{ bookingId, version, specialRequests, tags }`, `Idempotency-Key`).
3. Single tx: lock `SlotInventory → Booking → SlotHold`; verify `status = 'HELD'`, `version`, `hold.status = 'ACTIVE'`, `hold.expiresAt > dbNow`; set `SlotHold.status = 'CONSUMED'`, `heldCovers -= n`, `bookedCovers += n`, `Booking.status = 'CONFIRMED'`, `version += 1`, generate `qrTokenHash`; insert `BookingEvent` + `OutboxEvent` (`booking.confirmed`, target delivery `< 5 s` per BK-06).

### 4.2 Instant with deposit (`INSTANT_DEPOSIT`)

1. `POST /v1/bookings/holds` → `HELD` (8 min, `depositPaise = depositPaisePerGuest * partySize`).
2. Diner clicks Pay → `POST /v1/payments/orders` (`Idempotency-Key`):
   - **Tx 1 (short):** lock `SlotInventory → Booking → SlotHold → Payment`; verify hold is `ACTIVE` and `expiresAt > dbNow`; transition `HELD → PAYMENT_PENDING`; **extend hold** (see §4.5); create `Payment` (`CREATED`, `idempotencyKey = pay:${bookingId}:${attempt}`); claim `IdempotencyKey` (`IN_PROGRESS`, 30s lease). Commit!
   - **External gateway call (NO DB lock held):** create gateway order with deterministic idempotency key `payment.id`.
   - **Tx 2 (short):** update `Payment` (`PENDING`, `gatewayOrderId`), complete `IdempotencyKey` (`COMPLETED`). Return gateway checkout payload + updated `{ holdExpiresAt, maxExpiresAt, serverNow }`.
3. Diner completes UPI / Card / 3DS.
4. Gateway webhook `payment.captured` (or reconciler) runs inside one short tx: lock `SlotInventory → Booking → SlotHold → Payment`; mark `Payment.status = 'SUCCEEDED'`; if hold is still `ACTIVE` and `expiresAt > dbNow`, transition `PAYMENT_PENDING → CONFIRMED`, `SlotHold → CONSUMED`, `held -= n`, `booked += n`, emit `BookingEvent` + `OutboxEvent`.
5. On definitive `payment.failed`: mark `Payment.status = 'FAILED'`, transition `PAYMENT_PENDING → FAILED`, `SlotHold → RELEASED`, `held -= n` (slot immediately released per BK-04!).

### 4.3 Request-based booking (`REQUEST`)

- **Without deposit:**
  1. `POST /v1/bookings/holds` → `HELD` (8 min).
  2. Diner submits request → `POST /v1/bookings`: transitions `HELD → PENDING_PARTNER`, sets `SlotHold.kind = 'PARTNER_APPROVAL'`, `expiresAt = dbNow + interval '15 minutes'`, `maxExpiresAt = expiresAt` (`SlotHold.expiresAt` is the sole deadline source of truth; `Booking.partnerDeadlineAt` was dropped in M4.1b), enqueues WhatsApp + dashboard alert to partner (`partner.request_new`).
  3. Partner accepts (`PATCH /v1/partner/bookings/{id}/status`, `action = 'ACCEPT'`) → `PENDING_PARTNER → CONFIRMED`, `SlotHold → CONSUMED`, `held -= n`, `booked += n`.
  4. Partner declines (`action = 'DECLINE'`, reason code) → `PENDING_PARTNER → DECLINED`, `SlotHold → RELEASED`, `held -= n`.
  5. No partner action within 15 min → sweeper/lazy-reclaim transitions `PENDING_PARTNER → EXPIRED` (`reasonCode = 'PARTNER_TIMEOUT'`), `held -= n`, notifies diner & partner.
- **With deposit (`REQUEST` + `depositPaise > 0`):**
  - Follows §4.2 to `PAYMENT_PENDING`; on `payment.captured`, transitions `PAYMENT_PENDING → PENDING_PARTNER` (15-min SLA starts when payment settles!). Uses **capture-then-auto-refund** because Indian UPI collect does not reliably support 15-min auth-then-capture across all PSPs (flagged in §12). If partner declines or times out, transaction atomically enqueues a **100% auto-refund** via `OutboxEvent`.

### 4.4 Pre-paid deal (`PREPAID_VOUCHER`)

1. `POST /v1/bookings/holds` snapshots `offerId`, `offer.terms`, and `prepaidAmountPaise` (validated against `Offer.active`, validity window, party-size bounds). Rejects if offer expired or ineligible.
2. Payment flow matches §4.2 (`HELD → PAYMENT_PENDING`).
3. On `payment.captured`:
   - If `SlotInventory.mode = 'INSTANT'` → `CONFIRMED`.
   - If `SlotInventory.mode = 'REQUEST'` → `PENDING_PARTNER` (15-min SLA; 100% auto-refund if declined/expired).
4. Settlement (`T+2` post-redemption per `PAY-09`) is gated on verified `OfferRedemption` (`CHK-01` QR check-in or bill payment).

### 4.5 Hold extension when payment starts (UPI collect / 3DS)

| Parameter                     | Value                                                           | Rule                                                                                                                                                                          |
| ----------------------------- | --------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Initial checkout hold         | **8 minutes** (`480s`)                                          | `expiresAt = holdCreatedAt + 8 min`                                                                                                                                           |
| Extension on payment start    | `GREATEST(expiresAt, dbNow + 10 min)` clamped to `maxExpiresAt` | Grants UPI collect / 3DS time without resetting past the hard cap                                                                                                             |
| Hard ceiling (`maxExpiresAt`) | **`holdCreatedAt + 20 minutes`**                                | Never extended beyond 20 min total (prevents hoarding via repeated payment starts!)                                                                                           |
| Max extensions                | `extensionCount <= 3`                                           | Initial transition `HELD → PAYMENT_PENDING` (+1), plus up to 2 optional **+2 min** grace extensions if gateway poll explicitly reports `PENDING` while still `< maxExpiresAt` |

```sql
UPDATE "SlotHold" h
SET "kind"           = 'PAYMENT',
    "extensionCount" = h."extensionCount" + 1,
    "expiresAt"      = LEAST(GREATEST(h."expiresAt", timezone('UTC', now())::timestamp(3) + interval '10 minutes'), h."maxExpiresAt"),
    "updatedAt"      = timezone('UTC', now())::timestamp(3)
WHERE h."bookingId" = $bookingId
  AND h."status" = 'ACTIVE'
  AND h."expiresAt" > timezone('UTC', now())::timestamp(3)
  AND h."extensionCount" < 3
RETURNING h."expiresAt", h."maxExpiresAt", timezone('UTC', now())::timestamp(3) AS "dbNow";
```

### 4.6 Late payment capture (payment succeeds after hold expired)

`EXPIRED` is terminal (PRD §14.2) and is **never** mutated back to `CONFIRMED`. When webhook/reconciliation receives `SUCCEEDED` for a `Payment` whose `Booking.status = 'EXPIRED'` (or `'FAILED'`):

1. Lock `User` → `SlotInventory` → `Booking (original)` → `SlotHold` → `Payment`.
2. Mark `Payment.status = 'SUCCEEDED'` and `capturedAt = dbNow` (idempotent guard: if already `SUCCEEDED` and linked/refunded, stop).
3. Attempt **atomic rebook** into a **new** `Booking` row (`parentBookingId = original.id`, `bookingKind = original.bookingKind`, fresh `bookingCode`, `status = 'CONFIRMED'` or `'PENDING_PARTNER'`):
   - Run the conditional `UPDATE "SlotInventory"` (with lazy reclaim if needed!) directly adding `+partySize` to `bookedCovers` (for `INSTANT`) or `heldCovers` (for `REQUEST`).
   - **Preconditions:** slot is open, `isBlocked = false`, `Outlet.status = 'LIVE'`, `dbNow <= startsAt - bookingCutoffMinutes`, and user passes BK-08 (excluding the expired booking itself).
4. **If rebook succeeds:** set `Payment.rebookedBookingId = newBooking.id`; write `BookingEvent` on new booking (`reasonCode = 'LATE_CAPTURE_REBOOK'`) and a `NOTE` event on the original `EXPIRED` booking (`fromStatus = 'EXPIRED'`, `toStatus = 'EXPIRED'`, `eventType = 'NOTE'`, `reasonCode = 'LATE_CAPTURE_REBOOKED'`); enqueue `booking.confirmed` telling diner: _"Your payment arrived just after your hold closed, and we secured your table! New booking ID: {newBookingCode}."_
5. **If rebook fails (slot gone / blocked / past cutoff):**
   - Insert `Refund` (`amountPaise = payment.amountPaise`, `status = 'PENDING'`, `reasonCode = 'LATE_CAPTURE_SLOT_UNAVAILABLE'`, `idempotencyKey = 'refund:late-capture:' || payment.id`).
   - Write `BookingEvent` (`fromStatus = 'EXPIRED'`, `toStatus = 'EXPIRED'`, `eventType = 'NOTE'`, `reasonCode = 'LATE_CAPTURE_AUTO_REFUND'`), insert `AuditLog` (`action = 'LATE_CAPTURE_AUTO_REFUND'`), and enqueue `OutboxEvent` (`payment.refund_dispatch` + `booking.late_capture_refunded`).
   - **Diner message (plain INR words, PRD §18 / PAY-07):** _"Your payment of ₹{amount} was received after your 8-minute hold expired and this table is no longer available. Your booking was not confirmed, and we have started a full refund of ₹{amount} to your original payment method (typically 1–3 working days for UPI, 5–7 working days for cards)."_ Includes CTA to pick the nearest alternative slots (BK-12).

---

## 5. Idempotency

### 5.1 Key scope and schema fix

Current `IdempotencyKey` has `PRIMARY KEY ("key")` — a cross-user, cross-endpoint collision bug. Replace with composite PK `("userId", "endpoint", "key")` using a lock-safe migration order (defaults on every new `NOT NULL` column, `NOT VALID` followed by `VALIDATE CONSTRAINT` for new `CHECK` constraints, and explicit PK swap):

```sql
-- New migration (do not edit 20261220220000_integrity_inventory).
-- Step 1: Add columns with defaults so existing rows remain valid immediately.
ALTER TABLE "IdempotencyKey"
  ADD COLUMN "endpoint"       TEXT NOT NULL DEFAULT 'legacy',
  ADD COLUMN "status"         TEXT NOT NULL DEFAULT 'COMPLETED',
  ADD COLUMN "statusCode"     INTEGER,
  ADD COLUMN "resourceId"     TEXT,
  ADD COLUMN "leaseExpiresAt" TIMESTAMP(3),
  ADD COLUMN "updatedAt"      TIMESTAMP(3) NOT NULL DEFAULT (timezone('UTC', now())::timestamp(3));

-- Step 2: Add new CHECK constraint NOT VALID, then VALIDATE.
-- IMPORTANT (M4.1b correction): running NOT VALID and VALIDATE CONSTRAINT inside
-- the SAME migration transaction yields NO lock-time benefit because PostgreSQL
-- holds locks until COMMIT. Acceptable pre-launch; after launch, split NOT VALID
-- and VALIDATE into separate migrations and build indexes CONCURRENTLY outside a tx.
ALTER TABLE "IdempotencyKey"
  ADD CONSTRAINT "IdempotencyKey_status_check"
    CHECK ("status" IN ('IN_PROGRESS', 'COMPLETED', 'FAILED_RETRYABLE')) NOT VALID;
ALTER TABLE "IdempotencyKey"
  VALIDATE CONSTRAINT "IdempotencyKey_status_check";

-- Step 3: Swap PK from (key) to (userId, endpoint, key).
-- In production with large live tables, build a UNIQUE INDEX CONCURRENTLY first
-- outside a transaction and promote with ADD CONSTRAINT ... PRIMARY KEY USING INDEX.
ALTER TABLE "IdempotencyKey" DROP CONSTRAINT "IdempotencyKey_pkey";
ALTER TABLE "IdempotencyKey"
  ADD CONSTRAINT "IdempotencyKey_pkey" PRIMARY KEY ("userId", "endpoint", "key");
```

Note on migration order across all M4.1 schema changes:

1. Standalone enum migration (`ALTER TYPE "PaymentStatus" ADD VALUE IF NOT EXISTS 'PARTIALLY_REFUNDED';`) runs first so subsequent migrations can reference the new value safely.
2. Every new `NOT NULL` column receives a `DEFAULT` (or an explicit backfill `UPDATE` before `SET NOT NULL`).
3. New `CHECK` constraints on existing tables use `ADD CONSTRAINT ... CHECK (...) NOT VALID` followed by `VALIDATE CONSTRAINT ...` (acceptable together pre-launch; **must be split into separate migrations after launch**, because running both inside one migration transaction gives zero lock-time benefit — see `docs/DECISIONS.md`).
4. FK changes (`BookingEvent`, `Payment` → `ON DELETE RESTRICT`) drop and re-add using `NOT VALID` followed by `VALIDATE CONSTRAINT` (same post-launch split rule applies).
5. `IdempotencyKey` PK swap runs in the steps above (table is empty/tiny in dev/staging; use `CREATE UNIQUE INDEX CONCURRENTLY` outside a transaction when swapping on a populated production table).

- `endpoint` is a normalized route template (e.g. `POST:/v1/bookings/holds`, `POST:/v1/bookings`, `POST:/v1/bookings/:id/modify`, `POST:/v1/bookings/:id/cancel`, `POST:/v1/payments/orders`), never raw IDs or query noise. For `:id` routes, the resolved target `bookingId` is included in the canonical `requestHash` so reusing the same key against a different booking ID returns `422 IDEMPOTENCY_CONFLICT`.
- Unauthenticated webhook routes use `PaymentWebhookEvent` keyed by `(gateway, gatewayEventId)` (§8.2), not `IdempotencyKey`.
- `Idempotency-Key` header validation (Zod): required on all mutating endpoints, printable ASCII, length `16..128` (UUIDv4 or client-generated opaque key).

### 5.2 Request canonicalization and hashing

```text
requestHash = SHA-256(canonicalJson({
  method,
  normalizedPath,   // includes :id concrete value
  body: sortKeysDeep(parsedValidatedBody),
  ifMatchVersion: header('If-Match') ?? null
}))
```

Volatile headers (`User-Agent`, `X-Request-Id`, `Cookie`, `Date`, `Traceparent`) are excluded from the hash.

### 5.3 Storage, replay, mismatch, and concurrent identical requests

Two execution patterns depending on whether the endpoint makes an external network call:

**Pattern A — DB-only endpoints (`holds`, `bookings`, `modify`, `cancel`, partner status):**

- **Single transaction:**
  1. `INSERT INTO "IdempotencyKey" ("userId", "endpoint", "key", "requestHash", "status", "expiresAt") VALUES (..., 'IN_PROGRESS', dbNow + interval '24 hours') ON CONFLICT DO NOTHING RETURNING "key"`.
  2. If inserted → run domain mutation → `UPDATE "IdempotencyKey" SET "status" = 'COMPLETED', "statusCode" = $code, "response" = $body, "resourceId" = $id, "updatedAt" = dbNow` → `COMMIT`.
     - If txn crashes or throws non-domain error → Postgres rolls back `IdempotencyKey` + mutation atomically (zero stuck `IN_PROGRESS` keys!).
     - **Persistence rule (amended):** persist **only `2xx` results** and **deterministic failures** (`422` validation errors, `422 ABUSE_LIMIT_EXCEEDED`, `422 IDEMPOTENCY_CONFLICT`, `422 INVALID_TRANSITION`, `422 MODIFICATION_NOT_ALLOWED`). **Never persist** capacity-dependent or transient outcomes (`SLOT_FULL`, `SLOT_BLOCKED`, `OUTLET_UNAVAILABLE`, `LOCK_CONTENTION`); roll back those transactions so a retry with the same `Idempotency-Key` re-evaluates live capacity and state cleanly.
  3. If `ON CONFLICT DO NOTHING` returned `0` rows:
     - **PostgreSQL blocks** the second concurrent insert until the first txn commits or rolls back (bounded by `lock_timeout = 2000ms`), preventing duplicate mutations cleanly!
     - Re-read the committed row (`SELECT "requestHash", "status", "statusCode", "response" FROM "IdempotencyKey" WHERE ("userId", "endpoint", "key") = (...)`):
       - If `requestHash !== incomingHash` → return **`422 IDEMPOTENCY_CONFLICT`**.
       - If `status === 'COMPLETED'` → return stored `statusCode` + `response` with header **`Idempotent-Replay: true`**.
       - If row not found (first txn rolled back due to crash/503) → retry the claim (within retry budget).

**Pattern B — External-gateway endpoint (`POST /v1/payments/orders`):**

1. **Tx 1 (short):** Claim `IdempotencyKey` with `status = 'IN_PROGRESS'`, `leaseExpiresAt = dbNow + interval '30 seconds'`, transition `HELD → PAYMENT_PENDING`, create `Payment` (`CREATED`, deterministic `idempotencyKey = 'pay:' || bookingId || ':' || attempt`), commit!
   - Concurrent duplicate arrives while `status = 'IN_PROGRESS'` and `leaseExpiresAt > dbNow` → checks `requestHash` (422 if mismatch), else returns **`409 IDEMPOTENCY_IN_PROGRESS`** with `Retry-After: 1`.
   - If the original worker crashed and `leaseExpiresAt <= dbNow` → a retry takes over the lease atomically (`WHERE status = 'IN_PROGRESS' AND leaseExpiresAt <= dbNow`) and calls the gateway with the **exact same `payment.id` idempotency key** so the gateway deduplicates!
2. **External call (no DB lock):** Create order at gateway using gateway idempotency key = `payment.id`.
3. **Tx 2 (short):** Store `gatewayOrderId`, move `Payment.status → 'PENDING'`, mark `IdempotencyKey` `'COMPLETED'`.
   - Note on gateway errors: because PRD §14.2 forbids `PAYMENT_PENDING → HELD`, a **transient** gateway timeout keeps `Booking = PAYMENT_PENDING` and `Payment = CREATED` so retries reuse the same `payment.id` until `holdExpiresAt` passes; a **definitive** gateway rejection transitions `Payment → FAILED` and `PAYMENT_PENDING → FAILED` (releasing the hold immediately per BK-04).

### 5.4 Expiry and cleanup

- `IdempotencyKey.expiresAt`: **24 hours** from creation for diner API keys (cleaned daily in batches of 5,000, matching `pruneExpiredSlotInventory`).
- `Booking(userId, idempotencyKey)` stays **permanently** on `Booking` so even after 24h a stale retry against booking creation cannot duplicate the booking row.
- `Payment.idempotencyKey` and `Refund.idempotencyKey` stay **permanently** (minimum 8 years financial retention per PRD §13).

### 5.5 Interaction with holds and payments

- Client generates a **distinct** `Idempotency-Key` per user intent: one for `POST /holds`, one for `POST /bookings`, one for `POST /payments/orders`.
- Retrying `POST /holds` with the same key after a timeout returns the **exact existing hold** (with its original `holdExpiresAt`, never grabbing a second hold or double-counting `heldCovers`).
- Double-clicking Pay sends the same `Idempotency-Key` to `POST /payments/orders` → replays the same `gatewayOrderId` (never creates two gateway orders or two charges!). Even if the client erroneously generates a _new_ key while `Booking.status = 'PAYMENT_PENDING'` with an open `Payment`, the server checks `Payment` for an active `CREATED`/`PENDING` order on that `bookingId` (`UNIQUE` partial index: `ON "Payment"("bookingId") WHERE "status" IN ('CREATED', 'PENDING')`) and returns that existing order!

---

## 6. Modify and cancel

### 6.1 Modify booking (`POST /v1/bookings/{id}/modify`, `Idempotency-Key`, `MNG-02`)

Guards (inside transaction after locks): `status = 'CONFIRMED'`, `version = expectedVersion`, `modificationCount < 2`, `dbNow <= oldBooking.slotTime - interval '2 hours'` (configurable), `newPartySize BETWEEN 1 AND LEAST(20, outlet.maxPartySize)`, `BK-08` re-evaluated for `newSlot` **excluding `booking.id`**.

All cases lock **Tier 1 (`User`) → Tier 2 (`SlotInventory` sorted `id ASC`) → Tier 3 (`Booking`)**:

1. **Same slot, increasing party size (`Δ = newParty - oldParty > 0`):**
   - Single conditional `UPDATE "SlotInventory"`: `SET "bookedCovers" = "bookedCovers" + Δ WHERE id = $slotId AND "heldCovers" + "bookedCovers" + Δ <= LEAST("onlineCap", "totalCovers" + "overbookingTolerance") AND NOT "isBlocked" AND NOT "isStopSell"`.
   - If 0 rows → try lazy reclaim of expired holds on `$slotId` (§1.4 Path A) → retry conditional `UPDATE`. Still 0 rows → `409 SLOT_FULL` (original booking untouched!).
2. **Same slot, decreasing party size (`Δ = oldParty - newParty > 0`):**
   - `UPDATE "SlotInventory" SET "bookedCovers" = "bookedCovers" - Δ WHERE id = $slotId AND "bookedCovers" >= Δ`. Always succeeds under valid invariants.
3. **Different slot (reschedule — acquire new BEFORE releasing old, atomically):**
   - Lock both rows first in strict `id ASC` order (`SELECT id FROM "SlotInventory" WHERE id IN ($oldInventoryId, $newInventoryId) ORDER BY id ASC FOR UPDATE`) to prevent AB/BA deadlock even when `newInventoryId < oldInventoryId`.
   - **Step A (acquire new):** conditional `UPDATE "SlotInventory"` on `newInventoryId` (`bookedCovers += newPartySize`, running lazy reclaim on `newInventoryId` if needed — lock is already held!). If this fails → **roll back immediately** so old booking keeps its slot untouched, and return `409 SLOT_FULL` / `SLOT_BLOCKED` (run any reclaim/alternatives lookup after rollback in a separate short tx/read).
   - **Step B (release old):** `UPDATE "SlotInventory"` on `oldInventoryId` (`bookedCovers -= oldPartySize WHERE bookedCovers >= oldPartySize`).
   - **Step C (update booking):** update `inventoryId = newInventoryId`, `slotTime = newSlot.startsAt`, `partySize = newPartySize`, `modificationCount += 1`, `version += 1`; write `BookingEvent` (`fromStatus = 'CONFIRMED'`, `toStatus = 'CONFIRMED'`, `eventType = 'MODIFIED'`, `metadata = { oldInventoryId, newInventoryId, oldPartySize, newPartySize }`); enqueue `OutboxEvent` (`booking.modified`, `partner.booking_modified`).
   - **Deposits / pre-paid deals / REQUEST-mode on modify:** For the MVP, reject:
     - any modification that alters `depositPaise` or `prepaidAmountPaise` with `422 MODIFY_REQUIRES_CANCEL_AND_REBOOK`, and
     - any modification **into a `REQUEST`-mode slot** with `422 MODIFY_INTO_REQUEST_NOT_SUPPORTED` (diner must cancel and rebook).

### 6.2 Cancel booking (`POST /v1/bookings/{id}/cancel`, `Idempotency-Key`, `MNG-03` / `MNG-04`)

Locks: **Tier 2 (`SlotInventory`) → Tier 3 (`Booking`) → Tier 5 (`Payment`, if any)**. _(No `User` lock needed — only releases capacity!)_

| Scenario                                                                           | State transition                       | `bookedCovers`                                                                                    | Refund calculation (integer paise, PRD §11.2)                                                                            |
| ---------------------------------------------------------------------------------- | -------------------------------------- | ------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| Free booking, `>= 2h` before slot                                                  | `CONFIRMED → CANCELLED_BY_DINER`       | `-partySize`                                                                                      | `0`                                                                                                                      |
| Free booking, `< 2h` before slot (late cancel)                                     | `CONFIRMED → CANCELLED_BY_DINER`       | `-partySize` _(table freed for walk-ins; online cutoff still blocks last-minute rebooking — §12)_ | `0`; flagged for diner reliability analytics                                                                             |
| Deposit booking, `>= freeCancelHours` (default `24h`, partner `2–48h`) before slot | `CONFIRMED → CANCELLED_BY_DINER`       | `-partySize`                                                                                      | **100%**: `paidPaise`                                                                                                    |
| Deposit booking, `< freeCancelHours` before slot (penalty window)                  | `CONFIRMED → CANCELLED_BY_DINER`       | `-partySize`                                                                                      | **50%**: `Math.ceil(paidPaise / 2)` (consumer-friendly; `retainedPaise = paidPaise - refundPaise`)                       |
| Deposit booking, no-show                                                           | `CONFIRMED → NO_SHOW`                  | `0` _(lost)_                                                                                      | **0%** (partner receives deposit net of gateway fees)                                                                    |
| Restaurant cancels (`CONFIRMED`)                                                   | `CONFIRMED → CANCELLED_BY_RESTAURANT`  | `-partySize`                                                                                      | **100%**: `paidPaise` + `PartnerStrike`                                                                                  |
| Restaurant cannot seat arrived guest (`CHECKED_IN`)                                | `CHECKED_IN → CANCELLED_BY_RESTAURANT` | `-partySize`                                                                                      | **100%**: `paidPaise` + Table Promise credit (`₹500` default via `tablePromiseCreditPaise`, PRD §11.3) + `PartnerStrike` |

Pre-paid vouchers follow the same deposit refund rules above pending final Legal/Finance sign-off (§12).

### 6.3 Modify racing cancel

Suppose Diner clicks **Modify** in Tab 1 (`version = 2`) and **Cancel** in Tab 2 (`version = 2`) at the exact same millisecond:

- Both acquire `SlotInventory` lock (if reschedule involves `[old, new]`, Modify locks sorted `[min, max]`; Cancel locks `old` — both enter `old` deterministically, **no deadlock**).
- Both then acquire `Booking` lock.
- Whichever acquires the lock first sees `status = 'CONFIRMED' AND version = 2`, commits its inventory delta and bumps `version = 3` (and if Cancel won, sets `status = 'CANCELLED_BY_DINER'`).
- The loser executes `UPDATE "Booking" ... WHERE status = 'CONFIRMED' AND version = 2` → `0` rows! It rolls back its inventory delta (Cancel waited on `old`, so if Modify acquired `new` first, Modify's rollback cleanly releases `new` too), and returns `409 VERSION_CONFLICT` with the winner's current status (`CANCELLED_BY_DINER` or `CONFIRMED v3`).
- Zero double-decrement, zero lost modification, zero zombie confirmation!

---

## 7. Partner actions during diner checkout

Every partner inventory mutation locks `SlotInventory` rows in `id ASC` order (and runs lazy reclaim of expired holds before evaluating capacity checks).

| Partner action                                                      | `NEW HOLD`                                                         | `HELD` (unpaid)                                                                                                                                                                                                        | `PAYMENT_PENDING` (payment in flight)                                                                                                                                                          | `PENDING_PARTNER`                                                                                                                                | `CONFIRMED` / `CHECKED_IN`                                                                                                                                                                                             |
| ------------------------------------------------------------------- | ------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Block slot (`isBlocked = true`)** or add `BlockedDate`            | Rejected: `409 SLOT_BLOCKED` + alternatives                        | Allow `isBlocked` immediately; `HELD → EXPIRED` (`PARTNER_SLOT_BLOCKED`), `held -= n`, diner told _"This slot was just closed by the restaurant — pick another time."_                                                 | **Do NOT preempt.** Let payment finish. On `SUCCEEDED`, rebook check sees `isBlocked = true` → **100% auto-refund** + clear message (§4.6). On `FAILED`/expiry → release normally.             | Partner must explicitly **decline** (`PENDING_PARTNER → DECLINED`, `SLOT_BLOCKED`, auto-refund if paid). UI warns partner of N pending requests. | Untouched unless partner executes explicit `CANCELLED_BY_RESTAURANT` (100% refund + strike + Table Promise if checked in).                                                                                             |
| **Reduce `totalCovers` below `bookedCovers`**                       | Rejected (`409`)                                                   | N/A                                                                                                                                                                                                                    | N/A                                                                                                                                                                                            | N/A                                                                                                                                              | **`CHECK` constraint + hard guard reject** with `409 CAPACITY_BELOW_BOOKED` `{ bookedCovers, minAllowedTotalCovers }`. Partner must set `isStopSell = true` or explicitly cancel bookings (`CANCELLED_BY_RESTAURANT`). |
| **Reduce `totalCovers` between `booked` and `booked + activeHeld`** | Rejected (`409 SLOT_FULL`)                                         | Reclaim expired holds first. If still overflowing: return `409 CAPACITY_BELOW_HELD` offering one-click `isStopSell = true` (drain) or `preemptUnpaidHolds = true` (expires `HELD` only, **never** `PAYMENT_PENDING`!). | Protected — wait to settle or expire.                                                                                                                                                          | Protected — partner must explicitly decline.                                                                                                     | Untouched.                                                                                                                                                                                                             |
| **Reduce `onlineCap` (e.g., to `0`)**                               | Immediately blocked (`held + booked + n <= LEAST(onlineCap, ...)`) | No DB check error (only reservation enforces `onlineCap`); existing holds can drain cleanly.                                                                                                                           | Allowed to complete if already held.                                                                                                                                                           | Allowed to accept if already held.                                                                                                               | Untouched.                                                                                                                                                                                                             |
| **Switch `mode` (`INSTANT` ↔ `REQUEST`)**                           | Gets new `SlotInventory.mode`                                      | **Snapshot wins.** `Booking.bookingKind` was snapshotted at hold time, so diner gets the mode promised during checkout (`INSTANT → REQUEST` does not bait-and-switch mid-checkout).                                    | Snapshot wins.                                                                                                                                                                                 | Snapshot wins.                                                                                                                                   | Untouched.                                                                                                                                                                                                             |
| **Stop-sell (`isStopSell = true`) or `Outlet.status = 'PAUSED'`**   | Rejected: `409 OUTLET_UNAVAILABLE`                                 | Allow `HELD → EXPIRED` (`PARTNER_STOP_SELL`) so diner fails fast before starting payment.                                                                                                                              | **Allowed to confirm** if payment succeeds and the slot is not blocked (`isBlocked = false`) and has capacity; if `isBlocked = true` or capacity is insufficient, **100% auto-refund** (§4.6). | Partner warned to accept/decline pending requests before SLA.                                                                                    | Untouched unless partner cancels.                                                                                                                                                                                      |

**Partner capacity edit regeneration rule (for M4.5):**

When a partner updates outlet-level capacity settings (table counts/capacities, `onlineSharePct`, or default booking `mode`), already-generated **untouched** future `SlotInventory` rows are regenerated in sorted `id ASC` batches (500 rows/tx):

- **Untouched definition:** `startsAt > utc_now`, `heldCovers = 0`, `bookedCovers = 0`, `isBlocked = false`, `isStopSell = false`, and `NOT EXISTS (SELECT 1 FROM "Booking" b WHERE b."inventoryId" = s.id)`.
- **Update applied:** recompute `totalCovers` (per-slot pacing limit), `onlineCap = Math.max(1, Math.floor(totalCovers * onlineSharePct / 100))` (default `70%`), and `mode` (when not individually overridden).
- **Never overwritten:** any slot with active/past bookings, active holds, manual blocks, stop-sell flags, or manual per-slot overrides. Those slots surface in the partner UI summary as `"N slots skipped because they have bookings or custom overrides"`.

---

## 8. Payments, webhooks, refunds, and outbox

### 8.1 Payment state machine

Add `PARTIALLY_REFUNDED` to `PaymentStatus` enum:

```text
CREATED  ──► PENDING ──► SUCCEEDED ──► PARTIALLY_REFUNDED ──► REFUNDED
   │            │             │                                  ▲
   └────────────┴──► FAILED   └──────────────────────────────────┘
```

- `SUCCEEDED → SUCCEEDED`: allowed as idempotent no-op.
- `FAILED → SUCCEEDED`: **allowed** (late capture after timeout/intermediary failure — immediately enters §4.6 repair path!).
- `SUCCEEDED → FAILED` / `REFUNDED → *`: **rejected** (out-of-order stale webhook ignored & logged).
- Refund ceiling invariant: inside `Payment` row lock, assert `payment.refundedPaise + newRefundPaise <= payment.amountPaise`.

### 8.2 Idempotent webhook processing (`POST /v1/webhooks/payments`)

```sql
CREATE TABLE "PaymentWebhookEvent" (
  "gateway"          TEXT NOT NULL,
  "gatewayEventId"   TEXT NOT NULL,
  "eventType"        TEXT NOT NULL,
  "gatewayOrderId"   TEXT,
  "gatewayPaymentId" TEXT,
  "payloadHash"      TEXT NOT NULL,
  "status"           TEXT NOT NULL DEFAULT 'RECEIVED',
  "attempts"         INTEGER NOT NULL DEFAULT 0,
  "lastError"        TEXT,
  "receivedAt"       TIMESTAMP(3) NOT NULL DEFAULT (timezone('UTC', now())::timestamp(3)),
  "processedAt"      TIMESTAMP(3),
  CONSTRAINT "PaymentWebhookEvent_pkey" PRIMARY KEY ("gateway", "gatewayEventId"),
  CONSTRAINT "PaymentWebhookEvent_status_check"
    CHECK ("status" IN ('RECEIVED', 'PROCESSED', 'IGNORED', 'FAILED'))
);
```

Processing rules:

1. Verify HMAC-SHA256 webhook signature against the **raw request bytes** using constant-time comparison (`crypto.timingSafeEqual`) and check timestamp skew (reject `> 5 min` stale signatures; return `401`). Do **not** store raw card/PII payloads.
2. Insert into `PaymentWebhookEvent` with `ON CONFLICT ("gateway", "gatewayEventId") DO NOTHING`:
   - If duplicate and `status IN ('PROCESSED', 'IGNORED')` → return `200 OK` immediately (no-op).
   - If duplicate and `status = 'FAILED'` (gateway retry) → re-process.
3. Process inside a single short DB transaction obeying global lock order (`User` if late-rebook → `SlotInventory → Booking → SlotHold → Payment`):
   - **Capture verification (mandatory before confirming — webhooks AND reconciler):** verify **all four** fields against the `Payment` row:
     1. `currency === 'INR'`
     2. captured `amountPaise === Payment.amountPaise`
     3. `gatewayOrderId === Payment.gatewayOrderId`
     4. `gatewayPaymentId === Payment.gatewayPaymentId` (when `Payment.gatewayPaymentId` is already set; otherwise bind it on match)
     - On **any** mismatch: do **not** confirm the booking or mutate `Payment.status` to `SUCCEEDED`; mark `PaymentWebhookEvent.status = 'FAILED'`, insert a `ReconciliationMismatch` (`AMOUNT_MISMATCH` | `CURRENCY_MISMATCH` | `ORDER_MISMATCH` | `PAYMENT_ID_MISMATCH`), emit a P1 Finance/Ops alert, and return `200 OK` (or retry-safe error per gateway contract; do not silently accept money mismatches!).
   - **Out-of-order `payment.failed` after `SUCCEEDED`:** mark webhook `IGNORED` (`reason = 'OUT_OF_ORDER_STALE'`). Return `200 OK`.
   - **Out-of-order `payment.captured` when `Payment` was `FAILED`:** after passing capture verification above, apply `FAILED → SUCCEEDED` and run §4.6 repair path.
   - **Out-of-order `refund.processed` arriving before local `Refund` row updated:** match by `gatewayRefundId` (or `notes.refundId`); if `Refund` row not yet `SUBMITTED`, mark webhook `FAILED` for retry/reconciler follow-up (do not drop).
   - **Late `payment.captured` after `EXPIRED`:** after passing capture verification above, run §4.6 repair path.
4. Return `200 OK` only after commit (so transient DB outage causes the gateway to retry cleanly).

### 8.3 Reconciliation job (`PAY-06`)

Runs **outside** DB locks for all gateway API reads:

- **Fast pass (every 15 minutes):** query `Payment` rows stuck in `CREATED`/`PENDING` older than 10 minutes (limit 200) and `Refund` rows stuck in `PENDING`/`SUBMITTED` older than 30 minutes. Fetch live gateway status; apply missing captures/failures/refund updates through the exact same webhook verifier & handler (`source = 'reconciler'`, enforcing the same currency/amount/orderId/paymentId checks!).
- **Daily full settlement batch (04:00 IST):** pull previous IST day's gateway captures & refunds, compare totals and individual `gatewayPaymentId` rows against Tablr DB. Record run summary in `ReconciliationRun` and every mismatch (`MISSING_IN_TABLR`, `MISSING_IN_GATEWAY`, `AMOUNT_MISMATCH`, `CURRENCY_MISMATCH`, `ORDER_MISMATCH`, `PAYMENT_ID_MISMATCH`, `STATUS_MISMATCH`) in `ReconciliationMismatch`.
- Never silently mutate money on any mismatch — page Finance/Ops!

### 8.4 Refund rules (`PAY-07` / PRD §11.2)

- Triggered inside the booking cancel/decline/expire/late-capture transaction by writing a `Refund` row (`status = 'PENDING'`, `idempotencyKey` unique) + `OutboxEvent` (`payment.refund_dispatch`).
- Outbox relay calls gateway Refund API outside DB lock with gateway idempotency key = `refund.id`, stores `gatewayRefundId`, sets `Refund.status = 'SUBMITTED'`.
- Webhook/reconciler transitions `Refund.status = 'SUCCEEDED'` (updates `Payment.refundedPaise` and `Payment.status = PARTIALLY_REFUNDED | REFUNDED`) or `'FAILED'` (alerts Finance/Ops + retries within cap).
- Diner UI & notification show transparent expected timelines: _"typically 1–3 working days for UPI and 5–7 working days for cards"_.
- Manual/admin adjustments require maker-checker approval (`ADM-04`).

### 8.5 "Payment succeeded, booking failed" repair path

Guaranteed invariant: **Tablr never retains a diner's captured payment without either a `CONFIRMED`/`PENDING_PARTNER` booking or a `Refund` row.**

Covers all failure causes (DB crash after gateway capture, hold expired mid-UPI, unexpected invariant rollback, missing webhook):

1. Webhook OR 15-min reconciler discovers `gateway = CAPTURED` with booking not confirmed.
2. Runs §4.6 repair path: attempts atomic linked rebook (new `Booking` row if slot still valid/open).
3. If unavailable/ineligible → inserts `Refund` (100% auto-refund) + `AuditLog` + `OutboxEvent` (diner notice + priority ops ticket if refund fails!).
4. Integrity check §11.1 #5 runs every 5 minutes as a final safety net to catch any stranded `SUCCEEDED` payment and page P1 immediately.

### 8.6 Transactional outbox pattern

```sql
CREATE TABLE "OutboxEvent" (
  "id"            TEXT NOT NULL,
  "aggregateType" TEXT NOT NULL,   -- 'BOOKING' | 'PAYMENT' | 'REFUND' | 'OUTLET'
  "aggregateId"   TEXT NOT NULL,
  "eventType"     TEXT NOT NULL,   -- e.g. 'booking.confirmed', 'payment.refund_dispatch'
  "dedupeKey"     TEXT NOT NULL,
  "payload"       JSONB NOT NULL,  -- IDs + template/enum refs ONLY (no raw PII!)
  "status"        TEXT NOT NULL DEFAULT 'PENDING',
  "attempts"      INTEGER NOT NULL DEFAULT 0,
  "maxAttempts"   INTEGER NOT NULL DEFAULT 8,
  "nextAttemptAt" TIMESTAMP(3) NOT NULL DEFAULT (timezone('UTC', now())::timestamp(3)),
  "lockedAt"      TIMESTAMP(3),
  "lockedBy"      TEXT,
  "lastError"     TEXT,
  "createdAt"     TIMESTAMP(3) NOT NULL DEFAULT (timezone('UTC', now())::timestamp(3)),
  "publishedAt"   TIMESTAMP(3),
  CONSTRAINT "OutboxEvent_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "OutboxEvent_dedupeKey_key" UNIQUE ("dedupeKey"),
  CONSTRAINT "OutboxEvent_status_check"
    CHECK ("status" IN ('PENDING', 'PROCESSING', 'PUBLISHED', 'DEAD_LETTER'))
);

CREATE INDEX "OutboxEvent_pending_idx"
  ON "OutboxEvent" ("nextAttemptAt", "createdAt")
  WHERE "status" = 'PENDING';
```

Relay loop (supports multiple workers safely, zero lost or duplicated side effects):

1. **Claim (short tx):** `SELECT ... FROM "OutboxEvent" WHERE status = 'PENDING' AND nextAttemptAt <= utc_now ORDER BY createdAt ASC LIMIT 100 FOR UPDATE SKIP LOCKED`; also reclaim stale `PROCESSING` rows whose `lockedAt <= utc_now - interval '2 minutes'`; update `status = 'PROCESSING'`, `lockedAt = utc_now`, `lockedBy = workerId`, `attempts += 1`. Commit!
2. **Dispatch (no DB lock):** Resolve PII (phone/email) fresh at send time (respects DPDP consent/deletion!). Pass `dedupeKey` to Notification (`Notification.receipt` / provider idempotency) or Refund API (`refund.id`). Deliver WhatsApp with SMS fallback per `NTF-04`.
3. **Ack (short tx):** Mark `PUBLISHED` + `publishedAt = utc_now`, OR on transient failure reset `status = 'PENDING'` with exponential backoff (`5s, 15s, 45s, 2m, 6m, 18m, 1h`), OR on `attempts >= maxAttempts` move to `DEAD_LETTER` and alert!

---

## 9. Anti-abuse limits (`BK-08` & `§11.2`)

| Limit                                   | Rule                                                                                                                                                                                                                                                                                              | Where enforced                                                                                          | Race prevention                                                                                                                              |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| **Same time window across restaurants** | At most **1 active booking** per user whose interval `[slotTime, slotTime + turnMinutes)` overlaps `[newSlotTime, newSlotTime + newTurnMinutes)`. _(Active = `HELD`_, `PAYMENT_PENDING`, `PENDING_PARTNER`, `CONFIRMED`, `CHECKED_IN`, `SEATED`, excluding expired holds & self when modifying.)* | DB query inside create/modify tx                                                                        | Tier 1 `SELECT id FROM "User" WHERE id = $userId FOR UPDATE` serializes all quota-acquiring txns for the same user across _all_ restaurants! |
| **Max active future bookings**          | At most **10 active future bookings** (`slotTime > utc_now`, active statuses above, excluding expired holds).                                                                                                                                                                                     | DB query inside create tx                                                                               | Same Tier 1 `User` row lock.                                                                                                                 |
| **Per restaurant per IST day**          | At most **1 active booking** per `(userId, outletId, IST day)` unless `Outlet.maxBookingsPerUserPerDay > 1`.                                                                                                                                                                                      | DB query using `Booking_userId_status_slotTime_idx`                                                     | Same Tier 1 `User` row lock.                                                                                                                 |
| **No-show reliability (§11.2)**         | **3** `NO_SHOW`s in rolling 90 days → mandatory deposit on deposit-eligible venues. **5** in 90 days → `bookingSuspendedUntil = dbNow + 30 days` (instant booking blocked; appeals via Support).                                                                                                  | DB check inside create-hold tx                                                                          | Same Tier 1 `User` row lock; updated on `NO_SHOW` transition.                                                                                |
| **Velocity / bot abuse (§16)**          | Per-user/IP/device hold rate limits (e.g., max 5 holds/min, 20 holds/hr).                                                                                                                                                                                                                         | Edge / Redis token bucket (fallback: in-process + DB count of recent `Booking.createdAt` if Redis down) | Soft layer in front of hard DB `User` lock.                                                                                                  |

_\*Note:_ Counting `HELD` (unexpired) toward BK-08 prevents a user from hoarding 50 unpaid slots simultaneously, while allowing a user who switches tabs to abandon or wait out a single hold. See §12 for exact overlap-window edge case confirmation.

Supporting SQL inside Tier 1 `User` lock:

```sql
SELECT
  count(*) FILTER (
    WHERE b."slotTime" > timezone('UTC', now())::timestamp(3)
  )::int AS active_future_count,
  count(*) FILTER (
    WHERE b."slotTime" < $newSlotEnd
      AND (b."slotTime" + make_interval(mins => b."turnMinutes")) > $newSlotTime
  )::int AS overlap_count,
  count(*) FILTER (
    WHERE b."outletId" = $outletId
      AND b."slotTime" >= $istDayStartUtc
      AND b."slotTime" <  $istDayEndUtc
  )::int AS outlet_day_count
FROM "Booking" b
LEFT JOIN "SlotHold" h ON h."bookingId" = b.id
WHERE b."userId" = $userId
  AND b.id <> COALESCE($excludeBookingId, '')
  AND (
    b.status IN ('CONFIRMED', 'CHECKED_IN', 'SEATED')
    OR (
      b.status IN ('HELD', 'PAYMENT_PENDING', 'PENDING_PARTNER')
      AND h.status = 'ACTIVE'
      AND h."expiresAt" > timezone('UTC', now())::timestamp(3)
    )
  );
```

_(Note: when a user tries to create a second hold on a different restaurant in the exact same time window while an old hold is expired-but-unswept, the `h."expiresAt" > utc_now` guard prevents a stale unswept hold from falsely blocking the diner!)_

---

## 10. Observability

### 10.1 Metrics (bounded-cardinality labels only — never `userId`, `bookingId`, `outletId`)

| Metric                                                                                        | Type          | Labels                                                                                        | Purpose                                          |
| --------------------------------------------------------------------------------------------- | ------------- | --------------------------------------------------------------------------------------------- | ------------------------------------------------ |
| `tablr_booking_hold_duration_ms`                                                              | Histogram     | `mode`, `outcome` (`created`, `full`, `blocked`, `reclaimed`, `conflict`, `abuse_limit`)      | Track write p95 vs `800 ms` target               |
| `tablr_booking_transitions_total`                                                             | Counter       | `from`, `to`, `actor_role`, `reason_code`                                                     | Lifecycle funnel & decline/timeout rates         |
| `tablr_hold_reclaim_total`                                                                    | Counter       | `path` (`lazy`, `sweeper`), `kind`                                                            | Reclaim volume & lazy-fallback rate              |
| `tablr_hold_stuck_count`                                                                      | Gauge         | `kind`                                                                                        | Active holds past `expiresAt + 60s`              |
| `tablr_db_lock_retry_total`                                                                   | Counter       | `sqlstate` (`40P01`, `40001`, `55P03`), `operation`                                           | Contention & lock-timeout tracking               |
| `tablr_idempotency_total`                                                                     | Counter       | `endpoint`, `outcome` (`new`, `replay`, `conflict`, `in_progress`)                            | Retry behavior & client bugs                     |
| `tablr_payment_webhook_total`                                                                 | Counter       | `gateway`, `event_type`, `outcome` (`processed`, `duplicate`, `ignored`, `failed`, `bad_sig`) | Webhook health & out-of-order tracking           |
| `tablr_late_capture_total`                                                                    | Counter       | `outcome` (`rebooked`, `auto_refunded`)                                                       | Expired-hold payment race rate                   |
| `tablr_outbox_pending_count` / `tablr_outbox_oldest_age_s` / `tablr_outbox_dead_letter_total` | Gauge/Counter | `event_type`                                                                                  | Notification/refund dispatch SLA (`< 5 s` BK-06) |
| `tablr_integrity_drift_rows`                                                                  | Gauge         | `check` (`held`, `booked`, `capacity`, `orphan_hold`, `stranded_payment`, `refund_overrun`)   | Invariant violations                             |
| `tablr_reconciliation_mismatches_total`                                                       | Counter       | `kind`                                                                                        | Gateway vs DB discrepancies                      |

### 10.2 Structured logs (no PII)

All logs emit JSON via `logger.ts` (never log `phone`, `email`, `name`, `specialRequests`, `qrToken`, card details, webhook raw body, or coordinates). Standard correlation fields: `requestId`, `bookingCode` (8-char public ref), `bookingId`, `outletId`, `slotId`, `paymentId`, `refundId`, `event`, `reasonCode`, `durationMs`, `attempt`, `sqlstate`, `idempotencyReplay`.

### 10.3 Alerts and runbooks

| Alert                               | Threshold & window                                                   | Severity     | Runbook summary                                                                                                                                                                                                         |
| ----------------------------------- | -------------------------------------------------------------------- | ------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Holds stuck**                     | `tablr_hold_stuck_count > 10` for 3m (or oldest overdue hold > 180s) | P2           | Verify sweeper worker health & DB connectivity; check `pg_stat_activity` for blocked `SlotInventory` locks; confirm `SlotHold_active_expiresAt_idx` is healthy; trigger manual bounded sweeper run (`LIMIT 100`/batch). |
| **Inventory drift**                 | `tablr_integrity_drift_rows{check=~"held                             | booked       | orphan_hold"} > 0` for 1 run                                                                                                                                                                                            | P1  | Do **not** blindly run ad-hoc `UPDATE`. Capture offending `inventoryId`s from integrity report; pause sweeper for investigation if spreading; inspect `BookingEvent` + `SlotHold` timeline; deploy/run audited repair function (§11.2) inside lock + `AuditLog`. |
| **Stranded captured payment**       | `tablr_integrity_drift_rows{check="stranded_payment"} > 0` for 5m    | P1           | Inspect `Payment.gatewayPaymentId`, `Booking.status`, `Refund` rows; trigger §4.6 repair handler manually via admin tool; if gateway unreachable, verify Refund outbox retry & notify Support.                          |
| **Reconciliation mismatch**         | `AMOUNT_MISMATCH > 0` or `MISSING_IN_* > 0` after 15m pass           | P1 (Finance) | Freeze automated payout/settlement for affected outlet/batch; compare gateway dashboard CSV vs `ReconciliationMismatch`; create maker-checker adjustment (`ADM-04`).                                                    |
| **Webhook failure / bad signature** | `failed > 5` in 5m OR `bad_sig > 20` in 5m                           | P1           | Check gateway secret rotation & clock sync (`NTP`); inspect `PaymentWebhookEvent.lastError`; confirm reconciler fast-pass covers captures while gateway webhook retries; replay `FAILED` events after fix.              |
| **Outbox backlog / dead letter**    | `oldest_age_s > 60` for 3m OR `dead_letter > 0`                      | P2           | Check WhatsApp BSP / SMS / gateway refund API status; verify `NTF-04` SMS fallback; inspect `lastError` (no PII) and re-drive fixed `DEAD_LETTER` rows via admin tool.                                                  |
| **Lock contention spike**           | `55P03` rate `> 1%` over 2m OR booking write p95 `> 800 ms`          | P2           | Check hot `slotId` via `pg_stat_activity` (`wait_event_type = 'Lock'`); inspect long-running transactions (`xact_start`); verify no external I/O leaked into a tx; temporarily shed abusive clients via rate limiter.   |

---

## 11. Integrity checks

### 11.1 Periodic SQL checks

Schedule: **incremental pass every 5 minutes** (slots with `updatedAt >= utc_now - 15m` or active holds/pending payments), plus **full scan daily at 03:30 IST** (after `pruneExpiredSlotInventory` at 03:00 IST).

```sql
-- 1. heldCovers drift (expected: 0 rows)
SELECT s.id, s."heldCovers", COALESCE(h.active_covers, 0) AS expected_held
FROM "SlotInventory" s
LEFT JOIN (
  SELECT "inventoryId", SUM(covers)::int AS active_covers
  FROM "SlotHold"
  WHERE status = 'ACTIVE'
  GROUP BY "inventoryId"
) h ON h."inventoryId" = s.id
WHERE s."heldCovers" <> COALESCE(h.active_covers, 0);

-- 2. bookedCovers drift (expected: 0 rows)
SELECT s.id, s."bookedCovers", COALESCE(b.committed_covers, 0) AS expected_booked
FROM "SlotInventory" s
LEFT JOIN (
  SELECT "inventoryId", SUM("partySize")::int AS committed_covers
  FROM "Booking"
  WHERE status IN ('CONFIRMED', 'CHECKED_IN', 'SEATED', 'COMPLETED', 'NO_SHOW')
  GROUP BY "inventoryId"
) b ON b."inventoryId" = s.id
WHERE s."bookedCovers" <> COALESCE(b.committed_covers, 0);

-- 3. Capacity overrun (CHECK prevents total+tol; this flags onlineCap overruns separately)
SELECT id, "totalCovers", "overbookingTolerance", "onlineCap", "heldCovers", "bookedCovers"
FROM "SlotInventory"
WHERE "heldCovers" + "bookedCovers" > "totalCovers" + "overbookingTolerance"
   OR "heldCovers" + "bookedCovers" > "onlineCap";
-- Note: onlineCap overrun can be legitimate after a partner lowers onlineCap; tag as INFO unless trending.

-- 4. Orphan or mismatched ACTIVE holds (terminal/confirmed booking with ACTIVE hold, or cover/slot mismatch)
SELECT h.id, h."bookingId", h.status AS hold_status, b.status AS booking_status, h.covers, b."partySize", h."inventoryId", b."inventoryId" AS booking_inventory_id
FROM "SlotHold" h
JOIN "Booking" b ON b.id = h."bookingId"
WHERE (h.status = 'ACTIVE' AND b.status NOT IN ('HELD', 'PAYMENT_PENDING', 'PENDING_PARTNER'))
   OR h.covers <> b."partySize"
   OR h."inventoryId" <> b."inventoryId";

-- 5. Stranded SUCCEEDED payment & missing owed Refund:
--    (a) no confirmed/pending_partner/completed/no_show booking, no rebook, no refund;
--    (b) SUCCEEDED payment older than 10 minutes whose booking is still PAYMENT_PENDING;
--    (c) cancelled or declined booking where policy says a refund is owed but no Refund row exists.
SELECT p.id, p."bookingId", p."amountPaise", b.status AS booking_status,
  CASE
    WHEN b.status = 'PAYMENT_PENDING' THEN 'STUCK_PAYMENT_PENDING'
    WHEN b.status IN ('CANCELLED_BY_DINER', 'CANCELLED_BY_RESTAURANT', 'DECLINED') THEN 'MISSING_OWED_REFUND'
    ELSE 'STRANDED_SUCCEEDED_PAYMENT'
  END AS issue_kind
FROM "Payment" p
JOIN "Booking" b ON b.id = p."bookingId"
WHERE p.status = 'SUCCEEDED'
  AND p."rebookedBookingId" IS NULL
  AND NOT EXISTS (SELECT 1 FROM "Refund" r WHERE r."paymentId" = p.id)
  AND (
    b.status IN ('HELD', 'EXPIRED', 'FAILED', 'DECLINED', 'CANCELLED_BY_RESTAURANT')
    OR (
      b.status = 'PAYMENT_PENDING'
      AND COALESCE(p."capturedAt", p."updatedAt", p."createdAt")
          <= timezone('UTC', now())::timestamp(3) - interval '10 minutes'
    )
    OR (
      b.status = 'CANCELLED_BY_DINER'
      AND p."amountPaise" > 0
      -- Any diner cancel before slotTime owes 100% (>= freeCancelHours) or 50% (< freeCancelHours).
      AND COALESCE(b."cancelledAt", b."updatedAt") < b."slotTime"
    )
  );

-- 6. Refund overrun (expected: 0 rows)
SELECT p.id, p."amountPaise", p."refundedPaise", COALESCE(SUM(r."amountPaise"), 0)::int AS sum_refunds
FROM "Payment" p
LEFT JOIN "Refund" r ON r."paymentId" = p.id AND r.status <> 'FAILED'
GROUP BY p.id
HAVING COALESCE(SUM(r."amountPaise"), 0) > p."amountPaise"
    OR p."refundedPaise" > p."amountPaise";

-- 7. BookingEvent version gap (expected: 0 rows)
SELECT b.id, b.version, MAX(e."bookingVersion") AS max_event_version
FROM "Booking" b
LEFT JOIN "BookingEvent" e ON e."bookingId" = b.id
GROUP BY b.id, b.version
HAVING COALESCE(MAX(e."bookingVersion"), 0) <> b.version;
```

### 11.2 Self-healing vs alert policy

- **Auto-heal ONLY idempotent workflow lag:**
  - Expired `ACTIVE` holds → reclaimed via standard `reclaimExpiredHoldsForSlotLocked`.
  - Stranded `PENDING` payments → queried by reconciler (§8.3) and transitioned through the webhook/late-capture handler.
- **Never silently overwrite `SlotInventory` counters on live drift:**
  - Drift on check #1, #2, #4, #6, or #7 indicates a **bug**, not lag! It **always** pages P1 and writes an alert record.
  - Provide an explicit audited CLI/admin repair function (`repairSlotInventoryCounters(slotId, dryRun)`) that locks `SlotInventory → Booking → SlotHold`, recomputes `heldCovers`/`bookedCovers`, validates against `SlotInventory_capacity_check`, logs before/after JSON in `AuditLog`, and requires explicit human invocation (never cron auto-overwrite!).

---

## 12. Resolved decisions and remaining Legal question

All technical and product ambiguities identified during design review have been resolved (also logged in `docs/DECISIONS.md`):

| #   | Topic                                                | Resolution                                                                                                                                                                                                                       | Owner / status   |
| --- | ---------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------- |
| 1   | `onlineCap` default (80% in code vs 70% PRD §11.1)   | **70%** — fix `slot-inventory-generator.ts` for newly generated rows only; do not retroactively mutate existing rows.                                                                                                            | Resolved         |
| 2   | Turn-time overlap / capacity model                   | **Per-slot pacing limit** for MVP (`totalCovers` = guests arriving in that slot; no cross-slot decrement). State in future partner UI copy; table-level / cross-slot inventory deferred to a later phase (§1.6).                 | Resolved         |
| 3   | PRD §11.2 deposit 50% wording                        | The **50% refund** rule applies inside the **penalty / non-free window** (`< freeCancelHours` before slot).                                                                                                                      | Resolved         |
| 4   | Late cancel inventory return                         | Late cancel (`CANCELLED_BY_DINER`) **frees covers** (`bookedCovers -= partySize`); `bookingCutoffMinutes` prevents last-minute online churn. `NO_SHOW` does not free covers.                                                     | Resolved         |
| 5   | Pre-paid voucher cancellation / refund policy        | Pre-paid vouchers **follow the deposit refund rules** pending final Legal/Finance sign-off.                                                                                                                                      | Resolved*        |
| 6   | Request-mode booking with deposit                    | Use **capture-then-auto-refund** (not auth-then-capture), because Indian UPI collect lacks uniform 15-min auth-hold support across PSPs.                                                                                         | Resolved         |
| 7   | Modify changing deposit or prepaid amount            | **Rejected** in MVP with `422 MODIFY_REQUIRES_CANCEL_AND_REBOOK`; modify into a `REQUEST`-mode slot is also rejected (`422 MODIFY_INTO_REQUEST_NOT_SUPPORTED`).                                                                  | Resolved         |
| 8   | Overbooking tolerance vs `onlineCap`                 | Enforce **`LEAST(onlineCap, totalCovers + overbookingTolerance)`**.                                                                                                                                                              | Resolved         |
| 9   | `BK-08` counting of holds                            | **Unexpired holds count** (`HELD`, `PAYMENT_PENDING`, `PENDING_PARTNER` with `SlotHold.status = 'ACTIVE'` and `expiresAt > utc_now`) alongside `CONFIRMED`/`CHECKED_IN`/`SEATED`; interval `[slotTime, slotTime + turn)`.        | Resolved         |
| 10  | Odd-paisa rounding on 50% refund                     | Diner's 50% refund is **`Math.ceil(paidPaise / 2)`** and **`retainedPaise = paidPaise - refundPaise`** (e.g., `10101` paise → refund `5051`, retained `5050`).                                                                   | Resolved         |
| 11  | Table Promise trigger                                | Triggers automatically when a **`CHECKED_IN` guest is unseated** (`CHECKED_IN → CANCELLED_BY_RESTAURANT`, `reasonCode = 'TABLE_PROMISE_UNSEATED'`, diner arrived within 15 min of `slotTime`).                                   | Resolved         |
| 12  | Late-capture audit row on `EXPIRED` booking          | Record as **`BookingEvent` with `eventType = 'NOTE'`** (`fromStatus = EXPIRED`, `toStatus = EXPIRED`) so support sees one timeline without violating terminal-state immutability.                                                | Resolved         |
| 13  | Stop-sell during `PAYMENT_PENDING`                   | **In-flight payments confirm after stop-sell** unless the slot is blocked (`isBlocked = true`) or lacks capacity (in which case 100% auto-refund applies).                                                                       | Resolved         |
| 14  | `TIMESTAMP(3)` vs `TIMESTAMPTZ(3)`                   | **Keep `TIMESTAMP(3)`** (naive UTC) with mandatory `timezone('UTC', now())::timestamp(3)` in all SQL.                                                                                                                            | Resolved         |
| 15  | `PENDING_PARTNER → CANCELLED_BY_DINER`               | Added so diners can withdraw pending requests (releases hold, 100% refund if paid). **Explicit deviation from PRD §14.2.**                                                                                                       | Resolved         |
| 16  | Login before hold creation                           | Diner logs in **before** creating a hold so OTP time never consumes the 8-minute hold. **Explicit deviation from `ACC-03`.**                                                                                                     | Resolved         |
| 17  | Per-slot deposit override                            | Keep `Outlet.depositPaisePerGuest` for M4; add nullable `SlotInventory.depositPaiseOverride` in M5 if required.                                                                                                                  | Resolved         |
| 18  | Booking row creation timing & vendor adapters        | Create `Booking (HELD)` + `SlotHold` at `POST /v1/bookings/holds`. Keep `PaymentGateway` and `MessageProvider` behind interfaces with deterministic dev/CI fakes.                                                                | Resolved         |
| 19  | **Open — DPDP account deletion vs 8-year retention** | `ACC-07` (erasure) vs PRD §13 (8-year financial retention). Proposed path: anonymize `User` PII, purge `IdempotencyKey`/marketing consents, retain anonymized financial/booking records. **Remains an open question for Legal.** | **Open (Legal)** |

_\*Pre-paid voucher refund defaults await final Legal/Finance sign-off alongside #19._

---

## 13. Adversarial review: "Ways this can break"

| #   | Failure scenario                                                                | Mechanism preventing / containing it                                                                                                                                                                                                                                                                                                                                                                                                               | Exact test proving it                                                                                                                                                                                                                                                         |
| --- | ------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | **Two (or 50) requests racing for the last cover**                              | Single conditional `UPDATE "SlotInventory"` checks `held + booked + n <= LEAST(onlineCap, total + tol)` atomically under row lock (`READ COMMITTED` re-evaluation). Only 1 returns a row; all others receive `409 SLOT_FULL`.                                                                                                                                                                                                                      | Concurrency test `last_cover_race`: 50 **distinct users** calling `createHold(partySize=2)` against 2 remaining covers × **50 iterations** (2,500 attempts); plus `last_cover_race_same_user` (50 parallel calls from 1 user → exactly 1 success).                            |
| 2   | **Hold expiring at the exact instant payment succeeds**                         | Both sweeper/lazy-reclaim and payment-webhook lock `SlotInventory → Booking → SlotHold`. Winner sets final state. If sweeper won first, webhook sees `Booking = EXPIRED` and invokes §4.6 repair (rebook if slot open, else 100% auto-refund!). Never drops money or double-books.                                                                                                                                                                 | Concurrency barrier test `expiry_vs_capture_race`: hold at `expiresAt = dbNow`, launch sweeper and `payment.captured` webhook simultaneously (50 rounds); assert invariant holds (`confirmed XOR refunded/rebooked`), `heldCovers`/`bookedCovers` exact, zero stranded money. |
| 3   | **Timed-out HTTP request that actually succeeded, then retried by client**      | Client retries with same `Idempotency-Key`. `IdempotencyKey` (`COMPLETED`) was committed atomically in the same txn as the booking; retry replays original `201` + `Idempotent-Replay: true` without touching inventory.                                                                                                                                                                                                                           | Integration test `timeout_retry_replays_response`: commit hold/confirm, simulate dropped response, send identical request with same `Idempotency-Key`; assert same `bookingId`, `Idempotent-Replay: true`, `heldCovers` incremented once.                                     |
| 4   | **Clock skew between app servers and database**                                 | **Database UTC clock (`timezone('UTC', now())::timestamp(3)`) is strictly authoritative** for every hold expiry, extension, cutoff, and cancellation window. App server `Date.now()` is ignored for state decisions; API returns `serverNow` for UI countdowns.                                                                                                                                                                                    | Integration test `app_clock_skew_ignored`: mock app clock `+1 hour` ahead and `-1 hour` behind DB clock; assert hold creation/expiry/cutoff honor DB clock strictly.                                                                                                          |
| 5   | **Process crash between inventory update and `BookingEvent` write**             | Inventory `UPDATE`, `Booking` write, `SlotHold` write, `BookingEvent` insert, `IdempotencyKey` update, and `OutboxEvent` insert all commit inside **one PostgreSQL transaction**. Crash rolls back every row atomically.                                                                                                                                                                                                                           | Fault-injection integration test `crash_before_event_rolls_back`: throw inside txn after `UPDATE "SlotInventory"` and before `BookingEvent` insert; assert `heldCovers = 0`, 0 `Booking`/`SlotHold`/`OutboxEvent` rows.                                                       |
| 6   | **Partner cuts `totalCovers` below `bookedCovers`**                             | `SlotInventory_capacity_check` (`held + booked <= total + tol`) + locked pre-check reject with `409 CAPACITY_BELOW_BOOKED`. Partner must use `isStopSell = true` or explicit `CANCELLED_BY_RESTAURANT` (with refund + strike).                                                                                                                                                                                                                     | Integration test `partner_cut_below_booked_rejected`: book 10 covers on a 12-cover slot, attempt `totalCovers = 8`; assert `409 CAPACITY_BELOW_BOOKED`, `totalCovers` remains `12`, confirmed bookings untouched.                                                             |
| 7   | **Modify racing cancel on the same booking**                                    | Both lock `SlotInventory` then `Booking` and check `status = 'CONFIRMED' AND version = $expectedVersion`. Winner commits & increments `version`; loser rolls back (releasing any acquired `newSlot` covers) and gets `409 VERSION_CONFLICT`.                                                                                                                                                                                                       | Concurrency test `modify_vs_cancel_race`: 30 iterations launching `modify(slotB)` and `cancel()` simultaneously with same `version`; assert exactly 1 succeeds, counter sums match bookings/holds, zero negative/leaked covers.                                               |
| 8   | **Same webhook delivered twice and out of order**                               | `PaymentWebhookEvent` PK `(gateway, gatewayEventId)` deduplicates exact replays (`200 OK` no-op). Payment state machine ignores stale `failed` after `SUCCEEDED` and routes late `captured` after `FAILED`/`EXPIRED` through §4.6.                                                                                                                                                                                                                 | Integration tests `webhook_duplicate_noop`, `webhook_failed_after_captured_ignored`, and `webhook_captured_after_failed_repairs`.                                                                                                                                             |
| 9   | **Redis down or flushed mid-checkout**                                          | Redis holds zero authoritative state. Cache/rate-limit/expiry-hint adapters fail open with circuit breaker; holds, BK-08, idempotency, sweeper, and outbox run purely on Postgres.                                                                                                                                                                                                                                                                 | Integration test `full_booking_flow_with_redis_down`: stop/unset Redis, execute hold → confirm → modify → cancel → sweeper → integrity check; assert 100% pass and 0 drift.                                                                                                   |
| 10  | **Sweeper and reservation slow-path racing to reclaim the same hold**           | Both obey lock order `SlotInventory → Booking → SlotHold` and re-check `status = 'ACTIVE' AND expiresAt <= utc_now` inside `UPDATE "SlotHold"`. Winner reclaims and decrements `heldCovers`; loser sees 0 rows and decrements 0.                                                                                                                                                                                                                   | Concurrency test `sweeper_vs_lazy_reclaim_race`: seed 1 expired hold on a full slot, launch sweeper + 10 concurrent `createHold` calls simultaneously (50 rounds); assert `heldCovers` never goes negative or double-decrements, exactly 1 `EXPIRED` `BookingEvent`.          |
| 11  | **User opens the same slot in two tabs and confirms in both**                   | Tab 1 and Tab 2 generate separate `Idempotency-Key`s, but Tier 1 `User` row lock serializes both requests: BK-08 rejects Tab 2 with `422 ABUSE_LIMIT_EXCEEDED (OVERLAP / PER_OUTLET_DAY)`.                                                                                                                                                                                                                                                         | Concurrency test `two_tabs_same_slot_bk08`: fire 2 parallel `createHold` requests with distinct keys for the same user & slot (and same time across 2 outlets); assert exactly 1 succeeds, 1 fails with `422`.                                                                |
| 12  | **Double-click on Pay (same or different key)**                                 | Same `Idempotency-Key` replays existing `gatewayOrderId` (Pattern B). Different key hits partial unique index `UNIQUE ("bookingId") WHERE status IN ('CREATED','PENDING')` on `Payment` and returns the existing active order instead of calling gateway twice.                                                                                                                                                                                    | Concurrency test `double_click_pay`: 10 parallel `POST /payments/orders` calls (both identical keys & distinct keys); assert gateway mock `createOrder` invoked **exactly once**.                                                                                             |
| 13  | **Migration or deploy during an active hold**                                   | M4.1 migrations are **backward-compatible additive migrations** with defaults/backfills for every new `NOT NULL` column, `NOT VALID` → `VALIDATE CONSTRAINT` for new `CHECK`s and `ON DELETE RESTRICT` FKs, a safe `IdempotencyKey` composite PK swap, no column drops/renames, and no `ACCESS EXCLUSIVE` `VACUUM FULL`. Old app pods keep reading/writing existing columns safely during rollout; graceful shutdown drains in-flight txns (≤ 5s). | Migration smoke test: seed active `HELD` / `PAYMENT_PENDING` rows on pre-migration schema, apply new migrations, verify active holds remain valid & sweepable/confirmable with 0 data loss.                                                                                   |
| 14  | **PgBouncer transaction pooling leaks `SET` timeout settings**                  | Booking transactions exclusively use `SET LOCAL lock_timeout / statement_timeout / idle_in_transaction_session_timeout` inside `BEGIN ... COMMIT` (never session-level `SET`).                                                                                                                                                                                                                                                                     | Integration test checking `SHOW lock_timeout` on the pooled connection immediately after a booking txn commits returns default value, not `'2000ms'`.                                                                                                                         |
| 15  | **Two diners simultaneously reschedule A → B and B → A (AB/BA deadlock)**       | Both lock `SlotInventory` in deterministic `id ASC` order (`LEAST(A, B)` then `GREATEST(A, B)`), eliminating circular wait.                                                                                                                                                                                                                                                                                                                        | Concurrency test `reschedule_swap_ab_ba`: 50 parallel pairs swapping Slot A ↔ Slot B simultaneously; assert `0` deadlocks (`40P01`), all counters match bookings.                                                                                                             |
| 16  | **Worker crashes mid-`OutboxEvent` dispatch after external send**               | Outbox lease (`lockedAt + 2m`) recovers stuck `PROCESSING` rows; external providers receive `dedupeKey` (notification receipt / gateway refund idempotency key) so replay does not send duplicate WhatsApp or double-refund.                                                                                                                                                                                                                       | Integration test `outbox_crash_replay_idempotent`: simulate crash post-send pre-ack, advance clock 3 min, re-run relay; assert provider stub deduplicated by `dedupeKey`, row reaches `PUBLISHED`.                                                                            |
| 17  | **Partner lowers `onlineCap` to `0` while `PAYMENT_PENDING` is in flight**      | Reservation checks `onlineCap`; confirmation moves existing `heldCovers → bookedCovers` without re-checking `onlineCap` (honoring the already-allocated hold!), while `newHold` is instantly blocked.                                                                                                                                                                                                                                              | Integration test `online_cap_drop_during_payment`: start deposit hold, partner sets `onlineCap = 0`, confirm payment capture; assert existing booking confirms cleanly, new hold gets `409 SLOT_FULL`, integrity check tags `onlineCap` overrun as info only.                 |
| 18  | **Re-using `Idempotency-Key` with a mutated party size or different booking**   | `requestHash` covers canonical body + concrete path (`bookingId`). Mismatch rejects with `422 IDEMPOTENCY_CONFLICT` before mutating anything.                                                                                                                                                                                                                                                                                                      | Integration test `idempotency_key_body_mismatch`: call `createHold(partySize=2)` with key `K`, then `createHold(partySize=4)` with key `K`; assert `422`, original hold remains `partySize = 2`.                                                                              |
| 19  | **Abuser extends hold forever by restarting payment repeatedly**                | `SlotHold.maxExpiresAt` is fixed at `holdCreatedAt + 20 min` with `CHECK (expiresAt <= maxExpiresAt)` and `extensionCount <= 3`.                                                                                                                                                                                                                                                                                                                   | Unit + integration test `hold_extension_hard_cap`: attempt 5 payment starts/extensions; assert `expiresAt` never exceeds `createdAt + 20 min` and 4th extension is rejected.                                                                                                  |
| 20  | **`BookingEvent` append-only trigger vs `ON DELETE CASCADE` / `User` deletion** | M4 changes `BookingEvent.bookingId` and `Payment.bookingId` FKs to `ON DELETE RESTRICT`, preventing accidental cascading deletes and preserving 8-year financial audit records.                                                                                                                                                                                                                                                                    | Integration test `booking_delete_restricted_with_events`: attempt deleting a `Booking` with `BookingEvent` or `Payment`; assert FK violation, events intact.                                                                                                                  |

---

## 14. Test plan (do not implement yet)

| Test name                                | Level                | Scenario                                                                                                                                                                        | Expected result                                                                                                                                                  |
| ---------------------------------------- | -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `state_machine_exhaustive_matrix`        | unit                 | Test every `(fromStatus, toStatus, actorRole)` pair in the `13 × 13 × 5` matrix                                                                                                 | Matches §3.2 exactly; terminal states allow 0 outgoing transitions                                                                                               |
| `state_machine_refund_paise_math`        | unit                 | Free/deposit `>=24h`, `<24h`, odd paise (`10101`), no-show, partner cancel, `PENDING_PARTNER` withdraw                                                                          | Exact integer paise (`0`, `10101`, refund `5051` / retained `5050` via `Math.ceil`, `0`, `10101`), zero floats                                                   |
| `idempotency_canonical_hash`             | unit                 | Key ordering differences, volatile header differences, value changes                                                                                                            | Same payload hashes identically regardless of key order; body change changes hash                                                                                |
| `booking_code_format_and_alphabet`       | unit                 | Generate 10,000 8-char codes                                                                                                                                                    | All length 8, unambiguous alphabet (no `0`, `O`, `1`, `I`, `L`), unique                                                                                          |
| `hold_extension_math`                    | unit                 | Extension at `t=1m`, `t=7m`, `t=15m`, `t=19m`, `count=3`                                                                                                                        | Clamped to `maxExpiresAt = createdAt + 20m`; rejects when `count >= 3`                                                                                           |
| `fast_path_single_update_hold`           | integration          | Create hold on open slot with Redis disabled                                                                                                                                    | `heldCovers += n`, `Booking HELD`, `SlotHold ACTIVE`, `BookingEvent`, `IdempotencyKey COMPLETED` (no `booking.hold_created` outbox row)                          |
| `lazy_reclaim_unblocks_full_slot`        | integration          | Full slot with 1 expired hold (2 covers); request 2 covers (and separately 4 covers)                                                                                            | 2-cover request reclaims & succeeds; 4-cover request commits reclaim alone & returns `409 SLOT_FULL` with alternatives                                           |
| `sweeper_reclaims_expired_holds`         | integration          | Mix of active, expired `CHECKOUT`, expired `PAYMENT`, expired `PARTNER_APPROVAL` holds                                                                                          | Only expired reclaimed; `PARTNER_APPROVAL` writes `PARTNER_TIMEOUT` & triggers refund outbox if paid                                                             |
| `app_clock_skew_ignored`                 | integration          | Skewed app server `Date.now()` ±1h vs DB UTC clock                                                                                                                              | Hold expiry, cutoff, and cancel window follow Postgres `timezone('UTC', now())`                                                                                  |
| `crash_before_event_rolls_back`          | integration          | Inject error after inventory update, before `BookingEvent`                                                                                                                      | Entire txn rolls back; 0 partial state                                                                                                                           |
| `timeout_retry_replays_response`         | integration          | Retry identical request with same `Idempotency-Key`                                                                                                                             | Original status + body, `Idempotent-Replay: true`, single hold                                                                                                   |
| `idempotency_key_body_mismatch`          | integration          | Same `(userId, endpoint, key)` with different `partySize` or `bookingId`                                                                                                        | `422 IDEMPOTENCY_CONFLICT`, original unaffected                                                                                                                  |
| `idempotency_cross_user_isolation`       | integration          | User A and User B send the exact same `Idempotency-Key` string                                                                                                                  | Both succeed independently with separate bookings                                                                                                                |
| `idempotency_cross_endpoint_isolation`   | integration          | Same user uses key `K` on `POST /holds` then `POST /bookings`                                                                                                                   | Both succeed independently                                                                                                                                       |
| `hold_extension_hard_cap`                | integration          | Repeated payment initiation & grace polls                                                                                                                                       | Never exceeds `createdAt + 20 min` or `extensionCount = 3`                                                                                                       |
| `modify_increase_decrease_reschedule`    | integration          | Increase (+2), decrease (-1), move slot A→B (open & full), 3rd modify rejected, `<2h` rejected                                                                                  | Correct `held`/`booked` deltas, `modificationCount` max 2, `version` increments, old slot preserved when B full                                                  |
| `cancel_policy_windows`                  | integration          | Free `>=2h` / `<2h`, deposit `>=24h` / `<24h`, partner cancel `CONFIRMED` & `CHECKED_IN`                                                                                        | Exact status, `bookedCovers` delta, `Refund` row, `PartnerStrike`, Table Promise ₹500 credit on unseated                                                         |
| `partner_cut_below_booked_rejected`      | integration          | Reduce `totalCovers` below `bookedCovers` and between `booked` & `booked + activeHeld`                                                                                          | `409 CAPACITY_BELOW_BOOKED` / `CAPACITY_BELOW_HELD`; confirmed untouched                                                                                         |
| `partner_mode_switch_preserves_snapshot` | integration          | Hold created as `INSTANT`; partner flips slot to `REQUEST`; diner confirms                                                                                                      | Booking confirms as `INSTANT` (snapshot wins)                                                                                                                    |
| `partner_block_during_checkout`          | integration          | `isBlocked = true` during `HELD` vs `PAYMENT_PENDING` vs `PENDING_PARTNER`                                                                                                      | Matches §7 precedence table exactly                                                                                                                              |
| `online_cap_drop_during_payment`         | integration          | Partner drops `onlineCap = 0` mid-payment                                                                                                                                       | Existing payment confirms; new hold gets `409 SLOT_FULL`                                                                                                         |
| `webhook_signature_and_dedupe`           | integration          | Invalid HMAC, stale timestamp, duplicate `gatewayEventId`                                                                                                                       | `401` on bad sig/stale; `200 OK` no-op on duplicate                                                                                                              |
| `webhook_amount_mismatch`                | integration          | Captured amount `!== Payment.amountPaise`                                                                                                                                       | Does not confirm; webhook marked `FAILED`; `ReconciliationMismatch (AMOUNT_MISMATCH)` created; alert emitted                                                     |
| `webhook_currency_mismatch`              | integration          | Captured currency `!== 'INR'`                                                                                                                                                   | Does not confirm; webhook marked `FAILED`; `ReconciliationMismatch (CURRENCY_MISMATCH)` created; alert emitted                                                   |
| `webhook_order_mismatch`                 | integration          | `gatewayOrderId` or `gatewayPaymentId` does not match `Payment`                                                                                                                 | Does not confirm; webhook marked `FAILED`; `ReconciliationMismatch (ORDER_MISMATCH / PAYMENT_ID_MISMATCH)` created; alert emitted                                |
| `authz_diner_cross_user_isolation`       | integration          | User A attempts to read, modify, or cancel User B's booking                                                                                                                     | Rejected (`403` / `404`), booking & events untouched                                                                                                             |
| `authz_partner_cross_outlet_isolation`   | integration          | Partner of Outlet X attempts to accept, decline, cancel, check in, or edit slots for Outlet Y                                                                                   | Rejected (`403`), outlet Y untouched                                                                                                                             |
| `webhook_out_of_order_and_late`          | integration          | `failed` after `SUCCEEDED`; `captured` after `FAILED`; `captured` after `EXPIRED` (open & full)                                                                                 | Stale ignored; late open rebooks new linked `Booking` + `NOTE` event; late full creates 100% `Refund` + `NOTE` event                                             |
| `reconciler_recovers_missing_webhook`    | integration          | Stuck `PENDING` payment > 10m; gateway stub reports `CAPTURED`                                                                                                                  | Reconciler transitions booking & flags `ReconciliationRun`                                                                                                       |
| `refund_ceiling_enforced`                | integration          | Attempt refunds summing to `amountPaise + 1`                                                                                                                                    | Rejected under `Payment` lock                                                                                                                                    |
| `outbox_crash_replay_idempotent`         | integration          | Crash mid-dispatch, stale lease reclaimed, retry                                                                                                                                | `dedupeKey` prevents duplicate external send; reaches `PUBLISHED`                                                                                                |
| `full_booking_flow_with_redis_down`      | integration          | Disable Redis URL completely                                                                                                                                                    | Full lifecycle + sweeper + BK-08 + integrity pass                                                                                                                |
| `pgbouncer_set_local_isolation`          | integration          | Run booking txn then inspect `SHOW lock_timeout` on reused connection                                                                                                           | Reverts to DB default after commit                                                                                                                               |
| `booking_delete_restricted_with_events`  | integration          | Attempt `DELETE FROM "Booking"` with events/payments                                                                                                                            | Rejected by FK `ON DELETE RESTRICT`                                                                                                                              |
| `integrity_detects_injected_drift`       | integration          | Inject held drift, booked drift, orphan hold, stranded payment, version gap                                                                                                     | Each SQL check in §11.1 flags the exact offending row                                                                                                            |
| `last_cover_race`                        | concurrency          | 50 **distinct users** hold 2 covers on slot with 2 left × **50 iterations** (2,500 trials)                                                                                      | Every iteration: exactly 1 `201`, 49 `409 SLOT_FULL`, `heldCovers = 2`                                                                                           |
| `last_cover_race_same_user`              | concurrency          | 1 user fires 50 parallel holds (distinct keys) on slot with 2 left                                                                                                              | Exactly 1 `201`, 49 rejected (BK-08 / capacity), `heldCovers = 2`                                                                                                |
| `expiry_vs_capture_race`                 | concurrency          | Sweeper vs `payment.captured` webhook at exact expiry boundary × 50 iterations                                                                                                  | Every iteration: confirmed XOR (expired + rebooked/refunded); zero stranded funds                                                                                |
| `sweeper_vs_lazy_reclaim_race`           | concurrency          | Sweeper + 10 parallel `createHold` on full slot with 1 expired hold × 50 iterations                                                                                             | `heldCovers >= 0`, exact 1 `EXPIRED` event, zero double-decrement                                                                                                |
| `modify_vs_cancel_race`                  | concurrency          | Simultaneous `modify` and `cancel` with identical `version` × 30 iterations                                                                                                     | Exactly 1 succeeds, loser gets `409 VERSION_CONFLICT`, zero leaked covers                                                                                        |
| `reschedule_swap_ab_ba`                  | concurrency          | 50 parallel pairs swapping A↔B and B↔A                                                                                                                                          | `0` deadlocks (`40P01`), zero counter drift                                                                                                                      |
| `two_tabs_same_slot_bk08`                | concurrency          | Same user, distinct keys, parallel holds on same slot & overlapping slots across 2 outlets                                                                                      | Exactly 1 succeeds, 1 gets `422 ABUSE_LIMIT_EXCEEDED`                                                                                                            |
| `double_click_pay`                       | concurrency          | 10 parallel `POST /payments/orders` (same & distinct keys)                                                                                                                      | Gateway `createOrder` called exactly **1** time                                                                                                                  |
| `randomized_invariant_property_test`     | concurrency/property | Seeded PRNG fires 500+ randomized ops (hold, extend, expire, sweep, confirm, modify, cancel, block, late webhook, cap edit) across 4 slots & 6 users (repeated across 20 seeds) | After every batch and at end: ALL §11.1 checks return **0 drift**, `0 <= held + booked <= total + tol`, no terminal state reverted, no captured payment stranded |
| `e2e_instant_free_checkout`              | e2e                  | Restaurant slot → `/checkout` → hold countdown → confirm → My Bookings stub/confirmation (mock OTP)                                                                             | Confirmed 8-char code shown, `noindex` on `/checkout`, countdown synced to `serverNow`, slot disappears from widget                                              |
| `e2e_slot_taken_shows_alternatives`      | e2e                  | Two contexts select last slot; A confirms, B clicks confirm                                                                                                                     | B sees plain-language conflict + alternative slots (`BK-12`), zero raw error                                                                                     |
| `e2e_deposit_and_request_modes`          | e2e                  | Fake gateway deposit checkout + partner accept/decline/timeout UI state                                                                                                         | Clear INR deposit/refund copy, 15-min SLA badge, accessible keyboard/focus & axe 0 serious/critical                                                              |

---

## 15. Contention benchmark plan (vs `docs/PERF.md` baseline)

Goal: measure the new **single conditional `UPDATE`** reservation (no `SELECT` before `UPDATE`) directly against the existing `SELECT ... FOR UPDATE` baseline in `docs/PERF.md` on `tablr_scale` (5.04M `SlotInventory` rows, `fillfactor = 75`).

### 15.1 Matrix

Extend `packages/db/prisma/bench-slot-inventory.ts` with a `conditional-update` mode using realistic transaction shape (`SET LOCAL` timeouts + conditional `UPDATE` + `Booking`/`SlotHold`/`BookingEvent`/`OutboxEvent` insert vs counter-only mode for pure apples-to-apples comparison):

| Workers | Hot rows | Txns/worker | Total txns | Compares against                                                                                                               |
| ------- | -------- | ----------- | ---------- | ------------------------------------------------------------------------------------------------------------------------------ |
| 50      | 1        | 40          | 2,000      | Worst-case single flash-sale slot                                                                                              |
| 50      | 5        | 40          | 2,000      | **Direct apples-to-apples vs `docs/PERF.md`** (`1,208.2 txn/s`, p50/p95/p99 `22.31 / 110.81 / 146.94 ms`, waiters `37.0 / 45`) |
| 50      | 50       | 40          | 2,000      | Normal peak Friday dinner spread                                                                                               |
| 200     | 1        | 20          | 4,000      | PRD §13 peak (200 bookings/s) on 1 viral venue                                                                                 |
| 200     | 5        | 20          | 4,000      | PRD §13 peak across 5 hot slots                                                                                                |
| 200     | 50       | 20          | 4,000      | PRD §13 peak across 50 slots (plus optional `400` RPS 2× peak check if separate host available)                                |

Also run **read-side probe** simultaneously (`pg_stat_activity` 10 ms sampler) and check `n_tup_hot_upd / n_tup_upd`, `lock_timeout` (`55P03`) count, deadlock (`40P01`) count, heap delta, and exact `docs/PERF.md` baseline comparison (also run `200`-worker runs through PgBouncer transaction pool `default_pool_size=20–40` vs direct pool so backend-thrashing vs row-lock contention are measured separately!).

### 15.2 Pass criteria

1. **Direct apples-to-apples (50 workers × 5 rows, counter-only):** throughput `>= 1,208.2 txn/s` (expected higher by eliminating 1 round-trip per txn), p95 `<= 110.81 ms`, `0` deadlocks, `0` errors, HOT ratio `>= 95%`.
   - _M4.2 result (target unchanged):_ **MISS** on throughput/p95 (`1,021.5 txn/s`, `p95 136.14 ms`), PASS on deadlocks/errors/HOT (`0`, `0`, `96.5%`). Caused by 3 extra `SET LOCAL` round-trips (`+269 txn/s` when batched) plus `Outlet`/`BlockedDate`/`updatedAt` predicates (`+512 txn/s` when bare). See `docs/PERF.md`.
2. **Full-tx realistic (50 workers × 50 rows):** throughput `>= 200 txn/s` (PRD §13 planning peak), p95 `<= 300 ms` (well under `800 ms` booking write SLA), `0` deadlocks, `0` invariant drift after run. _M4.2 result:_ **PASS** (`713.2 txn/s`, `p95 137.22 ms`, `0` deadlocks/drift).
3. **200 workers × 50 rows (full-tx, pooled):** p95 `<= 800 ms` (PRD §13), `55P03` rate `< 1%`, `0` deadlocks, `0` invariant drift. _M4.2 result (PgBouncer `pool=25`):_ **PASS** (`p95 370.00 ms`, `55P03 = 0%`, `0` deadlocks/drift).
4. **Extreme hotspot (200 workers × 1 row):** **zero** deadlocks, **zero** double-bookings/drift, graceful bounded latency/503 shedding via `lock_timeout = 2000ms` (never unbounded queue collapse!). _M4.2 result (PgBouncer `pool=25`):_ **PASS** (`0` deadlocks/drift/errors, `max 2,189.50 ms`).
5. Any miss on single-laptop Docker hardware is reported honestly in `docs/PERF.md` with bottlenecks isolated (DB CPU vs pool wait vs row-lock wait), never weakened or skipped.

---

## 16. M4 implementation slicing (ordered by risk)

| Slice                                                                                             | Scope                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | Acceptance tests                                                                                                                                                                                                                                                                                                                                                       | Rollback plan                                                                                                                          |
| ------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| **M4.1 — Schema foundation & clock/state-machine core** _(highest risk: migrations & invariants)_ | Backward-compatible additive migrations (defaults/backfills, `NOT VALID` → `VALIDATE` checks & FKs, safe `IdempotencyKey` composite PK swap, standalone `PARTIALLY_REFUNDED` enum migration; **no** column drops/renames) adding `SlotHold`, `OutboxEvent`, `PaymentWebhookEvent`, `ReconciliationRun`/`Mismatch`, `PartnerStrike`, new columns on `SlotInventory`/`Booking`/`BookingEvent`/`IdempotencyKey`/`Payment`/`Refund`/`Outlet`/`User`, FKs to `ON DELETE RESTRICT`. Pure `packages/booking-engine` (`state-machine.ts`, `clock.ts`, refund paise math, booking-code generator). Generator `onlineCap` → `70%` (new rows only). ESLint rule banning direct `Booking.status` updates. | `state_machine_exhaustive_matrix`, `state_machine_refund_paise_math`, `booking_code_format_and_alphabet`, idempotency scope DB tests, `SlotHold` CHECK tests, migration smoke test with active `HELD`/`PAYMENT_PENDING` rows, `booking_delete_restricted_with_events`, `schema.integration.test.ts`.                                                                   | Revert app image; old app ignores additive columns/tables. Forward-fix schema if ever needed (never edit applied migrations).          |
| **M4.2 — Atomic reservation primitive & contention benchmark** _(high risk: locking & perf)_      | `reservation.ts` (conditional `UPDATE`, global lock order helper, `SET LOCAL` timeouts, Prisma `{ maxWait: 2000, timeout: 5000 }`, jittered retry wrapper), `bench-slot-inventory.ts conditional-update` mode, update `docs/PERF.md`.                                                                                                                                                                                                                                                                                                                                                                                                                                                         | `last_cover_race` (50 distinct users × 50), `last_cover_race_same_user`, `fast_path_single_update_hold`, `pgbouncer_set_local_isolation`, full §15 benchmark matrix.                                                                                                                                                                                                   | Pure library + bench script not yet wired to public routes; revert commit cleanly.                                                     |
| **M4.3 — Holds, lazy reclaim, sweeper & live read update**                                        | `holds.ts` (create/extend/abandon), `reclaimExpiredHoldsForSlotLocked`, sweeper worker, `AvailabilityService` expired-hold awareness, `policy.ts`, minimal `enqueueOutbox`, `integrity.ts` checks 1/2/4/7, initial **`randomized_invariant_property_test`** (20 seeds × 300 ops: holds, extend, expire, sweep, abandon). **Note (differs from initial table):** HTTP routes (`POST /v1/bookings/holds`, `DELETE /v1/bookings/holds/[id]`) are deferred until authentication ships before M4.4; `Booking(userId, idempotencyKey)` is the sole duplicate guard in this slice (`IdempotencyKey` table handling arrives in M4.4).                                                                 | `lazy_reclaim_unblocks_full_slot`, `sweeper_reclaims_expired_holds`, `sweeper_vs_lazy_reclaim_race`, `app_clock_skew_ignored`, `hold_extension_hard_cap`, `full_booking_flow_with_redis_down`, `randomized_invariant_property_test` (v1: holds/sweep).                                                                                                                 | Gate hold endpoints behind feature flag `ENABLE_BOOKING_HOLDS`; disable sweeper env flag; active holds drain/reclaim safely.           |
| **M4.4 — Idempotency, confirm, BK-08 & Outbox relay**                                             | `idempotency.ts` (persist 2xx + deterministic failures only), `abuse-limits.ts` (Tier 1 `User` lock), `outbox.ts` (`SKIP LOCKED` relay + fake notification provider for dev/CI), `POST /v1/bookings` (instant free + request submit + withdraw). Extend `randomized_invariant_property_test` (confirm, withdraw, idempotency).                                                                                                                                                                                                                                                                                                                                                                | `timeout_retry_replays_response`, `idempotency_key_body_mismatch`, `idempotency_cross_user_isolation`, `idempotency_cross_endpoint_isolation`, `two_tabs_same_slot_bk08`, `crash_before_event_rolls_back`, `outbox_crash_replay_idempotent`, `authz_diner_cross_user_isolation`, `e2e_instant_free_checkout`, `e2e_slot_taken_shows_alternatives`, property test (v2). | Gate `POST /v1/bookings` behind `ENABLE_BOOKING_CONFIRM`; outbox worker pauses safely leaving `PENDING` rows intact for resume.        |
| **M4.5 — Modify, cancel & partner-side effects**                                                  | `modify-cancel.ts` (party delta, sorted-lock reschedule, reject modify into `REQUEST` or deposit-changing modify, free/penalty/restaurant cancel, Table Promise trigger), partner slot block/cap/mode/stop-sell/accept/decline endpoints with §7 precedence & untouched-row capacity regeneration rule. Extend `randomized_invariant_property_test` (modify, cancel, block, cap edit).                                                                                                                                                                                                                                                                                                        | `modify_increase_decrease_reschedule`, `cancel_policy_windows`, `modify_vs_cancel_race`, `reschedule_swap_ab_ba`, `partner_cut_below_booked_rejected`, `partner_mode_switch_preserves_snapshot`, `partner_block_during_checkout`, `online_cap_drop_during_payment`, `authz_partner_cross_outlet_isolation`, property test (v3).                                        | Feature-flag modify/cancel/partner inventory routes separately; confirmed bookings remain readable & intact.                           |
| **M4.6 — Payments, webhooks, late-capture repair & reconciler** _(can also bridge into M5)_       | Payment adapter interface + deterministic fake gateway, `POST /v1/payments/orders` (Pattern B), `POST /v1/webhooks/payments` (currency/amount/order/paymentId verification), `PaymentWebhookEvent`, §4.6 repair path (`NOTE` events), Refund dispatch via outbox, 15m/daily reconciler. Extend `randomized_invariant_property_test` (late captures, webhooks).                                                                                                                                                                                                                                                                                                                                | `double_click_pay`, `webhook_signature_and_dedupe`, `webhook_amount_mismatch`, `webhook_currency_mismatch`, `webhook_order_mismatch`, `webhook_out_of_order_and_late`, `expiry_vs_capture_race`, `reconciler_recovers_missing_webhook`, `refund_ceiling_enforced`, `e2e_deposit_and_request_modes`, property test (v4).                                                | Gate deposit/prepaid flows behind `ENABLE_ONLINE_PAYMENTS` (falls back to `INSTANT_FREE`/`REQUEST`); keep webhook & reconciler active. |
| **M4.7 — Integrity checker, observability & full property suite**                                 | `integrity.ts` (all 7 SQL queries including amended check #5, 5m/daily runner, audited manual repair CLI), metrics & alert/runbook wiring, full `randomized_invariant_property_test` (20 seeds × 500 ops).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | `integrity_detects_injected_drift`, `randomized_invariant_property_test` (full 20 seeds × 500 ops).                                                                                                                                                                                                                                                                    | Read-only monitoring job; disable cron safely with zero data impact if noisy during tuning.                                            |

> **Status note:** Part A amendments, M4.1, M4.1b, M4.2, M4.2b (`20261221050000`), and M4.3 domain functions (no HTTP routes yet) are complete; authentication gets its own slice before M4.4. M4.4–M4.7 await review.
