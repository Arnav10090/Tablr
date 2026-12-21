import pg from "pg";

const PG_TIMESTAMP_WITHOUT_TZ_OID = 1114;

/**
 * Treat PostgreSQL TIMESTAMP(3) (without time zone) values as exact UTC
 * regardless of the Node.js process's local timezone (e.g. Asia/Kolkata).
 */
const utcTimestampTypes = {
  getTypeParser(oid: number, format?: pg.TypeFormat) {
    if (oid === PG_TIMESTAMP_WITHOUT_TZ_OID) {
      return (value: string) => {
        const normalized = value.endsWith("Z")
          ? value
          : `${value.replace(" ", "T")}Z`;
        return new Date(normalized);
      };
    }
    return pg.types.getTypeParser(oid, format);
  },
};

function encodeUtcParam(value: unknown): unknown {
  if (value instanceof Date) {
    // Strip trailing 'Z' so PostgreSQL stores the exact UTC wall-clock digits
    // into naive TIMESTAMP(3) columns even if session TimeZone is non-UTC.
    return value.toISOString().replace("Z", "");
  }
  return value;
}

export type AdapterSqlResult<Row = Record<string, unknown>> = {
  rows: Row[];
  rowCount: number;
};

export type AdapterSqlClient = {
  query<Row = Record<string, unknown>>(
    sql: string,
    params?: readonly unknown[],
  ): Promise<AdapterSqlResult<Row>>;
};

export type AdapterPooledSqlClient = AdapterSqlClient & {
  release(err?: Error | boolean): void;
};

export type PgSqlPool = {
  connect(): Promise<AdapterPooledSqlClient>;
  rawPool: pg.Pool;
  end(): Promise<PromiseSettledResult<void> | void>;
};

export function createPgSqlPool(
  connectionString: string,
  options: {
    max?: number;
    idleTimeoutMillis?: number;
    connectionTimeoutMillis?: number;
  } = {},
): PgSqlPool {
  const rawPool = new pg.Pool({
    connectionString,
    max: options.max ?? 10,
    idleTimeoutMillis: options.idleTimeoutMillis ?? 10_000,
    connectionTimeoutMillis: options.connectionTimeoutMillis ?? 10_000,
    types: utcTimestampTypes,
  });

  return {
    rawPool,
    async connect(): Promise<AdapterPooledSqlClient> {
      const client = await rawPool.connect();
      return {
        async query<Row = Record<string, unknown>>(
          sql: string,
          params?: readonly unknown[],
        ) {
          const result = await client.query(
            sql,
            params ? params.map(encodeUtcParam) : undefined,
          );
          return {
            rows: result.rows as Row[],
            rowCount: result.rowCount ?? 0,
          };
        },
        release(err?: Error | boolean) {
          client.release(err);
        },
      };
    },
    end: () => rawPool.end(),
  };
}

/**
 * Adapts a Prisma transaction client ($queryRawUnsafe) to the driver-agnostic
 * SqlClient interface used by @tablr/booking-engine.
 */
export function createPrismaSqlClient(tx: {
  $queryRawUnsafe<T = unknown>(query: string, ...values: unknown[]): Promise<T>;
}): AdapterSqlClient {
  return {
    async query<Row = Record<string, unknown>>(
      sql: string,
      params?: readonly unknown[],
    ) {
      const rows = (await tx.$queryRawUnsafe<Row[]>(
        sql,
        ...(params ? [...params] : []),
      )) as Row[];
      return {
        rows: Array.isArray(rows) ? rows : [],
        rowCount: Array.isArray(rows) ? rows.length : 0,
      };
    },
  };
}
