import type { BookingKind } from "./types.js";

export type TurnTimeOverrides = {
  upTo2?: number;
  upTo4?: number;
  upTo8?: number;
  ninePlus?: number;
};

export type OfferSelection = {
  type: "BILL_PERCENT" | "PREPAID_VOUCHER";
  prepaidAmountPaise?: number;
};

export type HoldAmounts = {
  depositPaise: number;
  prepaidAmountPaise: number;
  amountDuePaise: number;
};

export const DEFAULT_TURN_MINUTES = {
  upTo2: 60,
  upTo4: 90,
  upTo8: 105,
  ninePlus: 120,
} as const;

function assertTurnMinutes(value: number, label: string): number {
  if (!Number.isInteger(value) || value < 15 || value > 360) {
    throw new RangeError(
      `${label} must be an integer between 15 and 360 minutes (received ${value}).`,
    );
  }
  return value;
}

function assertNonNegativePaise(value: number, label: string): number {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new RangeError(
      `${label} must be a non-negative safe integer in paise (received ${value}).`,
    );
  }
  return value;
}

/**
 * Default turn time by party size per PRD §11.1:
 *   1-2 guests: 60 min
 *   3-4 guests: 90 min
 *   5-8 guests: 105 min
 *   9+ guests:  120 min
 */
export function turnMinutesFor(
  partySize: number,
  overrides?: TurnTimeOverrides,
): number {
  if (!Number.isInteger(partySize) || partySize < 1 || partySize > 20) {
    throw new RangeError(
      `partySize must be an integer between 1 and 20 (received ${partySize}).`,
    );
  }
  if (partySize <= 2) {
    return assertTurnMinutes(
      overrides?.upTo2 ?? DEFAULT_TURN_MINUTES.upTo2,
      "turnMinutes.upTo2",
    );
  }
  if (partySize <= 4) {
    return assertTurnMinutes(
      overrides?.upTo4 ?? DEFAULT_TURN_MINUTES.upTo4,
      "turnMinutes.upTo4",
    );
  }
  if (partySize <= 8) {
    return assertTurnMinutes(
      overrides?.upTo8 ?? DEFAULT_TURN_MINUTES.upTo8,
      "turnMinutes.upTo8",
    );
  }
  return assertTurnMinutes(
    overrides?.ninePlus ?? DEFAULT_TURN_MINUTES.ninePlus,
    "turnMinutes.ninePlus",
  );
}

/**
 * Determines BookingKind from live slot mode, outlet deposit setting, diner
 * reliability deposit flag, and optional selected offer (docs/BOOKING_ENGINE.md §4):
 * - PREPAID_VOUCHER offer selects PREPAID_VOUCHER (still routes to PENDING_PARTNER
 *   after capture when slotMode is REQUEST per §4.4).
 * - Otherwise REQUEST mode takes precedence over deposit rules per §4.3.
 * - Otherwise positive outlet deposit or userRequiresDeposit yields INSTANT_DEPOSIT.
 * - Otherwise INSTANT_FREE.
 */
export function determineBookingKind(
  slotMode: "INSTANT" | "REQUEST",
  outletDepositPerGuest: number,
  userRequiresDeposit: boolean,
  offer?: OfferSelection | null,
): BookingKind {
  assertNonNegativePaise(outletDepositPerGuest, "outletDepositPerGuest");
  if (offer?.type === "PREPAID_VOUCHER") {
    return "PREPAID_VOUCHER";
  }
  if (slotMode === "REQUEST") {
    return "REQUEST";
  }
  if (outletDepositPerGuest > 0 || userRequiresDeposit) {
    return "INSTANT_DEPOSIT";
  }
  return "INSTANT_FREE";
}

/**
 * Computes integer-paise deposit and prepaid amounts for a hold.
 * Zero floating-point arithmetic.
 */
export function computeHoldAmounts(input: {
  bookingKind: BookingKind;
  partySize: number;
  outletDepositPerGuest: number;
  offerPrepaidAmountPaise?: number;
  userRequiresDeposit?: boolean;
  mandatoryDepositPerGuestPaise?: number;
}): HoldAmounts {
  if (
    !Number.isInteger(input.partySize) ||
    input.partySize < 1 ||
    input.partySize > 20
  ) {
    throw new RangeError(
      `partySize must be an integer between 1 and 20 (received ${input.partySize}).`,
    );
  }
  const outletDepositPerGuest = assertNonNegativePaise(
    input.outletDepositPerGuest,
    "outletDepositPerGuest",
  );
  const mandatoryPerGuest = assertNonNegativePaise(
    input.mandatoryDepositPerGuestPaise ?? 0,
    "mandatoryDepositPerGuestPaise",
  );

  if (input.bookingKind === "PREPAID_VOUCHER") {
    const prepaidAmountPaise = assertNonNegativePaise(
      input.offerPrepaidAmountPaise ?? 0,
      "offerPrepaidAmountPaise",
    );
    if (prepaidAmountPaise <= 0) {
      throw new RangeError(
        "PREPAID_VOUCHER bookings require a positive offerPrepaidAmountPaise.",
      );
    }
    return {
      depositPaise: 0,
      prepaidAmountPaise,
      amountDuePaise: prepaidAmountPaise,
    };
  }

  if (input.bookingKind === "INSTANT_FREE") {
    return {
      depositPaise: 0,
      prepaidAmountPaise: 0,
      amountDuePaise: 0,
    };
  }

  // INSTANT_DEPOSIT or REQUEST (which may carry depositPaise = 0 or > 0).
  const perGuest =
    outletDepositPerGuest > 0
      ? outletDepositPerGuest
      : input.userRequiresDeposit
        ? mandatoryPerGuest
        : 0;
  const depositPaise = perGuest * input.partySize;
  if (!Number.isSafeInteger(depositPaise)) {
    throw new RangeError("Computed depositPaise exceeds MAX_SAFE_INTEGER.");
  }
  return {
    depositPaise,
    prepaidAmountPaise: 0,
    amountDuePaise: depositPaise,
  };
}
