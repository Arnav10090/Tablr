import { randomUUID } from "node:crypto";
import { InvariantViolationError } from "./errors.js";
import { lockSlotsInOrder } from "./locks.js";
import { enqueueOutbox } from "./outbox.js";
import { assertTransition } from "./state-machine.js";
import {
  withBookingTransaction,
  type BookingTransactionOptions,
  type SqlClient,
  type SqlPool,
} from "./tx.js";
import type { BookingKind, BookingStatus, HoldKind } from "./types.js";

export type ReclaimSummary = {
  reclaimedCovers: number;
  reclaimedCount: number;
  reclaimedBookingIds: string[];
  reclaimedByKind: Record<HoldKind, number>;
};

export type SweepSummary = {
  slotsProcessed: number;
  reclaimedHolds: number;
  reclaimedCovers: number;
  reclaimedByKind: Record<HoldKind, number>;
  durationMs: number;
};

type LockedExpiredRow = {
  id: string;
  status: BookingStatus;
  version: number;
  partySize: number;
  outletId: string;
  bookingKind: BookingKind;
  holdId: string;
  covers: number;
  kind: HoldKind;
  expiresAt: Date | string;
  dbNow: Date | string;
  hasSucceededPayment: boolean;
};

function toUtcDate(value: Date | string): Date {
  if (value instanceof Date) return new Date(value.getTime());
  const normalized = value.endsWith("Z")
    ? value
    : `${value.replace(" ", "T")}Z`;
  const parsed = new Date(normalized);
  if (Number.isNaN(parsed.getTime())) {
    throw new InvariantViolationError(
      `Invalid UTC timestamp returned by database: ${value}`,
    );
  }
  return parsed;
}

/**
 * Shared expired-hold reclaim helper (docs/BOOKING_ENGINE.md §1.4).
 *
 * Precondition: caller MUST already hold the Tier 2 FOR UPDATE lock on
 * SlotInventory(slotId). Locks Booking rows in ascending id order (Tier 3),
 * then updates SlotHold (Tier 4) re-checking status = 'ACTIVE' and
 * expiresAt <= timezone('UTC', now())::timestamp(3) inside the UPDATE so a
 * competing reclaim or confirmation can never double-decrement.
 *
 * Does NOT decrement SlotInventory.heldCovers; the caller either combines the
 * decrement with a retry reservation UPDATE (lazy reclaim) or subtracts it
 * directly (sweeper).
 */
export async function reclaimExpiredHoldsForSlotLocked(
  tx: SqlClient,
  slotId: string,
  releaseReason: "LAZY_RECLAIM" | "SWEEPER_TIMEOUT",
  source: string,
): Promise<ReclaimSummary> {
  const locked = await tx.query<LockedExpiredRow>(
    `SELECT
       b.id,
       b.status::text AS status,
       b.version,
       b."partySize",
       b."outletId",
       b."bookingKind"::text AS "bookingKind",
       h.id AS "holdId",
       h.covers,
       h.kind::text AS kind,
       h."expiresAt",
       timezone('UTC', now())::timestamp(3) AS "dbNow",
       EXISTS (
         SELECT 1
         FROM "Payment" p
         WHERE p."bookingId" = b.id
           AND p.status = 'SUCCEEDED'
       ) AS "hasSucceededPayment"
     FROM "Booking" b
     JOIN "SlotHold" h ON h."bookingId" = b.id
     WHERE h."inventoryId" = $1
       AND h."status" = 'ACTIVE'
       AND h."expiresAt" <= timezone('UTC', now())::timestamp(3)
     ORDER BY b.id ASC
     FOR UPDATE OF b`,
    [slotId],
  );

  const byBookingId = new Map<string, LockedExpiredRow>();
  const eligibleIds: string[] = [];

  for (const row of locked.rows) {
    if (
      row.status !== "HELD" &&
      row.status !== "PAYMENT_PENDING" &&
      row.status !== "PENDING_PARTNER"
    ) {
      throw new InvariantViolationError(
        `Orphan ACTIVE SlotHold ${row.holdId} references Booking ${row.id} in status ${row.status}.`,
      );
    }
    // Never expire a PAYMENT_PENDING booking that already has a SUCCEEDED payment;
    // leave it for the payment webhook / reconciler pipeline.
    if (row.status === "PAYMENT_PENDING" && row.hasSucceededPayment) {
      continue;
    }
    byBookingId.set(row.id, row);
    eligibleIds.push(row.id);
  }

  const reclaimedByKind: Record<HoldKind, number> = {
    CHECKOUT: 0,
    PAYMENT: 0,
    PARTNER_APPROVAL: 0,
  };

  if (eligibleIds.length === 0) {
    return {
      reclaimedCovers: 0,
      reclaimedCount: 0,
      reclaimedBookingIds: [],
      reclaimedByKind,
    };
  }

  const updatedHolds = await tx.query<{
    id: string;
    bookingId: string;
    covers: number;
    kind: HoldKind;
    dbNow: Date | string;
  }>(
    `UPDATE "SlotHold" h
     SET "status" = 'EXPIRED',
         "releasedAt" = timezone('UTC', now())::timestamp(3),
         "releaseReason" = $2,
         "updatedAt" = timezone('UTC', now())::timestamp(3)
     WHERE h."inventoryId" = $1
       AND h."bookingId" = ANY($3::text[])
       AND h."status" = 'ACTIVE'
       AND h."expiresAt" <= timezone('UTC', now())::timestamp(3)
     RETURNING
       h.id,
       h."bookingId",
       h.covers,
       h.kind::text AS kind,
       timezone('UTC', now())::timestamp(3) AS "dbNow"`,
    [slotId, releaseReason, eligibleIds],
  );

  // Process deterministically in bookingId ASC order.
  const sortedHolds = [...updatedHolds.rows].sort((a, b) =>
    a.bookingId < b.bookingId ? -1 : a.bookingId > b.bookingId ? 1 : 0,
  );

  let reclaimedCovers = 0;
  const reclaimedBookingIds: string[] = [];

  for (const hold of sortedHolds) {
    const booking = byBookingId.get(hold.bookingId);
    if (!booking) {
      throw new InvariantViolationError(
        `Reclaimed hold ${hold.id} missing locked booking ${hold.bookingId}.`,
      );
    }
    const reasonCode =
      hold.kind === "PARTNER_APPROVAL" || booking.status === "PENDING_PARTNER"
        ? "PARTNER_TIMEOUT"
        : booking.status === "PAYMENT_PENDING"
          ? "PAYMENT_HOLD_EXPIRED"
          : "HOLD_EXPIRED";

    const transition = assertTransition(booking.status, "EXPIRED", "SYSTEM", {
      bookingId: booking.id,
      partySize: Number(booking.partySize),
      bookingKind: booking.bookingKind,
      currentVersion: Number(booking.version),
      expectedVersion: Number(booking.version),
      holdStatus: "ACTIVE",
      holdExpiresAt: toUtcDate(booking.expiresAt),
      dbNow: toUtcDate(hold.dbNow),
      hasSucceededPayment: booking.hasSucceededPayment,
      reasonCode,
      source,
      actorId: "system:reclaim",
    });

    const updatedBooking = await tx.query(
      // eslint-disable-next-line tablr/no-direct-booking-status-update -- validated via assertTransition() immediately above
      `UPDATE "Booking"
       SET "status" = 'EXPIRED',
           "version" = $2,
           "expiredAt" = timezone('UTC', now())::timestamp(3),
           "updatedAt" = timezone('UTC', now())::timestamp(3)
       WHERE "id" = $1
         AND "status" = $3::"BookingStatus"
         AND "version" = $4`,
      [
        booking.id,
        transition.nextVersion,
        booking.status,
        Number(booking.version),
      ],
    );
    if (updatedBooking.rowCount !== 1) {
      throw new InvariantViolationError(
        `Expected 1 Booking row updated expiring ${booking.id} from ${booking.status} v${booking.version}, got ${updatedBooking.rowCount}.`,
      );
    }

    const ev = transition.event;
    await tx.query(
      `INSERT INTO "BookingEvent" (
         "id", "bookingId", "fromStatus", "toStatus", "eventType",
         "actorId", "actorRole", "bookingVersion", "reasonCode", "source",
         "correlationId", "metadata"
       ) VALUES (
         $1, $2, $3::"BookingStatus", $4::"BookingStatus", $5::"BookingEventType",
         $6, $7::"ActorRole", $8, $9, $10,
         $11, $12::jsonb
       )`,
      [
        `ev-${randomUUID()}`,
        ev.bookingId,
        ev.fromStatus,
        ev.toStatus,
        ev.eventType,
        ev.actorId,
        ev.actorRole,
        ev.bookingVersion,
        ev.reasonCode,
        ev.source,
        ev.correlationId,
        ev.metadata ? JSON.stringify(ev.metadata) : null,
      ],
    );

    for (const eventType of transition.outboxEvents) {
      await enqueueOutbox(tx, {
        aggregateType: "BOOKING",
        aggregateId: booking.id,
        eventType,
        dedupeKey: `${eventType}:${booking.id}`,
        payload: {
          bookingId: booking.id,
          outletId: booking.outletId,
          inventoryId: slotId,
          reasonCode: ev.reasonCode,
          holdKind: hold.kind,
        },
      });
    }

    const covers = Number(hold.covers);
    reclaimedCovers += covers;
    reclaimedBookingIds.push(booking.id);
    reclaimedByKind[hold.kind] += 1;
  }

  return {
    reclaimedCovers,
    reclaimedCount: reclaimedBookingIds.length,
    reclaimedBookingIds,
    reclaimedByKind,
  };
}

/**
 * Background sweeper job (docs/BOOKING_ENGINE.md §1.4 Path B).
 * Uses the partial index SlotHold_active_expiresAt_idx for unlocked discovery,
 * then executes one short transaction per inventoryId in strict lock order
 * (SlotInventory -> Booking -> SlotHold).
 */
export async function sweepExpiredHolds(
  pool: SqlPool,
  options: {
    limit?: number;
    transactionOptions?: BookingTransactionOptions;
  } = {},
): Promise<SweepSummary> {
  const startedAt = performance.now();
  const limit = options.limit ?? 100;
  if (!Number.isInteger(limit) || limit < 1 || limit > 1000) {
    throw new RangeError(
      `sweep limit must be an integer between 1 and 1000 (received ${limit}).`,
    );
  }

  const discoveryClient = await pool.connect();
  let inventoryIds: string[] = [];
  try {
    const discovered = await discoveryClient.query<{ inventoryId: string }>(
      `SELECT h."inventoryId"
       FROM (
         SELECT "inventoryId", "expiresAt"
         FROM "SlotHold"
         WHERE "status" = 'ACTIVE'
           AND "expiresAt" <= timezone('UTC', now())::timestamp(3)
         ORDER BY "expiresAt" ASC
         LIMIT $1
       ) h
       GROUP BY h."inventoryId"
       ORDER BY h."inventoryId" ASC`,
      [limit],
    );
    inventoryIds = discovered.rows.map((r) => r.inventoryId);
  } finally {
    discoveryClient.release();
  }

  let reclaimedHolds = 0;
  let reclaimedCovers = 0;
  const reclaimedByKind: Record<HoldKind, number> = {
    CHECKOUT: 0,
    PAYMENT: 0,
    PARTNER_APPROVAL: 0,
  };

  for (const inventoryId of inventoryIds) {
    const summary = await withBookingTransaction(
      pool,
      async (tx) => {
        await lockSlotsInOrder(tx, [inventoryId]);
        const res = await reclaimExpiredHoldsForSlotLocked(
          tx,
          inventoryId,
          "SWEEPER_TIMEOUT",
          "hold-sweeper",
        );
        if (res.reclaimedCovers > 0) {
          const dec = await tx.query(
            `UPDATE "SlotInventory"
             SET "heldCovers" = "heldCovers" - $2,
                 "updatedAt" = timezone('UTC', now())::timestamp(3)
             WHERE "id" = $1
               AND "heldCovers" >= $2`,
            [inventoryId, res.reclaimedCovers],
          );
          if (dec.rowCount !== 1) {
            throw new InvariantViolationError(
              `Sweeper failed to decrement ${res.reclaimedCovers} heldCovers on slot ${inventoryId}.`,
            );
          }
        }
        return res;
      },
      options.transactionOptions,
    );

    reclaimedHolds += summary.reclaimedCount;
    reclaimedCovers += summary.reclaimedCovers;
    reclaimedByKind.CHECKOUT += summary.reclaimedByKind.CHECKOUT;
    reclaimedByKind.PAYMENT += summary.reclaimedByKind.PAYMENT;
    reclaimedByKind.PARTNER_APPROVAL +=
      summary.reclaimedByKind.PARTNER_APPROVAL;
  }

  return {
    slotsProcessed: inventoryIds.length,
    reclaimedHolds,
    reclaimedCovers,
    reclaimedByKind,
    durationMs: Number((performance.now() - startedAt).toFixed(2)),
  };
}
