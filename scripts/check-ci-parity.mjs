import { readFile } from "node:fs/promises";

const expected = JSON.parse(
  await readFile(new URL("./ci-commands.json", import.meta.url), "utf8"),
);
const workflow = await readFile(
  new URL("../.github/workflows/ci.yml", import.meta.url),
  "utf8",
);
const actual = [...workflow.matchAll(/^\s*- run: (.+)$/gm)].map((match) =>
  match[1].trim(),
);
if (JSON.stringify(actual) !== JSON.stringify(expected)) {
  process.stderr.write(
    `CI workflow commands do not match ci:local steps.\nExpected: ${JSON.stringify(expected)}\nActual: ${JSON.stringify(actual)}\n`,
  );
  process.exit(1);
}
process.stdout.write(
  `CI parity passed: ${actual.length} workflow commands match ci:local order.\n`,
);
