# Database schema and enforced invariants

The application uses PostgreSQL through Prisma. Prisma models describe the core entities; SQL migrations add PostgreSQL features and constraints that Prisma does not express directly.

## Entity relationship summary

```mermaid
erDiagram
  CITY ||--o{ OUTLET : contains
  CITY ||--o{ COLLECTION : curates
  RESTAURANT ||--o{ OUTLET : operates
  OUTLET ||--o{ OUTLET_CUISINE : tagged
  CUISINE ||--o{ OUTLET_CUISINE : classifies
  OUTLET ||--o{ SERVICE_PERIOD : serves
  OUTLET ||--o{ BLOCKED_DATE : blocks
  COLLECTION ||--o{ OUTLET_COLLECTION : includes
  OUTLET ||--o{ OUTLET_COLLECTION : selected
  OUTLET ||--o{ DINING_TABLE : owns
  OUTLET ||--o{ SLOT_INVENTORY : publishes
  OUTLET ||--o{ OFFER : advertises
  OUTLET ||--o{ PARTNER_STRIKE : accrues
  USER ||--o{ BOOKING : places
  OUTLET ||--o{ BOOKING : receives
  SLOT_INVENTORY ||--o{ BOOKING : reserves
  SLOT_INVENTORY ||--o{ SLOT_HOLD : holds
  BOOKING ||--o| SLOT_HOLD : owns
  BOOKING ||--o{ BOOKING_EVENT : records
  BOOKING ||--o{ PAYMENT : settles
  PAYMENT ||--o{ REFUND : refunds
  RECONCILIATION_RUN ||--o{ RECONCILIATION_MISMATCH : reports
  USER ||--o{ IDEMPOTENCY_KEY : owns
  OUTLET ||--o{ REVIEW : receives
```

`User` also owns consent records and holds. Outlets own photos, menu photos, amenities, offers, reviews and partner strikes. Payments, refunds, webhook dedupe records (`PaymentWebhookEvent`), transactional outbox events (`OutboxEvent`), reconciliation runs/mismatches, and audit entries are recorded separately from listing data.

## Enforced invariants

- A slot is unique for an outlet and UTC start timestamp.
- Blocked dates are unique per outlet and local IST date; inventory generation skips them.
- Held and booked covers cannot be negative; their sum cannot exceed total covers plus overbooking tolerance (`LEAST(onlineCap, totalCovers + overbookingTolerance)` enforced by reservation/availability reads). Capacity values and tolerance are nonnegative.
- `SlotInventory` includes `isBlocked`, `blockedReason`, `isStopSell`, and `updatedAt` (UTC `TIMESTAMP(3)`), with **no indexes on mutable counter/flag columns** to preserve `fillfactor = 75` HOT updates.
- `Outlet` enforces `freeCancelHours` (`2..48`, default `24`), `maxBookingsPerUserPerDay >= 1` (default `1`), `tablePromiseCreditPaise >= 0` (default `50000`), and `onlineSharePct` (`1..100`, default `70`).
- Online booking party size is 1 through 20. Booking version starts at 1 and cannot be lower. `Booking.bookingCode` is an optional unique 8-character code matching `^[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{8}$` (no `0`, `O`, `1`, `I`, `L`). `Booking.modificationCount` is `0..2`, `specialRequests` is at most 200 characters, `turnMinutes` is `15..360`, `freeCancelHours` is `2..48`, and `depositPaise`/`prepaidAmountPaise` are nonnegative integer paise.
- `BookingEvent` rows require actor, reason code, source, `eventType` (`TRANSITION` | `MODIFIED` | `HOLD_EXTENDED` | `NOTE`), `actorRole`, and `bookingVersion >= 1`. A PostgreSQL trigger rejects updates and deletes. Both `BookingEvent.bookingId` and `Payment.bookingId` use `ON DELETE RESTRICT`.
- `SlotHold` enforces unique `bookingId`, `covers` in `1..20`, `extensionCount` in `0..3`, `expiresAt <= maxExpiresAt`, release consistency (`ACTIVE` requires `releasedAt IS NULL`; non-`ACTIVE` requires `releasedAt IS NOT NULL`), and partial indexes on `status = 'ACTIVE'` only.
- `IdempotencyKey` uses composite primary key `(userId, endpoint, key)` (fixing the earlier global `key` PK), stores `requestHash`, `status` (`IN_PROGRESS` | `COMPLETED` | `FAILED_RETRYABLE`), `statusCode`, `resourceId`, `response`, `leaseExpiresAt`, and `expiresAt`. `Booking(userId, idempotencyKey)` stays unique permanently.
- `Payment` includes `PARTIALLY_REFUNDED` in `PaymentStatus` (added in standalone migration `20261221020000_payment_status_partially_refunded`), enforces `currency = 'INR'`, `0 <= refundedPaise <= amountPaise`, `taxPaise >= 0`, unique `gatewayOrderId`/`gatewayPaymentId`, and partial unique index `Payment_active_order_per_booking_idx` permitting at most one `CREATED`/`PENDING` order per booking.
- `Refund` enforces `status IN ('PENDING', 'SUBMITTED', 'SUCCEEDED', 'FAILED')`, unique `gatewayRefundId`/`idempotencyKey`, nonnegative integer `amountPaise`, and `ON DELETE RESTRICT` FKs to `Payment` and `Booking`.
- `OutboxEvent` enforces unique `dedupeKey`, `status IN ('PENDING', 'PROCESSING', 'PUBLISHED', 'DEAD_LETTER')`, `attempts >= 0`, `maxAttempts >= 1`, and a partial index on `status = 'PENDING'`.
- `PaymentWebhookEvent` uses composite primary key `(gateway, gatewayEventId)` and checks `status IN ('RECEIVED', 'PROCESSED', 'IGNORED', 'FAILED')` and `attempts >= 0`.
- `ReconciliationRun` checks `kind IN ('FAST_PASS', 'DAILY_SETTLEMENT')`, `status IN ('RUNNING', 'COMPLETED', 'FAILED')`, nonnegative counts, and `windowEnd >= windowStart`. `ReconciliationMismatch` checks allowed mismatch kinds (including `AMOUNT_MISMATCH`, `CURRENCY_MISMATCH`, `ORDER_MISMATCH`, `PAYMENT_ID_MISMATCH`), `status IN ('OPEN', 'ACKNOWLEDGED', 'RESOLVED')`, and nonnegative optional amounts.
- `PartnerStrike` records outlet strikes and Table Promise triggers with nonnegative integer `creditPaise` and `ON DELETE RESTRICT` FKs.
- Outlet prices, offer thresholds/caps, deposits, credits, and payment/refund amounts are integer paise and cannot be negative.
- Unique indexes keep outlet photos, menu photos, service periods, tables, offers and reviews from duplicating across repeated seed runs.
- GIN trigram indexes support typo tolerant matches for outlet, locality, cuisine, menu-dish and collection names; city/status and outlet/time indexes support discovery and availability lookups.

## Time handling

Database timestamps remain naive UTC `TIMESTAMP(3)`. `SlotInventory.startsAt` and `Booking.slotTime` are UTC. New booking-engine defaults and SQL clock checks use `timezone('UTC', now())::timestamp(3)` (`getDbUtcNow` in `@tablr/booking-engine`) so comparisons never drift if a session runs in `Asia/Kolkata`. Configured service clocks and weekdays use `Asia/Kolkata`; the inventory generator converts IST wall-clock values to UTC using UTC+05:30. UI formatting uses `Intl.DateTimeFormat` with `timeZone: "Asia/Kolkata"`. See `docs/DECISIONS.md` and `docs/BOOKING_ENGINE.md`.

## Inventory generation

Run `pnpm db:inventory` to fill a rolling window (default 30 days, supported range 1–90). It creates missing slots from live outlet service periods and table capacities with `onlineCap` defaulting to **70%** of `totalCovers` (`Outlet.onlineSharePct`, default `70`) for newly generated rows only, skips outlet/dates with bookings, and never overwrites existing inventory. For the MVP, `totalCovers` is a per-slot pacing limit (covers arriving in that slot) with no cross-slot turn-time decrement. A cron or queue worker can invoke the same script. Queue hook: enqueue `generate-inventory-window` with `{ startDate, days, outletId? }` and execute `generateInventoryWindow` from `packages/db/prisma/slot-inventory-generator.ts`.

## Inventory retention

Run `pnpm db:inventory:prune` (configured via `INVENTORY_RETENTION_DAYS`, default `30`, `INVENTORY_RETENTION_BATCH_SIZE`, default `5000`, and `INVENTORY_RETENTION_DRY_RUN`) to delete expired `SlotInventory` rows in bounded batches only when `heldCovers = 0`, `bookedCovers = 0`, and no `Booking` or `BookingEvent` references the row. Queue hook: enqueue `prune-slot-inventory` with `{ retentionDays, batchSize, dryRun? }` and execute `pruneExpiredSlotInventory` from `packages/db/prisma/prune-slot-inventory.ts`. A scheduled workflow is defined in `.github/workflows/inventory-retention.yml` (daily at 03:00 IST, skipped safely when `DATABASE_URL` secret is unset).

`SlotInventory` uses `fillfactor = 75` (`20261221000000_slot_inventory_fillfactor`) to keep counter updates on-page as HOT updates. Table growth math and the monthly partitioning threshold are documented in `docs/DECISIONS.md`.
