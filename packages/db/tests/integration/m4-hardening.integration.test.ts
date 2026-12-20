import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PrismaClient, type BookingStatus } from "@prisma/client";
import { generateBookingCode } from "../../../booking-engine/src/index.js";
import { generateInventoryWindow } from "../../prisma/slot-inventory-generator.js";
import {
  PostgresAvailabilityService,
  PostgresSearchService,
} from "../../../../apps/web/src/lib/discovery/services.js";

const db = new PrismaClient();
const runId = randomUUID().slice(0, 8);

let citySlug = "";
let outletId = "";
let otherOutletId = "";
let userAId = "";
let userBId = "";
let slotAId = "";
let slotBId = "";
let seq = 0;

function nextSlotTime(offsetHours: number): Date {
  return new Date(Date.UTC(2027, 5, 1, 13, 30, 0) + offsetHours * 3_600_000);
}

async function createBookingWithEvent(opts: {
  userId?: string;
  inventoryId?: string;
  status?: BookingStatus;
  partySize?: number;
  slotTime?: Date;
  idempotencyKey?: string;
}) {
  seq += 1;
  const userId = opts.userId ?? userAId;
  const inventoryId = opts.inventoryId ?? slotAId;
  const status = opts.status ?? "HELD";
  const partySize = opts.partySize ?? 2;
  const slotTime = opts.slotTime ?? nextSlotTime(seq);
  const idempotencyKey = opts.idempotencyKey ?? `hard-bk-${runId}-${seq}`;
  return db.$transaction(async (tx) => {
    const booking = await tx.booking.create({
      data: {
        bookingCode: generateBookingCode(),
        userId,
        outletId,
        inventoryId,
        bookingKind: "INSTANT_FREE",
        partySize,
        turnMinutes: 90,
        freeCancelHours: 24,
        cancellationPolicySnapshot: "Free cancel 2h prior.",
        status,
        idempotencyKey,
        version: 1,
        slotTime,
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
        source: "m4-hardening-test",
      },
    });
    return booking;
  });
}

function getPgCode(error: unknown): string | undefined {
  if (!error || typeof error !== "object") return undefined;
  const err = error as {
    code?: unknown;
    meta?: { code?: unknown; message?: unknown };
    message?: unknown;
  };
  if (typeof err.meta?.code === "string") return err.meta.code;
  if (typeof err.code === "string" && /^[0-9A-Z]{5}$/.test(err.code)) {
    return err.code;
  }
  const msg = String(err.meta?.message ?? err.message ?? "");
  const match = msg.match(/\b(23502|23505|23514|40P01|55000)\b/);
  return match?.[1];
}

function collectNodePlans(
  plan: Record<string, unknown>,
  out: { nodeType: string; indexName: string | null }[] = [],
) {
  out.push({
    nodeType: String(plan["Node Type"] ?? ""),
    indexName:
      typeof plan["Index Name"] === "string" ? plan["Index Name"] : null,
  });
  const children = plan["Plans"];
  if (Array.isArray(children)) {
    for (const child of children) {
      if (child && typeof child === "object") {
        collectNodePlans(child as Record<string, unknown>, out);
      }
    }
  }
  return out;
}

beforeAll(async () => {
  citySlug = `hard-city-${runId}`;
  const city = await db.city.create({
    data: { name: `Hard City ${runId}`, slug: citySlug, state: "Maharashtra" },
  });
  const restaurant = await db.restaurant.create({
    data: {
      name: `Hard Restaurant ${runId}`,
      slug: `hard-rest-${runId}`,
      description: "M4.1b hardening fixture",
    },
  });
  const outlet = await db.outlet.create({
    data: {
      restaurantId: restaurant.id,
      cityId: city.id,
      name: `Hard Outlet ${runId}`,
      slug: `hard-outlet-${runId}`,
      address: "1 Hardening Way",
      locality: "Center",
      latitude: 21.14,
      longitude: 79.08,
      fssaiNumber: `11599${runId
        .replace(/[^0-9]/g, "3")
        .padEnd(9, "3")
        .slice(0, 9)}`,
      priceForTwoPaise: 120000,
    },
  });
  outletId = outlet.id;

  const otherOutlet = await db.outlet.create({
    data: {
      restaurantId: restaurant.id,
      cityId: city.id,
      name: `Hard Outlet B ${runId}`,
      slug: `hard-outlet-b-${runId}`,
      address: "2 Hardening Way",
      locality: "West",
      latitude: 21.15,
      longitude: 79.09,
      fssaiNumber: `11588${runId
        .replace(/[^0-9]/g, "4")
        .padEnd(9, "4")
        .slice(0, 9)}`,
      priceForTwoPaise: 140000,
    },
  });
  otherOutletId = otherOutlet.id;

  await db.servicePeriod.create({
    data: {
      outletId,
      name: "Dinner",
      weekdays: [0, 1, 2, 3, 4, 5, 6],
      opensAt: "19:00",
      closesAt: "21:00",
      intervalMinutes: 30,
      turnMinutes: 90,
    },
  });
  await db.diningTable.create({
    data: { outletId, name: "T1", capacity: 10, section: "Indoor" },
  });

  const [uA, uB] = await Promise.all([
    db.user.create({
      data: {
        phone: `+9171${String(Math.floor(Math.random() * 1e8)).padStart(8, "0")}`,
      },
    }),
    db.user.create({
      data: {
        phone: `+9172${String(Math.floor(Math.random() * 1e8)).padStart(8, "0")}`,
      },
    }),
  ]);
  userAId = uA.id;
  userBId = uB.id;

  const [sA, sB] = await Promise.all([
    db.slotInventory.create({
      data: {
        outletId,
        startsAt: new Date("2027-06-01T13:30:00.000Z"), // 19:00 IST
        totalCovers: 20,
        onlineCap: 14,
      },
    }),
    db.slotInventory.create({
      data: {
        outletId,
        startsAt: new Date("2027-06-01T14:00:00.000Z"), // 19:30 IST
        totalCovers: 20,
        onlineCap: 14,
      },
    }),
  ]);
  slotAId = sA.id;
  slotBId = sB.id;
});

afterAll(async () => {
  await db.$executeRaw`
    DELETE FROM "OutboxEvent" WHERE "dedupeKey" LIKE ${`explain-${runId}-%`}
  `;
  await db.$executeRaw`
    DELETE FROM "PaymentWebhookEvent" WHERE "gateway" = ${`explain-${runId}`}
  `;
  await db.$disconnect();
});

describe("M4.1b hardening (A1-A6)", () => {
  it("A1: rejects inserts omitting dropped-default columns (23502)", async () => {
    // Booking without bookingKind, turnMinutes, freeCancelHours, cancellationPolicySnapshot.
    const bookingChecks: [string, Promise<unknown>][] = [
      [
        "Booking.bookingKind",
        db.$executeRaw`
          INSERT INTO "Booking" ("id","bookingCode","userId","outletId","inventoryId","partySize","turnMinutes","freeCancelHours","cancellationPolicySnapshot","idempotencyKey","slotTime")
          VALUES (${`a1-bk-kind-${runId}`}, ${generateBookingCode()}, ${userAId}, ${outletId}, ${slotAId}, 2, 90, 24, 'Policy', ${`a1-k1-${runId}`}, ${nextSlotTime(100)})
        `,
      ],
      [
        "Booking.turnMinutes",
        db.$executeRaw`
          INSERT INTO "Booking" ("id","bookingCode","userId","outletId","inventoryId","bookingKind","partySize","freeCancelHours","cancellationPolicySnapshot","idempotencyKey","slotTime")
          VALUES (${`a1-bk-turn-${runId}`}, ${generateBookingCode()}, ${userAId}, ${outletId}, ${slotAId}, 'INSTANT_FREE', 2, 24, 'Policy', ${`a1-k2-${runId}`}, ${nextSlotTime(101)})
        `,
      ],
      [
        "Booking.freeCancelHours",
        db.$executeRaw`
          INSERT INTO "Booking" ("id","bookingCode","userId","outletId","inventoryId","bookingKind","partySize","turnMinutes","cancellationPolicySnapshot","idempotencyKey","slotTime")
          VALUES (${`a1-bk-fch-${runId}`}, ${generateBookingCode()}, ${userAId}, ${outletId}, ${slotAId}, 'INSTANT_FREE', 2, 90, 'Policy', ${`a1-k3-${runId}`}, ${nextSlotTime(102)})
        `,
      ],
      [
        "Booking.cancellationPolicySnapshot",
        db.$executeRaw`
          INSERT INTO "Booking" ("id","bookingCode","userId","outletId","inventoryId","bookingKind","partySize","turnMinutes","freeCancelHours","idempotencyKey","slotTime")
          VALUES (${`a1-bk-pol-${runId}`}, ${generateBookingCode()}, ${userAId}, ${outletId}, ${slotAId}, 'INSTANT_FREE', 2, 90, 24, ${`a1-k4-${runId}`}, ${nextSlotTime(103)})
        `,
      ],
    ];
    for (const [label, promise] of bookingChecks) {
      await expect(promise, label).rejects.toThrow(/23502|null value/i);
    }

    const bk = await createBookingWithEvent({});
    const eventChecks: [string, Promise<unknown>][] = [
      [
        "BookingEvent.eventType",
        db.$executeRaw`
          INSERT INTO "BookingEvent" ("id","bookingId","fromStatus","toStatus","actorId","actorRole","bookingVersion","reasonCode","source")
          VALUES (${`a1-ev-1-${runId}`}, ${bk.id}, 'HELD', 'HELD', ${userAId}, 'SYSTEM', 1, 'R', 'S')
        `,
      ],
      [
        "BookingEvent.actorRole",
        db.$executeRaw`
          INSERT INTO "BookingEvent" ("id","bookingId","fromStatus","toStatus","eventType","actorId","bookingVersion","reasonCode","source")
          VALUES (${`a1-ev-2-${runId}`}, ${bk.id}, 'HELD', 'HELD', 'NOTE', ${userAId}, 1, 'R', 'S')
        `,
      ],
      [
        "BookingEvent.bookingVersion",
        db.$executeRaw`
          INSERT INTO "BookingEvent" ("id","bookingId","fromStatus","toStatus","eventType","actorId","actorRole","reasonCode","source")
          VALUES (${`a1-ev-3-${runId}`}, ${bk.id}, 'HELD', 'HELD', 'NOTE', ${userAId}, 'SYSTEM', 'R', 'S')
        `,
      ],
    ];
    for (const [label, promise] of eventChecks) {
      await expect(promise, label).rejects.toThrow(/23502|null value/i);
    }

    await expect(
      db.$executeRaw`
        INSERT INTO "IdempotencyKey" ("userId","endpoint","key","requestHash","expiresAt")
        VALUES (${userAId}, 'POST:/v1/test', ${`a1-idem-${runId}`}, 'h', ${nextSlotTime(24)})
      `,
    ).rejects.toThrow(/23502|null value/i);

    await expect(
      db.$executeRaw`
        INSERT INTO "Payment" ("id","bookingId","amountPaise","idempotencyKey")
        VALUES (${`a1-pay-${runId}`}, ${bk.id}, 50000, ${`a1-pay-k-${runId}`})
      `,
    ).rejects.toThrow(/23502|null value/i);
  });

  it("A2: blocks terminal status changes via raw SQL, updateMany, and Prisma update", async () => {
    const terminalStatuses: BookingStatus[] = [
      "EXPIRED",
      "FAILED",
      "DECLINED",
      "CANCELLED_BY_DINER",
      "CANCELLED_BY_RESTAURANT",
      "COMPLETED",
      "NO_SHOW",
    ];
    for (const status of terminalStatuses) {
      const bk = await createBookingWithEvent({ status });
      await expect(
        db.$transaction(async (tx) => {
          // eslint-disable-next-line tablr/no-direct-booking-status-update -- testing DB trigger backstop
          await tx.$executeRaw`
            UPDATE "Booking" SET "status" = 'CONFIRMED', "version" = 2 WHERE "id" = ${bk.id}
          `;
        }),
        `raw SQL ${status}`,
      ).rejects.toThrow(/Terminal Booking status/i);
    }

    const bkExpired = await createBookingWithEvent({ status: "EXPIRED" });
    await expect(
      db.$transaction(async (tx) => {
        // eslint-disable-next-line tablr/no-direct-booking-status-update -- testing DB trigger backstop
        await tx.booking.update({
          where: { id: bkExpired.id },
          data: { status: "CONFIRMED", version: 2 },
        });
      }),
    ).rejects.toThrow(/Terminal Booking status/i);

    await expect(
      db.$transaction(async (tx) => {
        // eslint-disable-next-line tablr/no-direct-booking-status-update -- testing DB trigger backstop
        await tx.booking.updateMany({
          where: { id: bkExpired.id },
          data: { status: "CONFIRMED", version: 2 },
        });
      }),
    ).rejects.toThrow(/Terminal Booking status/i);
  });

  it("A2: requires version = old.version + 1 on mutation and forbids version decrease", async () => {
    const bk = await createBookingWithEvent({ status: "CONFIRMED" });

    // Status change without version bump fails.
    await expect(
      // eslint-disable-next-line tablr/no-direct-booking-status-update -- testing DB trigger backstop
      db.$executeRaw`
        UPDATE "Booking" SET "status" = 'CHECKED_IN' WHERE "id" = ${bk.id}
      `,
    ).rejects.toThrow(/requires version = old\.version \+ 1/i);

    // Status change jumping +2 fails.
    await expect(
      // eslint-disable-next-line tablr/no-direct-booking-status-update -- testing DB trigger backstop
      db.booking.update({
        where: { id: bk.id },
        data: { status: "CHECKED_IN", version: 3 },
      }),
    ).rejects.toThrow(/requires version = old\.version \+ 1/i);

    // partySize, inventoryId, slotTime without bump all fail.
    await expect(
      db.booking.update({ where: { id: bk.id }, data: { partySize: 4 } }),
    ).rejects.toThrow(/requires version = old\.version \+ 1/i);
    await expect(
      db.booking.update({
        where: { id: bk.id },
        data: { inventoryId: slotBId },
      }),
    ).rejects.toThrow(/requires version = old\.version \+ 1/i);
    await expect(
      db.booking.update({
        where: { id: bk.id },
        data: { slotTime: nextSlotTime(200) },
      }),
    ).rejects.toThrow(/requires version = old\.version \+ 1/i);

    // Valid transition to v2 + matching event succeeds; then version decrease 2 -> 1 fails.
    await db.$transaction(async (tx) => {
      // eslint-disable-next-line tablr/no-direct-booking-status-update -- testing DB trigger backstop
      await tx.booking.update({
        where: { id: bk.id },
        data: { status: "CHECKED_IN", version: 2 },
      });
      await tx.bookingEvent.create({
        data: {
          bookingId: bk.id,
          fromStatus: "CONFIRMED",
          toStatus: "CHECKED_IN",
          eventType: "TRANSITION",
          actorId: userAId,
          actorRole: "PARTNER",
          bookingVersion: 2,
          reasonCode: "CHECKED_IN",
          source: "m4-hardening-test",
        },
      });
    });

    await expect(
      db.booking.update({ where: { id: bk.id }, data: { version: 1 } }),
    ).rejects.toThrow(/version cannot decrease/i);
  });

  it("A2: enforces deferred event-at-commit, unique mutation event per version, and allows NOTE events", async () => {
    // Insert without matching BookingEvent fails at commit.
    await expect(
      db.booking.create({
        data: {
          bookingCode: generateBookingCode(),
          userId: userAId,
          outletId,
          inventoryId: slotAId,
          bookingKind: "INSTANT_FREE",
          partySize: 2,
          turnMinutes: 90,
          freeCancelHours: 24,
          cancellationPolicySnapshot: "Policy",
          status: "HELD",
          idempotencyKey: `a2-no-ev-${runId}`,
          slotTime: nextSlotTime(300),
        },
      }),
    ).rejects.toThrow(
      /requires a matching TRANSITION or MODIFIED BookingEvent/i,
    );

    // Update bumping version without a TRANSITION/MODIFIED event (only a NOTE event) fails at commit.
    const bk = await createBookingWithEvent({ status: "HELD" });
    await expect(
      db.$transaction(async (tx) => {
        // eslint-disable-next-line tablr/no-direct-booking-status-update -- testing DB trigger backstop
        await tx.booking.update({
          where: { id: bk.id },
          data: { status: "CONFIRMED", version: 2 },
        });
        await tx.bookingEvent.create({
          data: {
            bookingId: bk.id,
            fromStatus: "HELD",
            toStatus: "CONFIRMED",
            eventType: "NOTE",
            actorId: userAId,
            actorRole: "SYSTEM",
            bookingVersion: 2,
            reasonCode: "NOTE_ONLY",
            source: "m4-hardening-test",
          },
        });
      }),
    ).rejects.toThrow(
      /requires a matching TRANSITION or MODIFIED BookingEvent/i,
    );

    // Duplicate (bookingId, bookingVersion) with TRANSITION/MODIFIED fails.
    await expect(
      db.bookingEvent.create({
        data: {
          bookingId: bk.id,
          fromStatus: null,
          toStatus: "HELD",
          eventType: "TRANSITION",
          actorId: userAId,
          actorRole: "DINER",
          bookingVersion: 1,
          reasonCode: "DUP_V1",
          source: "m4-hardening-test",
        },
      }),
    ).rejects.toThrow(/BookingEvent_booking_version_mutation_key|unique/i);

    // Multiple NOTE events at the same bookingVersion are allowed.
    await db.bookingEvent.create({
      data: {
        bookingId: bk.id,
        fromStatus: "HELD",
        toStatus: "HELD",
        eventType: "NOTE",
        actorId: "system",
        actorRole: "SYSTEM",
        bookingVersion: 1,
        reasonCode: "NOTE_1",
        source: "m4-hardening-test",
      },
    });
    await db.bookingEvent.create({
      data: {
        bookingId: bk.id,
        fromStatus: "HELD",
        toStatus: "HELD",
        eventType: "NOTE",
        actorId: "system",
        actorRole: "SYSTEM",
        bookingVersion: 1,
        reasonCode: "NOTE_2",
        source: "m4-hardening-test",
      },
    });
  });

  it("A3: enforces Payment captured-field CHECK, Refund.bookingId NOT NULL, and Refund ceiling", async () => {
    const bk = await createBookingWithEvent({ status: "PAYMENT_PENDING" });

    // Missing gatewayPaymentId or capturedAt rejected for SUCCEEDED, PARTIALLY_REFUNDED, REFUNDED.
    for (const status of [
      "SUCCEEDED",
      "PARTIALLY_REFUNDED",
      "REFUNDED",
    ] as const) {
      await expect(
        db.payment.create({
          data: {
            bookingId: bk.id,
            purpose: "DEPOSIT",
            amountPaise: 10000,
            status,
            gatewayPaymentId: null,
            capturedAt: new Date(),
            idempotencyKey: `a3-no-gw-${status}-${runId}`,
          },
        }),
      ).rejects.toThrow(/Payment_captured_fields_check/i);

      await expect(
        db.payment.create({
          data: {
            bookingId: bk.id,
            purpose: "DEPOSIT",
            amountPaise: 10000,
            status,
            gatewayPaymentId: `gw-${status}-${runId}`,
            capturedAt: null,
            idempotencyKey: `a3-no-cap-${status}-${runId}`,
          },
        }),
      ).rejects.toThrow(/Payment_captured_fields_check/i);
    }

    const payment = await db.payment.create({
      data: {
        bookingId: bk.id,
        purpose: "DEPOSIT",
        amountPaise: 10000,
        status: "SUCCEEDED",
        gatewayPaymentId: `gw-ok-${runId}`,
        capturedAt: new Date("2027-06-01T10:00:00.000Z"),
        idempotencyKey: `a3-pay-ok-${runId}`,
      },
    });

    // Refund.bookingId NOT NULL enforced.
    await expect(
      db.$executeRaw`
        INSERT INTO "Refund" ("id","paymentId","bookingId","amountPaise","reasonCode","status")
        VALUES (${`a3-null-bk-${runId}`}, ${payment.id}, NULL, 1000, 'TEST', 'PENDING')
      `,
    ).rejects.toThrow(/23502|null value/i);

    // FAILED refund does not count toward ceiling.
    const failedRefund = await db.refund.create({
      data: {
        paymentId: payment.id,
        bookingId: bk.id,
        amountPaise: 10000,
        reasonCode: "PRIOR_FAIL",
        status: "FAILED",
      },
    });

    // Single refund exceeding amountPaise rejected.
    await expect(
      db.refund.create({
        data: {
          paymentId: payment.id,
          bookingId: bk.id,
          amountPaise: 10001,
          reasonCode: "TOO_BIG",
          status: "PENDING",
        },
      }),
    ).rejects.toThrow(/exceed Payment/i);

    // Sequential sum exceeding ceiling rejected; updating FAILED -> PENDING over ceiling rejected.
    await db.refund.create({
      data: {
        paymentId: payment.id,
        bookingId: bk.id,
        amountPaise: 6000,
        reasonCode: "PART_1",
        status: "SUCCEEDED",
      },
    });
    await expect(
      db.refund.create({
        data: {
          paymentId: payment.id,
          bookingId: bk.id,
          amountPaise: 4001,
          reasonCode: "PART_2_OVER",
          status: "PENDING",
        },
      }),
    ).rejects.toThrow(/exceed Payment/i);
    await expect(
      db.refund.update({
        where: { id: failedRefund.id },
        data: { status: "PENDING" },
      }),
    ).rejects.toThrow(/exceed Payment/i);
  });

  it("A3: two concurrent refunds exceeding Payment.amountPaise allow exactly one winner with no deadlock", async () => {
    const bk = await createBookingWithEvent({ status: "CONFIRMED" });
    const payment = await db.payment.create({
      data: {
        bookingId: bk.id,
        purpose: "DEPOSIT",
        amountPaise: 10000,
        status: "SUCCEEDED",
        gatewayPaymentId: `gw-race-${runId}`,
        capturedAt: new Date("2027-06-01T10:00:00.000Z"),
        idempotencyKey: `a3-race-pay-${runId}`,
      },
    });

    const client1 = new PrismaClient();
    const client2 = new PrismaClient();
    try {
      const results = await Promise.allSettled([
        client1.refund.create({
          data: {
            paymentId: payment.id,
            bookingId: bk.id,
            amountPaise: 6000,
            reasonCode: "RACE_1",
            status: "PENDING",
            idempotencyKey: `race-ref-1-${runId}`,
          },
        }),
        client2.refund.create({
          data: {
            paymentId: payment.id,
            bookingId: bk.id,
            amountPaise: 6000,
            reasonCode: "RACE_2",
            status: "PENDING",
            idempotencyKey: `race-ref-2-${runId}`,
          },
        }),
      ]);

      const fulfilled = results.filter((r) => r.status === "fulfilled");
      const rejected = results.filter((r) => r.status === "rejected");
      expect(fulfilled.length).toBe(1);
      expect(rejected.length).toBe(1);
      const err = (rejected[0] as PromiseRejectedResult).reason;
      expect(getPgCode(err)).toBe("23514");
    } finally {
      await Promise.all([client1.$disconnect(), client2.$disconnect()]);
    }
  });

  it("A4: drops holdExpiresAt/partnerDeadlineAt/global booking idempotency index and requires bookingCode", async () => {
    const cols = await db.$queryRaw<{ column_name: string }[]>`
      SELECT column_name
      FROM information_schema.columns
      WHERE table_schema = 'public'
        AND table_name = 'Booking'
        AND column_name IN ('holdExpiresAt', 'partnerDeadlineAt')
    `;
    expect(cols).toEqual([]);

    const globalIdx = await db.$queryRaw<{ indexname: string }[]>`
      SELECT indexname FROM pg_indexes
      WHERE schemaname = 'public' AND tablename = 'Booking' AND indexname = 'Booking_idempotencyKey_key'
    `;
    expect(globalIdx).toEqual([]);

    // Same Booking.idempotencyKey across two distinct users now succeeds.
    const sharedKey = `shared-bk-idem-${runId}`;
    const b1 = await createBookingWithEvent({
      userId: userAId,
      idempotencyKey: sharedKey,
    });
    const b2 = await createBookingWithEvent({
      userId: userBId,
      idempotencyKey: sharedKey,
    });
    expect(b1.id).not.toBe(b2.id);

    // bookingCode NOT NULL enforced.
    await expect(
      db.$executeRaw`
        INSERT INTO "Booking" ("id","userId","outletId","inventoryId","bookingKind","partySize","turnMinutes","freeCancelHours","cancellationPolicySnapshot","idempotencyKey","slotTime")
        VALUES (${`a4-null-code-${runId}`}, ${userAId}, ${outletId}, ${slotAId}, 'INSTANT_FREE', 2, 90, 24, 'Policy', ${`a4-null-k-${runId}`}, ${nextSlotTime(400)})
      `,
    ).rejects.toThrow(/23502|null value/i);
  });

  it("A5: enforces PartnerStrike partial unique index and SlotInventory onlineCap >= 0 check", async () => {
    const bk = await createBookingWithEvent({
      status: "CANCELLED_BY_RESTAURANT",
    });
    await db.partnerStrike.create({
      data: {
        outletId,
        bookingId: bk.id,
        reasonCode: "PARTNER_CANCEL",
        actorId: "system",
      },
    });
    await expect(
      db.partnerStrike.create({
        data: {
          outletId,
          bookingId: bk.id,
          reasonCode: "PARTNER_CANCEL",
          actorId: "system",
        },
      }),
    ).rejects.toThrow(/PartnerStrike_bookingId_reasonCode_key|unique/i);

    // Two strikes with NULL bookingId and the same reasonCode are allowed.
    await db.partnerStrike.createMany({
      data: [
        {
          outletId,
          bookingId: null,
          reasonCode: "MANUAL_WARNING",
          actorId: "admin",
        },
        {
          outletId,
          bookingId: null,
          reasonCode: "MANUAL_WARNING",
          actorId: "admin",
        },
      ],
    });

    await expect(
      db.slotInventory.create({
        data: {
          outletId,
          startsAt: nextSlotTime(500),
          totalCovers: 10,
          onlineCap: -1,
        },
      }),
    ).rejects.toThrow(/onlineCap_nonnegative|covers_nonnegative/i);
  });

  it("A5: EXPLAIN proves outbox reclaim and webhook replay use partial indexes on 100k mixed rows", async () => {
    await db.$executeRaw`
      INSERT INTO "OutboxEvent" (
        "id","aggregateType","aggregateId","eventType","dedupeKey","payload",
        "status","attempts","maxAttempts","nextAttemptAt","lockedAt","createdAt","publishedAt"
      )
      SELECT
        ${`ox-${runId}-`} || g,
        'BOOKING',
        'bk-' || g,
        'booking.confirmed',
        ${`explain-${runId}-`} || g,
        '{}'::jsonb,
        CASE
          WHEN g <= 200 THEN 'PROCESSING'
          WHEN g <= 1000 THEN 'PENDING'
          WHEN g <= 1100 THEN 'DEAD_LETTER'
          ELSE 'PUBLISHED'
        END,
        1,
        8,
        timezone('UTC', now())::timestamp(3),
        CASE WHEN g <= 200 THEN timezone('UTC', now())::timestamp(3) - make_interval(mins => g % 10) ELSE NULL END,
        timezone('UTC', now())::timestamp(3) - make_interval(secs => g),
        CASE WHEN g > 1100 THEN timezone('UTC', now())::timestamp(3) - make_interval(secs => g) ELSE NULL END
      FROM generate_series(1, 100000) AS g
    `;
    await db.$executeRaw`ANALYZE "OutboxEvent"`;

    const outboxExplain = await db.$queryRaw<
      { "QUERY PLAN": { Plan: Record<string, unknown> }[] }[]
    >`
      EXPLAIN (FORMAT JSON)
      SELECT id FROM "OutboxEvent"
      WHERE "status" = 'PROCESSING'
        AND "lockedAt" <= timezone('UTC', now())::timestamp(3) - interval '2 minutes'
      ORDER BY "lockedAt" ASC
      LIMIT 100
    `;
    const outboxNodes = collectNodePlans(
      outboxExplain[0]?.["QUERY PLAN"]?.[0]?.Plan ?? {},
    );
    expect(
      outboxNodes.some(
        (n) => n.indexName === "OutboxEvent_processing_lockedAt_idx",
      ),
      JSON.stringify(outboxNodes),
    ).toBe(true);

    await db.$executeRaw`
      INSERT INTO "PaymentWebhookEvent" (
        "gateway","gatewayEventId","eventType","payloadHash","status","attempts","receivedAt","processedAt"
      )
      SELECT
        ${`explain-${runId}`},
        'ev-' || g,
        'payment.captured',
        'hash-' || g,
        CASE
          WHEN g <= 100 THEN 'RECEIVED'
          WHEN g <= 250 THEN 'FAILED'
          WHEN g <= 1000 THEN 'IGNORED'
          ELSE 'PROCESSED'
        END,
        1,
        timezone('UTC', now())::timestamp(3) - make_interval(secs => g),
        CASE WHEN g > 250 THEN timezone('UTC', now())::timestamp(3) ELSE NULL END
      FROM generate_series(1, 100000) AS g
    `;
    await db.$executeRaw`ANALYZE "PaymentWebhookEvent"`;

    const webhookExplain = await db.$queryRaw<
      { "QUERY PLAN": { Plan: Record<string, unknown> }[] }[]
    >`
      EXPLAIN (FORMAT JSON)
      SELECT "gateway", "gatewayEventId" FROM "PaymentWebhookEvent"
      WHERE "status" IN ('RECEIVED', 'FAILED')
        AND "receivedAt" <= timezone('UTC', now())::timestamp(3) - interval '1 minute'
      ORDER BY "receivedAt" ASC
      LIMIT 100
    `;
    const webhookNodes = collectNodePlans(
      webhookExplain[0]?.["QUERY PLAN"]?.[0]?.Plan ?? {},
    );
    expect(
      webhookNodes.some(
        (n) => n.indexName === "PaymentWebhookEvent_retry_receivedAt_idx",
      ),
      JSON.stringify(webhookNodes),
    ).toBe(true);
  }, 60_000);

  it("A6: excludes isBlocked and isStopSell slots from availability & search reads and preserves flags on regeneration", async () => {
    const dayKey = "2027-06-15";
    const openAt = new Date("2027-06-15T13:30:00.000Z"); // 19:00 IST
    const blockedAt = new Date("2027-06-15T14:00:00.000Z"); // 19:30 IST
    const stopSellAt = new Date("2027-06-15T14:30:00.000Z"); // 20:00 IST
    const otherBlockedAt = new Date("2027-06-15T13:30:00.000Z");

    const [, blockedSlot, stopSellSlot] = await Promise.all([
      db.slotInventory.create({
        data: {
          outletId,
          startsAt: openAt,
          totalCovers: 10,
          onlineCap: 7,
        },
      }),
      db.slotInventory.create({
        data: {
          outletId,
          startsAt: blockedAt,
          totalCovers: 10,
          onlineCap: 7,
          isBlocked: true,
          blockedReason: "Private event",
        },
      }),
      db.slotInventory.create({
        data: {
          outletId,
          startsAt: stopSellAt,
          totalCovers: 10,
          onlineCap: 7,
          isStopSell: true,
        },
      }),
      db.slotInventory.create({
        data: {
          outletId: otherOutletId,
          startsAt: otherBlockedAt,
          totalCovers: 10,
          onlineCap: 7,
          isStopSell: true,
        },
      }),
    ]);

    const availability = new PostgresAvailabilityService();
    const liveDetails = await availability.findLiveSlotDetailsForOutlet({
      outletId,
      date: dayKey,
      partySize: 2,
      cutoffMinutes: 60,
      now: new Date("2027-06-14T10:00:00.000Z"),
    });
    expect(liveDetails.map((s) => s.startsAt)).toEqual([openAt.toISOString()]);

    const availMap = await availability.findAvailable({
      city: citySlug,
      date: dayKey,
      time: "19:00",
      partySize: 2,
    });
    expect(availMap.get(outletId)).toEqual([openAt.toISOString()]);
    expect(availMap.has(otherOutletId)).toBe(false);

    const altDates = await availability.findAlternativeDatesForOutlet({
      outletId: otherOutletId,
      partySize: 2,
      excludeDate: "2027-06-14",
      windowDays: 10,
      cutoffMinutes: 60,
      now: new Date("2027-06-14T10:00:00.000Z"),
    });
    expect(altDates.map((d) => d.date)).not.toContain(dayKey);

    const search = new PostgresSearchService(availability);
    const searchPage = await search.search({
      city: citySlug,
      date: dayKey,
      time: "19:00",
      partySize: 2,
    });
    expect(searchPage.items.map((item) => item.id)).toEqual([outletId]);

    // Regenerating the window must never reset isBlocked or isStopSell.
    await generateInventoryWindow(db, {
      outletId,
      startDate: new Date("2027-06-15T00:00:00.000Z"),
      days: 1,
    });
    const [reloadedBlocked, reloadedStopSell] = await Promise.all([
      db.slotInventory.findUniqueOrThrow({ where: { id: blockedSlot.id } }),
      db.slotInventory.findUniqueOrThrow({ where: { id: stopSellSlot.id } }),
    ]);
    expect(reloadedBlocked.isBlocked).toBe(true);
    expect(reloadedBlocked.blockedReason).toBe("Private event");
    expect(reloadedStopSell.isStopSell).toBe(true);
  });
});
