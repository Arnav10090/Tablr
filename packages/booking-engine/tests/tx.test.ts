import { describe, expect, it, vi } from "vitest";
import {
  InvariantViolationError,
  SlotFullError,
  LockContentionError,
  classifyDbError,
  computeRetryBackoffMs,
  extractSqlState,
  withBookingTransaction,
  type PooledSqlClient,
  type SqlPool,
} from "../src/index.js";

function makeFakePool(
  script: (sql: string, attemptIndex: number) => Promise<unknown>,
) {
  const executed: string[] = [];
  const released: (Error | boolean | undefined)[] = [];
  let attemptIndex = 0;

  const pool: SqlPool = {
    async connect(): Promise<PooledSqlClient> {
      const myAttempt = attemptIndex;
      attemptIndex += 1;
      return {
        async query(sql: string) {
          executed.push(sql);
          const res = await script(sql, myAttempt);
          return (
            (res as { rows: Record<string, unknown>[]; rowCount: number }) ?? {
              rows: [],
              rowCount: 0,
            }
          );
        },
        release(err?: Error | boolean) {
          released.push(err);
        },
      };
    },
  };

  return { pool, executed, released };
}

function makeFakeClock(initialMs = 0) {
  let nowMs = initialMs;
  const sleeps: number[] = [];
  return {
    clock: {
      now: () => nowMs,
      sleep: async (ms: number) => {
        sleeps.push(ms);
        nowMs += ms;
      },
    },
    advance: (ms: number) => {
      nowMs += ms;
    },
    sleeps,
  };
}

describe("errors classification", () => {
  it("classifies retryable concurrency SQLSTATEs and 23514 check violations", () => {
    expect(classifyDbError({ code: "40P01" })).toBe("DEADLOCK");
    expect(classifyDbError({ code: "40001" })).toBe("SERIALIZATION_FAILURE");
    expect(classifyDbError({ code: "55P03" })).toBe("LOCK_TIMEOUT");
    expect(classifyDbError({ meta: { code: "23514" } })).toBe(
      "CHECK_VIOLATION",
    );
    expect(
      extractSqlState(
        new Error("canceling statement due to lock timeout 55P03"),
      ),
    ).toBe("55P03");
    expect(classifyDbError(new Error("random failure"))).toBe("OTHER");
  });
});

describe("retry_policy_unit", () => {
  it("uses SET LOCAL timeouts, commits on success, and exposes only query on tx", async () => {
    const { pool, executed, released } = makeFakePool(async () => ({
      rows: [{ ok: 1 }],
      rowCount: 1,
    }));

    const result = await withBookingTransaction(pool, async (tx) => {
      expect(Object.keys(tx)).toEqual(["query"]);
      expect("release" in tx).toBe(false);
      expect("connect" in tx).toBe(false);
      return tx.query("SELECT 1 AS ok");
    });

    expect(result.rows).toEqual([{ ok: 1 }]);
    expect(executed).toEqual([
      "BEGIN; SET LOCAL lock_timeout = '2000ms'; SET LOCAL statement_timeout = '3000ms'; SET LOCAL idle_in_transaction_session_timeout = '5000ms';",
      "SELECT 1 AS ok",
      "COMMIT",
    ]);
    // Every SET inside the batch must be SET LOCAL (never session-level SET).
    for (const sql of executed) {
      for (const stmt of sql.split(";")) {
        expect(/^\s*SET\s+(?!LOCAL\b)/i.test(stmt)).toBe(false);
      }
    }
    expect(released).toEqual([false]);
  });

  it("retries only 40P01, 40001, and 55P03 and succeeds on attempt 3", async () => {
    const fakeClock = makeFakeClock();
    const retries: { attempt: number; sqlstate: string; backoffMs: number }[] =
      [];
    const codes = ["40P01", "55P03"];
    const { pool, executed } = makeFakePool(async (sql, attempt) => {
      if (sql === "SELECT work") {
        const code = codes[attempt];
        if (code) {
          throw Object.assign(new Error(`err ${code}`), { code });
        }
        return { rows: [{ done: true }], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    });

    const out = await withBookingTransaction(
      pool,
      async (tx) => tx.query("SELECT work"),
      {
        clock: fakeClock.clock,
        random: () => 0.5,
        onRetry: (info) => retries.push(info),
      },
    );

    expect(out.rows).toEqual([{ done: true }]);
    expect(retries.map((r) => r.sqlstate)).toEqual(["40P01", "55P03"]);
    expect(fakeClock.sleeps).toEqual([40, 80]); // midpoint of [20,60] and [40,120]
    expect(executed.filter((s) => s === "ROLLBACK")).toHaveLength(2);
    expect(executed.filter((s) => s === "COMMIT")).toHaveLength(1);
  });

  it("retries 40001 serialization_failure and bounds jitter strictly within [20,60] then [40,120]", async () => {
    expect(computeRetryBackoffMs(1, { random: () => 0 })).toBe(20);
    expect(computeRetryBackoffMs(1, { random: () => 1 })).toBe(60);
    expect(computeRetryBackoffMs(2, { random: () => 0 })).toBe(40);
    expect(computeRetryBackoffMs(2, { random: () => 1 })).toBe(120);

    const fakeClock = makeFakeClock();
    const { pool } = makeFakePool(async (sql) => {
      if (sql === "SELECT work") {
        throw Object.assign(new Error("serialization"), { code: "40001" });
      }
      return { rows: [], rowCount: 0 };
    });

    await expect(
      withBookingTransaction(pool, async (tx) => tx.query("SELECT work"), {
        clock: fakeClock.clock,
        random: () => 1,
      }),
    ).rejects.toBeInstanceOf(LockContentionError);
    expect(fakeClock.sleeps).toEqual([60, 120]);
  });

  it("stops retrying when next backoff would exceed the 600ms wall budget", async () => {
    const fakeClock = makeFakeClock();
    const { pool } = makeFakePool(async (sql) => {
      if (sql === "SELECT work") {
        fakeClock.advance(300);
        throw Object.assign(new Error("lock timeout"), { code: "55P03" });
      }
      return { rows: [], rowCount: 0 };
    });

    let err: unknown;
    try {
      await withBookingTransaction(
        pool,
        async (tx) => tx.query("SELECT work"),
        {
          clock: fakeClock.clock,
          random: () => 1,
          wallBudgetMs: 600,
        },
      );
    } catch (caught) {
      err = caught;
    }

    expect(err).toBeInstanceOf(LockContentionError);
    expect((err as LockContentionError).attempts).toBe(2);
    expect(fakeClock.clock.now()).toBeLessThanOrEqual(660);
    // Attempt 1 took 300ms + 60ms sleep = 360ms; attempt 2 took 300ms = 660ms > 600ms -> no second sleep!
    expect(fakeClock.sleeps).toEqual([60]);
  });

  it("never retries 23514, domain errors, InvariantViolationError, or unknown errors", async () => {
    for (const nonRetryable of [
      Object.assign(new Error("check violation"), { code: "23514" }),
      new SlotFullError(),
      new InvariantViolationError("broken counter"),
      new Error("unexpected"),
    ]) {
      const fn = vi.fn(async () => {
        throw nonRetryable;
      });
      const fakeClock = makeFakeClock();
      const { pool, executed } = makeFakePool(async () => ({
        rows: [],
        rowCount: 0,
      }));
      await expect(
        withBookingTransaction(pool, fn, { clock: fakeClock.clock }),
      ).rejects.toBe(nonRetryable);
      expect(fn).toHaveBeenCalledTimes(1);
      expect(fakeClock.sleeps).toEqual([]);
      expect(executed.filter((s) => s === "ROLLBACK")).toHaveLength(1);
    }
  });
});
