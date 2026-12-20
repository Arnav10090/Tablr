import { readFile } from "node:fs/promises";

const message = (await readFile(process.argv[2], "utf8")).trim();
const conventional =
  /^(feat|fix|docs|style|refactor|perf|test|build|ci|chore|revert)(\([\w.-]+\))?!?: .{1,72}$/;
if (!conventional.test(message)) {
  process.stderr.write(
    "Commit message must follow Conventional Commits, e.g. feat(search): add cuisine filter\n",
  );
  process.exit(1);
}
