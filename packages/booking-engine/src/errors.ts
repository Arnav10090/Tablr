export const RETRYABLE_SQLSTATES: ReadonlySet<string> = new Set([
  "40P01", // deadlock_detected
  "40001", // serialization_failure
  "55P03", // lock_not_available (lock_timeout)
]);

export const CHECK_VIOLATION_SQLSTATE = "23514";

export type DbErrorClassification =
  | "DEADLOCK"
  | "SERIALIZATION_FAILURE"
  | "LOCK_TIMEOUT"
  | "CHECK_VIOLATION"
  | "OTHER";

export class BookingDomainError extends Error {
  readonly code: string;
  readonly httpStatus: number;

  constructor(code: string, httpStatus: number, message: string) {
    super(message);
    this.name = new.target.name;
    this.code = code;
    this.httpStatus = httpStatus;
  }
}

export class SlotFullError extends BookingDomainError {
  constructor(message = "Slot has insufficient available covers.") {
    super("SLOT_FULL", 409, message);
  }
}

export class SlotBlockedError extends BookingDomainError {
  constructor(message = "Slot or date is blocked by the restaurant.") {
    super("SLOT_BLOCKED", 409, message);
  }
}

export class OutletUnavailableError extends BookingDomainError {
  constructor(message = "Restaurant is not currently accepting bookings.") {
    super("OUTLET_UNAVAILABLE", 409, message);
  }
}

export class OutOfBookingWindowError extends BookingDomainError {
  constructor(message = "Requested slot is outside the booking window.") {
    super("OUT_OF_BOOKING_WINDOW", 422, message);
  }
}

export class LockContentionError extends BookingDomainError {
  readonly attempts: number;
  readonly lastSqlState: string;

  constructor(
    attempts: number,
    lastSqlState: string,
    message = `Booking transaction aborted after ${attempts} attempts due to lock contention (${lastSqlState}).`,
  ) {
    super("LOCK_CONTENTION", 503, message);
    this.attempts = attempts;
    this.lastSqlState = lastSqlState;
  }
}

export class InvariantViolationError extends BookingDomainError {
  constructor(message: string) {
    super("INVARIANT_VIOLATION", 500, message);
  }
}

export class ForbiddenError extends BookingDomainError {
  constructor(message = "You are not allowed to modify this booking.") {
    super("FORBIDDEN", 403, message);
  }
}

export class BookingNotFoundError extends BookingDomainError {
  constructor(message = "Booking not found.") {
    super("BOOKING_NOT_FOUND", 404, message);
  }
}

export class HoldExpiredError extends BookingDomainError {
  constructor(message = "Hold has expired or is no longer active.") {
    super("HOLD_EXPIRED", 409, message);
  }
}

export class AbuseLimitExceededError extends BookingDomainError {
  readonly limitKind: "OVERLAP" | "MAX_FUTURE" | "PER_OUTLET_DAY" | "SUSPENDED";

  constructor(
    limitKind: "OVERLAP" | "MAX_FUTURE" | "PER_OUTLET_DAY" | "SUSPENDED",
    message?: string,
  ) {
    super(
      "ABUSE_LIMIT_EXCEEDED",
      422,
      message ?? `Booking blocked by abuse limit (${limitKind}).`,
    );
    this.limitKind = limitKind;
  }
}

const SQLSTATE_REGEX = /\b(40P01|40001|55P03|23514)\b/;

export function extractSqlState(error: unknown): string | null {
  if (!error || typeof error !== "object") return null;
  const err = error as {
    code?: unknown;
    sqlState?: unknown;
    meta?: { code?: unknown; message?: unknown };
    cause?: unknown;
    message?: unknown;
  };
  if (typeof err.code === "string" && /^[0-9A-Z]{5}$/.test(err.code)) {
    return err.code;
  }
  if (typeof err.sqlState === "string" && /^[0-9A-Z]{5}$/.test(err.sqlState)) {
    return err.sqlState;
  }
  if (
    typeof err.meta?.code === "string" &&
    /^[0-9A-Z]{5}$/.test(err.meta.code)
  ) {
    return err.meta.code;
  }
  if (err.cause && err.cause !== error) {
    const nested = extractSqlState(err.cause);
    if (nested) return nested;
  }
  const message = `${typeof err.meta?.message === "string" ? err.meta.message : ""} ${typeof err.message === "string" ? err.message : ""}`;
  return message.match(SQLSTATE_REGEX)?.[1] ?? null;
}

export function classifyDbError(error: unknown): DbErrorClassification {
  const sqlstate = extractSqlState(error);
  if (sqlstate === "40P01") return "DEADLOCK";
  if (sqlstate === "40001") return "SERIALIZATION_FAILURE";
  if (sqlstate === "55P03") return "LOCK_TIMEOUT";
  if (sqlstate === CHECK_VIOLATION_SQLSTATE) return "CHECK_VIOLATION";
  return "OTHER";
}

export function isRetryableSqlState(sqlstate: string | null): boolean {
  return sqlstate !== null && RETRYABLE_SQLSTATES.has(sqlstate);
}

export function isRetryableConcurrencyError(error: unknown): boolean {
  if (error instanceof BookingDomainError) return false;
  return isRetryableSqlState(extractSqlState(error));
}
