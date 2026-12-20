import js from "@eslint/js";
import nextPlugin from "@next/eslint-plugin-next";
import importPlugin from "eslint-plugin-import";
import jsxA11y from "eslint-plugin-jsx-a11y";
import react from "eslint-plugin-react";
import reactHooks from "eslint-plugin-react-hooks";
import tseslint from "typescript-eslint";
import globals from "globals";
import { tablrPlugin } from "./scripts/eslint-rules/no-direct-booking-status-update.mjs";

export default tseslint.config(
  {
    ignores: [
      "**/.next/**",
      "**/node_modules/**",
      "**/generated/**",
      "**/prisma/migrations/**",
      "apps/web/next-env.d.ts",
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.strict,
  {
    files: ["**/*.{ts,tsx,js,jsx,mjs}"],
    languageOptions: { globals: { ...globals.node, ...globals.browser } },
    plugins: {
      import: importPlugin,
      "jsx-a11y": jsxA11y,
      react,
      "react-hooks": reactHooks,
      tablr: tablrPlugin,
    },
    settings: { react: { version: "detect" } },
    rules: {
      "no-console": ["error", { allow: ["warn", "error"] }],
      "import/no-duplicates": "error",
      "import/no-unresolved": "off",
      "react-hooks/rules-of-hooks": "error",
      "react-hooks/exhaustive-deps": "error",
      "tablr/no-direct-booking-status-update": "error",
      ...jsxA11y.configs.recommended.rules,
    },
  },
  {
    files: ["packages/booking-engine/src/state-machine.ts"],
    rules: {
      "tablr/no-direct-booking-status-update": "off",
    },
  },
  {
    files: ["apps/web/**/*.{ts,tsx,js,jsx}"],
    plugins: { "@next/next": nextPlugin },
    settings: { next: { rootDir: "apps/web" } },
    rules: {
      ...nextPlugin.configs.recommended.rules,
      ...nextPlugin.configs["core-web-vitals"].rules,
    },
  },
  {
    files: ["perf/**/*.js"],
    languageOptions: {
      globals: {
        __ENV: "readonly",
        __VU: "readonly",
        __ITER: "readonly",
      },
    },
  },
  {
    files: ["**/*.test.ts", "**/*.test.tsx", "scripts/**/*.mjs"],
    rules: { "no-console": "off" },
  },
);
