import { describe, expect, it } from "vitest";
import { ApiError, errorResponse } from "../src/lib/api-error";

describe("API error responses", () => {
  it("serializes known errors with their status and code", async () => {
    const response = errorResponse(
      new ApiError(409, "SLOT_TAKEN", "Choose another time."),
    );
    expect(response.status).toBe(409);
    await expect(response.json()).resolves.toEqual({
      error: { code: "SLOT_TAKEN", message: "Choose another time." },
    });
  });
});
