import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const rootDir = fileURLToPath(new URL("..", import.meta.url));
const dbDir = path.join(rootDir, "packages", "db");
const requireFromDb = createRequire(path.join(dbDir, "package.json"));
const { PrismaClient } = requireFromDb("@prisma/client");

const baseUrl = process.env.DATABASE_URL;
if (!baseUrl) {
  process.stderr.write(
    "DATABASE_URL is required for check:schema-drift (needs CREATEDB privilege for shadow database).\n",
  );
  process.exit(1);
}

const shadowDbName = `tablr_shadow_${randomUUID().replaceAll("-", "").slice(0, 12)}`;
const adminUrl = new URL(baseUrl);
adminUrl.pathname = "/postgres";
const shadowUrl = new URL(baseUrl);
shadowUrl.pathname = `/${shadowDbName}`;

const admin = new PrismaClient({
  datasources: { db: { url: adminUrl.toString() } },
});

const prismaBin = path.join(
  dbDir,
  "node_modules",
  ".bin",
  process.platform === "win32" ? "prisma.cmd" : "prisma",
);

let exitCode = 0;
try {
  await admin.$executeRawUnsafe(`CREATE DATABASE "${shadowDbName}"`);
  const diff = spawnSync(
    prismaBin,
    [
      "migrate",
      "diff",
      "--from-migrations",
      "prisma/migrations",
      "--to-schema-datamodel",
      "prisma/schema.prisma",
      "--shadow-database-url",
      shadowUrl.toString(),
      "--exit-code",
    ],
    {
      cwd: dbDir,
      shell: process.platform === "win32",
      stdio: "inherit",
      env: process.env,
    },
  );
  if (diff.error) {
    throw diff.error;
  }
  exitCode = diff.status ?? 1;
  if (exitCode === 2) {
    process.stderr.write(
      "Schema drift detected: Prisma schema and migrations disagree (prisma migrate diff exited 2).\n",
    );
  } else if (exitCode === 0) {
    process.stdout.write(
      "Schema drift check passed: migrations and prisma/schema.prisma agree.\n",
    );
  }
} finally {
  await admin
    .$executeRawUnsafe(`DROP DATABASE IF EXISTS "${shadowDbName}" WITH (FORCE)`)
    .catch((err) => {
      process.stderr.write(
        `Warning: failed to drop shadow database ${shadowDbName}: ${String(err)}\n`,
      );
    });
  await admin.$disconnect();
}

process.exit(exitCode);
