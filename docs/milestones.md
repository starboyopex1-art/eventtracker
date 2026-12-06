# Milestones

Each build lives on branch `build-N`, is verified with tests/checks, logged in `docs/ai-log.md`, and merged via PR into `main`.

## Build 1: Domain Core in the Terminal
- **Deliverable:** Events, ticket tiers, capacity/booking rules, FIFO waitlist queue, and fast lookup by reference (`Map` vs linear scan benchmark).
- **Done when:**
  - `npm run demo` runs cleanly and shows booking, `SOLD_OUT` refusal, waitlist enqueueing, lookup by reference, and seat release on cancellation.
  - `npm run benchmark` demonstrates the lookup performance difference.
  - Core domain rules and integer cent/kobo amounts are in place.

## Build 2: Search, Sorting & First Tests
- **Deliverable:** Event search, filtering, custom merge sort comparator, user stories (`docs/user-stories.md`), and unit tests using `node:test`.
- **Done when:**
  - Search, filter, and merge sort work with deterministic ordering and stability.
  - Automated tests cover normal cases and edge cases via `node --test`.

## Build 3: Architecture, State Machine & Server Skeleton
- **Deliverable:** Layered structure, explicit booking state machine, and HTTP server with `/health` and static file serving.
- **Done when:**
  - Invalid booking state transitions are rejected cleanly.
  - Server starts on Node >= 22.13, serves static assets, and responds to `/health`.

## Build 4: Working REST API (In-Memory)
- **Deliverable:** Async REST endpoints using dependency injection/repositories for creating/publishing/searching events, booking, mock payment, and cancelling.
- **Done when:**
  - End-to-end booking and cancellation flow works over HTTP with appropriate status codes and error handling.

## Build 5: SQLite & Overselling Fix
- **Deliverable:** SQLite persistence and concurrency-safe ticket purchasing.
- **Done when:**
  - Overselling on the last ticket(s) is reproduced and fixed using atomic SQLite updates/transactions and parameterized queries.
  - Tests verify concurrent booking attempts do not over-allocate seats.

## Build 6: Frontend on Mock Data
- **Deliverable:** Browser UI (HTML, CSS, ES modules) for browsing/filtering events, viewing event details, selecting tiers, checkout countdown, and mock card payment.
- **Done when:**
  - Core user flows work smoothly in the browser with basic keyboard/form accessibility and no external UI frameworks.
  - The local server seeds the published sample events into a fresh database on startup; `npm run seed:demo` can also add them manually and safely.

## Build 7: Login, Roles & Connected App
- **Deliverable:** Sign up/login, password hashing, token-based auth, role authorization (Organizer, Attendee, Staff), and frontend connected to the real API.
- **Done when:**
  - Role restrictions are enforced on the API (e.g., Organizers only see their own events; Staff only scan assigned events).
  - Frontend uses the live backend API rather than mock data.

## Build 8: Refunds, Waitlist, Expiry & Test Suite
- **Deliverable:** Time-based refund rules, idempotent cancellation/seat release, timed waitlist offers with fallback to next in line, unpaid booking expiry, and controllable clock in tests.
- **Done when:**
  - Refund amounts, waitlist offer timeouts, and expired holds are tested deterministically using a controllable clock.
  - Double-refund / double-release edge cases are handled safely.

## Build 9: QR Check-In, CI & Security
- **Deliverable:** Signed QR tickets, staff check-in endpoint rejecting forged or duplicate scans, security headers, rate limiting, and GitHub Actions CI running tests on push.
- **Done when:**
  - Valid QR scans succeed once; forged or already-used tickets are rejected.
  - Security headers, rate limiting, and secret hygiene are verified.
  - GitHub Actions runs the test suite automatically on every push.