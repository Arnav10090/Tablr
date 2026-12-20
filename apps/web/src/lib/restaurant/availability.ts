import { db } from "@tablr/db";
import { availabilityService } from "@/lib/discovery/services";
import {
  checkBookingWindow,
  formatIstDateLabel,
  istDateKeyToUtcStart,
} from "./hours";

export type AvailabilityResponseBody = {
  outletId: string;
  date: string;
  partySize: number;
  bookingWindowDays: number;
  bookingCutoffMinutes: number;
  minDate: string;
  maxDate: string;
  status:
    "OPEN" | "CLOSED_DAY" | "BLOCKED_DATE" | "FULLY_BOOKED" | "OUT_OF_WINDOW";
  message: string | null;
  slots: {
    startsAt: string;
    mode: "INSTANT" | "REQUEST";
    availableCovers: number;
  }[];
  alternatives: { date: string; label: string; slotCount: number }[];
};

export async function getLiveOutletAvailability(
  outletId: string,
  dateKey: string,
  partySize: number,
  now: Date = new Date(),
): Promise<AvailabilityResponseBody | null> {
  const outlet = await db.outlet.findFirst({
    where: { id: outletId, status: "LIVE" },
    include: {
      servicePeriods: true,
      blockedDates: {
        where: { date: istDateKeyToUtcStart(dateKey) },
        take: 1,
      },
    },
  });
  if (!outlet) return null;

  const windowCheck = checkBookingWindow(
    dateKey,
    outlet.bookingWindowDays,
    now,
  );
  if (!windowCheck.allowed) {
    const alternatives =
      await availabilityService.findAlternativeDatesForOutlet({
        outletId: outlet.id,
        partySize,
        excludeDate: dateKey,
        windowDays: outlet.bookingWindowDays,
        cutoffMinutes: outlet.bookingCutoffMinutes,
        now,
      });
    return {
      outletId: outlet.id,
      date: dateKey,
      partySize,
      bookingWindowDays: outlet.bookingWindowDays,
      bookingCutoffMinutes: outlet.bookingCutoffMinutes,
      minDate: windowCheck.minDateKey,
      maxDate: windowCheck.maxDateKey,
      status: "OUT_OF_WINDOW",
      message:
        windowCheck.message ??
        "This date is outside the restaurant's booking window.",
      slots: [],
      alternatives: alternatives.map((alt) => ({
        date: alt.date,
        label: formatIstDateLabel(alt.date),
        slotCount: alt.slotCount,
      })),
    };
  }

  const blocked = outlet.blockedDates[0];
  if (blocked) {
    const alternatives =
      await availabilityService.findAlternativeDatesForOutlet({
        outletId: outlet.id,
        partySize,
        excludeDate: dateKey,
        windowDays: outlet.bookingWindowDays,
        cutoffMinutes: outlet.bookingCutoffMinutes,
        now,
      });
    return {
      outletId: outlet.id,
      date: dateKey,
      partySize,
      bookingWindowDays: outlet.bookingWindowDays,
      bookingCutoffMinutes: outlet.bookingCutoffMinutes,
      minDate: windowCheck.minDateKey,
      maxDate: windowCheck.maxDateKey,
      status: "BLOCKED_DATE",
      message: `Closed on ${formatIstDateLabel(dateKey)}: ${blocked.reason}`,
      slots: [],
      alternatives: alternatives.map((alt) => ({
        date: alt.date,
        label: formatIstDateLabel(alt.date),
        slotCount: alt.slotCount,
      })),
    };
  }

  const weekday = new Date(`${dateKey}T00:00:00.000Z`).getUTCDay();
  const hasServiceToday = outlet.servicePeriods.some((period) =>
    period.weekdays.includes(weekday),
  );
  if (!hasServiceToday) {
    const alternatives =
      await availabilityService.findAlternativeDatesForOutlet({
        outletId: outlet.id,
        partySize,
        excludeDate: dateKey,
        windowDays: outlet.bookingWindowDays,
        cutoffMinutes: outlet.bookingCutoffMinutes,
        now,
      });
    return {
      outletId: outlet.id,
      date: dateKey,
      partySize,
      bookingWindowDays: outlet.bookingWindowDays,
      bookingCutoffMinutes: outlet.bookingCutoffMinutes,
      minDate: windowCheck.minDateKey,
      maxDate: windowCheck.maxDateKey,
      status: "CLOSED_DAY",
      message: `This restaurant is closed on ${formatIstDateLabel(dateKey)}. Try one of these upcoming dates.`,
      slots: [],
      alternatives: alternatives.map((alt) => ({
        date: alt.date,
        label: formatIstDateLabel(alt.date),
        slotCount: alt.slotCount,
      })),
    };
  }

  const slots = await availabilityService.findLiveSlotDetailsForOutlet({
    outletId: outlet.id,
    date: dateKey,
    partySize,
    cutoffMinutes: outlet.bookingCutoffMinutes,
    now,
  });

  if (slots.length === 0) {
    const alternatives =
      await availabilityService.findAlternativeDatesForOutlet({
        outletId: outlet.id,
        partySize,
        excludeDate: dateKey,
        windowDays: outlet.bookingWindowDays,
        cutoffMinutes: outlet.bookingCutoffMinutes,
        now,
      });
    return {
      outletId: outlet.id,
      date: dateKey,
      partySize,
      bookingWindowDays: outlet.bookingWindowDays,
      bookingCutoffMinutes: outlet.bookingCutoffMinutes,
      minDate: windowCheck.minDateKey,
      maxDate: windowCheck.maxDateKey,
      status: "FULLY_BOOKED",
      message: `No tables left for ${partySize} ${partySize === 1 ? "guest" : "guests"} on ${formatIstDateLabel(dateKey)}. Try a smaller group or one of these nearby dates.`,
      slots: [],
      alternatives: alternatives.map((alt) => ({
        date: alt.date,
        label: formatIstDateLabel(alt.date),
        slotCount: alt.slotCount,
      })),
    };
  }

  return {
    outletId: outlet.id,
    date: dateKey,
    partySize,
    bookingWindowDays: outlet.bookingWindowDays,
    bookingCutoffMinutes: outlet.bookingCutoffMinutes,
    minDate: windowCheck.minDateKey,
    maxDate: windowCheck.maxDateKey,
    status: "OPEN",
    message: null,
    slots,
    alternatives: [],
  };
}
