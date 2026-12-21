import { randomUUID } from "node:crypto";
import { generateBookingCode as defaultGenerateBookingCode } from "./booking-code.js";
import {
  DEFAULT_CHECKOUT_HOLD_MINUTES,
  MAX_HOLD_EXTENSION_MINUTES,
} from "./clock.js";
import {
  BookingDomainError,
  BookingNotFoundError,
  ForbiddenError,
  HoldExpiredError,
  InvariantViolationError,
  extractSqlState,
} from "./errors.js";
import { lockSlotsInOrder } from "./locks.js";
import {
  computeHoldAmounts,
  determineBookingKind,
  turnMinutesFor,
  type OfferSelection,
  type TurnTimeOverrides,
} from "./policy.js";
import { reclaimExpiredHoldsForSlotLocked } from "./reclaim.js";
import {
  diagnoseReservationFailure,
  reserveCovers,
  type ReservedSlot,
} from "./reservation.js";
import { assertTransition } from "./state-machine.js";
import {
  withBookingTransaction,
  type BookingTransactionOptions,
  type SqlClient,
  type SqlPool,
} from "./tx.js";
import type {
  ActorRole,
  BookingEventDraft,
  BookingKind,
  BookingStatus,
  HoldKind,
  HoldStatus,
} from "./types.js";

export type BookingActor = {
  role: ActorRole;
  userId: string;
};

export type AlternativeSlot = {
  slotId: string;
  startsAt: Date;
  mode: "INSTANT" | "REQUEST";
  availableCovers: number;
};

export type AbuseLimitKind =
  "OVERLAP" | "MAX_FUTURE" | "PER_OUTLET_DAY" | "SUSPENDED";

export type CreateHoldInput = {
  actor: BookingActor;
  outletId?: string;
  slotId: string;
  partySize: number;
  idempotencyKey: string;
  offerId?: string | null;
  specialRequests?: string | null;
  specialRequestTags?: readonly string[];
  correlationId?: string | null;
  /** Defaults to 8 minutes. Tests may pass <= 0 to seed already-expired holds. */
  holdTtlMinutes?: number;
  /** Hard cap from creation in minutes; defaults to 20 minutes. */
  maxHoldMinutes?: number;
  turnTimeOverrides?: TurnTimeOverrides;
  source?: string;
};

export type CreateHoldDeps = {
  generateBookingCode?: () => string;
  /** Ignored for all timing/expiry/cutoff decisions; database UTC clock always wins. */
  appClock?: () => Date;
  /** Optional fault-injection hook run after reserveCovers and before BookingEvent insert. */
  beforeBookingEventInsert?: (tx: SqlClient) => Promise<void>;
  transactionOptions?: BookingTransactionOptions;
};

export type CreateHoldResult =
  | {
      ok: true;
      bookingId: string;
      bookingCode: string;
      status: "HELD";
      bookingKind: BookingKind;
      version: 1;
      holdId: string;
      holdExpiresAt: Date;
      maxExpiresAt: Date;
      serverNow: Date;
      amountDuePaise: number;
      depositPaise: number;
      prepaidAmountPaise: number;
      turnMinutes: number;
      reclaimedCovers: number;
      policySnapshot: {
        freeCancelHours: number;
        cancellationPolicySnapshot: string;
      };
    }
  | {
      ok: false;
      reason:
        | "SLOT_FULL"
        | "SLOT_BLOCKED"
        | "STOP_SELL"
        | "OUTLET_NOT_LIVE"
        | "OUT_OF_WINDOW"
        | "NOT_FOUND";
      reclaimedCommitted: boolean;
      reclaimedCovers: number;
      alternatives: AlternativeSlot[];
    }
  | {
      ok: false;
      reason: "ABUSE_LIMIT";
      limitKind: AbuseLimitKind;
      reclaimedCommitted: false;
      reclaimedCovers: 0;
    };

export type ExtendHoldResult = {
  bookingId: string;
  status: "PAYMENT_PENDING";
  version: number;
  holdId: string;
  holdKind: "PAYMENT";
  extensionCount: number;
  holdExpiresAt: Date;
  maxExpiresAt: Date;
  serverNow: Date;
};

export type AbandonHoldResult = {
  bookingId: string;
  status: "EXPIRED";
  version: number;
  holdId: string;
  holdStatus: "RELEASED";
  releasedCovers: number;
  serverNow: Date;
};

const MAX_FUTURE_ACTIVE_BOOKINGS = 10;
const NO_SHOW_DEPOSIT_THRESHOLD = 3;
const NO_SHOW_SUSPENSION_THRESHOLD = 5;
const BOOKING_CODE_MAX_RETRIES = 3;
const PAYMENT_EXTENSION_MINUTES = 10;
const MAX_HOLD_EXTENSIONS = 3;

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

function isBookingCodeUniqueViolation(error: unknown): boolean {
  if (extractSqlState(error) !== "23505") return false;
  if (!error || typeof error !== "object") return false;
  const err = error as {
    constraint?: unknown;
    message?: unknown;
    meta?: { target?: unknown; message?: unknown };
  };
  const constraint = typeof err.constraint === "string" ? err.constraint : "";
  const msg = `${typeof err.message === "string" ? err.message : ""} ${typeof err.meta?.message === "string" ? err.meta.message : ""}`;
  return (
    constraint === "Booking_bookingCode_key" ||
    msg.includes("Booking_bookingCode_key") ||
    msg.includes('"bookingCode"') ||
    msg.includes("(bookingCode)")
  );
}

async function insertBookingEventRow(
  tx: SqlClient,
  ev: BookingEventDraft,
): Promise<void> {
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
}

async function fetchAlternativeSlots(
  pool: SqlPool,
  outletId: string,
  excludeSlotId: string,
  referenceStartsAt: Date,
  partySize: number,
  limit = 4,
): Promise<AlternativeSlot[]> {
  const client = await pool.connect();
  try {
    const res = await client.query<{
      id: string;
      startsAt: Date | string;
      mode: "INSTANT" | "REQUEST";
      availableCovers: number;
    }>(
      `SELECT
         s.id,
         s."startsAt",
         s.mode::text AS mode,
         LEAST(
           s."onlineCap" - (s."heldCovers" - COALESCE(eh.expired_held, 0)) - s."bookedCovers",
           s."totalCovers" + s."overbookingTolerance" - (s."heldCovers" - COALESCE(eh.expired_held, 0)) - s."bookedCovers"
         )::int AS "availableCovers"
       FROM "SlotInventory" s
       JOIN "Outlet" o ON o.id = s."outletId"
       LEFT JOIN LATERAL (
         SELECT SUM(h.covers)::int AS expired_held
         FROM "SlotHold" h
         WHERE h."inventoryId" = s.id
           AND h."status" = 'ACTIVE'
           AND h."expiresAt" <= timezone('UTC', now())::timestamp(3)
       ) eh ON true
       WHERE s."outletId" = $1
         AND s.id <> $2
         AND o.status = 'LIVE'
         AND s."isBlocked" = false
         AND s."isStopSell" = false
         AND s."startsAt" >= timezone('UTC', now())::timestamp(3) + make_interval(mins => o."bookingCutoffMinutes")
         AND s."startsAt" <= timezone('UTC', now())::timestamp(3) + make_interval(days => LEAST(90, o."bookingWindowDays"))
         AND (date_trunc('day', s."startsAt" + interval '330 minutes') = date_trunc('day', $3::timestamp(3) + interval '330 minutes'))
         AND NOT EXISTS (
           SELECT 1 FROM "BlockedDate" b
           WHERE b."outletId" = s."outletId"
             AND b.date = (date_trunc('day', s."startsAt" + interval '330 minutes') - interval '330 minutes')
         )
         AND LEAST(
           s."onlineCap" - (s."heldCovers" - COALESCE(eh.expired_held, 0)) - s."bookedCovers",
           s."totalCovers" + s."overbookingTolerance" - (s."heldCovers" - COALESCE(eh.expired_held, 0)) - s."bookedCovers"
         ) >= $4
       ORDER BY ABS(EXTRACT(EPOCH FROM (s."startsAt" - $3::timestamp(3)))) ASC, s."startsAt" ASC
       LIMIT $5`,
      [outletId, excludeSlotId, referenceStartsAt, partySize, limit],
    );
    return res.rows.map((r) => ({
      slotId: r.id,
      startsAt: toUtcDate(r.startsAt),
      mode: r.mode,
      availableCovers: Number(r.availableCovers),
    }));
  } finally {
    client.release();
  }
}

/**
 * Creates a HELD Booking + ACTIVE SlotHold atomically (docs/BOOKING_ENGINE.md §1–§4.1, §9).
 *
 * NOTE (M4.3 scope): The unique constraint Booking(userId, idempotencyKey) is the
 * only duplicate protection in this slice. Full IdempotencyKey table replay/hash
 * handling arrives in M4.4 with HTTP routes.
 *
 * All expiry, cutoff, suspension, and BK-08 timing decisions use the database UTC
 * clock (timezone('UTC', now())::timestamp(3)) exclusively.
 */
export async function createHold(
  pool: SqlPool,
  input: CreateHoldInput,
  deps: CreateHoldDeps = {},
): Promise<CreateHoldResult> {
  if (
    !Number.isInteger(input.partySize) ||
    input.partySize < 1 ||
    input.partySize > 20
  ) {
    throw new RangeError(
      `partySize must be an integer between 1 and 20 (received ${input.partySize}).`,
    );
  }
  if (!input.idempotencyKey || input.idempotencyKey.trim().length === 0) {
    throw new RangeError("idempotencyKey is required.");
  }
  if (input.specialRequests && input.specialRequests.length > 200) {
    throw new RangeError("specialRequests must be at most 200 characters.");
  }
  const ttlMinutes = input.holdTtlMinutes ?? DEFAULT_CHECKOUT_HOLD_MINUTES;
  const maxMinutes = input.maxHoldMinutes ?? MAX_HOLD_EXTENSION_MINUTES;
  if (!Number.isFinite(ttlMinutes) || !Number.isFinite(maxMinutes)) {
    throw new RangeError("holdTtlMinutes and maxHoldMinutes must be finite.");
  }

  const genCode = deps.generateBookingCode ?? defaultGenerateBookingCode;
  const source = input.source ?? "booking-engine:create-hold";

  type TxOutcome =
    | Extract<CreateHoldResult, { ok: true }>
    | {
        ok: false;
        reason: "ABUSE_LIMIT";
        limitKind: AbuseLimitKind;
      }
    | {
        ok: false;
        reason: "SLOT_UNAVAILABLE";
        reclaimedCommitted: boolean;
        reclaimedCovers: number;
        outletId: string;
        startsAt: Date;
      }
    | {
        ok: false;
        reason: "NOT_FOUND";
      };

  const outcome = await withBookingTransaction<TxOutcome>(
    pool,
    async (tx) => {
      // Tier 1: User lock serializes BK-08 quota checks across all restaurants.
      const userRes = await tx.query<{
        id: string;
        bookingSuspendedUntil: Date | string | null;
        dbNow: Date | string;
      }>(
        `SELECT
           id,
           "bookingSuspendedUntil",
           timezone('UTC', now())::timestamp(3) AS "dbNow"
         FROM "User"
         WHERE id = $1
         FOR UPDATE`,
        [input.actor.userId],
      );
      const user = userRes.rows[0];
      if (!user) {
        throw new BookingDomainError("USER_NOT_FOUND", 404, "User not found.");
      }
      const dbNow = toUtcDate(user.dbNow);

      // Unlocked read of slot metadata + outlet policy fields for BK-08 checks.
      const metaRes = await tx.query<{
        slotId: string;
        outletId: string;
        startsAt: Date | string;
        maxPartySize: number;
        maxBookingsPerUserPerDay: number;
        depositPaisePerGuest: number;
        freeCancelHours: number;
        cancellationPolicy: string;
      }>(
        `SELECT
           s.id AS "slotId",
           s."outletId",
           s."startsAt",
           o."maxPartySize",
           o."maxBookingsPerUserPerDay",
           o."depositPaisePerGuest",
           o."freeCancelHours",
           o."cancellationPolicy"
         FROM "SlotInventory" s
         JOIN "Outlet" o ON o.id = s."outletId"
         WHERE s.id = $1`,
        [input.slotId],
      );
      const meta = metaRes.rows[0];
      if (!meta || (input.outletId && meta.outletId !== input.outletId)) {
        return { ok: false, reason: "NOT_FOUND" };
      }
      if (input.partySize > Math.min(20, Number(meta.maxPartySize))) {
        throw new BookingDomainError(
          "INVALID_PARTY_SIZE",
          422,
          `Party size exceeds outlet maximum (${meta.maxPartySize}).`,
        );
      }
      const slotTime = toUtcDate(meta.startsAt);

      // Check suspension via DB UTC clock only.
      if (user.bookingSuspendedUntil !== null) {
        const suspendedUntil = toUtcDate(user.bookingSuspendedUntil);
        if (suspendedUntil.getTime() > dbNow.getTime()) {
          return { ok: false, reason: "ABUSE_LIMIT", limitKind: "SUSPENDED" };
        }
      }

      // Check rolling 90-day NO_SHOW reliability (§11.2).
      const noShowRes = await tx.query<{ noShowCount: number }>(
        `SELECT count(*)::int AS "noShowCount"
         FROM "Booking"
         WHERE "userId" = $1
           AND status = 'NO_SHOW'
           AND COALESCE("noShowAt", "slotTime") >= timezone('UTC', now())::timestamp(3) - interval '90 days'`,
        [input.actor.userId],
      );
      const noShowCount = Number(noShowRes.rows[0]?.noShowCount ?? 0);
      if (noShowCount >= NO_SHOW_SUSPENSION_THRESHOLD) {
        return { ok: false, reason: "ABUSE_LIMIT", limitKind: "SUSPENDED" };
      }
      const userRequiresDeposit = noShowCount >= NO_SHOW_DEPOSIT_THRESHOLD;

      const turnMinutes = turnMinutesFor(
        input.partySize,
        input.turnTimeOverrides,
      );

      // BK-08 checks under Tier 1 User lock. Unexpired holds count; expired holds do not.
      const bk08Res = await tx.query<{
        activeFutureCount: number;
        overlapCount: number;
        outletDayCount: number;
      }>(
        `SELECT
           count(*) FILTER (
             WHERE b."slotTime" > timezone('UTC', now())::timestamp(3)
           )::int AS "activeFutureCount",
           count(*) FILTER (
             WHERE b."slotTime" < ($2::timestamp(3) + make_interval(mins => $3::int))
               AND (b."slotTime" + make_interval(mins => b."turnMinutes")) > $2::timestamp(3)
           )::int AS "overlapCount",
           count(*) FILTER (
             WHERE b."outletId" = $4
               AND b."slotTime" >= (date_trunc('day', $2::timestamp(3) + interval '330 minutes') - interval '330 minutes')
               AND b."slotTime" <  (date_trunc('day', $2::timestamp(3) + interval '330 minutes') - interval '330 minutes' + interval '1 day')
           )::int AS "outletDayCount"
         FROM "Booking" b
         LEFT JOIN "SlotHold" h ON h."bookingId" = b.id
         WHERE b."userId" = $1
           AND (
             b.status IN ('CONFIRMED', 'CHECKED_IN', 'SEATED')
             OR (
               b.status IN ('HELD', 'PAYMENT_PENDING', 'PENDING_PARTNER')
               AND h.status = 'ACTIVE'
               AND h."expiresAt" > timezone('UTC', now())::timestamp(3)
             )
           )`,
        [input.actor.userId, slotTime, turnMinutes, meta.outletId],
      );
      const bk08 = bk08Res.rows[0];
      const activeFutureCount = Number(bk08?.activeFutureCount ?? 0);
      const overlapCount = Number(bk08?.overlapCount ?? 0);
      const outletDayCount = Number(bk08?.outletDayCount ?? 0);

      if (overlapCount >= 1) {
        return { ok: false, reason: "ABUSE_LIMIT", limitKind: "OVERLAP" };
      }
      if (activeFutureCount >= MAX_FUTURE_ACTIVE_BOOKINGS) {
        return { ok: false, reason: "ABUSE_LIMIT", limitKind: "MAX_FUTURE" };
      }
      if (outletDayCount >= Number(meta.maxBookingsPerUserPerDay)) {
        return {
          ok: false,
          reason: "ABUSE_LIMIT",
          limitKind: "PER_OUTLET_DAY",
        };
      }

      // Fast path: single conditional UPDATE without SELECT FOR UPDATE.
      let reserved: ReservedSlot | null = await reserveCovers(tx, {
        slotId: input.slotId,
        partySize: input.partySize,
      });
      let reclaimedCovers = 0;

      // Slow path: lock slot, reclaim expired holds, retry conditional UPDATE once.
      if (!reserved) {
        await lockSlotsInOrder(tx, [input.slotId]);
        const reclaim = await reclaimExpiredHoldsForSlotLocked(
          tx,
          input.slotId,
          "LAZY_RECLAIM",
          "lazy-reclaim",
        );
        reclaimedCovers = reclaim.reclaimedCovers;

        const retryRes = await tx.query<{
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
           SET "heldCovers" = s."heldCovers" - $3 + $2,
               "updatedAt"  = timezone('UTC', now())::timestamp(3)
           WHERE s.id = $1
             AND s."heldCovers" - $3 >= 0
             AND s."heldCovers" - $3 + s."bookedCovers" + $2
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
             s.mode::text AS mode,
             s."totalCovers",
             s."onlineCap",
             s."overbookingTolerance",
             s."heldCovers",
             s."bookedCovers",
             timezone('UTC', now())::timestamp(3) AS "dbNow"`,
          [input.slotId, input.partySize, reclaimedCovers],
        );

        const retryRow = retryRes.rows[0];
        if (retryRow) {
          reserved = {
            id: retryRow.id,
            outletId: retryRow.outletId,
            startsAt: toUtcDate(retryRow.startsAt),
            mode: retryRow.mode,
            totalCovers: Number(retryRow.totalCovers),
            onlineCap: Number(retryRow.onlineCap),
            overbookingTolerance: Number(retryRow.overbookingTolerance),
            heldCovers: Number(retryRow.heldCovers),
            bookedCovers: Number(retryRow.bookedCovers),
            dbNow: toUtcDate(retryRow.dbNow),
          };
        } else {
          // Still full/unavailable: COMMIT any reclaimed holds alone and return typed result.
          if (reclaimedCovers > 0) {
            const dec = await tx.query(
              `UPDATE "SlotInventory"
               SET "heldCovers" = "heldCovers" - $2,
                   "updatedAt" = timezone('UTC', now())::timestamp(3)
               WHERE "id" = $1
                 AND "heldCovers" >= $2`,
              [input.slotId, reclaimedCovers],
            );
            if (dec.rowCount !== 1) {
              throw new InvariantViolationError(
                `Lazy reclaim failed to decrement ${reclaimedCovers} heldCovers on slot ${input.slotId}.`,
              );
            }
          }
          return {
            ok: false,
            reason: "SLOT_UNAVAILABLE",
            reclaimedCommitted: reclaimedCovers > 0,
            reclaimedCovers,
            outletId: meta.outletId,
            startsAt: slotTime,
          };
        }
      }

      // Defensive check: startsAt must match BK-08 metadata.
      if (reserved.startsAt.getTime() !== slotTime.getTime()) {
        throw new InvariantViolationError(
          `Slot ${input.slotId} startsAt changed during hold creation.`,
        );
      }

      // Optional offer resolution.
      let offerSelection: OfferSelection | null = null;
      if (input.offerId) {
        const offerRes = await tx.query<{
          id: string;
          type: "BILL_PERCENT" | "PREPAID_VOUCHER";
          minimumSpendPaise: number;
          active: boolean;
          outletId: string;
          startsAt: Date | string;
          endsAt: Date | string;
        }>(
          `SELECT id, type::text AS type, "minimumSpendPaise", active, "outletId", "startsAt", "endsAt"
           FROM "Offer"
           WHERE id = $1`,
          [input.offerId],
        );
        const offer = offerRes.rows[0];
        if (
          !offer ||
          !offer.active ||
          offer.outletId !== reserved.outletId ||
          toUtcDate(offer.startsAt).getTime() > reserved.dbNow.getTime() ||
          toUtcDate(offer.endsAt).getTime() <= reserved.dbNow.getTime()
        ) {
          throw new BookingDomainError(
            "OFFER_INELIGIBLE",
            422,
            "Selected offer is not active or eligible for this outlet.",
          );
        }
        offerSelection = {
          type: offer.type,
          prepaidAmountPaise:
            offer.type === "PREPAID_VOUCHER"
              ? Number(offer.minimumSpendPaise)
              : undefined,
        };
      }

      const bookingKind = determineBookingKind(
        reserved.mode,
        Number(meta.depositPaisePerGuest),
        userRequiresDeposit,
        offerSelection,
      );
      const amounts = computeHoldAmounts({
        bookingKind,
        partySize: input.partySize,
        outletDepositPerGuest: Number(meta.depositPaisePerGuest),
        offerPrepaidAmountPaise: offerSelection?.prepaidAmountPaise,
        userRequiresDeposit,
      });

      const bookingId = `bk-${randomUUID()}`;
      const holdId = `hl-${randomUUID()}`;
      const transition = assertTransition(null, "HELD", input.actor.role, {
        bookingId,
        partySize: input.partySize,
        bookingKind,
        depositPaise: amounts.depositPaise,
        prepaidAmountPaise: amounts.prepaidAmountPaise,
        slotIsBlocked: false,
        slotIsStopSell: false,
        reasonCode: "HOLD_CREATED",
        source,
        actorId: input.actor.userId,
        correlationId: input.correlationId ?? null,
      });

      // Insert Booking with SAVEPOINT retry on Booking_bookingCode_key collisions.
      let chosenBookingCode = "";
      let inserted = false;
      for (let retry = 0; retry <= BOOKING_CODE_MAX_RETRIES; retry += 1) {
        const candidateCode = genCode();
        const savepointName = `sp_bk_code_${retry}`;
        await tx.query(`SAVEPOINT ${savepointName}`);
        try {
          await tx.query(
            `INSERT INTO "Booking" (
               "id", "bookingCode", "userId", "outletId", "inventoryId", "offerId",
               "bookingKind", "partySize", "turnMinutes", "depositPaise", "prepaidAmountPaise",
               "freeCancelHours", "cancellationPolicySnapshot", "modificationCount",
               "status", "idempotencyKey", "version", "slotTime",
               "specialRequests", "specialRequestTags"
             ) VALUES (
               $1, $2, $3, $4, $5, $6,
               $7::"BookingKind", $8, $9, $10, $11,
               $12, $13, 0,
               'HELD', $14, 1, $15,
               $16, $17::text[]
             )`,
            [
              bookingId,
              candidateCode,
              input.actor.userId,
              reserved.outletId,
              input.slotId,
              input.offerId ?? null,
              bookingKind,
              input.partySize,
              turnMinutes,
              amounts.depositPaise,
              amounts.prepaidAmountPaise,
              Number(meta.freeCancelHours),
              meta.cancellationPolicy,
              input.idempotencyKey,
              reserved.startsAt,
              input.specialRequests ?? null,
              input.specialRequestTags ? [...input.specialRequestTags] : [],
            ],
          );
          await tx.query(`RELEASE SAVEPOINT ${savepointName}`);
          chosenBookingCode = candidateCode;
          inserted = true;
          break;
        } catch (err) {
          await tx.query(`ROLLBACK TO SAVEPOINT ${savepointName}`);
          await tx.query(`RELEASE SAVEPOINT ${savepointName}`);
          if (
            isBookingCodeUniqueViolation(err) &&
            retry < BOOKING_CODE_MAX_RETRIES
          ) {
            continue;
          }
          throw err;
        }
      }
      if (!inserted) {
        throw new InvariantViolationError(
          `Failed to generate unique bookingCode after ${BOOKING_CODE_MAX_RETRIES + 1} attempts.`,
        );
      }

      // Compute hold bounds strictly from database UTC clock (never appClock).
      const holdExpiresAt = new Date(
        reserved.dbNow.getTime() + ttlMinutes * 60_000,
      );
      const maxExpiresAt = new Date(
        Math.max(
          holdExpiresAt.getTime(),
          reserved.dbNow.getTime() + maxMinutes * 60_000,
        ),
      );

      await tx.query(
        `INSERT INTO "SlotHold" (
           "id", "bookingId", "inventoryId", "userId", "covers",
           "kind", "status", "extensionCount", "expiresAt", "maxExpiresAt"
         ) VALUES (
           $1, $2, $3, $4, $5,
           'CHECKOUT', 'ACTIVE', 0, $6, $7
         )`,
        [
          holdId,
          bookingId,
          input.slotId,
          input.actor.userId,
          input.partySize,
          holdExpiresAt,
          maxExpiresAt,
        ],
      );

      if (deps.beforeBookingEventInsert) {
        await deps.beforeBookingEventInsert(tx);
      }

      await insertBookingEventRow(tx, transition.event);

      return {
        ok: true,
        bookingId,
        bookingCode: chosenBookingCode,
        status: "HELD",
        bookingKind,
        version: 1,
        holdId,
        holdExpiresAt,
        maxExpiresAt,
        serverNow: reserved.dbNow,
        amountDuePaise: amounts.amountDuePaise,
        depositPaise: amounts.depositPaise,
        prepaidAmountPaise: amounts.prepaidAmountPaise,
        turnMinutes,
        reclaimedCovers,
        policySnapshot: {
          freeCancelHours: Number(meta.freeCancelHours),
          cancellationPolicySnapshot: meta.cancellationPolicy,
        },
      };
    },
    deps.transactionOptions,
  );

  if (outcome.ok) return outcome;
  if (outcome.reason === "ABUSE_LIMIT") {
    return {
      ok: false,
      reason: "ABUSE_LIMIT",
      limitKind: outcome.limitKind,
      reclaimedCommitted: false,
      reclaimedCovers: 0,
    };
  }
  if (outcome.reason === "NOT_FOUND") {
    return {
      ok: false,
      reason: "NOT_FOUND",
      reclaimedCommitted: false,
      reclaimedCovers: 0,
      alternatives: [],
    };
  }

  // Separate read AFTER commit for diagnosis + alternatives (never under row lock).
  const diagClient = await pool.connect();
  let diagnosedReason:
    | "SLOT_FULL"
    | "SLOT_BLOCKED"
    | "STOP_SELL"
    | "OUTLET_NOT_LIVE"
    | "OUT_OF_WINDOW"
    | "NOT_FOUND" = "SLOT_FULL";
  try {
    const rawReason = await diagnoseReservationFailure(
      diagClient,
      input.slotId,
    );
    if (rawReason === "BLOCKED") diagnosedReason = "SLOT_BLOCKED";
    else if (rawReason === "FULL") diagnosedReason = "SLOT_FULL";
    else diagnosedReason = rawReason;
  } finally {
    diagClient.release();
  }

  const alternatives = await fetchAlternativeSlots(
    pool,
    outcome.outletId,
    input.slotId,
    outcome.startsAt,
    input.partySize,
  );
  return {
    ok: false,
    reason: diagnosedReason,
    reclaimedCommitted: outcome.reclaimedCommitted,
    reclaimedCovers: outcome.reclaimedCovers,
    alternatives,
  };
}

/**
 * Transitions HELD -> PAYMENT_PENDING and extends SlotHold to PAYMENT kind
 * per docs/BOOKING_ENGINE.md §4.5:
 *   expiresAt = LEAST(GREATEST(expiresAt, dbNow + 10 min), maxExpiresAt)
 *   extensionCount <= 3
 */
export async function extendHoldForPayment(
  pool: SqlPool,
  input: {
    actor: BookingActor;
    bookingId: string;
    expectedVersion: number;
    correlationId?: string | null;
    source?: string;
  },
  deps: {
    transactionOptions?: BookingTransactionOptions;
  } = {},
): Promise<ExtendHoldResult> {
  const source = input.source ?? "booking-engine:extend-hold-payment";

  return withBookingTransaction(
    pool,
    async (tx) => {
      // Lookup inventoryId to honor global lock order: SlotInventory -> Booking -> SlotHold.
      const lookup = await tx.query<{
        inventoryId: string;
        userId: string;
      }>(`SELECT "inventoryId", "userId" FROM "Booking" WHERE id = $1`, [
        input.bookingId,
      ]);
      const meta = lookup.rows[0];
      if (!meta) {
        throw new BookingNotFoundError();
      }
      if (input.actor.role === "DINER" && meta.userId !== input.actor.userId) {
        throw new ForbiddenError();
      }

      await lockSlotsInOrder(tx, [meta.inventoryId]);

      const lockedRes = await tx.query<{
        id: string;
        userId: string;
        inventoryId: string;
        partySize: number;
        bookingKind: BookingKind;
        depositPaise: number;
        prepaidAmountPaise: number;
        status: BookingStatus;
        version: number;
        holdId: string;
        holdStatus: HoldStatus;
        holdKind: HoldKind;
        extensionCount: number;
        expiresAt: Date | string;
        maxExpiresAt: Date | string;
        dbNow: Date | string;
      }>(
        `SELECT
           b.id,
           b."userId",
           b."inventoryId",
           b."partySize",
           b."bookingKind"::text AS "bookingKind",
           b."depositPaise",
           b."prepaidAmountPaise",
           b.status::text AS status,
           b.version,
           h.id AS "holdId",
           h.status::text AS "holdStatus",
           h.kind::text AS "holdKind",
           h."extensionCount",
           h."expiresAt",
           h."maxExpiresAt",
           timezone('UTC', now())::timestamp(3) AS "dbNow"
         FROM "Booking" b
         JOIN "SlotHold" h ON h."bookingId" = b.id
         WHERE b.id = $1
         FOR UPDATE OF b`,
        [input.bookingId],
      );
      const row = lockedRes.rows[0];
      if (!row) {
        throw new BookingNotFoundError();
      }
      if (input.actor.role === "DINER" && row.userId !== input.actor.userId) {
        throw new ForbiddenError();
      }

      const dbNow = toUtcDate(row.dbNow);
      const expiresAt = toUtcDate(row.expiresAt);
      if (
        row.holdStatus !== "ACTIVE" ||
        expiresAt.getTime() <= dbNow.getTime()
      ) {
        throw new HoldExpiredError();
      }
      if (Number(row.extensionCount) >= MAX_HOLD_EXTENSIONS) {
        throw new BookingDomainError(
          "HOLD_EXTENSION_LIMIT",
          422,
          "Maximum hold extensions reached.",
        );
      }

      const transition = assertTransition(
        row.status,
        "PAYMENT_PENDING",
        input.actor.role,
        {
          bookingId: row.id,
          partySize: Number(row.partySize),
          bookingKind: row.bookingKind,
          depositPaise: Number(row.depositPaise),
          prepaidAmountPaise: Number(row.prepaidAmountPaise),
          currentVersion: Number(row.version),
          expectedVersion: input.expectedVersion,
          holdStatus: row.holdStatus,
          holdExpiresAt: expiresAt,
          dbNow,
          reasonCode: "PAYMENT_INITIATED",
          source,
          actorId: input.actor.userId,
          correlationId: input.correlationId ?? null,
        },
      );

      const extendedHoldRes = await tx.query<{
        expiresAt: Date | string;
        maxExpiresAt: Date | string;
        extensionCount: number;
        dbNow: Date | string;
      }>(
        `UPDATE "SlotHold" h
         SET "kind" = 'PAYMENT',
             "extensionCount" = h."extensionCount" + 1,
             "expiresAt" = LEAST(
               GREATEST(h."expiresAt", timezone('UTC', now())::timestamp(3) + make_interval(mins => $2::int)),
               h."maxExpiresAt"
             ),
             "updatedAt" = timezone('UTC', now())::timestamp(3)
         WHERE h."bookingId" = $1
           AND h."status" = 'ACTIVE'
           AND h."expiresAt" > timezone('UTC', now())::timestamp(3)
           AND h."extensionCount" < $3
         RETURNING
           h."expiresAt",
           h."maxExpiresAt",
           h."extensionCount",
           timezone('UTC', now())::timestamp(3) AS "dbNow"`,
        [row.id, PAYMENT_EXTENSION_MINUTES, MAX_HOLD_EXTENSIONS],
      );
      const extHold = extendedHoldRes.rows[0];
      if (!extHold) {
        throw new HoldExpiredError(
          "Hold expired or reached extension cap before payment start.",
        );
      }

      const bkRes = await tx.query(
        // eslint-disable-next-line tablr/no-direct-booking-status-update -- validated via assertTransition() immediately above
        `UPDATE "Booking"
         SET "status" = 'PAYMENT_PENDING',
             "version" = $2,
             "updatedAt" = timezone('UTC', now())::timestamp(3)
         WHERE "id" = $1
           AND "status" = 'HELD'
           AND "version" = $3`,
        [row.id, transition.nextVersion, Number(row.version)],
      );
      if (bkRes.rowCount !== 1) {
        throw new InvariantViolationError(
          `Expected 1 Booking row updated for extendHoldForPayment(${row.id}).`,
        );
      }

      await insertBookingEventRow(tx, transition.event);

      return {
        bookingId: row.id,
        status: "PAYMENT_PENDING",
        version: transition.nextVersion,
        holdId: row.holdId,
        holdKind: "PAYMENT",
        extensionCount: Number(extHold.extensionCount),
        holdExpiresAt: toUtcDate(extHold.expiresAt),
        maxExpiresAt: toUtcDate(extHold.maxExpiresAt),
        serverNow: toUtcDate(extHold.dbNow),
      };
    },
    deps.transactionOptions,
  );
}

/**
 * Transitions HELD -> EXPIRED with reasonCode DINER_ABANDONED, marks SlotHold
 * RELEASED, and decrements SlotInventory.heldCovers atomically.
 * Enforces ownership (DINER may only abandon their own booking).
 */
export async function abandonHold(
  pool: SqlPool,
  input: {
    actor: BookingActor;
    bookingId: string;
    expectedVersion: number;
    correlationId?: string | null;
    source?: string;
  },
  deps: {
    transactionOptions?: BookingTransactionOptions;
  } = {},
): Promise<AbandonHoldResult> {
  const source = input.source ?? "booking-engine:abandon-hold";

  return withBookingTransaction(
    pool,
    async (tx) => {
      const lookup = await tx.query<{
        inventoryId: string;
        userId: string;
      }>(`SELECT "inventoryId", "userId" FROM "Booking" WHERE id = $1`, [
        input.bookingId,
      ]);
      const meta = lookup.rows[0];
      if (!meta) {
        throw new BookingNotFoundError();
      }
      if (input.actor.role === "DINER" && meta.userId !== input.actor.userId) {
        throw new ForbiddenError();
      }

      await lockSlotsInOrder(tx, [meta.inventoryId]);

      const lockedRes = await tx.query<{
        id: string;
        userId: string;
        inventoryId: string;
        partySize: number;
        bookingKind: BookingKind;
        status: BookingStatus;
        version: number;
        holdId: string;
        holdStatus: HoldStatus;
        holdCovers: number;
        expiresAt: Date | string;
        dbNow: Date | string;
      }>(
        `SELECT
           b.id,
           b."userId",
           b."inventoryId",
           b."partySize",
           b."bookingKind"::text AS "bookingKind",
           b.status::text AS status,
           b.version,
           h.id AS "holdId",
           h.status::text AS "holdStatus",
           h.covers AS "holdCovers",
           h."expiresAt",
           timezone('UTC', now())::timestamp(3) AS "dbNow"
         FROM "Booking" b
         JOIN "SlotHold" h ON h."bookingId" = b.id
         WHERE b.id = $1
         FOR UPDATE OF b`,
        [input.bookingId],
      );
      const row = lockedRes.rows[0];
      if (!row) {
        throw new BookingNotFoundError();
      }
      if (input.actor.role === "DINER" && row.userId !== input.actor.userId) {
        throw new ForbiddenError();
      }

      const dbNow = toUtcDate(row.dbNow);
      const transition = assertTransition(
        row.status,
        "EXPIRED",
        input.actor.role,
        {
          bookingId: row.id,
          partySize: Number(row.partySize),
          bookingKind: row.bookingKind,
          currentVersion: Number(row.version),
          expectedVersion: input.expectedVersion,
          holdStatus: row.holdStatus,
          holdExpiresAt: toUtcDate(row.expiresAt),
          dbNow,
          reasonCode: "DINER_ABANDONED",
          dinerAbandoned: true,
          source,
          actorId: input.actor.userId,
          correlationId: input.correlationId ?? null,
        },
      );

      const releasedHoldRes = await tx.query<{
        covers: number;
        dbNow: Date | string;
      }>(
        `UPDATE "SlotHold" h
         SET "status" = 'RELEASED',
             "releasedAt" = timezone('UTC', now())::timestamp(3),
             "releaseReason" = 'DINER_ABANDONED',
             "updatedAt" = timezone('UTC', now())::timestamp(3)
         WHERE h."bookingId" = $1
           AND h."status" = 'ACTIVE'
         RETURNING h.covers, timezone('UTC', now())::timestamp(3) AS "dbNow"`,
        [row.id],
      );
      const releasedHold = releasedHoldRes.rows[0];
      if (!releasedHold) {
        throw new HoldExpiredError("Hold is no longer active.");
      }

      const covers = Number(releasedHold.covers);
      const dec = await tx.query(
        `UPDATE "SlotInventory"
         SET "heldCovers" = "heldCovers" - $2,
             "updatedAt" = timezone('UTC', now())::timestamp(3)
         WHERE "id" = $1
           AND "heldCovers" >= $2`,
        [row.inventoryId, covers],
      );
      if (dec.rowCount !== 1) {
        throw new InvariantViolationError(
          `Cannot release ${covers} heldCovers on slot ${row.inventoryId} while abandoning ${row.id}.`,
        );
      }

      const bkRes = await tx.query(
        // eslint-disable-next-line tablr/no-direct-booking-status-update -- validated via assertTransition() immediately above
        `UPDATE "Booking"
         SET "status" = 'EXPIRED',
             "version" = $2,
             "expiredAt" = timezone('UTC', now())::timestamp(3),
             "updatedAt" = timezone('UTC', now())::timestamp(3)
         WHERE "id" = $1
           AND "status" = 'HELD'
           AND "version" = $3`,
        [row.id, transition.nextVersion, Number(row.version)],
      );
      if (bkRes.rowCount !== 1) {
        throw new InvariantViolationError(
          `Expected 1 Booking row updated for abandonHold(${row.id}).`,
        );
      }

      await insertBookingEventRow(tx, transition.event);

      return {
        bookingId: row.id,
        status: "EXPIRED",
        version: transition.nextVersion,
        holdId: row.holdId,
        holdStatus: "RELEASED",
        releasedCovers: covers,
        serverNow: toUtcDate(releasedHold.dbNow),
      };
    },
    deps.transactionOptions,
  );
}
