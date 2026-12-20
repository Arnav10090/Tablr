import { randomInt } from "node:crypto";

/**
 * Unambiguous uppercase alphanumeric alphabet (31 characters).
 * Intentionally excludes 0, O, 1, I, and L to prevent misreading over phone or print.
 */
export const BOOKING_CODE_ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";
export const BOOKING_CODE_LENGTH = 8;
export const BOOKING_CODE_REGEX = /^[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{8}$/;

export type RandomIntFn = (min: number, max: number) => number;

export function generateBookingCode(rng: RandomIntFn = randomInt): string {
  const max = BOOKING_CODE_ALPHABET.length;
  let code = "";
  for (let i = 0; i < BOOKING_CODE_LENGTH; i += 1) {
    const index = rng(0, max);
    const char = BOOKING_CODE_ALPHABET[index];
    if (char === undefined) {
      throw new RangeError(
        `RNG returned out-of-range index ${index} for alphabet length ${max}.`,
      );
    }
    code += char;
  }
  return code;
}

export function isValidBookingCode(value: string): boolean {
  return BOOKING_CODE_REGEX.test(value);
}
