import { spawnSync } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const rootDir = fileURLToPath(new URL("..", import.meta.url));
const outputPath = path.join(rootDir, "docs", "TEST_MATRIX.md");

const resultsDir = await mkdtemp(path.join(os.tmpdir(), "tablr-test-matrix-"));

function toPosixRelative(filePath) {
  return path.relative(rootDir, filePath).split(path.sep).join("/");
}

function runSuite(command, env = process.env) {
  process.stdout.write(`\n$ ${command}\n`);
  const res = spawnSync(command, {
    cwd: rootDir,
    shell: true,
    stdio: "inherit",
    env,
  });
  return res.status ?? 1;
}

function normalizeVitestStatus(status) {
  if (status === "passed") return "PASS";
  if (status === "failed") return "FAIL";
  if (status === "pending" || status === "skipped" || status === "todo") {
    return "SKIP";
  }
  return String(status).toUpperCase();
}

function normalizePlaywrightStatus(status) {
  if (status === "expected" || status === "passed") return "PASS";
  if (status === "skipped") return "SKIP";
  if (status === "flaky") return "FLAKY";
  return "FAIL";
}

function collectVitestRows(report, suiteLabel) {
  const rows = [];
  for (const fileResult of report.testResults ?? []) {
    const file = toPosixRelative(fileResult.name);
    const assertions = fileResult.assertionResults ?? [];
    if (assertions.length === 0 && fileResult.status === "failed") {
      rows.push({
        suite: suiteLabel,
        file,
        name: "(suite load error)",
        status: "FAIL",
        durationMs: 0,
      });
      continue;
    }
    for (const assertion of assertions) {
      rows.push({
        suite: suiteLabel,
        file,
        name: assertion.fullName || assertion.title,
        status: normalizeVitestStatus(assertion.status),
        durationMs: Math.round(assertion.duration ?? 0),
      });
    }
  }
  return rows;
}

function collectPlaywrightSuite(suite, parentTitles, rows) {
  const titles = suite.title ? [...parentTitles, suite.title] : parentTitles;
  for (const spec of suite.specs ?? []) {
    const file = spec.file
      ? toPosixRelative(
          path.isAbsolute(spec.file)
            ? spec.file
            : path.join(rootDir, "apps", "web", "e2e", spec.file),
        )
      : toPosixRelative(path.join(rootDir, suite.file ?? "unknown"));
    const testEntry = spec.tests?.[0];
    const resultEntry = testEntry?.results?.[testEntry.results.length - 1];
    const status = normalizePlaywrightStatus(
      testEntry?.status ??
        resultEntry?.status ??
        (spec.ok ? "passed" : "failed"),
    );
    const fullName = [...titles.slice(1), spec.title]
      .filter(Boolean)
      .join(" › ");
    rows.push({
      suite: "e2e",
      file,
      name: fullName || spec.title,
      status,
      durationMs: Math.round(resultEntry?.duration ?? 0),
    });
  }
  for (const child of suite.suites ?? []) {
    collectPlaywrightSuite(child, titles, rows);
  }
}

const unitJsonPath = path.join(resultsDir, "unit.json");
const integrationJsonPath = path.join(resultsDir, "integration.json");
const e2eJsonPath = path.join(resultsDir, "e2e.json");

let anyFailed = false;
try {
  const unitStatus = runSuite(
    `pnpm exec vitest run --reporter=json --outputFile=${unitJsonPath}`,
  );
  if (unitStatus !== 0) anyFailed = true;

  const intStatus = runSuite(
    `pnpm exec vitest run --config vitest.integration.config.ts --reporter=json --outputFile=${integrationJsonPath}`,
  );
  if (intStatus !== 0) anyFailed = true;

  const e2eStatus = runSuite(`pnpm exec playwright test --reporter=json`, {
    ...process.env,
    PLAYWRIGHT_JSON_OUTPUT_NAME: e2eJsonPath,
  });
  if (e2eStatus !== 0) anyFailed = true;

  const rows = [];

  const unitReport = JSON.parse(await readFile(unitJsonPath, "utf8"));
  rows.push(...collectVitestRows(unitReport, "unit"));

  const intReport = JSON.parse(await readFile(integrationJsonPath, "utf8"));
  rows.push(...collectVitestRows(intReport, "integration"));

  const e2eRaw = await readFile(e2eJsonPath, "utf8");
  const e2eReport = JSON.parse(e2eRaw);
  for (const suite of e2eReport.suites ?? []) {
    collectPlaywrightSuite(suite, [], rows);
  }

  rows.sort((a, b) => {
    if (a.suite !== b.suite) return a.suite.localeCompare(b.suite);
    if (a.file !== b.file) return a.file.localeCompare(b.file);
    return a.name.localeCompare(b.name);
  });

  for (const row of rows) {
    row.scope = row.name.includes("PgBouncer")
      ? "local-only (PgBouncer)"
      : "all";
  }

  const total = rows.length;
  const passed = rows.filter((r) => r.status === "PASS").length;
  const failed = rows.filter((r) => r.status === "FAIL").length;
  const skipped = rows.filter((r) => r.status === "SKIP").length;
  const flaky = rows.filter((r) => r.status === "FLAKY").length;

  const countsBySuite = {};
  for (const row of rows) {
    countsBySuite[row.suite] = countsBySuite[row.suite] ?? {
      total: 0,
      pass: 0,
      fail: 0,
      skip: 0,
    };
    countsBySuite[row.suite].total += 1;
    if (row.status === "PASS") countsBySuite[row.suite].pass += 1;
    else if (row.status === "FAIL") countsBySuite[row.suite].fail += 1;
    else if (row.status === "SKIP") countsBySuite[row.suite].skip += 1;
  }

  function escapeCell(value) {
    return String(value).replaceAll("|", "\\|").replaceAll("\n", " ");
  }

  const lastCoverRow = rows.find(
    (r) =>
      r.suite === "integration" &&
      r.name.includes("last_cover_race:") &&
      r.name.includes("50 iterations"),
  );
  const localOnlyRows = rows.filter((r) => r.scope !== "all");

  const timestamp = new Date().toISOString();
  const lines = [
    "# Test Matrix",
    "",
    "> **Generated file — do not hand-edit.** Regenerate with `pnpm test:matrix`.",
    "",
    `Last generated: \`${timestamp}\``,
    "",
    "## Summary",
    "",
    "| Suite | Total | Pass | Fail | Skip |",
    "| --- | ---: | ---: | ---: | ---: |",
    ...Object.entries(countsBySuite).map(
      ([suite, c]) =>
        `| ${suite} | ${c.total} | ${c.pass} | ${c.fail} | ${c.skip} |`,
    ),
    `| **All** | **${total}** | **${passed}** | **${failed}** | **${skipped}** |`,
    ...(flaky > 0 ? ["", `Flaky tests: ${flaky}`] : []),
    "",
    "## CI scope & race verification",
    "",
    localOnlyRows.length > 0
      ? `- **Local-only tests (hosted CI skips when \`PGBOUNCER_DATABASE_URL\` is unset):** ${localOnlyRows.map((r) => `\`${escapeCell(r.name)}\``).join(", ")}. Run locally via \`pnpm ci:local\` (Docker Compose \`--profile pooler\`).`
      : "- All tests run in both local and hosted CI.",
    lastCoverRow
      ? `- **\`last_cover_race\` check:** confirmed 50 workers × 50 iterations (2,500 trials) — \`${lastCoverRow.status}\` in \`${lastCoverRow.durationMs} ms\`.`
      : "- **`last_cover_race` check:** NOT FOUND.",
    "",
    "## All tests",
    "",
    "| Suite | Scope | File | Test | Result | Duration (ms) |",
    "| --- | --- | --- | --- | --- | ---: |",
    ...rows.map(
      (r) =>
        `| ${r.suite} | ${r.scope} | \`${escapeCell(r.file)}\` | ${escapeCell(r.name)} | ${r.status} | ${r.durationMs} |`,
    ),
    "",
  ];

  await writeFile(outputPath, lines.join("\n"), "utf8");
  spawnSync(`pnpm exec prettier --write docs/TEST_MATRIX.md`, {
    cwd: rootDir,
    shell: true,
    stdio: "inherit",
  });
  process.stdout.write(
    `Wrote docs/TEST_MATRIX.md (${total} tests: ${passed} pass, ${failed} fail, ${skipped} skip).\n`,
  );

  if (anyFailed || failed > 0) {
    process.exitCode = 1;
  }
} finally {
  await rm(resultsDir, { recursive: true, force: true });
}
