import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db } from "../../src/index.js";
import { pruneExpiredSlotInventory } from "../../prisma/prune-slot-inventory.js";

describe("SlotInventory retention", () => {
  const runId = randomUUID().slice(0, 8);
  let userId = "";
  let outletId = "";
  let expiredUnreferencedIds: string[] = [];
  let expiredWithBookingId = "";
  let expiredWithEventId = "";
  let expiredWithHeldId = "";
  let expiredWithBookedId = "";
  let recentUnreferencedId = "";

  const now = new Date("2026-12-20T12:00:00.000Z");
  const fortyDaysAgo = new Date(now.getTime() - 40 * 86_400_000);
  const fiveDaysAgo = new Date(now.getTime() - 5 * 86_400_000);

  beforeAll(async () => {
    const city = await db.city.upsert({
      where: { slug: `retention-city-${runId}` },
      update: {},
      create: {
        name: `Retention City ${runId}`,
        slug: `retention-city-${runId}`,
        state: "Maharashtra",
      },
    });
    const restaurant = await db.restaurant.create({
      data: {
        name: `Retention Restaurant ${runId}`,
        slug: `retention-rest-${runId}`,
        description: "Test fixture for retention",
      },
    });
    const outlet = await db.outlet.create({
      data: {
        restaurantId: restaurant.id,
        cityId: city.id,
        name: `Retention Outlet ${runId}`,
        slug: `retention-outlet-${runId}`,
        address: "1 Test Lane",
        locality: "Test Area",
        latitude: 21.14,
        longitude: 79.08,
        fssaiNumber: `1159999${runId
          .replace(/[^0-9]/g, "1")
          .slice(0, 7)
          .padEnd(7, "1")}`,
        priceForTwoPaise: 120000,
      },
    });
    outletId = outlet.id;

    const user = await db.user.create({
      data: {
        phone: `+9100${Math.floor(10000000 + Math.random() * 89999999)}`,
      },
    });
    userId = user.id;

    expiredUnreferencedIds = [];
    for (let i = 0; i < 3; i += 1) {
      const slot = await db.slotInventory.create({
        data: {
          outletId,
          startsAt: new Date(fortyDaysAgo.getTime() + i * 1_800_000),
          totalCovers: 10,
          onlineCap: 8,
        },
      });
      expiredUnreferencedIds.push(slot.id);
    }

    const withBooking = await db.slotInventory.create({
      data: {
        outletId,
        startsAt: new Date(fortyDaysAgo.getTime() + 10 * 1_800_000),
        totalCovers: 10,
        onlineCap: 8,
      },
    });
    expiredWithBookingId = withBooking.id;
    await db.booking.create({
      data: {
        userId,
        outletId,
        inventoryId: withBooking.id,
        partySize: 2,
        status: "CONFIRMED",
        idempotencyKey: `ret-b-${runId}`,
        slotTime: withBooking.startsAt,
      },
    });

    const withEvent = await db.slotInventory.create({
      data: {
        outletId,
        startsAt: new Date(fortyDaysAgo.getTime() + 11 * 1_800_000),
        totalCovers: 10,
        onlineCap: 8,
      },
    });
    expiredWithEventId = withEvent.id;
    const bookingWithEvent = await db.booking.create({
      data: {
        userId,
        outletId,
        inventoryId: withEvent.id,
        partySize: 2,
        status: "COMPLETED",
        idempotencyKey: `ret-ev-${runId}`,
        slotTime: withEvent.startsAt,
      },
    });
    await db.bookingEvent.create({
      data: {
        bookingId: bookingWithEvent.id,
        fromStatus: "CONFIRMED",
        toStatus: "COMPLETED",
        actorId: userId,
        reasonCode: "TEST_VISIT_COMPLETE",
        source: "integration-test",
      },
    });

    const withHeld = await db.slotInventory.create({
      data: {
        outletId,
        startsAt: new Date(fortyDaysAgo.getTime() + 12 * 1_800_000),
        totalCovers: 10,
        heldCovers: 2,
        onlineCap: 8,
      },
    });
    expiredWithHeldId = withHeld.id;

    const withBooked = await db.slotInventory.create({
      data: {
        outletId,
        startsAt: new Date(fortyDaysAgo.getTime() + 13 * 1_800_000),
        totalCovers: 10,
        bookedCovers: 2,
        onlineCap: 8,
      },
    });
    expiredWithBookedId = withBooked.id;

    const recent = await db.slotInventory.create({
      data: {
        outletId,
        startsAt: fiveDaysAgo,
        totalCovers: 10,
        onlineCap: 8,
      },
    });
    recentUnreferencedId = recent.id;
  });

  afterAll(async () => {
    // BookingEvent is immutable by trigger, so clean up fixtures only by deleting non-event rows
    // or disconnecting cleanly in the throwaway test DB (tablr_ci_local).
    await db.slotInventory.deleteMany({
      where: {
        id: {
          in: [expiredWithHeldId, expiredWithBookedId, recentUnreferencedId],
        },
      },
    });
  });

  it("rejects invalid retentionDays and batchSize values", async () => {
    await expect(
      pruneExpiredSlotInventory(db, { retentionDays: 0 }),
    ).rejects.toThrow(/retentionDays/);
    await expect(
      pruneExpiredSlotInventory(db, { retentionDays: -5 }),
    ).rejects.toThrow(/retentionDays/);
    await expect(
      pruneExpiredSlotInventory(db, { batchSize: 0 }),
    ).rejects.toThrow(/batchSize/);
  });

  it("supports dryRun without deleting eligible rows", async () => {
    const dry = await pruneExpiredSlotInventory(db, {
      retentionDays: 30,
      now,
      dryRun: true,
    });
    expect(dry.dryRun).toBe(true);
    expect(dry.affectedCount).toBeGreaterThanOrEqual(3);
    const stillThere = await db.slotInventory.count({
      where: { id: { in: expiredUnreferencedIds } },
    });
    expect(stillThere).toBe(3);
  });

  it("deletes unreferenced expired rows across batches and never deletes referenced or recent rows", async () => {
    const result = await pruneExpiredSlotInventory(db, {
      retentionDays: 30,
      batchSize: 2,
      now,
    });
    expect(result.dryRun).toBe(false);
    expect(result.affectedCount).toBeGreaterThanOrEqual(3);
    expect(result.batches).toBeGreaterThanOrEqual(2);

    const remainingUnreferenced = await db.slotInventory.count({
      where: { id: { in: expiredUnreferencedIds } },
    });
    expect(remainingUnreferenced).toBe(0);

    const preserved = await db.slotInventory.findMany({
      where: {
        id: {
          in: [
            expiredWithBookingId,
            expiredWithEventId,
            expiredWithHeldId,
            expiredWithBookedId,
            recentUnreferencedId,
          ],
        },
      },
      select: { id: true },
    });
    const preservedIds = preserved.map((row) => row.id);
    expect(preservedIds).toContain(expiredWithBookingId);
    expect(preservedIds).toContain(expiredWithEventId);
    expect(preservedIds).toContain(expiredWithHeldId);
    expect(preservedIds).toContain(expiredWithBookedId);
    expect(preservedIds).toContain(recentUnreferencedId);
  });
});
