import { glob, readFile } from "node:fs/promises";

const manifests = [
  "package.json",
  ...(await Array.fromAsync(glob("{apps,packages}/*/package.json"))),
];
const placeholder = /^(?:echo\b|:|true\b|exit\s+0\b|node\s+-e\s+["']\s*["'])/i;
const failures = [];
for (const file of manifests) {
  const json = JSON.parse(await readFile(file, "utf8"));
  for (const [name, command] of Object.entries(json.scripts ?? {})) {
    if (placeholder.test(command.trim()))
      failures.push(`${file} script ${name}: ${command}`);
  }
}
if (failures.length) {
  process.stderr.write(
    `Placeholder package scripts found:\n${failures.join("\n")}\n`,
  );
  process.exitCode = 1;
} else
  process.stdout.write(
    `Checked ${manifests.length} package manifests: no placeholder scripts found.\n`,
  );
