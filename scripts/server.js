import { createAppServer } from "../src/http/app.js";
import { SqliteEventStore } from "../src/domain/sqliteEventStore.js";
import { loadTicketSigningSecret } from "../src/domain/ticketSecret.js";
import { seedDemoEvents } from "../src/domain/demoEvents.js";
import { fileURLToPath } from "node:url";

const port = Number(process.env.PORT ?? 3000);
if (!Number.isInteger(port) || port < 1 || port > 65_535) {
  throw new Error("PORT must be a whole number between 1 and 65535.");
}

const databasePath =
  process.env.DATABASE_PATH ??
  fileURLToPath(new URL("../data/events.sqlite", import.meta.url));
const store = new SqliteEventStore(databasePath);
const { createdCount, publishedCount } = seedDemoEvents(store);
console.log(
  `Demo event seed complete (added: ${createdCount}, published: ${publishedCount}).`,
);
const ticketSigningKeyPath =
  process.env.TICKET_SIGNING_KEY_PATH ??
  fileURLToPath(new URL("../data/ticket-signing.key", import.meta.url));
const ticketSecret = loadTicketSigningSecret(ticketSigningKeyPath);
const server = createAppServer({ store, ticketSecret });

function runDailyMaintenance() {
  try {
    const result = store.expireTimedReservations();
    console.log(
      `Reservation maintenance complete (expired bookings: ${result.expiredBookings}, waitlist offers: ${result.expiredOffers}).`,
    );
  } catch (error) {
    console.error("Daily reservation maintenance failed:", error);
  }
}

function scheduleDailyMaintenance() {
  const nextRun = new Date();
  nextRun.setHours(24, 0, 0, 0);
  maintenanceTimer = setTimeout(() => {
    runDailyMaintenance();
    scheduleDailyMaintenance();
  }, Math.max(1000, nextRun.getTime() - Date.now()));
  maintenanceTimer.unref();
}

runDailyMaintenance();
let maintenanceTimer;
scheduleDailyMaintenance();

server.listen(port, "127.0.0.1", () => {
  console.log(
    `Event ticketing server running at http://127.0.0.1:${port} (SQLite: ${databasePath})`,
  );
});

server.on("error", (error) => {
  console.error("Failed to start the event ticketing server:", error);
  store.close();
  process.exitCode = 1;
});

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => {
    clearTimeout(maintenanceTimer);
    server.close(() => {
      store.close();
      process.exit(0);
    });
  });
}
