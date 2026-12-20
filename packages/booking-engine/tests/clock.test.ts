import { describe, expect, it, vi } from "vitest";
import {
  computeInitialHoldWindow,
  getDbUtcNow,
  isHoldExpired,
} from "../src/index.js";

describe("clock helper", () => {
  it("reads UTC timestamp from the database executor", async () => {
    const expected = new Date("2026-12-21T10:15:30.123Z");
    const $queryRaw = vi.fn().mockResolvedValue([{ dbNow: expected }]);
    const now = await getDbUtcNow({ $queryRaw });
    expect(now.toISOString()).toBe(expected.toISOString());
    expect($queryRaw).toHaveBeenCalledTimes(1);
    const sqlText = ($queryRaw.mock.calls[0]?.[0] as TemplateStringsArray).join(
      "",
    );
    expect(sqlText).toContain("timezone('UTC', now())::timestamp(3)");
  });

  it("parses string timestamps returned by raw drivers as UTC", async () => {
    const $queryRaw = vi
      .fn()
      .mockResolvedValue([{ dbNow: "2026-12-21 10:15:30.123" }]);
    const now = await getDbUtcNow({ $queryRaw });
    expect(now.toISOString()).toBe("2026-12-21T10:15:30.123Z");
  });

  it("computes initial hold windows and expiry deterministically", () => {
    const base = new Date("2026-12-21T10:00:00.000Z");
    const window = computeInitialHoldWindow(base);
    expect(window.expiresAt.toISOString()).toBe("2026-12-21T10:08:00.000Z");
    expect(window.maxExpiresAt.toISOString()).toBe("2026-12-21T10:20:00.000Z");
    expect(isHoldExpired(window.expiresAt, base)).toBe(false);
    expect(isHoldExpired(window.expiresAt, window.expiresAt)).toBe(true);
  });
});
