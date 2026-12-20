import type {
  ActorRole,
  BookingEventDraft,
  BookingEventType,
  BookingStatus,
  HoldAction,
  InventoryDelta,
  TransitionContext,
} from "./types.js";
import { TERMINAL_BOOKING_STATUSES } from "./types.js";

export type TransitionRule = {
  from: BookingStatus | null;
  to: BookingStatus;
  allowedActors: ReadonlySet<ActorRole>;
  eventType: BookingEventType;
  holdAction: HoldAction;
  /** Outbox event types emitted on success (never includes booking.hold_created). */
  outboxEvents: readonly string[];
  computeInventoryDelta: (ctx: TransitionContext) => InventoryDelta;
  guard: (ctx: TransitionContext, actorRole: ActorRole) => string | null;
  triggersFullRefundIfPaid?: boolean;
};

export class InvalidTransitionError extends Error {
  readonly code = "INVALID_TRANSITION";
  readonly httpStatus = 422;
  readonly fromStatus: BookingStatus | null;
  readonly toStatus: BookingStatus;
  readonly actorRole: ActorRole;
  readonly reason: string;

  constructor(
    fromStatus: BookingStatus | null,
    toStatus: BookingStatus,
    actorRole: ActorRole,
    reason: string,
  ) {
    super(
      `Invalid booking transition ${fromStatus ?? "null"} -> ${toStatus} for ${actorRole}: ${reason}`,
    );
    this.name = "InvalidTransitionError";
    this.fromStatus = fromStatus;
    this.toStatus = toStatus;
    this.actorRole = actorRole;
    this.reason = reason;
  }
}

export class VersionConflictError extends Error {
  readonly code = "VERSION_CONFLICT";
  readonly httpStatus = 409;
  readonly expectedVersion: number;
  readonly currentVersion: number;
  readonly currentStatus: BookingStatus;

  constructor(
    expectedVersion: number,
    currentVersion: number,
    currentStatus: BookingStatus,
  ) {
    super(
      `Booking version conflict: expected ${expectedVersion}, current ${currentVersion} (${currentStatus}).`,
    );
    this.name = "VersionConflictError";
    this.expectedVersion = expectedVersion;
    this.currentVersion = currentVersion;
    this.currentStatus = currentStatus;
  }
}

const DEFAULT_MODIFY_CUTOFF_MINUTES = 120;
const DEFAULT_NO_SHOW_GRACE_MINUTES = 30;
const MAX_MODIFICATIONS = 2;

function requireActiveHold(ctx: TransitionContext): string | null {
  if (ctx.holdStatus !== "ACTIVE") {
    return "SlotHold must be ACTIVE.";
  }
  return null;
}

function requireUnexpiredHold(ctx: TransitionContext): string | null {
  const holdErr = requireActiveHold(ctx);
  if (holdErr) return holdErr;
  if (!ctx.holdExpiresAt || !ctx.dbNow) {
    return "holdExpiresAt and dbNow are required to verify hold expiry.";
  }
  if (ctx.holdExpiresAt.getTime() <= ctx.dbNow.getTime()) {
    return "SlotHold has expired.";
  }
  return null;
}

function requireExpiredHold(ctx: TransitionContext): string | null {
  const holdErr = requireActiveHold(ctx);
  if (holdErr) return holdErr;
  if (!ctx.holdExpiresAt || !ctx.dbNow) {
    return "holdExpiresAt and dbNow are required to verify hold expiry.";
  }
  if (ctx.holdExpiresAt.getTime() > ctx.dbNow.getTime()) {
    return "SlotHold has not expired yet.";
  }
  return null;
}

function requireReasonCode(ctx: TransitionContext): string | null {
  return ctx.reasonCode.trim().length > 0 ? null : "reasonCode is required.";
}

const zeroDelta = (): InventoryDelta => ({ heldCovers: 0, bookedCovers: 0 });
const holdPlus = (ctx: TransitionContext): InventoryDelta => ({
  heldCovers: ctx.partySize,
  bookedCovers: 0,
});
const holdMinus = (ctx: TransitionContext): InventoryDelta => ({
  heldCovers: -ctx.partySize,
  bookedCovers: 0,
});
const holdToBooked = (ctx: TransitionContext): InventoryDelta => ({
  heldCovers: -ctx.partySize,
  bookedCovers: ctx.partySize,
});
const bookedMinus = (ctx: TransitionContext): InventoryDelta => ({
  heldCovers: 0,
  bookedCovers: -ctx.partySize,
});

/**
 * Single authoritative booking transition table aligned with amended docs/BOOKING_ENGINE.md §3.2.
 * Includes the logged deviation from PRD §14.2: PENDING_PARTNER -> CANCELLED_BY_DINER.
 * Terminal states intentionally have zero outgoing transitions.
 */
export const TRANSITION_RULES: readonly TransitionRule[] = [
  {
    from: null,
    to: "HELD",
    allowedActors: new Set<ActorRole>(["DINER"]),
    eventType: "TRANSITION",
    holdAction: "CREATE_CHECKOUT",
    // booking.hold_created intentionally removed (~40% fewer outbox writes at 4k outlets).
    outboxEvents: [],
    computeInventoryDelta: holdPlus,
    guard: (ctx) => {
      if (ctx.partySize < 1 || ctx.partySize > 20) {
        return "Online party size must be between 1 and 20.";
      }
      if (ctx.slotIsBlocked) return "Slot is blocked.";
      if (ctx.slotIsStopSell) return "Slot is in stop-sell.";
      return null;
    },
  },
  {
    from: "HELD",
    to: "PAYMENT_PENDING",
    allowedActors: new Set<ActorRole>(["DINER", "SYSTEM"]),
    eventType: "TRANSITION",
    holdAction: "EXTEND_PAYMENT",
    outboxEvents: [],
    computeInventoryDelta: zeroDelta,
    guard: (ctx) => {
      if (ctx.bookingKind === "INSTANT_FREE") {
        return "INSTANT_FREE bookings do not enter PAYMENT_PENDING.";
      }
      if (
        ctx.bookingKind === "REQUEST" &&
        (ctx.depositPaise ?? 0) <= 0 &&
        (ctx.prepaidAmountPaise ?? 0) <= 0
      ) {
        return "REQUEST booking without deposit or prepaid amount does not enter PAYMENT_PENDING.";
      }
      return requireUnexpiredHold(ctx);
    },
  },
  {
    from: "HELD",
    to: "CONFIRMED",
    allowedActors: new Set<ActorRole>(["DINER"]),
    eventType: "TRANSITION",
    holdAction: "CONSUME",
    outboxEvents: ["booking.confirmed", "partner.booking_new"],
    computeInventoryDelta: holdToBooked,
    guard: (ctx) => {
      if (ctx.bookingKind !== "INSTANT_FREE") {
        return "Only INSTANT_FREE bookings may confirm directly from HELD.";
      }
      return requireUnexpiredHold(ctx);
    },
  },
  {
    from: "HELD",
    to: "PENDING_PARTNER",
    allowedActors: new Set<ActorRole>(["DINER"]),
    eventType: "TRANSITION",
    holdAction: "SWITCH_PARTNER_APPROVAL",
    outboxEvents: ["booking.request_pending", "partner.request_new"],
    computeInventoryDelta: zeroDelta,
    guard: (ctx) => {
      if (ctx.bookingKind !== "REQUEST") {
        return "Only REQUEST bookings may enter PENDING_PARTNER from HELD.";
      }
      if ((ctx.depositPaise ?? 0) > 0 || (ctx.prepaidAmountPaise ?? 0) > 0) {
        return "REQUEST bookings with deposit or prepaid amount must pay before entering PENDING_PARTNER.";
      }
      return requireUnexpiredHold(ctx);
    },
  },
  {
    from: "HELD",
    to: "EXPIRED",
    allowedActors: new Set<ActorRole>(["DINER", "SYSTEM", "PARTNER"]),
    eventType: "TRANSITION",
    holdAction: "EXPIRE",
    outboxEvents: ["booking.expired"],
    computeInventoryDelta: holdMinus,
    guard: (ctx, actorRole) => {
      if (actorRole === "SYSTEM") {
        return requireExpiredHold(ctx);
      }
      if (actorRole === "PARTNER") {
        return ctx.preemptUnpaidHold
          ? requireActiveHold(ctx)
          : "PARTNER may only expire an unpaid HELD booking during preemption.";
      }
      return requireActiveHold(ctx);
    },
  },
  {
    from: "PAYMENT_PENDING",
    to: "CONFIRMED",
    allowedActors: new Set<ActorRole>(["PAYMENT_WEBHOOK", "SYSTEM"]),
    eventType: "TRANSITION",
    holdAction: "CONSUME",
    outboxEvents: ["booking.confirmed", "partner.booking_new"],
    computeInventoryDelta: holdToBooked,
    guard: (ctx) => {
      if (ctx.paymentStatus !== "SUCCEEDED") {
        return "Payment must be SUCCEEDED before confirming.";
      }
      if (ctx.bookingKind === "REQUEST" || ctx.slotMode === "REQUEST") {
        return "REQUEST bookings must transition to PENDING_PARTNER after payment.";
      }
      if (ctx.slotIsBlocked) {
        return "Slot is blocked; route captured payment to auto-refund.";
      }
      // In-flight payments confirm after stop-sell unless slot is blocked (resolved decision).
      return requireUnexpiredHold(ctx);
    },
  },
  {
    from: "PAYMENT_PENDING",
    to: "PENDING_PARTNER",
    allowedActors: new Set<ActorRole>(["PAYMENT_WEBHOOK", "SYSTEM"]),
    eventType: "TRANSITION",
    holdAction: "SWITCH_PARTNER_APPROVAL",
    outboxEvents: ["booking.request_pending", "partner.request_new"],
    computeInventoryDelta: zeroDelta,
    guard: (ctx) => {
      if (ctx.paymentStatus !== "SUCCEEDED") {
        return "Payment must be SUCCEEDED before awaiting partner approval.";
      }
      if (ctx.bookingKind !== "REQUEST" && ctx.slotMode !== "REQUEST") {
        return "Only REQUEST bookings enter PENDING_PARTNER from PAYMENT_PENDING.";
      }
      return requireActiveHold(ctx);
    },
  },
  {
    from: "PAYMENT_PENDING",
    to: "FAILED",
    allowedActors: new Set<ActorRole>(["PAYMENT_WEBHOOK", "DINER", "SYSTEM"]),
    eventType: "TRANSITION",
    holdAction: "RELEASE",
    outboxEvents: ["booking.payment_failed"],
    computeInventoryDelta: holdMinus,
    guard: (ctx) => {
      if (ctx.paymentStatus === "SUCCEEDED" || ctx.hasSucceededPayment) {
        return "Cannot mark PAYMENT_PENDING as FAILED when payment succeeded.";
      }
      return requireActiveHold(ctx);
    },
  },
  {
    from: "PAYMENT_PENDING",
    to: "EXPIRED",
    allowedActors: new Set<ActorRole>(["SYSTEM"]),
    eventType: "TRANSITION",
    holdAction: "EXPIRE",
    outboxEvents: ["booking.expired"],
    computeInventoryDelta: holdMinus,
    guard: (ctx) => {
      if (ctx.paymentStatus === "SUCCEEDED" || ctx.hasSucceededPayment) {
        return "Cannot expire PAYMENT_PENDING when a SUCCEEDED payment exists.";
      }
      return requireExpiredHold(ctx);
    },
  },
  {
    from: "PENDING_PARTNER",
    to: "CONFIRMED",
    allowedActors: new Set<ActorRole>(["PARTNER", "ADMIN"]),
    eventType: "TRANSITION",
    holdAction: "CONSUME",
    outboxEvents: ["booking.confirmed", "partner.booking_updated"],
    computeInventoryDelta: holdToBooked,
    guard: (ctx) => requireUnexpiredHold(ctx),
  },
  {
    from: "PENDING_PARTNER",
    to: "DECLINED",
    allowedActors: new Set<ActorRole>(["PARTNER", "ADMIN"]),
    eventType: "TRANSITION",
    holdAction: "RELEASE",
    outboxEvents: ["booking.declined"],
    computeInventoryDelta: holdMinus,
    triggersFullRefundIfPaid: true,
    guard: (ctx) => requireActiveHold(ctx) ?? requireReasonCode(ctx),
  },
  {
    // Logged deviation from PRD §14.2: allows diners to withdraw pending requests.
    from: "PENDING_PARTNER",
    to: "CANCELLED_BY_DINER",
    allowedActors: new Set<ActorRole>(["DINER", "ADMIN"]),
    eventType: "TRANSITION",
    holdAction: "RELEASE",
    outboxEvents: ["booking.cancelled", "partner.request_withdrawn"],
    computeInventoryDelta: holdMinus,
    triggersFullRefundIfPaid: true,
    guard: (ctx) => requireActiveHold(ctx),
  },
  {
    from: "PENDING_PARTNER",
    to: "EXPIRED",
    allowedActors: new Set<ActorRole>(["SYSTEM"]),
    eventType: "TRANSITION",
    holdAction: "EXPIRE",
    outboxEvents: ["booking.expired", "partner.request_expired"],
    computeInventoryDelta: holdMinus,
    triggersFullRefundIfPaid: true,
    guard: (ctx) => requireExpiredHold(ctx),
  },
  {
    from: "CONFIRMED",
    to: "CONFIRMED",
    allowedActors: new Set<ActorRole>(["DINER", "ADMIN"]),
    eventType: "MODIFIED",
    holdAction: "NONE",
    outboxEvents: ["booking.modified", "partner.booking_modified"],
    computeInventoryDelta: (ctx) => ({
      heldCovers: 0,
      bookedCovers: (ctx.newPartySize ?? ctx.partySize) - ctx.partySize,
    }),
    guard: (ctx) => {
      if ((ctx.modificationCount ?? 0) >= MAX_MODIFICATIONS) {
        return `Maximum ${MAX_MODIFICATIONS} modifications reached.`;
      }
      if (!ctx.slotTime || !ctx.dbNow) {
        return "slotTime and dbNow are required for modification cutoff check.";
      }
      const cutoffMinutes = ctx.cutoffMinutes ?? DEFAULT_MODIFY_CUTOFF_MINUTES;
      if (
        ctx.dbNow.getTime() >
        ctx.slotTime.getTime() - cutoffMinutes * 60_000
      ) {
        return "Modification cutoff has passed.";
      }
      if (ctx.newSlotMode === "REQUEST") {
        return "Modifying into a REQUEST-mode slot is not supported in MVP.";
      }
      if (
        ctx.newDepositPaise !== undefined &&
        ctx.newDepositPaise !== (ctx.depositPaise ?? 0)
      ) {
        return "Modifications that change depositPaise require cancel and rebook.";
      }
      if (
        ctx.newPrepaidAmountPaise !== undefined &&
        ctx.newPrepaidAmountPaise !== (ctx.prepaidAmountPaise ?? 0)
      ) {
        return "Modifications that change prepaidAmountPaise require cancel and rebook.";
      }
      const targetParty = ctx.newPartySize ?? ctx.partySize;
      if (targetParty < 1 || targetParty > 20) {
        return "Modified party size must be between 1 and 20.";
      }
      return null;
    },
  },
  {
    from: "CONFIRMED",
    to: "CANCELLED_BY_DINER",
    allowedActors: new Set<ActorRole>(["DINER", "ADMIN"]),
    eventType: "TRANSITION",
    holdAction: "NONE",
    outboxEvents: ["booking.cancelled", "partner.booking_cancelled"],
    computeInventoryDelta: bookedMinus,
    guard: (ctx) => {
      if (!ctx.slotTime || !ctx.dbNow) {
        return "slotTime and dbNow are required for diner cancellation.";
      }
      if (ctx.dbNow.getTime() >= ctx.slotTime.getTime()) {
        return "Cannot cancel after slot start time.";
      }
      return null;
    },
  },
  {
    from: "CONFIRMED",
    to: "CANCELLED_BY_RESTAURANT",
    allowedActors: new Set<ActorRole>(["PARTNER", "ADMIN"]),
    eventType: "TRANSITION",
    holdAction: "NONE",
    outboxEvents: [
      "booking.cancelled_by_restaurant",
      "partner.strike_recorded",
    ],
    computeInventoryDelta: bookedMinus,
    triggersFullRefundIfPaid: true,
    guard: (ctx) => requireReasonCode(ctx),
  },
  {
    from: "CONFIRMED",
    to: "CHECKED_IN",
    allowedActors: new Set<ActorRole>(["PARTNER", "ADMIN"]),
    eventType: "TRANSITION",
    holdAction: "NONE",
    outboxEvents: ["booking.checked_in"],
    computeInventoryDelta: zeroDelta,
    guard: () => null,
  },
  {
    from: "CONFIRMED",
    to: "NO_SHOW",
    allowedActors: new Set<ActorRole>(["PARTNER", "SYSTEM"]),
    eventType: "TRANSITION",
    holdAction: "NONE",
    outboxEvents: ["booking.no_show", "diner.reliability_recompute"],
    computeInventoryDelta: zeroDelta,
    guard: (ctx) => {
      if (!ctx.slotTime || !ctx.dbNow) {
        return "slotTime and dbNow are required for no-show grace check.";
      }
      const graceMinutes =
        ctx.noShowGraceMinutes ?? DEFAULT_NO_SHOW_GRACE_MINUTES;
      if (
        ctx.dbNow.getTime() <
        ctx.slotTime.getTime() + graceMinutes * 60_000
      ) {
        return "No-show grace period has not elapsed.";
      }
      return null;
    },
  },
  {
    from: "CHECKED_IN",
    to: "SEATED",
    allowedActors: new Set<ActorRole>(["PARTNER", "ADMIN"]),
    eventType: "TRANSITION",
    holdAction: "NONE",
    outboxEvents: ["booking.seated"],
    computeInventoryDelta: zeroDelta,
    guard: () => null,
  },
  {
    from: "CHECKED_IN",
    to: "CANCELLED_BY_RESTAURANT",
    allowedActors: new Set<ActorRole>(["PARTNER", "ADMIN"]),
    eventType: "TRANSITION",
    holdAction: "NONE",
    outboxEvents: [
      "booking.table_promise_triggered",
      "partner.strike_recorded",
    ],
    computeInventoryDelta: bookedMinus,
    triggersFullRefundIfPaid: true,
    guard: (ctx) => requireReasonCode(ctx),
  },
  {
    from: "SEATED",
    to: "COMPLETED",
    allowedActors: new Set<ActorRole>(["PARTNER", "ADMIN", "SYSTEM"]),
    eventType: "TRANSITION",
    holdAction: "NONE",
    outboxEvents: [
      "booking.completed",
      "review.prompt_scheduled",
      "loyalty.points_hook",
    ],
    computeInventoryDelta: zeroDelta,
    guard: () => null,
  },
];

const RULE_INDEX = new Map<string, TransitionRule>();
for (const rule of TRANSITION_RULES) {
  const key = `${rule.from ?? "NULL"}->${rule.to}`;
  if (RULE_INDEX.has(key)) {
    throw new Error(`Duplicate transition rule declared for ${key}.`);
  }
  RULE_INDEX.set(key, rule);
}

export function getTransitionRule(
  fromStatus: BookingStatus | null,
  toStatus: BookingStatus,
): TransitionRule | undefined {
  return RULE_INDEX.get(`${fromStatus ?? "NULL"}->${toStatus}`);
}

export function canTransition(
  fromStatus: BookingStatus | null,
  toStatus: BookingStatus,
  actorRole: ActorRole,
): boolean {
  const rule = getTransitionRule(fromStatus, toStatus);
  return rule !== undefined && rule.allowedActors.has(actorRole);
}

export type TransitionResult = {
  rule: TransitionRule;
  fromStatus: BookingStatus | null;
  toStatus: BookingStatus;
  nextVersion: number;
  inventoryDelta: InventoryDelta;
  holdAction: HoldAction;
  outboxEvents: readonly string[];
  triggersFullRefundIfPaid: boolean;
  event: BookingEventDraft;
};

export function buildBookingEvent(input: {
  bookingId: string;
  fromStatus: BookingStatus | null;
  toStatus: BookingStatus;
  eventType: BookingEventType;
  actorId: string;
  actorRole: ActorRole;
  bookingVersion: number;
  reasonCode: string;
  source: string;
  correlationId?: string | null;
  metadata?: Record<string, string | number | boolean | null> | null;
}): BookingEventDraft {
  if (!Number.isInteger(input.bookingVersion) || input.bookingVersion < 1) {
    throw new RangeError(
      `bookingVersion must be an integer >= 1 (received ${input.bookingVersion}).`,
    );
  }
  if (input.actorId.trim().length === 0) {
    throw new RangeError("actorId is required for BookingEvent.");
  }
  if (input.reasonCode.trim().length === 0) {
    throw new RangeError("reasonCode is required for BookingEvent.");
  }
  if (input.source.trim().length === 0) {
    throw new RangeError("source is required for BookingEvent.");
  }
  return {
    bookingId: input.bookingId,
    fromStatus: input.fromStatus,
    toStatus: input.toStatus,
    eventType: input.eventType,
    actorId: input.actorId,
    actorRole: input.actorRole,
    bookingVersion: input.bookingVersion,
    reasonCode: input.reasonCode,
    source: input.source,
    correlationId: input.correlationId ?? null,
    metadata: input.metadata ?? null,
  };
}

/**
 * Builds an immutable NOTE event (for example late-capture audit notes on EXPIRED bookings)
 * without mutating Booking.status or Booking.version.
 */
export function buildNoteEvent(input: {
  bookingId: string;
  currentStatus: BookingStatus;
  currentVersion: number;
  actorId: string;
  actorRole: ActorRole;
  reasonCode: string;
  source: string;
  correlationId?: string | null;
  metadata?: Record<string, string | number | boolean | null> | null;
}): BookingEventDraft {
  return buildBookingEvent({
    bookingId: input.bookingId,
    fromStatus: input.currentStatus,
    toStatus: input.currentStatus,
    eventType: "NOTE",
    actorId: input.actorId,
    actorRole: input.actorRole,
    bookingVersion: input.currentVersion,
    reasonCode: input.reasonCode,
    source: input.source,
    correlationId: input.correlationId,
    metadata: input.metadata,
  });
}

export function assertTransition(
  fromStatus: BookingStatus | null,
  toStatus: BookingStatus,
  actorRole: ActorRole,
  ctx: TransitionContext,
): TransitionResult {
  if (fromStatus !== null && TERMINAL_BOOKING_STATUSES.has(fromStatus)) {
    throw new InvalidTransitionError(
      fromStatus,
      toStatus,
      actorRole,
      `Terminal status ${fromStatus} allows no outgoing transitions.`,
    );
  }
  const rule = getTransitionRule(fromStatus, toStatus);
  if (!rule) {
    throw new InvalidTransitionError(
      fromStatus,
      toStatus,
      actorRole,
      "Transition is not permitted by the state machine.",
    );
  }
  if (!rule.allowedActors.has(actorRole)) {
    throw new InvalidTransitionError(
      fromStatus,
      toStatus,
      actorRole,
      `Actor role ${actorRole} is not permitted for this transition.`,
    );
  }

  let nextVersion = 1;
  if (fromStatus !== null) {
    if (ctx.currentVersion === undefined || ctx.expectedVersion === undefined) {
      throw new InvalidTransitionError(
        fromStatus,
        toStatus,
        actorRole,
        "currentVersion and expectedVersion are required for existing bookings.",
      );
    }
    if (
      !Number.isInteger(ctx.currentVersion) ||
      ctx.currentVersion < 1 ||
      !Number.isInteger(ctx.expectedVersion) ||
      ctx.expectedVersion < 1
    ) {
      throw new InvalidTransitionError(
        fromStatus,
        toStatus,
        actorRole,
        "Booking versions must be integers >= 1.",
      );
    }
    if (ctx.expectedVersion !== ctx.currentVersion) {
      throw new VersionConflictError(
        ctx.expectedVersion,
        ctx.currentVersion,
        fromStatus,
      );
    }
    nextVersion = ctx.currentVersion + 1;
  }

  const guardError = rule.guard(ctx, actorRole);
  if (guardError) {
    throw new InvalidTransitionError(
      fromStatus,
      toStatus,
      actorRole,
      guardError,
    );
  }

  const outboxEvents =
    fromStatus === "HELD" && toStatus === "EXPIRED" && ctx.dinerAbandoned
      ? []
      : rule.outboxEvents;

  const event = buildBookingEvent({
    bookingId: ctx.bookingId,
    fromStatus,
    toStatus,
    eventType: rule.eventType,
    actorId: ctx.actorId,
    actorRole,
    bookingVersion: nextVersion,
    reasonCode: ctx.reasonCode,
    source: ctx.source,
    correlationId: ctx.correlationId,
    metadata: ctx.metadata,
  });

  return {
    rule,
    fromStatus,
    toStatus,
    nextVersion,
    inventoryDelta: rule.computeInventoryDelta(ctx),
    holdAction: rule.holdAction,
    outboxEvents,
    triggersFullRefundIfPaid: rule.triggersFullRefundIfPaid ?? false,
    event,
  };
}
