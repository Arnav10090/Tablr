import { spawnSync } from "node:child_process";

const args =
  process.platform === "linux"
    ? ["install", "--with-deps", "chromium"]
    : ["install", "chromium"];
const result = spawnSync("pnpm", ["exec", "playwright", ...args], {
  stdio: "inherit",
  shell: process.platform === "win32",
});
if (result.status !== 0) process.exit(result.status ?? 1);
