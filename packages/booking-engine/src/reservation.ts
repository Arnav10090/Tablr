import { InvariantViolationError } from "./errors.js";
import type { SqlClient } from "./tx.js";

export type ReservedSlot = {
  id: string;
  outletId: string;
  startsAt: Date;
  mode: "INSTANT" | "REQUEST";
  totalCovers: number;
  onlineCap: number;
  overbookingTolerance: number;
  heldCovers: number;
  bookedCovers: number;
  dbNow: Date;
};

export type SlotCounters = {
  id: string;
  heldCovers: number;
  bookedCovers: number;
};

export type ReservationFailureReason =
  | "NOT_FOUND"
  | "BLOCKED"
  | "STOP_SELL"
  | "OUTLET_NOT_LIVE"
  | "OUT_OF_WINDOW"
  | "FULL";

function assertPositivePartySize(partySize: number): void {
  if (!Number.isInteger(partySize) || partySize < 1 || partySize > 20) {
    throw new RangeError(
      `partySize must be an integer between 1 and 20 (received ${partySize}).`,
    );
  }
}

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
 * Single conditional UPDATE fast path (docs/BOOKING_ENGINE.md §2.1):
 * - No SELECT before UPDATE
 * - No FOR SHARE on Outlet (avoids MultiXact overhead under hot contention)
 * - Uses database UTC clock (timezone('UTC', now())::timestamp(3))
 * - Enforces LEAST(onlineCap, totalCovers + overbookingTolerance)
 *
 * Returns the updated slot row when reserved, or null when capacity, flags,
 * outlet status, blocked date, window, or slot existence prevented reservation.
 * Call diagnoseReservationFailure() AFTER rolling back if null is returned.
 */
export async function reserveCovers(
  tx: SqlClient,
  input: { slotId: string; partySize: number },
): Promise<ReservedSlot | null> {
  assertPositivePartySize(input.partySize);

  const result = await tx.query<{
    id: string;
    outletId: string;
    startsAt: Date | string;
    mode: "INSTANT" | "REQUEST";
    totalCovers: number;
    onlineCap: number;
    overbookingTolerance: number;
    heldCovers: number;
    bookedCovers: number;
    dbNow: Date | string;
  }>(
    `UPDATE "SlotInventory" s
     SET "heldCovers" = s."heldCovers" + $2,
         "updatedAt"  = timezone('UTC', now())::timestamp(3)
     WHERE s.id = $1
       AND s."heldCovers" + s."bookedCovers" + $2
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
       timezone('UTC', now())::timestamp(3) AS "dbNow"`,
    [input.slotId, input.partySize],
  );

  const row = result.rows[0];
  if (!row) return null;
  return {
    id: row.id,
    outletId: row.outletId,
    startsAt: toUtcDate(row.startsAt),
    mode: row.mode,
    totalCovers: Number(row.totalCovers),
    onlineCap: Number(row.onlineCap),
    overbookingTolerance: Number(row.overbookingTolerance),
    heldCovers: Number(row.heldCovers),
    bookedCovers: Number(row.bookedCovers),
    dbNow: toUtcDate(row.dbNow),
  };
}

/**
 * Moves held covers to booked covers atomically on the same SlotInventory row.
 * Zero rows indicates broken counter invariants and throws InvariantViolationError.
 */
export async function confirmHeldToBooked(
  tx: SqlClient,
  input: { slotId: string; partySize: number },
): Promise<SlotCounters> {
  assertPositivePartySize(input.partySize);

  const result = await tx.query<SlotCounters>(
    `UPDATE "SlotInventory"
     SET "heldCovers"   = "heldCovers" - $2,
         "bookedCovers" = "bookedCovers" + $2,
         "updatedAt"    = timezone('UTC', now())::timestamp(3)
     WHERE id = $1
       AND "heldCovers" >= $2
     RETURNING id, "heldCovers", "bookedCovers"`,
    [input.slotId, input.partySize],
  );
  const row = result.rows[0];
  if (!row) {
    throw new InvariantViolationError(
      `Cannot confirm ${input.partySize} held covers on slot ${input.slotId}: insufficient heldCovers or slot missing.`,
    );
  }
  return {
    id: row.id,
    heldCovers: Number(row.heldCovers),
    bookedCovers: Number(row.bookedCovers),
  };
}

/**
 * Releases held covers atomically. Zero rows throws InvariantViolationError.
 */
export async function releaseHeld(
  tx: SqlClient,
  input: { slotId: string; partySize: number },
): Promise<SlotCounters> {
  assertPositivePartySize(input.partySize);

  const result = await tx.query<SlotCounters>(
    `UPDATE "SlotInventory"
     SET "heldCovers" = "heldCovers" - $2,
         "updatedAt"  = timezone('UTC', now())::timestamp(3)
     WHERE id = $1
       AND "heldCovers" >= $2
     RETURNING id, "heldCovers", "bookedCovers"`,
    [input.slotId, input.partySize],
  );
  const row = result.rows[0];
  if (!row) {
    throw new InvariantViolationError(
      `Cannot release ${input.partySize} held covers on slot ${input.slotId}: insufficient heldCovers or slot missing.`,
    );
  }
  return {
    id: row.id,
    heldCovers: Number(row.heldCovers),
    bookedCovers: Number(row.bookedCovers),
  };
}

/**
 * Releases booked covers atomically. Zero rows throws InvariantViolationError.
 */
export async function releaseBooked(
  tx: SqlClient,
  input: { slotId: string; partySize: number },
): Promise<SlotCounters> {
  assertPositivePartySize(input.partySize);

  const result = await tx.query<SlotCounters>(
    `UPDATE "SlotInventory"
     SET "bookedCovers" = "bookedCovers" - $2,
         "updatedAt"    = timezone('UTC', now())::timestamp(3)
     WHERE id = $1
       AND "bookedCovers" >= $2
     RETURNING id, "heldCovers", "bookedCovers"`,
    [input.slotId, input.partySize],
  );
  const row = result.rows[0];
  if (!row) {
    throw new InvariantViolationError(
      `Cannot release ${input.partySize} booked covers on slot ${input.slotId}: insufficient bookedCovers or slot missing.`,
    );
  }
  return {
    id: row.id,
    heldCovers: Number(row.heldCovers),
    bookedCovers: Number(row.bookedCovers),
  };
}

/**
 * Adjusts bookedCovers by a signed integer delta:
 * - delta < 0: guaranteed release; throws InvariantViolationError on 0 rows
 * - delta > 0: conditional capacity check (returns null if slot full/blocked/stop-sell)
 * - delta === 0: reads current counters; throws InvariantViolationError if missing
 */
export async function adjustBooked(
  tx: SqlClient,
  input: { slotId: string; delta: number },
): Promise<SlotCounters | null> {
  if (!Number.isInteger(input.delta)) {
    throw new RangeError(`delta must be an integer (received ${input.delta}).`);
  }

  if (input.delta === 0) {
    const res = await tx.query<SlotCounters>(
      `SELECT id, "heldCovers", "bookedCovers" FROM "SlotInventory" WHERE id = $1`,
      [input.slotId],
    );
    const row = res.rows[0];
    if (!row) {
      throw new InvariantViolationError(`Slot ${input.slotId} not found.`);
    }
    return {
      id: row.id,
      heldCovers: Number(row.heldCovers),
      bookedCovers: Number(row.bookedCovers),
    };
  }

  if (input.delta < 0) {
    const decrement = Math.abs(input.delta);
    const result = await tx.query<SlotCounters>(
      `UPDATE "SlotInventory"
       SET "bookedCovers" = "bookedCovers" - $2,
           "updatedAt"    = timezone('UTC', now())::timestamp(3)
       WHERE id = $1
         AND "bookedCovers" >= $2
       RETURNING id, "heldCovers", "bookedCovers"`,
      [input.slotId, decrement],
    );
    const row = result.rows[0];
    if (!row) {
      throw new InvariantViolationError(
        `Cannot decrement bookedCovers by ${decrement} on slot ${input.slotId}: insufficient bookedCovers or slot missing.`,
      );
    }
    return {
      id: row.id,
      heldCovers: Number(row.heldCovers),
      bookedCovers: Number(row.bookedCovers),
    };
  }

  const result = await tx.query<SlotCounters>(
    `UPDATE "SlotInventory"
     SET "bookedCovers" = "bookedCovers" + $2,
         "updatedAt"    = timezone('UTC', now())::timestamp(3)
     WHERE id = $1
       AND "heldCovers" + "bookedCovers" + $2
           <= LEAST("onlineCap", "totalCovers" + "overbookingTolerance")
       AND "isBlocked" = false
       AND "isStopSell" = false
     RETURNING id, "heldCovers", "bookedCovers"`,
    [input.slotId, input.delta],
  );
  const row = result.rows[0];
  if (!row) return null;
  return {
    id: row.id,
    heldCovers: Number(row.heldCovers),
    bookedCovers: Number(row.bookedCovers),
  };
}

/**
 * Separate read-only failure diagnosis called AFTER the booking transaction rolls back.
 * Never run inside the hot reservation lock transaction.
 */
export async function diagnoseReservationFailure(
  client: SqlClient,
  slotId: string,
): Promise<ReservationFailureReason> {
  const result = await client.query<{
    outletStatus: string;
    isBlocked: boolean;
    isStopSell: boolean;
    dateBlocked: boolean;
    outOfWindow: boolean;
  }>(
    `SELECT
       o.status::text AS "outletStatus",
       s."isBlocked",
       s."isStopSell",
       EXISTS (
         SELECT 1
         FROM "BlockedDate" b
         WHERE b."outletId" = s."outletId"
           AND b.date = (date_trunc('day', s."startsAt" + interval '330 minutes') - interval '330 minutes')
       ) AS "dateBlocked",
       (
         s."startsAt" < timezone('UTC', now())::timestamp(3) + make_interval(mins => o."bookingCutoffMinutes")
         OR s."startsAt" > timezone('UTC', now())::timestamp(3) + make_interval(days => LEAST(90, o."bookingWindowDays"))
       ) AS "outOfWindow"
     FROM "SlotInventory" s
     JOIN "Outlet" o ON o.id = s."outletId"
     WHERE s.id = $1`,
    [slotId],
  );

  const row = result.rows[0];
  if (!row) return "NOT_FOUND";
  if (row.outletStatus !== "LIVE") return "OUTLET_NOT_LIVE";
  if (row.isBlocked || row.dateBlocked) return "BLOCKED";
  if (row.isStopSell) return "STOP_SELL";
  if (row.outOfWindow) return "OUT_OF_WINDOW";
  return "FULL";
}
