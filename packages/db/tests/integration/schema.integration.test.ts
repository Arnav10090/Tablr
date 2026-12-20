import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { BookingStatus, PrismaClient } from "@prisma/client";
import { seedDatabase } from "../../prisma/seed.js";
import { generateBookingCode } from "../../../booking-engine/src/index.js";

const db = new PrismaClient();
const suffix = `${Date.now()}`;
let userId = "";
let outletId = "";
let inventoryId = "";
let bookingId = "";

beforeAll(async () => {
  const city = await db.city.create({
    data: {
      name: `Test City ${suffix}`,
      slug: `test-city-${suffix}`,
      state: "Test",
    },
  });
  const restaurant = await db.restaurant.create({
    data: {
      name: `Test Restaurant ${suffix}`,
      slug: `test-restaurant-${suffix}`,
      description: "Integration fixture",
    },
  });
  const outlet = await db.outlet.create({
    data: {
      restaurantId: restaurant.id,
      cityId: city.id,
      name: `Test Outlet ${suffix}`,
      slug: `test-outlet-${suffix}`,
      address: "Test",
      locality: "Test",
      latitude: 1,
      longitude: 1,
      fssaiNumber: `TEST${suffix}`,
      priceForTwoPaise: 10000,
    },
  });
  const user = await db.user.create({
    data: { phone: `9${suffix.slice(-9)}` },
  });
  const slotTime = new Date(Date.now() + 86_400_000);
  const inventory = await db.slotInventory.create({
    data: {
      outletId: outlet.id,
      startsAt: slotTime,
      totalCovers: 4,
      onlineCap: 4,
    },
  });
  userId = user.id;
  outletId = outlet.id;
  inventoryId = inventory.id;
  const booking = await db.$transaction(async (tx) => {
    const created = await tx.booking.create({
      data: {
        bookingCode: generateBookingCode(),
        userId,
        outletId,
        inventoryId,
        bookingKind: "INSTANT_FREE",
        partySize: 2,
        turnMinutes: 90,
        freeCancelHours: 24,
        cancellationPolicySnapshot: "Free cancellation up to 2 hours before.",
        idempotencyKey: `integration-${suffix}`,
        slotTime,
      },
    });
    await tx.bookingEvent.create({
      data: {
        bookingId: created.id,
        fromStatus: null,
        toStatus: "HELD",
        eventType: "TRANSITION",
        actorId: userId,
        actorRole: "DINER",
        bookingVersion: 1,
        reasonCode: "TEST_FIXTURE",
        source: "integration-test",
      },
    });
    return created;
  });
  bookingId = booking.id;
});

afterAll(async () => db.$disconnect());

describe("M1 database integrity and seed", () => {
  it("keeps seeding idempotent", async () => {
    const before = await Promise.all([
      db.outlet.count(),
      db.photo.count(),
      db.slotInventory.count(),
      db.review.count(),
    ]);
    await seedDatabase(db);
    const after = await Promise.all([
      db.outlet.count(),
      db.photo.count(),
      db.slotInventory.count(),
      db.review.count(),
    ]);
    expect(after).toEqual(before);
  }, 180_000);

  it("rejects overfilled slot inventory", async () => {
    await expect(
      db.slotInventory.update({
        where: { id: inventoryId },
        data: { heldCovers: 5 },
      }),
    ).rejects.toThrow();
  });

  it("rejects held plus booked covers above total plus overbooking tolerance", async () => {
    await expect(
      db.slotInventory.update({
        where: { id: inventoryId },
        data: { overbookingTolerance: 1, heldCovers: 3, bookedCovers: 3 },
      }),
    ).rejects.toThrow();
  });

  it("rejects online party size outside 1..20", async () => {
    await expect(
      db.booking.create({
        data: {
          bookingCode: generateBookingCode(),
          userId,
          outletId,
          inventoryId,
          bookingKind: "INSTANT_FREE",
          partySize: 0,
          turnMinutes: 90,
          freeCancelHours: 24,
          cancellationPolicySnapshot: "Policy",
          idempotencyKey: `bad-party-${suffix}`,
          slotTime: new Date(Date.now() + 86_400_000),
        },
      }),
    ).rejects.toThrow();
  });

  it("rejects online party size 21", async () => {
    await expect(
      db.booking.create({
        data: {
          bookingCode: generateBookingCode(),
          userId,
          outletId,
          inventoryId,
          bookingKind: "INSTANT_FREE",
          partySize: 21,
          turnMinutes: 90,
          freeCancelHours: 24,
          cancellationPolicySnapshot: "Policy",
          idempotencyKey: `party-21-${suffix}`,
          slotTime: new Date(Date.now() + 86_400_000),
        },
      }),
    ).rejects.toThrow();
  });

  it("rejects negative currency amounts", async () => {
    await expect(
      db.$executeRaw`UPDATE "Outlet" SET "priceForTwoPaise" = -1 WHERE "id" = ${outletId}`,
    ).rejects.toThrow();
  });

  it("stores paise money fields as PostgreSQL integers", async () => {
    const fields = await db.$queryRaw<
      { table_name: string; column_name: string; data_type: string }[]
    >`
      SELECT table_name, column_name, data_type FROM information_schema.columns
      WHERE table_schema = 'public' AND column_name ILIKE '%paise'
      ORDER BY table_name, column_name`;
    expect(fields.length).toBeGreaterThanOrEqual(10);
    expect(fields.every((field) => field.data_type === "integer")).toBe(true);
  });

  it("rejects duplicate booking idempotency keys for one user", async () => {
    await expect(
      db.booking.create({
        data: {
          bookingCode: generateBookingCode(),
          userId,
          outletId,
          inventoryId,
          bookingKind: "INSTANT_FREE",
          partySize: 2,
          turnMinutes: 90,
          freeCancelHours: 24,
          cancellationPolicySnapshot: "Policy",
          idempotencyKey: `integration-${suffix}`,
          slotTime: new Date(Date.now() + 86_400_000),
        },
      }),
    ).rejects.toThrow();
  });

  it("rejects duplicate idempotency key records", async () => {
    const record = {
      key: `key-${suffix}`,
      userId,
      requestHash: "fixture-hash",
      status: "COMPLETED",
      expiresAt: new Date(Date.now() + 60_000),
    };
    await db.idempotencyKey.create({ data: record });
    await expect(db.idempotencyKey.create({ data: record })).rejects.toThrow();
  });

  it("rejects duplicate outlet slot inventory", async () => {
    const slot = await db.slotInventory.findUniqueOrThrow({
      where: { id: inventoryId },
    });
    await expect(
      db.slotInventory.create({
        data: {
          outletId,
          startsAt: slot.startsAt,
          totalCovers: 4,
          onlineCap: 4,
        },
      }),
    ).rejects.toThrow();
  });

  it("rejects BookingEvent UPDATE and DELETE for the application connection", async () => {
    const event = await db.bookingEvent.create({
      data: {
        bookingId,
        fromStatus: "HELD",
        toStatus: "HELD",
        eventType: "NOTE",
        actorId: userId,
        actorRole: "SYSTEM",
        bookingVersion: 1,
        reasonCode: "TEST_FIXTURE_NOTE",
        source: "integration-test",
      },
    });
    await expect(
      db.bookingEvent.update({
        where: { id: event.id },
        data: { source: "mutated" },
      }),
    ).rejects.toThrow(/append-only/);
    await expect(
      db.bookingEvent.delete({ where: { id: event.id } }),
    ).rejects.toThrow(/append-only/);
  });

  it("keeps the booking status enum exactly aligned with PRD 14.2", () => {
    expect(Object.values(BookingStatus)).toEqual([
      "HELD",
      "PAYMENT_PENDING",
      "PENDING_PARTNER",
      "CONFIRMED",
      "DECLINED",
      "EXPIRED",
      "FAILED",
      "CANCELLED_BY_DINER",
      "CANCELLED_BY_RESTAURANT",
      "CHECKED_IN",
      "SEATED",
      "COMPLETED",
      "NO_SHOW",
    ]);
  });

  it("removes a just-booked or just-blocked slot from live availability immediately", async () => {
    const liveDayStart = new Date(Date.UTC(2027, 0, 14, 18, 30, 0)); // 2027-01-15 00:00 IST
    const liveSlotTime = new Date(Date.UTC(2027, 0, 15, 13, 30, 0)); // 2027-01-15 19:00 IST
    const liveSlot = await db.slotInventory.create({
      data: {
        outletId,
        startsAt: liveSlotTime,
        totalCovers: 4,
        onlineCap: 4,
        heldCovers: 0,
        bookedCovers: 0,
      },
    });

    async function queryLiveSlots(partySize: number) {
      return db.$queryRaw<{ id: string }[]>`
        SELECT s.id
        FROM "SlotInventory" s
        JOIN "Outlet" o ON o.id = s."outletId"
        WHERE s."outletId" = ${outletId}
          AND o.status = 'LIVE'
          AND s."startsAt" = ${liveSlotTime}
          AND s."onlineCap" - s."heldCovers" - s."bookedCovers" >= ${partySize}
          AND s."totalCovers" + s."overbookingTolerance" - s."heldCovers" - s."bookedCovers" >= ${partySize}
          AND NOT EXISTS (
            SELECT 1 FROM "BlockedDate" b
            WHERE b."outletId" = o.id AND b.date = ${liveDayStart}
          )
      `;
    }

    expect(await queryLiveSlots(4)).toEqual([{ id: liveSlot.id }]);

    // Just-booked: consuming 2 covers leaves only 2, so partySize=4 disappears immediately.
    await db.slotInventory.update({
      where: { id: liveSlot.id },
      data: { bookedCovers: 2 },
    });
    expect(await queryLiveSlots(4)).toEqual([]);
    expect(await queryLiveSlots(2)).toEqual([{ id: liveSlot.id }]);

    // Just-blocked: blocking the date hides the slot even for partySize=2 immediately.
    await db.blockedDate.create({
      data: {
        outletId,
        date: liveDayStart,
        reason: "Private event",
      },
    });
    expect(await queryLiveSlots(2)).toEqual([]);
  });

  it("filters and sorts distance in SQL with stable tie-broken pagination", async () => {
    const citySlug = "nagpur";
    const refLat = 21.1458;
    const refLon = 79.0882;
    const maxKm = 15;

    async function fetchPage(offset: number, limit: number) {
      return db.$queryRaw<{ id: string; distanceKmRaw: number }[]>`
        SELECT o.id,
          (6371 * 2 * asin(sqrt(least(1.0,
            power(sin(radians((o.latitude::float8 - ${refLat}) / 2)), 2) +
            cos(radians(${refLat})) * cos(radians(o.latitude::float8)) *
            power(sin(radians((o.longitude::float8 - ${refLon}) / 2)), 2)
          )))) AS "distanceKmRaw"
        FROM "Outlet" o
        JOIN "City" c ON c.id = o."cityId"
        WHERE c.slug = ${citySlug}
          AND o.status = 'LIVE'
          AND (6371 * 2 * asin(sqrt(least(1.0,
            power(sin(radians((o.latitude::float8 - ${refLat}) / 2)), 2) +
            cos(radians(${refLat})) * cos(radians(o.latitude::float8)) *
            power(sin(radians((o.longitude::float8 - ${refLon}) / 2)), 2)
          )))) <= ${maxKm}
        ORDER BY "distanceKmRaw" ASC NULLS LAST, o.rating DESC, o.id ASC
        LIMIT ${limit} OFFSET ${offset}
      `;
    }

    const page1 = await fetchPage(0, 10);
    const page2 = await fetchPage(10, 10);
    const combined = await fetchPage(0, 20);

    expect(page1.length).toBeGreaterThan(0);
    expect([...page1, ...page2].map((r) => r.id)).toEqual(
      combined.map((r) => r.id),
    );
    // Every returned row satisfies the SQL distance filter and is monotonically non-decreasing.
    for (let i = 0; i < combined.length; i += 1) {
      const current = combined[i];
      const prev = i > 0 ? combined[i - 1] : undefined;
      expect(current).toBeDefined();
      if (!current) continue;
      expect(current.distanceKmRaw).toBeLessThanOrEqual(maxKm);
      if (prev) {
        expect(current.distanceKmRaw).toBeGreaterThanOrEqual(
          prev.distanceKmRaw,
        );
      }
    }
    // No duplicate IDs across paginated slices.
    expect(new Set(combined.map((r) => r.id)).size).toBe(combined.length);
  });
});
