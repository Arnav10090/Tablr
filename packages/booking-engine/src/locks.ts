import type { SqlClient } from "./tx.js";

/**
 * Global lock acquisition tier order matching docs/BOOKING_ENGINE.md §2.2.
 * Always acquire locks in strictly ascending tier order, and ascending id order
 * within any tier that touches multiple rows.
 */
export const LOCK_TIER = {
  IDEMPOTENCY_KEY: 0,
  USER: 1,
  SLOT_INVENTORY: 2,
  BOOKING: 3,
  SLOT_HOLD: 4,
  PAYMENT: 5,
  REFUND: 6,
  OFFER: 7,
} as const;

export type LockTier = (typeof LOCK_TIER)[keyof typeof LOCK_TIER];

export type LockedSlotRow = {
  id: string;
  outletId: string;
  startsAt: Date;
  totalCovers: number;
  heldCovers: number;
  bookedCovers: number;
  onlineCap: number;
  overbookingTolerance: number;
  mode: "INSTANT" | "REQUEST";
  isBlocked: boolean;
  isStopSell: boolean;
};

function compareAscii(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

/**
 * Acquires FOR UPDATE row locks on the requested SlotInventory rows in strict
 * unique ascending id order (both deduplicated in JS and ordered in SQL).
 */
export async function lockSlotsInOrder(
  tx: SqlClient,
  ids: readonly string[],
): Promise<LockedSlotRow[]> {
  const uniqueSorted = [...new Set(ids)].sort(compareAscii);
  if (uniqueSorted.length === 0) return [];

  const result = await tx.query<LockedSlotRow>(
    `SELECT
       s.id,
       s."outletId",
       s."startsAt",
       s."totalCovers",
       s."heldCovers",
       s."bookedCovers",
       s."onlineCap",
       s."overbookingTolerance",
       s.mode,
       s."isBlocked",
       s."isStopSell"
     FROM "SlotInventory" s
     WHERE s.id = ANY($1::text[])
     ORDER BY s.id ASC
     FOR UPDATE`,
    [uniqueSorted],
  );
  return result.rows;
}
