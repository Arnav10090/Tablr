import { randomUUID } from "node:crypto";
import { PrismaClient } from "@prisma/client";
import { pathToFileURL } from "node:url";
import {
  DEFAULT_IDLE_IN_TX_TIMEOUT_MS,
  DEFAULT_LOCK_TIMEOUT_MS,
  DEFAULT_STATEMENT_TIMEOUT_MS,
  LockContentionError,
  classifyDbError,
  extractSqlState,
  generateBookingCode,
  reserveCovers,
  withBookingTransaction,
  type SqlClient,
  type SqlPool,
} from "../../booking-engine/src/index.js";
import { createPgSqlPool } from "../src/pg-adapter.js";

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(
    sorted.length - 1,
    Math.max(0, Math.ceil((p / 100) * sorted.length) - 1),
  );
  return sorted[idx] ?? 0;
}

function withPoolSize(rawUrl: string, limit: number): string {
  const url = new URL(rawUrl);
  url.searchParams.set("connection_limit", String(limit));
  url.searchParams.set("pool_timeout", "30");
  return url.toString();
}

async function readStats(db: PrismaClient) {
  const rows = await db.$queryRaw<
    {
      n_tup_upd: bigint;
      n_tup_hot_upd: bigint;
      n_dead_tup: bigint;
      heap_bytes: bigint;
      index_bytes: bigint;
      reloptions: string[] | null;
    }[]
  >`
    SELECT
      st.n_tup_upd,
      st.n_tup_hot_upd,
      st.n_dead_tup,
      pg_relation_size('"SlotInventory"') AS heap_bytes,
      pg_indexes_size('"SlotInventory"') AS index_bytes,
      c.reloptions
    FROM pg_stat_user_tables st
    JOIN pg_class c ON c.oid = st.relid
    WHERE st.relname = 'SlotInventory'
  `;
  const row = rows[0];
  if (!row) throw new Error("SlotInventory stats row not found.");
  return row;
}

async function waitForStatsFlush(db: PrismaClient): Promise<void> {
  await db.$executeRaw`SELECT pg_stat_force_next_flush()`;
  await new Promise((resolve) => setTimeout(resolve, 250));
}

async function runHotBenchmark(baseUrl: string): Promise<void> {
  const workers = Number(process.env.WORKERS ?? 50);
  const updatesPerWorker = Number(process.env.UPDATES_PER_WORKER ?? 100);
  const totalUpdates = workers * updatesPerWorker;
  const db = new PrismaClient({
    datasources: { db: { url: withPoolSize(baseUrl, workers + 4) } },
  });
  const observer = new PrismaClient({
    datasources: { db: { url: withPoolSize(baseUrl, 2) } },
  });

  try {
    const sampleRows = await db.$queryRaw<{ id: string }[]>`
      SELECT id FROM "SlotInventory"
      WHERE "heldCovers" = 0 AND "bookedCovers" = 0
      ORDER BY id ASC
      LIMIT ${workers * 20}
    `;
    if (sampleRows.length < workers) {
      throw new Error(
        `Need at least ${workers} SlotInventory rows, found ${sampleRows.length}.`,
      );
    }

    await waitForStatsFlush(observer);
    const before = await readStats(observer);
    const start = performance.now();

    await Promise.all(
      Array.from({ length: workers }, async (_, w) => {
        for (let i = 0; i < updatesPerWorker; i += 1) {
          const target = sampleRows[(w * 20 + i) % sampleRows.length];
          if (!target) continue;
          const nextHeld = i % 2 === 0 ? 1 : 0;
          await db.$executeRaw`
            UPDATE "SlotInventory"
            SET "heldCovers" = ${nextHeld}
            WHERE id = ${target.id}
          `;
        }
      }),
    );

    const elapsedMs = performance.now() - start;
    // Disconnect all worker backends so PostgreSQL flushes every backend's pgstat counters.
    await db.$disconnect();
    await waitForStatsFlush(observer);
    await new Promise((resolve) => setTimeout(resolve, 600));
    const after = await readStats(observer);

    const updDelta = Number(after.n_tup_upd - before.n_tup_upd);
    const hotDelta = Number(after.n_tup_hot_upd - before.n_tup_hot_upd);
    const hotPct = updDelta > 0 ? (hotDelta / updDelta) * 100 : 0;
    const result = {
      benchmark: "hot_update",
      reloptions: after.reloptions,
      workers,
      updatesPerWorker,
      totalUpdates,
      elapsedMs: Number(elapsedMs.toFixed(1)),
      throughputUpdPerSec: Number(
        (totalUpdates / (elapsedMs / 1000)).toFixed(1),
      ),
      nTupUpdDelta: updDelta,
      nTupHotUpdDelta: hotDelta,
      hotPercent: Number(hotPct.toFixed(1)),
      nDeadTupDelta: Number(after.n_dead_tup - before.n_dead_tup),
      heapBytesBefore: Number(before.heap_bytes),
      heapBytesAfter: Number(after.heap_bytes),
      heapDeltaBytes: Number(after.heap_bytes - before.heap_bytes),
      indexBytesBefore: Number(before.index_bytes),
      indexBytesAfter: Number(after.index_bytes),
      indexDeltaBytes: Number(after.index_bytes - before.index_bytes),
    };
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);

    // Restore touched rows back to heldCovers = 0.
    const touchedIds = sampleRows.map((r) => r.id);
    await observer.$executeRawUnsafe(
      `UPDATE "SlotInventory" SET "heldCovers" = 0 WHERE id = ANY($1::text[]) AND "heldCovers" <> 0`,
      touchedIds,
    );
  } finally {
    await db.$disconnect();
    await observer.$disconnect();
  }
}

async function runContentionBenchmark(baseUrl: string): Promise<void> {
  const workers = Number(process.env.WORKERS ?? 50);
  const txnsPerWorker = Number(process.env.TXNS_PER_WORKER ?? 40);
  const hotRowCount = Number(process.env.HOT_ROWS ?? 5);
  const db = new PrismaClient({
    datasources: { db: { url: withPoolSize(baseUrl, workers + 2) } },
  });
  const observer = new PrismaClient({
    datasources: { db: { url: withPoolSize(baseUrl, 2) } },
  });

  try {
    const hotRows = await db.$queryRaw<{ id: string }[]>`
      SELECT id FROM "SlotInventory"
      WHERE "heldCovers" = 0 AND "bookedCovers" = 0 AND "onlineCap" >= 2
      ORDER BY id ASC
      LIMIT ${hotRowCount}
    `;
    if (hotRows.length < hotRowCount) {
      throw new Error(
        `Need at least ${hotRowCount} SlotInventory rows, found ${hotRows.length}.`,
      );
    }
    const hotIds = hotRows.map((r) => r.id);

    await waitForStatsFlush(observer);
    const beforeStats = await readStats(observer);

    // Sample pg_stat_activity for lock waits while contention runs.
    let sampling = true;
    let lockWaitSamples = 0;
    let totalSamples = 0;
    let maxConcurrentLockWaiters = 0;
    const waitEventCounts: Record<string, number> = {};
    const sampler = (async () => {
      while (sampling) {
        const waiting = await observer.$queryRaw<
          { wait_event: string | null; count: bigint }[]
        >`
          SELECT wait_event, count(*) AS count
          FROM pg_stat_activity
          WHERE datname = current_database()
            AND pid <> pg_backend_pid()
            AND wait_event_type = 'Lock'
          GROUP BY wait_event
        `;
        totalSamples += 1;
        let sampleTotal = 0;
        for (const row of waiting) {
          const cnt = Number(row.count);
          sampleTotal += cnt;
          const key = row.wait_event ?? "unknown";
          waitEventCounts[key] = (waitEventCounts[key] ?? 0) + cnt;
        }
        lockWaitSamples += sampleTotal;
        if (sampleTotal > maxConcurrentLockWaiters) {
          maxConcurrentLockWaiters = sampleTotal;
        }
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
    })();

    const latencies: number[] = [];
    let errors = 0;
    let conflictSkips = 0;
    const start = performance.now();

    await Promise.all(
      Array.from({ length: workers }, async (_, w) => {
        for (let i = 0; i < txnsPerWorker; i += 1) {
          const targetId = hotIds[(w + i) % hotIds.length];
          if (!targetId) continue;
          const t0 = performance.now();
          try {
            await db.$transaction(async (tx) => {
              const locked = await tx.$queryRaw<
                {
                  id: string;
                  heldCovers: number;
                  bookedCovers: number;
                  onlineCap: number;
                }[]
              >`
                SELECT id, "heldCovers", "bookedCovers", "onlineCap"
                FROM "SlotInventory"
                WHERE id = ${targetId}
                FOR UPDATE
              `;
              const row = locked[0];
              if (!row) {
                conflictSkips += 1;
                return;
              }
              const nextHeld =
                row.heldCovers + 2 <= row.onlineCap - row.bookedCovers
                  ? row.heldCovers + 2
                  : 0;
              await tx.$executeRaw`
                UPDATE "SlotInventory"
                SET "heldCovers" = ${nextHeld}
                WHERE id = ${targetId}
              `;
            });
            latencies.push(performance.now() - t0);
          } catch {
            errors += 1;
          }
        }
      }),
    );

    const elapsedMs = performance.now() - start;
    sampling = false;
    await sampler;
    await db.$disconnect();
    await waitForStatsFlush(observer);
    await new Promise((resolve) => setTimeout(resolve, 600));
    const afterStats = await readStats(observer);

    latencies.sort((a, b) => a - b);
    const totalTxns = workers * txnsPerWorker;
    const updDelta = Number(afterStats.n_tup_upd - beforeStats.n_tup_upd);
    const hotDelta = Number(
      afterStats.n_tup_hot_upd - beforeStats.n_tup_hot_upd,
    );
    const result = {
      benchmark: "contention_for_update",
      reloptions: afterStats.reloptions,
      workers,
      txnsPerWorker,
      hotRowCount,
      totalTxns,
      succeededTxns: latencies.length,
      conflictSkips,
      errors,
      elapsedMs: Number(elapsedMs.toFixed(1)),
      throughputTxnPerSec: Number(
        (latencies.length / (elapsedMs / 1000)).toFixed(1),
      ),
      latencyMs: {
        p50: Number(percentile(latencies, 50).toFixed(2)),
        p95: Number(percentile(latencies, 95).toFixed(2)),
        p99: Number(percentile(latencies, 99).toFixed(2)),
        max: Number((latencies[latencies.length - 1] ?? 0).toFixed(2)),
      },
      lockWaits: {
        samplerIntervals: totalSamples,
        totalObservedLockWaiterSamples: lockWaitSamples,
        avgConcurrentLockWaiters:
          totalSamples > 0
            ? Number((lockWaitSamples / totalSamples).toFixed(1))
            : 0,
        maxConcurrentLockWaiters,
        byWaitEvent: waitEventCounts,
      },
      nTupUpdDelta: updDelta,
      nTupHotUpdDelta: hotDelta,
      hotPercent:
        updDelta > 0 ? Number(((hotDelta / updDelta) * 100).toFixed(1)) : 0,
    };
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);

    await observer.$executeRawUnsafe(
      `UPDATE "SlotInventory" SET "heldCovers" = 0 WHERE id = ANY($1::text[]) AND "heldCovers" <> 0`,
      hotIds,
    );
  } finally {
    await db.$disconnect();
    await observer.$disconnect();
  }
}

type SlotSnapshot = {
  id: string;
  outletId: string;
  startsAt: Date;
  totalCovers: number;
  onlineCap: number;
  heldCovers: number;
  bookedCovers: number;
};

async function assertSafeBenchmarkDatabase(observer: PrismaClient) {
  const rows = await observer.$queryRaw<{ db: string }[]>`
    SELECT current_database() AS db
  `;
  const dbName = rows[0]?.db ?? "";
  if (dbName !== "tablr_scale" && !dbName.endsWith("_bench")) {
    throw new Error(
      `Refusing to run conditional-update benchmark on database "${dbName}". Database must be "tablr_scale" or end with "_bench".`,
    );
  }
  return dbName;
}

async function truncateBookingTablesSafely(observer: PrismaClient) {
  // Check that Review has no booking links and non-booking financial tables are empty
  // before truncating booking tables (so we never destroy seeded Review rows via CASCADE).
  await observer.$transaction(async (tx) => {
    const linkedReviews = await tx.$queryRaw<{ count: bigint }[]>`
      SELECT count(*)::bigint AS count FROM "Review" WHERE "bookingId" IS NOT NULL
    `;
    if ((linkedReviews[0]?.count ?? 0n) > 0n) {
      throw new Error(
        "Refusing to truncate Booking: Review rows reference Booking records.",
      );
    }
    for (const tbl of [
      "Payment",
      "Refund",
      "OfferRedemption",
      "ReconciliationMismatch",
      "PartnerStrike",
    ]) {
      const cnt = await tx.$queryRawUnsafe<{ count: bigint }[]>(
        `SELECT count(*)::bigint AS count FROM "${tbl}"`,
      );
      if ((cnt[0]?.count ?? 0n) > 0n) {
        throw new Error(`Refusing to truncate Booking: "${tbl}" is not empty.`);
      }
    }
    // Statement-level TRUNCATE bypasses the row-level BookingEvent_append_only trigger.
    // Drop/re-add Review_bookingId_fkey inside the same transaction to preserve all Review rows.
    await tx.$executeRawUnsafe(
      `ALTER TABLE "Review" DROP CONSTRAINT "Review_bookingId_fkey"`,
    );
    await tx.$executeRawUnsafe(
      `TRUNCATE TABLE "SlotHold", "BookingEvent", "Payment", "Refund", "OfferRedemption", "ReconciliationMismatch", "PartnerStrike", "Booking"`,
    );
    await tx.$executeRawUnsafe(
      `ALTER TABLE "Review" ADD CONSTRAINT "Review_bookingId_fkey" FOREIGN KEY ("bookingId") REFERENCES "Booking"("id") ON UPDATE CASCADE ON DELETE SET NULL`,
    );
  });
}

async function runConditionalUpdateBenchmark(baseUrl: string): Promise<void> {
  const observerUrl = process.env.OBSERVER_DATABASE_URL ?? baseUrl;
  const workers = Number(process.env.WORKERS ?? 50);
  const txnsPerWorker = Number(process.env.TXNS_PER_WORKER ?? 40);
  const hotRowCount = Number(process.env.HOT_ROWS ?? 5);
  const shape = (process.env.SHAPE ?? "counter-only") as
    "counter-only" | "full";
  const driver = (process.env.DRIVER ?? "pg") as "pg" | "prisma";
  const viaPgBouncer =
    process.env.VIA_PGBOUNCER === "true" || new URL(baseUrl).port === "6432";
  const defaultPoolMax = viaPgBouncer ? workers + 2 : Math.min(workers + 2, 80);
  const poolMax = Number(process.env.POOL_MAX ?? defaultPoolMax);

  if (shape !== "counter-only" && shape !== "full") {
    throw new Error(`Invalid SHAPE "${shape}". Use "counter-only" or "full".`);
  }
  if (driver !== "pg" && driver !== "prisma") {
    throw new Error(`Invalid DRIVER "${driver}". Use "pg" or "prisma".`);
  }
  if (driver === "prisma" && shape !== "counter-only") {
    throw new Error(
      `DRIVER="prisma" comparison supports SHAPE="counter-only".`,
    );
  }

  const observer = new PrismaClient({
    datasources: { db: { url: withPoolSize(observerUrl, 3) } },
  });
  const dbName = await assertSafeBenchmarkDatabase(observer);

  const hotRows = await observer.$queryRaw<SlotSnapshot[]>`
    SELECT
      s.id,
      s."outletId",
      s."startsAt",
      s."totalCovers",
      s."onlineCap",
      s."heldCovers",
      s."bookedCovers"
    FROM "SlotInventory" s
    JOIN "Outlet" o ON o.id = s."outletId"
    WHERE o.status = 'LIVE'
      AND s."isBlocked" = false
      AND s."isStopSell" = false
      AND s."startsAt" >= timezone('UTC', now())::timestamp(3) + interval '2 days'
      AND s."startsAt" <= timezone('UTC', now())::timestamp(3) + interval '20 days'
    ORDER BY s.id ASC
    LIMIT ${hotRowCount}
  `;
  if (hotRows.length < hotRowCount) {
    throw new Error(
      `Need at least ${hotRowCount} live future SlotInventory rows, found ${hotRows.length}.`,
    );
  }
  const hotIds = hotRows.map((r) => r.id);
  const totalTxns = workers * txnsPerWorker;
  const maxCoversPerRow = Math.ceil((totalTxns * 2) / hotRowCount) + 100;

  let benchUserId = "";
  const runTag = randomUUID().slice(0, 8);
  const pgPool =
    driver === "pg" ? createPgSqlPool(baseUrl, { max: poolMax }) : null;
  const prismaWorker =
    driver === "prisma"
      ? new PrismaClient({
          datasources: { db: { url: withPoolSize(baseUrl, poolMax) } },
        })
      : null;

  const poolWaitLatencies: number[] = [];
  const txWorkLatencies: number[] = [];
  const totalLatencies: number[] = [];
  const timedPool: SqlPool | null = pgPool
    ? {
        async connect() {
          const tConn0 = performance.now();
          const client = await pgPool.connect();
          poolWaitLatencies.push(performance.now() - tConn0);
          return client;
        },
      }
    : null;

  const grantedCoversBySlot = new Map<string, number>();
  for (const id of hotIds) grantedCoversBySlot.set(id, 0);

  let retries55P03 = 0;
  let retries40P01 = 0;
  let retries40001 = 0;
  let final55P03 = 0;
  let final40P01 = 0;
  let otherErrors = 0;
  let succeededTxns = 0;
  let slotFullCount = 0;
  let firstErrorSample: string | null = null;
  let sampling = true;
  let sampler: Promise<void> | null = null;

  try {
    if (shape === "full") {
      await truncateBookingTablesSafely(observer);
      const user = await observer.user.upsert({
        where: { phone: "+919000000001" },
        update: {},
        create: { phone: "+919000000001", name: "Benchmark User" },
      });
      benchUserId = user.id;
    }

    // Reset counters and raise capacity temporarily so every worker performs a real UPDATE.
    await observer.$executeRawUnsafe(
      `UPDATE "SlotInventory"
       SET "totalCovers" = GREATEST("totalCovers", $2),
           "onlineCap" = GREATEST("onlineCap", $2),
           "heldCovers" = 0,
           "bookedCovers" = 0,
           "isBlocked" = false,
           "isStopSell" = false
       WHERE id = ANY($1::text[])`,
      hotIds,
      maxCoversPerRow,
    );

    await waitForStatsFlush(observer);
    const beforeStats = await readStats(observer);

    let lockWaitSamples = 0;
    let totalSamples = 0;
    let maxConcurrentLockWaiters = 0;
    const waitEventCounts: Record<string, number> = {};
    sampler = (async () => {
      while (sampling) {
        const waiting = await observer.$queryRaw<
          { wait_event: string | null; count: bigint }[]
        >`
          SELECT wait_event, count(*) AS count
          FROM pg_stat_activity
          WHERE datname = current_database()
            AND pid <> pg_backend_pid()
            AND wait_event_type = 'Lock'
          GROUP BY wait_event
        `;
        totalSamples += 1;
        let sampleTotal = 0;
        for (const row of waiting) {
          const cnt = Number(row.count);
          sampleTotal += cnt;
          const key = row.wait_event ?? "unknown";
          waitEventCounts[key] = (waitEventCounts[key] ?? 0) + cnt;
        }
        lockWaitSamples += sampleTotal;
        if (sampleTotal > maxConcurrentLockWaiters) {
          maxConcurrentLockWaiters = sampleTotal;
        }
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
    })();

    const start = performance.now();

    const executeFullTx = async (
      tx: SqlClient,
      target: SlotSnapshot,
      key: string,
    ) => {
      const reserved = await reserveCovers(tx, {
        slotId: target.id,
        partySize: 2,
      });
      if (!reserved) return null;
      const bookingId = `bk-${runTag}-${key}`;
      const holdId = `hl-${runTag}-${key}`;
      const eventId = `ev-${runTag}-${key}`;
      const expiresAt = new Date(reserved.dbNow.getTime() + 8 * 60_000);
      const maxExpiresAt = new Date(reserved.dbNow.getTime() + 20 * 60_000);
      const bookingCode = generateBookingCode();
      await tx.query(
        `INSERT INTO "Booking" (
           "id", "bookingCode", "userId", "outletId", "inventoryId",
           "bookingKind", "partySize", "turnMinutes", "freeCancelHours",
           "cancellationPolicySnapshot", "status", "idempotencyKey", "version", "slotTime"
         ) VALUES (
           $1, $2, $3, $4, $5,
           'INSTANT_FREE', 2, 90, 24,
           'Free cancellation up to 2 hours before.', 'HELD', $6, 1, $7
         )`,
        [
          bookingId,
          bookingCode,
          benchUserId,
          target.outletId,
          target.id,
          `bench-${runTag}-${key}`,
          reserved.startsAt,
        ],
      );
      await tx.query(
        `INSERT INTO "SlotHold" (
           "id", "bookingId", "inventoryId", "userId", "covers",
           "kind", "status", "extensionCount", "expiresAt", "maxExpiresAt"
         ) VALUES (
           $1, $2, $3, $4, 2,
           'CHECKOUT', 'ACTIVE', 0, $5, $6
         )`,
        [holdId, bookingId, target.id, benchUserId, expiresAt, maxExpiresAt],
      );
      await tx.query(
        `INSERT INTO "BookingEvent" (
           "id", "bookingId", "fromStatus", "toStatus", "eventType",
           "actorId", "actorRole", "bookingVersion", "reasonCode", "source"
         ) VALUES (
           $1, $2, NULL, 'HELD', 'TRANSITION',
           $3, 'DINER', 1, 'HOLD_CREATED', 'bench-conditional-update'
         )`,
        [eventId, bookingId, benchUserId],
      );
      return reserved;
    };

    const recordError = (err: unknown) => {
      if (!firstErrorSample) {
        firstErrorSample = String(err);
      }
      if (err instanceof LockContentionError) {
        if (err.lastSqlState === "55P03") final55P03 += 1;
        else if (err.lastSqlState === "40P01") final40P01 += 1;
        else otherErrors += 1;
        return;
      }
      const cls = classifyDbError(err);
      const code = extractSqlState(err);
      if (cls === "LOCK_TIMEOUT" || code === "55P03") final55P03 += 1;
      else if (cls === "DEADLOCK" || code === "40P01") final40P01 += 1;
      else otherErrors += 1;
    };

    await Promise.all(
      Array.from({ length: workers }, async (_, w) => {
        for (let i = 0; i < txnsPerWorker; i += 1) {
          const target = hotRows[(w + i) % hotRows.length];
          if (!target) continue;
          const key = `${w}-${i}`;
          const t0 = performance.now();
          try {
            if (driver === "pg" && timedPool) {
              const reserved = await withBookingTransaction(
                timedPool,
                async (tx) => {
                  const tw0 = performance.now();
                  try {
                    return shape === "full"
                      ? await executeFullTx(tx, target, key)
                      : await reserveCovers(tx, {
                          slotId: target.id,
                          partySize: 2,
                        });
                  } finally {
                    txWorkLatencies.push(performance.now() - tw0);
                  }
                },
                {
                  lockTimeoutMs: DEFAULT_LOCK_TIMEOUT_MS,
                  statementTimeoutMs: DEFAULT_STATEMENT_TIMEOUT_MS,
                  idleInTransactionTimeoutMs: DEFAULT_IDLE_IN_TX_TIMEOUT_MS,
                  onRetry: (info) => {
                    if (info.sqlstate === "55P03") retries55P03 += 1;
                    else if (info.sqlstate === "40P01") retries40P01 += 1;
                    else if (info.sqlstate === "40001") retries40001 += 1;
                  },
                },
              );
              totalLatencies.push(performance.now() - t0);
              if (reserved) {
                succeededTxns += 1;
                grantedCoversBySlot.set(
                  target.id,
                  (grantedCoversBySlot.get(target.id) ?? 0) + 2,
                );
              } else {
                slotFullCount += 1;
              }
            } else if (prismaWorker) {
              const reserved = await prismaWorker.$transaction(
                async (tx) => {
                  await tx.$executeRawUnsafe(
                    `SET LOCAL lock_timeout = '${DEFAULT_LOCK_TIMEOUT_MS}ms'`,
                  );
                  await tx.$executeRawUnsafe(
                    `SET LOCAL statement_timeout = '${DEFAULT_STATEMENT_TIMEOUT_MS}ms'`,
                  );
                  await tx.$executeRawUnsafe(
                    `SET LOCAL idle_in_transaction_session_timeout = '${DEFAULT_IDLE_IN_TX_TIMEOUT_MS}ms'`,
                  );
                  const txClient: SqlClient = {
                    async query<Row = Record<string, unknown>>(
                      sql: string,
                      params?: readonly unknown[],
                    ) {
                      const rows = (await tx.$queryRawUnsafe<Row[]>(
                        sql,
                        ...(params ? [...params] : []),
                      )) as Row[];
                      return {
                        rows: Array.isArray(rows) ? rows : [],
                        rowCount: Array.isArray(rows) ? rows.length : 0,
                      };
                    },
                  };
                  const tw0 = performance.now();
                  try {
                    return await reserveCovers(txClient, {
                      slotId: target.id,
                      partySize: 2,
                    });
                  } finally {
                    txWorkLatencies.push(performance.now() - tw0);
                  }
                },
                { maxWait: 2000, timeout: 5000 },
              );
              totalLatencies.push(performance.now() - t0);
              if (reserved) {
                succeededTxns += 1;
                grantedCoversBySlot.set(
                  target.id,
                  (grantedCoversBySlot.get(target.id) ?? 0) + 2,
                );
              } else {
                slotFullCount += 1;
              }
            }
          } catch (error) {
            totalLatencies.push(performance.now() - t0);
            recordError(error);
          }
        }
      }),
    );

    const elapsedMs = performance.now() - start;
    sampling = false;
    await sampler;

    if (pgPool) await pgPool.end();
    if (prismaWorker) await prismaWorker.$disconnect();

    await waitForStatsFlush(observer);
    await new Promise((resolve) => setTimeout(resolve, 600));
    const afterStats = await readStats(observer);

    // Post-run drift check before restoring counters.
    const actualRows = await observer.$queryRaw<
      { id: string; heldCovers: number; bookedCovers: number }[]
    >`
      SELECT id, "heldCovers", "bookedCovers"
      FROM "SlotInventory"
      WHERE id = ANY(${hotIds}::text[])
    `;
    let driftCount = 0;
    for (const row of actualRows) {
      const expected = grantedCoversBySlot.get(row.id) ?? 0;
      if (row.heldCovers !== expected || row.bookedCovers !== 0) {
        driftCount += 1;
      }
    }
    let holdDriftCount = 0;
    let bookingRowCount: number | null = null;
    if (shape === "full") {
      const holdSums = await observer.$queryRaw<
        { inventoryId: string; sumCovers: number }[]
      >`
        SELECT "inventoryId", COALESCE(SUM(covers), 0)::int AS "sumCovers"
        FROM "SlotHold"
        WHERE status = 'ACTIVE'
        GROUP BY "inventoryId"
      `;
      const holdMap = new Map(
        holdSums.map((h) => [h.inventoryId, h.sumCovers]),
      );
      for (const id of hotIds) {
        if ((holdMap.get(id) ?? 0) !== (grantedCoversBySlot.get(id) ?? 0)) {
          holdDriftCount += 1;
        }
      }
      const bkCnt = await observer.$queryRaw<{ count: bigint }[]>`
        SELECT count(*)::bigint AS count FROM "Booking"
      `;
      bookingRowCount = Number(bkCnt[0]?.count ?? 0n);
      if (bookingRowCount !== succeededTxns) {
        holdDriftCount += 1;
      }
    }

    totalLatencies.sort((a, b) => a - b);
    poolWaitLatencies.sort((a, b) => a - b);
    txWorkLatencies.sort((a, b) => a - b);
    const updDelta = Number(afterStats.n_tup_upd - beforeStats.n_tup_upd);
    const hotDelta = Number(
      afterStats.n_tup_hot_upd - beforeStats.n_tup_hot_upd,
    );

    const result = {
      benchmark: "conditional_update",
      database: dbName,
      shape,
      driver,
      viaPgBouncer,
      poolMax,
      reloptions: afterStats.reloptions,
      workers,
      txnsPerWorker,
      hotRowCount,
      totalTxns,
      succeededTxns,
      slotFullCount,
      elapsedMs: Number(elapsedMs.toFixed(1)),
      throughputTxnPerSec: Number(
        (succeededTxns / (elapsedMs / 1000)).toFixed(1),
      ),
      latencyMs: {
        p50: Number(percentile(totalLatencies, 50).toFixed(2)),
        p95: Number(percentile(totalLatencies, 95).toFixed(2)),
        p99: Number(percentile(totalLatencies, 99).toFixed(2)),
        max: Number(
          (totalLatencies[totalLatencies.length - 1] ?? 0).toFixed(2),
        ),
      },
      poolWaitMs:
        poolWaitLatencies.length > 0
          ? {
              p50: Number(percentile(poolWaitLatencies, 50).toFixed(2)),
              p95: Number(percentile(poolWaitLatencies, 95).toFixed(2)),
              max: Number(
                (poolWaitLatencies[poolWaitLatencies.length - 1] ?? 0).toFixed(
                  2,
                ),
              ),
            }
          : null,
      txWorkMs: {
        p50: Number(percentile(txWorkLatencies, 50).toFixed(2)),
        p95: Number(percentile(txWorkLatencies, 95).toFixed(2)),
        max: Number(
          (txWorkLatencies[txWorkLatencies.length - 1] ?? 0).toFixed(2),
        ),
      },
      lockWaits: {
        samplerIntervals: totalSamples,
        avgConcurrentLockWaiters:
          totalSamples > 0
            ? Number((lockWaitSamples / totalSamples).toFixed(1))
            : 0,
        maxConcurrentLockWaiters,
        byWaitEvent: waitEventCounts,
      },
      retries: {
        "55P03": retries55P03,
        "40P01": retries40P01,
        "40001": retries40001,
      },
      errors: {
        final55P03,
        final40P01,
        otherErrors,
        firstErrorSample,
      },
      drift: {
        slotCounterDriftRows: driftCount,
        holdDriftRows: holdDriftCount,
        bookingRowCount,
      },
      nTupUpdDelta: updDelta,
      nTupHotUpdDelta: hotDelta,
      hotPercent:
        updDelta > 0 ? Number(((hotDelta / updDelta) * 100).toFixed(1)) : 0,
    };
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  } finally {
    sampling = false;
    if (sampler) await sampler.catch(() => undefined);
    // Restore original target row capacity and zero out counters.
    for (const row of hotRows) {
      await observer.$executeRaw`
        UPDATE "SlotInventory"
        SET "totalCovers" = ${row.totalCovers},
            "onlineCap" = ${row.onlineCap},
            "heldCovers" = 0,
            "bookedCovers" = 0
        WHERE id = ${row.id}
      `;
    }
    if (shape === "full") {
      await truncateBookingTablesSafely(observer);
    }
    if (pgPool) await pgPool.end().catch(() => undefined);
    if (prismaWorker) await prismaWorker.$disconnect().catch(() => undefined);
    await observer.$disconnect();
  }
}

async function main() {
  const mode = process.argv[2] ?? "hot";
  const baseUrl =
    process.env.DATABASE_URL ??
    "postgresql://tablr:tablr@localhost:5432/tablr_scale?schema=public";
  if (mode === "hot") {
    await runHotBenchmark(baseUrl);
  } else if (mode === "contention") {
    await runContentionBenchmark(baseUrl);
  } else if (mode === "conditional-update") {
    await runConditionalUpdateBenchmark(baseUrl);
  } else {
    throw new Error(
      `Unknown benchmark mode "${mode}". Use "hot", "contention", or "conditional-update".`,
    );
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  main().catch((error: unknown) => {
    console.error(error);
    process.exit(1);
  });
}
