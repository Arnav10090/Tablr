import { z } from "zod";

export const envSchema = z.object({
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
