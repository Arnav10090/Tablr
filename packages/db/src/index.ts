import { PrismaClient } from "@prisma/client";
import { env } from "@tablr/config";
export { Prisma } from "@prisma/client";

const globalForPrisma = globalThis as typeof globalThis & {
  tablrPrisma?: PrismaClient;
};

export const db =
  globalForPrisma.tablrPrisma ??
  new PrismaClient({ datasources: { db: { url: env.DATABASE_URL } } });
if (process.env.NODE_ENV !== "production") globalForPrisma.tablrPrisma = db;
