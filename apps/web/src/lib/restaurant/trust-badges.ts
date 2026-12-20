export type TrustBadgeId =
  "instant_confirmation" | "table_promise" | "verified_listing";

export type TrustBadge = {
  id: TrustBadgeId;
  label: string;
  description: string;
};

export const MIN_INSTANT_HONOR_RATE_PCT = 97;

export type TrustBadgeInput = {
  instantConfirmation: boolean;
  tablePromise: boolean;
  verified: boolean;
  /** Honor rate percentage (0..100), or null when no historical bookings exist yet. */
  honorRatePct: number | null;
  /** Whether the outlet currently has instant-mode slots (or uses instant booking mode). */
  hasInstantSlots: boolean;
};

/**
 * Derive RES-10 trust badges strictly from database state.
 * Never hard-code badges: per PRD §12, honor rate below 97% removes Instant Confirmation.
 */
export function deriveTrustBadges(input: TrustBadgeInput): TrustBadge[] {
  const badges: TrustBadge[] = [];

  const honorRateEligible =
    input.honorRatePct === null ||
    input.honorRatePct >= MIN_INSTANT_HONOR_RATE_PCT;

  if (input.instantConfirmation && input.hasInstantSlots && honorRateEligible) {
    badges.push({
      id: "instant_confirmation",
      label: "Instant Confirmation",
      description:
        input.honorRatePct !== null
          ? `Confirmed immediately (${input.honorRatePct.toFixed(1)}% booking honor rate).`
          : "Selected slots confirm immediately without waiting for partner approval.",
    });
  }

  if (input.tablePromise && input.verified) {
    badges.push({
      id: "table_promise",
      label: "Table Promise",
      description:
        "If a confirmed booking is not honored within 30 minutes of arrival, Tablr refunds any deposit and helps rebook.",
    });
  }

  if (input.verified) {
    badges.push({
      id: "verified_listing",
      label: "Verified Listing",
      description:
        "Listing contact, address, and FSSAI license details have been checked by Tablr.",
    });
  }

  return badges;
}
