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
  USER ||--o{ BOOKING : places
  OUTLET ||--o{ BOOKING : receives
  SLOT_INVENTORY ||--o{ BOOKING : reserves
  BOOKING ||--o{ BOOKING_EVENT : records
  USER ||--o{ IDEMPOTENCY_KEY : owns
  OUTLET ||--o{ REVIEW : receives
```

`User` also owns consent records. Outlets own photos, menu photos, amenities, offers and reviews. Payments and audit entries are recorded separately from listing data.

## Enforced invariants

- A slot is unique for an outlet and UTC start timestamp.
- Blocked dates are unique per outlet and local IST date; inventory generation skips them.
- Held and booked covers cannot be negative; their sum cannot exceed total covers plus overbooking tolerance. Capacity values and tolerance are nonnegative.
- Online booking party size is 1 through 20. Booking version starts at 1 and cannot be lower.
- Booking idempotency keys are unique per user. `IdempotencyKey` stores request hash, replay response and expiry.
- Outlet prices, offer thresholds/caps and payment amounts are integer paise and cannot be negative.
- `BookingEvent` rows require actor, reason code and source. A PostgreSQL trigger rejects updates and deletes.
- Offer redemptions, refunds, settlements, notification delivery state, loyalty points, and audit before/after values have dedicated records.
- Unique indexes keep outlet photos, menu photos, service periods, tables, offers and reviews from duplicating across repeated seed runs.
- GIN trigram indexes support typo tolerant matches for outlet, locality, cuisine, menu-dish and collection names; city/status and outlet/time indexes support discovery and availability lookups.

## Time handling

Database timestamps represent UTC instants. `SlotInventory.startsAt` and `Booking.slotTime` are UTC. Configured service clocks and weekdays use `Asia/Kolkata`; the inventory generator converts IST wall-clock values to UTC using UTC+05:30. UI formatting should use `Intl.DateTimeFormat` with `timeZone: "Asia/Kolkata"`. See `docs/DECISIONS.md`.

## Inventory generation

Run `pnpm db:inventory` to fill a rolling window (default 30 days, supported range 1–90). It creates missing slots from live outlet service periods and table capacities, skips outlet/dates with bookings, and never overwrites existing inventory. A cron or queue worker can invoke the same script. Queue hook: enqueue `generate-inventory-window` with `{ startDate, days, outletId? }` and execute `generateInventoryWindow` from `packages/db/prisma/slot-inventory-generator.ts`.

## Inventory retention

Run `pnpm db:inventory:prune` (configured via `INVENTORY_RETENTION_DAYS`, default `30`, `INVENTORY_RETENTION_BATCH_SIZE`, default `5000`, and `INVENTORY_RETENTION_DRY_RUN`) to delete expired `SlotInventory` rows in bounded batches only when `heldCovers = 0`, `bookedCovers = 0`, and no `Booking` or `BookingEvent` references the row. Queue hook: enqueue `prune-slot-inventory` with `{ retentionDays, batchSize, dryRun? }` and execute `pruneExpiredSlotInventory` from `packages/db/prisma/prune-slot-inventory.ts`. A scheduled workflow is defined in `.github/workflows/inventory-retention.yml` (daily at 03:00 IST, skipped safely when `DATABASE_URL` secret is unset).

`SlotInventory` uses `fillfactor = 75` (`20261221000000_slot_inventory_fillfactor`) to keep counter updates on-page as HOT updates. Table growth math and the monthly partitioning threshold are documented in `docs/DECISIONS.md`.
