import { describe, expect, it } from "vitest";
import {
  computeHoldAmounts,
  determineBookingKind,
  turnMinutesFor,
} from "../src/index.js";

describe("booking policy pure functions (B1)", () => {
  it("turnMinutesFor applies PRD §11.1 defaults and respects overrides", () => {
    expect(turnMinutesFor(1)).toBe(60);
    expect(turnMinutesFor(2)).toBe(60);
    expect(turnMinutesFor(3)).toBe(90);
    expect(turnMinutesFor(4)).toBe(90);
    expect(turnMinutesFor(5)).toBe(105);
    expect(turnMinutesFor(8)).toBe(105);
    expect(turnMinutesFor(9)).toBe(120);
    expect(turnMinutesFor(20)).toBe(120);

    expect(
      turnMinutesFor(2, { upTo2: 75, upTo4: 100, upTo8: 120, ninePlus: 150 }),
    ).toBe(75);
    expect(turnMinutesFor(4, { upTo4: 100 })).toBe(100);
    expect(turnMinutesFor(6, { upTo8: 135 })).toBe(135);
    expect(turnMinutesFor(10, { ninePlus: 180 })).toBe(180);

    expect(() => turnMinutesFor(0)).toThrow(RangeError);
    expect(() => turnMinutesFor(21)).toThrow(RangeError);
    expect(() => turnMinutesFor(2.5)).toThrow(RangeError);
    expect(() => turnMinutesFor(2, { upTo2: 10 })).toThrow(RangeError);
    expect(() => turnMinutesFor(2, { upTo2: 400 })).toThrow(RangeError);
  });

  it("determineBookingKind gives PREPAID_VOUCHER and REQUEST precedence over deposit rules", () => {
    expect(determineBookingKind("INSTANT", 0, false, null)).toBe(
      "INSTANT_FREE",
    );
    expect(determineBookingKind("INSTANT", 25000, false, null)).toBe(
      "INSTANT_DEPOSIT",
    );
    expect(determineBookingKind("INSTANT", 0, true, null)).toBe(
      "INSTANT_DEPOSIT",
    );
    // REQUEST takes precedence over deposit rules (both outlet deposit and user reliability).
    expect(determineBookingKind("REQUEST", 0, false, null)).toBe("REQUEST");
    expect(determineBookingKind("REQUEST", 25000, true, null)).toBe("REQUEST");
    // BILL_PERCENT offer does not override booking kind.
    expect(
      determineBookingKind("INSTANT", 0, false, { type: "BILL_PERCENT" }),
    ).toBe("INSTANT_FREE");
    expect(
      determineBookingKind("REQUEST", 25000, false, { type: "BILL_PERCENT" }),
    ).toBe("REQUEST");
    // PREPAID_VOUCHER selects PREPAID_VOUCHER.
    expect(
      determineBookingKind("INSTANT", 0, false, {
        type: "PREPAID_VOUCHER",
        prepaidAmountPaise: 99900,
      }),
    ).toBe("PREPAID_VOUCHER");
    expect(
      determineBookingKind("REQUEST", 25000, true, {
        type: "PREPAID_VOUCHER",
        prepaidAmountPaise: 99900,
      }),
    ).toBe("PREPAID_VOUCHER");
  });

  it("computeHoldAmounts computes exact integer paise for all four kinds", () => {
    expect(
      computeHoldAmounts({
        bookingKind: "INSTANT_FREE",
        partySize: 4,
        outletDepositPerGuest: 0,
      }),
    ).toEqual({ depositPaise: 0, prepaidAmountPaise: 0, amountDuePaise: 0 });

    expect(
      computeHoldAmounts({
        bookingKind: "INSTANT_DEPOSIT",
        partySize: 4,
        outletDepositPerGuest: 25000,
      }),
    ).toEqual({
      depositPaise: 100000,
      prepaidAmountPaise: 0,
      amountDuePaise: 100000,
    });

    expect(
      computeHoldAmounts({
        bookingKind: "INSTANT_DEPOSIT",
        partySize: 3,
        outletDepositPerGuest: 0,
        userRequiresDeposit: true,
        mandatoryDepositPerGuestPaise: 15000,
      }),
    ).toEqual({
      depositPaise: 45000,
      prepaidAmountPaise: 0,
      amountDuePaise: 45000,
    });

    expect(
      computeHoldAmounts({
        bookingKind: "REQUEST",
        partySize: 2,
        outletDepositPerGuest: 30000,
      }),
    ).toEqual({
      depositPaise: 60000,
      prepaidAmountPaise: 0,
      amountDuePaise: 60000,
    });

    expect(
      computeHoldAmounts({
        bookingKind: "REQUEST",
        partySize: 2,
        outletDepositPerGuest: 0,
      }),
    ).toEqual({ depositPaise: 0, prepaidAmountPaise: 0, amountDuePaise: 0 });

    expect(
      computeHoldAmounts({
        bookingKind: "PREPAID_VOUCHER",
        partySize: 2,
        outletDepositPerGuest: 25000,
        offerPrepaidAmountPaise: 149900,
      }),
    ).toEqual({
      depositPaise: 0,
      prepaidAmountPaise: 149900,
      amountDuePaise: 149900,
    });

    expect(() =>
      computeHoldAmounts({
        bookingKind: "PREPAID_VOUCHER",
        partySize: 2,
        outletDepositPerGuest: 0,
      }),
    ).toThrow(RangeError);
    expect(() =>
      computeHoldAmounts({
        bookingKind: "INSTANT_DEPOSIT",
        partySize: 2,
        outletDepositPerGuest: 100.5,
      }),
    ).toThrow(RangeError);
  });
});
