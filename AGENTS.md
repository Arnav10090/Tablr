# Tablr engineering conventions

- Follow `docs/PRD.md`; deliver P0 scope before P1 and omit P2.
- Use pnpm workspaces, TypeScript strict mode, small typed modules, and Zod at API boundaries.
- Store money as integer paise and timestamps in UTC; render times in Asia/Kolkata.
- Mutations require idempotency keys; inventory writes must be atomic and transactional.
- Booking transitions go through one state machine and append immutable booking events.
- Keep public routes server-rendered and indexable; private routes must be noindex.
- Never log PII or commit secrets. Read configuration from validated environment variables.
- Write focused tests alongside features; use conventional commit messages.
- Record PRD-silent decisions in `docs/DECISIONS.md` and track work in `docs/BUILD_PLAN.md`.
