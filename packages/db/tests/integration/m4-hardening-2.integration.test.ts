import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PrismaClient, type BookingStatus } from "@prisma/client";
import {
  BOOKING_STATUSES,
  TRANSITION_RULES,
  generateBookingCode,
} from "../../../booking-engine/src/index.js";

const db = new PrismaClient();
const runId = randomUUID().slice(0, 8);

const FROZEN_ON_TERMINAL_COLUMNS = [
  "id",
  "bookingCode",
  "userId",
  "outletId",
  "inventoryId",
  "offerId",
  "parentBookingId",
  "bookingKind",
  "partySize",
  "turnMinutes",
  "depositPaise",
  "prepaidAmountPaise",
  "freeCancelHours",
  "cancellationPolicySnapshot",
  "modificationCount",
  "status",
  "idempotencyKey",
  "version",
  "slotTime",
  "specialRequests",
  "specialRequestTags",
  "qrTokenHash",
  "confirmedAt",
  "cancelledAt",
  "checkedInAt",
  "seatedAt",
  "completedAt",
  "noShowAt",
  "declinedAt",
  "expiredAt",
  "createdAt",
] as const;

const ALLOWED_ON_TERMINAL_COLUMNS = ["updatedAt"] as const;

let outletAId = "";
let outletBId = "";
let userAId = "";
let userBId = "";
let slotAId = "";
let slotBId = "";
let offerId = "";
let parentBookingId = "";
let seq = 0;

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
  return msg.match(/\b(23502|23503|23505|23514|40P01|55000)\b/)?.[1];
}

function nextSlotTime(): Date {
  seq += 1;
  return new Date(Date.UTC(2027, 7, 1, 13, 30, 0) + seq * 3_600_000);
}

async function createBooking(opts: {
  userId?: string;
  outletId?: string;
  inventoryId?: string;
  status?: BookingStatus;
  bookingKind?:
    "INSTANT_FREE" | "INSTANT_DEPOSIT" | "REQUEST" | "PREPAID_VOUCHER";
  depositPaise?: number;
}) {
  seq += 1;
  const userId = opts.userId ?? userAId;
  const outletId = opts.outletId ?? outletAId;
  const inventoryId = opts.inventoryId ?? slotAId;
  const status = opts.status ?? "HELD";
  return db.$transaction(async (tx) => {
    const bk = await tx.booking.create({
      data: {
        bookingCode: generateBookingCode(),
        userId,
        outletId,
        inventoryId,
        bookingKind: opts.bookingKind ?? "INSTANT_FREE",
        partySize: 2,
        turnMinutes: 90,
        depositPaise: opts.depositPaise ?? 0,
        freeCancelHours: 24,
        cancellationPolicySnapshot: "Free cancel 2h prior.",
        status,
        idempotencyKey: `h2-${runId}-${seq}`,
        version: 1,
        slotTime: nextSlotTime(),
      },
    });
    await tx.bookingEvent.create({
      data: {
        bookingId: bk.id,
        fromStatus: null,
        toStatus: status,
        eventType: "TRANSITION",
        actorId: userId,
        actorRole: "DINER",
        bookingVersion: 1,
        reasonCode: "TEST_FIXTURE",
        source: "m4-hardening-2-test",
      },
    });
    return bk;
  });
}

beforeAll(async () => {
  const city = await db.city.create({
    data: {
      name: `H2 City ${runId}`,
      slug: `h2-city-${runId}`,
      state: "Maharashtra",
    },
  });
  const restaurant = await db.restaurant.create({
    data: {
      name: `H2 Rest ${runId}`,
      slug: `h2-rest-${runId}`,
      description: "Hardening v2 fixture",
    },
  });
  const [oA, oB] = await Promise.all([
    db.outlet.create({
      data: {
        restaurantId: restaurant.id,
        cityId: city.id,
        name: `H2 Outlet A ${runId}`,
        slug: `h2-outlet-a-${runId}`,
        address: "1 Guard St",
        locality: "Center",
        latitude: 21.14,
        longitude: 79.08,
        fssaiNumber: `11544${runId
          .replace(/[^0-9]/g, "7")
          .padEnd(9, "7")
          .slice(0, 9)}`,
        priceForTwoPaise: 120000,
      },
    }),
    db.outlet.create({
      data: {
        restaurantId: restaurant.id,
        cityId: city.id,
        name: `H2 Outlet B ${runId}`,
        slug: `h2-outlet-b-${runId}`,
        address: "2 Guard St",
        locality: "West",
        latitude: 21.15,
        longitude: 79.09,
        fssaiNumber: `11533${runId
          .replace(/[^0-9]/g, "8")
          .padEnd(9, "8")
          .slice(0, 9)}`,
        priceForTwoPaise: 150000,
      },
    }),
  ]);
  outletAId = oA.id;
  outletBId = oB.id;

  const [uA, uB] = await Promise.all([
    db.user.create({
      data: {
        phone: `+9161${String(Math.floor(Math.random() * 1e8)).padStart(8, "0")}`,
      },
    }),
    db.user.create({
      data: {
        phone: `+9162${String(Math.floor(Math.random() * 1e8)).padStart(8, "0")}`,
      },
    }),
  ]);
  userAId = uA.id;
  userBId = uB.id;

  const [sA, sB] = await Promise.all([
    db.slotInventory.create({
      data: {
        outletId: outletAId,
        startsAt: new Date("2027-08-01T13:30:00.000Z"),
        totalCovers: 20,
        onlineCap: 14,
      },
    }),
    db.slotInventory.create({
      data: {
        outletId: outletAId,
        startsAt: new Date("2027-08-01T14:00:00.000Z"),
        totalCovers: 20,
        onlineCap: 14,
      },
    }),
  ]);
  slotAId = sA.id;
  slotBId = sB.id;

  const offer = await db.offer.create({
    data: {
      outletId: outletAId,
      title: `H2 Offer ${runId}`,
      terms: "Test offer",
      type: "PREPAID_VOUCHER",
      minimumSpendPaise: 50000,
      startsAt: new Date("2026-01-01T00:00:00.000Z"),
      endsAt: new Date("2028-01-01T00:00:00.000Z"),
    },
  });
  offerId = offer.id;

  const parent = await createBooking({ status: "EXPIRED" });
  parentBookingId = parent.id;
});

afterAll(async () => {
  await db.$disconnect();
});

describe("M4.2b hardening v2 (A1 Refund guard & A2 Booking guard v2)", () => {
  it("A1: rejects non-FAILED refunds on CREATED, PENDING, and FAILED payments with 23514", async () => {
    for (const payStatus of ["CREATED", "PENDING", "FAILED"] as const) {
      const bk = await createBooking({
        status: "PAYMENT_PENDING",
        bookingKind: "INSTANT_DEPOSIT",
        depositPaise: 10000,
      });
      const payment = await db.payment.create({
        data: {
          bookingId: bk.id,
          purpose: "DEPOSIT",
          amountPaise: 10000,
          status: payStatus,
          idempotencyKey: `h2-pay-${payStatus}-${runId}`,
        },
      });
      await expect(
        db.refund.create({
          data: {
            paymentId: payment.id,
            bookingId: bk.id,
            amountPaise: 5000,
            reasonCode: "TEST_BAD_STATUS",
            status: "PENDING",
          },
        }),
        `refund on ${payStatus} payment`,
      ).rejects.toSatisfy((err: unknown) => getPgCode(err) === "23514");

      // FAILED refund record may still be logged for gateway failure auditing.
      const failedRefund = await db.refund.create({
        data: {
          paymentId: payment.id,
          bookingId: bk.id,
          amountPaise: 5000,
          reasonCode: "TEST_FAILED_AUDIT",
          status: "FAILED",
        },
      });
      expect(failedRefund.status).toBe("FAILED");
    }
  });

  it("A1: rejects mismatched Refund.bookingId and non-positive amountPaise with 23514", async () => {
    const bk1 = await createBooking({ status: "CONFIRMED" });
    const bk2 = await createBooking({ status: "CONFIRMED" });
    const payment = await db.payment.create({
      data: {
        bookingId: bk1.id,
        purpose: "DEPOSIT",
        amountPaise: 10000,
        status: "SUCCEEDED",
        gatewayPaymentId: `h2-gw-${runId}`,
        capturedAt: new Date("2027-08-01T10:00:00.000Z"),
        idempotencyKey: `h2-pay-ok-${runId}`,
      },
    });

    await expect(
      db.refund.create({
        data: {
          paymentId: payment.id,
          bookingId: bk2.id,
          amountPaise: 1000,
          reasonCode: "MISMATCH_BK",
          status: "PENDING",
        },
      }),
    ).rejects.toSatisfy((err: unknown) => getPgCode(err) === "23514");

    await expect(
      db.refund.create({
        data: {
          paymentId: payment.id,
          bookingId: bk1.id,
          amountPaise: 0,
          reasonCode: "ZERO_AMOUNT",
          status: "PENDING",
        },
      }),
    ).rejects.toSatisfy((err: unknown) => getPgCode(err) === "23514");

    await expect(
      db.refund.create({
        data: {
          paymentId: payment.id,
          bookingId: bk1.id,
          amountPaise: 0,
          reasonCode: "ZERO_FAILED",
          status: "FAILED",
        },
      }),
    ).rejects.toSatisfy((err: unknown) => getPgCode(err) === "23514");

    await expect(
      db.$executeRaw`
        INSERT INTO "Refund" ("id","paymentId","bookingId","amountPaise","reasonCode","status")
        VALUES (${`h2-neg-${runId}`}, ${payment.id}, ${bk1.id}, -1, 'NEG', 'PENDING')
      `,
    ).rejects.toSatisfy((err: unknown) => getPgCode(err) === "23514");

    // Two concurrent refunds exceeding amountPaise still allow exactly one winner.
    const c1 = new PrismaClient();
    const c2 = new PrismaClient();
    try {
      const results = await Promise.allSettled([
        c1.refund.create({
          data: {
            paymentId: payment.id,
            bookingId: bk1.id,
            amountPaise: 6000,
            reasonCode: "H2_RACE_1",
            status: "PENDING",
            idempotencyKey: `h2-r1-${runId}`,
          },
        }),
        c2.refund.create({
          data: {
            paymentId: payment.id,
            bookingId: bk1.id,
            amountPaise: 6000,
            reasonCode: "H2_RACE_2",
            status: "PENDING",
            idempotencyKey: `h2-r2-${runId}`,
          },
        }),
      ]);
      expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
      const rejected = results.filter(
        (r): r is PromiseRejectedResult => r.status === "rejected",
      );
      expect(rejected).toHaveLength(1);
      expect(getPgCode(rejected[0]?.reason)).toBe("23514");
    } finally {
      await Promise.all([c1.$disconnect(), c2.$disconnect()]);
    }
  });

  it("A2: classifies every Booking column in information_schema and freezes all non-updatedAt columns on terminal rows", async () => {
    const dbCols = await db.$queryRaw<{ column_name: string }[]>`
      SELECT column_name
      FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'Booking'
      ORDER BY column_name ASC
    `;
    const dbColNames = dbCols.map((c) => c.column_name).sort();
    const classified = [
      ...FROZEN_ON_TERMINAL_COLUMNS,
      ...ALLOWED_ON_TERMINAL_COLUMNS,
    ];
    expect(new Set(classified).size).toBe(classified.length);
    expect([...classified].sort()).toEqual(dbColNames);

    const terminal = await createBooking({ status: "EXPIRED" });
    const replacements: Record<
      (typeof FROZEN_ON_TERMINAL_COLUMNS)[number],
      string
    > = {
      id: `'bk-mut-${runId}'`,
      bookingCode: `'ZZZZZZZZ'`,
      userId: `'${userBId}'`,
      outletId: `'${outletBId}'`,
      inventoryId: `'${slotBId}'`,
      offerId: `'${offerId}'`,
      parentBookingId: `'${parentBookingId}'`,
      bookingKind: `'REQUEST'::"BookingKind"`,
      partySize: `4`,
      turnMinutes: `120`,
      depositPaise: `500`,
      prepaidAmountPaise: `500`,
      freeCancelHours: `12`,
      cancellationPolicySnapshot: `'Changed policy'`,
      modificationCount: `1`,
      status: `'CONFIRMED'::"BookingStatus"`,
      idempotencyKey: `'mutated-idem-${runId}'`,
      version: `2`,
      slotTime: `'2027-09-01T10:00:00.000Z'::timestamp(3)`,
      specialRequests: `'Window seat'`,
      specialRequestTags: `ARRAY['birthday']::text[]`,
      qrTokenHash: `'hash-xyz'`,
      confirmedAt: `'2027-08-01T11:00:00.000Z'::timestamp(3)`,
      cancelledAt: `'2027-08-01T11:00:00.000Z'::timestamp(3)`,
      checkedInAt: `'2027-08-01T11:00:00.000Z'::timestamp(3)`,
      seatedAt: `'2027-08-01T11:00:00.000Z'::timestamp(3)`,
      completedAt: `'2027-08-01T11:00:00.000Z'::timestamp(3)`,
      noShowAt: `'2027-08-01T11:00:00.000Z'::timestamp(3)`,
      declinedAt: `'2027-08-01T11:00:00.000Z'::timestamp(3)`,
      expiredAt: `'2027-08-01T11:00:00.000Z'::timestamp(3)`,
      createdAt: `'2027-01-01T00:00:00.000Z'::timestamp(3)`,
    };

    for (const col of FROZEN_ON_TERMINAL_COLUMNS) {
      await expect(
        db.$executeRawUnsafe(
          `UPDATE "Booking" SET "${col}" = ${replacements[col]} WHERE "id" = '${terminal.id}'`,
        ),
        `terminal freeze column "${col}"`,
      ).rejects.toSatisfy((err: unknown) => getPgCode(err) === "23514");
    }

    // updatedAt IS permitted on a terminal row.
    const nextUpdated = new Date("2027-08-02T00:00:00.000Z");
    const updated = await db.booking.update({
      where: { id: terminal.id },
      data: { updatedAt: nextUpdated },
    });
    expect(updated.updatedAt.toISOString()).toBe(nextUpdated.toISOString());

    // Prisma update and updateMany also blocked on frozen column.
    await expect(
      db.booking.update({
        where: { id: terminal.id },
        data: { specialRequests: "Nope" },
      }),
    ).rejects.toSatisfy((err: unknown) => getPgCode(err) === "23514");
    await expect(
      db.booking.updateMany({
        where: { id: terminal.id },
        data: { specialRequests: "Nope" },
      }),
    ).rejects.toSatisfy((err: unknown) => getPgCode(err) === "23514");
  });

  it("A2: enforces immutable columns after insert on non-terminal rows (raw SQL, update, updateMany)", async () => {
    const bk = await createBooking({ status: "HELD" });
    const immutableChecks: [string, () => Promise<unknown>][] = [
      [
        "raw userId",
        () =>
          db.$executeRaw`UPDATE "Booking" SET "userId" = ${userBId} WHERE "id" = ${bk.id}`,
      ],
      [
        "prisma update outletId",
        () =>
          db.booking.update({
            where: { id: bk.id },
            data: { outletId: outletBId },
          }),
      ],
      [
        "prisma updateMany bookingCode",
        () =>
          db.booking.updateMany({
            where: { id: bk.id },
            data: { bookingCode: "YYYYYYYY" },
          }),
      ],
      [
        "raw idempotencyKey",
        () =>
          db.$executeRaw`UPDATE "Booking" SET "idempotencyKey" = ${`other-${runId}`} WHERE "id" = ${bk.id}`,
      ],
      [
        "prisma update createdAt",
        () =>
          db.booking.update({
            where: { id: bk.id },
            data: { createdAt: new Date("2026-01-01T00:00:00.000Z") },
          }),
      ],
      [
        "prisma updateMany parentBookingId",
        () =>
          db.booking.updateMany({
            where: { id: bk.id },
            data: { parentBookingId },
          }),
      ],
    ];
    for (const [label, fn] of immutableChecks) {
      await expect(fn(), label).rejects.toSatisfy(
        (err: unknown) => getPgCode(err) === "23514",
      );
    }
  });

  it("A2: requires version = old.version + 1 on all 9 guarded columns and blocks disallowed same-status updates", async () => {
    const bkHeld = await createBooking({ status: "HELD" });
    const guardedUpdates: [string, () => Promise<unknown>][] = [
      [
        "bookingKind without bump",
        () =>
          db.booking.update({
            where: { id: bkHeld.id },
            data: { bookingKind: "REQUEST" },
          }),
      ],
      [
        "offerId without bump",
        () =>
          db.booking.update({
            where: { id: bkHeld.id },
            data: { offerId },
          }),
      ],
      [
        "depositPaise without bump",
        () =>
          db.booking.update({
            where: { id: bkHeld.id },
            data: { depositPaise: 25000 },
          }),
      ],
      [
        "prepaidAmountPaise without bump",
        () =>
          db.booking.updateMany({
            where: { id: bkHeld.id },
            data: { prepaidAmountPaise: 50000 },
          }),
      ],
      [
        "modificationCount without bump",
        () =>
          db.$executeRaw`UPDATE "Booking" SET "modificationCount" = 1 WHERE "id" = ${bkHeld.id}`,
      ],
      [
        "same-status guarded column on HELD even with version + 1",
        () =>
          db.booking.update({
            where: { id: bkHeld.id },
            data: { partySize: 4, version: 2 },
          }),
      ],
    ];
    for (const [label, fn] of guardedUpdates) {
      await expect(fn(), label).rejects.toSatisfy(
        (err: unknown) => getPgCode(err) === "23514",
      );
    }

    // Same-status unguarded column update on HELD is allowed without bumping version.
    const updatedNotes = await db.booking.update({
      where: { id: bkHeld.id },
      data: { specialRequests: "Corner table please" },
    });
    expect(updatedNotes.specialRequests).toBe("Corner table please");
    expect(updatedNotes.version).toBe(1);

    // Disallowed non-terminal edge (HELD -> SEATED) rejected by raw SQL, update, and updateMany.
    await expect(
      // eslint-disable-next-line tablr/no-direct-booking-status-update -- testing DB guard
      db.$executeRaw`UPDATE "Booking" SET "status" = 'SEATED', "version" = 2 WHERE "id" = ${bkHeld.id}`,
    ).rejects.toSatisfy((err: unknown) => getPgCode(err) === "23514");
    await expect(
      // eslint-disable-next-line tablr/no-direct-booking-status-update -- testing DB guard
      db.booking.update({
        where: { id: bkHeld.id },
        data: { status: "SEATED", version: 2 },
      }),
    ).rejects.toSatisfy((err: unknown) => getPgCode(err) === "23514");
    await expect(
      // eslint-disable-next-line tablr/no-direct-booking-status-update -- testing DB guard
      db.booking.updateMany({
        where: { id: bkHeld.id },
        data: { status: "SEATED", version: 2 },
      }),
    ).rejects.toSatisfy((err: unknown) => getPgCode(err) === "23514");

    // CONFIRMED -> CONFIRMED modify edge IS allowed when version = old.version + 1 and MODIFIED event exists.
    const bkConf = await createBooking({ status: "CONFIRMED" });
    await db.$transaction(async (tx) => {
      await tx.booking.update({
        where: { id: bkConf.id },
        data: { partySize: 4, modificationCount: 1, version: 2 },
      });
      await tx.bookingEvent.create({
        data: {
          bookingId: bkConf.id,
          fromStatus: "CONFIRMED",
          toStatus: "CONFIRMED",
          eventType: "MODIFIED",
          actorId: userAId,
          actorRole: "DINER",
          bookingVersion: 2,
          reasonCode: "BOOKING_MODIFIED",
          source: "m4-hardening-2-test",
        },
      });
    });
    const reloaded = await db.booking.findUniqueOrThrow({
      where: { id: bkConf.id },
    });
    expect(reloaded.partySize).toBe(4);
    expect(reloaded.version).toBe(2);
  });

  it("A2: SQL booking_transition_allowed(from, to) matches TypeScript TRANSITION_RULES for every enum pair", async () => {
    const tsEdges = new Set<string>(
      TRANSITION_RULES.map((r) => `${r.from ?? "NULL"}->${r.to}`),
    );
    const fromValues: (BookingStatus | null)[] = [null, ...BOOKING_STATUSES];
    const pairs: {
      from_status: BookingStatus | null;
      to_status: BookingStatus;
    }[] = [];
    for (const fromStatus of fromValues) {
      for (const toStatus of BOOKING_STATUSES) {
        pairs.push({ from_status: fromStatus, to_status: toStatus });
      }
    }

    const rows = await db.$queryRaw<
      {
        from_status: BookingStatus | null;
        to_status: BookingStatus;
        sql_allowed: boolean;
      }[]
    >`
      WITH pairs AS (
        SELECT * FROM jsonb_to_recordset(${JSON.stringify(pairs)}::jsonb)
          AS p(from_status text, to_status text)
      )
      SELECT
        p.from_status::"BookingStatus" AS from_status,
        p.to_status::"BookingStatus" AS to_status,
        booking_transition_allowed(p.from_status::"BookingStatus", p.to_status::"BookingStatus") AS sql_allowed
      FROM pairs p
    `;
    expect(rows).toHaveLength(fromValues.length * BOOKING_STATUSES.length);
    for (const row of rows) {
      const key = `${row.from_status ?? "NULL"}->${row.to_status}`;
      expect(row.sql_allowed, `edge ${key}`).toBe(tsEdges.has(key));
    }
  });
});
