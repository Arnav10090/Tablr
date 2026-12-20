export {
  ACTOR_ROLES,
  BOOKING_EVENT_TYPES,
  BOOKING_KINDS,
  BOOKING_STATUSES,
  HOLD_KINDS,
  HOLD_STATUSES,
  TERMINAL_BOOKING_STATUSES,
} from "./types.js";
export type {
  ActorRole,
  BookingEventDraft,
  BookingEventType,
  BookingKind,
  BookingStatus,
  HoldAction,
  HoldKind,
  HoldStatus,
  InventoryDelta,
  PaymentStatusLike,
  TransitionContext,
} from "./types.js";
export {
  InvalidTransitionError,
  TRANSITION_RULES,
  VersionConflictError,
  assertTransition,
  buildBookingEvent,
  buildNoteEvent,
  canTransition,
  getTransitionRule,
} from "./state-machine.js";
export type { TransitionResult, TransitionRule } from "./state-machine.js";
export {
  DB_UTC_NOW_SQL,
  DEFAULT_CHECKOUT_HOLD_MINUTES,
  MAX_HOLD_EXTENSION_MINUTES,
  PARTNER_APPROVAL_SLA_MINUTES,
  addMinutes,
  computeInitialHoldWindow,
  getDbUtcNow,
  isHoldExpired,
} from "./clock.js";
export type { RawQueryExecutor } from "./clock.js";
export { calculateRefund, computeHalfRefundPaise } from "./refund.js";
export type {
  RefundCalculation,
  RefundInput,
  RefundPolicyKind,
} from "./refund.js";
export {
  BOOKING_CODE_ALPHABET,
  BOOKING_CODE_LENGTH,
  BOOKING_CODE_REGEX,
  generateBookingCode,
  isValidBookingCode,
} from "./booking-code.js";
export type { RandomIntFn } from "./booking-code.js";
export {
  BookingDomainError,
  CHECK_VIOLATION_SQLSTATE,
  InvariantViolationError,
  LockContentionError,
  OutOfBookingWindowError,
  OutletUnavailableError,
  RETRYABLE_SQLSTATES,
  SlotBlockedError,
  SlotFullError,
  classifyDbError,
  extractSqlState,
  isRetryableConcurrencyError,
  isRetryableSqlState,
} from "./errors.js";
export type { DbErrorClassification } from "./errors.js";
export {
  DEFAULT_BACKOFF_MAX_MS,
  DEFAULT_BACKOFF_MIN_MS,
  DEFAULT_IDLE_IN_TX_TIMEOUT_MS,
  DEFAULT_LOCK_TIMEOUT_MS,
  DEFAULT_MAX_ATTEMPTS,
  DEFAULT_STATEMENT_TIMEOUT_MS,
  DEFAULT_WALL_BUDGET_MS,
  computeRetryBackoffMs,
  withBookingTransaction,
} from "./tx.js";
export type {
  BookingTransactionOptions,
  PooledSqlClient,
  RetryClock,
  RetryInfo,
  SqlClient,
  SqlPool,
  SqlResult,
} from "./tx.js";
export { LOCK_TIER, lockSlotsInOrder } from "./locks.js";
export type { LockTier, LockedSlotRow } from "./locks.js";
export {
  adjustBooked,
  confirmHeldToBooked,
  diagnoseReservationFailure,
  releaseBooked,
  releaseHeld,
  reserveCovers,
} from "./reservation.js";
export type {
  ReservationFailureReason,
  ReservedSlot,
  SlotCounters,
} from "./reservation.js";
