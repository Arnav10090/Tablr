import { spawnSync } from "node:child_process";

const pattern =
  /(-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----|AKIA[0-9A-Z]{16}|(?:api[_-]?key|secret|password|token)\s*[:=]\s*["'][A-Za-z0-9_\-/+=]{20,}["'])/i;
const tracked = spawnSync("git", ["ls-files", "-z"], { encoding: "utf8" });
if (tracked.status !== 0)
  throw new Error("Secret scan requires a Git repository.");
const files = tracked.stdout
  .split("\0")
  .filter(Boolean)
  .filter((file) => file !== ".env.example");
const leaks = [];
for (const file of files) {
  const content = spawnSync("git", ["show", `HEAD:${file}`], {
    encoding: "utf8",
  });
  if (content.status === 0 && pattern.test(content.stdout))
    leaks.push(`${file} (HEAD)`);
}
const history = spawnSync("git", ["log", "--all", "-p", "--no-ext-diff"], {
  encoding: "utf8",
  maxBuffer: 100 * 1024 * 1024,
});
if (history.status !== 0) throw new Error("Unable to scan full Git history.");
if (pattern.test(history.stdout)) leaks.push("Git history");
if (leaks.length) {
  process.stderr.write(`Potential secrets found: ${leaks.join(", ")}\n`);
  process.exit(1);
}
process.stdout.write(
  `Secret scan passed: ${files.length} tracked files and full Git history checked.\n`,
);
