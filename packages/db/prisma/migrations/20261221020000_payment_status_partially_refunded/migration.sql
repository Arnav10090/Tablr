-- Standalone migration: PostgreSQL disallows using a newly added enum value
-- inside the same transaction that adds it. Subsequent migrations and application
-- code may reference 'PARTIALLY_REFUNDED' safely after this migration commits.
ALTER TYPE "PaymentStatus" ADD VALUE IF NOT EXISTS 'PARTIALLY_REFUNDED';
