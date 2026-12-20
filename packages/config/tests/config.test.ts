import { describe, expect, it } from "vitest";
import {
  createFeatureFlags,
  env,
  featureFlags,
  parseEnvironment,
} from "../src/index.js";

describe("validated configuration", () => {
  it("uses safe development defaults and parses feature flags", () => {
    expect(env.DATABASE_URL).toMatch(/^postgresql:/);
    expect(featureFlags.isEnabled("unknown-flag")).toBe(false);
  });
  it("fails fast with a clear message for an invalid URL", () => {
    expect(() => parseEnvironment({ DATABASE_URL: "not-a-url" })).toThrow(
      /Invalid environment configuration: DATABASE_URL/,
    );
  });
  it("enables only explicitly configured flags", () => {
    const flags = createFeatureFlags("new-search,  offers-v2");
    expect(flags.isEnabled("new-search")).toBe(true);
    expect(flags.isEnabled("offers-v2")).toBe(true);
    expect(flags.isEnabled("unknown")).toBe(false);
  });
});
