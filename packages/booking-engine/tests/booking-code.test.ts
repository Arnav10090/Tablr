import { describe, expect, it } from "vitest";
import {
  BOOKING_CODE_ALPHABET,
  BOOKING_CODE_LENGTH,
  BOOKING_CODE_REGEX,
  generateBookingCode,
  isValidBookingCode,
} from "../src/index.js";

describe("booking_code_format_and_alphabet", () => {
  it("excludes ambiguous characters 0, O, 1, I, and L from the alphabet", () => {
    for (const forbidden of ["0", "O", "1", "I", "L"]) {
      expect(BOOKING_CODE_ALPHABET).not.toContain(forbidden);
    }
    expect(BOOKING_CODE_ALPHABET.length).toBe(31);
  });

  it("generates 10,000 unique valid 8-character booking codes", () => {
    const seen = new Set<string>();
    for (let i = 0; i < 10_000; i += 1) {
      const code = generateBookingCode();
      expect(code).toHaveLength(BOOKING_CODE_LENGTH);
      expect(code).toMatch(BOOKING_CODE_REGEX);
      expect(isValidBookingCode(code)).toBe(true);
      seen.add(code);
    }
    expect(seen.size).toBe(10_000);
  });

  it("validates format strictly and supports injectable RNG", () => {
    expect(isValidBookingCode("23456789")).toBe(true);
    expect(isValidBookingCode("0BCD2345")).toBe(false);
    expect(isValidBookingCode("OBCD2345")).toBe(false);
    expect(isValidBookingCode("1BCD2345")).toBe(false);
    expect(isValidBookingCode("IBCD2345")).toBe(false);
    expect(isValidBookingCode("LBCD2345")).toBe(false);
    expect(isValidBookingCode("abcd2345")).toBe(false);
    expect(isValidBookingCode("ABCD234")).toBe(false);

    let step = 0;
    const deterministic = generateBookingCode(() => step++);
    expect(deterministic).toBe(BOOKING_CODE_ALPHABET.slice(0, 8));
  });
});
