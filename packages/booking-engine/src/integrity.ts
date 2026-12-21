import type { SqlClient } from "./tx.js";

export type HeldCoversDriftRow = {
  id: string;
  heldCovers: number;
  expectedHeld: number;
};

export type BookedCoversDriftRow = {
  id: string;
  bookedCovers: number;
  expectedBooked: number;
};

export type OrphanHoldRow = {
  id: string;
  bookingId: string;
  holdStatus: string;
  bookingStatus: string;
  covers: number;
  partySize: number;
  inventoryId: string;
  bookingInventoryId: string;
};

export type BookingEventVersionGapRow = {
  id: string;
  version: number;
  maxEventVersion: number;
  mutationEventCount: number;
};

export type IntegrityReport = {
  ok: boolean;
  heldCoversDrift: HeldCoversDriftRow[];
  bookedCoversDrift: BookedCoversDriftRow[];
  orphanOrMismatchedHolds: OrphanHoldRow[];
  bookingEventVersionGaps: BookingEventVersionGapRow[];
};

/**
 * Read-only integrity check #1 (docs/BOOKING_ENGINE.md §11.1):
 * SlotInventory.heldCovers must equal SUM(SlotHold.covers WHERE status = 'ACTIVE').
 */
export async function checkHeldCoversDrift(
  client: SqlClient,
  inventoryIds?: readonly string[],
): Promise<HeldCoversDriftRow[]> {
  if (inventoryIds && inventoryIds.length === 0) return [];
  const res = inventoryIds
    ? await client.query<HeldCoversDriftRow>(
        `SELECT s.id, s."heldCovers", COALESCE(h.active_covers, 0)::int AS "expectedHeld"
         FROM "SlotInventory" s
         LEFT JOIN (
           SELECT "inventoryId", SUM(covers)::int AS active_covers
           FROM "SlotHold"
           WHERE status = 'ACTIVE' AND "inventoryId" = ANY($1::text[])
           GROUP BY "inventoryId"
         ) h ON h."inventoryId" = s.id
         WHERE s.id = ANY($1::text[])
           AND s."heldCovers" <> COALESCE(h.active_covers, 0)
         ORDER BY s.id ASC`,
        [inventoryIds],
      )
    : await client.query<HeldCoversDriftRow>(
        `SELECT s.id, s."heldCovers", COALESCE(h.active_covers, 0)::int AS "expectedHeld"
         FROM "SlotInventory" s
         LEFT JOIN (
           SELECT "inventoryId", SUM(covers)::int AS active_covers
           FROM "SlotHold"
           WHERE status = 'ACTIVE'
           GROUP BY "inventoryId"
         ) h ON h."inventoryId" = s.id
         WHERE s."heldCovers" <> COALESCE(h.active_covers, 0)
         ORDER BY s.id ASC`,
      );
  return res.rows.map((r) => ({
    id: r.id,
    heldCovers: Number(r.heldCovers),
    expectedHeld: Number(r.expectedHeld),
  }));
}

/**
 * Read-only integrity check #2 (docs/BOOKING_ENGINE.md §11.1):
 * SlotInventory.bookedCovers must equal SUM(Booking.partySize) for committed statuses.
 */
export async function checkBookedCoversDrift(
  client: SqlClient,
  inventoryIds?: readonly string[],
): Promise<BookedCoversDriftRow[]> {
  if (inventoryIds && inventoryIds.length === 0) return [];
  const res = inventoryIds
    ? await client.query<BookedCoversDriftRow>(
        `SELECT s.id, s."bookedCovers", COALESCE(b.committed_covers, 0)::int AS "expectedBooked"
         FROM "SlotInventory" s
         LEFT JOIN (
           SELECT "inventoryId", SUM("partySize")::int AS committed_covers
           FROM "Booking"
           WHERE status IN ('CONFIRMED', 'CHECKED_IN', 'SEATED', 'COMPLETED', 'NO_SHOW')
             AND "inventoryId" = ANY($1::text[])
           GROUP BY "inventoryId"
         ) b ON b."inventoryId" = s.id
         WHERE s.id = ANY($1::text[])
           AND s."bookedCovers" <> COALESCE(b.committed_covers, 0)
         ORDER BY s.id ASC`,
        [inventoryIds],
      )
    : await client.query<BookedCoversDriftRow>(
        `SELECT s.id, s."bookedCovers", COALESCE(b.committed_covers, 0)::int AS "expectedBooked"
         FROM "SlotInventory" s
         LEFT JOIN (
           SELECT "inventoryId", SUM("partySize")::int AS committed_covers
           FROM "Booking"
           WHERE status IN ('CONFIRMED', 'CHECKED_IN', 'SEATED', 'COMPLETED', 'NO_SHOW')
           GROUP BY "inventoryId"
         ) b ON b."inventoryId" = s.id
         WHERE s."bookedCovers" <> COALESCE(b.committed_covers, 0)
         ORDER BY s.id ASC`,
      );
  return res.rows.map((r) => ({
    id: r.id,
    bookedCovers: Number(r.bookedCovers),
    expectedBooked: Number(r.expectedBooked),
  }));
}

/**
 * Read-only integrity check #4 (docs/BOOKING_ENGINE.md §11.1):
 * Flags orphan ACTIVE holds on non-holding bookings and cover/slot mismatches.
 */
export async function checkOrphanOrMismatchedHolds(
  client: SqlClient,
  inventoryIds?: readonly string[],
): Promise<OrphanHoldRow[]> {
  if (inventoryIds && inventoryIds.length === 0) return [];
  const res = inventoryIds
    ? await client.query<OrphanHoldRow>(
        `SELECT
           h.id,
           h."bookingId",
           h.status::text AS "holdStatus",
           b.status::text AS "bookingStatus",
           h.covers,
           b."partySize",
           h."inventoryId",
           b."inventoryId" AS "bookingInventoryId"
         FROM "SlotHold" h
         JOIN "Booking" b ON b.id = h."bookingId"
         WHERE (h."inventoryId" = ANY($1::text[]) OR b."inventoryId" = ANY($1::text[]))
           AND (
             (h.status = 'ACTIVE' AND b.status NOT IN ('HELD', 'PAYMENT_PENDING', 'PENDING_PARTNER'))
             OR h.covers <> b."partySize"
             OR h."inventoryId" <> b."inventoryId"
           )
         ORDER BY h.id ASC`,
        [inventoryIds],
      )
    : await client.query<OrphanHoldRow>(
        `SELECT
           h.id,
           h."bookingId",
           h.status::text AS "holdStatus",
           b.status::text AS "bookingStatus",
           h.covers,
           b."partySize",
           h."inventoryId",
           b."inventoryId" AS "bookingInventoryId"
         FROM "SlotHold" h
         JOIN "Booking" b ON b.id = h."bookingId"
         WHERE (h.status = 'ACTIVE' AND b.status NOT IN ('HELD', 'PAYMENT_PENDING', 'PENDING_PARTNER'))
            OR h.covers <> b."partySize"
            OR h."inventoryId" <> b."inventoryId"
         ORDER BY h.id ASC`,
      );
  return res.rows.map((r) => ({
    ...r,
    covers: Number(r.covers),
    partySize: Number(r.partySize),
  }));
}

/**
 * Read-only integrity check #7 (docs/BOOKING_ENGINE.md §11.1):
 * Verifies MAX(BookingEvent.bookingVersion) == Booking.version and that every
 * version 1..Booking.version has a TRANSITION or MODIFIED event (no gaps).
 */
export async function checkBookingEventVersionGaps(
  client: SqlClient,
  bookingIds?: readonly string[],
): Promise<BookingEventVersionGapRow[]> {
  if (bookingIds && bookingIds.length === 0) return [];
  const res = bookingIds
    ? await client.query<BookingEventVersionGapRow>(
        `SELECT
           b.id,
           b.version,
           COALESCE(MAX(e."bookingVersion"), 0)::int AS "maxEventVersion",
           COUNT(DISTINCT e."bookingVersion") FILTER (
             WHERE e."eventType" IN ('TRANSITION', 'MODIFIED')
           )::int AS "mutationEventCount"
         FROM "Booking" b
         LEFT JOIN "BookingEvent" e ON e."bookingId" = b.id
         WHERE b.id = ANY($1::text[])
         GROUP BY b.id, b.version
         HAVING COALESCE(MAX(e."bookingVersion"), 0) <> b.version
             OR COUNT(DISTINCT e."bookingVersion") FILTER (
                  WHERE e."eventType" IN ('TRANSITION', 'MODIFIED')
                ) <> b.version
         ORDER BY b.id ASC`,
        [bookingIds],
      )
    : await client.query<BookingEventVersionGapRow>(
        `SELECT
           b.id,
           b.version,
           COALESCE(MAX(e."bookingVersion"), 0)::int AS "maxEventVersion",
           COUNT(DISTINCT e."bookingVersion") FILTER (
             WHERE e."eventType" IN ('TRANSITION', 'MODIFIED')
           )::int AS "mutationEventCount"
         FROM "Booking" b
         LEFT JOIN "BookingEvent" e ON e."bookingId" = b.id
         GROUP BY b.id, b.version
         HAVING COALESCE(MAX(e."bookingVersion"), 0) <> b.version
             OR COUNT(DISTINCT e."bookingVersion") FILTER (
                  WHERE e."eventType" IN ('TRANSITION', 'MODIFIED')
                ) <> b.version
         ORDER BY b.id ASC`,
      );
  return res.rows.map((r) => ({
    id: r.id,
    version: Number(r.version),
    maxEventVersion: Number(r.maxEventVersion),
    mutationEventCount: Number(r.mutationEventCount),
  }));
}

export async function runHoldIntegrityChecks(
  client: SqlClient,
  scope: {
    inventoryIds?: readonly string[];
    bookingIds?: readonly string[];
  } = {},
): Promise<IntegrityReport> {
  // Run sequentially on a single SqlClient to avoid pg pipelining deprecation warnings.
  const heldCoversDrift = await checkHeldCoversDrift(
    client,
    scope.inventoryIds,
  );
  const bookedCoversDrift = await checkBookedCoversDrift(
    client,
    scope.inventoryIds,
  );
  const orphanOrMismatchedHolds = await checkOrphanOrMismatchedHolds(
    client,
    scope.inventoryIds,
  );
  const bookingEventVersionGaps = await checkBookingEventVersionGaps(
    client,
    scope.bookingIds,
  );
  const ok =
    heldCoversDrift.length === 0 &&
    bookedCoversDrift.length === 0 &&
    orphanOrMismatchedHolds.length === 0 &&
    bookingEventVersionGaps.length === 0;
  return {
    ok,
    heldCoversDrift,
    bookedCoversDrift,
    orphanOrMismatchedHolds,
    bookingEventVersionGaps,
  };
}
