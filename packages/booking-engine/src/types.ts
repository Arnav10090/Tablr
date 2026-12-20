export const BOOKING_STATUSES = [
  "HELD",
  "PAYMENT_PENDING",
  "PENDING_PARTNER",
  "CONFIRMED",
  "DECLINED",
  "EXPIRED",
  "FAILED",
  "CANCELLED_BY_DINER",
  "CANCELLED_BY_RESTAURANT",
  "CHECKED_IN",
  "SEATED",
  "COMPLETED",
  "NO_SHOW",
] as const;

export type BookingStatus = (typeof BOOKING_STATUSES)[number];

export const TERMINAL_BOOKING_STATUSES: ReadonlySet<BookingStatus> = new Set([
  "DECLINED",
  "EXPIRED",
  "FAILED",
  "CANCELLED_BY_DINER",
  "CANCELLED_BY_RESTAURANT",
  "COMPLETED",
  "NO_SHOW",
]);

export const ACTOR_ROLES = [
  "DINER",
  "PARTNER",
  "ADMIN",
  "SYSTEM",
  "PAYMENT_WEBHOOK",
] as const;

export type ActorRole = (typeof ACTOR_ROLES)[number];

export const BOOKING_KINDS = [
  "INSTANT_FREE",
  "INSTANT_DEPOSIT",
  "REQUEST",
  "PREPAID_VOUCHER",
] as const;

export type BookingKind = (typeof BOOKING_KINDS)[number];

export const BOOKING_EVENT_TYPES = [
  "TRANSITION",
  "MODIFIED",
  "HOLD_EXTENDED",
  "NOTE",
] as const;

export type BookingEventType = (typeof BOOKING_EVENT_TYPES)[number];

export const HOLD_KINDS = ["CHECKOUT", "PAYMENT", "PARTNER_APPROVAL"] as const;
export type HoldKind = (typeof HOLD_KINDS)[number];

export const HOLD_STATUSES = [
  "ACTIVE",
  "CONSUMED",
  "RELEASED",
  "EXPIRED",
] as const;
export type HoldStatus = (typeof HOLD_STATUSES)[number];

export type PaymentStatusLike =
  | "CREATED"
  | "PENDING"
  | "SUCCEEDED"
  | "FAILED"
  | "PARTIALLY_REFUNDED"
  | "REFUNDED";

export type InventoryDelta = {
  heldCovers: number;
  bookedCovers: number;
};

export type HoldAction =
  | "NONE"
  | "CREATE_CHECKOUT"
  | "EXTEND_PAYMENT"
  | "SWITCH_PARTNER_APPROVAL"
  | "CONSUME"
  | "RELEASE"
  | "EXPIRE";

export type BookingEventDraft = {
  bookingId: string;
  fromStatus: BookingStatus | null;
  toStatus: BookingStatus;
  eventType: BookingEventType;
  actorId: string;
  actorRole: ActorRole;
  bookingVersion: number;
  reasonCode: string;
  source: string;
  correlationId: string | null;
  metadata: Record<string, string | number | boolean | null> | null;
};

export type TransitionContext = {
  bookingId: string;
  partySize: number;
  bookingKind: BookingKind;
  depositPaise?: number;
  prepaidAmountPaise?: number;
  currentVersion?: number;
  expectedVersion?: number;
  holdStatus?: HoldStatus;
  holdExpiresAt?: Date;
  dbNow?: Date;
  slotTime?: Date;
  cutoffMinutes?: number;
  slotIsBlocked?: boolean;
  slotIsStopSell?: boolean;
  slotMode?: "INSTANT" | "REQUEST";
  paymentStatus?: PaymentStatusLike;
  hasSucceededPayment?: boolean;
  modificationCount?: number;
  newPartySize?: number;
  newDepositPaise?: number;
  newPrepaidAmountPaise?: number;
  newSlotMode?: "INSTANT" | "REQUEST";
  noShowGraceMinutes?: number;
  checkedInAt?: Date;
  reasonCode: string;
  source: string;
  actorId: string;
  correlationId?: string | null;
  metadata?: Record<string, string | number | boolean | null> | null;
  /** Partner-driven preemption of an unpaid hold (slot block / stop-sell). */
  preemptUnpaidHold?: boolean;
  /** Diner voluntarily abandoning a HELD booking before expiry. */
  dinerAbandoned?: boolean;
};
