import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["packages/db/tests/integration/**/*.test.ts"],
    environment: "node",
    testTimeout: 30000,
    fileParallelism: false,
  },
});
