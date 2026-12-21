<div align="center">

# Tablr

**Every good table is one tap away — and every restaurant fills the tables it wants to fill.**

Restaurant discovery, strongly consistent table reservations, and transparent dining offers for India (web-first).

<p>
  <img src="https://img.shields.io/badge/Next.js-15-000000?style=flat-square&logo=next.js&logoColor=white" alt="Next.js 15" />
  <img src="https://img.shields.io/badge/React-19-149ECA?style=flat-square&logo=react&logoColor=white" alt="React 19" />
  <img src="https://img.shields.io/badge/TypeScript-5.7_strict-3178C6?style=flat-square&logo=typescript&logoColor=white" alt="TypeScript 5.7" />
  <img src="https://img.shields.io/badge/PostgreSQL-16-4169E1?style=flat-square&logo=postgresql&logoColor=white" alt="PostgreSQL 16" />
  <img src="https://img.shields.io/badge/Prisma-6.19-2D3748?style=flat-square&logo=prisma&logoColor=white" alt="Prisma 6.19" />
  <img src="https://img.shields.io/badge/Redis-7-DC382D?style=flat-square&logo=redis&logoColor=white" alt="Redis 7" />
  <img src="https://img.shields.io/badge/pnpm-10_workspaces-F69220?style=flat-square&logo=pnpm&logoColor=white" alt="pnpm 10" />
</p>

<p>
  <a href="#quick-start">Quick Start</a> ·
  <a href="#architecture">Architecture</a> ·
  <a href="#roadmap">Roadmap</a> ·
  <a href="#commands">Commands</a> ·
  <a href="#engineering-guarantees">Guarantees</a> ·
  <a href="#documentation">Docs</a>
</p>

</div>

---

## Overview

Tablr is a modular-monolith booking platform built with **availability you can trust**, **transparent offers**, and **strict transactional integrity**:

- **Live Discovery & SEO** — Server-rendered city, cuisine, search, and restaurant pages with PostgreSQL full-text + `pg_trgm` typo-tolerant search, Haversine distance filtering with 2-decimal location privacy, Bayesian recency-weighted ratings (`REV-06`), and schema.org JSON-LD.
- **PostgreSQL-Authoritative Booking Engine** — Zero-Redis-dependency inventory consistency powered by conditional `UPDATE`s, a single TypeScript state machine mirrored by PostgreSQL triggers (`booking_transition_allowed`), append-only `BookingEvent` history, transactional outbox, and PgBouncer transaction pooling.
- **Exact Money & Time** — All currency is stored and calculated as **integer paise** (INR, zero floating-point math); all instants are stored in **UTC** and rendered in **`Asia/Kolkata` (IST)**, with every timing decision governed strictly by the database clock.
- **Verified Quality Bar** — Vitest unit & integration suites (including concurrency races and randomized invariant property tests), Playwright E2E + axe accessibility checks, strict schema-drift detection, secret scanning, and a 170 KiB gzip home JS budget.

---

## Quick Start

### Prerequisites

- **Node.js** 22+
- **pnpm** 10+
- **Docker** (PostgreSQL 16, Redis 7, and optional PgBouncer pooler)

### Local Setup

```bash
pnpm install --frozen-lockfile
docker compose up -d postgres redis
pnpm db:migrate:deploy
pnpm db:seed
pnpm dev
```

Open **http://localhost:3000**.

> To run with **PgBouncer transaction pooling** (`pool_mode = transaction` on port `6432`):
>
> ```bash
> docker compose --profile pooler up -d pgbouncer
> ```

---

## Architecture

```mermaid
flowchart LR
  Diner["Diner (Browser / PWA)"] --> Web["@tablr/web (Next.js 15)"]
  Web -->|"Search list cache (TTL <= 30s)"| Redis["Redis 7 (optional)"]
  Web -->|"Reads & live slots (no-store)"| PgBouncer["PgBouncer (:6432, transaction mode)"]
  Web --> Engine["@tablr/booking-engine (pure TS + SqlClient)"]
  Sweeper["Hold Sweeper Worker"] --> Engine
  Engine -->|"BEGIN; SET LOCAL ...;"| PgBouncer
  PgBouncer --> Postgres["PostgreSQL 16 (source of truth)"]
```

### Repository Structure

```text
Tablr/
├── apps/
│   └── web/                    # Next.js 15 App Router UI, SSR pages, /api/v1 routes, Playwright E2E
├── packages/
│   ├── booking-engine/         # Driver-agnostic state machine, reservation, holds, reclaim, integrity
│   ├── config/                 # Zod-validated env config, connection budget checks & feature flags
│   ├── db/                     # Prisma 6.19 schema, 15 SQL migrations, pg adapter, seeds & sweeper worker
│   └── ui/                     # Shared design tokens and UI primitives
├── perf/                       # k6 load test suite (realistic, stress, diverse 5,500-query), Nginx LB config
├── scripts/                    # CI parity, schema drift, JS budget, secret scan, ESLint rules, test matrix
└── docs/                       # PRD, architecture, booking engine design, benchmarks, decisions & runbooks
```

---

## Engineering Guarantees

| Guarantee               | How it is enforced                                                                                                            |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| **No double-booking**   | Single conditional `UPDATE` on `SlotInventory` enforcing `LEAST(onlineCap, totalCovers + overbookingTolerance)` under lock    |
| **No terminal drift**   | `Booking_state_machine_guard` v2 freezes all 31 non-`updatedAt` columns on terminal rows; `booking_transition_allowed` in SQL |
| **Append-only history** | `BookingEvent` trigger rejects `UPDATE`/`DELETE`; deferred commit triggers require matching mutation events                   |
| **Refund safety**       | `Refund_ceiling_guard` locks `Payment FOR UPDATE`, checks status & `bookingId` match, enforces positive paise and sum cap     |
| **PgBouncer safe**      | Transactions send `BEGIN; SET LOCAL ...;` in one round-trip (never session-level `SET`); timeouts reset on commit             |
| **Exact UTC clock**     | SQL uses `timezone('UTC', now())::timestamp(3)`; `pg-adapter` parses/encodes OID `1114` strictly as UTC on non-UTC hosts      |
| **Location privacy**    | Shareable URLs, cache keys, and cached SQL round coordinates to 2 decimals (~1 km); logs redact PII & coordinates             |
| **Zero forbidden deps** | `@tablr/booking-engine` has zero runtime dependencies — guarded by `forbidden-imports.test.ts` and custom ESLint rules        |

---

## Performance Snapshot

Measured on `tablr_scale` (**8 cities · 4,000 live outlets · 5.04M `SlotInventory` rows**, `fillfactor = 75`, single 12-CPU laptop):

| Workload                                    | Key Metric                                                 | Result                     |
| ------------------------------------------- | ---------------------------------------------------------- | -------------------------- |
| Home initial JS (gzip)                      | Budget `<= 174,080` bytes (170 KiB)                        | **`112,525` bytes**        |
| Cold-path search, 4 replicas (50 VUs)       | Target `p95 < 300 ms` (`DISABLE_SEARCH_CACHE=true`)        | **`286.96 ms`**            |
| `50 × 5` counter-only (batched `SET LOCAL`) | Single conditional `UPDATE` (`fillfactor = 75`, HOT 96.4%) | **`1,227.7 txn/s`**        |
| `200 × 50` full-tx (PgBouncer `pool=25`)    | Target `p95 <= 800 ms`, `55P03 < 1%`                       | **`p95 370.00 ms` (0%)**   |
| Viral slot 30 s (200 workers, PgBouncer)    | 1 slot, cap 30, party 1–4, hold + release loops            | **`98.7 holds/s` (0 err)** |
| Live availability + 500 mixed holds         | `EXPLAIN` (`SlotHold_inventory_active_idx`)                | **`0.236 ms`**             |

> Hot-query cache results, diverse-query miss bottlenecks, rejection benchmarks, and full caveats are reported honestly in [docs/PERF.md](docs/PERF.md).

---

## Commands

### Development & Database

| Command                   | Purpose                                                                      |
| ------------------------- | ---------------------------------------------------------------------------- |
| `pnpm dev`                | Start the Next.js development server                                         |
| `pnpm build`              | Build the production `@tablr/web` bundle                                     |
| `pnpm db:migrate:deploy`  | Apply Prisma/SQL migrations                                                  |
| `pnpm db:seed`            | Deterministic dev seed (3 cities, 60 outlets, 30 days inventory)             |
| `pnpm db:seed:scale`      | Scale seed (8 cities, 4,000 outlets, 5.04M slots) — manual / weekly workflow |
| `pnpm db:inventory`       | Generate a rolling slot inventory window (1–90 days)                         |
| `pnpm db:inventory:prune` | Prune unreferenced expired `SlotInventory` rows in bounded batches           |
| `pnpm worker:sweeper`     | Run the expired-hold background sweeper worker                               |

### Quality, Security & Tests

| Command                   | Purpose                                                                        |
| ------------------------- | ------------------------------------------------------------------------------ |
| `pnpm ci:local`           | Recreate `tablr_ci_local`, start PgBouncer, and run all 19 GitHub CI checks    |
| `pnpm typecheck`          | Type-check all workspaces and validate Prisma schema                           |
| `pnpm lint`               | ESLint 9 flat config incl. custom `tablr/no-direct-booking-status-update` rule |
| `pnpm format:check`       | Verify Prettier formatting across the repo                                     |
| `pnpm test`               | Vitest unit test suite                                                         |
| `pnpm test:integration`   | Sequential PostgreSQL integration, concurrency, and property tests             |
| `pnpm e2e`                | Playwright E2E and axe accessibility checks (`retries: 0`)                     |
| `pnpm check:schema-drift` | Diff migrations against `prisma/schema.prisma` using a shadow database         |
| `pnpm check:js-budget`    | Enforce the 170 KiB gzip home initial JS budget                                |
| `pnpm check:ci-parity`    | Ensure `.github/workflows/ci.yml` matches `scripts/ci-commands.json`           |
| `pnpm secret:scan`        | Scan tracked files and Git history for secrets                                 |
| `pnpm test:matrix`        | Run all suites and regenerate [docs/TEST_MATRIX.md](docs/TEST_MATRIX.md)       |

---

## Roadmap

| Milestone                  | Status    | Highlights                                                                                       |
| -------------------------- | --------- | ------------------------------------------------------------------------------------------------ |
| **M0 Foundation**          | Complete  | Monorepo, tooling, CI parity, containers, design tokens, logging, validated config               |
| **M1 Data & Seed**         | Complete  | Core PRD schema, SQL constraints, append-only `BookingEvent`, deterministic seed                 |
| **M2 Discovery**           | Complete  | Search, SQL availability, Redis list cache (`<= 30s`), `fillfactor = 75`, retention, geo privacy |
| **M3 Restaurant Page**     | Complete  | SSR detail page, lightbox, menu viewer, live widget, Bayesian rating, JSON-LD, trust badges      |
| **M4.1–M4.2 Booking Core** | Complete  | Hardened schema (14 migrations), state machine, `tx.ts`, reservation primitives, benchmarks      |
| **M4.2b–M4.3 Hold Engine** | In review | Migration `20261221050000`, batched `SET LOCAL`, hold lifecycle, reclaim, sweeper, property test |
| **M4.4–M9**                | Planned   | Auth & HTTP routes, idempotency, payments, modify/cancel, partner & admin consoles, hardening    |

---

## CI & Workflows

- **[`.github/workflows/ci.yml`](.github/workflows/ci.yml)** runs on every `push` and `pull_request` with PostgreSQL 16 and Redis 7 service containers, Gitleaks secret scanning (`fetch-depth: 0`), `pnpm install --frozen-lockfile`, typecheck, lint, format, noop-script check, high-severity audit, unit tests, Prisma validation, shadow-DB schema drift check, migrations, double idempotent seed, integration tests, build, Playwright E2E + axe, JS budget, and CI parity (`19/19`).
  - _CI honesty:_ Hosted CI does **not** provision a PgBouncer service container, so `set_local_does_not_leak (PgBouncer transaction pooling)` is marked `local-only (PgBouncer)` in [docs/TEST_MATRIX.md](docs/TEST_MATRIX.md) and runs locally via `pnpm ci:local`.
- **[`.github/workflows/scale-seed.yml`](.github/workflows/scale-seed.yml)** runs on manual dispatch and weekly (`0 20 * * 6` UTC / Sunday 01:30 IST).
- **[`.github/workflows/inventory-retention.yml`](.github/workflows/inventory-retention.yml)** runs daily off-peak (03:00 IST) when `DATABASE_URL` is configured.
- See [docs/RELEASE.md](docs/RELEASE.md) for recommended branch protection settings.

---

## Documentation

| Document                                         | Purpose                                                              |
| ------------------------------------------------ | -------------------------------------------------------------------- |
| [docs/PRD.md](docs/PRD.md)                       | Authoritative Product Requirements Document                          |
| [docs/BOOKING_ENGINE.md](docs/BOOKING_ENGINE.md) | M4 booking engine design, state machine, locking, and recovery flows |
| [docs/SCHEMA.md](docs/SCHEMA.md)                 | Database schema diagram, enforced constraints, and time handling     |
| [docs/CONNECTIONS.md](docs/CONNECTIONS.md)       | PostgreSQL & PgBouncer connection-budget formulas and sizing         |
| [docs/PERF.md](docs/PERF.md)                     | Discovery, cold-path, contention, rejection, and viral benchmarks    |
| [docs/DECISIONS.md](docs/DECISIONS.md)           | Architecture decisions, PRD deviations, and open questions           |
| [docs/BUILD_PLAN.md](docs/BUILD_PLAN.md)         | P0 requirement coverage mapped by milestone                          |
| [docs/PROGRESS.md](docs/PROGRESS.md)             | Chronological milestone log and actual verification outputs          |
| [docs/TEST_MATRIX.md](docs/TEST_MATRIX.md)       | Generated catalog of every unit, integration, and E2E test           |
| [docs/RELEASE.md](docs/RELEASE.md)               | Release checklist and branch protection recommendations              |
| [AGENTS.md](AGENTS.md)                           | Engineering conventions for contributors and coding agents           |

---

<div align="center">
  <sub>Built for reliable Indian dining reservations · Private repository</sub>
</div>
