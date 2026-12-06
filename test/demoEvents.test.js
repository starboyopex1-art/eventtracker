import test from "node:test";
import assert from "node:assert/strict";
import { SqliteEventStore } from "../src/domain/sqliteEventStore.js";
import { seedDemoEvents } from "../src/domain/demoEvents.js";

test("demo events are seeded idempotently without resetting existing inventory", () => {
  const store = new SqliteEventStore(":memory:");
  try {
    const firstSeed = seedDemoEvents(store);
    assert.deepEqual(firstSeed, { createdCount: 6, publishedCount: 6 });
    const booking = store.find("afterglow-live").ticketing.book({
      tierId: "standard",
      attendeeName: "Ada",
      quantity: 1,
    });

    const secondSeed = seedDemoEvents(store);
    assert.deepEqual(secondSeed, { createdCount: 0, publishedCount: 6 });
    assert.equal(store.find("afterglow-live").ticketing.available("standard"), 119);
    assert.equal(
      store.find("afterglow-live").ticketing.findBooking(booking.reference).attendeeName,
      "Ada",
    );
  } finally {
    store.close();
  }
});
