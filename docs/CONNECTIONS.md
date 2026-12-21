# PostgreSQL & PgBouncer Connection Budget

This document defines the connection-budget formulas enforced at startup by `@tablr/config` (`parseEnvironment`), the exact values used locally, and recommended production values.

## Formulas

Every replica runs up to two connection pools against PgBouncer (transaction pooling mode, `pool_mode = transaction`):

1. **Client-side budget (app fleet → PgBouncer):**

   ```text
   APP_REPLICAS × (PRISMA_POOL_SIZE + PG_POOL_SIZE) <= PGBOUNCER_MAX_CLIENT_CONN
   ```

   If `DATABASE_URL` specifies `connection_limit`, `@tablr/config` enforces `connection_limit <= PRISMA_POOL_SIZE` when `PRISMA_POOL_SIZE` is set, and otherwise substitutes `connection_limit` into the formula so query-string overrides cannot bypass the budget.

2. **Server-side budget (PgBouncer → PostgreSQL):**

   ```text
   PGBOUNCER_SERVER_POOL_SIZE + DB_RESERVED_CONNECTIONS <= DB_MAX_CONNECTIONS
   ```

   `DB_RESERVED_CONNECTIONS` reserves direct connections outside PgBouncer for:
   - admin / incident psql sessions and `superuser_reserved_connections`
   - migrations (`prisma migrate deploy`, schema drift shadow checks)
   - background workers that run direct/dedicated pools (sweeper, outbox relay, retention prune, integrity checks)
   - monitoring scrapers and replication slots (if applicable)

   Note: `PGBOUNCER_SERVER_POOL_SIZE` should match `DEFAULT_POOL_SIZE` (plus `RESERVE_POOL_SIZE` headroom if configured — count the maximum total backends PgBouncer may open per database/user pair).

## Values used locally

Source: `docker-compose.yml` (`postgres:16-alpine` default `max_connections = 100`, verified via `SHOW max_connections;`, and `edoburu/pgbouncer:v1.23.1-p3` under `--profile pooler`).

| Variable                     | Dev default (`@tablr/config`) | Perf profile (4 replicas) | Notes                                                                               |
| ---------------------------- | ----------------------------: | ------------------------: | ----------------------------------------------------------------------------------- |
| `APP_REPLICAS`               |                           `1` |                       `4` | `web-1`..`web-4` behind Nginx in Compose `perf` profile                             |
| `PRISMA_POOL_SIZE`           |                           `5` |                       `5` | Matches `connection_limit=5` in `docker-compose.yml`                                |
| `PG_POOL_SIZE`               |                           `5` |                       `5` | Booking write-path `pg` pool (`@tablr/db` `createPgSqlPool`)                        |
| Client total (`LHS`)         |                          `10` |                      `40` | `1 × (5 + 5) = 10` / `4 × (5 + 5) = 40`                                             |
| `PGBOUNCER_MAX_CLIENT_CONN`  |                         `500` |                     `500` | `MAX_CLIENT_CONN: "500"` in `docker-compose.yml` (`40 <= 500`, headroom `460`)      |
| `PGBOUNCER_SERVER_POOL_SIZE` |                          `25` |                      `25` | `DEFAULT_POOL_SIZE: "25"` (+ `RESERVE_POOL_SIZE: "5"` burst = `30` worst-case)      |
| `DB_RESERVED_CONNECTIONS`    |                          `20` |                      `20` | Covers admin, migrations, sweeper, and `RESERVE_POOL_SIZE` (`5`) locally            |
| Server total (`LHS`)         |                          `45` |                      `45` | `25 + 20 = 45` (worst-case with reserve pool: `50`)                                 |
| `DB_MAX_CONNECTIONS`         |                         `100` |                     `100` | Verified locally via `SHOW max_connections;` (`45 <= 100`)                          |
| Local warning                |                             — |                         — | Direct benchmark `pool=80` + idle PgBouncer (`25`) hit `too many clients` (> `100`) |

> Locally, the `perf` profile currently points Prisma directly at `postgres:5432` with `connection_limit=5` (`20` backends across 4 replicas). When booking writes go live in M4.4+, route app traffic through PgBouncer (`:6432`, `pgbouncer=true` on Prisma URL).

## Recommended production values

Adjust to actual database vCPUs and RAM; keep PostgreSQL `max_connections` conservative and let PgBouncer multiplex thousands of short transactions.

| Tier                                      | `APP_REPLICAS` | `PRISMA_POOL_SIZE` | `PG_POOL_SIZE` | Client total | `PGBOUNCER_MAX_CLIENT_CONN` | `PGBOUNCER_SERVER_POOL_SIZE` (incl. reserve) | `DB_RESERVED_CONNECTIONS` | `DB_MAX_CONNECTIONS` |
| ----------------------------------------- | -------------: | -----------------: | -------------: | -----------: | --------------------------: | -------------------------------------------: | ------------------------: | -------------------: |
| **Small / Staging** (2 vCPU DB)           |            `4` |                `5` |            `5` |         `40` |                       `500` |                                         `20` |                      `25` |                `100` |
| **Wave 1 Launch** (8 vCPU primary)        |           `12` |                `5` |           `10` |        `180` |                     `1,000` |                                         `40` |                      `40` |                `200` |
| **Wave 2 Peak** (16+ vCPU + read replica) |           `40` |                `5` |           `10` |        `600` |                     `2,000` |                                         `80` |                      `60` |                `300` |

Recommended worker reserve breakdown (Wave 1 `DB_RESERVED_CONNECTIONS = 40`):

- Sweeper workers (2 replicas × `2` conns): `4`
- Outbox relay workers (2 replicas × `4` conns): `8`
- Integrity / retention / migration jobs: `8`
- Admin / ops / `superuser_reserved_connections`: `10`
- Monitoring & replication headroom: `10`

### Required runtime settings with PgBouncer

- Always use `POOL_MODE = transaction` and Prisma query param `pgbouncer=true`.
- Never use session-level `SET` — `withBookingTransaction` sends `BEGIN; SET LOCAL ...;` in a single simple-protocol round-trip so timeouts reset on transaction end.
- Keep `DEFAULT_POOL_SIZE` close to `2–4 × DB vCPUs` for OLTP row-lock workloads rather than scaling raw Postgres backends linearly with web pods.
