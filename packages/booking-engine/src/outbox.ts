import { randomUUID } from "node:crypto";
import type { SqlClient } from "./tx.js";

export type OutboxEventInput = {
  aggregateType: string;
  aggregateId: string;
  eventType: string;
  dedupeKey: string;
  payload: Record<string, string | number | boolean | null>;
  maxAttempts?: number;
};

/**
 * Minimal transactional outbox enqueue helper (docs/BOOKING_ENGINE.md §8.5).
 * Idempotent via ON CONFLICT ("dedupeKey") DO NOTHING; returns true if inserted.
 */
export async function enqueueOutbox(
  tx: SqlClient,
  event: OutboxEventInput,
): Promise<boolean> {
  const maxAttempts = event.maxAttempts ?? 8;
  if (!Number.isInteger(maxAttempts) || maxAttempts < 1) {
    throw new RangeError(
      `maxAttempts must be an integer >= 1 (received ${maxAttempts}).`,
    );
  }
  const result = await tx.query(
    `INSERT INTO "OutboxEvent" (
       "id",
       "aggregateType",
       "aggregateId",
       "eventType",
       "dedupeKey",
       "payload",
       "status",
       "attempts",
       "maxAttempts",
       "nextAttemptAt",
       "createdAt"
     ) VALUES (
       $1, $2, $3, $4, $5, $6::jsonb, 'PENDING', 0, $7,
       timezone('UTC', now())::timestamp(3),
       timezone('UTC', now())::timestamp(3)
     )
     ON CONFLICT ("dedupeKey") DO NOTHING`,
    [
      `ox-${randomUUID()}`,
      event.aggregateType,
      event.aggregateId,
      event.eventType,
      event.dedupeKey,
      JSON.stringify(event.payload),
      maxAttempts,
    ],
  );
  return result.rowCount > 0;
}
