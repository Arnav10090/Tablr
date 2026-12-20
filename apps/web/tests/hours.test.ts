import { describe, expect, it } from "vitest";
import {
  checkBookingWindow,
  computeOpenStatusIst,
  formatClock12h,
  formatWeekdaySummary,
} from "../src/lib/restaurant/hours";

const standardPeriods = [
  {
    name: "Lunch",
    weekdays: [0, 1, 2, 3, 4, 5, 6],
    opensAt: "12:00",
    closesAt: "15:00",
  },
  {
    name: "Dinner",
    weekdays: [0, 1, 2, 3, 4, 5, 6],
    opensAt: "19:00",
    closesAt: "23:00",
  },
];

describe("IST opening hours and BK-09 booking window", () => {
  it("detects Open now in IST (13:30 IST = 08:00 UTC)", () => {
    const status = computeOpenStatusIst(
      standardPeriods,
      new Set(),
      new Date("2026-12-20T08:00:00.000Z"),
    );
    expect(status.isOpen).toBe(true);
    expect(status.label).toBe("Open now");
    expect(status.detail).toContain("3:00 PM IST");
  });

  it("shows next opening time between service periods (16:30 IST = 11:00 UTC)", () => {
    const status = computeOpenStatusIst(
      standardPeriods,
      new Set(),
      new Date("2026-12-20T11:00:00.000Z"),
    );
    expect(status.isOpen).toBe(false);
    expect(status.label).toBe("Closed now");
    expect(status.detail).toContain("7:00 PM IST");
  });

  it("respects blocked dates", () => {
    const status = computeOpenStatusIst(
      standardPeriods,
      new Set(["2026-12-20"]),
      new Date("2026-12-20T08:00:00.000Z"),
    );
    expect(status.isOpen).toBe(false);
    expect(status.isBlockedToday).toBe(true);
    expect(status.label).toBe("Closed today");
  });

  it("handles overnight IST service periods (22:00 to 02:00)", () => {
    const lateNight = [
      {
        name: "Late Lounge",
        weekdays: [6], // Saturday
        opensAt: "22:00",
        closesAt: "02:00",
      },
    ];
    // Sunday 01:00 IST = Saturday 19:30 UTC
    const openAfterMidnight = computeOpenStatusIst(
      lateNight,
      new Set(),
      new Date("2026-12-19T19:30:00.000Z"),
    );
    expect(openAfterMidnight.isOpen).toBe(true);
    expect(openAfterMidnight.detail).toContain("2:00 AM IST");

    // If Saturday itself was blocked, Sunday 01:00 IST is also closed.
    const blockedSpill = computeOpenStatusIst(
      lateNight,
      new Set(["2026-12-19"]),
      new Date("2026-12-19T19:30:00.000Z"),
    );
    expect(blockedSpill.isOpen).toBe(false);
  });

  it("enforces BK-09 past-date and max-days-ahead limits (capped at 90)", () => {
    const now = new Date("2026-12-20T10:00:00.000Z"); // 2026-12-20 IST
    expect(checkBookingWindow("2026-12-19", 30, now)).toMatchObject({
      allowed: false,
      reason: "PAST_DATE",
    });
    expect(checkBookingWindow("2026-12-20", 30, now).allowed).toBe(true);
    expect(checkBookingWindow("2027-01-19", 30, now).allowed).toBe(true);
    expect(checkBookingWindow("2027-01-20", 30, now)).toMatchObject({
      allowed: false,
      reason: "BEYOND_WINDOW",
    });
    // Capped at 90 even if a higher value is passed.
    expect(checkBookingWindow("2027-04-01", 120, now)).toMatchObject({
      allowed: false,
      reason: "BEYOND_WINDOW",
    });
  });

  it("formats 12h clock and weekday summaries", () => {
    expect(formatClock12h("00:00")).toBe("12:00 AM");
    expect(formatClock12h("19:30")).toBe("7:30 PM");
    expect(formatWeekdaySummary([0, 1, 2, 3, 4, 5, 6])).toBe("Daily");
    expect(formatWeekdaySummary([5, 6])).toBe("Fri, Sat");
  });
});
