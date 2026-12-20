import pg from "pg";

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
            params ? [...params] : undefined,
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
