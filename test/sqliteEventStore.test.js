import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SqliteEventStore } from "../src/domain/sqliteEventStore.js";

function createTemporaryDatabase(t) {
  const directory = mkdtempSync(join(tmpdir(), "event-ticketing-"));
  return {
    databasePath: join(directory, "events.sqlite"),
    cleanup: () => rmSync(directory, { recursive: true, force: true }),
  };
}

function createEvent(store, { id = "event-sqlite", capacity = 1 } = {}) {
  store.create({
    id,
    name: "SQLite Event",
    ticketTiers: [{ id: "general", capacity }],
  });
  store.publish(id);
  return store.find(id);
}

test("SQLite persists events, bookings, payments, and waitlists across restarts", (t) => {
  const { databasePath, cleanup } = createTemporaryDatabase(t);
  const firstStore = new SqliteEventStore(databasePath);
  const { ticketing } = createEvent(firstStore);
  const booking = ticketing.book({
    tierId: "general",
    attendeeName: "Ada",
    quantity: 1,
  });
  ticketing.recordPayment(booking.reference);
  ticketing.joinWaitlist({
    tierId: "general",
    attendeeName: "Bayo",
    quantity: 1,
  });
  firstStore.close();

  const reopenedStore = new SqliteEventStore(databasePath);
  t.after(() => reopenedStore.close());
  t.after(cleanup);
  const reopened = reopenedStore.find("event-sqlite");
  assert.equal(reopened.published, true);
  assert.equal(reopened.event.venue, "Venue to be announced");
  assert.equal(reopened.ticketing.available("general"), 0);
  assert.equal(reopened.ticketing.findBooking(booking.reference).paymentStatus, "paid");
  assert.equal(reopened.ticketing.waitlist("general")[0].attendeeName, "Bayo");

  const cancellation = reopened.ticketing.cancel(booking.reference);
  assert.equal(cancellation.available, 0);
  assert.equal(cancellation.nextWaitlistEntry.status, "offered");
  assert.equal(cancellation.nextWaitlistEntry.attendeeName, "Bayo");
});

test("conditional SQLite reservation prevents two connections selling the last seat", (t) => {
  const { databasePath, cleanup } = createTemporaryDatabase(t);
  const firstStore = new SqliteEventStore(databasePath);
  t.after(() => firstStore.close());
  const { ticketing: firstTicketing } = createEvent(firstStore);

  const secondStore = new SqliteEventStore(databasePath);
  t.after(() => secondStore.close());
  t.after(cleanup);
  const secondTicketing = secondStore.find("event-sqlite").ticketing;

  const attempts = [firstTicketing, secondTicketing].map((ticketing, index) =>
    Promise.resolve().then(() =>
      ticketing.book({
        tierId: "general",
        attendeeName: `Attendee ${index + 1}`,
        quantity: 1,
      }),
    ),
  );
  return Promise.allSettled(attempts).then((results) => {
    assert.equal(results.filter((result) => result.status === "fulfilled").length, 1);
    const rejection = results.find((result) => result.status === "rejected");
    assert.equal(rejection.reason.code, "SOLD_OUT");
    assert.equal(firstTicketing.available("general"), 0);
    assert.equal(firstTicketing.bookings().length, 1);
  });
});

test("SQLite rolls back seat reservations when booking creation fails", (t) => {
  const { databasePath, cleanup } = createTemporaryDatabase(t);
  const store = new SqliteEventStore(databasePath, {
    ticketingOptions: {
      referenceFactory: () => "BK-DUPLICATE",
    },
  });
  t.after(() => store.close());
  t.after(cleanup);
  const { ticketing } = createEvent(store, { capacity: 2 });

  ticketing.book({
    tierId: "general",
    attendeeName: "Ada",
    quantity: 1,
  });
  assert.throws(
    () =>
      ticketing.book({
        tierId: "general",
        attendeeName: "Bayo",
        quantity: 1,
      }),
    { code: "DUPLICATE_BOOKING_REFERENCE" },
  );
  assert.equal(ticketing.available("general"), 1);
  assert.equal(ticketing.bookings().length, 1);
});

test("SQLite persists event details, dates, currency, and tier prices", (t) => {
  const { databasePath, cleanup } = createTemporaryDatabase(t);
  const store = new SqliteEventStore(databasePath);
  t.after(() => store.close());
  t.after(cleanup);

  store.create({
    id: "event-details",
    name: "Details Event",
    description: "An event with saved details.",
    venue: "The Hall",
    startsAt: "2027-02-13T19:30:00",
    category: "Live music",
    currency: "USD",
    ticketTiers: [
      { id: "general", capacity: 10, priceCents: 3200 },
      { id: "vip", capacity: 2, priceCents: 6800 },
    ],
  });

  const { event } = store.find("event-details");
  assert.equal(event.description, "An event with saved details.");
  assert.equal(event.venue, "The Hall");
  assert.equal(event.startsAt, "2027-02-13T19:30:00");
  assert.equal(event.currency, "USD");
  assert.deepEqual(
    event.ticketTiers.map((tier) => tier.priceCents),
    [3200, 6800],
  );
});

test("unpaid reservations expire and release inventory while paid bookings remain", async (t) => {
  let now = Date.parse("2026-12-06T12:00:00Z");
  const store = new SqliteEventStore(":memory:", {
    ticketingOptions: {
      clock: () => now,
      holdDurationMs: 1000,
    },
  });
  t.after(() => store.close());
  const attendee = await store.createAccount({
    name: "Ada",
    email: "expiry-attendee@example.com",
    password: "a-secure-password",
  });
  const { ticketing } = createEvent(store, { capacity: 2 });
  const abandoned = ticketing.book({
    tierId: "general",
    attendeeName: attendee.name,
    attendeeUserId: attendee.id,
    quantity: 1,
  });
  const paid = ticketing.book({
    tierId: "general",
    attendeeName: attendee.name,
    attendeeUserId: attendee.id,
    quantity: 1,
  });
  ticketing.recordPayment(paid.reference);

  now += 1001;
  assert.deepEqual(store.expireTimedReservations(now), {
    expiredBookings: 1,
    expiredOffers: 0,
  });
  assert.equal(ticketing.findBooking(abandoned.reference).expiredAt, now);
  assert.equal(ticketing.findBooking(paid.reference).paymentStatus, "paid");
  assert.equal(ticketing.available("general"), 1);
  assert.throws(() => ticketing.recordPayment(abandoned.reference), {
    code: "BOOKING_EXPIRED",
  });
});

test("waitlist offers reserve released tickets, expire FIFO, and only the owner can accept", async (t) => {
  let now = Date.parse("2026-12-06T12:00:00Z");
  const store = new SqliteEventStore(":memory:", {
    ticketingOptions: {
      clock: () => now,
      waitlistOfferDurationMs: 500,
    },
  });
  t.after(() => store.close());
  const firstAttendee = await store.createAccount({
    name: "Ada",
    email: "waitlist-ada@example.com",
    password: "a-secure-password",
  });
  const secondAttendee = await store.createAccount({
    name: "Bayo",
    email: "waitlist-bayo@example.com",
    password: "a-secure-password",
  });
  const { ticketing } = createEvent(store, { capacity: 1 });
  const booking = ticketing.book({
    tierId: "general",
    attendeeName: firstAttendee.name,
    attendeeUserId: firstAttendee.id,
    quantity: 1,
  });
  ticketing.recordPayment(booking.reference);
  const first = ticketing.joinWaitlist({
    tierId: "general",
    attendeeName: firstAttendee.name,
    attendeeUserId: firstAttendee.id,
    quantity: 1,
  });
  const second = ticketing.joinWaitlist({
    tierId: "general",
    attendeeName: secondAttendee.name,
    attendeeUserId: secondAttendee.id,
    quantity: 1,
  });

  const cancellation = ticketing.cancel(booking.reference);
  assert.equal(cancellation.refund.percentage, 100);
  assert.equal(cancellation.refund.amountCents, 0);
  assert.equal(cancellation.available, 0);
  assert.equal(cancellation.nextWaitlistEntry.id, first.id);
  assert.equal(store.attendeeWaitlistOffers(firstAttendee.id, now)[0].id, first.id);
  assert.deepEqual(store.attendeeWaitlistOffers(secondAttendee.id, now), []);
  assert.throws(
    () => ticketing.acceptWaitlistOffer(first.id, secondAttendee.id),
    { code: "WAITLIST_OFFER_NOT_FOUND" },
  );

  now += 501;
  assert.deepEqual(store.expireTimedReservations(now), {
    expiredBookings: 0,
    expiredOffers: 1,
  });
  assert.equal(store.attendeeWaitlistOffers(firstAttendee.id, now).length, 0);
  assert.equal(store.attendeeWaitlistOffers(secondAttendee.id, now)[0].id, second.id);
  assert.equal(ticketing.available("general"), 0);

  now += 501;
  assert.deepEqual(store.expireTimedReservations(now), {
    expiredBookings: 0,
    expiredOffers: 1,
  });
  assert.equal(ticketing.available("general"), 1);
});

test("cancellation persists the partial refund once and refuses after the event starts", async (t) => {
  let now = Date.parse("2026-12-06T12:00:00Z");
  const store = new SqliteEventStore(":memory:", {
    ticketingOptions: { clock: () => now },
  });
  t.after(() => store.close());
  store.create({
    id: "partial-refund",
    name: "Partial Refund Event",
    startsAt: new Date(now + 3 * 24 * 60 * 60 * 1000).toISOString(),
    ticketTiers: [{ id: "general", capacity: 1, priceCents: 101 }],
  });
  store.publish("partial-refund");
  const { ticketing } = store.find("partial-refund");
  const booking = ticketing.book({
    tierId: "general",
    attendeeName: "Ada",
    quantity: 1,
  });
  ticketing.recordPayment(booking.reference);

  const cancellation = ticketing.cancel(booking.reference);
  assert.equal(cancellation.refund.amountCents, 50);
  assert.equal(cancellation.refund.percentage, 50);
  assert.equal(cancellation.booking.refundAmountCents, 50);
  assert.throws(() => ticketing.cancel(booking.reference), {
    code: "BOOKING_NOT_ACTIVE",
  });
  assert.equal(ticketing.available("general"), 1);

  const future = Date.parse("2026-12-20T12:00:00Z");
  let eventNow = now;
  const startedStore = new SqliteEventStore(":memory:", {
    ticketingOptions: { clock: () => eventNow },
  });
  t.after(() => startedStore.close());
  startedStore.create({
    id: "started-event",
    name: "Started Event",
    startsAt: new Date(future).toISOString(),
    ticketTiers: [{ id: "general", capacity: 1, priceCents: 100 }],
  });
  startedStore.publish("started-event");
  const startedTicketing = startedStore.find("started-event").ticketing;
  const startedBooking = startedTicketing.book({
    tierId: "general",
    attendeeName: "Bayo",
    quantity: 1,
  });
  startedTicketing.recordPayment(startedBooking.reference);
  eventNow = future;
  assert.throws(() => startedTicketing.cancel(startedBooking.reference), {
    code: "EVENT_ALREADY_STARTED",
  });
  assert.equal(startedTicketing.available("general"), 0);
});
