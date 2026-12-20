import { describe, expect, it, vi } from "vitest";
import type { PrismaClient } from "@prisma/client";
import { generateInventoryWindow } from "../prisma/slot-inventory-generator.js";

function mockClient({
  opensAt = "19:00",
  closesAt = "20:00",
  intervalMinutes = 30,
  blocked = false,
  occupiedCovers = { heldCovers: 0, bookedCovers: 0 },
  insertionCounts = [2],
}: {
  opensAt?: string;
  closesAt?: string;
  intervalMinutes?: number;
  blocked?: boolean;
  occupiedCovers?: { heldCovers: number; bookedCovers: number };
  insertionCounts?: number[];
} = {}) {
  let invocation = 0;
  const createMany = vi.fn().mockImplementation(async () => ({
    count: insertionCounts[invocation++] ?? 0,
  }));
  const client = {
    outlet: {
      findMany: vi.fn().mockResolvedValue([
        {
          id: "outlet-1",
          instantConfirmation: true,
          tables: [{ capacity: 4 }],
          servicePeriods: [
            {
              weekdays: [4],
              opensAt,
              closesAt,
              intervalMinutes,
            },
          ],
        },
      ]),
    },
    booking: { findFirst: vi.fn().mockResolvedValue(null) },
    blockedDate: {
      findUnique: vi
        .fn()
        .mockResolvedValue(blocked ? { id: "blocked-1" } : null),
    },
    slotInventory: {
      findFirst: vi
        .fn()
        .mockResolvedValue(
          occupiedCovers.heldCovers + occupiedCovers.bookedCovers > 0
            ? { id: "occupied-slot" }
            : null,
        ),
      createMany,
    },
  } as unknown as PrismaClient;
  return { client, createMany };
}

describe("slot inventory generator", () => {
  it("converts IST to UTC and supports a 30-minute cadence", async () => {
    const { client, createMany } = mockClient();

    const created = await generateInventoryWindow(client, {
      startDate: new Date("2026-01-01T00:00:00.000Z"),
      days: 1,
    });
    const rows = createMany.mock.calls[0]?.[0].data as { startsAt: Date }[];
    expect(created).toBe(2);
    expect(rows.map(({ startsAt }) => startsAt.toISOString())).toEqual([
      "2026-01-01T13:30:00.000Z",
      "2026-01-01T14:00:00.000Z",
    ]);
  });

  it("handles an overnight IST service with a 60-minute cadence", async () => {
    const { client, createMany } = mockClient({
      opensAt: "23:00",
      closesAt: "01:00",
      intervalMinutes: 60,
    });
    await generateInventoryWindow(client, {
      startDate: new Date("2026-01-01T00:00:00.000Z"),
      days: 1,
    });
    const rows = createMany.mock.calls[0]?.[0].data as { startsAt: Date }[];
    expect(rows.map(({ startsAt }) => startsAt.toISOString())).toEqual([
      "2026-01-01T17:30:00.000Z",
      "2026-01-01T18:30:00.000Z",
    ]);
  });

  it("is idempotent by using the unique slot key and conflict-safe inserts", async () => {
    const { client, createMany } = mockClient({ insertionCounts: [2, 0] });
    const options = {
      startDate: new Date("2026-01-01T00:00:00.000Z"),
      days: 1,
    };
    expect(await generateInventoryWindow(client, options)).toBe(2);
    expect(await generateInventoryWindow(client, options)).toBe(0);
    expect(createMany).toHaveBeenCalledTimes(2);
    expect(
      createMany.mock.calls.every(([input]) => input.skipDuplicates === true),
    ).toBe(true);
  });

  it.each([
    ["held", { heldCovers: 2, bookedCovers: 0 }],
    ["booked", { heldCovers: 0, bookedCovers: 2 }],
  ] as const)(
    "does not modify a date with %s inventory covers",
    async (_kind, covers) => {
      const { client, createMany } = mockClient({ occupiedCovers: covers });
      expect(
        await generateInventoryWindow(client, {
          startDate: new Date("2026-01-01T00:00:00.000Z"),
          days: 1,
        }),
      ).toBe(0);
      expect(createMany).not.toHaveBeenCalled();
    },
  );

  it("does not generate inventory on a holiday or blocked date", async () => {
    const { client, createMany } = mockClient({ blocked: true });
    expect(
      await generateInventoryWindow(client, {
        startDate: new Date("2026-01-01T00:00:00.000Z"),
        days: 1,
      }),
    ).toBe(0);
    expect(createMany).not.toHaveBeenCalled();
  });

  it("rejects unsupported rolling window sizes", async () => {
    await expect(
      generateInventoryWindow({} as PrismaClient, { days: 91 }),
    ).rejects.toThrow(/between 1 and 90/);
  });

  it("defaults onlineCap to 70% of totalCovers for newly generated rows and respects onlineSharePct", async () => {
    const defaultCreateMany = vi.fn().mockResolvedValue({ count: 2 });
    const customCreateMany = vi.fn().mockResolvedValue({ count: 2 });
    const baseOutlet = {
      id: "outlet-cap",
      instantConfirmation: true,
      tables: [{ capacity: 10 }],
      servicePeriods: [
        {
          weekdays: [4],
          opensAt: "19:00",
          closesAt: "20:00",
          intervalMinutes: 30,
        },
      ],
    };
    const makeClient = (
      outletOverride: Record<string, unknown>,
      createMany: ReturnType<typeof vi.fn>,
    ) =>
      ({
        outlet: {
          findMany: vi
            .fn()
            .mockResolvedValue([{ ...baseOutlet, ...outletOverride }]),
        },
        booking: { findFirst: vi.fn().mockResolvedValue(null) },
        blockedDate: { findUnique: vi.fn().mockResolvedValue(null) },
        slotInventory: {
          findFirst: vi.fn().mockResolvedValue(null),
          createMany,
        },
      }) as unknown as PrismaClient;

    await generateInventoryWindow(makeClient({}, defaultCreateMany), {
      startDate: new Date("2026-01-01T00:00:00.000Z"),
      days: 1,
    });
    expect(
      (defaultCreateMany.mock.calls[0]?.[0].data as { onlineCap: number }[])[0]
        ?.onlineCap,
    ).toBe(7);

    await generateInventoryWindow(
      makeClient({ onlineSharePct: 60 }, customCreateMany),
      {
        startDate: new Date("2026-01-01T00:00:00.000Z"),
        days: 1,
      },
    );
    expect(
      (customCreateMany.mock.calls[0]?.[0].data as { onlineCap: number }[])[0]
        ?.onlineCap,
    ).toBe(6);
  });
});
