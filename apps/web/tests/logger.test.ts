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
      safeCount: 3,
    });
    const output = String(spy.mock.calls[0]?.[0]);
    expect(output).not.toContain("9999999999");
    expect(output).not.toContain("secret@example.test");
    expect(output).toContain("safeCount");
  });
});
