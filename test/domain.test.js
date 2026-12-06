import test from "node:test";
import assert from "node:assert/strict";
import { createEvent } from "../src/domain/events.js";
import { BookingLog } from "../src/domain/bookingLog.js";
import {
  filterEvents,
  searchEvents,
  sortEvents,
} from "../src/domain/eventCatalog.js";
import { DomainError } from "../src/domain/errors.js";
import { Inventory } from "../src/domain/inventory.js";
import { recordMockPayment } from "../src/domain/payments.js";
import { TicketingService } from "../src/domain/ticketing.js";
import { WaitlistQueue } from "../src/domain/waitlistQueue.js";

function createService(capacity = 3) {
  const event = createEvent({
    id: "event-test",
    name: "Test Event",
    ticketTiers: [{ id: "general", capacity }],
  });
  let id = 0;
  let reference = 0;
  return new TicketingService(event, {
    idFactory: (prefix) => `${prefix}-${++id}`,
    referenceFactory: () => `BK-TEST-${++reference}`,
  });
}

test("event creation trims names and rejects invalid capacities", () => {
  assert.equal(
    createEvent({
      name: " Test Event ",
      ticketTiers: [{ id: "general", capacity: 1 }],
    }).name,
    "Test Event",
  );
  assert.throws(
    () =>
      createEvent({
        name: "Test Event",
        ticketTiers: [{ id: "general", capacity: 1.5 }],
      }),
    { code: "INVALID_CAPACITY" },
  );
});

test("event metadata and tier prices validate and preserve whole cents", () => {
  const event = createEvent({
    name: "Music Night",
    description: "Live music with local artists.",
    venue: "The Hall",
    startsAt: "2027-02-13T19:30:00-06:00",
    category: "Live music",
    currency: "USD",
    ticketTiers: [
      { id: "general", capacity: 10, priceCents: 3200 },
      { id: "vip", capacity: 2, priceCents: 6800 },
    ],
  });
  assert.equal(event.description, "Live music with local artists.");
  assert.equal(event.ticketTiers[0].priceCents, 3200);
  assert.throws(
    () =>
      createEvent({
        name: "Invalid Price",
        ticketTiers: [{ id: "general", capacity: 10, priceCents: 12.5 }],
      }),
    { code: "INVALID_PRICE" },
  );
});

test("inventory never oversells and releases only reserved tickets", () => {
  const inventory = new Inventory([{ id: "general", capacity: 2 }]);
  inventory.reserve("general", 2);
  assert.equal(inventory.available("general"), 0);
  assert.throws(() => inventory.reserve("general", 1), { code: "SOLD_OUT" });
  inventory.release("general", 2);
  assert.equal(inventory.available("general"), 2);
  assert.throws(() => inventory.release("general", 1), {
    code: "INVALID_RELEASE",
  });
});

test("bookings enforce capacity, can be found, and cancellation frees seats", () => {
  const ticketing = createService();
  const booking = ticketing.book({
    tierId: "general",
    attendeeName: "Ada",
    quantity: 2,
  });
  assert.equal(ticketing.available("general"), 1);
  assert.throws(
    () =>
      ticketing.book({
        tierId: "general",
        attendeeName: "Bayo",
        quantity: 2,
      }),
    { code: "SOLD_OUT" },
  );
  assert.equal(ticketing.findBooking(booking.reference).attendeeName, "Ada");
  assert.equal(ticketing.available("general"), 1);
  assert.equal(ticketing.cancel(booking.reference).available, 3);
  assert.equal(ticketing.findBooking(booking.reference).status, "cancelled");
  assert.throws(() => ticketing.cancel(booking.reference), {
    code: "BOOKING_NOT_ACTIVE",
  });
});

test("waitlists preserve FIFO order and cancellation reports the next entry", () => {
  const ticketing = createService(1);
  const booking = ticketing.book({
    tierId: "general",
    attendeeName: "Ada",
    quantity: 1,
  });
  const first = ticketing.joinWaitlist({
    tierId: "general",
    attendeeName: "Bayo",
    quantity: 1,
  });
  ticketing.joinWaitlist({
    tierId: "general",
    attendeeName: "Chika",
    quantity: 1,
  });

  assert.equal(ticketing.nextWaitlistEntry("general").id, first.id);
  assert.equal(
    ticketing.cancel(booking.reference).nextWaitlistEntry.attendeeName,
    "Bayo",
  );
  assert.deepEqual(
    ticketing.waitlist("general").map((entry) => entry.attendeeName),
    ["Bayo", "Chika"],
  );
});

test("a request for a waitlist is rejected when enough tickets remain", () => {
  const ticketing = createService(2);
  assert.throws(
    () =>
      ticketing.joinWaitlist({
        tierId: "general",
        attendeeName: "Ada",
        quantity: 1,
      }),
    { code: "TICKETS_AVAILABLE" },
  );
});

test("booking failures do not consume inventory", () => {
  const ticketing = createService(1);
  assert.throws(
    () =>
      ticketing.book({
        tierId: "general",
        attendeeName: "",
        quantity: 1,
      }),
    { code: "INVALID_ATTENDEE" },
  );
  assert.equal(ticketing.available("general"), 1);
});

test("waitlist queue is FIFO and supports empty queues", () => {
  const queue = new WaitlistQueue();
  assert.equal(queue.dequeue(), undefined);
  queue.enqueue("first");
  queue.enqueue("second");
  assert.equal(queue.peek(), "first");
  assert.equal(queue.dequeue(), "first");
  assert.equal(queue.dequeue(), "second");
  assert.equal(queue.isEmpty, true);
});

test("event search is case-insensitive, trims queries, and preserves input", () => {
  const events = [
    createEvent({
      id: "event-1",
      name: "Summer Concert",
      ticketTiers: [{ id: "general", capacity: 100 }],
    }),
    createEvent({
      id: "event-2",
      name: "Winter Market",
      ticketTiers: [{ id: "general", capacity: 40 }],
    }),
  ];

  assert.deepEqual(
    searchEvents(events, "  SUMMER ").map((event) => event.id),
    ["event-1"],
  );
  assert.deepEqual(searchEvents(events, " "), events);
  assert.deepEqual(events.map((event) => event.id), ["event-1", "event-2"]);
});

test("event filters combine ticket tier and inclusive total-capacity bounds", () => {
  const events = [
    createEvent({
      id: "event-1",
      name: "Concert",
      ticketTiers: [
        { id: "general", capacity: 80 },
        { id: "vip", capacity: 20 },
      ],
    }),
    createEvent({
      id: "event-2",
      name: "Market",
      ticketTiers: [{ id: "general", capacity: 40 }],
    }),
  ];

  assert.deepEqual(
    filterEvents(events, {
      ticketTierId: "vip",
      minCapacity: 100,
      maxCapacity: 100,
    }).map((event) => event.id),
    ["event-1"],
  );
  assert.throws(() => filterEvents(events, { minCapacity: 10, maxCapacity: 2 }), {
    code: "INVALID_CAPACITY_FILTER",
  });
});

test("event merge sort is stable, supports both directions, and preserves input", () => {
  const events = [
    createEvent({
      id: "event-1",
      name: "Bravo",
      ticketTiers: [{ id: "general", capacity: 10 }],
    }),
    createEvent({
      id: "event-2",
      name: "alpha",
      ticketTiers: [{ id: "general", capacity: 5 }],
    }),
    createEvent({
      id: "event-3",
      name: "Alpha",
      ticketTiers: [{ id: "general", capacity: 10 }],
    }),
  ];

  assert.deepEqual(
    sortEvents(events).map((event) => event.id),
    ["event-2", "event-3", "event-1"],
  );
  assert.deepEqual(
    sortEvents(events, { by: "capacity", direction: "desc" }).map(
      (event) => event.id,
    ),
    ["event-1", "event-3", "event-2"],
  );
  assert.deepEqual(events.map((event) => event.id), [
    "event-1",
    "event-2",
    "event-3",
  ]);
});

test("booking log preserves insertion order and indexes references", () => {
  const log = new BookingLog();
  const first = { reference: "BK-1", attendeeName: "Ada" };
  const second = { reference: "BK-2", attendeeName: "Bayo" };

  log.append(first);
  log.append(second);
  assert.equal(log.size, 2);
  assert.equal(log.findByReference("BK-2"), second);
  assert.deepEqual(log.toArray(), [first, second]);
  assert.equal(log.findByReference("BK-missing"), undefined);
  assert.throws(() => log.append(first), {
    code: "DUPLICATE_BOOKING_REFERENCE",
  });
});

test("ticketing service exposes a snapshot of bookings in log order", () => {
  const ticketing = createService(2);
  const booking = ticketing.book({
    tierId: "general",
    attendeeName: "Ada",
    quantity: 1,
  });
  const snapshot = ticketing.bookings();
  snapshot[0].attendeeName = "Changed";
  assert.equal(ticketing.bookings()[0].attendeeName, "Ada");
  assert.equal(ticketing.findBooking(booking.reference).attendeeName, "Ada");
});

test("mock payment is recorded once for an active booking", () => {
  const ticketing = createService(1);
  const booking = ticketing.book({
    tierId: "general",
    attendeeName: "Ada",
    quantity: 1,
  });

  assert.equal(ticketing.recordPayment(booking.reference).paymentStatus, "paid");
  assert.equal(ticketing.findBooking(booking.reference).paymentStatus, "paid");
  assert.throws(() => ticketing.recordPayment(booking.reference), {
    code: "PAYMENT_ALREADY_RECORDED",
  });
  assert.throws(
    () => recordMockPayment({ status: "cancelled", paymentStatus: "unpaid" }),
    { code: "BOOKING_NOT_ACTIVE" },
  );
});
