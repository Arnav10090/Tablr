import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import {
  ACTOR_ROLES,
  BOOKING_STATUSES,
  InvalidTransitionError,
  TERMINAL_BOOKING_STATUSES,
  TRANSITION_RULES,
  VersionConflictError,
  assertTransition,
  buildNoteEvent,
  canTransition,
} from "../src/index.js";
import type {
  ActorRole,
  BookingStatus,
  TransitionContext,
} from "../src/index.js";

const BASE_TIME = new Date("2026-12-21T10:00:00.000Z");
const FUTURE_EXPIRY = new Date("2026-12-21T10:08:00.000Z");
const PAST_EXPIRY = new Date("2026-12-21T09:59:00.000Z");
const SLOT_TIME = new Date("2026-12-22T14:00:00.000Z");

const EXPECTED_ALLOWED_MATRIX = new Map<string, readonly ActorRole[]>([
  ["NULL->HELD", ["DINER"]],
  ["HELD->PAYMENT_PENDING", ["DINER", "SYSTEM"]],
  ["HELD->CONFIRMED", ["DINER"]],
  ["HELD->PENDING_PARTNER", ["DINER"]],
  ["HELD->EXPIRED", ["DINER", "SYSTEM", "PARTNER"]],
  ["PAYMENT_PENDING->CONFIRMED", ["PAYMENT_WEBHOOK", "SYSTEM"]],
  ["PAYMENT_PENDING->PENDING_PARTNER", ["PAYMENT_WEBHOOK", "SYSTEM"]],
  ["PAYMENT_PENDING->FAILED", ["PAYMENT_WEBHOOK", "DINER", "SYSTEM"]],
  ["PAYMENT_PENDING->EXPIRED", ["SYSTEM"]],
  ["PENDING_PARTNER->CONFIRMED", ["PARTNER", "ADMIN"]],
  ["PENDING_PARTNER->DECLINED", ["PARTNER", "ADMIN"]],
  // Logged deviation from PRD §14.2: diner withdraws pending request.
  ["PENDING_PARTNER->CANCELLED_BY_DINER", ["DINER", "ADMIN"]],
  ["PENDING_PARTNER->EXPIRED", ["SYSTEM"]],
  ["CONFIRMED->CONFIRMED", ["DINER", "ADMIN"]],
  ["CONFIRMED->CANCELLED_BY_DINER", ["DINER", "ADMIN"]],
  ["CONFIRMED->CANCELLED_BY_RESTAURANT", ["PARTNER", "ADMIN"]],
  ["CONFIRMED->CHECKED_IN", ["PARTNER", "ADMIN"]],
  ["CONFIRMED->NO_SHOW", ["PARTNER", "SYSTEM"]],
  ["CHECKED_IN->SEATED", ["PARTNER", "ADMIN"]],
  ["CHECKED_IN->CANCELLED_BY_RESTAURANT", ["PARTNER", "ADMIN"]],
  ["SEATED->COMPLETED", ["PARTNER", "ADMIN", "SYSTEM"]],
]);

function validContextFor(
  from: BookingStatus | null,
  to: BookingStatus,
  actor: ActorRole,
): TransitionContext {
  const base: TransitionContext = {
    bookingId: "bk-test-1",
    partySize: 4,
    bookingKind: "INSTANT_FREE",
    depositPaise: 0,
    prepaidAmountPaise: 0,
    currentVersion: from === null ? undefined : 1,
    expectedVersion: from === null ? undefined : 1,
    holdStatus: "ACTIVE",
    holdExpiresAt: FUTURE_EXPIRY,
    dbNow: BASE_TIME,
    slotTime: SLOT_TIME,
    cutoffMinutes: 120,
    noShowGraceMinutes: 30,
    slotIsBlocked: false,
    slotIsStopSell: false,
    slotMode: "INSTANT",
    paymentStatus: undefined,
    hasSucceededPayment: false,
    modificationCount: 0,
    newPartySize: 4,
    newSlotMode: "INSTANT",
    reasonCode: "TEST_REASON",
    source: "unit-test",
    actorId: `actor-${actor.toLowerCase()}`,
    preemptUnpaidHold:
      actor === "PARTNER" && from === "HELD" && to === "EXPIRED",
  };

  if (from === "HELD" && to === "PAYMENT_PENDING") {
    return { ...base, bookingKind: "INSTANT_DEPOSIT", depositPaise: 100000 };
  }
  if (from === "HELD" && to === "PENDING_PARTNER") {
    return { ...base, bookingKind: "REQUEST", depositPaise: 0 };
  }
  if (from === "HELD" && to === "EXPIRED" && actor === "SYSTEM") {
    return { ...base, holdExpiresAt: PAST_EXPIRY };
  }
  if (from === "PAYMENT_PENDING" && to === "CONFIRMED") {
    return {
      ...base,
      bookingKind: "INSTANT_DEPOSIT",
      depositPaise: 100000,
      paymentStatus: "SUCCEEDED",
    };
  }
  if (from === "PAYMENT_PENDING" && to === "PENDING_PARTNER") {
    return {
      ...base,
      bookingKind: "REQUEST",
      slotMode: "REQUEST",
      depositPaise: 100000,
      paymentStatus: "SUCCEEDED",
    };
  }
  if (from === "PAYMENT_PENDING" && to === "FAILED") {
    return {
      ...base,
      bookingKind: "INSTANT_DEPOSIT",
      depositPaise: 100000,
      paymentStatus: "FAILED",
    };
  }
  if (from === "PAYMENT_PENDING" && to === "EXPIRED") {
    return {
      ...base,
      bookingKind: "INSTANT_DEPOSIT",
      depositPaise: 100000,
      holdExpiresAt: PAST_EXPIRY,
    };
  }
  if (from === "PENDING_PARTNER" && to === "EXPIRED") {
    return { ...base, bookingKind: "REQUEST", holdExpiresAt: PAST_EXPIRY };
  }
  if (from === "CONFIRMED" && to === "NO_SHOW") {
    return { ...base, dbNow: new Date(SLOT_TIME.getTime() + 30 * 60_000) };
  }
  return base;
}

describe("state_machine_exhaustive_matrix", () => {
  it("matches every (fromStatus, toStatus, actorRole) pair in the 14x13x5 matrix", () => {
    const fromStates: readonly (BookingStatus | null)[] = [
      null,
      ...BOOKING_STATUSES,
    ];
    expect(TRANSITION_RULES.length).toBe(EXPECTED_ALLOWED_MATRIX.size);

    let checkedPairs = 0;
    for (const from of fromStates) {
      for (const to of BOOKING_STATUSES) {
        const key = `${from ?? "NULL"}->${to}`;
        const expectedActors = EXPECTED_ALLOWED_MATRIX.get(key) ?? [];
        for (const actor of ACTOR_ROLES) {
          checkedPairs += 1;
          const shouldAllow = expectedActors.includes(actor);
          expect(canTransition(from, to, actor), `${key} by ${actor}`).toBe(
            shouldAllow,
          );

          const ctx = validContextFor(from, to, actor);
          if (shouldAllow) {
            const result = assertTransition(from, to, actor, ctx);
            expect(result.toStatus).toBe(to);
            expect(result.nextVersion).toBe(from === null ? 1 : 2);
            expect(result.event.fromStatus).toBe(from);
            expect(result.event.toStatus).toBe(to);
            expect(result.event.bookingVersion).toBe(result.nextVersion);
            expect(result.event.actorRole).toBe(actor);
          } else {
            expect(
              () => assertTransition(from, to, actor, ctx),
              `${key} by ${actor} should throw`,
            ).toThrow(InvalidTransitionError);
          }
        }
      }
    }
    expect(checkedPairs).toBe(14 * 13 * 5);
  });

  it("allows zero outgoing transitions from any terminal status", () => {
    for (const terminal of TERMINAL_BOOKING_STATUSES) {
      for (const target of BOOKING_STATUSES) {
        for (const actor of ACTOR_ROLES) {
          expect(canTransition(terminal, target, actor)).toBe(false);
        }
      }
    }
  });

  it("supports PENDING_PARTNER -> CANCELLED_BY_DINER deviation with release and full refund flag", () => {
    const result = assertTransition(
      "PENDING_PARTNER",
      "CANCELLED_BY_DINER",
      "DINER",
      validContextFor("PENDING_PARTNER", "CANCELLED_BY_DINER", "DINER"),
    );
    expect(result.holdAction).toBe("RELEASE");
    expect(result.inventoryDelta).toEqual({ heldCovers: -4, bookedCovers: 0 });
    expect(result.triggersFullRefundIfPaid).toBe(true);
    expect(result.outboxEvents).toContain("partner.request_withdrawn");
  });

  it("does not emit booking.hold_created outbox event on null -> HELD", () => {
    const result = assertTransition(
      null,
      "HELD",
      "DINER",
      validContextFor(null, "HELD", "DINER"),
    );
    expect(result.outboxEvents).toEqual([]);
    expect(result.inventoryDelta).toEqual({ heldCovers: 4, bookedCovers: 0 });
  });

  it("enforces optimistic version check and throws VersionConflictError on mismatch", () => {
    const ctx = validContextFor("HELD", "CONFIRMED", "DINER");
    expect(() =>
      assertTransition("HELD", "CONFIRMED", "DINER", {
        ...ctx,
        currentVersion: 3,
        expectedVersion: 2,
      }),
    ).toThrow(VersionConflictError);
  });

  it("enforces amended business guards (stop-sell vs blocked, modify rules, request+deposit)", () => {
    // In-flight payment confirms after stop-sell unless slot is blocked.
    const payCtx = validContextFor(
      "PAYMENT_PENDING",
      "CONFIRMED",
      "PAYMENT_WEBHOOK",
    );
    expect(
      assertTransition("PAYMENT_PENDING", "CONFIRMED", "PAYMENT_WEBHOOK", {
        ...payCtx,
        slotIsStopSell: true,
        slotIsBlocked: false,
      }).toStatus,
    ).toBe("CONFIRMED");
    expect(() =>
      assertTransition("PAYMENT_PENDING", "CONFIRMED", "PAYMENT_WEBHOOK", {
        ...payCtx,
        slotIsBlocked: true,
      }),
    ).toThrow(InvalidTransitionError);

    // REQUEST with deposit cannot skip PAYMENT_PENDING.
    expect(() =>
      assertTransition("HELD", "PENDING_PARTNER", "DINER", {
        ...validContextFor("HELD", "PENDING_PARTNER", "DINER"),
        depositPaise: 50000,
      }),
    ).toThrow(/deposit or prepaid/);

    // Modify into REQUEST-mode slot is rejected in MVP.
    const modCtx = validContextFor("CONFIRMED", "CONFIRMED", "DINER");
    expect(() =>
      assertTransition("CONFIRMED", "CONFIRMED", "DINER", {
        ...modCtx,
        newSlotMode: "REQUEST",
      }),
    ).toThrow(/REQUEST-mode/);

    // Modify changing deposit or prepaid amount is rejected.
    expect(() =>
      assertTransition("CONFIRMED", "CONFIRMED", "DINER", {
        ...modCtx,
        depositPaise: 50000,
        newDepositPaise: 100000,
      }),
    ).toThrow(/depositPaise/);
    expect(() =>
      assertTransition("CONFIRMED", "CONFIRMED", "DINER", {
        ...modCtx,
        prepaidAmountPaise: 100000,
        newPrepaidAmountPaise: 150000,
      }),
    ).toThrow(/prepaidAmountPaise/);

    // Modify count cap (2) and cutoff enforced.
    expect(() =>
      assertTransition("CONFIRMED", "CONFIRMED", "DINER", {
        ...modCtx,
        modificationCount: 2,
      }),
    ).toThrow(/Maximum 2/);
    expect(() =>
      assertTransition("CONFIRMED", "CONFIRMED", "DINER", {
        ...modCtx,
        dbNow: new Date(SLOT_TIME.getTime() - 119 * 60_000),
      }),
    ).toThrow(/cutoff/);

    // Diner abandon suppresses booking.expired outbox event.
    expect(
      assertTransition("HELD", "EXPIRED", "DINER", {
        ...validContextFor("HELD", "EXPIRED", "DINER"),
        dinerAbandoned: true,
      }).outboxEvents,
    ).toEqual([]);
  });

  it("builds immutable NOTE events without changing terminal status or version", () => {
    const note = buildNoteEvent({
      bookingId: "bk-exp",
      currentStatus: "EXPIRED",
      currentVersion: 3,
      actorId: "system:webhook",
      actorRole: "PAYMENT_WEBHOOK",
      reasonCode: "LATE_CAPTURE_AUTO_REFUND",
      source: "payment-webhook",
      metadata: { refundTriggered: true },
    });
    expect(note.eventType).toBe("NOTE");
    expect(note.fromStatus).toBe("EXPIRED");
    expect(note.toStatus).toBe("EXPIRED");
    expect(note.bookingVersion).toBe(3);
  });

  it("keeps pure modules free of database imports or query calls", async () => {
    for (const file of [
      "state-machine.ts",
      "refund.ts",
      "booking-code.ts",
      "types.ts",
    ]) {
      const content = await readFile(
        new URL(`../src/${file}`, import.meta.url),
        "utf8",
      );
      expect(content).not.toMatch(
        /@prisma\/client|@tablr\/db|\$queryRaw|\$executeRaw|\$transaction/,
      );
    }
  });
});
