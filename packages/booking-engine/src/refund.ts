import type { BookingKind, BookingStatus } from "./types.js";

export type RefundPolicyKind =
  | "NO_PAYMENT"
  | "FULL_FREE_WINDOW"
  | "FULL_PARTNER_OR_REQUEST_EXIT"
  | "PARTIAL_PENALTY_WINDOW"
  | "NONE_NO_SHOW"
  | "NONE_AFTER_SLOT";

export type RefundCalculation = {
  refundPaise: number;
  retainedPaise: number;
  policy: RefundPolicyKind;
  tablePromiseEligible: boolean;
};

export type RefundInput = {
  bookingKind: BookingKind;
  fromStatus: BookingStatus;
  toStatus: BookingStatus;
  paidPaise: number;
  slotTime: Date;
  actionAt: Date;
  freeCancelHours?: number;
  checkedInAt?: Date | null;
  reasonCode?: string;
};

const HOUR_MS = 3_600_000;
const TABLE_PROMISE_ARRIVAL_GRACE_MS = 15 * 60_000;

function assertSafeNonNegativeInteger(value: number, label: string): void {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new RangeError(
      `${label} must be a non-negative safe integer in paise (received ${value}).`,
    );
  }
}

/**
 * Consumer-friendly 50% refund in integer paise:
 *   refundPaise   = ceil(paidPaise / 2)
 *   retainedPaise = paidPaise - refundPaise
 * Uses pure integer arithmetic to avoid floating-point drift or MAX_SAFE_INTEGER overflow.
 */
export function computeHalfRefundPaise(paidPaise: number): {
  refundPaise: number;
  retainedPaise: number;
} {
  assertSafeNonNegativeInteger(paidPaise, "paidPaise");
  const refundPaise =
    paidPaise % 2 === 0 ? paidPaise / 2 : (paidPaise - 1) / 2 + 1;
  const retainedPaise = paidPaise - refundPaise;
  return { refundPaise, retainedPaise };
}

/**
 * Pure integer-paise refund calculation matching PRD §11.2, §11.3, and Part A resolutions:
 * - Free window (>= freeCancelHours before slot): 100% refund
 * - Penalty window (< freeCancelHours before slot): ceil(paid / 2) refund, retained = paid - refund
 * - Pre-paid vouchers follow deposit refund rules pending Legal/Finance sign-off
 * - PENDING_PARTNER exit (withdraw/decline/expire): 100% refund if paid
 * - Restaurant cancel (CONFIRMED or CHECKED_IN): 100% refund; CHECKED_IN unseated within 15m arrival -> Table Promise
 * - No-show: 0% refund
 */
export function calculateRefund(input: RefundInput): RefundCalculation {
  assertSafeNonNegativeInteger(input.paidPaise, "paidPaise");
  const freeCancelHours = input.freeCancelHours ?? 24;
  if (
    !Number.isInteger(freeCancelHours) ||
    freeCancelHours < 2 ||
    freeCancelHours > 48
  ) {
    throw new RangeError(
      `freeCancelHours must be an integer between 2 and 48 (received ${freeCancelHours}).`,
    );
  }

  const tablePromiseEligible =
    input.fromStatus === "CHECKED_IN" &&
    input.toStatus === "CANCELLED_BY_RESTAURANT" &&
    input.reasonCode === "TABLE_PROMISE_UNSEATED" &&
    input.checkedInAt != null &&
    input.checkedInAt.getTime() <=
      input.slotTime.getTime() + TABLE_PROMISE_ARRIVAL_GRACE_MS;

  if (input.paidPaise === 0 || input.bookingKind === "INSTANT_FREE") {
    return {
      refundPaise: 0,
      retainedPaise: 0,
      policy: "NO_PAYMENT",
      tablePromiseEligible,
    };
  }

  if (input.toStatus === "NO_SHOW") {
    return {
      refundPaise: 0,
      retainedPaise: input.paidPaise,
      policy: "NONE_NO_SHOW",
      tablePromiseEligible: false,
    };
  }

  if (
    input.toStatus === "CANCELLED_BY_RESTAURANT" ||
    input.toStatus === "DECLINED" ||
    (input.fromStatus === "PENDING_PARTNER" &&
      (input.toStatus === "CANCELLED_BY_DINER" || input.toStatus === "EXPIRED"))
  ) {
    return {
      refundPaise: input.paidPaise,
      retainedPaise: 0,
      policy: "FULL_PARTNER_OR_REQUEST_EXIT",
      tablePromiseEligible,
    };
  }

  if (
    input.fromStatus === "CONFIRMED" &&
    input.toStatus === "CANCELLED_BY_DINER"
  ) {
    const msBeforeSlot = input.slotTime.getTime() - input.actionAt.getTime();
    if (msBeforeSlot >= freeCancelHours * HOUR_MS) {
      return {
        refundPaise: input.paidPaise,
        retainedPaise: 0,
        policy: "FULL_FREE_WINDOW",
        tablePromiseEligible: false,
      };
    }
    if (msBeforeSlot > 0) {
      const { refundPaise, retainedPaise } = computeHalfRefundPaise(
        input.paidPaise,
      );
      return {
        refundPaise,
        retainedPaise,
        policy: "PARTIAL_PENALTY_WINDOW",
        tablePromiseEligible: false,
      };
    }
    return {
      refundPaise: 0,
      retainedPaise: input.paidPaise,
      policy: "NONE_AFTER_SLOT",
      tablePromiseEligible: false,
    };
  }

  return {
    refundPaise: 0,
    retainedPaise: input.paidPaise,
    policy: "NO_PAYMENT",
    tablePromiseEligible: false,
  };
}
