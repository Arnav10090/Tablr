import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { gzipSync } from "node:zlib";

const output = resolve("apps/web/.next");
const manifest = JSON.parse(
  await readFile(resolve(output, "app-build-manifest.json"), "utf8"),
);
const initialFiles = manifest.pages["/page"];
if (!Array.isArray(initialFiles))
  throw new Error("Home page entry missing from Next.js app build manifest.");
const jsFiles = initialFiles.filter((file) => file.endsWith(".js"));
const totalBytes = (
  await Promise.all(
    jsFiles.map(
      async (file) => gzipSync(await readFile(resolve(output, file))).length,
    ),
  )
).reduce((sum, size) => sum + size, 0);
const limitBytes = 170 * 1024;
process.stdout.write(
  `Home initial JavaScript (gzip): ${totalBytes} bytes across ${jsFiles.length} chunks (budget ${limitBytes} bytes).\n`,
);
if (totalBytes > limitBytes) process.exit(1);
