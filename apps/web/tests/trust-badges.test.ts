import { describe, expect, it } from "vitest";
import { deriveTrustBadges } from "../src/lib/restaurant/trust-badges";

describe("deriveTrustBadges (RES-10)", () => {
  it("shows all three badges when verified, tablePromise, instant, and honor rate >= 97%", () => {
    const badges = deriveTrustBadges({
      instantConfirmation: true,
      tablePromise: true,
      verified: true,
      honorRatePct: 99.2,
      hasInstantSlots: true,
    });
    expect(badges.map((b) => b.id)).toEqual([
      "instant_confirmation",
      "table_promise",
      "verified_listing",
    ]);
  });

  it("withholds Instant Confirmation when honor rate drops below 97%", () => {
    const badges = deriveTrustBadges({
      instantConfirmation: true,
      tablePromise: true,
      verified: true,
      honorRatePct: 96.9,
      hasInstantSlots: true,
    });
    expect(badges.map((b) => b.id)).toEqual([
      "table_promise",
      "verified_listing",
    ]);
  });

  it("withholds Instant Confirmation when outlet uses request mode only", () => {
    const badges = deriveTrustBadges({
      instantConfirmation: true,
      tablePromise: true,
      verified: true,
      honorRatePct: 99.5,
      hasInstantSlots: false,
    });
    expect(badges.map((b) => b.id)).not.toContain("instant_confirmation");
  });

  it("withholds Verified Listing and Table Promise when unverified", () => {
    const badges = deriveTrustBadges({
      instantConfirmation: false,
      tablePromise: true,
      verified: false,
      honorRatePct: null,
      hasInstantSlots: false,
    });
    expect(badges).toEqual([]);
  });
});
