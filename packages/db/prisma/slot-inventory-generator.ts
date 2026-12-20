import type { PrismaClient } from "@prisma/client";

const IST_OFFSET_MINUTES = 330;

function istDateKey(utc: Date): string {
  return new Date(utc.getTime() + IST_OFFSET_MINUTES * 60_000)
    .toISOString()
    .slice(0, 10);
}

function istWeekday(dateKey: string): number {
  return new Date(`${dateKey}T00:00:00.000Z`).getUTCDay();
}

function istLocalToUtc(dateKey: string, time: string): Date {
  const [hour, minute] = time.split(":").map(Number);
  const localAsUtc = Date.parse(
    `${dateKey}T${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}:00.000Z`,
  );
  return new Date(localAsUtc - IST_OFFSET_MINUTES * 60_000);
}

function parseClock(value: string): [number, number] {
  const parts = value.split(":").map(Number);
  const hour = parts[0];
  const minute = parts[1];
  if (
    parts.length !== 2 ||
    hour === undefined ||
    minute === undefined ||
    Number.isNaN(hour) ||
    Number.isNaN(minute)
  ) {
    throw new Error(`Invalid service period time: ${value}.`);
  }
  return [hour, minute];
}

export async function generateInventoryWindow(
  db: PrismaClient,
  options: { startDate?: Date; days: number; outletId?: string },
): Promise<number> {
  if (
    !Number.isInteger(options.days) ||
    options.days < 1 ||
    options.days > 90
  ) {
    throw new RangeError(
      "Inventory generation window must be between 1 and 90 days.",
    );
  }
  const firstDate = istDateKey(options.startDate ?? new Date());
  const outlets = await db.outlet.findMany({
    where: options.outletId ? { id: options.outletId } : { status: "LIVE" },
    include: { servicePeriods: true, tables: true },
  });
  let createdCount = 0;

  for (const outlet of outlets) {
    const slots: {
      outletId: string;
      startsAt: Date;
      totalCovers: number;
      onlineCap: number;
      mode: "INSTANT" | "REQUEST";
    }[] = [];
    const totalCovers = outlet.tables.reduce(
      (sum, table) => sum + table.capacity,
      0,
    );
    const onlineSharePct =
      "onlineSharePct" in outlet && typeof outlet.onlineSharePct === "number"
        ? outlet.onlineSharePct
        : 70;
    const onlineCap = Math.max(
      1,
      Math.floor((totalCovers * onlineSharePct) / 100),
    );
    for (let dayOffset = 0; dayOffset < options.days; dayOffset += 1) {
      const localDay = new Date(
        Date.parse(`${firstDate}T00:00:00.000Z`) + dayOffset * 86_400_000,
      );
      const dateKey = localDay.toISOString().slice(0, 10);
      const dayStart = istLocalToUtc(dateKey, "00:00");
      const dayEnd = new Date(dayStart.getTime() + 86_400_000);
      const existingBooking = await db.booking.findFirst({
        where: { outletId: outlet.id, slotTime: { gte: dayStart, lt: dayEnd } },
        select: { id: true },
      });
      if (existingBooking) continue;
      const blockedDate = await db.blockedDate.findUnique({
        where: { outletId_date: { outletId: outlet.id, date: dayStart } },
        select: { id: true },
      });
      const occupiedInventory = await db.slotInventory.findFirst({
        where: {
          outletId: outlet.id,
          startsAt: { gte: dayStart, lt: dayEnd },
          OR: [{ heldCovers: { gt: 0 } }, { bookedCovers: { gt: 0 } }],
        },
        select: { id: true },
      });
      if (blockedDate || occupiedInventory) continue;
      for (const period of outlet.servicePeriods) {
        if (!period.weekdays.includes(istWeekday(dateKey))) continue;
        const [openHour, openMinute] = parseClock(period.opensAt);
        const [closeHour, closeMinute] = parseClock(period.closesAt);
        const openMinuteOfDay = openHour * 60 + openMinute;
        let closeMinuteOfDay = closeHour * 60 + closeMinute;
        if (closeMinuteOfDay <= openMinuteOfDay) closeMinuteOfDay += 24 * 60;
        for (
          let minute = openMinuteOfDay;
          minute < closeMinuteOfDay;
          minute += period.intervalMinutes
        ) {
          const slotMinuteOfDay = minute % (24 * 60);
          const slotHour = Math.floor(slotMinuteOfDay / 60);
          const slotMinute = slotMinuteOfDay % 60;
          slots.push({
            outletId: outlet.id,
            startsAt: istLocalToUtc(
              new Date(
                Date.parse(`${dateKey}T00:00:00.000Z`) +
                  Math.floor(minute / (24 * 60)) * 86_400_000,
              )
                .toISOString()
                .slice(0, 10),
              `${String(slotHour).padStart(2, "0")}:${String(slotMinute).padStart(2, "0")}`,
            ),
            totalCovers,
            onlineCap,
            mode: outlet.instantConfirmation ? "INSTANT" : "REQUEST",
          });
        }
      }
    }
    if (slots.length) {
      const result = await db.slotInventory.createMany({
        data: slots,
        skipDuplicates: true,
      });
      createdCount += result.count;
    }
  }
  return createdCount;
}
