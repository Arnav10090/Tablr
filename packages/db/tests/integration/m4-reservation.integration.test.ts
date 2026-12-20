import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PrismaClient } from "@prisma/client";
import {
  InvariantViolationError,
  LockContentionError,
  adjustBooked,
  confirmHeldToBooked,
  diagnoseReservationFailure,
  extractSqlState,
  lockSlotsInOrder,
  releaseBooked,
  releaseHeld,
  reserveCovers,
  withBookingTransaction,
} from "../../../booking-engine/src/index.js";
import { createPgSqlPool, type PgSqlPool } from "../../src/pg-adapter.js";

const dbUrl = process.env.DATABASE_URL;
if (!dbUrl) {
  throw new Error("DATABASE_URL is required for m4-reservation tests.");
}
const pgBouncerUrl = process.env.PGBOUNCER_DATABASE_URL;

const prisma = new PrismaClient();
const pool: PgSqlPool = createPgSqlPool(dbUrl, { max: 56 });
const runId = randomUUID().slice(0, 8);

let cityId = "";
let restaurantId = "";
let outletId = "";
let pausedOutletId = "";
let slotSeq = 0;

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

async function createSlot(opts: {
  targetOutletId?: string;
  startsAt?: Date;
  totalCovers?: number;
  onlineCap?: number;
  overbookingTolerance?: number;
  heldCovers?: number;
  bookedCovers?: number;
  isBlocked?: boolean;
  isStopSell?: boolean;
}) {
  slotSeq += 1;
  const startsAt =
    opts.startsAt ??
    new Date(Date.now() + 2 * 86_400_000 + slotSeq * 1_800_000);
  const totalCovers = opts.totalCovers ?? 10;
  return prisma.slotInventory.create({
    data: {
      outletId: opts.targetOutletId ?? outletId,
      startsAt,
      totalCovers,
      onlineCap: opts.onlineCap ?? totalCovers,
      overbookingTolerance: opts.overbookingTolerance ?? 0,
      heldCovers: opts.heldCovers ?? 0,
      bookedCovers: opts.bookedCovers ?? 0,
      isBlocked: opts.isBlocked ?? false,
      isStopSell: opts.isStopSell ?? false,
    },
  });
}

async function getCounters(slotId: string) {
  const row = await prisma.slotInventory.findUniqueOrThrow({
    where: { id: slotId },
    select: { heldCovers: true, bookedCovers: true },
  });
  return row;
}

beforeAll(async () => {
  const city = await prisma.city.create({
    data: {
      name: `M42 City ${runId}`,
      slug: `m42-city-${runId}`,
      state: "Maharashtra",
    },
  });
  cityId = city.id;
  const restaurant = await prisma.restaurant.create({
    data: {
      name: `M42 Rest ${runId}`,
      slug: `m42-rest-${runId}`,
      description: "M4.2 reservation test fixture",
    },
  });
  restaurantId = restaurant.id;
  const outlet = await prisma.outlet.create({
    data: {
      restaurantId,
      cityId,
      name: `M42 Outlet ${runId}`,
      slug: `m42-outlet-${runId}`,
      address: "1 Test Blvd",
      locality: "Center",
      latitude: 21.14,
      longitude: 79.08,
      fssaiNumber: `11577${runId
        .replace(/[^0-9]/g, "5")
        .padEnd(9, "5")
        .slice(0, 9)}`,
      priceForTwoPaise: 150000,
      status: "LIVE",
      bookingCutoffMinutes: 60,
      bookingWindowDays: 30,
    },
  });
  outletId = outlet.id;

  const pausedOutlet = await prisma.outlet.create({
    data: {
      restaurantId,
      cityId,
      name: `M42 Paused ${runId}`,
      slug: `m42-paused-${runId}`,
      address: "2 Test Blvd",
      locality: "Center",
      latitude: 21.14,
      longitude: 79.08,
      fssaiNumber: `11566${runId
        .replace(/[^0-9]/g, "6")
        .padEnd(9, "6")
        .slice(0, 9)}`,
      priceForTwoPaise: 150000,
      status: "PAUSED",
      bookingCutoffMinutes: 60,
      bookingWindowDays: 30,
    },
  });
  pausedOutletId = pausedOutlet.id;
});

afterAll(async () => {
  await pool.end();
  await prisma.$disconnect();
});

describe("M4.2 reservation primitives and concurrency", () => {
  it("reserve_updates_counters_only: covers all conditions, failures leave counters unchanged, and diagnoses accurately", async () => {
    const client = {
      query: async <Row = Record<string, unknown>>(
        sql: string,
        params?: readonly unknown[],
      ) => {
        const c = await pool.connect();
        try {
          return await c.query<Row>(sql, params);
        } finally {
          c.release();
        }
      },
    };

    // 1. Success.
    const openSlot = await createSlot({ totalCovers: 6, onlineCap: 6 });
    const reserved = await withBookingTransaction(pool, (tx) =>
      reserveCovers(tx, { slotId: openSlot.id, partySize: 2 }),
    );
    expect(reserved).not.toBeNull();
    expect(reserved?.heldCovers).toBe(2);
    expect(reserved?.bookedCovers).toBe(0);
    expect(reserved?.dbNow).toBeInstanceOf(Date);
    expect(await getCounters(openSlot.id)).toEqual({
      heldCovers: 2,
      bookedCovers: 0,
    });

    // 2. Full.
    const fullSlot = await createSlot({
      totalCovers: 4,
      onlineCap: 4,
      heldCovers: 3,
    });
    expect(
      await withBookingTransaction(pool, (tx) =>
        reserveCovers(tx, { slotId: fullSlot.id, partySize: 2 }),
      ),
    ).toBeNull();
    expect(await diagnoseReservationFailure(client, fullSlot.id)).toBe("FULL");
    expect(await getCounters(fullSlot.id)).toEqual({
      heldCovers: 3,
      bookedCovers: 0,
    });

    // 3. Blocked (flag and BlockedDate).
    const blockedSlot = await createSlot({ totalCovers: 6, isBlocked: true });
    expect(
      await withBookingTransaction(pool, (tx) =>
        reserveCovers(tx, { slotId: blockedSlot.id, partySize: 2 }),
      ),
    ).toBeNull();
    expect(await diagnoseReservationFailure(client, blockedSlot.id)).toBe(
      "BLOCKED",
    );
    expect(await getCounters(blockedSlot.id)).toEqual({
      heldCovers: 0,
      bookedCovers: 0,
    });

    const dateBlockedTime = new Date(
      Date.UTC(2026, 11, 28, 13, 30, 0), // 2026-12-28 19:00 IST (within 30d window)
    );
    const dateBlockedDayStart = new Date(Date.UTC(2026, 11, 27, 18, 30, 0)); // 2026-12-28 00:00 IST
    await prisma.blockedDate.create({
      data: {
        outletId,
        date: dateBlockedDayStart,
        reason: "Festival closure",
      },
    });
    const dateBlockedSlot = await createSlot({
      startsAt: dateBlockedTime,
      totalCovers: 6,
    });
    expect(
      await withBookingTransaction(pool, (tx) =>
        reserveCovers(tx, { slotId: dateBlockedSlot.id, partySize: 2 }),
      ),
    ).toBeNull();
    expect(await diagnoseReservationFailure(client, dateBlockedSlot.id)).toBe(
      "BLOCKED",
    );
    expect(await getCounters(dateBlockedSlot.id)).toEqual({
      heldCovers: 0,
      bookedCovers: 0,
    });

    // 4. Stop-sell.
    const stopSellSlot = await createSlot({ totalCovers: 6, isStopSell: true });
    expect(
      await withBookingTransaction(pool, (tx) =>
        reserveCovers(tx, { slotId: stopSellSlot.id, partySize: 2 }),
      ),
    ).toBeNull();
    expect(await diagnoseReservationFailure(client, stopSellSlot.id)).toBe(
      "STOP_SELL",
    );
    expect(await getCounters(stopSellSlot.id)).toEqual({
      heldCovers: 0,
      bookedCovers: 0,
    });

    // 5. Outlet not LIVE.
    const pausedSlot = await createSlot({
      targetOutletId: pausedOutletId,
      totalCovers: 6,
    });
    expect(
      await withBookingTransaction(pool, (tx) =>
        reserveCovers(tx, { slotId: pausedSlot.id, partySize: 2 }),
      ),
    ).toBeNull();
    expect(await diagnoseReservationFailure(client, pausedSlot.id)).toBe(
      "OUTLET_NOT_LIVE",
    );
    expect(await getCounters(pausedSlot.id)).toEqual({
      heldCovers: 0,
      bookedCovers: 0,
    });

    // 6. Before cutoff (startsAt 30m ahead vs 60m cutoff).
    const beforeCutoffSlot = await createSlot({
      startsAt: new Date(Date.now() + 30 * 60_000),
      totalCovers: 6,
    });
    expect(
      await withBookingTransaction(pool, (tx) =>
        reserveCovers(tx, { slotId: beforeCutoffSlot.id, partySize: 2 }),
      ),
    ).toBeNull();
    expect(await diagnoseReservationFailure(client, beforeCutoffSlot.id)).toBe(
      "OUT_OF_WINDOW",
    );
    expect(await getCounters(beforeCutoffSlot.id)).toEqual({
      heldCovers: 0,
      bookedCovers: 0,
    });

    // 7. Beyond window (startsAt 45d ahead vs 30d window).
    const beyondWindowSlot = await createSlot({
      startsAt: new Date(Date.now() + 45 * 86_400_000),
      totalCovers: 6,
    });
    expect(
      await withBookingTransaction(pool, (tx) =>
        reserveCovers(tx, { slotId: beyondWindowSlot.id, partySize: 2 }),
      ),
    ).toBeNull();
    expect(await diagnoseReservationFailure(client, beyondWindowSlot.id)).toBe(
      "OUT_OF_WINDOW",
    );
    expect(await getCounters(beyondWindowSlot.id)).toEqual({
      heldCovers: 0,
      bookedCovers: 0,
    });

    // 8. onlineCap smaller than totalCovers.
    const cappedSlot = await createSlot({ totalCovers: 10, onlineCap: 4 });
    expect(
      await withBookingTransaction(pool, (tx) =>
        reserveCovers(tx, { slotId: cappedSlot.id, partySize: 4 }),
      ),
    ).not.toBeNull();
    expect(
      await withBookingTransaction(pool, (tx) =>
        reserveCovers(tx, { slotId: cappedSlot.id, partySize: 1 }),
      ),
    ).toBeNull();
    expect(await diagnoseReservationFailure(client, cappedSlot.id)).toBe(
      "FULL",
    );
    expect(await getCounters(cappedSlot.id)).toEqual({
      heldCovers: 4,
      bookedCovers: 0,
    });

    // 9. Overbooking tolerance respects LEAST(onlineCap, totalCovers + overbookingTolerance).
    const tolSlot = await createSlot({
      totalCovers: 4,
      overbookingTolerance: 2,
      onlineCap: 6,
    });
    expect(
      await withBookingTransaction(pool, (tx) =>
        reserveCovers(tx, { slotId: tolSlot.id, partySize: 6 }),
      ),
    ).not.toBeNull();
    expect(
      await withBookingTransaction(pool, (tx) =>
        reserveCovers(tx, { slotId: tolSlot.id, partySize: 1 }),
      ),
    ).toBeNull();
    expect(await getCounters(tolSlot.id)).toEqual({
      heldCovers: 6,
      bookedCovers: 0,
    });

    const tolCappedByOnline = await createSlot({
      totalCovers: 4,
      overbookingTolerance: 2,
      onlineCap: 5,
    });
    expect(
      await withBookingTransaction(pool, (tx) =>
        reserveCovers(tx, { slotId: tolCappedByOnline.id, partySize: 6 }),
      ),
    ).toBeNull();
    expect(
      await withBookingTransaction(pool, (tx) =>
        reserveCovers(tx, { slotId: tolCappedByOnline.id, partySize: 5 }),
      ),
    ).not.toBeNull();
    expect(await getCounters(tolCappedByOnline.id)).toEqual({
      heldCovers: 5,
      bookedCovers: 0,
    });

    // 10. Missing slot.
    expect(await diagnoseReservationFailure(client, `missing-${runId}`)).toBe(
      "NOT_FOUND",
    );
  });

  it("last_cover_race: 50 parallel reservations for 2 remaining covers across 50 iterations (2,500 trials)", async () => {
    const slot = await createSlot({ totalCovers: 2, onlineCap: 2 });

    for (let iter = 0; iter < 50; iter += 1) {
      await prisma.slotInventory.update({
        where: { id: slot.id },
        data: { heldCovers: 0, bookedCovers: 0 },
      });

      const results = await Promise.all(
        Array.from({ length: 50 }, () =>
          withBookingTransaction(pool, (tx) =>
            reserveCovers(tx, { slotId: slot.id, partySize: 2 }),
          ),
        ),
      );
      const winners = results.filter((r) => r !== null);
      expect(winners.length, `iteration ${iter}`).toBe(1);
      expect(await getCounters(slot.id), `iteration ${iter}`).toEqual({
        heldCovers: 2,
        bookedCovers: 0,
      });
    }
  }, 60_000);

  it("mixed_size_race_property: capacity 6, 20 workers with random sizes 1..3 across 30 seeds", async () => {
    const slot = await createSlot({ totalCovers: 6, onlineCap: 6 });

    for (let seed = 1; seed <= 30; seed += 1) {
      await prisma.slotInventory.update({
        where: { id: slot.id },
        data: { heldCovers: 0, bookedCovers: 0 },
      });
      const rng = mulberry32(seed * 7919);
      const sizes = Array.from({ length: 20 }, () => 1 + Math.floor(rng() * 3));

      const outcomes = await Promise.all(
        sizes.map(async (partySize) => {
          const res = await withBookingTransaction(pool, (tx) =>
            reserveCovers(tx, { slotId: slot.id, partySize }),
          );
          return res ? partySize : 0;
        }),
      );
      const grantedSum = outcomes.reduce((acc, n) => acc + n, 0);
      expect(grantedSum, `seed ${seed}`).toBeLessThanOrEqual(6);
      expect(await getCounters(slot.id), `seed ${seed}`).toEqual({
        heldCovers: grantedSum,
        bookedCovers: 0,
      });
    }
  }, 60_000);

  it("no_negative_counters: releasing or confirming more than held/booked throws InvariantViolationError", async () => {
    const slot = await createSlot({
      totalCovers: 6,
      onlineCap: 6,
      heldCovers: 2,
      bookedCovers: 1,
    });

    await expect(
      withBookingTransaction(pool, (tx) =>
        releaseHeld(tx, { slotId: slot.id, partySize: 3 }),
      ),
    ).rejects.toBeInstanceOf(InvariantViolationError);

    await expect(
      withBookingTransaction(pool, (tx) =>
        releaseBooked(tx, { slotId: slot.id, partySize: 2 }),
      ),
    ).rejects.toBeInstanceOf(InvariantViolationError);

    await expect(
      withBookingTransaction(pool, (tx) =>
        confirmHeldToBooked(tx, { slotId: slot.id, partySize: 3 }),
      ),
    ).rejects.toBeInstanceOf(InvariantViolationError);

    await expect(
      withBookingTransaction(pool, (tx) =>
        adjustBooked(tx, { slotId: slot.id, delta: -2 }),
      ),
    ).rejects.toBeInstanceOf(InvariantViolationError);

    // Valid operations succeed and adjustBooked(0) reads current counters.
    expect(
      await withBookingTransaction(pool, (tx) =>
        confirmHeldToBooked(tx, { slotId: slot.id, partySize: 2 }),
      ),
    ).toEqual({ id: slot.id, heldCovers: 0, bookedCovers: 3 });

    expect(
      await withBookingTransaction(pool, (tx) =>
        adjustBooked(tx, { slotId: slot.id, delta: 3 }),
      ),
    ).toEqual({ id: slot.id, heldCovers: 0, bookedCovers: 6 });

    expect(
      await withBookingTransaction(pool, (tx) =>
        adjustBooked(tx, { slotId: slot.id, delta: 1 }),
      ),
    ).toBeNull();

    expect(
      await withBookingTransaction(pool, (tx) =>
        adjustBooked(tx, { slotId: slot.id, delta: 0 }),
      ),
    ).toEqual({ id: slot.id, heldCovers: 0, bookedCovers: 6 });

    expect(
      await withBookingTransaction(pool, (tx) =>
        releaseBooked(tx, { slotId: slot.id, partySize: 6 }),
      ),
    ).toEqual({ id: slot.id, heldCovers: 0, bookedCovers: 0 });
  });

  it("lock_order_swap_no_deadlock: 50 concurrent pairs locking (A,B) and (B,A) produce zero 40P01", async () => {
    const slotA = await createSlot({ totalCovers: 200, onlineCap: 200 });
    const slotB = await createSlot({ totalCovers: 200, onlineCap: 200 });
    let deadlockRetries = 0;

    await Promise.all(
      Array.from({ length: 50 }, async () => {
        await Promise.all([
          withBookingTransaction(
            pool,
            async (tx) => {
              const locked = await lockSlotsInOrder(tx, [slotA.id, slotB.id]);
              expect(locked).toHaveLength(2);
              await tx.query(
                `UPDATE "SlotInventory" SET "heldCovers" = "heldCovers" + 1 WHERE id = $1`,
                [slotA.id],
              );
              await tx.query(
                `UPDATE "SlotInventory" SET "heldCovers" = "heldCovers" + 1 WHERE id = $1`,
                [slotB.id],
              );
            },
            {
              onRetry: (info) => {
                if (info.sqlstate === "40P01") deadlockRetries += 1;
              },
            },
          ),
          withBookingTransaction(
            pool,
            async (tx) => {
              const locked = await lockSlotsInOrder(tx, [slotB.id, slotA.id]);
              expect(locked).toHaveLength(2);
              await tx.query(
                `UPDATE "SlotInventory" SET "heldCovers" = "heldCovers" + 1 WHERE id = $1`,
                [slotB.id],
              );
              await tx.query(
                `UPDATE "SlotInventory" SET "heldCovers" = "heldCovers" + 1 WHERE id = $1`,
                [slotA.id],
              );
            },
            {
              onRetry: (info) => {
                if (info.sqlstate === "40P01") deadlockRetries += 1;
              },
            },
          ),
        ]);
      }),
    );

    expect(deadlockRetries).toBe(0);
    expect(await getCounters(slotA.id)).toEqual({
      heldCovers: 100,
      bookedCovers: 0,
    });
    expect(await getCounters(slotB.id)).toEqual({
      heldCovers: 100,
      bookedCovers: 0,
    });
  }, 60_000);

  it("lock_timeout_surfaces_as_contention: retries per policy then throws LockContentionError within wall budget", async () => {
    const slot = await createSlot({ totalCovers: 6, onlineCap: 6 });
    const holder = await pool.connect();
    const retries: string[] = [];

    try {
      await holder.query("BEGIN");
      await holder.query(
        `SELECT id FROM "SlotInventory" WHERE id = $1 FOR UPDATE`,
        [slot.id],
      );

      const startedAt = performance.now();
      let caught: unknown;
      try {
        await withBookingTransaction(
          pool,
          (tx) => reserveCovers(tx, { slotId: slot.id, partySize: 2 }),
          {
            lockTimeoutMs: 120,
            wallBudgetMs: 600,
            maxAttempts: 3,
            random: () => 0.25,
            onRetry: (info) => retries.push(info.sqlstate),
          },
        );
      } catch (error) {
        caught = error;
      }
      const elapsedMs = performance.now() - startedAt;

      expect(caught).toBeInstanceOf(LockContentionError);
      expect((caught as LockContentionError).lastSqlState).toBe("55P03");
      expect(retries.length).toBeGreaterThanOrEqual(1);
      expect(retries.every((code) => code === "55P03")).toBe(true);
      // 3 attempts * 120ms + jittered backoff (~30ms + ~60ms) ≈ 450ms <= 600ms (+ OS timer slack).
      expect(elapsedMs).toBeLessThanOrEqual(750);
    } finally {
      await holder.query("ROLLBACK").catch(() => undefined);
      holder.release();
    }
    expect(extractSqlState(null)).toBeNull();
  });

  it("set_local_does_not_leak: reused direct pooled connection returns default timeouts", async () => {
    const singlePool = createPgSqlPool(dbUrl, { max: 1 });
    try {
      const slot = await createSlot({ totalCovers: 6, onlineCap: 6 });
      const before = await singlePool.connect();
      const defaultLockTimeout = (
        await before.query<{ lock_timeout: string }>("SHOW lock_timeout")
      ).rows[0]?.lock_timeout;
      const defaultStmtTimeout = (
        await before.query<{ statement_timeout: string }>(
          "SHOW statement_timeout",
        )
      ).rows[0]?.statement_timeout;
      const defaultIdleTimeout = (
        await before.query<{ idle_in_transaction_session_timeout: string }>(
          "SHOW idle_in_transaction_session_timeout",
        )
      ).rows[0]?.idle_in_transaction_session_timeout;
      before.release();

      await withBookingTransaction(
        singlePool,
        (tx) => reserveCovers(tx, { slotId: slot.id, partySize: 2 }),
        {
          lockTimeoutMs: 2000,
          statementTimeoutMs: 3000,
          idleInTransactionTimeoutMs: 5000,
        },
      );

      const after = await singlePool.connect();
      try {
        expect(
          (await after.query<{ lock_timeout: string }>("SHOW lock_timeout"))
            .rows[0]?.lock_timeout,
        ).toBe(defaultLockTimeout);
        expect(
          (
            await after.query<{ statement_timeout: string }>(
              "SHOW statement_timeout",
            )
          ).rows[0]?.statement_timeout,
        ).toBe(defaultStmtTimeout);
        expect(
          (
            await after.query<{ idle_in_transaction_session_timeout: string }>(
              "SHOW idle_in_transaction_session_timeout",
            )
          ).rows[0]?.idle_in_transaction_session_timeout,
        ).toBe(defaultIdleTimeout);
      } finally {
        after.release();
      }
    } finally {
      await singlePool.end();
    }
  });

  it.skipIf(!pgBouncerUrl)(
    "set_local_does_not_leak (PgBouncer transaction pooling): reused backend returns default timeouts",
    async () => {
      const pooled = createPgSqlPool(pgBouncerUrl as string, { max: 2 });
      try {
        const slot = await createSlot({ totalCovers: 6, onlineCap: 6 });

        await withBookingTransaction(
          pooled,
          (tx) => reserveCovers(tx, { slotId: slot.id, partySize: 2 }),
          {
            lockTimeoutMs: 2000,
            statementTimeoutMs: 3000,
            idleInTransactionTimeoutMs: 5000,
          },
        );

        const reused = await pooled.connect();
        try {
          const lockVal = (
            await reused.query<{ lock_timeout: string }>("SHOW lock_timeout")
          ).rows[0]?.lock_timeout;
          const stmtVal = (
            await reused.query<{ statement_timeout: string }>(
              "SHOW statement_timeout",
            )
          ).rows[0]?.statement_timeout;
          const idleVal = (
            await reused.query<{
              idle_in_transaction_session_timeout: string;
            }>("SHOW idle_in_transaction_session_timeout")
          ).rows[0]?.idle_in_transaction_session_timeout;

          expect(lockVal).toBe("0");
          expect(stmtVal).toBe("0");
          expect(idleVal).toBe("0");
        } finally {
          reused.release();
        }
      } finally {
        await pooled.end();
      }
    },
  );
});
