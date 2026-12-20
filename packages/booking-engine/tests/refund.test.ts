import { describe, expect, it } from "vitest";
import { calculateRefund, computeHalfRefundPaise } from "../src/index.js";

const SLOT = new Date("2026-12-25T14:00:00.000Z");
const hourBefore = (h: number) => new Date(SLOT.getTime() - h * 3_600_000);
const minAfter = (m: number) => new Date(SLOT.getTime() + m * 60_000);

describe("state_machine_refund_paise_math", () => {
  it("computes ceil(paid / 2) and retained = paid - refund in exact integer paise (including odd paise)", () => {
    const cases: [number, number, number][] = [
      [0, 0, 0],
      [1, 1, 0],
      [2, 1, 1],
      [3, 2, 1],
      [100, 50, 50],
      [101, 51, 50],
      [10101, 5051, 5050],
      [99999, 50000, 49999],
      [Number.MAX_SAFE_INTEGER, 4503599627370496, 4503599627370495],
      [Number.MAX_SAFE_INTEGER - 1, 4503599627370495, 4503599627370495],
    ];
    for (const [paid, expectedRefund, expectedRetained] of cases) {
      const result = computeHalfRefundPaise(paid);
      expect(result).toEqual({
        refundPaise: expectedRefund,
        retainedPaise: expectedRetained,
      });
      expect(Number.isSafeInteger(result.refundPaise)).toBe(true);
      expect(Number.isSafeInteger(result.retainedPaise)).toBe(true);
      expect(result.refundPaise + result.retainedPaise).toBe(paid);
    }
  });

  it("rejects negative or non-integer paise inputs", () => {
    expect(() => computeHalfRefundPaise(-1)).toThrow(RangeError);
    expect(() => computeHalfRefundPaise(100.5)).toThrow(RangeError);
  });

  it("applies policy windows for deposit and prepaid bookings (including odd paise)", () => {
    // Free booking -> 0
    expect(
      calculateRefund({
        bookingKind: "INSTANT_FREE",
        fromStatus: "CONFIRMED",
        toStatus: "CANCELLED_BY_DINER",
        paidPaise: 0,
        slotTime: SLOT,
        actionAt: hourBefore(1),
      }),
    ).toEqual({
      refundPaise: 0,
      retainedPaise: 0,
      policy: "NO_PAYMENT",
      tablePromiseEligible: false,
    });

    // Deposit >= 24h -> 100%
    expect(
      calculateRefund({
        bookingKind: "INSTANT_DEPOSIT",
        fromStatus: "CONFIRMED",
        toStatus: "CANCELLED_BY_DINER",
        paidPaise: 10101,
        slotTime: SLOT,
        actionAt: hourBefore(24),
      }),
    ).toEqual({
      refundPaise: 10101,
      retainedPaise: 0,
      policy: "FULL_FREE_WINDOW",
      tablePromiseEligible: false,
    });

    // Deposit < 24h (penalty window) -> ceil(10101 / 2) = 5051, retained = 5050
    expect(
      calculateRefund({
        bookingKind: "INSTANT_DEPOSIT",
        fromStatus: "CONFIRMED",
        toStatus: "CANCELLED_BY_DINER",
        paidPaise: 10101,
        slotTime: SLOT,
        actionAt: hourBefore(23.5),
      }),
    ).toEqual({
      refundPaise: 5051,
      retainedPaise: 5050,
      policy: "PARTIAL_PENALTY_WINDOW",
      tablePromiseEligible: false,
    });

    // Prepaid vouchers follow deposit rules pending Legal sign-off.
    expect(
      calculateRefund({
        bookingKind: "PREPAID_VOUCHER",
        fromStatus: "CONFIRMED",
        toStatus: "CANCELLED_BY_DINER",
        paidPaise: 10101,
        slotTime: SLOT,
        actionAt: hourBefore(12),
      }),
    ).toEqual({
      refundPaise: 5051,
      retainedPaise: 5050,
      policy: "PARTIAL_PENALTY_WINDOW",
      tablePromiseEligible: false,
    });

    // Custom freeCancelHours (2h..48h)
    expect(
      calculateRefund({
        bookingKind: "INSTANT_DEPOSIT",
        fromStatus: "CONFIRMED",
        toStatus: "CANCELLED_BY_DINER",
        paidPaise: 50000,
        slotTime: SLOT,
        actionAt: hourBefore(3),
        freeCancelHours: 2,
      }).policy,
    ).toBe("FULL_FREE_WINDOW");
  });

  it("handles NO_SHOW, PENDING_PARTNER exits, restaurant cancel, and Table Promise eligibility", () => {
    // No-show -> 0%
    expect(
      calculateRefund({
        bookingKind: "INSTANT_DEPOSIT",
        fromStatus: "CONFIRMED",
        toStatus: "NO_SHOW",
        paidPaise: 10101,
        slotTime: SLOT,
        actionAt: minAfter(35),
      }),
    ).toEqual({
      refundPaise: 0,
      retainedPaise: 10101,
      policy: "NONE_NO_SHOW",
      tablePromiseEligible: false,
    });

    // PENDING_PARTNER withdrawal -> 100%
    expect(
      calculateRefund({
        bookingKind: "REQUEST",
        fromStatus: "PENDING_PARTNER",
        toStatus: "CANCELLED_BY_DINER",
        paidPaise: 10101,
        slotTime: SLOT,
        actionAt: hourBefore(5),
      }),
    ).toEqual({
      refundPaise: 10101,
      retainedPaise: 0,
      policy: "FULL_PARTNER_OR_REQUEST_EXIT",
      tablePromiseEligible: false,
    });

    // CONFIRMED partner cancel -> 100%, no Table Promise
    expect(
      calculateRefund({
        bookingKind: "INSTANT_DEPOSIT",
        fromStatus: "CONFIRMED",
        toStatus: "CANCELLED_BY_RESTAURANT",
        paidPaise: 10101,
        slotTime: SLOT,
        actionAt: hourBefore(1),
        reasonCode: "PARTNER_CANCELLED",
      }),
    ).toEqual({
      refundPaise: 10101,
      retainedPaise: 0,
      policy: "FULL_PARTNER_OR_REQUEST_EXIT",
      tablePromiseEligible: false,
    });

    // CHECKED_IN unseated within 15m of slot -> 100% + Table Promise eligible
    expect(
      calculateRefund({
        bookingKind: "INSTANT_DEPOSIT",
        fromStatus: "CHECKED_IN",
        toStatus: "CANCELLED_BY_RESTAURANT",
        paidPaise: 10101,
        slotTime: SLOT,
        actionAt: minAfter(35),
        checkedInAt: minAfter(15),
        reasonCode: "TABLE_PROMISE_UNSEATED",
      }),
    ).toEqual({
      refundPaise: 10101,
      retainedPaise: 0,
      policy: "FULL_PARTNER_OR_REQUEST_EXIT",
      tablePromiseEligible: true,
    });

    // CHECKED_IN late arrival (> 15m) -> 100% refund, not Table Promise eligible
    expect(
      calculateRefund({
        bookingKind: "INSTANT_DEPOSIT",
        fromStatus: "CHECKED_IN",
        toStatus: "CANCELLED_BY_RESTAURANT",
        paidPaise: 10101,
        slotTime: SLOT,
        actionAt: minAfter(50),
        checkedInAt: minAfter(16),
        reasonCode: "TABLE_PROMISE_UNSEATED",
      }).tablePromiseEligible,
    ).toBe(false);
  });
});
