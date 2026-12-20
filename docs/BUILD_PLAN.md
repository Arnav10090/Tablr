# Build plan

P0 requirement coverage is mapped to milestones below. Checkboxes track completion at requirement level; implementation in M0/M1 provides foundation/data support and does not claim later feature delivery.

## Milestones

- [x] **M0 Foundation** — Workspace, tooling, CI, containers, tokens, base layout, health endpoint, error handling, structured logging, validated config and feature flags. All workflow commands passed through `pnpm ci:local`; GitHub-hosted execution is pending a remote.
- [x] **M1 Data and seed** — Core PRD entities, PostgreSQL schema/migrations, deterministic seed for 3 cities and 60 fictional restaurants with inventory and related content; integrity and idempotency integration tests pass locally.
- [ ] **M2 Discovery — ready for review** — Search, SQL availability, filters/sorts, URL state, autocomplete, SEO city/cuisine pages, sitemap/robots and Playwright/axe coverage are implemented. Remaining gaps are listed below; M3 has not started.
- [ ] **M3 Restaurant page** — Public restaurant details, booking widget, offers, reviews, policies and structured data.
- [ ] **M4 Booking engine** — Slot generation, holds, idempotency, booking state machine and concurrency safety.
- [ ] **M5 Checkout/payments** — Offer rules, deposits, payment adapter, messages and confirmation.
- [ ] **M6 Booking management** — My Bookings, modify/cancel, reminders and Table Promise.
- [ ] **M7 Partner dashboard** — Onboarding, inventory, reservation book and operations.
- [ ] **M8 Reviews/admin** — Verified reviews, moderation, admin, audit and RBAC.
- [ ] **M9 Hardening** — Accessibility, performance, security, analytics and runbooks.

## P0 requirements by milestone

- **M0/M1 platform groundwork**
- [ ] ACC-01, ACC-03, ACC-04, ACC-05, ACC-07, ACC-09
- [ ] DIS-01, DIS-02, DIS-03, DIS-04, DIS-05, DIS-07, DIS-08, DIS-09, DIS-10
- [ ] RES-01, RES-02 (launch photo menus), RES-03, RES-04, RES-05, RES-06, RES-08, RES-10
- [ ] BK-01, BK-02, BK-03, BK-04, BK-05, BK-06, BK-07, BK-08, BK-09, BK-10, BK-11, BK-12
- [ ] PAY-01 (P0 types), PAY-02, PAY-03, PAY-04, PAY-05, PAY-06, PAY-07, PAY-08, PAY-09
- [ ] MNG-01, MNG-02, MNG-03, MNG-04, MNG-05, MNG-07
- [ ] CHK-01, CHK-02, CHK-05
- [ ] REV-01, REV-02, REV-03, REV-05, REV-06, REV-07
- [ ] PER-04
- [ ] PTR-01, PTR-02, PTR-03, PTR-04, PTR-05, PTR-06, PTR-07, PTR-09, PTR-11, PTR-12, PTR-13
- [ ] ADM-01, ADM-02, ADM-03, ADM-04, ADM-05, ADM-07, ADM-09
- [ ] SUP-01, SUP-02, SUP-03
- [ ] NTF-01, NTF-02, NTF-03, NTF-04

## M0/M1/M2 verification checkpoint

`pnpm ci:local` completed with exit code 0 after recreating only `tablr_ci_local`. Output summary: frozen install succeeded; typecheck and lint exited 0; Prettier said “All matched files use Prettier code style!”; no-op scan checked 5 manifests; audit said “No known vulnerabilities found”; the CI run's secret scan checked 95 tracked files and full Git history; unit tests passed (5 files, 13 tests); Prisma validated; all 7 migrations applied; seed ran twice and reported 3 cities/60 outlets each time; integration tests passed (1 file, 12 tests); production build generated 11 routes; Playwright passed 12 tests including dish/collection search, URL crawlability/noindex, 20-sample p95 gates and axe on home/search/city; JS budget was 112,525 gzip bytes of 174,080; parity check said all 18 commands match.

After the final M2 commit, `pnpm secret:scan` exited 0 with “Secret scan passed: 100 tracked files and full Git history checked.”

CI requirements and local gates are complete. GitHub Actions has not run because no Git remote is configured in this workspace. M0 is complete against local CI parity; obtain the first hosted run when publishing the repository.

### Discovery requirement status

| Requirement            | Status   | Evidence / remaining work                                                                                                                                                                                 |
| ---------------------- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| DIS-01                 | Partial  | City selector, search, shortcuts, trending, offers, collections and browser-local recently viewed are present. The upcoming-booking card is a signed-out placeholder until account/booking work exists.   |
| DIS-02                 | Complete | Search/autocomplete cover restaurant, cuisine, dish, locality and collection names with FTS/trigram typo tolerance and common Hinglish aliases. Playwright checks the 20-request autocomplete p95 budget. |
| DIS-03                 | Complete | SQL availability filters by city/date/time/party size and returns the next three slots; Playwright date/party-size test passes.                                                                           |
| DIS-04                 | Complete | Cuisine, price, rating, distance, offer and amenity filters are in URL-backed search.                                                                                                                     |
| DIS-05                 | Complete | Relevance, rating, distance, price, popularity and offer sorts are supported by the service and API.                                                                                                      |
| DIS-06 (P1)            | Open     | Map and clustered pins are not included in this P0 review checkpoint.                                                                                                                                     |
| DIS-07                 | Complete | Cards include local image, name, cuisines, locality, approximate city-center distance, rating and count, cost, offer, next slots and wishlist control.                                                    |
| DIS-08                 | Complete | 20 item URL-backed pagination, a route loading skeleton and Next/browser scroll restoration on Back are present.                                                                                          |
| DIS-09                 | Complete | Empty state and relaxed-filter suggestions render; Playwright covers the empty state.                                                                                                                     |
| DIS-10                 | Complete | Search/filter state is URL-backed, canonical metadata is present, and filter combinations are noindex. Shareable URL Playwright test passes.                                                              |
| SEO city/cuisine pages | Complete | Server-rendered city and cuisine landing pages, sitemap and robots routes are present; axe covers city landing page.                                                                                      |

### Required database invariants and exact test names

| Invariant                                               | Proving test                                                              |
| ------------------------------------------------------- | ------------------------------------------------------------------------- |
| Overfilled slot rejected                                | `rejects overfilled slot inventory`                                       |
| Held plus booked above total plus tolerance rejected    | `rejects held plus booked covers above total plus overbooking tolerance`  |
| Online party size 0 rejected                            | `rejects online party size outside 1..20`                                 |
| Online party size 21 rejected                           | `rejects online party size 21`                                            |
| Negative money rejected                                 | `rejects negative currency amounts`                                       |
| Money columns are integer paise                         | `stores paise money fields as PostgreSQL integers`                        |
| Duplicate booking idempotency key per user rejected     | `rejects duplicate booking idempotency keys for one user`                 |
| BookingEvent UPDATE rejected                            | `rejects BookingEvent UPDATE and DELETE for the application connection`   |
| BookingEvent DELETE rejected                            | `rejects BookingEvent UPDATE and DELETE for the application connection`   |
| Duplicate SlotInventory (outlet, date, time) rejected   | `rejects duplicate outlet slot inventory`                                 |
| Booking status enum exactly matches PRD 14.2            | `keeps the booking status enum exactly aligned with PRD 14.2`             |
| Inventory generation is idempotent                      | `is idempotent by using the unique slot key and conflict-safe inserts`    |
| Inventory generation skips held or booked dates         | `does not modify a date with %s inventory covers` (held and booked cases) |
| IST conversion works with 30-minute intervals           | `converts IST to UTC and supports a 30-minute cadence`                    |
| Overnight IST conversion works with 60-minute intervals | `handles an overnight IST service with a 60-minute cadence`               |
| Holiday/blocked dates are skipped                       | `does not generate inventory on a holiday or blocked date`                |

The invariant and generator tests are in `packages/db/tests/integration/schema.integration.test.ts` and `packages/db/tests/slot-inventory-generator.test.ts`. Schema relationships and invariants are in `docs/SCHEMA.md`; query plan and performance targets are in `docs/PERF.md`.

## Deviations and open questions

- M2 is ready for review. DIS-01's upcoming-booking card is a signed-out placeholder because account and booking data are not available until later milestones. DIS-06 is P1 and omitted under the P0-first convention.
- Wishlist and recently viewed are browser-local. Upcoming bookings require the later account/booking work.
- Search distance currently uses a city-center coordinate approximation; there is no geospatial index or map view.
- End-to-end p95 has not been measured under representative production load. `docs/PERF.md` records the seeded SQL plan and performance targets.
- GitHub Actions is configured but cannot be triggered from this workspace because no remote is configured. The exact command parity and full local workflow passed.
- Prisma 6 prints a deprecation notice for `package.json#prisma`; migration to `prisma.config.ts` remains open before Prisma 7.
