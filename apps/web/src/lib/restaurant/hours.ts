export const IST_OFFSET_MINUTES = 330;
export const IST_TIMEZONE = "Asia/Kolkata";

export type ServicePeriodLite = {
  name: string;
  weekdays: number[];
  opensAt: string;
  closesAt: string;
};

export type OpenStatusIst = {
  isOpen: boolean;
  isBlockedToday: boolean;
  label: string;
  detail: string;
};

export type BookingWindowCheck = {
  allowed: boolean;
  reason?: "PAST_DATE" | "BEYOND_WINDOW";
  message?: string;
  minDateKey: string;
  maxDateKey: string;
};

export const WEEKDAY_NAMES = [
  "Sun",
  "Mon",
  "Tue",
  "Wed",
  "Thu",
  "Fri",
  "Sat",
] as const;

export function formatIstDateKey(utc: Date): string {
  return new Date(utc.getTime() + IST_OFFSET_MINUTES * 60_000)
    .toISOString()
    .slice(0, 10);
}

export function addDaysToDateKey(dateKey: string, days: number): string {
  const base = Date.parse(`${dateKey}T00:00:00.000Z`);
  return new Date(base + days * 86_400_000).toISOString().slice(0, 10);
}

export function istDateKeyToUtcStart(dateKey: string): Date {
  return new Date(
    Date.parse(`${dateKey}T00:00:00.000Z`) - IST_OFFSET_MINUTES * 60_000,
  );
}

export function istClockMinutes(clock: string): number {
  const [hStr, mStr] = clock.split(":");
  const h = Number(hStr ?? 0);
  const m = Number(mStr ?? 0);
  return h * 60 + m;
}

export function formatClock12h(clock: string): string {
  const total = istClockMinutes(clock);
  const h = Math.floor(total / 60) % 24;
  const m = total % 60;
  const suffix = h >= 12 ? "PM" : "AM";
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${String(m).padStart(2, "0")} ${suffix}`;
}

export function formatIstTime(isoOrDate: string | Date): string {
  const date = isoOrDate instanceof Date ? isoOrDate : new Date(isoOrDate);
  return new Intl.DateTimeFormat("en-IN", {
    hour: "numeric",
    minute: "2-digit",
    timeZone: IST_TIMEZONE,
  }).format(date);
}

export function formatIstDateLabel(dateKey: string): string {
  const utc = new Date(
    Date.parse(`${dateKey}T12:00:00.000Z`) - IST_OFFSET_MINUTES * 60_000,
  );
  return new Intl.DateTimeFormat("en-IN", {
    weekday: "short",
    day: "numeric",
    month: "short",
    timeZone: IST_TIMEZONE,
  }).format(utc);
}

export function getIstDayAndMinutes(now: Date): {
  dateKey: string;
  weekday: number;
  minuteOfDay: number;
} {
  const shifted = new Date(now.getTime() + IST_OFFSET_MINUTES * 60_000);
  return {
    dateKey: shifted.toISOString().slice(0, 10),
    weekday: shifted.getUTCDay(),
    minuteOfDay: shifted.getUTCHours() * 60 + shifted.getUTCMinutes(),
  };
}

/**
 * Determine whether the outlet is currently open in Asia/Kolkata (IST),
 * handling overnight service periods (e.g. 22:00-02:00) and blocked dates.
 */
export function computeOpenStatusIst(
  servicePeriods: readonly ServicePeriodLite[],
  blockedDateKeys: ReadonlySet<string>,
  now: Date = new Date(),
): OpenStatusIst {
  const { dateKey, weekday, minuteOfDay } = getIstDayAndMinutes(now);
  const yesterdayKey = addDaysToDateKey(dateKey, -1);
  const yesterdayWeekday = (weekday + 6) % 7;

  if (blockedDateKeys.has(dateKey)) {
    return {
      isOpen: false,
      isBlockedToday: true,
      label: "Closed today",
      detail: "Closed for a scheduled holiday or private event (IST).",
    };
  }

  for (const period of servicePeriods) {
    const openMin = istClockMinutes(period.opensAt);
    const closeMin = istClockMinutes(period.closesAt);
    if (closeMin <= openMin) {
      // Overnight period: check today after openMin, or yesterday's spill before closeMin.
      if (period.weekdays.includes(weekday) && minuteOfDay >= openMin) {
        return {
          isOpen: true,
          isBlockedToday: false,
          label: "Open now",
          detail: `${period.name} until ${formatClock12h(period.closesAt)} IST`,
        };
      }
      if (
        !blockedDateKeys.has(yesterdayKey) &&
        period.weekdays.includes(yesterdayWeekday) &&
        minuteOfDay < closeMin
      ) {
        return {
          isOpen: true,
          isBlockedToday: false,
          label: "Open now",
          detail: `${period.name} until ${formatClock12h(period.closesAt)} IST`,
        };
      }
    } else if (
      period.weekdays.includes(weekday) &&
      minuteOfDay >= openMin &&
      minuteOfDay < closeMin
    ) {
      return {
        isOpen: true,
        isBlockedToday: false,
        label: "Open now",
        detail: `${period.name} until ${formatClock12h(period.closesAt)} IST`,
      };
    }
  }

  // Find next opening time today.
  const upcomingToday = servicePeriods
    .filter(
      (p) =>
        p.weekdays.includes(weekday) &&
        istClockMinutes(p.opensAt) > minuteOfDay,
    )
    .sort((a, b) => istClockMinutes(a.opensAt) - istClockMinutes(b.opensAt))[0];

  if (upcomingToday) {
    return {
      isOpen: false,
      isBlockedToday: false,
      label: "Closed now",
      detail: `Opens today at ${formatClock12h(upcomingToday.opensAt)} IST (${upcomingToday.name})`,
    };
  }

  return {
    isOpen: false,
    isBlockedToday: false,
    label: "Closed now",
    detail: "No more service hours today (IST).",
  };
}

/**
 * Check BK-09 booking window limits (past date vs configurable max days ahead, capped at 90).
 */
export function checkBookingWindow(
  dateKey: string,
  bookingWindowDays: number,
  now: Date = new Date(),
): BookingWindowCheck {
  const safeWindowDays = Math.min(
    90,
    Math.max(1, Math.floor(bookingWindowDays)),
  );
  const minDateKey = formatIstDateKey(now);
  const maxDateKey = addDaysToDateKey(minDateKey, safeWindowDays);

  if (dateKey < minDateKey) {
    return {
      allowed: false,
      reason: "PAST_DATE",
      message: "Choose today or a future date to see available tables.",
      minDateKey,
      maxDateKey,
    };
  }
  if (dateKey > maxDateKey) {
    return {
      allowed: false,
      reason: "BEYOND_WINDOW",
      message: `Reservations open up to ${safeWindowDays} days in advance (through ${formatIstDateLabel(maxDateKey)}).`,
      minDateKey,
      maxDateKey,
    };
  }
  return {
    allowed: true,
    minDateKey,
    maxDateKey,
  };
}

export function formatWeekdaySummary(weekdays: readonly number[]): string {
  const sorted = [...new Set(weekdays)].sort((a, b) => a - b);
  if (sorted.length === 7) return "Daily";
  if (sorted.length === 0) return "Closed";
  return sorted
    .map((d) => WEEKDAY_NAMES[d] ?? "")
    .filter(Boolean)
    .join(", ");
}
