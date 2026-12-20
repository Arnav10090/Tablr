# Tablr engineering conventions

- Follow `docs/PRD.md` (the PRD wins over any prompt if they conflict); deliver P0 scope before P1 and omit P2.
- Use pnpm workspaces, TypeScript strict mode, small typed modules, and Zod at API boundaries.
- Never edit an already-applied migration; always add a new migration.
- Never weaken, skip, or delete tests, performance targets, the JS budget, or CI checks to make something pass. If a target cannot be met, say so and explain.
- Store money as integer paise and timestamps in UTC; render times in Asia/Kolkata.
- Mutations require `Idempotency-Key`; inventory writes must be atomic and transactional with locking.
- Booking transitions go through one state-machine module and append immutable `BookingEvent` rows.
- Keep public routes server-rendered and indexable; private routes must be noindex.
- Never log PII or commit secrets. Read configuration from validated environment variables.
- Write focused tests alongside features; use small conventional commits.
- Record PRD-silent decisions in `docs/DECISIONS.md` and update `docs/BUILD_PLAN.md`, `docs/PROGRESS.md`, and `docs/DECISIONS.md` at each checkpoint with actual command output summaries.
