import { PrismaClient } from "@prisma/client";
import { pathToFileURL } from "node:url";

export type PruneSlotInventoryOptions = {
  retentionDays?: number;
  batchSize?: number;
  now?: Date;
  dryRun?: boolean;
};

export type PruneSlotInventoryResult = {
  retentionDays: number;
  cutoffIso: string;
  affectedCount: number;
  batches: number;
  dryRun: boolean;
};

/**
 * Safely delete historical SlotInventory rows older than `retentionDays` that
 * have no booking, hold, or booking-event references. Deletes in bounded batches
 * so retention jobs avoid long-running table locks.
 */
export async function pruneExpiredSlotInventory(
  db: PrismaClient,
  options: PruneSlotInventoryOptions = {},
): Promise<PruneSlotInventoryResult> {
  const retentionDays = options.retentionDays ?? 30;
  const batchSize = options.batchSize ?? 5000;
  const dryRun = options.dryRun ?? false;
  const now = options.now ?? new Date();

  if (
    !Number.isInteger(retentionDays) ||
    retentionDays < 1 ||
    retentionDays > 3650
  ) {
    throw new RangeError(
      "SlotInventory retentionDays must be an integer between 1 and 3650.",
    );
  }
  if (!Number.isInteger(batchSize) || batchSize < 1 || batchSize > 50_000) {
    throw new RangeError(
      "SlotInventory batchSize must be an integer between 1 and 50000.",
    );
  }

  const cutoff = new Date(now.getTime() - retentionDays * 86_400_000);

  if (dryRun) {
    const rows = await db.$queryRaw<{ count: bigint }[]>`
      SELECT count(*)::bigint AS count
      FROM "SlotInventory" s
      WHERE s."startsAt" < ${cutoff}
        AND s."heldCovers" = 0
        AND s."bookedCovers" = 0
        AND NOT EXISTS (
          SELECT 1 FROM "Booking" b WHERE b."inventoryId" = s.id
        )
        AND NOT EXISTS (
          SELECT 1 FROM "SlotHold" sh WHERE sh."inventoryId" = s.id
        )
        AND NOT EXISTS (
          SELECT 1
          FROM "BookingEvent" be
          JOIN "Booking" b2 ON b2.id = be."bookingId"
          WHERE b2."inventoryId" = s.id
        )
    `;
    return {
      retentionDays,
      cutoffIso: cutoff.toISOString(),
      affectedCount: Number(rows[0]?.count ?? 0n),
      batches: 0,
      dryRun: true,
    };
  }

  let totalDeleted = 0;
  let batches = 0;
  for (;;) {
    const deleted = await db.$executeRaw`
      WITH candidates AS (
        SELECT s.id
        FROM "SlotInventory" s
        WHERE s."startsAt" < ${cutoff}
          AND s."heldCovers" = 0
          AND s."bookedCovers" = 0
          AND NOT EXISTS (
            SELECT 1 FROM "Booking" b WHERE b."inventoryId" = s.id
          )
          AND NOT EXISTS (
            SELECT 1 FROM "SlotHold" sh WHERE sh."inventoryId" = s.id
          )
          AND NOT EXISTS (
            SELECT 1
            FROM "BookingEvent" be
            JOIN "Booking" b2 ON b2.id = be."bookingId"
            WHERE b2."inventoryId" = s.id
          )
        ORDER BY s."startsAt" ASC
        LIMIT ${batchSize}
      )
      DELETE FROM "SlotInventory" target
      USING candidates
      WHERE target.id = candidates.id
    `;
    totalDeleted += deleted;
    if (deleted === 0) break;
    batches += 1;
    if (deleted < batchSize) break;
  }

  return {
    retentionDays,
    cutoffIso: cutoff.toISOString(),
    affectedCount: totalDeleted,
    batches,
    dryRun: false,
  };
}

async function main() {
  const retentionDays = Number(process.env.INVENTORY_RETENTION_DAYS ?? 30);
  const batchSize = Number(process.env.INVENTORY_RETENTION_BATCH_SIZE ?? 5000);
  const dryRun =
    process.env.INVENTORY_RETENTION_DRY_RUN === "true" ||
    process.env.INVENTORY_RETENTION_DRY_RUN === "1";

  const prisma = new PrismaClient();
  try {
    const result = await pruneExpiredSlotInventory(prisma, {
      retentionDays,
      batchSize,
      dryRun,
    });
    process.stdout.write(
      `${JSON.stringify({ event: "slot_inventory_retention", ...result })}\n`,
    );
  } finally {
    await prisma.$disconnect();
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
