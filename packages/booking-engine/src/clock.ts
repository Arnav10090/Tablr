/**
 * Minimal structural interface for running the authoritative database UTC clock query
 * without coupling this package directly to PrismaClient or @tablr/db.
 */
export type RawQueryExecutor = {
  $queryRaw<T = unknown>(
    query: TemplateStringsArray,
    ...values: unknown[]
  ): Promise<T>;
};

export const DB_UTC_NOW_SQL = "timezone('UTC', now())::timestamp(3)";
export const DEFAULT_CHECKOUT_HOLD_MINUTES = 8;
export const MAX_HOLD_EXTENSION_MINUTES = 20;
export const PARTNER_APPROVAL_SLA_MINUTES = 15;

export async function getDbUtcNow(tx: RawQueryExecutor): Promise<Date> {
  const rows = await tx.$queryRaw<{ dbNow: Date | string }[]>`
    SELECT timezone('UTC', now())::timestamp(3) AS "dbNow"
  `;
  const raw = rows[0]?.dbNow;
  if (!raw) {
    throw new Error("Database UTC clock query returned no rows.");
  }
  if (raw instanceof Date) {
    return new Date(raw.getTime());
  }
  const normalized = raw.endsWith("Z") ? raw : `${raw.replace(" ", "T")}Z`;
  const parsed = new Date(normalized);
  if (Number.isNaN(parsed.getTime())) {
    throw new Error(`Invalid database UTC clock timestamp: ${raw}`);
  }
  return parsed;
}

export function addMinutes(base: Date, minutes: number): Date {
  return new Date(base.getTime() + minutes * 60_000);
}

export function isHoldExpired(expiresAt: Date, dbNow: Date): boolean {
  return expiresAt.getTime() <= dbNow.getTime();
}

export function computeInitialHoldWindow(
  dbNow: Date,
  checkoutMinutes: number = DEFAULT_CHECKOUT_HOLD_MINUTES,
  maxMinutes: number = MAX_HOLD_EXTENSION_MINUTES,
): { expiresAt: Date; maxExpiresAt: Date } {
  if (checkoutMinutes <= 0 || maxMinutes < checkoutMinutes) {
    throw new RangeError(
      "Hold window requires checkoutMinutes > 0 and maxMinutes >= checkoutMinutes.",
    );
  }
  return {
    expiresAt: addMinutes(dbNow, checkoutMinutes),
    maxExpiresAt: addMinutes(dbNow, maxMinutes),
  };
}
