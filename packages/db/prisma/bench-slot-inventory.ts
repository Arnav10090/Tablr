import { PrismaClient } from "@prisma/client";
import { pathToFileURL } from "node:url";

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

async function main() {
  const mode = process.argv[2] ?? "hot";
  const baseUrl =
    process.env.DATABASE_URL ??
    "postgresql://tablr:tablr@localhost:5432/tablr_scale?schema=public";
  if (mode === "hot") {
    await runHotBenchmark(baseUrl);
  } else if (mode === "contention") {
    await runContentionBenchmark(baseUrl);
  } else {
    throw new Error(
      `Unknown benchmark mode "${mode}". Use "hot" or "contention".`,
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
