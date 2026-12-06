import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SqliteEventStore } from "../src/domain/sqliteEventStore.js";

const directory = mkdtempSync(join(tmpdir(), "event-ticket-race-"));
const databasePath = join(directory, "events.sqlite");
const firstStore = new SqliteEventStore(databasePath);
const secondStore = new SqliteEventStore(databasePath);

try {
  firstStore.create({
    id: "last-ticket-demo",
    name: "Last Ticket Race Demo",
    ticketTiers: [{ id: "general", capacity: 1 }],
  });
  firstStore.publish("last-ticket-demo");

  const ticketingServices = [
    firstStore.find("last-ticket-demo").ticketing,
    secondStore.find("last-ticket-demo").ticketing,
  ];
  const attempts = await Promise.allSettled(
    ticketingServices.map((ticketing, index) =>
      Promise.resolve().then(() =>
        ticketing.book({
          tierId: "general",
          attendeeName: `Attendee ${index + 1}`,
          quantity: 1,
        }),
      ),
    ),
  );
  const successful = attempts.filter((result) => result.status === "fulfilled");
  const rejected = attempts.filter((result) => result.status === "rejected");

  for (const result of rejected) {
    if (result.reason.code !== "SOLD_OUT") {
      throw result.reason;
    }
    console.log(`Second request rejected safely: ${result.reason.code}.`);
  }
  console.log(`Successful bookings: ${successful.length} of 2 requests.`);
  console.log(
    `Seats remaining: ${firstStore.find("last-ticket-demo").ticketing.available("general")}.`,
  );
} finally {
  firstStore.close();
  secondStore.close();
  rmSync(directory, { recursive: true, force: true });
}
