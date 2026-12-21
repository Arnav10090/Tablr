import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PrismaClient } from "@prisma/client";
import {
  BookingDomainError,
  ForbiddenError,
  abandonHold,
  createHold,
  enqueueOutbox,
  extendHoldForPayment,
  generateBookingCode,
  getDbUtcNow,
  isValidBookingCode,
  runHoldIntegrityChecks,
  sweepExpiredHolds,
} from "../../../booking-engine/src/index.js";
import { PostgresAvailabilityService } from "../../../../apps/web/src/lib/discovery/services.js";
import { createPgSqlPool, type PgSqlPool } from "../../src/pg-adapter.js";

const dbUrl = process.env.DATABASE_URL;
if (!dbUrl) {
  throw new Error("DATABASE_URL is required for m4-holds integration tests.");
}

const prisma = new PrismaClient();
const pool: PgSqlPool = createPgSqlPool(dbUrl, { max: 56 });
const runId = randomUUID().slice(0, 8);

let cityId = "";
let restaurantId = "";
let outletAId = "";
let outletBId = "";
let depositOutletId = "";
let userSeq = 0;
let slotSeq = 0;
let keySeq = 0;

function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state += 0x6d2b79f5;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function nextKey(prefix = "k"): string {
  keySeq += 1;
  return `${prefix}-${runId}-${keySeq}`;
}

async function createUser(name?: string) {
  userSeq += 1;
  return prisma.user.create({
    data: {
      phone: `+915${String(Math.floor(Math.random() * 1e8)).padStart(8, "0")}${userSeq % 10}`,
      name: name ?? `Hold User ${runId}-${userSeq}`,
    },
  });
}

async function createSlot(opts: {
  outletId?: string;
  startsAt?: Date;
  totalCovers?: number;
  onlineCap?: number;
  mode?: "INSTANT" | "REQUEST";
}) {
  slotSeq += 1;
  const startsAt =
    opts.startsAt ??
    new Date(Date.now() + 2 * 86_400_000 + slotSeq * 3_600_000);
  const totalCovers = opts.totalCovers ?? 10;
  return prisma.slotInventory.create({
    data: {
      outletId: opts.outletId ?? outletAId,
      startsAt,
      totalCovers,
      onlineCap: opts.onlineCap ?? totalCovers,
      mode: opts.mode ?? "INSTANT",
    },
  });
}

async function getRawClient() {
  return pool.connect();
}

beforeAll(async () => {
  const city = await prisma.city.create({
    data: {
      name: `M43 City ${runId}`,
      slug: `m43-city-${runId}`,
      state: "Maharashtra",
    },
  });
  cityId = city.id;
  const restaurant = await prisma.restaurant.create({
    data: {
      name: `M43 Rest ${runId}`,
      slug: `m43-rest-${runId}`,
      description: "M4.3 hold engine test fixture",
    },
  });
  restaurantId = restaurant.id;

  const digits = runId
    .replace(/[^0-9]/g, "9")
    .padEnd(9, "9")
    .slice(0, 9);
  const [oA, oB, oDep] = await Promise.all([
    prisma.outlet.create({
      data: {
        restaurantId,
        cityId,
        name: `M43 Outlet A ${runId}`,
        slug: `m43-outlet-a-${runId}`,
        address: "1 Hold Ave",
        locality: "Center",
        latitude: 21.14,
        longitude: 79.08,
        fssaiNumber: `11511${digits}`,
        priceForTwoPaise: 120000,
        status: "LIVE",
        depositPaisePerGuest: 0,
        freeCancelHours: 24,
        bookingCutoffMinutes: 60,
        bookingWindowDays: 30,
        maxBookingsPerUserPerDay: 1,
        cancellationPolicy: "Free cancellation up to 2h before.",
      },
    }),
    prisma.outlet.create({
      data: {
        restaurantId,
        cityId,
        name: `M43 Outlet B ${runId}`,
        slug: `m43-outlet-b-${runId}`,
        address: "2 Hold Ave",
        locality: "West",
        latitude: 21.15,
        longitude: 79.09,
        fssaiNumber: `11522${digits}`,
        priceForTwoPaise: 140000,
        status: "LIVE",
        depositPaisePerGuest: 0,
        freeCancelHours: 24,
        bookingCutoffMinutes: 60,
        bookingWindowDays: 30,
        maxBookingsPerUserPerDay: 1,
        cancellationPolicy: "Free cancellation up to 2h before.",
      },
    }),
    prisma.outlet.create({
      data: {
        restaurantId,
        cityId,
        name: `M43 Deposit Outlet ${runId}`,
        slug: `m43-deposit-${runId}`,
        address: "3 Hold Ave",
        locality: "South",
        latitude: 21.16,
        longitude: 79.1,
        fssaiNumber: `11533${digits}`,
        priceForTwoPaise: 220000,
        status: "LIVE",
        depositPaisePerGuest: 25000,
        freeCancelHours: 24,
        bookingCutoffMinutes: 60,
        bookingWindowDays: 30,
        maxBookingsPerUserPerDay: 1,
        cancellationPolicy: "Full refund 24h prior; 50% inside 24h.",
      },
    }),
  ]);
  outletAId = oA.id;
  outletBId = oB.id;
  depositOutletId = oDep.id;
});

afterAll(async () => {
  await pool.end();
  await prisma.$disconnect();
});

describe("M4.3 hold engine domain functions (B2–B7)", () => {
  it("fast_path_single_update_hold: creates HELD booking, snapshots, event v1, and retries bookingCode collisions via SAVEPOINT", async () => {
    const userA = await createUser();
    const userB = await createUser();
    const slot = await createSlot({
      outletId: depositOutletId,
      totalCovers: 10,
    });

    const resA = await createHold(pool, {
      actor: { role: "DINER", userId: userA.id },
      slotId: slot.id,
      partySize: 4,
      idempotencyKey: nextKey("fast"),
      specialRequests: "Window seat",
      specialRequestTags: ["birthday"],
    });
    expect(resA.ok).toBe(true);
    if (!resA.ok) return;

    expect(resA.status).toBe("HELD");
    expect(resA.bookingKind).toBe("INSTANT_DEPOSIT");
    expect(resA.version).toBe(1);
    expect(resA.turnMinutes).toBe(90);
    expect(resA.depositPaise).toBe(100000);
    expect(resA.prepaidAmountPaise).toBe(0);
    expect(resA.amountDuePaise).toBe(100000);
    expect(isValidBookingCode(resA.bookingCode)).toBe(true);
    expect(resA.holdExpiresAt.getTime() - resA.serverNow.getTime()).toBe(
      8 * 60_000,
    );
    expect(resA.maxExpiresAt.getTime() - resA.serverNow.getTime()).toBe(
      20 * 60_000,
    );

    const [booking, hold, events, inv] = await Promise.all([
      prisma.booking.findUniqueOrThrow({ where: { id: resA.bookingId } }),
      prisma.slotHold.findUniqueOrThrow({ where: { id: resA.holdId } }),
      prisma.bookingEvent.findMany({ where: { bookingId: resA.bookingId } }),
      prisma.slotInventory.findUniqueOrThrow({ where: { id: slot.id } }),
    ]);
    expect(booking.status).toBe("HELD");
    expect(booking.bookingKind).toBe("INSTANT_DEPOSIT");
    expect(booking.turnMinutes).toBe(90);
    expect(booking.depositPaise).toBe(100000);
    expect(booking.freeCancelHours).toBe(24);
    expect(booking.cancellationPolicySnapshot).toBe(
      "Full refund 24h prior; 50% inside 24h.",
    );
    expect(hold.status).toBe("ACTIVE");
    expect(hold.kind).toBe("CHECKOUT");
    expect(hold.covers).toBe(4);
    expect(events).toHaveLength(1);
    expect(events[0]?.fromStatus).toBeNull();
    expect(events[0]?.toStatus).toBe("HELD");
    expect(events[0]?.eventType).toBe("TRANSITION");
    expect(events[0]?.bookingVersion).toBe(1);
    expect(inv.heldCovers).toBe(4);
    expect(inv.bookedCovers).toBe(0);

    // Inject 2 consecutive bookingCode collisions -> SAVEPOINT retry succeeds on attempt 3.
    const freshCode = generateBookingCode();
    const codes = [resA.bookingCode, resA.bookingCode, freshCode];
    let idx = 0;
    const resB = await createHold(
      pool,
      {
        actor: { role: "DINER", userId: userB.id },
        slotId: slot.id,
        partySize: 2,
        idempotencyKey: nextKey("collide"),
      },
      {
        generateBookingCode: () => {
          const next = codes[idx] ?? generateBookingCode();
          idx += 1;
          return next;
        },
      },
    );
    expect(idx).toBe(3);
    expect(resB.ok).toBe(true);
    if (resB.ok) {
      expect(resB.bookingCode).toBe(freshCode);
    }

    const invAfter = await prisma.slotInventory.findUniqueOrThrow({
      where: { id: slot.id },
    });
    expect(invAfter.heldCovers).toBe(6);
  });

  it("lazy_reclaim_unblocks_full_slot: 2-cover reclaim satisfies 2-cover request; 4-cover commits reclaim and returns SLOT_FULL", async () => {
    const userA = await createUser();
    const userB = await createUser();
    const userC = await createUser();
    const userD = await createUser();

    // Case 1: full 2-cover slot with expired hold -> 2-cover request reclaims and succeeds.
    const slot2 = await createSlot({ totalCovers: 2, onlineCap: 2 });
    const expiredA = await createHold(pool, {
      actor: { role: "DINER", userId: userA.id },
      slotId: slot2.id,
      partySize: 2,
      idempotencyKey: nextKey("lazy-exp-a"),
      holdTtlMinutes: -5,
    });
    expect(expiredA.ok).toBe(true);
    if (!expiredA.ok) return;

    const winnerB = await createHold(pool, {
      actor: { role: "DINER", userId: userB.id },
      slotId: slot2.id,
      partySize: 2,
      idempotencyKey: nextKey("lazy-win-b"),
    });
    expect(winnerB.ok).toBe(true);
    if (!winnerB.ok) return;
    expect(winnerB.reclaimedCovers).toBe(2);

    const [bkA, holdA, outboxA, inv2] = await Promise.all([
      prisma.booking.findUniqueOrThrow({ where: { id: expiredA.bookingId } }),
      prisma.slotHold.findUniqueOrThrow({ where: { id: expiredA.holdId } }),
      prisma.outboxEvent.findUnique({
        where: { dedupeKey: `booking.expired:${expiredA.bookingId}` },
      }),
      prisma.slotInventory.findUniqueOrThrow({ where: { id: slot2.id } }),
    ]);
    expect(bkA.status).toBe("EXPIRED");
    expect(holdA.status).toBe("EXPIRED");
    expect(holdA.releaseReason).toBe("LAZY_RECLAIM");
    expect(outboxA?.eventType).toBe("booking.expired");
    expect(inv2.heldCovers).toBe(2);

    // Case 2: capacity 4, 2 booked + 2 expired held -> 4-cover request commits reclaim alone and returns SLOT_FULL.
    const slot4Day = new Date(Date.now() + 5 * 86_400_000);
    slot4Day.setUTCHours(13, 30, 0, 0);
    const slot4 = await createSlot({
      startsAt: slot4Day,
      totalCovers: 4,
      onlineCap: 4,
    });
    const altSlot = await createSlot({
      startsAt: new Date(slot4Day.getTime() + 30 * 60_000),
      totalCovers: 6,
      onlineCap: 6,
    });

    const expiredC = await createHold(pool, {
      actor: { role: "DINER", userId: userC.id },
      slotId: slot4.id,
      partySize: 2,
      idempotencyKey: nextKey("lazy-exp-c"),
      holdTtlMinutes: -5,
    });
    expect(expiredC.ok).toBe(true);
    if (!expiredC.ok) return;

    // Seed a 2-cover confirmed booking so slot4 stays full for partySize=4 even after reclaim.
    await prisma.$transaction(async (tx) => {
      const confirmed = await tx.booking.create({
        data: {
          bookingCode: generateBookingCode(),
          userId: userA.id,
          outletId: outletAId,
          inventoryId: slot4.id,
          bookingKind: "INSTANT_FREE",
          partySize: 2,
          turnMinutes: 60,
          freeCancelHours: 24,
          cancellationPolicySnapshot: "Policy",
          status: "CONFIRMED",
          idempotencyKey: nextKey("lazy-conf"),
          version: 1,
          slotTime: slot4.startsAt,
        },
      });
      await tx.bookingEvent.create({
        data: {
          bookingId: confirmed.id,
          fromStatus: null,
          toStatus: "CONFIRMED",
          eventType: "TRANSITION",
          actorId: userA.id,
          actorRole: "DINER",
          bookingVersion: 1,
          reasonCode: "TEST_FIXTURE",
          source: "m4-holds-test",
        },
      });
      await tx.slotInventory.update({
        where: { id: slot4.id },
        data: { bookedCovers: 2 },
      });
    });

    const resD = await createHold(pool, {
      actor: { role: "DINER", userId: userD.id },
      slotId: slot4.id,
      partySize: 4,
      idempotencyKey: nextKey("lazy-full-d"),
    });
    expect(resD.ok).toBe(false);
    if (resD.ok || resD.reason === "ABUSE_LIMIT") return;
    expect(resD.reason).toBe("SLOT_FULL");
    expect(resD.reclaimedCommitted).toBe(true);
    expect(resD.reclaimedCovers).toBe(2);
    expect(resD.alternatives.map((a) => a.slotId)).toContain(altSlot.id);

    const [bkC, inv4] = await Promise.all([
      prisma.booking.findUniqueOrThrow({ where: { id: expiredC.bookingId } }),
      prisma.slotInventory.findUniqueOrThrow({ where: { id: slot4.id } }),
    ]);
    expect(bkC.status).toBe("EXPIRED");
    expect(inv4.heldCovers).toBe(0);
    expect(inv4.bookedCovers).toBe(2);

    const client = await getRawClient();
    try {
      const report = await runHoldIntegrityChecks(client, {
        inventoryIds: [slot2.id, slot4.id],
      });
      expect(report.ok).toBe(true);
    } finally {
      client.release();
    }
  });

  it("sweeper_reclaims_expired_holds: handles mixed active, expired CHECKOUT, expired PAYMENT, and expired PARTNER_APPROVAL", async () => {
    const [uActive, uCheckout, uPayment, uPartner] = await Promise.all([
      createUser(),
      createUser(),
      createUser(),
      createUser(),
    ]);
    const slot = await createSlot({
      outletId: depositOutletId,
      totalCovers: 20,
      onlineCap: 20,
    });

    const active = await createHold(pool, {
      actor: { role: "DINER", userId: uActive.id },
      slotId: slot.id,
      partySize: 2,
      idempotencyKey: nextKey("sw-active"),
      holdTtlMinutes: 8,
    });
    const expCheckout = await createHold(pool, {
      actor: { role: "DINER", userId: uCheckout.id },
      slotId: slot.id,
      partySize: 2,
      idempotencyKey: nextKey("sw-co"),
      holdTtlMinutes: -5,
    });
    const expPayHold = await createHold(pool, {
      actor: { role: "DINER", userId: uPayment.id },
      slotId: slot.id,
      partySize: 2,
      idempotencyKey: nextKey("sw-pay"),
      holdTtlMinutes: 8,
    });
    expect(active.ok && expCheckout.ok && expPayHold.ok).toBe(true);
    if (!active.ok || !expCheckout.ok || !expPayHold.ok) return;

    await extendHoldForPayment(pool, {
      actor: { role: "DINER", userId: uPayment.id },
      bookingId: expPayHold.bookingId,
      expectedVersion: 1,
    });
    await prisma.$executeRaw`
      UPDATE "SlotHold"
      SET "expiresAt" = timezone('UTC', now())::timestamp(3) - interval '1 minute'
      WHERE "id" = ${expPayHold.holdId}
    `;

    // Seed expired PARTNER_APPROVAL hold on a REQUEST booking.
    const dbNow = await getDbUtcNow(prisma);
    const partnerPast = new Date(dbNow.getTime() - 60_000);
    const partnerBk = await prisma.$transaction(async (tx) => {
      const bk = await tx.booking.create({
        data: {
          bookingCode: generateBookingCode(),
          userId: uPartner.id,
          outletId: depositOutletId,
          inventoryId: slot.id,
          bookingKind: "REQUEST",
          partySize: 3,
          turnMinutes: 90,
          freeCancelHours: 24,
          cancellationPolicySnapshot: "Policy",
          status: "PENDING_PARTNER",
          idempotencyKey: nextKey("sw-partner"),
          version: 1,
          slotTime: slot.startsAt,
        },
      });
      await tx.bookingEvent.create({
        data: {
          bookingId: bk.id,
          fromStatus: null,
          toStatus: "PENDING_PARTNER",
          eventType: "TRANSITION",
          actorId: uPartner.id,
          actorRole: "DINER",
          bookingVersion: 1,
          reasonCode: "TEST_FIXTURE",
          source: "m4-holds-test",
        },
      });
      await tx.slotHold.create({
        data: {
          bookingId: bk.id,
          inventoryId: slot.id,
          userId: uPartner.id,
          covers: 3,
          kind: "PARTNER_APPROVAL",
          status: "ACTIVE",
          extensionCount: 0,
          expiresAt: partnerPast,
          maxExpiresAt: partnerPast,
        },
      });
      await tx.slotInventory.update({
        where: { id: slot.id },
        data: { heldCovers: { increment: 3 } },
      });
      return bk;
    });

    const summary = await sweepExpiredHolds(pool, { limit: 100 });
    expect(summary.reclaimedHolds).toBeGreaterThanOrEqual(3);
    expect(summary.reclaimedByKind.CHECKOUT).toBeGreaterThanOrEqual(1);
    expect(summary.reclaimedByKind.PAYMENT).toBeGreaterThanOrEqual(1);
    expect(summary.reclaimedByKind.PARTNER_APPROVAL).toBeGreaterThanOrEqual(1);

    const [activeBk, coEvents, payEvents, partnerEvents, inv] =
      await Promise.all([
        prisma.booking.findUniqueOrThrow({ where: { id: active.bookingId } }),
        prisma.bookingEvent.findMany({
          where: { bookingId: expCheckout.bookingId, toStatus: "EXPIRED" },
        }),
        prisma.bookingEvent.findMany({
          where: { bookingId: expPayHold.bookingId, toStatus: "EXPIRED" },
        }),
        prisma.bookingEvent.findMany({
          where: { bookingId: partnerBk.id, toStatus: "EXPIRED" },
        }),
        prisma.slotInventory.findUniqueOrThrow({ where: { id: slot.id } }),
      ]);

    expect(activeBk.status).toBe("HELD");
    expect(coEvents[0]?.reasonCode).toBe("HOLD_EXPIRED");
    expect(payEvents[0]?.reasonCode).toBe("PAYMENT_HOLD_EXPIRED");
    expect(partnerEvents[0]?.reasonCode).toBe("PARTNER_TIMEOUT");
    expect(inv.heldCovers).toBe(2);

    // Outbox dedupe check via enqueueOutbox.
    const raw = await getRawClient();
    try {
      const firstInsert = await enqueueOutbox(raw, {
        aggregateType: "BOOKING",
        aggregateId: partnerBk.id,
        eventType: "partner.request_expired",
        dedupeKey: `partner.request_expired:${partnerBk.id}`,
        payload: { bookingId: partnerBk.id },
      });
      expect(firstInsert).toBe(false);
    } finally {
      raw.release();
    }
  });

  it("sweeper_vs_lazy_reclaim_race: 50 rounds with sweeper + 10 concurrent createHold calls never double-decrement", async () => {
    const owner = await createUser();
    const challengers = await Promise.all(
      Array.from({ length: 10 }, () => createUser()),
    );

    for (let round = 0; round < 50; round += 1) {
      const slot = await createSlot({ totalCovers: 2, onlineCap: 2 });
      const exp = await createHold(pool, {
        actor: { role: "DINER", userId: owner.id },
        slotId: slot.id,
        partySize: 2,
        idempotencyKey: nextKey(`svl-exp-${round}`),
        holdTtlMinutes: -5,
      });
      expect(exp.ok).toBe(true);
      if (!exp.ok) return;

      const [sweepRes, ...holdResults] = await Promise.all([
        sweepExpiredHolds(pool, { limit: 100 }),
        ...challengers.map((u) =>
          createHold(pool, {
            actor: { role: "DINER", userId: u.id },
            slotId: slot.id,
            partySize: 2,
            idempotencyKey: nextKey(`svl-ch-${round}`),
          }),
        ),
      ]);
      expect(sweepRes.durationMs).toBeGreaterThanOrEqual(0);

      const winners = holdResults.filter((r) => r.ok);
      expect(winners.length, `round ${round}`).toBe(1);
      expect(
        holdResults.filter((r) => !r.ok && r.reason === "SLOT_FULL").length,
        `round ${round} SLOT_FULL`,
      ).toBe(9);

      const [expEvents, inv] = await Promise.all([
        prisma.bookingEvent.findMany({
          where: { bookingId: exp.bookingId, toStatus: "EXPIRED" },
        }),
        prisma.slotInventory.findUniqueOrThrow({ where: { id: slot.id } }),
      ]);
      expect(expEvents, `round ${round} expired events`).toHaveLength(1);
      expect(inv.heldCovers, `round ${round} heldCovers`).toBe(2);

      // Abandon the winning hold so the 10 challengers stay within BK-08 for the next round.
      const winnerIdx = holdResults.findIndex((r) => r.ok);
      const winner = holdResults[winnerIdx];
      const winnerUser = challengers[winnerIdx];
      if (winner && winner.ok && winnerUser) {
        await abandonHold(pool, {
          actor: { role: "DINER", userId: winnerUser.id },
          bookingId: winner.bookingId,
          expectedVersion: winner.version,
        });
      }
    }
  }, 120_000);

  it("last_cover_race (createHold): 50 distinct users x 50 iterations, plus same-user ABUSE_LIMIT variant", async () => {
    const distinctUsers = await Promise.all(
      Array.from({ length: 50 }, () => createUser()),
    );
    const slot = await createSlot({ totalCovers: 2, onlineCap: 2 });

    for (let iter = 0; iter < 50; iter += 1) {
      // Clear previous iteration bookings/holds via fresh slot so terminal history stays untouched.
      const iterSlot =
        iter === 0 ? slot : await createSlot({ totalCovers: 2, onlineCap: 2 });
      const results = await Promise.all(
        distinctUsers.map((u, uIdx) =>
          createHold(pool, {
            actor: { role: "DINER", userId: u.id },
            slotId: iterSlot.id,
            partySize: 2,
            idempotencyKey: nextKey(`lcr-${iter}-${uIdx}`),
          }),
        ),
      );
      const winners = results.filter((r) => r.ok);
      const full = results.filter((r) => !r.ok && r.reason === "SLOT_FULL");
      expect(winners, `iteration ${iter} winners`).toHaveLength(1);
      expect(full, `iteration ${iter} SLOT_FULL`).toHaveLength(49);

      const inv = await prisma.slotInventory.findUniqueOrThrow({
        where: { id: iterSlot.id },
      });
      expect(inv.heldCovers).toBe(2);

      // Abandon the winning hold so the 50 distinct users stay within BK-08 limits for next iteration.
      const winner = winners[0];
      if (winner && winner.ok) {
        const u = distinctUsers.find(
          (_, idx) => results[idx] === winner,
        ) as (typeof distinctUsers)[number];
        await abandonHold(pool, {
          actor: { role: "DINER", userId: u.id },
          bookingId: winner.bookingId,
          expectedVersion: winner.version,
        });
      }
    }

    // Same-user variant: 50 parallel createHold calls from 1 user on a generous slot.
    const soloUser = await createUser();
    const wideSlot = await createSlot({ totalCovers: 200, onlineCap: 200 });
    const soloResults = await Promise.all(
      Array.from({ length: 50 }, (_, idx) =>
        createHold(pool, {
          actor: { role: "DINER", userId: soloUser.id },
          slotId: wideSlot.id,
          partySize: 2,
          idempotencyKey: nextKey(`lcr-same-${idx}`),
        }),
      ),
    );
    expect(soloResults.filter((r) => r.ok)).toHaveLength(1);
    expect(
      soloResults.filter((r) => !r.ok && r.reason === "ABUSE_LIMIT"),
    ).toHaveLength(49);
  }, 120_000);

  it("two_tabs_same_slot_bk08: same user across two outlets at overlapping times yields 1 success and 1 OVERLAP", async () => {
    const user = await createUser();
    const sameTime = new Date(Date.now() + 8 * 86_400_000);
    sameTime.setUTCHours(13, 30, 0, 0);
    const slotA = await createSlot({
      outletId: outletAId,
      startsAt: sameTime,
      totalCovers: 10,
    });
    const slotB = await createSlot({
      outletId: outletBId,
      startsAt: sameTime,
      totalCovers: 10,
    });

    const results = await Promise.all([
      createHold(pool, {
        actor: { role: "DINER", userId: user.id },
        slotId: slotA.id,
        partySize: 2,
        idempotencyKey: nextKey("tab-1"),
      }),
      createHold(pool, {
        actor: { role: "DINER", userId: user.id },
        slotId: slotB.id,
        partySize: 2,
        idempotencyKey: nextKey("tab-2"),
      }),
    ]);

    expect(results.filter((r) => r.ok)).toHaveLength(1);
    const blocked = results.filter((r) => !r.ok);
    expect(blocked).toHaveLength(1);
    expect(blocked[0]?.reason).toBe("ABUSE_LIMIT");
    if (blocked[0] && blocked[0].reason === "ABUSE_LIMIT") {
      expect(blocked[0].limitKind).toBe("OVERLAP");
    }
  });

  it("BK-08 cases: turn-time overlap, 11th future booking, same outlet same IST day, suspended user, expired hold excluded", async () => {
    // 1. Overlap using turnMinutes (partySize 4 = 90m at 19:00 blocks 20:00 at outletB, allows 20:30).
    const uOverlap = await createUser();
    const t19 = new Date(Date.now() + 9 * 86_400_000);
    t19.setUTCHours(13, 30, 0, 0); // 19:00 IST
    const s19A = await createSlot({
      outletId: outletAId,
      startsAt: t19,
      totalCovers: 10,
    });
    const s20B = await createSlot({
      outletId: outletBId,
      startsAt: new Date(t19.getTime() + 60 * 60_000), // 20:00 IST (overlaps 90m turn!)
      totalCovers: 10,
    });
    const s2030B = await createSlot({
      outletId: outletBId,
      startsAt: new Date(t19.getTime() + 90 * 60_000), // 20:30 IST (boundary OK!)
      totalCovers: 10,
    });
    expect(
      (
        await createHold(pool, {
          actor: { role: "DINER", userId: uOverlap.id },
          slotId: s19A.id,
          partySize: 4,
          idempotencyKey: nextKey("ov-1"),
        })
      ).ok,
    ).toBe(true);
    const blockedOverlap = await createHold(pool, {
      actor: { role: "DINER", userId: uOverlap.id },
      slotId: s20B.id,
      partySize: 2,
      idempotencyKey: nextKey("ov-2"),
    });
    expect(blockedOverlap.ok).toBe(false);
    if (!blockedOverlap.ok && blockedOverlap.reason === "ABUSE_LIMIT") {
      expect(blockedOverlap.limitKind).toBe("OVERLAP");
    }
    expect(
      (
        await createHold(pool, {
          actor: { role: "DINER", userId: uOverlap.id },
          slotId: s2030B.id,
          partySize: 2,
          idempotencyKey: nextKey("ov-3"),
        })
      ).ok,
    ).toBe(true);

    // 2. Per outlet per IST day (lunch 12:30 IST blocks dinner 19:30 IST at same outlet).
    const uDay = await createUser();
    const lunch = new Date(Date.now() + 10 * 86_400_000);
    lunch.setUTCHours(7, 0, 0, 0); // 12:30 IST
    const dinner = new Date(lunch.getTime() + 7 * 3_600_000); // 19:30 IST
    const sLunch = await createSlot({ outletId: outletAId, startsAt: lunch });
    const sDinner = await createSlot({ outletId: outletAId, startsAt: dinner });
    expect(
      (
        await createHold(pool, {
          actor: { role: "DINER", userId: uDay.id },
          slotId: sLunch.id,
          partySize: 2,
          idempotencyKey: nextKey("day-1"),
        })
      ).ok,
    ).toBe(true);
    const blockedDay = await createHold(pool, {
      actor: { role: "DINER", userId: uDay.id },
      slotId: sDinner.id,
      partySize: 2,
      idempotencyKey: nextKey("day-2"),
    });
    expect(blockedDay.ok).toBe(false);
    if (!blockedDay.ok && blockedDay.reason === "ABUSE_LIMIT") {
      expect(blockedDay.limitKind).toBe("PER_OUTLET_DAY");
    }

    // 3. 11th future active booking rejected with MAX_FUTURE.
    const uMax = await createUser();
    for (let i = 0; i < 10; i += 1) {
      const slotDay = new Date(Date.now() + (11 + i) * 86_400_000);
      slotDay.setUTCHours(13, 30, 0, 0);
      const s = await createSlot({
        outletId: outletAId,
        startsAt: slotDay,
      });
      const r = await createHold(pool, {
        actor: { role: "DINER", userId: uMax.id },
        slotId: s.id,
        partySize: 2,
        idempotencyKey: nextKey(`max-${i}`),
      });
      expect(r.ok, `booking ${i + 1}`).toBe(true);
    }
    const slot11 = await createSlot({
      outletId: outletBId,
      startsAt: new Date(Date.now() + 22 * 86_400_000),
    });
    const blocked11 = await createHold(pool, {
      actor: { role: "DINER", userId: uMax.id },
      slotId: slot11.id,
      partySize: 2,
      idempotencyKey: nextKey("max-11"),
    });
    expect(blocked11.ok).toBe(false);
    if (!blocked11.ok && blocked11.reason === "ABUSE_LIMIT") {
      expect(blocked11.limitKind).toBe("MAX_FUTURE");
    }

    // 4. Suspended user rejected with SUSPENDED.
    const uSusp = await createUser();
    await prisma.user.update({
      where: { id: uSusp.id },
      data: { bookingSuspendedUntil: new Date(Date.now() + 86_400_000) },
    });
    const suspSlot = await createSlot({ totalCovers: 6 });
    const blockedSusp = await createHold(pool, {
      actor: { role: "DINER", userId: uSusp.id },
      slotId: suspSlot.id,
      partySize: 2,
      idempotencyKey: nextKey("susp"),
    });
    expect(blockedSusp.ok).toBe(false);
    if (!blockedSusp.ok && blockedSusp.reason === "ABUSE_LIMIT") {
      expect(blockedSusp.limitKind).toBe("SUSPENDED");
    }

    // 5. Expired-but-unswept hold is NOT counted toward BK-08.
    const uExp = await createUser();
    const sameExpTime = new Date(Date.now() + 23 * 86_400_000);
    sameExpTime.setUTCHours(13, 30, 0, 0);
    const sExpA = await createSlot({
      outletId: outletAId,
      startsAt: sameExpTime,
      totalCovers: 10,
    });
    const sExpB = await createSlot({
      outletId: outletBId,
      startsAt: sameExpTime,
      totalCovers: 10,
    });
    expect(
      (
        await createHold(pool, {
          actor: { role: "DINER", userId: uExp.id },
          slotId: sExpA.id,
          partySize: 2,
          idempotencyKey: nextKey("exp-old"),
          holdTtlMinutes: -5,
        })
      ).ok,
    ).toBe(true);
    expect(
      (
        await createHold(pool, {
          actor: { role: "DINER", userId: uExp.id },
          slotId: sExpB.id,
          partySize: 2,
          idempotencyKey: nextKey("exp-new"),
        })
      ).ok,
    ).toBe(true);
  });

  it("hold_extension_hard_cap, abandonHold, app_clock_skew_ignored, crash_before_event_rolls_back, and authz", async () => {
    const userA = await createUser();
    const userB = await createUser();
    const slot = await createSlot({
      outletId: depositOutletId,
      totalCovers: 10,
    });

    // Skewed appClock (+1h and -1h) must be ignored in favor of database UTC clock.
    const dbBefore = await getDbUtcNow(prisma);
    const skewedPlus = await createHold(
      pool,
      {
        actor: { role: "DINER", userId: userA.id },
        slotId: slot.id,
        partySize: 2,
        idempotencyKey: nextKey("skew-plus"),
      },
      { appClock: () => new Date(Date.now() + 3_600_000) },
    );
    expect(skewedPlus.ok).toBe(true);
    if (!skewedPlus.ok) return;
    expect(
      Math.abs(skewedPlus.serverNow.getTime() - dbBefore.getTime()),
    ).toBeLessThan(10_000);
    expect(
      skewedPlus.holdExpiresAt.getTime() - skewedPlus.serverNow.getTime(),
    ).toBe(8 * 60_000);

    // Authorization: user B cannot extend or abandon user A's hold.
    await expect(
      extendHoldForPayment(pool, {
        actor: { role: "DINER", userId: userB.id },
        bookingId: skewedPlus.bookingId,
        expectedVersion: 1,
      }),
    ).rejects.toBeInstanceOf(ForbiddenError);
    await expect(
      abandonHold(pool, {
        actor: { role: "DINER", userId: userB.id },
        bookingId: skewedPlus.bookingId,
        expectedVersion: 1,
      }),
    ).rejects.toBeInstanceOf(ForbiddenError);

    // Extend hold for payment (HELD -> PAYMENT_PENDING, clamped to maxExpiresAt = +20m).
    const extended = await extendHoldForPayment(pool, {
      actor: { role: "DINER", userId: userA.id },
      bookingId: skewedPlus.bookingId,
      expectedVersion: 1,
    });
    expect(extended.status).toBe("PAYMENT_PENDING");
    expect(extended.version).toBe(2);
    expect(extended.holdKind).toBe("PAYMENT");
    expect(extended.extensionCount).toBe(1);
    expect(extended.holdExpiresAt.getTime()).toBeLessThanOrEqual(
      extended.maxExpiresAt.getTime(),
    );
    expect(extended.holdExpiresAt.getTime()).toBeGreaterThanOrEqual(
      extended.serverNow.getTime() + 9 * 60_000,
    );

    // Hard cap CHECK and extensionCount limit enforced.
    await prisma.slotHold.update({
      where: { id: extended.holdId },
      data: { extensionCount: 3 },
    });
    await expect(
      prisma.slotHold.update({
        where: { id: extended.holdId },
        data: { extensionCount: 4 },
      }),
    ).rejects.toThrow();
    await expect(
      prisma.slotHold.update({
        where: { id: extended.holdId },
        data: { expiresAt: new Date(extended.maxExpiresAt.getTime() + 60_000) },
      }),
    ).rejects.toThrow();

    // Abandon hold with negative-skewed appClock; SlotHold -> RELEASED, no booking.expired outbox row.
    const freeSlot = await createSlot({ outletId: outletAId, totalCovers: 6 });
    const freeHold = await createHold(
      pool,
      {
        actor: { role: "DINER", userId: userB.id },
        slotId: freeSlot.id,
        partySize: 2,
        idempotencyKey: nextKey("abandon-b"),
      },
      { appClock: () => new Date(Date.now() - 3_600_000) },
    );
    expect(freeHold.ok).toBe(true);
    if (!freeHold.ok) return;
    const abandoned = await abandonHold(pool, {
      actor: { role: "DINER", userId: userB.id },
      bookingId: freeHold.bookingId,
      expectedVersion: 1,
    });
    expect(abandoned.status).toBe("EXPIRED");
    expect(abandoned.version).toBe(2);
    expect(abandoned.holdStatus).toBe("RELEASED");
    expect(
      await prisma.outboxEvent.findUnique({
        where: { dedupeKey: `booking.expired:${freeHold.bookingId}` },
      }),
    ).toBeNull();
    expect(
      (
        await prisma.slotInventory.findUniqueOrThrow({
          where: { id: freeSlot.id },
        })
      ).heldCovers,
    ).toBe(0);

    // Fault injection: crash before BookingEvent insert rolls back completely.
    const crashSlot = await createSlot({ outletId: outletAId, totalCovers: 6 });
    const crashKey = nextKey("crash");
    await expect(
      createHold(
        pool,
        {
          actor: { role: "DINER", userId: userB.id },
          slotId: crashSlot.id,
          partySize: 2,
          idempotencyKey: crashKey,
        },
        {
          beforeBookingEventInsert: async () => {
            throw new BookingDomainError("SIMULATED_CRASH", 500, "crash");
          },
        },
      ),
    ).rejects.toThrow(/crash/);
    expect(
      (
        await prisma.slotInventory.findUniqueOrThrow({
          where: { id: crashSlot.id },
        })
      ).heldCovers,
    ).toBe(0);
    expect(
      await prisma.booking.findFirst({
        where: { userId: userB.id, idempotencyKey: crashKey },
      }),
    ).toBeNull();
  });

  it("B6: live availability counts expired-but-unswept holds as free immediately", async () => {
    const user = await createUser();
    const day = new Date(Date.now() + 25 * 86_400_000);
    day.setUTCHours(13, 30, 0, 0); // 19:00 IST
    const dateKey = new Date(day.getTime() + 330 * 60_000)
      .toISOString()
      .slice(0, 10);
    const slot = await createSlot({
      outletId: outletAId,
      startsAt: day,
      totalCovers: 2,
      onlineCap: 2,
    });

    const exp = await createHold(pool, {
      actor: { role: "DINER", userId: user.id },
      slotId: slot.id,
      partySize: 2,
      idempotencyKey: nextKey("live-exp"),
      holdTtlMinutes: -2,
    });
    expect(exp.ok).toBe(true);

    const availability = new PostgresAvailabilityService();
    const details = await availability.findLiveSlotDetailsForOutlet({
      outletId: outletAId,
      date: dateKey,
      partySize: 2,
      cutoffMinutes: 60,
      now: new Date(day.getTime() - 2 * 3_600_000),
    });
    const matched = details.find(
      (s) => s.startsAt === slot.startsAt.toISOString(),
    );
    expect(matched?.availableCovers).toBe(2);
  });

  it("randomized_invariant_property_test v1: 20 seeds x 300 ops across 4 slots and 6 users", async () => {
    const raw = await getRawClient();
    try {
      for (let seed = 1; seed <= 20; seed += 1) {
        const rng = mulberry32(seed * 2654435761);
        const users = await Promise.all(
          Array.from({ length: 6 }, () => createUser()),
        );
        // 4 distinct non-overlapping days across deposit & free outlets so BK-08 interacts realistically.
        const slots = await Promise.all([
          createSlot({
            outletId: outletAId,
            startsAt: new Date(
              Date.now() + (3 + (seed % 4)) * 86_400_000 + 0 * 3_600_000,
            ),
            totalCovers: 8,
            onlineCap: 8,
          }),
          createSlot({
            outletId: depositOutletId,
            startsAt: new Date(
              Date.now() + (3 + (seed % 4)) * 86_400_000 + 4 * 3_600_000,
            ),
            totalCovers: 6,
            onlineCap: 6,
          }),
          createSlot({
            outletId: outletBId,
            startsAt: new Date(
              Date.now() + (4 + (seed % 4)) * 86_400_000 + 0 * 3_600_000,
            ),
            totalCovers: 8,
            onlineCap: 8,
          }),
          createSlot({
            outletId: depositOutletId,
            startsAt: new Date(
              Date.now() + (4 + (seed % 4)) * 86_400_000 + 4 * 3_600_000,
            ),
            totalCovers: 6,
            onlineCap: 6,
          }),
        ]);
        const slotIds = slots.map((s) => s.id);
        const trackedHolds: {
          bookingId: string;
          holdId: string;
          userId: string;
          version: number;
          status: "HELD" | "PAYMENT_PENDING";
        }[] = [];
        const terminalSnapshot = new Map<
          string,
          { status: string; version: number }
        >();

        for (let op = 1; op <= 300; op += 1) {
          const r = rng();
          if (r < 0.45) {
            // createHold
            const user = users[
              Math.floor(rng() * users.length)
            ] as (typeof users)[number];
            const slot = slots[
              Math.floor(rng() * slots.length)
            ] as (typeof slots)[number];
            const partySize = 1 + Math.floor(rng() * 4);
            const res = await createHold(pool, {
              actor: { role: "DINER", userId: user.id },
              slotId: slot.id,
              partySize,
              idempotencyKey: nextKey(`prop-${seed}-${op}`),
            });
            if (res.ok) {
              trackedHolds.push({
                bookingId: res.bookingId,
                holdId: res.holdId,
                userId: user.id,
                version: res.version,
                status: "HELD",
              });
            }
          } else if (r < 0.65 && trackedHolds.length > 0) {
            // forceExpire via test SQL
            const h = trackedHolds[
              Math.floor(rng() * trackedHolds.length)
            ] as (typeof trackedHolds)[number];
            await prisma.$executeRaw`
              UPDATE "SlotHold"
              SET "expiresAt" = timezone('UTC', now())::timestamp(3) - interval '1 minute'
              WHERE "id" = ${h.holdId} AND "status" = 'ACTIVE'
            `;
          } else if (r < 0.78) {
            // sweep
            await sweepExpiredHolds(pool, { limit: 100 });
          } else if (r < 0.9 && trackedHolds.length > 0) {
            // abandon
            const idx = Math.floor(rng() * trackedHolds.length);
            const h = trackedHolds[idx] as (typeof trackedHolds)[number];
            try {
              await abandonHold(pool, {
                actor: { role: "DINER", userId: h.userId },
                bookingId: h.bookingId,
                expectedVersion: h.version,
              });
              trackedHolds.splice(idx, 1);
            } catch {
              // May already have been swept/expired/extended concurrently or in prior ops.
            }
          } else if (trackedHolds.length > 0) {
            // extend
            const h = trackedHolds[
              Math.floor(rng() * trackedHolds.length)
            ] as (typeof trackedHolds)[number];
            try {
              const ext = await extendHoldForPayment(pool, {
                actor: { role: "DINER", userId: h.userId },
                bookingId: h.bookingId,
                expectedVersion: h.version,
              });
              h.version = ext.version;
              h.status = "PAYMENT_PENDING";
            } catch {
              // Expected for free bookings, expired holds, or already extended holds.
            }
          }

          if (op % 25 === 0) {
            const report = await runHoldIntegrityChecks(raw, {
              inventoryIds: slotIds,
            });
            expect(
              report.ok,
              `seed ${seed} op ${op}: ${JSON.stringify(report)}`,
            ).toBe(true);

            const currentSlots = await prisma.slotInventory.findMany({
              where: { id: { in: slotIds } },
            });
            for (const cs of currentSlots) {
              const cap = Math.min(
                cs.onlineCap,
                cs.totalCovers + cs.overbookingTolerance,
              );
              expect(cs.heldCovers).toBeGreaterThanOrEqual(0);
              expect(cs.bookedCovers).toBeGreaterThanOrEqual(0);
              expect(cs.heldCovers + cs.bookedCovers).toBeLessThanOrEqual(cap);
            }

            const bookings = await prisma.booking.findMany({
              where: { inventoryId: { in: slotIds } },
              select: { id: true, status: true, version: true },
            });
            for (const b of bookings) {
              const prev = terminalSnapshot.get(b.id);
              if (prev) {
                expect(b.status, `seed ${seed} op ${op} terminal ${b.id}`).toBe(
                  prev.status,
                );
                expect(
                  b.version,
                  `seed ${seed} op ${op} terminal ${b.id}`,
                ).toBe(prev.version);
              } else if (
                b.status === "EXPIRED" ||
                b.status === "FAILED" ||
                b.status === "DECLINED" ||
                b.status === "CANCELLED_BY_DINER" ||
                b.status === "CANCELLED_BY_RESTAURANT" ||
                b.status === "COMPLETED" ||
                b.status === "NO_SHOW"
              ) {
                terminalSnapshot.set(b.id, {
                  status: b.status,
                  version: b.version,
                });
              }
            }
          }
        }
      }
    } finally {
      raw.release();
    }
  }, 180_000);
});
