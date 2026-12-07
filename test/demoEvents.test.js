import test from "node:test";
import assert from "node:assert/strict";
import { SqliteEventStore } from "../src/domain/sqliteEventStore.js";
import { seedDemoEvents } from "../src/domain/demoEvents.js";

test("demo events are seeded idempotently without resetting existing inventory", () => {
  const store = new SqliteEventStore(":memory:");
  try {
    store.create({
      id: "afterglow-live",
      name: "Afterglow — Live in Concert",
      description: "Existing sample record.",
      venue: "The Greenhouse, Austin",
      startsAt: "2027-02-13T19:30:00",
      category: "Live music",
      currency: "USD",
      ticketTiers: [
        { id: "standard", capacity: 120, priceCents: 3200 },
        { id: "front-row", capacity: 24, priceCents: 6800 },
      ],
    });
    store.publish("afterglow-live");
    const booking = store.find("afterglow-live").ticketing.book({
      tierId: "standard",
      attendeeName: "Ada",
      quantity: 1,
    });

    const firstSeed = seedDemoEvents(store);
    assert.deepEqual(firstSeed, { createdCount: 5, publishedCount: 6 });
    assert.equal(store.find("afterglow-live").event.venue, "The Greenhouse, Lagos, Nigeria");
    assert.equal(store.find("afterglow-live").event.currency, "NGN");
    assert.equal(store.find("afterglow-live").ticketing.available("standard"), 119);
    assert.equal(
      store.find("afterglow-live").event.ticketTiers.find((tier) => tier.id === "standard").priceCents,
      320000,
    );
    store.updateEvent("afterglow-live", {
      ...store.find("afterglow-live").event,
      venue: "Organizer's updated venue, Kano, Nigeria",
      ticketTiers: [
        { id: "standard", capacity: 120, priceCents: 400000 },
        { id: "front-row", capacity: 24, priceCents: 680000 },
      ],
    });

    const secondSeed = seedDemoEvents(store);
    assert.deepEqual(secondSeed, { createdCount: 0, publishedCount: 6 });
    assert.equal(store.find("afterglow-live").ticketing.available("standard"), 119);
    assert.equal(
      store.find("afterglow-live").event.venue,
      "Organizer's updated venue, Kano, Nigeria",
    );
    assert.equal(
      store.find("afterglow-live").event.ticketTiers.find((tier) => tier.id === "standard").priceCents,
      400000,
    );
    assert.equal(
      store.find("afterglow-live").ticketing.findBooking(booking.reference).attendeeName,
      "Ada",
    );
    assert.ok(store.publishedEvents().every((record) => record.event.currency === "NGN"));
    assert.ok(store.publishedEvents().every((record) => record.event.venue.includes("Nigeria")));
    assert.ok(
      store.publishedEvents().every((record) =>
        record.event.ticketTiers.every((tier) => tier.priceCents >= 100_000),
      ),
    );
  } finally {
    store.close();
  }
});
