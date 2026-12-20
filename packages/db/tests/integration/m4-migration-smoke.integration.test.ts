import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { cp, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import { PrismaClient } from "@prisma/client";

const dbDir = fileURLToPath(new URL("../..", import.meta.url));
const migrationsDir = path.join(dbDir, "prisma", "migrations");
const baseDbUrl = process.env.DATABASE_URL;
if (!baseDbUrl) {
  throw new Error("DATABASE_URL is required for m4-migration-smoke test.");
}

const smokeDbName = `tablr_m4_smoke_${randomUUID().replaceAll("-", "").slice(0, 12)}`;
const parsed = new URL(baseDbUrl);
const adminUrl = new URL(baseDbUrl);
adminUrl.pathname = "/postgres";
const smokeUrl = new URL(baseDbUrl);
smokeUrl.pathname = `/${smokeDbName}`;

const adminClient = new PrismaClient({
  datasources: { db: { url: adminUrl.toString() } },
});
let tempDir: string | null = null;
let smokeClient: PrismaClient | null = null;

function runPrismaDeploy(configPath: string, dbUrl: string) {
  const result = spawnSync(
    "pnpm",
    ["exec", "prisma", "migrate", "deploy", "--config", `"${configPath}"`],
    {
      cwd: dbDir,
      shell: true,
      encoding: "utf8",
      env: { ...process.env, DATABASE_URL: dbUrl },
    },
  );
  if (result.status !== 0) {
    throw new Error(
      `prisma migrate deploy failed (${result.status}):\n${result.stdout}\n${result.stderr}`,
    );
  }
}

afterAll(async () => {
  if (smokeClient) await smokeClient.$disconnect();
  await adminClient.$executeRawUnsafe(
    `DROP DATABASE IF EXISTS "${smokeDbName}" WITH (FORCE)`,
  );
  await adminClient.$disconnect();
  if (tempDir) await rm(tempDir, { recursive: true, force: true });
});

describe("M4.1 migration smoke test on active HELD and PAYMENT_PENDING rows", () => {
  it("applies M4.1 migrations over pre-existing active rows without data loss", async () => {
    expect(parsed.protocol).toMatch(/^postgres/);
    await adminClient.$executeRawUnsafe(`CREATE DATABASE "${smokeDbName}"`);

    // Copy pre-M4.1 migrations (strictly < 20261221020000) into an isolated temp dir.
    tempDir = await mkdtemp(path.join(os.tmpdir(), "tablr-m4-smoke-"));
    const tempPrismaDir = path.join(tempDir, "prisma");
    const tempMigrationsDir = path.join(tempPrismaDir, "migrations");
    await cp(
      path.join(dbDir, "prisma", "schema.prisma"),
      path.join(tempPrismaDir, "schema.prisma"),
    );
    await cp(
      path.join(migrationsDir, "migration_lock.toml"),
      path.join(tempMigrationsDir, "migration_lock.toml"),
    );
    const entries = await readdir(migrationsDir, { withFileTypes: true });
    const preM4Migrations = entries
      .filter((entry) => entry.isDirectory() && entry.name < "20261221020000")
      .map((entry) => entry.name)
      .sort();
    expect(preM4Migrations.length).toBe(11);
    for (const dirName of preM4Migrations) {
      await cp(
        path.join(migrationsDir, dirName),
        path.join(tempMigrationsDir, dirName),
        { recursive: true },
      );
    }

    // 1. Deploy pre-M4.1 schema (11 migrations) using an isolated prisma.config.ts.
    const tempConfigPath = path.join(tempDir, "prisma.config.mjs");
    await writeFile(
      tempConfigPath,
      [
        `export default {`,
        `  schema: ${JSON.stringify(path.join(tempPrismaDir, "schema.prisma"))},`,
        `  migrations: { path: ${JSON.stringify(tempMigrationsDir)} },`,
        `};`,
      ].join("\n"),
      "utf8",
    );
    runPrismaDeploy(tempConfigPath, smokeUrl.toString());

    smokeClient = new PrismaClient({
      datasources: { db: { url: smokeUrl.toString() } },
    });

    // 2. Seed pre-M4.1 active HELD and PAYMENT_PENDING bookings + event + payment + refund + old IdempotencyKey.
    const slotTime = new Date("2027-04-01T13:30:00.000Z");
    const policy = "Pre-M4 deposit cancellation policy text.";
    await smokeClient.$executeRaw`
      INSERT INTO "City" ("id", "name", "slug", "state") VALUES ('c1', 'Nagpur', 'nagpur', 'Maharashtra');
    `;
    await smokeClient.$executeRaw`
      INSERT INTO "Restaurant" ("id", "name", "slug", "description") VALUES ('r1', 'Smoke Rest', 'smoke-rest', 'Smoke fixture');
    `;
    await smokeClient.$executeRaw`
      INSERT INTO "Outlet" ("id", "restaurantId", "cityId", "name", "slug", "address", "locality", "latitude", "longitude", "fssaiNumber", "priceForTwoPaise", "cancellationPolicy")
      VALUES ('o1', 'r1', 'c1', 'Smoke Outlet', 'smoke-outlet', '1 Road', 'Center', 21.14, 79.08, '11520260000001', 150000, ${policy});
    `;
    await smokeClient.$executeRaw`
      INSERT INTO "User" ("id", "phone", "updatedAt") VALUES ('u1', '+919999000001', ${slotTime});
    `;
    await smokeClient.$executeRaw`
      INSERT INTO "SlotInventory" ("id", "outletId", "startsAt", "totalCovers", "heldCovers", "bookedCovers", "onlineCap")
      VALUES ('s1', 'o1', ${slotTime}, 20, 6, 0, 14);
    `;
    await smokeClient.$executeRaw`
      INSERT INTO "Booking" ("id", "userId", "outletId", "inventoryId", "partySize", "status", "idempotencyKey", "version", "slotTime")
      VALUES
        ('b-held', 'u1', 'o1', 's1', 2, 'HELD', 'idem-held', 1, ${slotTime}),
        ('b-pay', 'u1', 'o1', 's1', 4, 'PAYMENT_PENDING', 'idem-pay', 2, ${slotTime});
    `;
    await smokeClient.$executeRaw`
      INSERT INTO "BookingEvent" ("id", "bookingId", "fromStatus", "toStatus", "actorId", "reasonCode", "source")
      VALUES
        ('ev-1', 'b-held', NULL, 'HELD', 'u1', 'HOLD_CREATED', 'pre-m4'),
        ('ev-2', 'b-pay', 'HELD', 'PAYMENT_PENDING', 'u1', 'PAYMENT_INITIATED', 'pre-m4');
    `;
    await smokeClient.$executeRaw`
      INSERT INTO "Payment" ("id", "bookingId", "amountPaise", "status", "idempotencyKey")
      VALUES ('p-1', 'b-pay', 100000, 'PENDING', 'pay-idem-1');
    `;
    await smokeClient.$executeRaw`
      INSERT INTO "Refund" ("id", "paymentId", "amountPaise", "reasonCode", "status")
      VALUES ('ref-1', 'p-1', 10000, 'PRE_M4_TEST', 'PENDING');
    `;
    await smokeClient.$executeRaw`
      INSERT INTO "IdempotencyKey" ("key", "userId", "requestHash", "expiresAt")
      VALUES ('old-global-key', 'u1', 'hash-old', ${new Date("2027-04-02T00:00:00.000Z")});
    `;

    // 3. Apply M4.1 migrations (12 & 13) over the live populated database.
    runPrismaDeploy(path.join(dbDir, "prisma.config.ts"), smokeUrl.toString());

    // 4. Verify nothing lost, backfills applied, composite PK migrated, SlotHold usable, FKs RESTRICT.
    const bookings = await smokeClient.booking.findMany({
      orderBy: { id: "asc" },
      select: {
        id: true,
        bookingCode: true,
        status: true,
        partySize: true,
        version: true,
        cancellationPolicySnapshot: true,
      },
    });
    expect(
      bookings.map((row) => ({
        id: row.id,
        status: row.status,
        partySize: row.partySize,
        version: row.version,
        cancellationPolicySnapshot: row.cancellationPolicySnapshot,
      })),
    ).toEqual([
      {
        id: "b-held",
        status: "HELD",
        partySize: 2,
        version: 1,
        cancellationPolicySnapshot: policy,
      },
      {
        id: "b-pay",
        status: "PAYMENT_PENDING",
        partySize: 4,
        version: 2,
        cancellationPolicySnapshot: policy,
      },
    ]);
    for (const row of bookings) {
      expect(row.bookingCode).toMatch(/^[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{8}$/);
    }
    const droppedCols = await smokeClient.$queryRaw<{ column_name: string }[]>`
      SELECT column_name
      FROM information_schema.columns
      WHERE table_schema = 'public'
        AND table_name = 'Booking'
        AND column_name IN ('holdExpiresAt', 'partnerDeadlineAt')
    `;
    expect(droppedCols).toEqual([]);

    const refunded = await smokeClient.refund.findUniqueOrThrow({
      where: { id: "ref-1" },
      select: { bookingId: true, amountPaise: true },
    });
    expect(refunded).toEqual({ bookingId: "b-pay", amountPaise: 10000 });

    const migratedKey = await smokeClient.idempotencyKey.findUniqueOrThrow({
      where: {
        userId_endpoint_key: {
          userId: "u1",
          endpoint: "legacy",
          key: "old-global-key",
        },
      },
    });
    expect(migratedKey.status).toBe("COMPLETED");

    // SlotHold can be attached cleanly to pre-existing HELD and PAYMENT_PENDING rows.
    const expiresAt = new Date("2027-04-01T13:38:00.000Z");
    const maxExpiresAt = new Date("2027-04-01T13:50:00.000Z");
    await smokeClient.slotHold.createMany({
      data: [
        {
          bookingId: "b-held",
          inventoryId: "s1",
          userId: "u1",
          covers: 2,
          kind: "CHECKOUT",
          status: "ACTIVE",
          expiresAt,
          maxExpiresAt,
        },
        {
          bookingId: "b-pay",
          inventoryId: "s1",
          userId: "u1",
          covers: 4,
          kind: "PAYMENT",
          status: "ACTIVE",
          expiresAt,
          maxExpiresAt,
        },
      ],
    });
    expect(await smokeClient.slotHold.count()).toBe(2);

    // Pre-existing BookingEvent and Payment remain delete-restricted.
    await expect(
      smokeClient.booking.delete({ where: { id: "b-held" } }),
    ).rejects.toThrow();
    await expect(
      smokeClient.booking.delete({ where: { id: "b-pay" } }),
    ).rejects.toThrow();

    // PARTIALLY_REFUNDED enum value is available immediately.
    const enumRows = await smokeClient.$queryRaw<{ enumlabel: string }[]>`
      SELECT e.enumlabel
      FROM pg_enum e
      JOIN pg_type t ON t.oid = e.enumtypid
      WHERE t.typname = 'PaymentStatus'
      ORDER BY e.enumsortorder
    `;
    expect(enumRows.map((r) => r.enumlabel)).toContain("PARTIALLY_REFUNDED");
  }, 60_000);
});
