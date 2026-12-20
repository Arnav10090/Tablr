import { describe, expect, it } from "vitest";
import { tokens } from "../src/index.js";

describe("design tokens", () => {
  it("exposes the warm brand palette", () =>
    expect(tokens.color.brand).toBe("#c94f32"));
});
