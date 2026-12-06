import test from "node:test";
import assert from "node:assert/strict";
import { SqliteEventStore } from "../src/domain/sqliteEventStore.js";
import { seedDemoEvents } from "../src/domain/demoEvents.js";

test("demo events are seeded idempotently without resetting existing inventory", () => {
  const store = new SqliteEventStore(":memory:");
  try {
    const firstSeed = seedDemoEvents(store);
    assert.deepEqual(firstSeed, { createdCount: 2, publishedCount: 2 });
    const booking = store.find("agbara-nla-return").ticketing.book({
      tierId: "premium-2d",
      attendeeName: "Ada",
      quantity: 1,
    });

    const secondSeed = seedDemoEvents(store);
    assert.deepEqual(secondSeed, { createdCount: 0, publishedCount: 2 });
    assert.equal(store.find("agbara-nla-return").ticketing.available("premium-2d"), 79);
    assert.equal(
      store.find("agbara-nla-return").ticketing.findBooking(booking.reference).attendeeName,
      "Ada",
    );
    assert.deepEqual(
      store.publishedEvents().map((record) => record.event.name).sort(),
      [
        "Agbara Nla: The Return — Now Showing",
        "Jagun Jagun — Special Screening (Demo)",
      ],
    );
  } finally {
    store.close();
  }
});
