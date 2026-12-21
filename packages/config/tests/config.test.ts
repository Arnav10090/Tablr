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
  it("parses DISABLE_SEARCH_CACHE and INVENTORY_RETENTION_DAYS", () => {
    const parsed = parseEnvironment({
      DATABASE_URL: "postgresql://tablr:tablr@localhost:5432/tablr",
      DISABLE_SEARCH_CACHE: "true",
      INVENTORY_RETENTION_DAYS: "45",
    });
    expect(parsed.DISABLE_SEARCH_CACHE).toBe(true);
    expect(parsed.INVENTORY_RETENTION_DAYS).toBe(45);
    const defaults = parseEnvironment({
      DATABASE_URL: "postgresql://tablr:tablr@localhost:5432/tablr",
    });
    expect(defaults.DISABLE_SEARCH_CACHE).toBe(false);
    expect(defaults.INVENTORY_RETENTION_DAYS).toBe(30);
    expect(defaults.HOLD_SWEEPER_INTERVAL_MS).toBe(10_000);
  });
  it("accepts pool sizes within the connection budget and rejects violations", () => {
    const valid = parseEnvironment({
      DATABASE_URL:
        "postgresql://tablr:tablr@localhost:6432/tablr?connection_limit=5",
      APP_REPLICAS: "4",
      PRISMA_POOL_SIZE: "5",
      PG_POOL_SIZE: "5",
      PGBOUNCER_MAX_CLIENT_CONN: "500",
      PGBOUNCER_SERVER_POOL_SIZE: "25",
      DB_RESERVED_CONNECTIONS: "20",
      DB_MAX_CONNECTIONS: "100",
    });
    expect(valid.APP_REPLICAS).toBe(4);

    expect(() =>
      parseEnvironment({
        DATABASE_URL: "postgresql://tablr:tablr@localhost:6432/tablr",
        APP_REPLICAS: "20",
        PRISMA_POOL_SIZE: "15",
        PG_POOL_SIZE: "15",
        PGBOUNCER_MAX_CLIENT_CONN: "500",
      }),
    ).toThrow(/Connection budget exceeded: 20 replicas/);

    expect(() =>
      parseEnvironment({
        DATABASE_URL: "postgresql://tablr:tablr@localhost:6432/tablr",
        PGBOUNCER_SERVER_POOL_SIZE: "85",
        DB_RESERVED_CONNECTIONS: "20",
        DB_MAX_CONNECTIONS: "100",
      }),
    ).toThrow(/Server connection budget exceeded/);

    expect(() =>
      parseEnvironment({
        DATABASE_URL:
          "postgresql://tablr:tablr@localhost:6432/tablr?connection_limit=12",
        PRISMA_POOL_SIZE: "5",
      }),
    ).toThrow(/connection_limit \(12\) exceeds PRISMA_POOL_SIZE \(5\)/);
  });
});
