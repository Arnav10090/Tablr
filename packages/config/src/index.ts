import { z } from "zod";

export const envSchema = z
  .object({
    DATABASE_URL: z.string().url(),
    REDIS_URL: z.string().url().optional(),
    NEXT_PUBLIC_APP_URL: z.string().url().default("http://localhost:3000"),
    FEATURE_FLAGS: z.string().default(""),
    DISABLE_SEARCH_CACHE: z
      .enum(["true", "false", "1", "0", ""])
      .default("false")
      .transform((value) => value === "true" || value === "1"),
    INVENTORY_RETENTION_DAYS: z.coerce
      .number()
      .int()
      .min(1)
      .max(3650)
      .default(30),
    HOLD_SWEEPER_INTERVAL_MS: z.coerce
      .number()
      .int()
      .min(500)
      .max(300_000)
      .default(10_000),
    APP_REPLICAS: z.coerce.number().int().min(1).max(1000).default(1),
    PRISMA_POOL_SIZE: z.coerce.number().int().min(1).max(500).default(5),
    PG_POOL_SIZE: z.coerce.number().int().min(1).max(500).default(5),
    PGBOUNCER_MAX_CLIENT_CONN: z.coerce
      .number()
      .int()
      .min(1)
      .max(50_000)
      .default(500),
    PGBOUNCER_SERVER_POOL_SIZE: z.coerce
      .number()
      .int()
      .min(1)
      .max(5_000)
      .default(25),
    DB_MAX_CONNECTIONS: z.coerce.number().int().min(1).max(10_000).default(100),
    DB_RESERVED_CONNECTIONS: z.coerce
      .number()
      .int()
      .min(0)
      .max(5_000)
      .default(20),
  })
  .superRefine((data, ctx) => {
    let urlConnectionLimit: number | undefined;
    try {
      const rawLimit = new URL(data.DATABASE_URL).searchParams.get(
        "connection_limit",
      );
      if (rawLimit !== null && rawLimit.trim() !== "") {
        const parsed = Number(rawLimit);
        if (!Number.isInteger(parsed) || parsed < 1) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ["DATABASE_URL"],
            message: `connection_limit must be a positive integer (received "${rawLimit}")`,
          });
          return;
        }
        urlConnectionLimit = parsed;
      }
    } catch {
      return;
    }

    const effectivePrismaPool =
      urlConnectionLimit !== undefined
        ? Math.max(urlConnectionLimit, data.PRISMA_POOL_SIZE)
        : data.PRISMA_POOL_SIZE;

    if (
      urlConnectionLimit !== undefined &&
      urlConnectionLimit > data.PRISMA_POOL_SIZE
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["DATABASE_URL"],
        message: `DATABASE_URL connection_limit (${urlConnectionLimit}) exceeds PRISMA_POOL_SIZE (${data.PRISMA_POOL_SIZE})`,
      });
    }

    const totalClientConns =
      data.APP_REPLICAS * (effectivePrismaPool + data.PG_POOL_SIZE);
    if (totalClientConns > data.PGBOUNCER_MAX_CLIENT_CONN) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["PGBOUNCER_MAX_CLIENT_CONN"],
        message: `Connection budget exceeded: ${data.APP_REPLICAS} replicas × (${effectivePrismaPool} Prisma + ${data.PG_POOL_SIZE} pg) = ${totalClientConns} > PGBOUNCER_MAX_CLIENT_CONN (${data.PGBOUNCER_MAX_CLIENT_CONN})`,
      });
    }

    const totalServerConns =
      data.PGBOUNCER_SERVER_POOL_SIZE + data.DB_RESERVED_CONNECTIONS;
    if (totalServerConns > data.DB_MAX_CONNECTIONS) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["PGBOUNCER_SERVER_POOL_SIZE"],
        message: `Server connection budget exceeded: PGBOUNCER_SERVER_POOL_SIZE (${data.PGBOUNCER_SERVER_POOL_SIZE}) + DB_RESERVED_CONNECTIONS (${data.DB_RESERVED_CONNECTIONS}) = ${totalServerConns} > DB_MAX_CONNECTIONS (${data.DB_MAX_CONNECTIONS})`,
      });
    }
  });

export function parseEnvironment(values: Record<string, string | undefined>) {
  const result = envSchema.safeParse(values);
  if (!result.success) {
    const details = result.error.issues
      .map((issue) => `${issue.path.join(".")}: ${issue.message}`)
      .join("; ");
    throw new Error(`Invalid environment configuration: ${details}`);
  }
  return result.data;
}

export const env = parseEnvironment({
  DATABASE_URL:
    process.env.DATABASE_URL ??
    "postgresql://tablr:tablr@localhost:5432/tablr?schema=public",
  REDIS_URL: process.env.REDIS_URL,
  NEXT_PUBLIC_APP_URL: process.env.NEXT_PUBLIC_APP_URL,
  FEATURE_FLAGS: process.env.FEATURE_FLAGS,
  DISABLE_SEARCH_CACHE: process.env.DISABLE_SEARCH_CACHE,
  INVENTORY_RETENTION_DAYS: process.env.INVENTORY_RETENTION_DAYS,
  HOLD_SWEEPER_INTERVAL_MS: process.env.HOLD_SWEEPER_INTERVAL_MS,
  APP_REPLICAS: process.env.APP_REPLICAS,
  PRISMA_POOL_SIZE: process.env.PRISMA_POOL_SIZE,
  PG_POOL_SIZE: process.env.PG_POOL_SIZE,
  PGBOUNCER_MAX_CLIENT_CONN: process.env.PGBOUNCER_MAX_CLIENT_CONN,
  PGBOUNCER_SERVER_POOL_SIZE: process.env.PGBOUNCER_SERVER_POOL_SIZE,
  DB_MAX_CONNECTIONS: process.env.DB_MAX_CONNECTIONS,
  DB_RESERVED_CONNECTIONS: process.env.DB_RESERVED_CONNECTIONS,
});

export function createFeatureFlags(csv: string) {
  const enabledFlags = new Set(
    csv
      .split(",")
      .map((flag) => flag.trim())
      .filter(Boolean),
  );
  return { isEnabled: (name: string): boolean => enabledFlags.has(name) };
}

export const featureFlags = createFeatureFlags(env.FEATURE_FLAGS);
