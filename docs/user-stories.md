# User stories

## Build 1

- As an organizer, I can define an event and ticket tiers with fixed capacities.
- As an attendee, I can book tickets while seats are available.
- As an attendee, I cannot buy more tickets than remain in a tier.
- As an attendee, I can look up my booking using its reference.
- As an attendee, I can cancel a confirmed booking and return its seats.
- As an attendee, I can join a waitlist when my requested quantity is sold out.
- As a waitlisted attendee, I can see my place in the first-in-first-out queue.

## Build 2

- As an attendee, I can search events by name without regard to letter case.
- As an attendee, I can filter events by ticket tier and total ticket capacity.
- As an attendee, I can sort events by name or ticket capacity.
- As an organizer, I can review bookings in the order they were created and find
  a booking by its reference.

## Build 3

- As a visitor, I can open a local landing page that confirms the server is
  running.
- As a developer, I can check server health through a JSON endpoint.
- As a developer, booking status changes follow explicit allowed transitions.

## Build 4

- As an organizer, I can create an event and publish it when it is ready.
- As an attendee, I can search and filter the published event catalog.
- As an attendee, I can create a booking through the API when tickets remain.
- As an attendee, I can record a mock payment and look up my booking.
- As an attendee, I can cancel a booking through the API.

## Build 5

- As an organizer, I can keep event and ticket inventory data when the server
  restarts.
- As an attendee, I can rely on a booking not overselling the final ticket when
  requests happen at the same time.
- As an attendee, I can keep my booking, payment status, and waitlist entry
  across server restarts.

## Build 6

- As an attendee, I can browse, search, filter, and sort upcoming events.
- As an attendee, I can view event details, ticket prices, and remaining
  availability.
- As an attendee, I can reserve tickets and complete a clearly labelled mock
  payment before my checkout timer expires.
- As an attendee, I can join a waitlist when my selected ticket type sells out.
- As an attendee, I can find tickets using my booking reference and cancel a
  booking with a simulated refund.

## Build 7

- As an attendee, I can create an account, sign in, and see only my bookings.
- As a visitor, I can browse the event catalog without signing in.
- As an organizer, I can create and publish only events that I own.
- As an organizer, I can create staff accounts assigned to my events.
- As assigned staff, I can check in paid tickets for my assigned events.
- As a site owner, I can provision organizer accounts locally without enabling
  public role escalation.

## Build 8

- As an attendee, I receive a refund based on how close cancellation is to the
  event, and I can see the simulated amount.
- As a waitlisted attendee, I can receive a time-limited ticket offer and accept
  it before it expires.
- As the next attendee in line, I can receive an expired offer's released
  tickets without another attendee taking the same inventory.
- As an attendee, my unpaid checkout reservation expires and releases tickets
  even if I close the browser.
- As the site operator, I can rely on scheduled cleanup to process expired
  holds and offers.
