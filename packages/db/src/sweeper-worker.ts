import { pathToFileURL } from "node:url";
import { env } from "@tablr/config";
import { sweepExpiredHolds } from "../../booking-engine/src/index.js";
import { createPgSqlPool } from "./pg-adapter.js";

type SweeperCounters = {
  sweepsRun: number;
  slotsProcessed: number;
  reclaimedHolds: number;
  reclaimedCovers: number;
  errors: number;
};

function logJson(
  level: "info" | "warn" | "error",
  event: string,
  fields: Record<string, string | number | boolean | null>,
): void {
  const line = JSON.stringify({
    timestamp: new Date().toISOString(),
    level,
    service: "hold-sweeper",
    event,
    ...fields,
  });
  if (level === "error") console.error(line);
  else if (level === "warn") console.warn(line);
  else process.stdout.write(`${line}\n`);
}

export async function runSweeperWorker(
  options: {
    databaseUrl?: string;
    intervalMs?: number;
    batchLimit?: number;
  } = {},
): Promise<void> {
  const databaseUrl = options.databaseUrl ?? env.DATABASE_URL;
  const intervalMs = options.intervalMs ?? env.HOLD_SWEEPER_INTERVAL_MS;
  const batchLimit = options.batchLimit ?? 100;
  const pool = createPgSqlPool(databaseUrl, { max: 2 });
  const counters: SweeperCounters = {
    sweepsRun: 0,
    slotsProcessed: 0,
    reclaimedHolds: 0,
    reclaimedCovers: 0,
    errors: 0,
  };

  let stopping = false;
  let timer: NodeJS.Timeout | null = null;
  let inFlight: Promise<void> | null = null;

  const stop = (signal: string) => {
    if (stopping) return;
    stopping = true;
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
    logJson("info", "sweeper_stopping", { signal, ...counters });
  };

  const onSigint = () => stop("SIGINT");
  const onSigterm = () => stop("SIGTERM");
  process.once("SIGINT", onSigint);
  process.once("SIGTERM", onSigterm);

  logJson("info", "sweeper_started", { intervalMs, batchLimit });

  const tick = async () => {
    if (stopping) return;
    try {
      const summary = await sweepExpiredHolds(pool, { limit: batchLimit });
      counters.sweepsRun += 1;
      counters.slotsProcessed += summary.slotsProcessed;
      counters.reclaimedHolds += summary.reclaimedHolds;
      counters.reclaimedCovers += summary.reclaimedCovers;
      logJson("info", "sweep_completed", {
        slotsProcessed: summary.slotsProcessed,
        reclaimedHolds: summary.reclaimedHolds,
        reclaimedCovers: summary.reclaimedCovers,
        reclaimedCheckout: summary.reclaimedByKind.CHECKOUT,
        reclaimedPayment: summary.reclaimedByKind.PAYMENT,
        reclaimedPartnerApproval: summary.reclaimedByKind.PARTNER_APPROVAL,
        durationMs: summary.durationMs,
        totalSweepsRun: counters.sweepsRun,
        totalReclaimedHolds: counters.reclaimedHolds,
      });
    } catch (error) {
      counters.errors += 1;
      logJson("error", "sweep_failed", {
        errorName: error instanceof Error ? error.name : "UnknownError",
        totalErrors: counters.errors,
      });
    }
  };

  try {
    while (!stopping) {
      inFlight = tick();
      await inFlight;
      inFlight = null;
      if (stopping) break;
      await new Promise<void>((resolve) => {
        timer = setTimeout(() => {
          timer = null;
          resolve();
        }, intervalMs);
      });
    }
    if (inFlight) {
      await inFlight;
    }
  } finally {
    process.off("SIGINT", onSigint);
    process.off("SIGTERM", onSigterm);
    await pool.end();
    logJson("info", "sweeper_stopped", { ...counters });
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  runSweeperWorker().catch((error: unknown) => {
    logJson("error", "sweeper_fatal", {
      errorName: error instanceof Error ? error.name : "UnknownError",
    });
    process.exit(1);
  });
}
