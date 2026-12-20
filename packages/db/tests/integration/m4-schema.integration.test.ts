import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PaymentStatus, PrismaClient } from "@prisma/client";
import {
  generateBookingCode,
  getDbUtcNow,
} from "../../../booking-engine/src/index.js";

const db = new PrismaClient();
const runId = randomUUID().slice(0, 8);

let userAId = "";
let userBId = "";
let outletId = "";
let inventoryId = "";
let bookingCounter = 0;

async function createBookingFixture(
  userId: string = userAId,
  status: "HELD" | "PAYMENT_PENDING" | "CONFIRMED" = "HELD",
  partySize = 2,
) {
  bookingCounter += 1;
  const slotTime = new Date(
    Date.UTC(2027, 2, 10, 13, 30, 0) + bookingCounter * 60_000,
  );
  return db.$transaction(async (tx) => {
    const booking = await tx.booking.create({
      data: {
        userId,
        outletId,
        inventoryId,
        bookingKind:
          status === "PAYMENT_PENDING" ? "INSTANT_DEPOSIT" : "INSTANT_FREE",
        partySize,
        turnMinutes: 90,
        freeCancelHours: 24,
        cancellationPolicySnapshot: "Free cancellation up to 2 hours before.",
        status,
        idempotencyKey: `m4-bk-${runId}-${bookingCounter}`,
        slotTime,
        bookingCode: generateBookingCode(),
      },
    });
    await tx.bookingEvent.create({
      data: {
        bookingId: booking.id,
        fromStatus: null,
        toStatus: status,
        eventType: "TRANSITION",
        actorId: userId,
        actorRole: "DINER",
        bookingVersion: 1,
        reasonCode: "TEST_FIXTURE",
        source: "m4-schema-test",
      },
    });
    return booking;
  });
}

beforeAll(async () => {
  const city = await db.city.create({
    data: {
      name: `M4 City ${runId}`,
      slug: `m4-city-${runId}`,
      state: "Maharashtra",
    },
  });
  const restaurant = await db.restaurant.create({
    data: {
      name: `M4 Restaurant ${runId}`,
      slug: `m4-restaurant-${runId}`,
      description: "M4 schema integration fixture",
    },
  });
  const outlet = await db.outlet.create({
    data: {
      restaurantId: restaurant.id,
      cityId: city.id,
      name: `M4 Outlet ${runId}`,
      slug: `m4-outlet-${runId}`,
      address: "10 Test Street",
      locality: "Test Locality",
      latitude: 21.14,
      longitude: 79.08,
      fssaiNumber: `115${runId
        .replace(/[^0-9]/g, "2")
        .padEnd(11, "2")
        .slice(0, 11)}`,
      priceForTwoPaise: 150000,
    },
  });
  outletId = outlet.id;

  const [userA, userB] = await Promise.all([
    db.user.create({
      data: {
        phone: `+9181${String(Math.floor(Math.random() * 1e8)).padStart(8, "0")}`,
      },
    }),
    db.user.create({
      data: {
        phone: `+9182${String(Math.floor(Math.random() * 1e8)).padStart(8, "0")}`,
      },
    }),
  ]);
  userAId = userA.id;
  userBId = userB.id;

  const inventory = await db.slotInventory.create({
    data: {
      outletId,
      startsAt: new Date(Date.UTC(2027, 2, 10, 13, 30, 0)),
      totalCovers: 20,
      onlineCap: 14,
    },
  });
  inventoryId = inventory.id;
});

afterAll(async () => {
  await db.$disconnect();
});

describe("M4.1 schema foundation, constraints, and UTC clock", () => {
  it("scopes IdempotencyKey by (userId, endpoint, key) at the database level", async () => {
    const sharedKey = `idem-scope-${runId}`;
    const expiresAt = new Date(Date.now() + 86_400_000);

    // Same key for user A and user B on the same endpoint -> both succeed.
    await db.idempotencyKey.create({
      data: {
        userId: userAId,
        endpoint: "POST:/v1/bookings/holds",
        key: sharedKey,
        requestHash: "hash-a-holds",
        status: "COMPLETED",
        expiresAt,
      },
    });
    await db.idempotencyKey.create({
      data: {
        userId: userBId,
        endpoint: "POST:/v1/bookings/holds",
        key: sharedKey,
        requestHash: "hash-b-holds",
        status: "COMPLETED",
        expiresAt,
      },
    });

    // Same key for user A on a different endpoint -> succeeds.
    await db.idempotencyKey.create({
      data: {
        userId: userAId,
        endpoint: "POST:/v1/bookings",
        key: sharedKey,
        requestHash: "hash-a-confirm",
        status: "COMPLETED",
        expiresAt,
      },
    });

    // Same (userId, endpoint, key) -> conflicts.
    await expect(
      db.idempotencyKey.create({
        data: {
          userId: userAId,
          endpoint: "POST:/v1/bookings/holds",
          key: sharedKey,
          requestHash: "hash-a-dup",
          status: "COMPLETED",
          expiresAt,
        },
      }),
    ).rejects.toThrow();

    // Invalid status rejected by CHECK constraint.
    await expect(
      db.idempotencyKey.create({
        data: {
          userId: userAId,
          endpoint: "POST:/v1/bookings/holds",
          key: `idem-bad-status-${runId}`,
          requestHash: "hash",
          status: "BOGUS",
          expiresAt,
        },
      }),
    ).rejects.toThrow();
  });

  it("enforces SlotHold CHECK constraints (covers, extension cap, expiry bounds, release consistency)", async () => {
    const base = new Date("2027-02-01T10:00:00.000Z");
    const expires = new Date("2027-02-01T10:08:00.000Z");
    const maxExpires = new Date("2027-02-01T10:20:00.000Z");

    // Covers outside 1..20 rejected.
    for (const covers of [0, 21]) {
      const booking = await createBookingFixture();
      await expect(
        db.slotHold.create({
          data: {
            bookingId: booking.id,
            inventoryId,
            userId: userAId,
            covers,
            expiresAt: expires,
            maxExpiresAt: maxExpires,
          },
        }),
      ).rejects.toThrow();
    }

    // Valid boundary covers 1 and 20 accepted.
    const bk1 = await createBookingFixture();
    await db.slotHold.create({
      data: {
        bookingId: bk1.id,
        inventoryId,
        userId: userAId,
        covers: 1,
        extensionCount: 0,
        expiresAt: expires,
        maxExpiresAt: maxExpires,
      },
    });
    const bk20 = await createBookingFixture();
    await db.slotHold.create({
      data: {
        bookingId: bk20.id,
        inventoryId,
        userId: userAId,
        covers: 20,
        extensionCount: 3,
        expiresAt: maxExpires,
        maxExpiresAt: maxExpires,
      },
    });

    // Extension cap outside 0..3 rejected.
    for (const extensionCount of [-1, 4]) {
      const booking = await createBookingFixture();
      await expect(
        db.slotHold.create({
          data: {
            bookingId: booking.id,
            inventoryId,
            userId: userAId,
            covers: 2,
            extensionCount,
            expiresAt: expires,
            maxExpiresAt: maxExpires,
          },
        }),
      ).rejects.toThrow();
    }

    // expiresAt > maxExpiresAt rejected.
    const bkBadExp = await createBookingFixture();
    await expect(
      db.slotHold.create({
        data: {
          bookingId: bkBadExp.id,
          inventoryId,
          userId: userAId,
          covers: 2,
          expiresAt: new Date(maxExpires.getTime() + 1000),
          maxExpiresAt: maxExpires,
        },
      }),
    ).rejects.toThrow();

    // Release consistency: ACTIVE must have NULL releasedAt; non-ACTIVE must have NOT NULL releasedAt.
    const bkActiveReleased = await createBookingFixture();
    await expect(
      db.slotHold.create({
        data: {
          bookingId: bkActiveReleased.id,
          inventoryId,
          userId: userAId,
          covers: 2,
          status: "ACTIVE",
          expiresAt: expires,
          maxExpiresAt: maxExpires,
          releasedAt: base,
        },
      }),
    ).rejects.toThrow();

    for (const status of ["CONSUMED", "RELEASED", "EXPIRED"] as const) {
      const bkNonActiveNull = await createBookingFixture();
      await expect(
        db.slotHold.create({
          data: {
            bookingId: bkNonActiveNull.id,
            inventoryId,
            userId: userAId,
            covers: 2,
            status,
            expiresAt: expires,
            maxExpiresAt: maxExpires,
            releasedAt: null,
          },
        }),
      ).rejects.toThrow();

      const bkNonActiveOk = await createBookingFixture();
      await db.slotHold.create({
        data: {
          bookingId: bkNonActiveOk.id,
          inventoryId,
          userId: userAId,
          covers: 2,
          status,
          expiresAt: expires,
          maxExpiresAt: maxExpires,
          releasedAt: base,
          releaseReason: "TEST_OK",
        },
      });
    }

    // Unique bookingId enforced.
    await expect(
      db.slotHold.create({
        data: {
          bookingId: bk1.id,
          inventoryId,
          userId: userAId,
          covers: 1,
          expiresAt: expires,
          maxExpiresAt: maxExpires,
        },
      }),
    ).rejects.toThrow();
  });

  it("restricts deleting a Booking that has BookingEvent or Payment rows (ON DELETE RESTRICT)", async () => {
    const bkWithEvent = await createBookingFixture();
    await expect(
      db.booking.delete({ where: { id: bkWithEvent.id } }),
    ).rejects.toThrow(/BookingEvent_bookingId_fkey|foreign key/i);

    const bkWithPayment = await createBookingFixture(
      userAId,
      "PAYMENT_PENDING",
    );
    await db.payment.create({
      data: {
        bookingId: bkWithPayment.id,
        amountPaise: 50000,
        currency: "INR",
        purpose: "DEPOSIT",
        status: "CREATED",
        idempotencyKey: `m4-pay-restrict-${runId}`,
      },
    });
    await expect(
      db.booking.delete({ where: { id: bkWithPayment.id } }),
    ).rejects.toThrow(/Payment_bookingId_fkey|foreign key/i);
  });

  it("enforces Payment currency, refund bounds, active-order partial uniqueness, and PARTIALLY_REFUNDED", async () => {
    expect(Object.values(PaymentStatus)).toContain("PARTIALLY_REFUNDED");

    const booking = await createBookingFixture(userAId, "PAYMENT_PENDING");

    // Non-INR rejected.
    await expect(
      db.payment.create({
        data: {
          bookingId: booking.id,
          amountPaise: 50000,
          currency: "USD",
          purpose: "DEPOSIT",
          idempotencyKey: `m4-usd-${runId}`,
        },
      }),
    ).rejects.toThrow();

    // refundedPaise > amountPaise rejected.
    await expect(
      db.payment.create({
        data: {
          bookingId: booking.id,
          amountPaise: 50000,
          refundedPaise: 50001,
          purpose: "DEPOSIT",
          idempotencyKey: `m4-overref-${runId}`,
        },
      }),
    ).rejects.toThrow();

    // Two active CREATED/PENDING orders on the same booking -> blocked by partial unique index.
    await db.payment.create({
      data: {
        bookingId: booking.id,
        amountPaise: 50000,
        purpose: "DEPOSIT",
        status: "PENDING",
        idempotencyKey: `m4-active-1-${runId}`,
      },
    });
    await expect(
      db.payment.create({
        data: {
          bookingId: booking.id,
          amountPaise: 50000,
          purpose: "DEPOSIT",
          status: "CREATED",
          idempotencyKey: `m4-active-2-${runId}`,
        },
      }),
    ).rejects.toThrow();

    // PARTIALLY_REFUNDED works cleanly in DB on a separate booking (with captured fields).
    const bkPartial = await createBookingFixture(userAId, "CONFIRMED");
    const partialPayment = await db.payment.create({
      data: {
        bookingId: bkPartial.id,
        amountPaise: 10101,
        refundedPaise: 5051,
        purpose: "DEPOSIT",
        status: "PARTIALLY_REFUNDED",
        gatewayPaymentId: `gw_pay_partial_${runId}`,
        capturedAt: new Date("2027-03-10T10:00:00.000Z"),
        idempotencyKey: `m4-partial-${runId}`,
      },
    });
    expect(partialPayment.status).toBe("PARTIALLY_REFUNDED");
  });

  it("enforces Booking format/length checks and keeps SlotInventory free of mutable-column indexes", async () => {
    // Ambiguous characters rejected by Booking_bookingCode_format_check.
    await expect(
      db.$executeRaw`
        INSERT INTO "Booking" (
          "id", "userId", "outletId", "inventoryId", "bookingKind", "partySize",
          "turnMinutes", "freeCancelHours", "cancellationPolicySnapshot",
          "idempotencyKey", "slotTime", "bookingCode"
        )
        VALUES (
          ${`bad-code-${runId}`}, ${userAId}, ${outletId}, ${inventoryId}, 'INSTANT_FREE', 2,
          90, 24, 'Policy',
          ${`bad-code-k-${runId}`}, ${new Date("2027-03-11T13:30:00Z")}, '0O1IL234'
        )
      `,
    ).rejects.toThrow();

    // modificationCount > 2 rejected.
    await expect(
      db.booking.create({
        data: {
          bookingCode: generateBookingCode(),
          userId: userAId,
          outletId,
          inventoryId,
          bookingKind: "INSTANT_FREE",
          partySize: 2,
          turnMinutes: 90,
          freeCancelHours: 24,
          cancellationPolicySnapshot: "Policy",
          modificationCount: 3,
          idempotencyKey: `bad-mod-${runId}`,
          slotTime: new Date("2027-03-11T14:00:00Z"),
        },
      }),
    ).rejects.toThrow();

    // specialRequests > 200 chars rejected.
    await expect(
      db.booking.create({
        data: {
          bookingCode: generateBookingCode(),
          userId: userAId,
          outletId,
          inventoryId,
          bookingKind: "INSTANT_FREE",
          partySize: 2,
          turnMinutes: 90,
          freeCancelHours: 24,
          cancellationPolicySnapshot: "Policy",
          specialRequests: "x".repeat(201),
          idempotencyKey: `bad-req-${runId}`,
          slotTime: new Date("2027-03-11T14:30:00Z"),
        },
      }),
    ).rejects.toThrow();

    // No indexes may reference mutable SlotInventory columns.
    const indexes = await db.$queryRaw<{ indexdef: string }[]>`
      SELECT indexdef FROM pg_indexes
      WHERE schemaname = 'public' AND tablename = 'SlotInventory'
    `;
    const joined = indexes.map((i) => i.indexdef).join("\n");
    for (const mutableCol of [
      "heldCovers",
      "bookedCovers",
      "isBlocked",
      "isStopSell",
      "updatedAt",
    ]) {
      expect(joined).not.toContain(`"${mutableCol}"`);
    }
  });

  it("enforces constraints on OutboxEvent, PaymentWebhookEvent, Reconciliation*, and PartnerStrike", async () => {
    await expect(
      db.outboxEvent.create({
        data: {
          aggregateType: "BOOKING",
          aggregateId: "bk-1",
          eventType: "booking.confirmed",
          dedupeKey: `outbox-bad-${runId}`,
          payload: {},
          status: "INVALID",
        },
      }),
    ).rejects.toThrow();

    await expect(
      db.paymentWebhookEvent.create({
        data: {
          gateway: "fake",
          gatewayEventId: `wh-bad-${runId}`,
          eventType: "payment.captured",
          payloadHash: "abc",
          status: "INVALID",
        },
      }),
    ).rejects.toThrow();

    const run = await db.reconciliationRun.create({
      data: {
        kind: "FAST_PASS",
        status: "COMPLETED",
        windowStart: new Date("2026-12-20T00:00:00.000Z"),
        windowEnd: new Date("2026-12-20T00:15:00.000Z"),
      },
    });
    await expect(
      db.reconciliationMismatch.create({
        data: {
          runId: run.id,
          kind: "NOT_A_KIND",
          gateway: "fake",
        },
      }),
    ).rejects.toThrow();

    const strike = await db.partnerStrike.create({
      data: {
        outletId,
        reasonCode: "TABLE_PROMISE_UNSEATED",
        tablePromiseTriggered: true,
        creditPaise: 50000,
        actorId: "system",
      },
    });
    expect(strike.creditPaise).toBe(50000);
  });

  it("reads an accurate UTC timestamp via getDbUtcNow", async () => {
    const before = Date.now();
    const dbNow = await getDbUtcNow(db);
    const after = Date.now();
    expect(dbNow).toBeInstanceOf(Date);
    expect(dbNow.getTime()).toBeGreaterThanOrEqual(before - 5_000);
    expect(dbNow.getTime()).toBeLessThanOrEqual(after + 5_000);
  });
});
