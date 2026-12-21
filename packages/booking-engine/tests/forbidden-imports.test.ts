import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const srcDir = fileURLToPath(new URL("../src", import.meta.url));

const FORBIDDEN_IMPORT_PATTERN =
  /(?:from\s+["']|import\s*\(\s*["']|require\s*\(\s*["'])(redis|ioredis|next(?:\/|$)|@prisma\/|prisma(?:\/|$)|pg(?:\/|$)|node-postgres|@tablr\/db|@tablr\/web)/;

async function collectTsFiles(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true });
  const files: string[] = [];
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await collectTsFiles(full)));
    } else if (entry.name.endsWith(".ts") || entry.name.endsWith(".mts")) {
      files.push(full);
    }
  }
  return files;
}

describe("forbidden_imports", () => {
  it("keeps packages/booking-engine free of Redis, Next, Prisma, pg, and app imports", async () => {
    const files = await collectTsFiles(srcDir);
    expect(files.length).toBeGreaterThanOrEqual(10);
    const violations: string[] = [];
    for (const file of files) {
      const content = await readFile(file, "utf8");
      const match = content.match(FORBIDDEN_IMPORT_PATTERN);
      if (match) {
        violations.push(`${path.basename(file)}: ${match[0]}`);
      }
    }
    expect(violations).toEqual([]);
  });
});
