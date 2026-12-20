# Tablr: Product Requirements Document

Restaurant discovery, table reservation and dining offers platform (web first)

Version 1.0 · Draft for stakeholder review · December 20, 2026 · Owner: Consumer Product

## 1. Document control

| Field            | Detail                                                                                                                                                |
| ---------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| Product          | Tablr (working name, placeholder pending brand review)                                                                                                |
| Category         | Restaurant discovery, table reservations, dining deals and in-venue bill payment                                                                      |
| Platforms        | Responsive web and installable PWA at launch; native Android and iOS apps in Phase 3 on the same APIs                                                 |
| Launch geography | India. Wave 1: Mumbai, Delhi NCR, Bengaluru, Pune, Hyderabad. Wave 2: Chennai, Kolkata, Ahmedabad and Tier-2 cities such as Nagpur, Indore and Jaipur |
| Audience         | Product, Engineering, Design, Data, Supply and Sales, Operations and Support, Finance, Legal, Marketing                                               |
| Status           | Draft v1.0 for review                                                                                                                                 |
| Requirement IDs  | Each requirement has an ID (for example BK-04) and a priority: P0 = launch-blocking, P1 = fast follow, P2 = later                                     |

Note on benchmarks: District by Zomato is used as a reference for familiar patterns (dining discovery, table booking, deals, paying the bill in-app, one app for dining, movies and events). Every number in this document is a planning assumption to be validated, not a statement about any competitor’s performance.

## 2. Executive summary

Tablr helps people find a restaurant that fits an occasion, see real-time table availability, book in under a minute, unlock verified offers and pay the bill at the venue with the discount applied. For restaurants it replaces phone calls, WhatsApp threads and paper registers with a lightweight table-management and demand tool, and shows them measurable incremental covers.

It is a two-sided marketplace. Restaurants are the scarcer side, so the launch strategy is supply quality first: accurate inventory, live slots and trustworthy offers. Demand follows from strong discovery and a booking flow that does not fail on the night.

Three bets define version 1:

1. **Availability you can trust.** Every slot shown is a slot the restaurant has confirmed. Target: fewer than 1% of confirmed bookings fail because the restaurant could not seat the guest.
2. **Offers without friction.** Pre-booked and pay-at-venue deals with automatic, verifiable redemption and no counter disputes.
3. **Fewer no-shows.** Reminders, one-tap rescheduling and optional deposits for high-demand slots protect restaurant revenue.

## 3. Problem statement

### 3.1 Diner problems

- Discovery is noisy. A star rating does not say which place suits a birthday, a business lunch or a first date, and photos and menus are often out of date.
- Booking by phone is slow and often unanswered at peak hours. Walk-ins risk long waits, especially on weekends.
- Offers are confusing. Terms are hidden and redemption is disputed at the counter.
- There is no single place to see upcoming reservations, get reminders and change plans easily.

### 3.2 Restaurant problems

- Reservations are scattered across phone calls, Instagram DMs, WhatsApp and walk-ins, which causes double bookings.
- No-shows and late cancellations leave tables empty at the most valuable times.
- Marketing and discount spend is hard to attribute. Owners cannot tell which guests were incremental.
- Guest data (repeat rate, party size, preferences) is rarely captured.

### 3.3 Opportunity

Dining out is frequent, social and high intent. Smartphone and UPI adoption make deposits and pay-at-venue flows easy. Tier-2 cities are underserved by structured reservations, and many independent restaurants have never used a booking tool. A reliable, simple product can win both sides.

## 4. Vision, goals and non-goals

**Vision:** every good table is one tap away, and every restaurant fills the tables it wants to fill.

| ID  | Goal                   | Measure (to validate)                                                                                               |
| --- | ---------------------- | ------------------------------------------------------------------------------------------------------------------- |
| G1  | Fast, reliable booking | Slot-to-confirmation conversion at least 85%; median booking time 60 seconds or less                                |
| G2  | Supply liquidity       | At least 3,000 live bookable restaurants in Wave 1 within 6 months; at least 70% show an open slot on peak evenings |
| G3  | Cut no-shows           | No-show rate 8% or less, measured against each partner’s baseline captured at onboarding                            |
| G4  | Repeat usage           | 30-day repeat booking rate at least 25% among users with a completed visit                                          |
| G5  | Partner value          | At least 60% of partners active in the dashboard weekly; partner NPS at least 40                                    |
| G6  | Trust                  | Booking-related support contacts 3% of bookings or fewer; refunds settled within promised SLA                       |

### Non-goals for version 1

- Food delivery, takeaway or cloud-kitchen discovery.
- Movie, event or activity ticketing.
- Replacing a restaurant’s POS or building a full POS.
- In-seat menu ordering (considered for Phase 3).
- Social-network features (follower graphs, feeds).
- Markets outside India.

## 5. Success metrics

**North Star: Verified Completed Visits per week.** A visit counts when a confirmed booking is checked in (QR scan, host confirmation or bill payment through the platform).

| Area        | Metric                             | Month 6 target                               | Month 12 target      |
| ----------- | ---------------------------------- | -------------------------------------------- | -------------------- |
| Acquisition | Weekly unique visitors             | 400K                                         | 1.5M                 |
| Activation  | New users who book within 7 days   | 12%                                          | 18%                  |
| Conversion  | Search to restaurant view          | 45%                                          | 50%                  |
| Conversion  | Restaurant view to slot selected   | 30%                                          | 35%                  |
| Conversion  | Slot selected to confirmed booking | 85%                                          | 90%                  |
| Quality     | Booking honored by restaurant      | 99%                                          | 99.5%                |
| Quality     | Diner no-show rate                 | 10%                                          | 8%                   |
| Retention   | 30-day repeat booking rate         | 20%                                          | 25%                  |
| Revenue     | Net revenue per completed visit    | Break-even on contribution margin by month 9 | Positive and growing |
| Partner     | Weekly active partners             | 55%                                          | 65%                  |

**Guardrail metrics** (must not regress): p95 page load, booking API error rate, support contact rate, refund rate, fraud and fake-review rate, partner churn, rating of the booking experience.

## 6. Users and personas

| Persona                                | Profile                                                                         | Jobs to be done                                                                               |
| -------------------------------------- | ------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| Aarav, 27, young professional          | Eats out 2 to 3 times a week with friends, price aware, uses UPI for everything | Find a trendy place for a group tonight; lock a table without calling; get a good deal        |
| Meera, 38, family organizer            | Plans weekend lunches with kids and grandparents                                | Find family-friendly, accessible, vegetarian-friendly places; book for 6 to 10; avoid waiting |
| Rohan, 45, business host               | Hosts clients and team lunches                                                  | Book a quiet, reliable venue; get confirmation and an invoice for expenses                    |
| Neha, 34, restaurant manager           | Runs front of house at a 60-seat restaurant                                     | See today’s reservations at a glance; stop no-shows; run offers that fill slow slots          |
| Sanjay, 29, support agent              | Resolves booking issues                                                         | Find a booking fast; contact the venue; refund or rebook with the right permissions           |
| Priya, 31, content and curation editor | Curates collections and verifies listings                                       | Keep listings accurate; publish collections; moderate reviews                                 |

## 7. Competitive landscape and differentiation

| Player                               | Strengths                                                                                                     | Gaps we can exploit                                              |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| District by Zomato                   | Large restaurant database, strong brand, one app for dining, movies and events, deals and in-app bill payment | Broad product focus; booking experience varies by venue and city |
| Dineout (Swiggy)                     | Established reservation and pay-the-bill offers                                                               | Smaller Tier-2 depth in many cities                              |
| EazyDiner                            | Premium dining focus, concierge style service                                                                 | Narrower audience                                                |
| Google Maps and direct booking links | Ubiquitous, zero acquisition cost                                                                             | No unified offers, no partner tooling, fragmented experience     |
| Phone, WhatsApp, walk-in             | Habit                                                                                                         | Slow, error prone, no data                                       |

**Differentiators:**

1. **Table Promise.** If a confirmed booking is not honored, the diner is compensated and rebooked. This is only possible because slots are partner-confirmed.
2. **Transparent offers.** Terms shown before booking; no counter disputes.
3. **Tier-2 depth.** Lightweight partner onboarding in under 15 minutes and vernacular support (English, Hindi, Marathi at launch).
4. **WhatsApp-first communication** for confirmations and reminders, with SMS and email fallback.
5. **Partner tooling** that is useful even without the marketplace: reservation book, guest notes, no-show tracking.

## 8. Scope and release plan

### Phase 1: MVP (months 0 to 4)

- Phone and email OTP login; profile; saved addresses.
- City-level discovery, search, filters, restaurant pages, photos and menus.
- Real-time slot availability and instant or request-based booking.
- Free bookings with offers; online payment for deposits and pre-paid deals.
- Booking management (modify, cancel), reminders, QR check-in.
- Partner dashboard (web): reservation book, slot and capacity setup, offers.
- Admin and ops console: onboarding, listing moderation, booking lookup, refunds.
- Ratings and reviews limited to verified visits.

### Phase 2: Growth (months 5 to 8)

- Pay-the-bill with discount via UPI at venue.
- Loyalty points and membership tiers.
- Collections and editorial content, personalized recommendations.
- Group bookings and corporate accounts with invoicing.
- POS and table-management integrations; waitlist.
- Partner promotions and sponsored placements.

### Phase 3: Expansion (months 9 to 14)

- Native Android and iOS apps.
- Pre-ordering and in-seat ordering pilots.
- Private dining and event enquiries.
- Additional languages and Wave 2 and Wave 3 cities.

## 9. Key user journeys

### Journey A: Plan and book (diner)

1. Diner lands on the home page, location detected or chosen (for example Nagpur).
2. Searches by cuisine, area or restaurant name, or taps an occasion shortcut (Date night, Family lunch, Rooftop, Live music).
3. Filters by date, time, party size, price, cuisine, rating and offers; sees only places with matching availability when a date is set.
4. Opens a restaurant page; reviews photos, menu, offers, rules, and live slots.
5. Selects slot and party size; chooses an offer; adds special requests (high chair, birthday, accessibility).
6. Logs in with OTP if not already; pays deposit if required.
7. Receives instant confirmation on screen, WhatsApp, SMS and email with a calendar file and map link.
8. Gets reminders at 24 hours and 2 hours with one-tap reschedule or cancel.

### Journey B: Modify or cancel

From My Bookings, diner changes time or party size (subject to availability and policy) or cancels. The refund and any fee are shown before confirmation. The restaurant is notified immediately and the slot returns to inventory.

### Journey C: Arrive, dine, pay

Diner shows a QR code or booking ID at the host stand. The host marks arrival. After the meal, the diner can pay the bill via UPI in the product with the offer applied, then rates the visit.

### Journey D: Partner day-to-day

Partner sets opening hours, tables and slot rules once, then manages a live reservation book, marks arrivals and no-shows, blocks slots, edits offers and reviews weekly performance.

## 10. Functional requirements

Requirements are grouped by module. Detailed acceptance criteria live in the delivery tickets; the tables below define scope, behavior and priority.

### 10.1 Accounts, onboarding and profile (ACC)

| ID     | Requirement                                                                                                                                        | Priority |
| ------ | -------------------------------------------------------------------------------------------------------------------------------------------------- | -------- |
| ACC-01 | Login with mobile number and OTP (6 digits, 5 minute expiry, 5 attempts maximum, resend after 30 seconds, rate limited per number, device and IP). | P0       |
| ACC-02 | Optional sign-in with Google; email OTP as fallback.                                                                                               | P1       |
| ACC-03 | Browsing, search and restaurant pages work without login. Login is required only at booking confirmation.                                          | P0       |
| ACC-04 | Profile fields: name, verified phone, email, date of birth (optional), dietary preference, preferred language.                                     | P0       |
| ACC-05 | Default city and saved locations; auto-detect with permission and a manual fallback.                                                               | P0       |
| ACC-06 | Saved co-diners (name and phone) to speed up group bookings.                                                                                       | P2       |
| ACC-07 | Self-serve account deletion and personal data export in line with the DPDP Act, 2023.                                                              | P0       |
| ACC-08 | Sessions: short-lived access tokens (15 minutes) with rotating refresh tokens; device list and log out of all devices.                             | P1       |
| ACC-09 | Separate, logged consent for terms, privacy policy, marketing and WhatsApp messaging.                                                              | P0       |

### 10.2 Discovery, search and filters (DIS)

| ID     | Requirement                                                                                                                                                                                                      | Priority |
| ------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- |
| DIS-01 | Home page: location selector, search bar, occasion shortcuts, trending near you, top offers, collections, recently viewed and an upcoming-booking card.                                                          | P0       |
| DIS-02 | Search across restaurant, cuisine, dish, locality and collection names with typo tolerance, Hinglish transliteration and autocomplete (p95 under 200 ms).                                                        | P0       |
| DIS-03 | Date, time and party-size selector. When set, results show only restaurants with at least one open slot in the chosen window and display the next available times.                                               | P0       |
| DIS-04 | Filters: cuisine, price band (cost for two), rating, distance, has offers, pure veg, alcohol served, outdoor seating, live music, family friendly, wheelchair accessible, pet friendly, parking, private dining. | P0       |
| DIS-05 | Sort options: relevance (default), rating, distance, price, popularity, offer value.                                                                                                                             | P0       |
| DIS-06 | Map view with clustered pins and search in the visible area.                                                                                                                                                     | P1       |
| DIS-07 | Result card: hero image, name, cuisines, locality, distance, rating and count, cost for two, best offer, next three slots, wishlist heart.                                                                       | P0       |
| DIS-08 | Paginated results (20 per page) with skeleton loaders and scroll position preserved on back navigation.                                                                                                          | P0       |
| DIS-09 | Empty-state handling: suggest relaxing filters, nearby localities and alternative times instead of a blank page.                                                                                                 | P0       |
| DIS-10 | Every search and filter state has a shareable, crawlable URL.                                                                                                                                                    | P0       |
| DIS-11 | Wishlist and saved collections synced to the account.                                                                                                                                                            | P1       |

### 10.3 Restaurant page (RES)

| ID     | Requirement                                                                                                                                                                                  | Priority |
| ------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- |
| RES-01 | Core content: name, gallery (at least 5 photos), cuisines, cost for two, rating, address, map and directions, opening hours, amenities, highlights, about text and the FSSAI license number. | P0       |
| RES-02 | Menu as photos at launch; structured menu with veg and non-veg markers, prices and a last-updated date later.                                                                                | P0 / P1  |
| RES-03 | Sticky booking widget with date, time, guests, live slots and applicable offers.                                                                                                             | P0       |
| RES-04 | Offers section with full terms visible before booking.                                                                                                                                       | P0       |
| RES-05 | Reviews summary: rating distribution, theme tags (food, service, ambience, value), recent and photo reviews, filters.                                                                        | P0       |
| RES-06 | Policies block: cancellation, deposit, dress code, children, outside food, maximum party size.                                                                                               | P0       |
| RES-07 | Similar and nearby restaurants.                                                                                                                                                              | P1       |
| RES-08 | schema.org structured data (Restaurant, AggregateRating, Review), canonical URLs and city and locality landing pages for SEO.                                                                | P0       |
| RES-09 | Share, save, and report a problem (permanently closed, wrong hours, wrong photos).                                                                                                           | P1       |
| RES-10 | Trust badges: Instant Confirmation, Table Promise, Verified Listing.                                                                                                                         | P0       |

### 10.4 Availability and booking (BK)

| ID    | Requirement                                                                                                                                                                                       | Priority |
| ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- |
| BK-01 | Slots are generated from partner-configured service periods, slot interval (15 or 30 minutes), turn time by party size and table inventory.                                                       | P0       |
| BK-02 | Booking modes per restaurant and slot: Instant Confirm; Request-based (partner must accept within 15 minutes, otherwise auto-expire and the diner is told). Waitlist is P2.                       | P0       |
| BK-03 | Party size 1 to 20 bookable online; larger groups go through an enquiry form.                                                                                                                     | P0       |
| BK-04 | Slot hold: when a diner proceeds to confirm, inventory is held for 8 minutes with a visible countdown; released on expiry, abandonment or payment failure.                                        | P0       |
| BK-05 | Booking creation is idempotent using a client-generated key; double taps and retries never create duplicates.                                                                                     | P0       |
| BK-06 | Confirmation: 8-character booking ID, QR code, summary and policies, shown on screen and sent via messages within 5 seconds.                                                                      | P0       |
| BK-07 | Special requests (200 characters plus tags such as birthday, high chair, accessibility), passed to the partner and clearly marked as requests, not guarantees.                                    | P0       |
| BK-08 | Abuse limits: at most 1 active booking per user for the same time window across restaurants, 10 active future bookings in total, 1 booking per restaurant per day unless the partner allows more. | P0       |
| BK-09 | Booking window: from 60 minutes before the slot (configurable) up to 30 days ahead (configurable per partner, maximum 90).                                                                        | P0       |
| BK-10 | Inventory decrement is strongly consistent. Overbooking is allowed only up to a partner-set tolerance (default 0).                                                                                | P0       |
| BK-11 | Availability changes by the partner reach the diner view within 5 seconds. List pages may use caches up to 30 seconds old; the confirmation step always reads live inventory.                     | P0       |
| BK-12 | If a slot is taken during checkout, show the nearest alternative times and similar restaurants.                                                                                                   | P0       |
| BK-13 | Book on behalf of someone else (guest name and phone).                                                                                                                                            | P1       |
| BK-14 | Large-group and corporate bookings with optional deposit and GST invoice.                                                                                                                         | P2       |
| BK-15 | Add to calendar (.ics and Google Calendar link).                                                                                                                                                  | P1       |

### 10.5 Offers, deposits and payments (PAY)

| ID     | Requirement                                                                                                                                                               | Priority |
| ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- |
| PAY-01 | Offer types: percentage off the food bill at the venue and pre-paid deal vouchers (P0); bank and card offers, cashback, complimentary items (P1).                         | P0 / P1  |
| PAY-02 | Offer configuration: validity dates, days and time windows, eligible slots, minimum spend, maximum discount cap, per-user limits, party-size bounds and stacking rules.   | P0       |
| PAY-03 | Redemption must be verifiable through QR check-in or in-product bill payment. Offers redeemed without verification are flagged for review.                                | P0       |
| PAY-04 | Optional refundable deposit per guest for peak slots (partner setting, default off, suggested range ₹100 to ₹1,000 per head), adjusted against the final bill.            | P0       |
| PAY-05 | Payments through a PCI DSS certified gateway: UPI (intent, collect, QR), cards, net banking and wallets. Card data never touches our servers.                             | P0       |
| PAY-06 | Payment lifecycle (created, pending, succeeded, failed, refunded) with idempotent webhooks, retries, timeout handling and a daily reconciliation job against the gateway. | P0       |
| PAY-07 | Automatic refunds to the original source per cancellation policy, with expected timelines shown (typically 1 to 3 working days for UPI and 5 to 7 for cards).             | P0       |
| PAY-08 | Transparent pricing: amounts shown inclusive of taxes; GST-compliant invoices for platform fees.                                                                          | P0       |
| PAY-09 | Restaurant settlements: scheduled payouts (T+2 for pre-paid deals), commission statements, and correct handling of GST and TDS or TCS as advised by Finance.              | P0       |
| PAY-10 | Promo codes and campaigns with budget caps, eligibility rules and abuse controls.                                                                                         | P1       |

### 10.6 Booking management and communication (MNG)

| ID     | Requirement                                                                                                                                                             | Priority |
| ------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- |
| MNG-01 | My Bookings with Upcoming, Past and Cancelled tabs, status chips and a detail page.                                                                                     | P0       |
| MNG-02 | Modify date, time or party size up to the cutoff (default 2 hours before) subject to availability; free of charge; up to 2 modifications per booking.                   | P0       |
| MNG-03 | Cancel with reason capture. Any fee and refund amount are shown before the diner confirms.                                                                              | P0       |
| MNG-04 | Restaurant-initiated cancellation or reschedule: diner is notified instantly with alternatives, receives a full refund and Table Promise compensation where applicable. | P0       |
| MNG-05 | Reminders at 24 hours and 2 hours; the 2-hour message has an I am coming button. Unconfirmed guests are flagged to the partner but not auto-cancelled.                  | P0       |
| MNG-06 | Share booking details with co-diners via a link.                                                                                                                        | P1       |
| MNG-07 | One-tap call and directions from the booking detail page.                                                                                                               | P0       |

### 10.7 Check-in, dining and bill payment (CHK)

| ID     | Requirement                                                                                                                           | Priority |
| ------ | ------------------------------------------------------------------------------------------------------------------------------------- | -------- |
| CHK-01 | Check-in by QR code scan; fallback by booking ID or phone number lookup on the partner dashboard.                                     | P0       |
| CHK-02 | Host sets booking status: Arrived, Seated, Completed or No-show, each with a timestamp. Diners can dispute a no-show within 48 hours. | P0       |
| CHK-03 | Pay the bill in-product (enter amount or scan the partner QR, offer applied automatically, UPI payment, receipt).                     | P1       |
| CHK-04 | Bill photo upload for cashback offers with OCR and manual review of exceptions.                                                       | P2       |
| CHK-05 | Post-visit prompt for rating 2 hours after the expected end time.                                                                     | P0       |

### 10.8 Reviews and ratings (REV)

| ID     | Requirement                                                                                                                                       | Priority |
| ------ | ------------------------------------------------------------------------------------------------------------------------------------------------- | -------- |
| REV-01 | Only verified visitors (completed check-in) can review; one review per visit; editable for 7 days.                                                | P0       |
| REV-02 | Overall rating 1 to 5 plus sub-ratings for food, service, ambience and value; optional text and up to 5 photos.                                   | P0       |
| REV-03 | Moderation pipeline: automated checks for profanity, personal data and spam, then a human queue for flagged items; publishing SLA under 24 hours. | P0       |
| REV-04 | One public owner reply per review.                                                                                                                | P1       |
| REV-05 | Report-review and legal takedown workflow.                                                                                                        | P0       |
| REV-06 | Displayed rating is a Bayesian average with recency weighting to prevent small-sample inflation; review count always shown.                       | P0       |
| REV-07 | Partners cannot delete or edit reviews, only report them.                                                                                         | P0       |

### 10.9 Loyalty and referrals (LOY)

| ID     | Requirement                                                                                                                             | Priority |
| ------ | --------------------------------------------------------------------------------------------------------------------------------------- | -------- |
| LOY-01 | Points earned per completed visit or in-product bill payment, redeemable against future bookings.                                       | P1       |
| LOY-02 | Membership tiers based on completed visits in 12 months, with perks such as priority slots and exclusive offers.                        | P2       |
| LOY-03 | Transparent, auditable points ledger with expiry (12 months) and clear balance display.                                                 | P1       |
| LOY-04 | Referral credits released to both sides only after the friend’s first completed visit, with device and payment-instrument fraud checks. | P1       |

### 10.10 Personalization and content (PER)

| ID     | Requirement                                                                                                | Priority |
| ------ | ---------------------------------------------------------------------------------------------------------- | -------- |
| PER-01 | Recommendations using location, time of day, past bookings, cuisine affinity and party size.               | P1       |
| PER-02 | Editorial collections (for example Best Rooftops, Pure Veg Fine Dining, Birthday Places) managed in a CMS. | P1       |
| PER-03 | Occasion shortcuts mapped to filter presets and ranking weights.                                           | P1       |
| PER-04 | Cold-start ranking for new users and new restaurants using popularity and quality priors.                  | P0       |

### 10.11 Partner dashboard (PTR)

| ID     | Requirement                                                                                                                                                                                                | Priority |
| ------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- |
| PTR-01 | Onboarding wizard completed in 15 minutes or less: business details, FSSAI license, optional GSTIN, bank account (penny-drop verification), photos, hours, seating and policies, followed by a KYC review. | P0       |
| PTR-02 | Role-based access (Owner, Manager, Host), multi-outlet brands and an audit log.                                                                                                                            | P0       |
| PTR-03 | Reservation book with day and week views, timeline by table, filters, search by name, phone or ID, and live updates with an audible alert.                                                                 | P0       |
| PTR-04 | Capacity setup: sections (indoor, outdoor, bar), tables with capacity and combinability, service periods, slot interval, turn times and covers per slot cap.                                               | P0       |
| PTR-05 | Availability controls: block slots or dates, stop-sell, holiday calendar, cap on share of seats sold online, per-slot booking mode.                                                                        | P0       |
| PTR-06 | Manual entry of phone and walk-in bookings so the dashboard is the single source of truth.                                                                                                                 | P0       |
| PTR-07 | Accept or decline requests with reason codes and visible SLA timers.                                                                                                                                       | P0       |
| PTR-08 | Guest CRM: visit history, no-shows, notes, VIP and allergy tags, CSV export.                                                                                                                               | P1       |
| PTR-09 | Offers manager with performance preview and an approval workflow for discounts above set thresholds.                                                                                                       | P0       |
| PTR-10 | Analytics: covers, bookings by source, no-show rate, repeat guests, funnel, rating trends and benchmarks against the locality.                                                                             | P1       |
| PTR-11 | Payouts: settlement status, statements, invoices and downloads.                                                                                                                                            | P0       |
| PTR-12 | Self-serve content editing (photos, menu, amenities) with moderation before publishing.                                                                                                                    | P0       |
| PTR-13 | Mobile-optimized partner web plus WhatsApp alerts for new, changed and cancelled bookings.                                                                                                                 | P0       |
| PTR-14 | POS and table-management integrations through API and webhooks; CSV import.                                                                                                                                | P2       |

### 10.12 Admin and operations console (ADM)

| ID     | Requirement                                                                                                                                 | Priority |
| ------ | ------------------------------------------------------------------------------------------------------------------------------------------- | -------- |
| ADM-01 | Merchant onboarding queue with KYC review, contract capture and commission configuration.                                                   | P0       |
| ADM-02 | Listing management: edit, publish and unpublish, merge duplicates, mark permanently closed.                                                 | P0       |
| ADM-03 | Booking console with full event timeline, force-confirm, cancel, rebook and compensate actions, gated by permission level and reason codes. | P0       |
| ADM-04 | Refund and payout operations; manual adjustments require maker-checker approval.                                                            | P0       |
| ADM-05 | Moderation queues for reviews, photos and user reports.                                                                                     | P0       |
| ADM-06 | Campaign, promo and collection management.                                                                                                  | P1       |
| ADM-07 | Feature flags and runtime configuration (cutoffs, limits, thresholds) with change audit.                                                    | P0       |
| ADM-08 | Operational dashboards and alerts for supply gaps, failed bookings, payment failures and SLA breaches.                                      | P1       |
| ADM-09 | Least-privilege RBAC, PII masked by default, every admin action audit logged.                                                               | P0       |

### 10.13 Customer support (SUP)

| ID     | Requirement                                                                                                  | Priority |
| ------ | ------------------------------------------------------------------------------------------------------------ | -------- |
| SUP-01 | In-product help with FAQs and chat or callback request tied to the booking ID.                               | P0       |
| SUP-02 | Ticketing integration with SLAs: first response within 1 hour for same-day bookings and 24 hours otherwise.  | P0       |
| SUP-03 | My booking was not honored flow routed to a priority queue with live agent help, rebooking and compensation. | P0       |
| SUP-04 | Response macros in English, Hindi and Marathi.                                                               | P1       |

### 10.14 Notifications (NTF)

| ID     | Requirement                                                                                                                                                                            | Priority |
| ------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- |
| NTF-01 | Channels: WhatsApp Business API, SMS (DLT-registered templates), email; web push for the PWA is P1.                                                                                    | P0       |
| NTF-02 | Event catalog: booking confirmed, request pending, accepted or declined, reminders, modification, cancellation, refund initiated and completed, review prompt, and all partner alerts. | P0       |
| NTF-03 | Preference center. Transactional messages cannot be disabled; marketing is opt-in only with quiet hours from 10 PM to 8 AM.                                                            | P0       |
| NTF-04 | Delivery fallback (WhatsApp to SMS) and stored delivery receipts.                                                                                                                      | P0       |
| NTF-05 | Versioned, localized message templates.                                                                                                                                                | P1       |

## 11. Business rules

All values below are defaults. Where marked configurable, Admin can change them through feature flags and partners can override them within platform limits.

### 11.1 Availability and capacity

| Rule                       | Default                                                                         | Notes                                                                   |
| -------------------------- | ------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| Slot interval              | 30 minutes                                                                      | Partner may choose 15                                                   |
| Turn time by party size    | 1 to 2 guests: 60 min; 3 to 4: 90 min; 5 to 8: 105 min; 9 and above: 120 min    | Configurable per partner and per service period (lunch, dinner, brunch) |
| Share of seats sold online | 70%                                                                             | Protects walk-in revenue; partner configurable                          |
| Slot hold during checkout  | 8 minutes                                                                       | Released on expiry, abandonment or payment failure                      |
| Booking window             | Opens 30 days ahead; closes 60 minutes before slot                              | Partner configurable up to 90 days ahead                                |
| Table assignment           | Cover-based at booking; physical table assigned by partner at or before seating | Table-level booking is P2 for premium venues                            |
| Overbooking tolerance      | 0%                                                                              | Partner may set up to 10% for no-show-heavy slots                       |

### 11.2 Cancellation, deposit and no-show policy

| Scenario                                                                               | Diner outcome                                                         | Restaurant outcome                                    |
| -------------------------------------------------------------------------------------- | --------------------------------------------------------------------- | ----------------------------------------------------- |
| Free booking, diner cancels 2 or more hours before                                     | No charge                                                             | Slot returns to inventory                             |
| Free booking, diner cancels late or does not show                                      | No charge; counts toward diner reliability score                      | Slot lost; counted in partner no-show analytics       |
| Deposit booking, diner cancels 24 or more hours before (partner may set 2 to 48 hours) | Full refund                                                           | Slot returns to inventory                             |
| Deposit booking, cancels inside the free window but before the slot                    | 50% refund                                                            | Receives the retained 50%, net of gateway fees        |
| Deposit booking, no-show                                                               | No refund                                                             | Receives deposit, net of gateway fees                 |
| Restaurant cancels or cannot seat the guest                                            | Full refund plus Table Promise credit and rebooking help              | Penalty strike and review by account management       |
| Disputed no-show                                                                       | Refund if diner provides evidence (for example check-in QR, call log) | Deposit held until ops resolves within 3 working days |

**Diner reliability score.** Three no-shows in 90 days make deposits mandatory for that diner on deposit-eligible venues. Five no-shows suspend instant booking for 30 days. Appeals go through Support. Rules are applied by the system, logged and reviewable.

### 11.3 Table Promise

- Applies to Confirmed bookings where the diner arrived within 15 minutes of the slot and checked in or showed the booking.
- If the restaurant cannot seat the party within 30 minutes, the diner gets a full refund of any deposit, platform credit of ₹500 (configurable) and priority help to find another table.
- Restaurants that trigger Table Promise repeatedly receive strikes. Three strikes in 60 days remove instant-confirm status and may lead to delisting.

### 11.4 Commercial model

| Stream              | Mechanism                                                                                               | Phase |
| ------------------- | ------------------------------------------------------------------------------------------------------- | ----- |
| Per-cover fee       | Fixed fee per completed cover for platform bookings, free for the first 50 covers for new partners      | 1     |
| Pre-paid deals      | Commission percentage on voucher value, settled after redemption                                        | 1     |
| Pay-the-bill        | Commission on the platform-processed bill amount                                                        | 2     |
| Partner software    | Optional subscription for advanced CRM, analytics and integrations                                      | 2     |
| Sponsored placement | Clearly labeled Ad placements with frequency caps                                                       | 2     |
| Diner fees          | None at launch; any convenience fee requires a separate review of consumer sentiment and legal position | n/a   |

Principle: money never silently changes ranking. Paid placement is always labeled, and quality signals (reliability, ratings) are not for sale.

## 12. Search and ranking

**Inputs:** text relevance, availability match for the chosen date and party size, distance, quality (Bayesian rating, honor rate, photo quality), popularity (recent bookings and views), personalization (cuisine affinity, price band), offer value and freshness of listing data.

**Rules:**

- Restaurants with no matching availability are shown after those with availability when a date is chosen, with a Notify me option (P2).
- Honor rate below 97% over the last 60 days lowers rank and removes the Instant Confirmation badge.
- At most one sponsored result in the first five positions, labeled Ad.
- Exploration: about 10% of impressions go to new or under-exposed quality restaurants so the catalog does not ossify.
- Ranking changes ship behind experiments and are evaluated offline (NDCG, coverage) and online (booking conversion, completed visits, diner and partner guardrails).

## 13. Non-functional requirements

| Area            | Requirement                                                                                                                                                                                                                                                                                            |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Performance     | Largest Contentful Paint 2.5 s or less on a mid-range Android phone on 4G; interaction latency under 200 ms; initial JavaScript at most 170 KB compressed; read APIs p95 300 ms or less; booking write p95 800 ms or less; autocomplete p95 200 ms or less                                             |
| Availability    | 99.9% monthly for search and booking APIs; RPO 5 minutes or less; RTO 30 minutes or less; multi-zone deployment; graceful degradation (cached browse if search is down; booking stays up if reviews are down)                                                                                          |
| Scalability     | Designed for 10x the launch load. Planning peak: 2,000 search requests per second and 200 booking creations per second during Friday dinner, festivals, Valentine’s Day and New Year’s Eve; load tested at twice planning peak before each wave                                                        |
| Security        | OWASP ASVS Level 2; TLS 1.2 or higher everywhere; encryption at rest; field-level encryption for phone and email; WAF, bot protection and rate limiting; secrets in a managed vault; SAST, DAST and dependency scanning in CI; independent penetration test before launch and annually; no PII in logs |
| Privacy         | DPDP Act, 2023 compliance: notice, consent, purpose limitation, retention limits, deletion and correction rights, grievance officer, breach notification process; data hosted in India regions                                                                                                         |
| Accessibility   | WCAG 2.1 AA: keyboard navigation, screen-reader labels, color contrast, resizable text, no reliance on color alone, captioned video                                                                                                                                                                    |
| Compatibility   | Latest two versions of Chrome, Safari, Edge, Firefox and Samsung Internet; Android 8 and above; iOS 15 and above; responsive from 320 px width                                                                                                                                                         |
| Localization    | English, Hindi and Marathi at launch with a string-externalized UI; INR and IST; Tamil, Telugu, Kannada and Bengali in Phase 3                                                                                                                                                                         |
| SEO             | Server-side rendering for public pages, XML sitemaps, canonical tags, Core Web Vitals in the good range                                                                                                                                                                                                |
| Observability   | Structured logs, metrics, distributed tracing, SLO dashboards, alerting with an on-call rotation and runbooks                                                                                                                                                                                          |
| Data durability | Daily full and continuous incremental backups, restore drills quarterly; booking and payment records retained as required by law (minimum 8 years for financial records, subject to Legal)                                                                                                             |

## 14. System design overview

This section is directional. Engineering owns the final architecture through architecture decision records.

### 14.1 Components

| Layer         | Components                                                                                                                                                                                                                    |
| ------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Clients       | Diner web and PWA; partner dashboard (web); admin console (web); native apps in Phase 3                                                                                                                                       |
| Edge          | CDN, WAF, bot management, image resizing                                                                                                                                                                                      |
| API           | API gateway and backend-for-frontend layers for diner, partner and admin                                                                                                                                                      |
| Core services | Identity, Catalog and Listings, Search, Availability and Inventory, Booking, Offers, Payments and Settlements, Notifications, Reviews and Moderation, Loyalty, Partner, Admin, Content (CMS)                                  |
| Data stores   | PostgreSQL for transactional data; Redis for slot holds, caching and rate limiting; OpenSearch for search; object storage with CDN for media; event bus (Kafka or equivalent) for domain events; data warehouse for analytics |
| Platform      | CI/CD, infrastructure as code, feature flags, secrets management, observability stack                                                                                                                                         |

Guidance: start as a modular monolith with clear service boundaries for Booking and Inventory, Payments and Search, then split services where scale or team ownership demands it. Booking and inventory operations must be transactionally consistent, so they share one primary database with row-level locking or an equivalent atomic reservation mechanism.

### 14.2 Booking state machine

| State           | Meaning                                                                    | Allowed next states                                           |
| --------------- | -------------------------------------------------------------------------- | ------------------------------------------------------------- |
| Held            | Inventory reserved for 8 minutes, nothing committed                        | PaymentPending, Confirmed, PendingPartner, Expired            |
| PaymentPending  | Awaiting deposit or voucher payment                                        | Confirmed, PendingPartner, Failed, Expired                    |
| PendingPartner  | Request-based booking awaiting restaurant acceptance                       | Confirmed, Declined, Expired                                  |
| Confirmed       | Guaranteed booking (can be modified; version increments)                   | CancelledByDiner, CancelledByRestaurant, CheckedIn, NoShow    |
| CheckedIn       | Diner arrived                                                              | Seated, CancelledByRestaurant                                 |
| Seated          | Diner is dining                                                            | Completed                                                     |
| Completed       | Visit finished; review and loyalty triggers fire                           | none                                                          |
| Terminal states | Expired, Failed, Declined, CancelledByDiner, CancelledByRestaurant, NoShow | none (disputes create adjustment records, not state rewrites) |

Every transition writes an immutable BookingEvent with actor, timestamp, reason code and source, which powers support tooling and audits.

### 14.3 Core data entities

| Entity                      | Key attributes                                                                                               |
| --------------------------- | ------------------------------------------------------------------------------------------------------------ |
| User                        | id, verified phone, email, name, language, consent records, reliability score, status                        |
| Restaurant and Outlet       | brand, outlet id, address and geo point, cuisines, price band, amenities, FSSAI number, status, honor rate   |
| ServicePeriod and Table     | days, open and close time, slot interval, turn rules; sections, tables, capacity, combinability              |
| SlotInventory               | outlet, date, time, total covers, held covers, booked covers, online cap, mode (instant or request)          |
| Booking and BookingEvent    | id, user, outlet, slot, party size, status, version, offer, deposit, requests, source; append-only event log |
| Offer and OfferRedemption   | rules, validity, caps, stacking; redemption proof, bill amount, discount given                               |
| Payment, Refund, Settlement | gateway reference, amount, tax split, status, idempotency key; payout batch, commission, TDS or TCS          |
| Review                      | booking id, ratings, text, media, moderation status, owner reply                                             |
| LoyaltyLedger               | user, points delta, reason, expiry, reference                                                                |
| Notification                | template, channel, status, delivery receipts                                                                 |
| AuditLog                    | actor, action, entity, before and after, time, IP                                                            |

### 14.4 Core APIs

REST over HTTPS, versioned under /v1 and documented in OpenAPI. State-changing calls require an Idempotency-Key header.

| Endpoint                                                                                | Purpose                                          |
| --------------------------------------------------------------------------------------- | ------------------------------------------------ |
| GET /v1/restaurants/search                                                              | Search and filter with date, time and party size |
| GET /v1/restaurants/{id}                                                                | Restaurant detail                                |
| GET /v1/restaurants/{id}/availability                                                   | Slots for a date and party size                  |
| POST /v1/bookings/holds                                                                 | Create a slot hold                               |
| POST /v1/bookings                                                                       | Confirm a booking from a hold                    |
| GET /v1/bookings, GET /v1/bookings/{id}                                                 | List and view bookings                           |
| POST /v1/bookings/{id}/modify, POST /v1/bookings/{id}/cancel                            | Change or cancel                                 |
| POST /v1/payments/orders, POST /v1/webhooks/payments                                    | Create payment order; receive gateway events     |
| POST /v1/reviews                                                                        | Submit a review for a completed booking          |
| Partner: PUT /v1/partner/outlets/{id}/inventory, PATCH /v1/partner/bookings/{id}/status | Inventory and booking status management          |

### 14.5 External integrations

| Capability           | Options to evaluate (selected by RFP)                                                                                               |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| Payments             | RBI-authorized payment aggregator (for example Razorpay, Cashfree, PayU) with UPI, cards, net banking, refunds and split settlement |
| Messaging            | WhatsApp Business solution provider; DLT-registered SMS vendor; transactional email service                                         |
| Maps and geo         | Google Maps Platform, Mapbox or MapmyIndia for maps, geocoding and distance                                                         |
| KYC and verification | Bank penny-drop, GSTIN and FSSAI verification services                                                                              |
| Support              | Helpdesk with chat, ticketing and telephony                                                                                         |
| Analytics            | Product analytics, data warehouse, experimentation platform, error and performance monitoring                                       |

## 15. Analytics and experimentation

### 15.1 Event taxonomy (core)

All events carry user or anonymous id, session id, city, device, app version, timestamp and experiment assignments. Events are validated against a schema registry; target delivery rate is 99% or better.

| Event                                             | Key properties                                                |
| ------------------------------------------------- | ------------------------------------------------------------- |
| search\_performed                                 | query, filters, date, time, party size, result count, latency |
| restaurant\_viewed                                | outlet id, source (search, home, collection, share), position |
| slot\_selected                                    | outlet id, slot, party size, offer shown                      |
| booking\_started                                  | hold id, mode, deposit required                               |
| booking\_confirmed                                | booking id, time to confirm, payment method, offer used       |
| booking\_failed                                   | stage, reason code, error                                     |
| payment\_failed                                   | gateway, method, reason                                       |
| booking\_modified, booking\_cancelled             | actor, reason, hours before slot, refund amount               |
| checkin\_completed                                | method (QR, host), minutes from slot                          |
| visit\_completed, no\_show\_marked                | outlet id, actor                                              |
| review\_submitted                                 | ratings, has text, has photos                                 |
| partner\_slot\_blocked, partner\_offer\_published | outlet id, scope, size of change                              |

### 15.2 Dashboards and reviews

- Executive: North Star, bookings, completed visits, GMV, contribution margin by city.
- Funnel: search to view to slot to confirm, split by device, city, new versus returning.
- Supply health: live restaurants, slot fill rate, honor rate, response time on requests, partner weekly activity.
- Quality: no-show rate, cancellations by actor, Table Promise triggers, support contact rate, refund aging.
- Weekly business review with Product, Ops, Sales and Finance; monthly experiment review.

### 15.3 Experimentation policy

- Every ranking, pricing, offer-display and checkout change ships behind a flag and, where traffic allows, an A/B test.
- Minimum runtime two full weeks (to cover weekday and weekend cycles); sample size and primary metric are set before launch.
- Guardrails: booking failure rate, p95 latency, support contacts per booking, partner complaints. A guardrail breach stops the test.
- Launch backlog: slot display (3 versus 5 chips), deposit prompts for peak slots, reminder timing, offer ordering, request-versus-instant default for new partners.

## 16. Trust, safety and fraud

| Risk                                                            | Controls                                                                                                                                                       |
| --------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Inventory hoarding or competitor sabotage through fake bookings | Verified phone at booking, per-user and per-device limits, deposits for suspicious patterns, velocity detection, automatic holds released on abandonment       |
| Fake or incentivized reviews                                    | Verified-visit requirement, device and payment linkage checks, anomaly detection on rating spikes, partner cannot offer rewards for reviews, takedown workflow |
| Offer and promo abuse, referral fraud                           | Per-user and per-device caps, redemption verification, budget caps, delayed release of credits, rule engine reviewed by Risk                                   |
| Payment fraud and chargebacks                                   | Gateway risk tools, velocity checks, 3-D Secure where required, dispute handling playbook                                                                      |
| Fake or misrepresented listings                                 | Phone verification call, FSSAI and GSTIN validation, photo moderation, report-a-problem flow, periodic re-verification                                         |
| Partners not honoring bookings                                  | Honor-rate tracking, strikes, loss of Instant Confirmation badge, delisting, Table Promise compensation funded by the partner when at fault                    |
| Alcohol and age-gating                                          | Display and promote alcohol offers only as permitted by state law and advertising rules; show legal-age notices; Legal approves wording                        |
| Harassment and abusive content                                  | Moderation queues, reporting, user suspension policy                                                                                                           |

## 17. Legal, regulatory and compliance

Legal and Finance must confirm each item before launch. This table is a working checklist, not legal advice.

| Area                      | Requirement                                                                                                                                               |
| ------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Data protection           | Digital Personal Data Protection Act, 2023: consent management, notices, data principal rights, retention and deletion, breach process, grievance officer |
| IT and intermediary rules | Information Technology Act, 2000 and Intermediary Guidelines: terms of use, content takedown, grievance redressal timelines                               |
| E-commerce                | Consumer Protection (E-Commerce) Rules, 2020: seller information, grievance officer, no unfair or misleading practices, clear pricing and refund terms    |
| Payments                  | Use an RBI-authorized payment aggregator; do not hold customer funds outside regulated flows; PCI DSS scope kept minimal through the gateway              |
| Tax                       | GST on platform fees and commissions, invoicing, TDS and TCS handling for partners and settlements                                                        |
| Messaging                 | TRAI DLT registration for SMS templates and headers; WhatsApp Business policy and opt-in rules                                                            |
| Food safety               | Display of FSSAI license numbers on listings; remove listings with expired or invalid licenses                                                            |
| Advertising               | ASCI guidelines; alcohol advertising restrictions; clear labeling of sponsored content                                                                    |
| Accessibility             | Rights of Persons with Disabilities Act, 2016 considerations; WCAG 2.1 AA target                                                                          |
| Contracts                 | Partner agreement (commission, offers, Table Promise, data use), terms of service and privacy policy in plain language and local languages                |

## 18. UX and design requirements

**Principles:** speed first (a booking should take 4 taps or fewer after choosing a restaurant), honest availability, transparent terms before commitment, mobile-first, low-bandwidth friendly, and plain language.

**Key screens (diner):** Home; Search results with filters and map; Restaurant detail; Slot and offer selection; Checkout and payment; Confirmation; My Bookings and detail; Check-in QR; Review; Profile and preferences; Help.

**Key screens (partner and admin):** Onboarding wizard; Today view; Reservation book (timeline); Availability and capacity settings; Offers manager; Analytics; Payouts; Admin booking console; Moderation queues; Configuration.

**Design requirements:**

- A shared design system with tokens, components, dark mode support and RTL-ready layouts for future languages.
- Skeleton states, optimistic UI where safe (never for payment or inventory), and clear error recovery with a path forward for every failure state.
- Offline tolerance: booking details and QR code are cached so they open without network at the venue.
- Images served in modern formats with responsive sizes and lazy loading; media budgets enforced in CI.
- Copy tone: warm, brief and precise; every fee, deposit and refund is stated in rupees and plain words.
- Usability testing with at least 8 participants per persona before each wave, including Tier-2 city diners and restaurant staff with low technical comfort.

## 19. Go-to-market and launch plan

### 19.1 Supply strategy

- Field sales and inside sales teams onboard restaurants using the 15-minute wizard; partner success manages the top 20% by covers.
- Quality bar for listing go-live: verified contact, valid FSSAI, at least 5 good photos, complete hours, configured capacity.
- Incentives: free first 50 covers, free reservation software for independents, priority placement for high honor rates.
- Targets: 500 live restaurants in the alpha city, 3,000 in Wave 1 by month 6, with at least 40% offering instant confirmation.

### 19.2 Demand strategy

- Organic: SEO for city, locality, cuisine and occasion pages; shareable booking links.
- Paid: performance marketing focused on high-intent search and retargeting; budget gated on contribution margin.
- Partnerships: bank and card offers, corporate programs, local influencers and community groups.
- Retention: reminders, post-visit review prompts, loyalty points, referral credits.

### 19.3 Staged rollout and go or no-go gates

| Stage                 | Scope                                                    | Gate to proceed                                                                                                           |
| --------------------- | -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| Closed alpha          | One city, about 50 restaurants, invited diners and staff | No P0 defects open; booking success 95% or better; partner usability sign-off                                             |
| Private beta          | One city, about 300 restaurants, 5,000 diners            | Booking honored 98% or better; support contact rate under 6%; load test passed at 2x planning peak; security test cleared |
| Public launch, Wave 1 | Five metros                                              | Honor rate 99%; p95 booking latency within target; payments reconciliation clean for 4 weeks; Legal and Finance sign-off  |
| Wave 2                | Additional metros and Tier-2 cities                      | Unit economics on track; supply liquidity targets met; ops playbook validated                                             |

## 20. Delivery plan and team

| Milestone            | Timing (from kickoff) | Outcome                                                                                        |
| -------------------- | --------------------- | ---------------------------------------------------------------------------------------------- |
| Discovery and design | Weeks 0 to 6          | Research, design system, architecture decision records, vendor selection                       |
| Core build           | Weeks 6 to 18         | Search, restaurant pages, availability and booking, payments, partner dashboard, admin console |
| Alpha                | Weeks 18 to 22        | Internal and invited users in one city                                                         |
| Beta                 | Weeks 22 to 28        | Hardening, scale tests, security test, support operations ready                                |
| Wave 1 launch        | Week 30               | Public launch in five metros                                                                   |
| Phase 2              | Months 5 to 8         | Pay-the-bill, loyalty, group and corporate, POS integrations                                   |
| Phase 3              | Months 9 to 14        | Native apps, ordering pilots, more languages and cities                                        |

**Indicative core team:** 2 product managers, 3 designers, 5 front-end, 8 back-end, 3 data and analytics, 3 QA and automation, 2 SRE and DevOps, 1 security lead, plus Operations, Sales, Support, Finance, Legal and Marketing leads. Staffing to be validated during discovery.

**Key dependencies:** payment aggregator onboarding, WhatsApp BSP and DLT approvals (long lead times), map and KYC vendor contracts, legal review of partner terms, and supply acquisition capacity.

## 21. Risks and mitigations

| Risk                                                | Impact                            | Likelihood | Mitigation                                                                                                            |
| --------------------------------------------------- | --------------------------------- | ---------- | --------------------------------------------------------------------------------------------------------------------- |
| Slow supply acquisition or low-quality inventory    | Poor discovery, low conversion    | Medium     | Dedicated sales capacity, free software wedge, strict go-live quality bar, focus on dense localities first            |
| Partners do not keep availability up to date        | Failed bookings, trust loss       | High       | Request mode for new partners, reminders, auto-pausing of stale inventory, honor-rate ranking, simple mobile controls |
| High no-show rates                                  | Partner churn                     | Medium     | Reminders with confirm button, deposits for peak slots, reliability scoring                                           |
| Payment or refund failures                          | Support load, regulatory exposure | Medium     | Idempotent flows, daily reconciliation, refund monitoring, runbooks                                                   |
| Strong incumbent response (discounts, brand)        | CAC pressure                      | High       | Differentiate on reliability, Tier-2 depth and partner tooling; avoid blanket discounting                             |
| Fraud and abuse                                     | Financial loss                    | Medium     | Controls in section 16, risk team, continuous monitoring                                                              |
| Peak-load failures on high-demand days              | Reputation damage                 | Medium     | Load testing, autoscaling, queueing, feature kill switches, war-room playbooks for festivals                          |
| Regulatory change (data protection rules, payments) | Rework                            | Medium     | Legal watch, modular consent and data-retention services                                                              |
| Over-reliance on offers rather than product value   | Low retention, thin margins       | Medium     | Track offer-free repeat bookings, invest in discovery and reliability                                                 |

## 22. Open questions

1. What is the final commission and per-cover fee structure by city tier, and can we sustain a zero-fee diner experience?
2. Do we require deposits only for peak slots, or let partners choose deposits for every slot?
3. Which payment aggregator and WhatsApp provider best meet cost, success-rate and settlement requirements?
4. Should request-based booking be the default for new partners until they reach a minimum honor rate?
5. Will pay-the-bill launch in Phase 1 for a pilot cohort if partner demand is strong?
6. How should chains and multi-outlet brands be priced and onboarded?
7. What is the policy for alcohol-related promotions in each launch state?
8. Do we pursue POS integrations through direct APIs or an aggregator, and with which POS vendors first?
9. What brand name, trademark and domain will replace the working name Tablr?

## 23. Appendices

### 23.1 Launch readiness checklist

- All P0 requirements shipped and accepted; no open Severity 1 or 2 defects.
- Load test at 2x planning peak passed; failover and restore drills completed.
- Independent penetration test findings closed or accepted by the security lead.
- Payments reconciliation clean for four consecutive weeks; refund and settlement runbooks tested.
- Legal sign-off on terms, privacy policy, partner agreement, consent flows and message templates.
- Support staffed and trained; macros, escalation paths and Table Promise process live.
- Dashboards, alerts and on-call rotation live; rollback and kill switches tested.
- Accessibility audit completed against WCAG 2.1 AA with no critical issues.

### 23.2 Glossary

| Term                     | Meaning                                                                    |
| ------------------------ | -------------------------------------------------------------------------- |
| Cover                    | One guest seated for one booking                                           |
| Slot                     | A bookable time window at a restaurant for a party size                    |
| Hold                     | Temporary reservation of inventory during checkout                         |
| Honor rate               | Share of confirmed bookings the restaurant seated as promised              |
| Table Promise            | Platform guarantee and compensation if a confirmed booking is not honored  |
| Pre-paid deal            | Voucher purchased in advance and redeemed at the venue                     |
| Pay-the-bill             | Paying the restaurant bill through the product, with offers applied        |
| Verified Completed Visit | A booking that reached Completed after a verified check-in or bill payment |
| DLT                      | Distributed Ledger Technology registry that SMS senders must use in India  |
| DPDP                     | Digital Personal Data Protection Act, 2023                                 |

### 23.3 Approvals

| Role                       | Name | Decision | Date |
| -------------------------- | ---- | -------- | ---- |
| Head of Product            |      |          |      |
| Engineering Lead           |      |          |      |
| Design Lead                |      |          |      |
| Data and Analytics Lead    |      |          |      |
| Operations and Supply Lead |      |          |      |
| Finance                    |      |          |      |
| Legal and Compliance       |      |          |      |
| Security Lead              |      |          |      |
