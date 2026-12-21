import {
  extractSqlState,
  isRetryableConcurrencyError,
  LockContentionError,
} from "./errors.js";

/**
 * Driver-agnostic SQL query result and client interfaces so @tablr/booking-engine
 * carries zero database driver runtime dependencies.
 */
export type SqlResult<Row = Record<string, unknown>> = {
  rows: Row[];
  rowCount: number;
};

export type SqlClient = {
  query<Row = Record<string, unknown>>(
    sql: string,
    params?: readonly unknown[],
  ): Promise<SqlResult<Row>>;
};

export type PooledSqlClient = SqlClient & {
  release(err?: Error | boolean): void;
};

export type SqlPool = {
  connect(): Promise<PooledSqlClient>;
};

export type RetryClock = {
  now(): number;
  sleep(ms: number): Promise<void>;
};

export type RetryInfo = {
  attempt: number;
  sqlstate: string;
  backoffMs: number;
  elapsedMs: number;
};

export type BookingTransactionOptions = {
  lockTimeoutMs?: number;
  statementTimeoutMs?: number;
  idleInTransactionTimeoutMs?: number;
  maxAttempts?: number;
  baseBackoffMinMs?: number;
  baseBackoffMaxMs?: number;
  wallBudgetMs?: number;
  clock?: RetryClock;
  random?: () => number;
  onRetry?: (info: RetryInfo) => void;
};

export const DEFAULT_LOCK_TIMEOUT_MS = 2000;
export const DEFAULT_STATEMENT_TIMEOUT_MS = 3000;
export const DEFAULT_IDLE_IN_TX_TIMEOUT_MS = 5000;
export const DEFAULT_MAX_ATTEMPTS = 3;
export const DEFAULT_BACKOFF_MIN_MS = 20;
export const DEFAULT_BACKOFF_MAX_MS = 60;
export const DEFAULT_WALL_BUDGET_MS = 600;

const defaultClock: RetryClock = {
  now: () => performance.now(),
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
};

function assertPositiveTimeout(value: number, label: string): number {
  if (!Number.isInteger(value) || value < 1 || value > 60_000) {
    throw new RangeError(
      `${label} must be an integer between 1 and 60000 ms (received ${value}).`,
    );
  }
  return value;
}

/**
 * Full-jitter exponential backoff:
 *   attempt 1 -> [baseMin, baseMax]         (default 20..60 ms)
 *   attempt 2 -> [baseMin * 2, baseMax * 2] (default 40..120 ms)
 */
export function computeRetryBackoffMs(
  failedAttempt: number,
  options: {
    baseBackoffMinMs?: number;
    baseBackoffMaxMs?: number;
    random?: () => number;
  } = {},
): number {
  const minBase = options.baseBackoffMinMs ?? DEFAULT_BACKOFF_MIN_MS;
  const maxBase = options.baseBackoffMaxMs ?? DEFAULT_BACKOFF_MAX_MS;
  const rng = options.random ?? Math.random;
  const scale = 2 ** Math.max(0, failedAttempt - 1);
  const low = minBase * scale;
  const high = maxBase * scale;
  const u = Math.min(1, Math.max(0, rng()));
  return Math.round(low + u * (high - low));
}

function makeScopedTxClient(client: PooledSqlClient): SqlClient {
  return Object.freeze({
    query: <Row = Record<string, unknown>>(
      sql: string,
      params?: readonly unknown[],
    ) => client.query<Row>(sql, params),
  });
}

/**
 * Runs a booking mutation inside a PostgreSQL transaction using SET LOCAL timeouts
 * (safe for PgBouncer transaction pooling; never session-level SET).
 *
 * The callback receives only a scoped SqlClient with no pool/release access.
 * Retries ONLY SQLSTATE 40P01, 40001, and 55P03 within maxAttempts and wallBudgetMs.
 * Never retries 23514 or domain errors.
 */
export async function withBookingTransaction<T>(
  pool: SqlPool,
  fn: (tx: SqlClient) => Promise<T>,
  options: BookingTransactionOptions = {},
): Promise<T> {
  const lockTimeoutMs = assertPositiveTimeout(
    options.lockTimeoutMs ?? DEFAULT_LOCK_TIMEOUT_MS,
    "lockTimeoutMs",
  );
  const statementTimeoutMs = assertPositiveTimeout(
    options.statementTimeoutMs ?? DEFAULT_STATEMENT_TIMEOUT_MS,
    "statementTimeoutMs",
  );
  const idleInTransactionTimeoutMs = assertPositiveTimeout(
    options.idleInTransactionTimeoutMs ?? DEFAULT_IDLE_IN_TX_TIMEOUT_MS,
    "idleInTransactionTimeoutMs",
  );
  const maxAttempts = options.maxAttempts ?? DEFAULT_MAX_ATTEMPTS;
  if (!Number.isInteger(maxAttempts) || maxAttempts < 1 || maxAttempts > 10) {
    throw new RangeError(
      `maxAttempts must be an integer between 1 and 10 (received ${maxAttempts}).`,
    );
  }
  const wallBudgetMs = options.wallBudgetMs ?? DEFAULT_WALL_BUDGET_MS;
  const clock = options.clock ?? defaultClock;
  const startedAt = clock.now();

  let lastSqlState = "UNKNOWN";

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const client = await pool.connect();
    let destroyConnection = false;
    try {
      // Single simple-protocol multi-statement query (1 round-trip instead of 4).
      // All settings are transaction-scoped via SET LOCAL (PgBouncer-safe).
      await client.query(
        `BEGIN; SET LOCAL lock_timeout = '${lockTimeoutMs}ms'; SET LOCAL statement_timeout = '${statementTimeoutMs}ms'; SET LOCAL idle_in_transaction_session_timeout = '${idleInTransactionTimeoutMs}ms';`,
      );

      const tx = makeScopedTxClient(client);
      const value = await fn(tx);
      await client.query("COMMIT");
      return value;
    } catch (error) {
      try {
        await client.query("ROLLBACK");
      } catch {
        destroyConnection = true;
      }

      if (!isRetryableConcurrencyError(error)) {
        throw error;
      }

      lastSqlState = extractSqlState(error) ?? "UNKNOWN";
      const elapsedMs = clock.now() - startedAt;

      if (attempt >= maxAttempts) {
        throw new LockContentionError(attempt, lastSqlState);
      }

      const backoffMs = computeRetryBackoffMs(attempt, {
        baseBackoffMinMs: options.baseBackoffMinMs,
        baseBackoffMaxMs: options.baseBackoffMaxMs,
        random: options.random,
      });

      if (elapsedMs + backoffMs > wallBudgetMs) {
        throw new LockContentionError(attempt, lastSqlState);
      }

      options.onRetry?.({
        attempt,
        sqlstate: lastSqlState,
        backoffMs,
        elapsedMs,
      });
      await clock.sleep(backoffMs);
    } finally {
      client.release(destroyConnection);
    }
  }

  throw new LockContentionError(maxAttempts, lastSqlState);
}
