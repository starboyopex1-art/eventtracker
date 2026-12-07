# AI log

## Build 1

- **What I asked:** Build the domain core in `src/domain/`—events, ticket tiers, seat capacity checks, FIFO waitlist queue, lookup by booking reference, terminal demo, and `Map` vs linear scan benchmark.
- **What came back:** Domain modules, linked-list queue, `Map`-backed lookup, `npm run demo`, `npm run benchmark`, and initial tests.
- **What was wrong or changed:** Verified `npm run benchmark` showed `Map` staying flat while array scan scaled up; made sure requests asking for more seats than remain fail cleanly instead of mutating capacity. Kept `src/domain/` free of I/O and stayed local for this draft.

## Build 2

- **What I asked:** Add event search, filtering, a custom merge sort comparator, and `node:test` unit tests on top of Build 1.
- **What came back:** Search and filter helpers, merge sort implementation, booking log lookup, and unit tests.
- **What was wrong or changed:** Checked sort stability when two events tie on the sort key and added test cases for empty search queries and boundary inputs.

## Build 3

- **What I asked:** Add a booking state machine, layered server structure, static file serving, and `/health` endpoint without extra packages.
- **What came back:** State transition rules, Node HTTP server, static files, and HTTP route tests.
- **What was wrong or changed:** Tightened static file handling to an explicit allowlist and bound the dev server to `127.0.0.1`. Rejected invalid booking status jumps so cancelled or expired bookings cannot be re-activated.

## Build 4

- **What I asked:** Wire up REST endpoints using an in-memory store with dependency injection for creating/publishing events, searching, booking, mock payment, and cancelling.
- **What came back:** Route handlers, repository/store layer, mock payment flow, and endpoint tests.
- **What was wrong or changed:** Checked HTTP status codes on missing IDs and invalid state transitions so errors return consistent status codes rather than generic 500s. Mock payment stays simulated with no external calls.

## Build 5

- **What I asked:** Move persistence to built-in SQLite (`data/events.sqlite`), reproduce the last-ticket overselling race, and fix it.
- **What came back:** SQLite schema and repository layer, a script that reproduces concurrent last-ticket contention, a transactional fix, and concurrency tests.
- **What was wrong or changed:** First draft checked available seats before updating; under concurrent requests two buyers could slip through. Changed it to a conditional SQL update inside an immediate transaction using parameterized queries and re-ran the race test until only one buyer succeeded.

## Build 6

- **What I asked:** Build the browser frontend (HTML, CSS, ES modules) for browsing/filtering events, viewing event details, tier selection, checkout countdown, mock payment, waitlist join, and booking lookup/cancel.
- **What came back:** Static frontend files talking to the SQLite API, checkout timer UI, and UI/integration tests.
- **What was wrong or changed:** Moved sample preview events into a separate idempotent seed script so normal startup does not re-insert demo data. Kept checkout mock-only with no card inputs.

## Build 7

- **What I asked:** Add signup/login with password hashing, bearer sessions, role checks for Organizer, Attendee, and Staff, and role-scoped frontend views.
- **What came back:** Auth endpoints, session handling, role middleware, updated UI screens, and auth/authorization tests.
- **What was wrong or changed:** Restricted public signup to Attendees and provisioned Organizer/Staff roles locally so anyone cannot self-register as Staff or Organizer. Verified Organizers only see their own events and Staff only access assigned events.

## Build 8

- **What I asked:** Implement time-based refunds, persisted hold expiry, idempotent seat release, FIFO waitlist offers with a 15-minute window, and tests with a controllable clock.
- **What came back:** Refund calculator, expiry and maintenance job, waitlist offer/acceptance flow, and clock-controlled tests.
- **What was wrong or changed:** Defined explicit refund cutoffs since the brief left the exact tiers open (full refund at 7+ days out, 50% from 1 to 7 days, no refund inside 24 hours; full refund if no start time is set). Tested double-cancel and expired offers so seats are never released twice.

## Build 9

- **What I asked:** Add signed QR tickets, staff check-in with replay protection, security headers, rate limiting, and CI test configuration.
- **What came back:** Ticket signing/verification, scan endpoint, camera/manual scan UI, security headers, rate limiter, and CI workflow.
- **What was wrong or changed:** Added a migration for ticket IDs on existing SQLite bookings and added manual code fallback when `BarcodeDetector` is unavailable in the browser. Ignored local SQLite files and signing keys so secrets/data are not committed.

## Sample events on fresh installs

- **What I asked:** Ensure the events are included when the project is pushed and used from a fresh checkout.
- **What came back:** Moved the sample event catalog into source code and seed it idempotently when the local server starts, with a regression test that confirms existing bookings/inventory are preserved.
- **What was wrong or changed:** SQLite remains ignored so personal bookings and local secrets are not pushed. A fresh database receives the source-controlled catalog automatically. Existing sample events are updated with Nigerian locations and NGN currency without resetting their ticket inventory or bookings.

## Event-focused visual refresh

- **What I asked:** Make the site feel like a polished event booking experience with realistic photos and a light/dark theme switch.
- **What came back:** Replaced the illustrated hero and event card art with locally bundled Unsplash event photography, added event-category quick filters and clearer ticket pricing/availability, and added a persistent accessible theme toggle.
- **What was wrong or changed:** The imagery is served from the project itself to avoid runtime dependency on a third-party image host. Tests cover photo routes and the existing booking suite remains passing.

## Vercel demo events endpoint

- **What I asked:** Use the in-memory demo approach so the Vercel preview can load its sample events.
- **What came back:** Added a Vercel rewrite that sends API routes through one serverless function. It seeds the source-controlled demo events into an in-memory SQLite database and reuses the existing API routes for browsing, attendee sign-in, reservations, mock payments, and booking lookup.
- **What was wrong or changed:** Vercel does not run the local `scripts/server.js` process. The demo API keeps its database only in a warm function instance, so accounts, reservations, inventory updates, and ticket signatures are not guaranteed to be shared across instances or survive a cold start. SQLite remains the local app's persistent store.

## Restoring the original demo events for Nigeria

- **What I asked:** Restore the original six demo events and only localize their venues and currency.
- **What came back:** Restored the original event names, descriptions, categories, schedules, ticket tiers, and imagery. Updated the sample venues to Nigerian locations and prices to display in naira.
- **What was wrong or changed:** The local SQLite database may already contain the previous demo or movie listings. Seeding updates the six restored events' locations and currency without resetting available tickets or bookings, and keeps the movie-only entries hidden from public discovery.

## Organizer editing, naira prices, and build workflow

- **What I asked:** Complete the PDF's Git workflow, add organizer event editing, and correct the demo price amounts.
- **What came back:** Started this work on `build-10`; added an owner-authorized event edit route and organizer form for editing details, currency, tier prices/capacities, and adding/removing ticket tiers. Seed sample prices are now sensible naira amounts (for example ₦3,200 instead of ₦32). Legacy price/location updates preserve sold inventory, bookings, and organizer changes. Added a pull request template reinforcing the branch-and-review process.
- **What was wrong or changed:** Organizer edits now preserve sold/reserved inventory, reject capacity reductions below tickets already sold, and protect tiers with booking/waitlist history from deletion. Prices entered in the form are currency units and converted to minor units for storage. Changes must be committed on `build-N`, pushed to that branch, reviewed through a pull request, and merged into `main` only after CI passes.