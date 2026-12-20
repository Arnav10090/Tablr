import { spawnSync } from "node:child_process";
import { readFile } from "node:fs/promises";

function run(command, env = process.env) {
  process.stdout.write(`\n$ ${command}\n`);
  const result = spawnSync(command, { shell: true, stdio: "inherit", env });
  if (result.status !== 0) process.exit(result.status ?? 1);
}

run("docker compose up -d postgres redis");
run("docker compose --profile pooler up -d pgbouncer");
let postgresReady = false;
for (let attempt = 0; attempt < 30; attempt += 1) {
  const health = spawnSync(
    "docker compose exec -T postgres pg_isready -U tablr -d tablr",
    { shell: true, stdio: "ignore" },
  );
  if (health.status === 0) {
    postgresReady = true;
    break;
  }
  await new Promise((resolve) => setTimeout(resolve, 1000));
}
if (!postgresReady) {
  throw new Error("PostgreSQL did not become ready within 30 seconds.");
}
let pgbouncerReady = false;
for (let attempt = 0; attempt < 20; attempt += 1) {
  const health = spawnSync(
    "docker compose exec -T postgres pg_isready -h pgbouncer -p 6432 -U tablr",
    { shell: true, stdio: "ignore" },
  );
  if (health.status === 0) {
    pgbouncerReady = true;
    break;
  }
  await new Promise((resolve) => setTimeout(resolve, 1000));
}
if (!pgbouncerReady) {
  throw new Error("PgBouncer did not become ready within 20 seconds.");
}
run(
  "docker compose exec -T postgres dropdb -U tablr --if-exists tablr_ci_local",
);
run("docker compose exec -T postgres createdb -U tablr tablr_ci_local");
const env = {
  ...process.env,
  DATABASE_URL:
    "postgresql://tablr:tablr@localhost:5432/tablr_ci_local?schema=public",
  PGBOUNCER_DATABASE_URL:
    "postgresql://tablr:tablr@localhost:6432/tablr_ci_local?schema=public",
  REDIS_URL: "redis://localhost:6379",
  NEXT_PUBLIC_APP_URL: "http://localhost:3000",
  FEATURE_FLAGS: "",
  INVENTORY_WINDOW_DAYS: "30",
};
const commands = JSON.parse(
  await readFile(new URL("./ci-commands.json", import.meta.url), "utf8"),
);
for (const command of commands) run(command, env);
