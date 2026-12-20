import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["packages/**/tests/**/*.test.ts", "apps/**/tests/**/*.test.ts"],
    exclude: [
      "**/node_modules/**",
      "**/.next/**",
      "packages/db/tests/integration/**",
    ],
    environment: "node",
  },
});
