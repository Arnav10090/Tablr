import { afterEach, describe, expect, it, vi } from "vitest";
import { logger } from "../src/lib/logger";

describe("structured logger", () => {
  afterEach(() => vi.restoreAllMocks());
  it("redacts fields whose keys contain PII or secrets", () => {
    const spy = vi
      .spyOn(process.stdout, "write")
      .mockImplementation(() => true);
    logger.info("test", {
      phone: "9999999999",
      email: "secret@example.test",
      lat: 21.145823,
      lon: 79.088156,
      userLat: 21.145823,
      raw_lon: 79.088156,
      latitude: 21.145823,
      longitude: 79.088156,
      coordinates: "21.145823,79.088156",
      safeCount: 3,
      latencyMs: 42,
      locality: "Dharampeth",
    });
    const output = String(spy.mock.calls[0]?.[0]);
    expect(output).not.toContain("9999999999");
    expect(output).not.toContain("secret@example.test");
    expect(output).not.toContain("21.145823");
    expect(output).not.toContain("79.088156");
    expect(output).toContain("safeCount");
    expect(output).toContain("latencyMs");
    expect(output).toContain("Dharampeth");
  });
});
